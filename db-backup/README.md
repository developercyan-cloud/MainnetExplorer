# MainNetExplorer PostgreSQL backup job

This is a separate, short-lived Railway Cron service. It creates a portable PostgreSQL custom-format dump of the Blockscout database, validates that PostgreSQL can read the archive, uploads it to an S3-compatible bucket, and verifies the uploaded object size.

It does **not** connect to, restart, or modify the Anvil fork. It does not run migrations and does not delete database records.

## Railway service setup

1. Create a new service in the same Railway project/environment as Blockscout and PostgreSQL.
2. Deploy this repository with Root Directory set to \`/db-backup\`.
3. Set the service's Cron Schedule to \`0 3 * * *\` (daily at 03:00 UTC), or another schedule appropriate for the project.
4. Add the following variables. Use Railway variable references for the database and bucket credentials; do not paste secrets into GitHub.

| Variable | Value |
|---|---|
| \`DATABASE_UNPOOLED_URL\` | Preferred: reference the existing PostgreSQL service's direct/unpooled connection variable. Required when PgBouncer is enabled. |
| \`DATABASE_URL\` | Fallback reference to the PostgreSQL database's normal connection URL, only for setups without PgBouncer. |
| \`S3_BUCKET\` | Bucket name |
| \`S3_ENDPOINT\` | S3-compatible bucket endpoint URL |
| \`AWS_ACCESS_KEY_ID\` | Bucket access key |
| \`AWS_SECRET_ACCESS_KEY\` | Bucket secret key |
| \`AWS_DEFAULT_REGION\` | Bucket region |
| \`S3_PREFIX\` | Optional; defaults to \`mainnetexplorer/blockscout\` |
| \`PGSSLMODE\` | Optional; defaults to \`prefer\`. Use \`disable\` only if required by the private database connection. |

The backup script prefers \`DATABASE_UNPOOLED_URL\` so \`pg_dump\` connects directly to PostgreSQL rather than through PgBouncer transaction pooling. Railway Cron jobs use UTC and must exit when finished. This container exits after a successful upload or with a non-zero status on failure.

## Storage and retention

Use a bucket that is independent of the PostgreSQL volume. Restrict the credentials to writing and reading objects in this backup prefix. Configure a bucket lifecycle rule to retain daily backups for at least 30 days; optionally retain weekly/monthly copies for longer. Do not use the same PostgreSQL volume as the only backup destination.

## Verification and restore

Each run:
- Creates a PostgreSQL custom-format dump using \`pg_dump\`.
- Checks that \`pg_restore --list\` can parse the archive.
- Uploads the dump and a SHA-256 checksum file.
- Compares the uploaded object's size with the local dump size.

Before treating the system as production-ready, perform a restore drill into a **separate, empty test database/service** using \`pg_restore\`. Never restore over the live Blockscout database as a test.

The Docker image includes PostgreSQL 18 client tools. A newer \`pg_dump\` client can dump older supported PostgreSQL servers; if the existing server is newer than the client, update the image's PostgreSQL client major version to match before enabling the schedule.

## Important scope

This protects the Blockscout index database. The Anvil node's state and the Blockscout index are separate datasets. Keep Railway volume backups enabled for the existing PostgreSQL volume as an additional recovery layer. Do not recreate the PostgreSQL service or change the existing \`FIRST_BLOCK\` setting during setup.
