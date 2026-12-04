# Blockscout backend for MainLab Fork

Run the official Blockscout backend as a separate Railway service. Do not replace or modify the Anvil service.

## Railway setup
- Add a persistent Railway PostgreSQL service.
- **Attach the PostgreSQL data volume to the PostgreSQL service itself**, at that service's configured PostgreSQL data directory. A volume attached to the MainnetExplorer Node.js gateway or Blockscout backend does not persist the separate PostgreSQL service.
- Add this repository as a service with Root Directory `/blockscout-fork`.
- Build from the Dockerfile in this directory.
- Keep this backend private; the gateway connects over Railway private networking.
- Attach a persistent volume at `/app/dets` to the Blockscout backend if supported; this is separate from PostgreSQL's own data volume.

## Frontend

The modern Blockscout UI runs as a separate official frontend container. Follow [FRONTEND_RAILWAY.md](./FRONTEND_RAILWAY.md) to add the isolated staging frontend without changing this API backend.

## Required variables
- `PORT=4000`
- `DATABASE_URL` = Railway PostgreSQL pooled connection reference when PgBouncer is enabled; otherwise the normal PostgreSQL connection reference
- `DATABASE_UNPOOLED_URL` = Railway PostgreSQL direct connection reference (required when PgBouncer is enabled so the Dockerfile can run migrations outside transaction pooling)
- `ECTO_SSL_MODE=disable` when using private Postgres networking, adjust if required
- `ETHEREUM_JSONRPC_VARIANT=anvil`
- `ETHEREUM_JSONRPC_HTTP_URL=https://mainnetproetech-staging-production.up.railway.app/rpc`
- `ETHEREUM_JSONRPC_TRACE_URL=https://mainnetproetech-staging-production.up.railway.app/rpc`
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
- `FIRST_BLOCK` = the first locally mined Anvil block to index. After the RPC service initializes its archive, read `blockArchive.baselineNumber` from its `/health` response and set `FIRST_BLOCK` to that number plus one. This avoids scanning inherited Ethereum Mainnet history. Do not guess and do not use zero.

## Staging database safety and numeric precision
The startup script runs the normal Blockscout migrations using the direct database URL, then checks `current_database()`. It refuses to start if the connected database is not exactly `blockscout_staging`.

On that isolated database only, it widens `blocks.difficulty` and `blocks.total_difficulty` from Blockscout's upstream `NUMERIC(50,0)` to `NUMERIC(78,0)`. Ethereum JSON-RPC quantities are uint256 values and can require up to 78 decimal digits. The change widens precision without changing stored values. It is idempotent and does not rewrite RPC responses, block headers, hashes, or production databases.

Keep `DATABASE_UNPOOLED_URL` pointed at the direct connection for migrations. The normal `DATABASE_URL` remains the runtime connection used by Blockscout after startup.

## Indexing boundary
The precise fork indexing boundary must be confirmed before indexing. The live Anvil fork inherits Mainnet state; indexing from genesis could trigger an enormous scan of inherited history. The documented `FIRST_BLOCK` calculation starts indexing after the archived fork baseline.

## Limitations
The existing direct-funding route modifies USDT storage and ETH balance without creating a transaction or Transfer event. Those injected balances appear in the live balance cards, not as historical movements. Actual transactions and ERC-20 Transfer logs can be indexed. Internal traces may be unavailable because the public Anvil gateway restricts debug/admin methods.

The unified gateway is read-only and never receives the Anvil admin token.
