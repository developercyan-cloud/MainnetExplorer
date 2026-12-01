#!/usr/bin/env bash
set -Eeuo pipefail

# pg_dump uses a direct connection. Prefer Railway's unpooled URL when present;
# fall back to DATABASE_URL for deployments that have not enabled PgBouncer.
DB_URL="\${DATABASE_UNPOOLED_URL:-\${DATABASE_URL:-}}"
: "\${DB_URL:?Set DATABASE_UNPOOLED_URL (preferred) or DATABASE_URL to the Blockscout PostgreSQL database}"
: "\${S3_BUCKET:?S3_BUCKET is required}"
: "\${S3_ENDPOINT:?S3_ENDPOINT is required}"
: "\${AWS_ACCESS_KEY_ID:?AWS_ACCESS_KEY_ID is required}"
: "\${AWS_SECRET_ACCESS_KEY:?AWS_SECRET_ACCESS_KEY is required}"
: "\${AWS_DEFAULT_REGION:?AWS_DEFAULT_REGION is required}"

PREFIX="\${S3_PREFIX:-mainnetexplorer/blockscout}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="blockscout-\${STAMP}.dump"
CHECKSUM="\${FILE}.sha256"
TMP_DIR="$(mktemp -d)"
DUMP_PATH="\${TMP_DIR}/\${FILE}"
CHECKSUM_PATH="\${TMP_DIR}/\${CHECKSUM}"
trap 'rm -rf "\${TMP_DIR}"' EXIT

export PGSSLMODE="\${PGSSLMODE:-prefer}"

echo "[backup] Starting PostgreSQL custom-format dump: \${STAMP}"
pg_dump "\${DB_URL}" --format=custom --no-owner --no-acl --file="\${DUMP_PATH}"

if [[ ! -s "\${DUMP_PATH}" ]]; then
  echo "[backup] ERROR: dump is empty" >&2
  exit 1
fi

echo "[backup] Validating archive structure"
pg_restore --list "\${DUMP_PATH}" >/dev/null
sha256sum "\${DUMP_PATH}" > "\${CHECKSUM_PATH}"

DEST="s3://\${S3_BUCKET}/\${PREFIX}/"
echo "[backup] Uploading database archive"
aws s3 cp "\${DUMP_PATH}" "\${DEST}\${FILE}" --endpoint-url "\${S3_ENDPOINT}" --only-show-errors
aws s3 cp "\${CHECKSUM_PATH}" "\${DEST}\${CHECKSUM}" --endpoint-url "\${S3_ENDPOINT}" --only-show-errors

EXPECTED_SIZE="$(stat -c '%s' "\${DUMP_PATH}")"
ACTUAL_SIZE="$(aws s3api head-object --bucket "\${S3_BUCKET}" --key "\${PREFIX}/\${FILE}" --endpoint-url "\${S3_ENDPOINT}" --query ContentLength --output text)"
if [[ "\${EXPECTED_SIZE}" != "\${ACTUAL_SIZE}" ]]; then
  echo "[backup] ERROR: uploaded size mismatch (expected \${EXPECTED_SIZE}, got \${ACTUAL_SIZE})" >&2
  exit 1
fi

echo "[backup] SUCCESS: \${FILE} (\${ACTUAL_SIZE} bytes)"
