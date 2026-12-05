# Blockscout backend for MainLab Fork

Run the official Blockscout backend as a separate Railway service. Do not replace or modify the Anvil service.

## Railway setup
- Add a persistent Railway PostgreSQL service.
- Add this repository as a service with Root Directory `/blockscout-fork`.
- Build from the Dockerfile in this directory.
- Keep this backend private; the gateway connects over Railway private networking.
- Attach a persistent volume at `/app/dets` if supported.

## Version and RPC compatibility
The Dockerfile pins `ghcr.io/blockscout/blockscout:v9.0.2`, matching the version observed in the deployed logs. Do not change it to `:latest` without validating the new release's runtime configuration.

The upstream Blockscout Anvil profile reads ordinary RPC requests from `ETHEREUM_JSONRPC_HTTP_URL` / `ETHEREUM_JSONRPC_HTTP_URLS` and `eth_call` from `ETHEREUM_JSONRPC_ETH_CALL_URL` / `ETHEREUM_JSONRPC_ETH_CALL_URLS`. Unlike its Geth profile, the Anvil profile does not configure `trace_urls` or `fallback_trace_urls`. Therefore, setting `ETHEREUM_JSONRPC_TRACE_URL` does not repair trace routing for this profile. The startup script now normalizes the singular HTTP URL into `ETHEREUM_JSONRPC_HTTP_URLS`, explicitly defaults the eth_call endpoint to the same staging RPC, and fails fast if the variant, chain ID, or HTTP URL is wrong.

The staging RPC gateway does not expose the debug trace methods needed for internal transaction indexing. The startup script therefore disables the internal-transaction fetcher and archive-balance path rather than directing trace requests to an endpoint that cannot serve them. This does **not** disable normal block, transaction, receipt, log, ERC-20 transfer, contract-code, or current ETH-balance RPC calls.

## Required variables
- `PORT=4000`
- `DATABASE_URL` = Railway PostgreSQL pooled connection reference when PgBouncer is enabled; otherwise the normal PostgreSQL connection reference
- `DATABASE_UNPOOLED_URL` = Railway PostgreSQL direct connection reference (required when PgBouncer is enabled so the Dockerfile can run migrations outside transaction pooling)
- `ECTO_SSL_MODE=disable` when using private Postgres networking, adjust if required
- `ETHEREUM_JSONRPC_VARIANT=anvil`
- `ETHEREUM_JSONRPC_HTTP_URL=https://mainnetproetech-staging-production.up.railway.app/rpc`
- `CHAIN_ID=1`
- `NETWORK=Ethereum`
- `SUBNETWORK=MainLab Fork`
- `COIN=ETH`
- `COIN_NAME=Ether`
- `SECRET_KEY_BASE` = new random secret of at least 64 bytes
- `DISABLE_WEBAPP=true`
- `DISABLE_MARKET=true`
- `API_V2_ENABLED=true`
- `INDEXER_DISABLE_PENDING_TRANSACTIONS_FETCHER=true`
- `INDEXER_DISABLE_INTERNAL_TRANSACTIONS_FETCHER=true`
- `FIRST_BLOCK` = confirmed indexing start block. Do not guess and do not use zero unless a genesis scan is intentional.

The following are optional overrides; the startup script supplies safe defaults:
- `ETHEREUM_JSONRPC_HTTP_URLS` (defaults to `ETHEREUM_JSONRPC_HTTP_URL`)
- `ETHEREUM_JSONRPC_ETH_CALL_URL` (defaults to `ETHEREUM_JSONRPC_HTTP_URL`)
- `ETHEREUM_JSONRPC_DISABLE_ARCHIVE_BALANCES=true`

Do not configure `ETHEREUM_JSONRPC_TRACE_URL` as a substitute for the HTTP endpoint. It is not consumed by the upstream Anvil transport configuration. WebSocket is optional for this catch-up/indexing setup; without `ETHEREUM_JSONRPC_WS_URL`, Blockscout uses its configured catch-up polling.

## Staging database safety and numeric precision
The startup script runs the normal Blockscout migrations using the direct database URL, then checks `current_database()`. It refuses to start if the connected database is not exactly `blockscout_staging`.

On that isolated database only, it widens `blocks.difficulty` and `blocks.total_difficulty` from Blockscout's upstream `NUMERIC(50,0)` to `NUMERIC(78,0)`. Ethereum JSON-RPC quantities are uint256 values and can require up to 78 decimal digits. The change widens precision without changing stored values. It is idempotent and does not rewrite RPC responses, block headers, hashes, or production databases.

Keep `DATABASE_UNPOOLED_URL` pointed at the direct connection for migrations. The normal `DATABASE_URL` remains the runtime connection used by Blockscout after startup.

## Indexing boundary
The precise fork indexing boundary must be confirmed before indexing. The live Anvil fork inherits Mainnet state; indexing from genesis could trigger an enormous scan of inherited history.

## Limitations
- The direct-funding route modifies USDT storage and ETH balance without creating a transaction or Transfer event. Those injected balances appear in the live balance cards, not as historical movements.
- Actual transactions and ERC-20 Transfer logs can be indexed. Internal traces are not available through the current safe public Anvil gateway.
- The unified gateway is read-only and never receives the Anvil admin token.
