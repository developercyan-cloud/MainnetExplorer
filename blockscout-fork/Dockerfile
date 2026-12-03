FROM ghcr.io/blockscout/blockscout:latest
ENV PORT=4000
# Run migrations through Railway's direct PostgreSQL URL when PgBouncer is enabled.
# Keep the normal DATABASE_URL (PgBouncer) for the long-running application.
# Blockscout 9.x creates blocks.difficulty as NUMERIC(50,0), which overflows
# on post-Merge fork blocks. Widen it to unconstrained PostgreSQL NUMERIC
# after migrations and before the indexer starts. This is idempotent and
# preserves all existing values.
# Start DBConnection's OTP application before starting the Repo in eval;
# otherwise DBConnection.Watcher is not running and the pool supervisor exits.
CMD ["sh", "-c", "DATABASE_URL=\"${DATABASE_UNPOOLED_URL:-$DATABASE_URL}\" bin/blockscout eval \"Elixir.Explorer.ReleaseTasks.create_and_migrate()\" && DATABASE_URL=\"${DATABASE_UNPOOLED_URL:-$DATABASE_URL}\" bin/blockscout eval 'Application.ensure_all_started(:db_connection); Application.ensure_all_started(:telemetry); {:ok, _repo} = Explorer.Repo.start_link(); Explorer.Repo.query!(\"ALTER TABLE blocks ALTER COLUMN difficulty TYPE numeric\")' && bin/blockscout start"]
