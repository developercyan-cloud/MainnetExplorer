#!/bin/sh
set -eu

# Keep the isolated Railway staging database below typical hosted Postgres
# connection limits. Explicit user-provided values still take precedence.
: "${POOL_SIZE:=5}"
: "${POOL_SIZE_API:=3}"
: "${ACCOUNT_POOL_SIZE:=2}"
: "${DATABASE_EVENT_POOL_SIZE:=2}"
export POOL_SIZE POOL_SIZE_API ACCOUNT_POOL_SIZE DATABASE_EVENT_POOL_SIZE

# This service is intentionally restricted to the isolated staging database.
# Run schema migrations and the uint256 widening through a direct PostgreSQL URL.
MIGRATION_DATABASE_URL="${DATABASE_UNPOOLED_URL:-${DATABASE_URL:-}}"
EXPECTED_DATABASE_NAME="${BLOCKSCOUT_DATABASE_NAME:-blockscout_staging}"
if [ -z "$MIGRATION_DATABASE_URL" ]; then
  echo "FATAL: DATABASE_URL or DATABASE_UNPOOLED_URL is required."
  exit 1
fi

# Check the database target before any migration can change its schema.
BLOCKSCOUT_DATABASE_NAME="$EXPECTED_DATABASE_NAME" DATABASE_URL="$MIGRATION_DATABASE_URL" bin/blockscout eval 'url = System.fetch_env!("DATABASE_URL"); {:ok, conn} = Postgrex.start_link(url: url); db = Postgrex.query!(conn, "SELECT current_database()", []).rows |> hd() |> hd(); expected = System.fetch_env!("BLOCKSCOUT_DATABASE_NAME"); GenServer.stop(conn); if db != expected, do: raise("Refusing migrations: expected " <> expected <> ", connected to " <> db); IO.puts("BLOCKSCOUT_DATABASE_PREFLIGHT_OK database=" <> db)'

DATABASE_URL="$MIGRATION_DATABASE_URL" bin/blockscout eval "Elixir.Explorer.ReleaseTasks.create_and_migrate()"

# Blockscout's upstream blocks table defines difficulty and total_difficulty
# as NUMERIC(50,0), but Ethereum JSON-RPC quantities can require 78 digits.
# Fail closed unless this exact isolated staging database is selected.
# Start the application and its dependencies (including telemetry and DBConnection)
# before using the configured Ecto repo in the release eval.
BLOCKSCOUT_DATABASE_NAME="$EXPECTED_DATABASE_NAME" DATABASE_URL="$MIGRATION_DATABASE_URL" bin/blockscout eval 'Application.ensure_all_started(:explorer) |> case do {:ok, _apps} -> :ok; {:error, reason} -> raise("Could not start explorer application dependencies: " <> inspect(reason)) end; db = Explorer.Repo.query!("SELECT current_database()", []).rows |> hd() |> hd(); expected = System.fetch_env!("BLOCKSCOUT_DATABASE_NAME"); if db != expected, do: raise("Refusing schema change: expected " <> expected <> ", connected to " <> db); columns = ["difficulty", "total_difficulty"]; found = Explorer.Repo.query!("SELECT count(*) FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3)", ["public", "blocks", columns]).rows |> hd() |> hd(); if found != 2, do: raise("Refusing schema change: expected both blocks difficulty columns"); narrow = Explorer.Repo.query!("SELECT count(*) FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3) AND numeric_precision < $4", ["public", "blocks", columns, 78]).rows |> hd() |> hd(); if narrow > 0, do: Explorer.Repo.query!("ALTER TABLE public.blocks ALTER COLUMN difficulty TYPE numeric(78,0), ALTER COLUMN total_difficulty TYPE numeric(78,0)", []); IO.puts("BLOCKSCOUT_UINT256_DIFFICULTY_SCHEMA_OK database=" <> db)'

exec bin/blockscout start
