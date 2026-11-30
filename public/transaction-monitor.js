const tx$=id=>document.getElementById(id);
function txShort(v){return v?String(v).slice(0,10)+'…'+String(v).slice(-6):'—';}
async function txLoadRecent(){
 const rows=tx$('tx-rows'),summary=tx$('tx-summary'); rows.innerHTML='<tr><td colspan="5" class="tx-empty">Consultando Anvil…</td></tr>';
 try{
  const d=await api('/api/admin/transactions/recent?limit=20');
  summary.textContent='Chain ID '+d.chainId+' · Bloque actual '+Number(d.latestBlock).toLocaleString()+' · '+d.scannedBlocks+' bloques revisados';
  if(!d.transactions.length){rows.innerHTML='<tr><td colspan="5" class="tx-empty">No hay transacciones en los 12 bloques recientes de la bifurcación.</td></tr>';return;}
  rows.innerHTML=d.transactions.map(t=>'<tr><td><button class="tx-hash" data-hash="'+esc(t.hash)+'" title="'+esc(t.hash)+'">'+esc(txShort(t.hash))+'</button></td><td>'+esc(t.blockNumber)+'</td><td>'+esc(txShort(t.from))+'</td><td>'+esc(txShort(t.to))+'</td><td>'+esc(t.value)+' ETH</td></tr>').join('');
 }catch(e){summary.textContent='No se pudo consultar Anvil';rows.innerHTML='<tr><td colspan="5" class="tx-empty">'+esc(e.message)+'</td></tr>';}
}
async function txDetails(hash){
 const box=tx$('tx-detail');box.classList.remove('hidden');box.textContent='Consultando transacción…';
 try{const d=await api('/api/admin/transaction/'+encodeURIComponent(hash));box.innerHTML='<div class="result-grid">'+[['ESTADO',d.receipt.status],['HASH',d.transaction.hash],['FROM',d.transaction.from],['TO',d.transaction.to||'Creación de contrato'],['VALOR',d.transaction.value],['BLOQUE',d.transaction.blockNumber??'Pendiente'],['GAS USADO',d.receipt.gasUsed??'—'],['GAS PRICE',d.transaction.gasPrice??'—'],['NONCE',d.transaction.nonce]].map(([k,v])=>'<div class="result-item"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join('')+'</div><details style="margin-top:14px"><summary>Ver datos de entrada</summary><pre>'+esc(d.transaction.input)+'</pre></details>';}catch(e){box.textContent=e.message;}
}
tx$('tx-refresh').addEventListener('click',txLoadRecent);
tx$('tx-rows').addEventListener('click',e=>{const b=e.target.closest('[data-hash]');if(b){tx$('tx-search-hash').value=b.dataset.hash;txDetails(b.dataset.hash);}});
tx$('tx-search-form').addEventListener('submit',e=>{e.preventDefault();txDetails(tx$('tx-search-hash').value.trim());});
const txDashboard=tx$('dashboard-view');
if(txDashboard){
 const txObserver=new MutationObserver(()=>{
  if(!txDashboard.classList.contains('hidden') && !txDashboard.dataset.txLoaded){
   txDashboard.dataset.txLoaded='1';txLoadRecent();
  }
 });
 txObserver.observe(txDashboard,{attributes:true,attributeFilter:['class']});
 if(!txDashboard.classList.contains('hidden')){txDashboard.dataset.txLoaded='1';txLoadRecent();}
}
