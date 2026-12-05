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
if [ -z "$MIGRATION_DATABASE_URL" ]; then
  echo "FATAL: DATABASE_URL or DATABASE_UNPOOLED_URL is required."
  exit 1
fi

# Blockscout's Anvil profile uses the normal HTTP endpoint for eth_getCode,
# eth_getBalance and block/transaction reads. It does not wire TRACE_URL into
# trace_urls (unlike the Geth profile). Normalize the singular Railway URL into
# the plural variable consumed by ConfigHelper, and route eth_call explicitly.
if [ "${ETHEREUM_JSONRPC_VARIANT:-}" != "anvil" ]; then
  echo "FATAL: ETHEREUM_JSONRPC_VARIANT must be anvil for this fork."
  exit 1
fi
if [ "${CHAIN_ID:-}" != "1" ]; then
  echo "FATAL: CHAIN_ID must remain 1 for this fork."
  exit 1
fi
if [ -z "${ETHEREUM_JSONRPC_HTTP_URL:-}" ]; then
  echo "FATAL: ETHEREUM_JSONRPC_HTTP_URL is required."
  exit 1
fi
case "$ETHEREUM_JSONRPC_HTTP_URL" in
  http://*|https://*) ;;
  *) echo "FATAL: ETHEREUM_JSONRPC_HTTP_URL must be an HTTP(S) URL."; exit 1 ;;
esac

: "${ETHEREUM_JSONRPC_HTTP_URLS:=$ETHEREUM_JSONRPC_HTTP_URL}"
: "${ETHEREUM_JSONRPC_ETH_CALL_URL:=$ETHEREUM_JSONRPC_HTTP_URL}"
export ETHEREUM_JSONRPC_HTTP_URLS ETHEREUM_JSONRPC_ETH_CALL_URL

# The public Anvil RPC gateway does not expose debug_trace* methods. Do not
# point TRACE_URL at ordinary eth_* RPC and do not start trace-dependent
# fetchers. Block/transaction/receipt/log indexing remains enabled.
: "${INDEXER_DISABLE_INTERNAL_TRANSACTIONS_FETCHER:=true}"
: "${ETHEREUM_JSONRPC_DISABLE_ARCHIVE_BALANCES:=true}"
export INDEXER_DISABLE_INTERNAL_TRANSACTIONS_FETCHER ETHEREUM_JSONRPC_DISABLE_ARCHIVE_BALANCES

echo "BLOCKSCOUT_RPC_CONFIG_OK variant=anvil chain_id=1 http_urls=present eth_call_url=present trace_fetchers=disabled"

DATABASE_URL="$MIGRATION_DATABASE_URL" bin/blockscout eval "Elixir.Explorer.ReleaseTasks.create_and_migrate()"

# Blockscout's upstream blocks table defines difficulty and total_difficulty
# as NUMERIC(50,0), but Ethereum JSON-RPC quantities can require 78 digits.
# Fail closed unless this exact isolated staging database is selected.
# Start the application and its dependencies (including telemetry and DBConnection)
# before using the configured Ecto repo in the release eval.
DATABASE_URL="$MIGRATION_DATABASE_URL" bin/blockscout eval 'Application.ensure_all_started(:explorer) |> case do {:ok, _apps} -> :ok; {:error, reason} -> raise("Could not start explorer application dependencies: " <> inspect(reason)) end; db = Explorer.Repo.query!("SELECT current_database()", []).rows |> hd() |> hd(); if db != "blockscout_staging", do: raise("Refusing schema change: expected blockscout_staging, connected to " <> db); columns = ["difficulty", "total_difficulty"]; found = Explorer.Repo.query!("SELECT count(*) FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3)", ["public", "blocks", columns]).rows |> hd() |> hd(); if found != 2, do: raise("Refusing schema change: expected both blocks difficulty columns"); narrow = Explorer.Repo.query!("SELECT count(*) FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3) AND numeric_precision < $4", ["public", "blocks", columns, 78]).rows |> hd() |> hd(); if narrow > 0, do: Explorer.Repo.query!("ALTER TABLE public.blocks ALTER COLUMN difficulty TYPE numeric(78,0), ALTER COLUMN total_difficulty TYPE numeric(78,0)", []); IO.puts("BLOCKSCOUT_UINT256_DIFFICULTY_SCHEMA_OK database=" <> db)'

exec bin/blockscout start
