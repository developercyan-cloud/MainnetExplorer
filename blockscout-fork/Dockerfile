# Pin the exact Blockscout release verified by the deployed logs.
# Do not use :latest: it can silently change runtime RPC configuration.
FROM ghcr.io/blockscout/blockscout:v9.0.2

ENV PORT=4000
COPY --chmod=755 start.sh /app/start.sh
# The entrypoint runs Blockscout migrations and a database-name-guarded
# NUMERIC(78,0) widening for Ethereum uint256 difficulty fields before start.
CMD ["/app/start.sh"]
