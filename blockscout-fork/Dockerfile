FROM ghcr.io/blockscout/blockscout:latest
ENV PORT=4000
CMD ["sh", "-c", "bin/blockscout eval \"Elixir.Explorer.ReleaseTasks.create_and_migrate()\" && bin/blockscout start"]
