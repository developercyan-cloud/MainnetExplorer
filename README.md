# MainNet Lab Explorer — Unified Blockscout Explorer

A single search interface for Ethereum Mainnet and the MainLab Anvil fork.

## Automatic network selection
- Address searches check Ethereum Mainnet first using the official Blockscout API v2.
- Mainnet is selected when it has indexed transactions, ERC-20 transfers, a positive ETH balance, or token holdings.
- If Mainnet has no activity, the gateway checks the MainLab Blockscout indexer and the fork RPC for ETH and official USDT balances.
- Mainnet upstream failures are returned as errors; they are never interpreted as "no activity".
- The interface contains no network selector. A small source label identifies the origin of displayed data.

When both chains have activity, Ethereum Mainnet takes priority as requested. Values are never combined across chains.

## Repository services
1. **Gateway/UI** — repository root; serves one interface and automatic search.
2. **Blockscout fork backend** — root directory `/blockscout-fork`; official Blockscout backend for MainLab.

Add a Railway PostgreSQL service for the Blockscout backend. Connect the gateway to the backend using Railway private networking.

## Railway deployment
### Blockscout backend
- Create a persistent PostgreSQL service.
- Add a service from this repository and set Root Directory to `/blockscout-fork`.
- Configure variables listed in `blockscout-fork/README.md`.
- Keep its HTTP service private.
- Add a persistent volume at `/app/dets` if available.
- Use a fresh, isolated PostgreSQL database for the current testnet indexing epoch. Read `blockArchive.baselineNumber` from the RPC `/health` response and set Blockscout `FIRST_BLOCK` to that value plus one. Never reuse a database indexed from a different fork baseline, and do not set `FIRST_BLOCK=0`.

### Gateway and UI
- Add another Railway service from this repository with Root Directory `/`.
- It builds from the root Dockerfile.
- Set:
```env
MAINNET_BLOCKSCOUT_API=https://eth.blockscout.com/api/v2
FORK_BLOCKSCOUT_API=http://YOUR_BLOCKSCOUT_PRIVATE_HOST:4000/api/v2
FORK_RPC_URL=https://mainnetproetech-production.up.railway.app/rpc
USDT_CONTRACT=0xdAC17F958D2ee523a2206206994597C13D831ec7
```
- Optionally set `MAINNET_RPC_URL` to an Ethereum Mainnet JSON-RPC provider for direct ETH/USDT balance reads.
- Expose a public domain only for the gateway/UI.

## API routes
- `GET /health`
- `GET /api/search?q=<address|txHash|blockNumber>`
- `GET /api/address/:address`
- `GET /api/address/:address/transactions`
- `GET /api/address/:address/token-transfers`
- `GET /api/tx/:hash?source=fork|mainnet`
- `GET /api/block/:id?source=fork|mainnet`

The optional `source` parameter is internal context for links, not a visible network selector.

## Data/indexing limitations
- Mainnet and fork both use Chain ID 1; network identity comes from the source endpoint, never Chain ID alone.
- Fork balances are read directly from Anvil RPC. Direct funding changes USDT storage and ETH account balance but does not create a transaction or Transfer event. It appears in the balance cards, not movement history.
- Only actual transactions and logs can be indexed as movements. Internal ETH traces require trace RPC methods; the existing safe public Anvil gateway may not expose them.
- Gateway responses include recent indexed items and Blockscout pagination data.
- The current project is read-only. It never uses `ADMIN_TOKEN`, calls admin endpoints or submits transactions.

## Official upstream
- Blockscout: https://github.com/blockscout/blockscout
- API v2: https://docs.blockscout.com/devs/apis
- Docker deployment: https://github.com/blockscout/blockscout/tree/master/docker-compose
