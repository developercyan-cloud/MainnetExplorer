import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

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
  const maxRetries = 4;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (response.status === 429 && attempt < maxRetries) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(10000, retryAfter * 1000)
        : Math.min(8000, 500 * (2 ** attempt));
      await new Promise(resolve => setTimeout(resolve, delay));
      continue;
    }
    if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
    const body = await response.json();
    if (body.error) {
      if ((body.error.code === 429 || /rate.?limit|too many requests/i.test(body.error.message || '')) && attempt < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, Math.min(8000, 500 * (2 ** attempt))));
        continue;
      }
      throw new Error(body.error.message || `RPC error ${body.error.code}`);
    }
    return body.result;
  }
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
    if (req.query.cursor) {
      let cursor = {};
      try { cursor = JSON.parse(String(req.query.cursor)); } catch { cursor = {}; }
      for (const [key, value] of Object.entries(cursor)) params.set(key, String(value));
    }
    const page = await getJson(urlFor(snap.source === 'mainnet' ? MAINNET_API : FORK_API,
      `addresses/${req.params.address}/transactions`, `?${params}`), 'address transactions');
    return res.json({ source: snap.source, ...(page.data || { items: [] }) });
  } catch (error) { return sendError(res, error); }
});
app.get('/api/address/:address/token-transfers', async (req, res) => {
  if (!isAddress(req.params.address)) return res.status(400).json({ error: 'Invalid Ethereum address.' });
  try {
    const snap = await resolveAddress(req.params.address, String(req.query.source || ''));
    const params = new URLSearchParams({ items_count: '50' });
    if (req.query.cursor) {
      let cursor = {};
      try { cursor = JSON.parse(String(req.query.cursor)); } catch { cursor = {}; }
      for (const [key, value] of Object.entries(cursor)) params.set(key, String(value));
    }
    const page = await getJson(urlFor(snap.source === 'mainnet' ? MAINNET_API : FORK_API,
      `addresses/${req.params.address}/token-transfers`, `?${params}`), 'address token transfers');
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

/* Read-only administrator console. Mutating Anvil operations are intentionally not exposed here. */
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || '';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '';
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || '';
const MAINNETPROETECH_URL = (process.env.MAINNETPROETECH_URL || 'http://mainnetproetech.railway.internal:8080').replace(/\/$/, '');
const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;
const ADMIN_LOGIN_WINDOW_MS = 15 *  60 * 1000;
const ADMIN_LOGIN_MAX = 8;
const loginAttempts = new Map();
const adminReady = Boolean(ADMIN_USERNAME && ADMIN_PASSWORD_HASH && ADMIN_SESSION_SECRET.length >= 32);
const adminCookie = 'mnl_admin_session';

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}
function signAdminPayload(payload) {
  return createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
}
function makeAdminSession(username) {
  const payload = Buffer.from(JSON.stringify({
    username, exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS,
    csrf: Buffer.from(cryptoRandomBytes(24)).toString('base64url')
  })).toString('base64url');
  return { token: payload + '.' + signAdminPayload(payload) };
}
function cryptoRandomBytes(size) { return randomBytes(size); }
function readAdminSession(req) {
  if (!adminReady) return null;
  const raw = String(req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(adminCookie + '='));
  if (!raw) return null;
  const token = decodeURIComponent(raw.slice(adminCookie.length + 1));
  const parts = token.split('.');
  if (parts.length !== 2 || !safeEqual(signAdminPayload(parts[0]), parts[1])) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!data.username || data.username !== ADMIN_USERNAME || !data.csrf || data.exp < Math.floor(Date.now()/1000)) return null;
    return data;
  } catch { return null; }
}
function requireAdminSession(req, res, next) {
  const session = readAdminSession(req);
  if (!session) return res.status(401).json({ error: 'Admin authentication required.' });
  req.adminSession = session;
  next();
}
function requireAdminCsrf(req, res, next) {
  if (!safeEqual(req.get('x-csrf-token') || '', req.adminSession.csrf)) {
    return res.status(403).json({ error: 'Invalid CSRF token.' });
  }
  next();
}
function verifyAdminPassword(password) {
  const parts = ADMIN_PASSWORD_HASH.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    if (salt.length < 16 || expected.length !== 64) return false;
    const actual = scryptSync(password, salt, expected.length);
    return timingSafeEqual(actual, expected);
  } catch { return false; }
}
function loginAllowed(ip) {
  const now = Date.now();
  const old = loginAttempts.get(ip) || { count: 0, start: now };
  if (now - old.start > ADMIN_LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, start: now });
    return true;
  }
  if (old.count >= ADMIN_LOGIN_MAX) return false;
  old.count += 1;
  loginAttempts.set(ip, old);
  return true;
}
function setAdminCookie(res, token) {
  res.setHeader('Set-Cookie', `${adminCookie}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ADMIN_SESSION_TTL_SECONDS}`);
}
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.post('/api/admin/login', (req, res) => {
  if (!adminReady) return res.status(503).json({ error: 'Admin console is not configured. Set ADMIN_USERNAME, ADMIN_PASSWORD_HASH and ADMIN_SESSION_SECRET.' });
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (!loginAllowed(ip)) return res.status(429).json({ error: 'Too many login attempts. Try again in 15 minutes.' });
  const username = String(req.body?.username || '');
  const password = String(req.body?.password || '');
  if (!safeEqual(username, ADMIN_USERNAME) || !verifyAdminPassword(password)) {
    console.warn('ADMIN_LOGIN_FAILED', { ip, at: new Date().toISOString() });
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  loginAttempts.delete(ip);
  const session = makeAdminSession(username);
  setAdminCookie(res, session.token);
  console.info('ADMIN_LOGIN_SUCCESS', { username, ip, at: new Date().toISOString() });
  return res.json({ ok: true, username, expiresIn: ADMIN_SESSION_TTL_SECONDS });
});
app.get('/api/admin/session', requireAdminSession, (req, res) => res.json({
  authenticated: true, username: req.adminSession.username, csrfToken: req.adminSession.csrf,
  expiresAt: new Date(req.adminSession.exp * 1000).toISOString()
}));
app.post('/api/admin/logout', requireAdminSession, requireAdminCsrf, (req, res) => {
  res.setHeader('Set-Cookie', `${adminCookie}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
  console.info('ADMIN_LOGOUT', { username: req.adminSession.username, at: new Date().toISOString() });
  res.json({ ok: true });
});
app.get('/api/admin/overview', requireAdminSession, async (_req, res) => {
  try {
    const response = await fetch(`${MAINNETPROETECH_URL}/health`, {
      headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`MainnetProEtech health returned HTTP ${response.status}`);
    const health = await response.json();
    return res.json({
      explorer: { ok: true, service: 'MainNet Lab Explorer' },
      anvil: {
        ok: health.ok === true, chainId: Number(health.chainId || 0),
        blockNumber: Number(health.blockNumber || 0),
        network: 'Isolated Ethereum Mainnet fork',
        warning: 'TEST ENVIRONMENT ONLY — balances are virtual and are not real funds.'
      },
      connection: { mode: 'Railway private network', reachable: true }
    });
  } catch (error) {
    console.warn('ADMIN_OVERVIEW_UPSTREAM_ERROR', String(error.message || error));
    return res.status(503).json({
      explorer: { ok: true, service: 'MainNet Lab Explorer' },
      anvil: { ok: false, chainId: null, blockNumber: null, warning: 'TEST ENVIRONMENT ONLY' },
      connection: { mode: 'Railway private network', reachable: false },
      error: 'Could not reach MainnetProEtech over the private network.'
    });
  }
});
app.get('/api/admin/wallet/:address', requireAdminSession, async (req, res) => {
  const address = req.params.address;
  if (!isAddress(address)) return res.status(400).json({ error: 'Invalid Ethereum address.' });
  try {
    // Reuse the unified resolver: Mainnet first, then Fork only when Mainnet has no activity.
    const snapshot = await resolveAddress(address);
    const selectedApi = snapshot.source === 'mainnet' ? MAINNET_API : FORK_API;
    let transactions = snapshot.transactions || [];
    let tokenTransfers = snapshot.tokenTransfers || [];
    let forkScan = null;
    if (snapshot.source === 'fork' && FORK_RPC && transactions.length === 0 && tokenTransfers.length === 0) {
      const scanned = await scanForkWalletHistory(address);
      transactions = scanned.transactions;
      tokenTransfers = scanned.tokenTransfers;
      forkScan = scanned.scan;
    }
    const accountNonce = snapshot.source === 'fork' && FORK_RPC
      ? Number.parseInt(await rpc(FORK_RPC, 'eth_getTransactionCount', [address, 'latest']), 16)
      : null;
    const transactionCount = Math.max(Number(snapshot.counts.transactions || 0), transactions.length);
    const transferCount = Math.max(Number(snapshot.counts.tokenTransfers || 0), tokenTransfers.length);
    return res.json({
      address, source: snapshot.source, chainId: 1,
      balances: snapshot.balances, transactionCount, accountNonce,
      counts: { ...snapshot.counts, transactions: transactionCount, tokenTransfers: transferCount },
      transactions, tokenTransfers, forkScan,
      transactionsNext: snapshot.transactionsNext,
      tokenTransfersNext: snapshot.tokenTransfersNext,
      indexerConfigured: Boolean(selectedApi)
    });
  } catch (error) {
    return res.status(502).json({ error: String(error.message || 'Wallet lookup failed').slice(0, 240) });
  }
});


/* Read-only transaction monitor with ERC-20 Transfer decoding. */
const TX_TOKENS = {
  '0xdac17f958d2ee523a2206206994597c13d831ec7': { symbol: 'USDT', decimals: 6 },
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': { symbol: 'USDC', decimals: 6 }
};
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
function decodeTokenTransfers(receipt) {
  return (receipt?.logs || []).flatMap(log => {
    const token = TX_TOKENS[String(log.address || '').toLowerCase()];
    if (!token || String(log.topics?.[0] || '').toLowerCase() !== TRANSFER_TOPIC || log.topics.length < 3) return [];
    const from = '0x' + log.topics[1].slice(-40);
    const to = '0x' + log.topics[2].slice(-40);
    const raw = hexToDecimal(log.data);
    return [{ token: token.symbol, contract: log.address, from, to, raw, amount: formatUnits(raw, token.decimals) }];
  });
}

// Bounded, read-only fallback for wallet history when the Fork indexer has no rows.
async function scanForkWalletHistory(address) {
  const latest = Number.parseInt(await rpc(FORK_RPC, 'eth_blockNumber'), 16);
  const configured = Number.parseInt(process.env.FORK_WALLET_SCAN_BLOCKS || '100', 10);
  const maxBlocks = Math.min(500, Math.max(1, Number.isFinite(configured) ? configured : 100));
  const start = Math.max(0, latest - maxBlocks + 1);
  const target = address.toLowerCase();
  const padded = '0x' + target.slice(2).padStart(64, '0');
  const found = new Map();
  let scannedBlocks = 0;

  // First collect native ETH transactions from recent Fork blocks.
  const batchSize = 4;
  for (let fromBlock = latest; fromBlock >= start; fromBlock -= batchSize) {
    const nums = Array.from({ length: Math.min(batchSize, fromBlock - start + 1) }, (_, i) => fromBlock - i);
    const blocks = await Promise.all(nums.map(n =>
      rpc(FORK_RPC, 'eth_getBlockByNumber', [`0x${n.toString(16)}`, true])
    ));
    scannedBlocks += nums.length;
    for (const block of blocks.filter(Boolean)) {
      const timestamp = block.timestamp ? Number.parseInt(block.timestamp, 16) : null;
      for (const tx of block.transactions || []) {
        const from = String(tx.from || '').toLowerCase();
        const to = String(tx.to || '').toLowerCase();
        if (from !== target && to !== target) continue;
        found.set(tx.hash, {
          hash: tx.hash, timestamp, blockNumber: Number.parseInt(tx.blockNumber || block.number, 16),
          from: tx.from, to: tx.to, value: formatUnits(hexToDecimal(tx.value), 18),
          status: 'UNKNOWN', token: 'ETH'
        });
      }
    }
  }

  // ERC-20 transfers may not mention the wallet in tx.from/tx.to.
  // Search indexed Transfer event topics for the wallet as sender and recipient.
  // The configured free RPC tier accepts eth_getLogs ranges of at most 10 blocks.
  // Split every token/topic query into compliant chunks to avoid HTTP 400 errors.
  const logChunkSize = 10;
  for (const [contract, token] of Object.entries(TX_TOKENS)) {
    for (const walletTopic of [1, 2]) {
      const topics = walletTopic === 1
        ? [TRANSFER_TOPIC, padded]
        : [TRANSFER_TOPIC, null, padded];
      for (let logFrom = start; logFrom <= latest; logFrom += logChunkSize) {
        const logTo = Math.min(latest, logFrom + logChunkSize - 1);
        const logs = await rpc(FORK_RPC, 'eth_getLogs', [{
          fromBlock: `0x${logFrom.toString(16)}`,
          toBlock: `0x${logTo.toString(16)}`,
          address: contract,
          topics
        }]);
        for (const log of logs || []) {
          const from = '0x' + log.topics[1].slice(-40);
          const to = '0x' + log.topics[2].slice(-40);
          const raw = hexToDecimal(log.data);
          const transfer = {
            token: token.symbol, contract, from, to, raw,
            amount: formatUnits(raw, token.decimals)
          };
          const existing = found.get(log.transactionHash) || {
            hash: log.transactionHash,
            timestamp: null,
            blockNumber: Number.parseInt(log.blockNumber, 16),
            from: null, to: contract, value: '0',
            status: 'UNKNOWN', token: token.symbol
          };
          existing.tokenTransfers = [...(existing.tokenTransfers || []), transfer];
          found.set(log.transactionHash, existing);
        }
      }
    }
  }

  const transactions = [];
  for (const tx of found.values()) {
    try {
      const [receipt, fullTx] = await Promise.all([
        rpc(FORK_RPC, 'eth_getTransactionReceipt', [tx.hash]),
        rpc(FORK_RPC, 'eth_getTransactionByHash', [tx.hash])
      ]);
      const transfers = tx.tokenTransfers || decodeTokenTransfers(receipt).filter(t =>
        t.from.toLowerCase() === target || t.to.toLowerCase() === target);
      const block = tx.timestamp == null && tx.blockNumber != null
        ? await rpc(FORK_RPC, 'eth_getBlockByNumber', [`0x${tx.blockNumber.toString(16)}`, false])
        : null;
      transactions.push({
        ...tx,
        from: fullTx?.from || tx.from,
        to: fullTx?.to || tx.to,
        value: fullTx?.value ? formatUnits(hexToDecimal(fullTx.value), 18) : tx.value,
        timestamp: tx.timestamp ?? (block?.timestamp ? Number.parseInt(block.timestamp, 16) : null),
        status: receipt?.status === '0x1' ? 'SUCCESS' : receipt?.status === '0x0' ? 'FAILED' : 'UNKNOWN',
        tokenTransfers: transfers,
        asset: transfers.length ? [...new Set(transfers.map(t => t.token))].join(', ') : 'ETH',
        displayAmount: transfers.length ? transfers.map(t => `${t.amount} ${t.token}`).join(' · ') : `${tx.value} ETH`
      });
    } catch {
      transactions.push(tx);
    }
  }
  transactions.sort((a, b) => (b.blockNumber || 0) - (a.blockNumber || 0));
  const tokenTransfers = transactions.flatMap(tx => (tx.tokenTransfers || []).map(t => ({
    transaction_hash: tx.hash, timestamp: tx.timestamp, from: t.from, to: t.to,
    token: { symbol: t.token, decimals: TX_TOKENS[String(t.contract).toLowerCase()]?.decimals || 6 },
    total: { value: t.raw }, transaction_status: tx.status
  })));
  return { transactions, tokenTransfers, scan: {
    fromBlock: start, toBlock: latest, scannedBlocks,
    limited: start > 0,
    note: start > 0 ? 'Escaneo de bloques y eventos Transfer limitado al rango reciente configurado.' : 'Se revisó desde el bloque génesis.'
  }};
}
async function adminRpc(method, params = []) {
  const response = await fetch(`${MAINNETPROETECH_URL}/rpc`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Private RPC HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(body.error.message || 'Private RPC request failed');
  return body.result;
}
app.get('/api/admin/transactions/recent', requireAdminSession, async (req, res) => {
  const limit = Math.min(30, Math.max(1, Number.parseInt(req.query.limit || '20', 10) || 20));
  try {
    const latest = Number.parseInt(await adminRpc('eth_blockNumber'), 16);
    const blocks = await Promise.all(Array.from({length: 12}, (_, i) => latest - i).filter(n => n >= 0).map(n =>
      adminRpc('eth_getBlockByNumber', [`0x${n.toString(16)}`, true])));
    const txs = blocks.filter(Boolean).flatMap(block => (block.transactions || []).map(tx => ({
      hash: tx.hash, from: tx.from, to: tx.to, value: formatUnits(hexToDecimal(tx.value), 18),
      timestamp: block.timestamp ? Number.parseInt(block.timestamp, 16) : null,
      nonce: Number.parseInt(tx.nonce || '0x0', 16),
      blockNumber: Number.parseInt(tx.blockNumber || block.number, 16),
      gas: tx.gas ? Number.parseInt(tx.gas, 16) : null,
      gasPrice: tx.gasPrice ? hexToDecimal(tx.gasPrice) : null
    }))).sort((a,b) => b.blockNumber-a.blockNumber).slice(0, limit);
    const enriched = await Promise.all(txs.map(async tx => {
      try {
        const receipt = await adminRpc('eth_getTransactionReceipt', [tx.hash]);
        const transfers = decodeTokenTransfers(receipt);
        return { ...tx, status: receipt?.status === '0x1' ? 'SUCCESS' : receipt?.status === '0x0' ? 'FAILED' : 'PENDING',
          gasUsed: receipt?.gasUsed ? Number.parseInt(receipt.gasUsed, 16) : null,
          feeEth: receipt?.gasUsed && tx.gasPrice
            ? formatUnits((BigInt(receipt.gasUsed) * BigInt(tx.gasPrice)).toString(), 18) : null,
          tokenTransfers: transfers,
          asset: transfers.length ? transfers.map(t => t.token).filter((v,i,a)=>a.indexOf(v)===i).join(', ') : 'ETH',
          displayAmount: transfers.length ? transfers.map(t => `${t.amount} ${t.token}`).join(' · ') : `${tx.value} ETH`
        };
      } catch {
        return { ...tx, status: 'UNKNOWN', gasUsed: null, feeEth: null, tokenTransfers: [], asset: 'ETH', displayAmount: `${tx.value} ETH` };
      }
    }));
    return res.json({ chainId: 1, latestBlock: latest, scannedBlocks: blocks.filter(Boolean).length, transactions: enriched });
  } catch (error) {
    return res.status(503).json({ error: String(error.message || 'Transaction monitor unavailable').slice(0, 240) });
  }
});
app.get('/api/admin/transaction/:hash', requireAdminSession, async (req, res) => {
  if (!isHash(req.params.hash)) return res.status(400).json({ error: 'Invalid transaction hash.' });
  try {
    const [transaction, receipt] = await Promise.all([
      adminRpc('eth_getTransactionByHash', [req.params.hash]),
      adminRpc('eth_getTransactionReceipt', [req.params.hash])
    ]);
    if (!transaction) return res.status(404).json({ error: 'Transaction not found in the test fork.' });
    const transfers = decodeTokenTransfers(receipt);
    const txBlock = transaction.blockNumber ? await adminRpc('eth_getBlockByNumber', [transaction.blockNumber, false]) : null;
    return res.json({
      transaction: {
        hash: transaction.hash, from: transaction.from, to: transaction.to,
        timestamp: txBlock?.timestamp ? Number.parseInt(txBlock.timestamp, 16) : null,
        value: formatUnits(hexToDecimal(transaction.value), 18) + ' ETH',
        nonce: Number.parseInt(transaction.nonce || '0x0', 16),
        blockNumber: transaction.blockNumber ? Number.parseInt(transaction.blockNumber, 16) : null,
        gas: transaction.gas ? Number.parseInt(transaction.gas, 16) : null,
        gasPrice: transaction.gasPrice ? formatUnits(hexToDecimal(transaction.gasPrice), 9) + ' Gwei' : null,
        input: transaction.input
      },
      receipt: receipt ? {
        status: receipt.status === '0x1' ? 'SUCCESS' : receipt.status === '0x0' ? 'FAILED' : 'PENDING',
        gasUsed: receipt.gasUsed ? Number.parseInt(receipt.gasUsed, 16) : null,
        feeEth: receipt.gasUsed && transaction.gasPrice
          ? formatUnits((BigInt(receipt.gasUsed) * BigInt(transaction.gasPrice)).toString(), 18) : null,
        blockNumber: receipt.blockNumber ? Number.parseInt(receipt.blockNumber, 16) : null,
        contractAddress: receipt.contractAddress || null
      } : { status: 'PENDING' },
      tokenTransfers: transfers
    });
  } catch (error) {
    return res.status(503).json({ error: String(error.message || 'Transaction lookup failed').slice(0, 240) });
  }
});

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, '0.0.0.0', () => console.log(`MainNet Lab Unified Explorer listening on ${PORT}`));
