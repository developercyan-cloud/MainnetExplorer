#!/bin/sh
set -eu

# This service is intentionally restricted to the isolated staging database.
# Run schema migrations and the uint256 widening through a direct PostgreSQL URL.
MIGRATION_DATABASE_URL="${DATABASE_UNPOOLED_URL:-${DATABASE_URL:-}}"
if [ -z "$MIGRATION_DATABASE_URL" ]; then
  echo "FATAL: DATABASE_URL or DATABASE_UNPOOLED_URL is required."
  exit 1
fi

DATABASE_URL="$MIGRATION_DATABASE_URL" bin/blockscout eval "Elixir.Explorer.ReleaseTasks.create_and_migrate()"

# Blockscout's upstream blocks table defines difficulty and total_difficulty
# as NUMERIC(50,0), but Ethereum JSON-RPC quantities can require 78 digits.
# Fail closed unless this exact isolated staging database is selected.
DATABASE_URL="$MIGRATION_DATABASE_URL" bin/blockscout eval '{:ok, _repo} = Explorer.Repo.start_link(); db = Explorer.Repo.query!("SELECT current_database()", []).rows |> hd() |> hd(); if db != "blockscout_staging", do: raise("Refusing schema change: expected blockscout_staging, connected to " <> db); columns = ["difficulty", "total_difficulty"]; found = Explorer.Repo.query!("SELECT count(*) FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3)", ["public", "blocks", columns]).rows |> hd() |> hd(); if found != 2, do: raise("Refusing schema change: expected both blocks difficulty columns"); narrow = Explorer.Repo.query!("SELECT count(*) FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3) AND numeric_precision < $4", ["public", "blocks", columns, 78]).rows |> hd() |> hd(); if narrow > 0, do: Explorer.Repo.query!("ALTER TABLE public.blocks ALTER COLUMN difficulty TYPE numeric(78,0), ALTER COLUMN total_difficulty TYPE numeric(78,0)", []); IO.puts("BLOCKSCOUT_UINT256_DIFFICULTY_SCHEMA_OK database=" <> db)'

exec bin/blockscout start
