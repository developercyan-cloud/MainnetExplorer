FROM ghcr.io/blockscout/blockscout:latest
ENV PORT=4000
COPY start.sh /app/start.sh
RUN chmod 755 /app/start.sh
# The entrypoint runs Blockscout migrations and a database-name-guarded
# NUMERIC(78,0) widening for Ethereum uint256 difficulty fields before start.
CMD ["/app/start.sh"]
