# Pin the exact Blockscout 9.0.2 image tag published in GHCR.
# Do not use :latest: it can silently change runtime RPC configuration.
FROM ghcr.io/blockscout/blockscout:9.0.2.commit.2ab549a6

ENV PORT=4000
COPY --chmod=755 start.sh /app/start.sh
# The entrypoint runs Blockscout migrations and a database-name-guarded
# NUMERIC(78,0) widening for Ethereum uint256 difficulty fields before start.
CMD ["/app/start.sh"]
