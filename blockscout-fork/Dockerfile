FROM ghcr.io/blockscout/blockscout:latest
ENV PORT=4000
# Run migrations through Railway's direct PostgreSQL URL when PgBouncer is enabled.
# Keep the normal DATABASE_URL (PgBouncer) for the long-running application.
# Blockscout 9.x creates blocks.difficulty as NUMERIC(50,0), which overflows
# on post-Merge fork blocks. Widen it to unconstrained PostgreSQL NUMERIC
# after migrations and before the indexer starts. This is idempotent and
# preserves all existing values.
# Use a direct Postgrex connection for the ALTER. Do not start Explorer.Repo
# from release eval: its Ecto.Repo.Registry is not running in that context.
CMD ["sh", "-c", "DATABASE_URL=\"\${DATABASE_UNPOOLED_URL:-$DATABASE_URL}\" bin/blockscout eval \"Elixir.Explorer.ReleaseTasks.create_and_migrate()\" && DATABASE_URL=\"\${DATABASE_UNPOOLED_URL:-$DATABASE_URL}\" bin/blockscout eval 'url = System.fetch_env!(\"DATABASE_URL\"); {:ok, conn} = Postgrex.start_link(url: url); Postgrex.query!(conn, \"ALTER TABLE blocks ALTER COLUMN difficulty TYPE numeric\"); GenServer.stop(conn)' && bin/blockscout start"]
