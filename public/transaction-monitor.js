const tx$=id=>document.getElementById(id);
let txData=[];
function txShort(v){return v?String(v).slice(0,10)+'…'+String(v).slice(-6):'—';}
function txRender(){
 const asset=tx$('tx-asset-filter').value,status=tx$('tx-status-filter').value,rows=tx$('tx-rows');
 const filtered=txData.filter(t=>(asset==='ALL'||(t.tokenTransfers||[]).some(x=>x.token===asset)||(asset==='ETH'&&!(t.tokenTransfers||[]).length))&&(status==='ALL'||t.status===status));
 if(!filtered.length){rows.innerHTML='<tr><td colspan="6" class="tx-empty">No hay transacciones para estos filtros.</td></tr>';return;}
 rows.innerHTML=filtered.map(t=>{
  const tokenText=(t.tokenTransfers||[]).length?t.tokenTransfers.map(x=>esc(x.token)+' '+esc(x.amount)).join('<br>'):esc(t.value)+' ETH';
  const target=(t.tokenTransfers||[]).length?(t.tokenTransfers.map(x=>esc(txShort(x.to))).join('<br>')):esc(txShort(t.to));
  const state=String(t.status||'UNKNOWN').toLowerCase();
  return '<tr><td><button class="tx-hash" data-hash="'+esc(t.hash)+'" title="'+esc(t.hash)+'">'+esc(txShort(t.hash))+'</button></td><td>'+esc(t.blockNumber)+'</td><td>'+esc(txShort(t.from))+'</td><td>'+target+'</td><td class="tx-amount">'+tokenText+'</td><td><span class="tx-status-pill '+esc(state)+'">'+esc(t.status)+'</span></td></tr>';
 }).join('');
}
async function txLoadRecent(){
 const rows=tx$('tx-rows'),summary=tx$('tx-summary');rows.innerHTML='<tr><td colspan="6" class="tx-empty">Consultando Anvil…</td></tr>';
 try{const d=await api('/api/admin/transactions/recent?limit=20');txData=d.transactions||[];
  summary.textContent='Chain ID '+d.chainId+' · Bloque '+Number(d.latestBlock).toLocaleString()+' · '+d.scannedBlocks+' bloques · '+txData.length+' transacciones';
  txRender();
 }catch(e){summary.textContent='No se pudo consultar Anvil';rows.innerHTML='<tr><td colspan="6" class="tx-empty">'+esc(e.message)+'</td></tr>';}
}
async function txDetails(hash){
 const box=tx$('tx-detail');box.classList.remove('hidden');box.textContent='Consultando transacción…';
 try{const d=await api('/api/admin/transaction/'+encodeURIComponent(hash));
 const items=[['ESTADO',d.receipt.status],['HASH',d.transaction.hash],['FROM',d.transaction.from],['TO',d.transaction.to||'Creación de contrato'],['VALOR NATIVO',d.transaction.value],['BLOQUE',d.transaction.blockNumber??'Pendiente'],['GAS USADO',d.receipt.gasUsed??'—'],['COSTO GAS',d.receipt.feeEth?d.receipt.feeEth+' ETH':'—'],['GAS PRICE',d.transaction.gasPrice??'—'],['NONCE',d.transaction.nonce]];
 const transfers=(d.tokenTransfers||[]).length?'<div class="tx-transfer-list"><b>Transferencias ERC-20 detectadas</b>'+d.tokenTransfers.map(t=>'<div class="tx-transfer"><b>'+esc(t.token)+' · '+esc(t.amount)+'</b><span class="tx-sub">Desde '+esc(t.from)+' → '+esc(t.to)+'</span><span class="tx-sub">Contrato '+esc(t.contract)+'</span></div>').join('')+'</div>':'<p class="muted">No se detectaron eventos Transfer de USDT o USDC en esta transacción.</p>';
 box.innerHTML='<div class="result-grid">'+items.map(([k,v])=>'<div class="result-item"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join('')+'</div>'+transfers+'<details style="margin-top:14px"><summary>Ver datos de entrada</summary><pre>'+esc(d.transaction.input)+'</pre></details>';
 }catch(e){box.textContent=e.message;}
}
tx$('tx-refresh').addEventListener('click',txLoadRecent);
tx$('tx-asset-filter').addEventListener('change',txRender);
tx$('tx-status-filter').addEventListener('change',txRender);
tx$('tx-rows').addEventListener('click',e=>{const b=e.target.closest('[data-hash]');if(b){tx$('tx-search-hash').value=b.dataset.hash;txDetails(b.dataset.hash);}});
tx$('tx-search-form').addEventListener('submit',e=>{e.preventDefault();txDetails(tx$('tx-search-hash').value.trim());});
const txDashboard=tx$('dashboard-view');
if(txDashboard){const txObserver=new MutationObserver(()=>{if(!txDashboard.classList.contains('hidden')&&!txDashboard.dataset.txLoaded){txDashboard.dataset.txLoaded='1';txLoadRecent();}});txObserver.observe(txDashboard,{attributes:true,attributeFilter:['class']});if(!txDashboard.classList.contains('hidden')){txDashboard.dataset.txLoaded='1';txLoadRecent();}}
