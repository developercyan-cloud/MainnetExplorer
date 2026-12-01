FROM ghcr.io/blockscout/blockscout:latest
ENV PORT=4000
# Run migrations through Railway's direct PostgreSQL URL when PgBouncer is enabled.
# Keep the normal DATABASE_URL (PgBouncer) for the long-running application.
CMD ["sh", "-c", "DATABASE_URL=\"\${DATABASE_UNPOOLED_URL:-\$DATABASE_URL}\" bin/blockscout eval \"Elixir.Explorer.ReleaseTasks.create_and_migrate()\" && bin/blockscout start"]
