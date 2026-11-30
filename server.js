import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const MAINNET_API = (process.env.MAINNET_BLOCKSCOUT_API || 'https://eth.blockscout.com/api/v2').replace(/\/$/, '');
const FORK_API = (process.env.FORK_BLOCKSCOUT_API || '').replace(/\/$/, '');
const FORK_RPC = (process.env.FORK_RPC_URL || '').replace(/\/$/, '');
const MAINNET_RPC = (process.env.MAINNET_RPC_URL || '').replace(/\/$/, '');
const USDT = (process.env.USDT_CONTRACT || '0xdAC17F958D2ee523a2206206994597C13D831ec7').toLowerCase();
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 12000);
const CACHE_TTL_MS = Number(process.env.DETECTION_CACHE_TTL_MS || 15000);
const cache = new Map();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: '128kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

const isAddress = value => /^0x[a-fA-F0-9]{40}$/.test(value || '');
const isHash = value => /^0x[a-fA-F0-9]{64}$/.test(value || '');
const isBlockNumber = value => /^(0|[1-9]\d{0,15})$/.test(value || '');
const toBigInt = value => { try { return BigInt(value || '0'); } catch { return 0n; } };
const positive = value => toBigInt(value) > 0n;
const hexToDecimal = value => { try { return BigInt(value || '0x0').toString(); } catch { return '0'; } };
function formatUnits(raw, decimals = 18) {
  const n = toBigInt(raw), base = 10n ** BigInt(decimals);
  const whole = n / base;
  const fraction = (n % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
const urlFor = (base, endpoint, query = '') => `${base}/${endpoint.replace(/^\//, '')}${query}`;

async function getJson(url, label) {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (response.status === 404) return { notFound: true, data: null };
  if (!response.ok) throw Object.assign(new Error(`${label} returned HTTP ${response.status}`), { status: response.status, upstream: label });
  return { data: await response.json(), notFound: false };
}
async function rpc(url, method, params = []) {
  if (!url) throw new Error('RPC URL is not configured');
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(body.error.message || `RPC error ${body.error.code}`);
  return body.result;
}
async function readBalances(rpcUrl, address) {
  if (!rpcUrl) return null;
  const data = `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}`;
  const [eth, usdt] = await Promise.all([
    rpc(rpcUrl, 'eth_getBalance', [address, 'latest']),
    rpc(rpcUrl, 'eth_call', [{ to: USDT, data }, 'latest'])
  ]);
  const ethRaw = hexToDecimal(eth), usdtRaw = hexToDecimal(usdt);
  return { ethRaw, eth: formatUnits(ethRaw, 18), usdtRaw, usdt: formatUnits(usdtRaw, 6) };
}
async function blockscoutSnapshot(api, address, label) {
  const [addressRes, txRes, transferRes, tokenRes] = await Promise.all([
    getJson(urlFor(api, `addresses/${address}`), `${label} address`),
    getJson(urlFor(api, `addresses/${address}/transactions`, '?items_count=50'), `${label} transactions`),
    getJson(urlFor(api, `addresses/${address}/token-transfers`, '?items_count=50'), `${label} token transfers`),
    getJson(urlFor(api, `addresses/${address}/token-balances`), `${label} token balances`)
  ]);
  const a = addressRes.data || {}, transactions = txRes.data?.items || [];
  const tokenTransfers = transferRes.data?.items || [], tokenBalances = Array.isArray(tokenRes.data) ? tokenRes.data : [];
  const txCount = Number(a.transactions_count || a.transaction_count || 0), nativeRaw = String(a.coin_balance || '0');
  const hasActivity = txCount > 0 || transactions.length > 0 || tokenTransfers.length > 0 ||
    positive(nativeRaw) || tokenBalances.some(item => positive(item.value || item.balance || '0'));
  return {
    addressData: a, transactions, tokenTransfers, tokenBalances, txCount, hasActivity, nativeRaw,
    transactionsNext: txRes.data?.next_page_params || null,
    tokenTransfersNext: transferRes.data?.next_page_params || null,
    transferCount: Number(a.token_transfers_count || 0)
  };
}
async function getSnapshot(source, address) {
  const api = source === 'mainnet' ? MAINNET_API : FORK_API;
  if (!api) throw new Error('FORK_BLOCKSCOUT_API is not configured');
  const [indexed, direct] = await Promise.all([
    blockscoutSnapshot(api, address, source),
    source === 'fork' ? readBalances(FORK_RPC, address) :
      (MAINNET_RPC ? readBalances(MAINNET_RPC, address) : Promise.resolve(null))
  ]);
  const usdtToken = indexed.tokenBalances.find(t =>
    String(t.token?.address_hash || t.token?.address || t.contract_address || '').toLowerCase() === USDT);
  const ethRaw = direct?.ethRaw ?? indexed.nativeRaw;
  const usdtRaw = direct?.usdtRaw ?? (usdtToken ? String(usdtToken.value || usdtToken.balance || '0') : null);
  const usdtDecimals = Number(usdtToken?.token?.decimals ?? usdtToken?.decimals ?? 6);
  return {
    source,
    hasActivity: indexed.hasActivity || positive(ethRaw) || (usdtRaw !== null && positive(usdtRaw)),
    address: indexed.addressData,
    balances: {
      ethRaw: String(ethRaw), eth: direct?.eth ?? formatUnits(ethRaw, 18),
      usdtRaw, usdt: direct?.usdt ?? (usdtRaw !== null ? formatUnits(usdtRaw, usdtDecimals) : null),
      usdtContract: USDT, tokenBalances: indexed.tokenBalances
    },
    counts: { transactions: indexed.txCount, tokenTransfers: indexed.transferCount || indexed.tokenTransfers.length, tokens: indexed.tokenBalances.length },
    transactions: indexed.transactions, tokenTransfers: indexed.tokenTransfers,
    transactionsNext: indexed.transactionsNext, tokenTransfersNext: indexed.tokenTransfersNext,
    indexerAvailable: true
  };
}
async function resolveAddress(address, forceSource = '') {
  const key = `${address.toLowerCase()}:${forceSource}`, cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  if (forceSource === 'mainnet' || forceSource === 'fork') {
    const result = await getSnapshot(forceSource, address);
    cache.set(key, { at: Date.now(), value: result });
    return result;
  }
  const mainnet = await getSnapshot('mainnet', address);
  if (mainnet.hasActivity) { cache.set(key, { at: Date.now(), value: mainnet }); return mainnet; }
  const fork = await getSnapshot('fork', address);
  const selected = fork.hasActivity ? fork : { ...fork, empty: true };
  cache.set(key, { at: Date.now(), value: selected });
  return selected;
}
async function findTransaction(hash, source = '') {
  for (const current of (source ? [source] : ['mainnet', 'fork'])) {
    const api = current === 'mainnet' ? MAINNET_API : FORK_API;
    if (!api) continue;
    const result = await getJson(urlFor(api, `transactions/${hash}`), `${current} transaction`);
    if (result.data) return { source: current, data: result.data };
  }
  return null;
}
async function findBlock(id, source = '') {
  for (const current of (source ? [source] : ['mainnet', 'fork'])) {
    const api = current === 'mainnet' ? MAINNET_API : FORK_API;
    if (!api) continue;
    const result = await getJson(urlFor(api, `blocks/${encodeURIComponent(id)}`), `${current} block`);
    if (result.data) return { source: current, data: result.data };
  }
  return null;
}
function sendError(res, error) {
  res.status(error.status === 404 ? 404 : 502).json({ error: error.message || 'Upstream request failed', code: error.upstream || 'UPSTREAM_ERROR' });
}
app.get('/health', (_req, res) => res.json({
  ok: true, service: 'MainNet Lab Unified Explorer', mainnetConfigured: Boolean(MAINNET_API),
  forkIndexerConfigured: Boolean(FORK_API), forkRpcConfigured: Boolean(FORK_RPC), usdtContract: USDT
}));
app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim(), source = String(req.query.source || '');
  if (source && !['mainnet', 'fork'].includes(source)) return res.status(400).json({ error: 'Invalid source.' });
  if (isAddress(q)) {
    try { return res.json({ type: 'address', ...(await resolveAddress(q, source)) }); }
    catch (error) { return sendError(res, error); }
  }
  if (isHash(q)) {
    try {
      const found = await findTransaction(q, source);
      if (!found) return res.status(404).json({ error: 'Transaction not found in Ethereum Mainnet or MainLab Fork.' });
      return res.json({ type: 'transaction', ...found });
    } catch (error) { return sendError(res, error); }
  }
  if (isBlockNumber(q)) {
    try {
      const found = await findBlock(q, source);
      if (!found) return res.status(404).json({ error: 'Block not found.' });
      return res.json({ type: 'block', ...found });
    } catch (error) { return sendError(res, error); }
  }
  return res.status(400).json({ error: 'Enter a valid Ethereum address, transaction hash, or block number.' });
});
app.get('/api/address/:address', async (req, res) => {
  if (!isAddress(req.params.address)) return res.status(400).json({ error: 'Invalid Ethereum address.' });
  try { return res.json(await resolveAddress(req.params.address, String(req.query.source || ''))); }
  catch (error) { return sendError(res, error); }
});
app.get('/api/address/:address/transactions', async (req, res) => {
  if (!isAddress(req.params.address)) return res.status(400).json({ error: 'Invalid Ethereum address.' });
  try {
    const snap = await resolveAddress(req.params.address, String(req.query.source || ''));
    const params = new URLSearchParams({ items_count: '50' });
    if (req.query.cursor) params.set('cursor', String(req.query.cursor));
    const page = await getJson(urlFor(snap.source === 'mainnet' ? MAINNET_API : FORK_API,
      `addresses/${req.params.address}/transactions`, `?${params}`), 'address transactions');
    return res.json({ source: snap.source, ...(page.data || { items: [] }) });
  } catch (error) { return sendError(res, error); }
});
app.get('/api/address/:address/token-transfers', async (req, res) => {
  if (!isAddress(req.params.address)) return res.status(400).json({ error: 'Invalid Ethereum address.' });
  try {
    const snap = await resolveAddress(req.params.address, String(req.query.source || ''));
    const page = await getJson(urlFor(snap.source === 'mainnet' ? MAINNET_API : FORK_API,
      `addresses/${req.params.address}/token-transfers`, '?items_count=50'), 'address token transfers');
    return res.json({ source: snap.source, ...(page.data || { items: [] }) });
  } catch (error) { return sendError(res, error); }
});
app.get('/api/tx/:hash', async (req, res) => {
  if (!isHash(req.params.hash)) return res.status(400).json({ error: 'Invalid transaction hash.' });
  try { const f = await findTransaction(req.params.hash, String(req.query.source || '')); return f ? res.json(f) : res.status(404).json({ error: 'Transaction not found.' }); }
  catch (error) { return sendError(res, error); }
});
app.get('/api/block/:id', async (req, res) => {
  const id = String(req.params.id);
  if (!isBlockNumber(id) && !isHash(id)) return res.status(400).json({ error: 'Invalid block number or hash.' });
  try { const f = await findBlock(id, String(req.query.source || '')); return f ? res.json(f) : res.status(404).json({ error: 'Block not found.' }); }
  catch (error) { return sendError(res, error); }
});
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, '0.0.0.0', () => console.log(`MainNet Lab Unified Explorer listening on ${PORT}`));
