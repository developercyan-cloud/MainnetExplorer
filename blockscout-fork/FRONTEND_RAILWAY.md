# Blockscout frontend on Railway (isolated staging)

The backend service in this folder is intentionally API-only (`DISABLE_WEBAPP=true`). The modern Blockscout UI is a separate official frontend container; do not try to copy a frontend manifest into the backend image.

## Add a separate Railway service

1. In the same isolated Railway project/environment as `MainNet-Blockscout Copy`, add a new service using the Docker image `ghcr.io/blockscout/frontend:latest`.
2. Name it `MainNet-Blockscout-Frontend Copy`.
3. Expose container port `3000` and generate a Railway public domain for the frontend.
4. Keep the existing backend service and `blockscout_staging` database. Do not attach or migrate the production database.

## Frontend environment

Set these variables on the new frontend service. Replace the two host placeholders with the actual Railway domains/service hostnames; do not include a scheme or path in host-only variables.

```env
PORT=3000
NEXT_PUBLIC_APP_PROTOCOL=https
NEXT_PUBLIC_APP_HOST=<FRONTEND_PUBLIC_HOST>
NEXT_PUBLIC_API_PROTOCOL=https
NEXT_PUBLIC_API_HOST=<BACKEND_PUBLIC_HOST>
NEXT_PUBLIC_API_WEBSOCKET_PROTOCOL=wss
NEXT_PUBLIC_NETWORK_NAME=Ethereum MainLab Fork
NEXT_PUBLIC_NETWORK_SHORT_NAME=MainLab
NEXT_PUBLIC_NETWORK_ID=1
NEXT_PUBLIC_NETWORK_CURRENCY_NAME=Ether
NEXT_PUBLIC_NETWORK_CURRENCY_SYMBOL=ETH
NEXT_PUBLIC_NETWORK_CURRENCY_DECIMALS=18
NEXT_PUBLIC_NETWORK_RPC_URL=https://mainnetproetech-staging-production.up.railway.app/rpc
```

The browser must be able to reach the backend API host. If the backend is kept private, use Railway private networking and the frontend's Next.js API proxy (`NEXT_PUBLIC_USE_NEXT_JS_PROXY=true`) for this isolated staging environment, with `NEXT_PUBLIC_API_HOST` set to the backend's Railway private hostname. Blockscout documents that proxy mode can affect performance, so do not use it as a production optimization.

## Validation

- Frontend root URL returns the Blockscout UI (not the backend API response).
- Browser network requests to the Core API succeed without CORS or 502 errors.
- Backend `/api/v2/blocks` returns indexed block data.
- Backend remains connected only to `blockscout_staging`.
- Chain ID displayed by the UI is `1`.

The backend's `cache_manifest.json` warning is not fixed by changing its Dockerfile: the UI assets belong to the separate frontend image. Keep `DISABLE_WEBAPP=true` on the backend.
