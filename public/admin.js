const $=id=>document.getElementById(id);
let csrfToken='';
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
async function api(url,options={}){const headers={accept:'application/json',...(options.body?{'content-type':'application/json'}:{}),...(csrfToken?{'x-csrf-token':csrfToken}:{}),...(options.headers||{})};const r=await fetch(url,{...options,headers,credentials:'same-origin'});const body=await r.json().catch(()=>({}));if(!r.ok)throw new Error(body.error||body.message||'Request failed');return body;}
function showDashboard(user){$('login-view').classList.add('hidden');$('dashboard-view').classList.remove('hidden');$('logout').classList.remove('hidden');$('admin-user').textContent=user;}
async function loadSession(){try{const s=await api('/api/admin/session');csrfToken=s.csrfToken;showDashboard(s.username);await loadOverview();}catch{$('login-view').classList.remove('hidden');}}
async function loadOverview(){try{const d=await api('/api/admin/overview');$('explorer-status').textContent='ONLINE';$('explorer-status').style.color='var(--green)';$('anvil-status').textContent=d.anvil.ok?'ONLINE':'OFFLINE';$('anvil-status').style.color=d.anvil.ok?'var(--green)':'var(--red)';$('anvil-network').textContent=d.connection.reachable?'Railway private network':'Private connection unavailable';$('chain-id').textContent=d.anvil.chainId??'—';$('block-number').textContent=d.anvil.blockNumber?.toLocaleString()??'—';}catch(e){$('explorer-status').textContent='ONLINE';$('anvil-status').textContent='UNAVAILABLE';$('anvil-status').style.color='var(--red)';$('anvil-network').textContent=e.message;}}
$('login-form').addEventListener('submit',async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button');const error=$('login-error');error.classList.add('hidden');button.disabled=true;try{await api('/api/admin/login',{method:'POST',body:JSON.stringify({username:$('username').value,password:$('password').value})});$('password').value='';await loadSession();}catch(err){error.textContent=err.message;error.classList.remove('hidden');}finally{button.disabled=false;}});
$('logout').addEventListener('click',async()=>{try{await api('/api/admin/logout',{method:'POST'});}catch{}location.href='/admin';});
let walletNextTx=null,walletNextTransfers=null,walletAddressCurrent='';
function walletDate(v){const d=v?new Date(v):null;return d&&!Number.isNaN(d.getTime())?d.toLocaleString('es-CO',{dateStyle:'short',timeStyle:'medium'}):'—';}
function walletIcon(s){s=String(s||'ETH').toUpperCase();return '<span class="tx-token-icon tx-token-'+esc(s.toLowerCase())+'">'+(s==='USDT'?'₮':s==='USDC'?'＄':'◆')+'</span>';}
function walletRender(d){
 const b=d.balances||{},source=d.source==='mainnet'?'ETHEREUM MAINNET':'ANVIL FORK';
 const tx=(d.transactions||[]).map(t=>({kind:'tx',hash:t.hash,date:t.timestamp,from:t.from?.hash||t.from||'',to:t.to?.hash||t.to||'',token:'ETH',amount:t.value?String(t.value):'0',status:t.status||t.result||'—'}));
 const transfers=(d.tokenTransfers||[]).map(t=>({kind:'token',hash:t.transaction_hash||t.tx_hash||'',date:t.timestamp,from:t.from?.hash||t.from||'',to:t.to?.hash||t.to||'',token:t.token?.symbol||t.token_symbol||'TOKEN',amount:t.total?.value&&t.token?.decimals?Number(t.total.value)/10**Number(t.token.decimals):t.total?.value||t.amount||'—',status:t.transaction_status||'SUCCESS'}));
 const rows=[...tx,...transfers].sort((a,b)=>new Date(b.date||0)-new Date(a.date||0));
 walletNextTx=d.transactionsNext;walletNextTransfers=d.tokenTransfersNext;
 const summary='<div class="wallet-source"><b>'+source+'</b><span>Datos separados por red · Solo lectura</span></div><div class="result-grid">'+[['DIRECCIÓN',d.address],['CHAIN ID',d.chainId],['SALDO ETH',(b.eth??'—')+' ETH'],['SALDO USDT',(b.usdt??'—')+' USDT'],['NONCE CUENTA',d.accountNonce??'—'],['TRANSACCIONES INDEXADAS',d.transactionCount??d.counts?.transactions??0],['TRANSFERENCIAS TOKEN',d.counts?.tokenTransfers??0]].map(([k,v])=>'<div class="result-item"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join('')+'</div>';
 const table='<div class="wallet-history"><div class="tx-detail-heading">HISTORIAL DE MOVIMIENTOS <span>'+rows.length+' cargados</span></div><div class="tx-table-wrap"><table class="tx-table"><thead><tr><th>FECHA</th><th>HASH</th><th>ORIGEN</th><th>DESTINO</th><th>TOKEN</th><th>IMPORTE</th><th>ESTADO</th></tr></thead><tbody>'+ (rows.length?rows.map(x=>'<tr><td>'+esc(walletDate(x.date))+'</td><td><button class="tx-hash wallet-hash" data-wallet-hash="'+esc(x.hash)+'">'+esc(x.hash?x.hash.slice(0,10)+'…'+x.hash.slice(-6):'—')+'</button></td><td>'+esc(x.from.slice(0,10)+'…'+x.from.slice(-5))+'</td><td>'+esc(x.to.slice(0,10)+'…'+x.to.slice(-5))+'</td><td>'+walletIcon(x.token)+' '+esc(x.token)+'</td><td>'+esc(x.amount)+'</td><td>'+esc(x.status)+'</td></tr>').join(''):'<tr><td colspan="7" class="tx-empty">No hay movimientos indexados en esta red.</td></tr>')+'</tbody></table></div><button type="button" id="wallet-load-more" class="quiet" '+(!walletNextTx&&!walletNextTransfers?'disabled':'')+'>Cargar más movimientos</button></div>';
 $('wallet-result').innerHTML=summary+table;
}
async function walletLoadMore(){
 const button=$('wallet-load-more');if(!button)return;button.disabled=true;button.textContent='Cargando…';
 try{
  const source=$('wallet-result').dataset.source;
  const [txPage,trPage]=await Promise.all([
   walletNextTx?api('/api/address/'+encodeURIComponent(walletAddressCurrent)+'/transactions?source='+source+'&cursor='+encodeURIComponent(JSON.stringify(walletNextTx))):Promise.resolve({items:[]}),
   walletNextTransfers?api('/api/address/'+encodeURIComponent(walletAddressCurrent)+'/token-transfers?source='+source+'&cursor='+encodeURIComponent(JSON.stringify(walletNextTransfers))):Promise.resolve({items:[]})
  ]);
  const currentTx=JSON.parse($('wallet-result').dataset.tx||'[]'),currentTr=JSON.parse($('wallet-result').dataset.tr||'[]');
  const mergedTx=[...currentTx,...(txPage.items||[])],mergedTr=[...currentTr,...(trPage.items||[])];
  $('wallet-result').dataset.tx=JSON.stringify(mergedTx);$('wallet-result').dataset.tr=JSON.stringify(mergedTr);
  const d=JSON.parse($('wallet-result').dataset.snapshot);d.transactions=mergedTx;d.tokenTransfers=mergedTr;d.transactionsNext=txPage.next_page_params||null;d.tokenTransfersNext=trPage.next_page_params||null;walletRender(d);
  $('wallet-result').dataset.source=d.source;$('wallet-result').dataset.snapshot=JSON.stringify(d);$('wallet-result').dataset.tx=JSON.stringify(mergedTx);$('wallet-result').dataset.tr=JSON.stringify(mergedTr);
 }catch(err){button.textContent='Error al cargar · Reintentar';button.disabled=false;return;}
 const next=$('wallet-load-more');if(next)next.textContent='Cargar más movimientos';
}
$('wallet-form').addEventListener('submit',async e=>{e.preventDefault();const box=$('wallet-result');box.classList.remove('hidden');box.textContent='Consultando Ethereum Mainnet y, si corresponde, el Fork…';walletAddressCurrent=$('wallet-address').value.trim();try{const d=await api('/api/admin/wallet/'+encodeURIComponent(walletAddressCurrent));box.dataset.source=d.source;box.dataset.snapshot=JSON.stringify(d);box.dataset.tx=JSON.stringify(d.transactions||[]);box.dataset.tr=JSON.stringify(d.tokenTransfers||[]);walletRender(d);}catch(err){box.textContent=err.message;}});
$('wallet-result').addEventListener('click',e=>{if(e.target.closest('#wallet-load-more'))walletLoadMore();const h=e.target.closest('[data-wallet-hash]');if(h){const input=$('tx-search-hash');input.value=h.dataset.walletHash;$('tx-detail').scrollIntoView({behavior:'smooth',block:'center'});input.form.requestSubmit();}});

$('lookup-form').addEventListener('submit',async e=>{e.preventDefault();const box=$('lookup-result');box.classList.remove('hidden');box.textContent='Buscando…';try{const d=await api('/api/search?q='+encodeURIComponent($('lookup-value').value.trim())+'&source=fork');box.innerHTML='<pre style="white-space:pre-wrap;overflow-wrap:anywhere;color:#c9d9ef;font-size:11px">'+esc(JSON.stringify(d,null,2))+'</pre>';}catch(err){box.textContent=err.message;}});
loadSession();