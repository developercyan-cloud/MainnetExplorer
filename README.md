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
- Determine the correct fork indexing start block before enabling indexing. Do not set `FIRST_BLOCK=0` blindly; this could scan inherited Ethereum history from genesis.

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

## Administrator console — read-only phase 1

The administrator interface is served by this same Explorer service at `/admin`. It does not modify the public RPC gateway or the Anvil service.

### Railway variables for the Explorer service

Set these variables only on the **MainNetExplorer** Railway service:

- `ADMIN_USERNAME`: the single administrator username.
- `ADMIN_PASSWORD_HASH`: a scrypt hash in the format `scrypt$<salt-hex>$<hash-hex>`. Generate it locally with `node scripts/hash-password.js`.
- `ADMIN_SESSION_SECRET`: a random secret of at least 32 characters. Generate locally with `openssl rand -hex 32`.
- `MAINNETPROETECH_URL`: `http://mainnetproetech.railway.internal:8080` (this is the default if omitted).

Do not put the administrator password itself in Railway. Do not share or commit any of these values. The session cookie is Secure, HttpOnly and SameSite=Strict; sessions expire after 8 hours. Login attempts are rate-limited in process memory.

### Phase 1 capabilities

- Admin login and logout.
- Private-network health check for MainnetProEtech.
- Chain ID and latest block display.
- Read-only ETH and USDT wallet balance lookup through the existing allowlisted `/rpc` gateway.
- Transaction and block lookup using the existing Explorer API.

The dashboard intentionally does not expose funding, transaction submission, snapshots, restore, impersonation or other state-changing actions. No `ADMIN_TOKEN` is sent to the browser or required for these read-only calls. The private service's public RPC allowlist remains unchanged.

### Deployment notes

1. Review and merge branch `feature/admin-dashboard-readonly` into `main` only after reviewing the changes.
2. Configure the four Explorer variables above in Railway.
3. Deploy the Explorer service.
4. Open `/admin`, sign in, and verify the Anvil service reports Chain ID `1`.
5. If the private health check fails, verify both Railway services have private networking enabled and that MainnetProEtech listens on port `8080`.

**Test environment warning:** balances displayed for MainLab are fork state only. They are not real ETH or USDT and cannot settle real payments.

## Official upstream
- Blockscout: https://github.com/blockscout/blockscout
- API v2: https://docs.blockscout.com/devs/apis
- Docker deployment: https://github.com/blockscout/blockscout/tree/master/docker-compose
