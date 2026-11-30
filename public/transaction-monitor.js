const tx$=id=>document.getElementById(id);
let txData=[];
function txShort(v){return v?String(v).slice(0,10)+'…'+String(v).slice(-6):'—';}
function txDate(ts){return ts?new Date(Number(ts)*1000).toLocaleString('es-CO',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'Fecha no disponible';}
function txTokenIcon(symbol){
 const s=String(symbol||'ETH').toUpperCase();
 const mark=s==='USDT'?'₮':s==='USDC'?'＄':'◆';
 return '<span class="tx-token-icon tx-token-'+esc(s.toLowerCase())+'" title="'+esc(s)+'">'+mark+'</span>';
}
function txCopyButton(value,label='Copiar'){
 const safe=esc(value||'');
 return '<button type="button" class="tx-copy" data-copy="'+safe+'" title="'+label+'">'+label+'</button>';
}
function txRender(){
 const asset=tx$('tx-asset-filter').value,status=tx$('tx-status-filter').value,rows=tx$('tx-rows');
 const filtered=txData.filter(t=>(asset==='ALL'||(t.tokenTransfers||[]).some(x=>x.token===asset)||(asset==='ETH'&&!(t.tokenTransfers||[]).length))&&(status==='ALL'||t.status===status));
 if(!filtered.length){rows.innerHTML='<tr><td colspan="6" class="tx-empty">No hay transacciones para estos filtros.</td></tr>';return;}
 rows.innerHTML=filtered.map(t=>{
  const tokenText=(t.tokenTransfers||[]).length?t.tokenTransfers.map(x=>txTokenIcon(x.token)+' <b>'+esc(x.token)+'</b> '+esc(x.amount)).join('<br>'):txTokenIcon('ETH')+' <b>ETH</b> '+esc(t.value);
  const target=(t.tokenTransfers||[]).length?(t.tokenTransfers.map(x=>esc(txShort(x.to))).join('<br>')):esc(txShort(t.to));
  const state=String(t.status||'UNKNOWN').toLowerCase();
  return '<tr><td><button class="tx-hash" data-hash="'+esc(t.hash)+'" title="'+esc(t.hash)+'">'+esc(txShort(t.hash))+'</button></td><td>'+esc(t.blockNumber)+'</td><td class="tx-date-cell">'+esc(txDate(t.timestamp))+'</td><td>'+esc(txShort(t.from))+'</td><td>'+target+'</td><td class="tx-amount">'+tokenText+'</td><td><span class="tx-status-pill '+esc(state)+'">'+esc(t.status||'UNKNOWN')+'</span></td></tr>';
 }).join('');
}
async function txLoadRecent(){
 const rows=tx$('tx-rows'),summary=tx$('tx-summary');rows.innerHTML='<tr><td colspan="6" class="tx-empty">Consultando Anvil…</td></tr>';
 try{const d=await api('/api/admin/transactions/recent?limit=20');txData=d.transactions||[];
  summary.textContent='Chain ID '+d.chainId+' · Bloque '+Number(d.latestBlock).toLocaleString()+' · '+d.scannedBlocks+' bloques · '+txData.length+' transacciones';
  txRender();
 }catch(e){summary.textContent='No se pudo consultar Anvil';rows.innerHTML='<tr><td colspan="6" class="tx-empty">'+esc(e.message)+'</td></tr>';}
}
function txField(label,value,copy=false){
 const shown=value===null||value===undefined||value===''?'—':String(value);
 return '<div class="result-item"><span>'+esc(label)+'</span><b>'+esc(shown)+'</b>'+(copy&&shown!=='—'?txCopyButton(shown):'')+'</div>';
}
async function txDetails(hash){
 const box=tx$('tx-detail');box.classList.remove('hidden');box.innerHTML='<div class="tx-detail-loading">Consultando transacción…</div>';
 try{
  const d=await api('/api/admin/transaction/'+encodeURIComponent(hash));
  const t=d.transaction||{},r=d.receipt||{},status=r.status||'PENDING';
  const statusClass=String(status).toLowerCase();
  const fields=[
   txField('HASH',t.hash,true),txField('FROM · ORIGEN',t.from,true),
   txField('TO · DESTINO',t.to||'Creación de contrato',Boolean(t.to)),
   txField('FECHA Y HORA',txDate(t.timestamp)),txField('VALOR NATIVO',t.value),txField('BLOQUE',t.blockNumber??'Pendiente'),
   txField('NONCE',t.nonce),txField('GAS USADO',r.gasUsed??'—'),
   txField('COMISIÓN PAGADA',r.feeEth?r.feeEth+' ETH':'—'),
   txField('PRECIO DEL GAS',t.gasPrice??'—'),txField('LÍMITE DE GAS',t.gas??'—'),
   txField('CONTRATO CREADO',r.contractAddress||'—',Boolean(r.contractAddress)),
   txField('ESTADO DEL RECIBO',status)
  ].join('');
  const transfers=(d.tokenTransfers||[]).length
   ?'<section class="tx-transfer-list"><div class="tx-detail-heading">TRANSFERENCIAS ERC-20 <span>'+d.tokenTransfers.length+'</span></div>'+d.tokenTransfers.map((x,i)=>
    '<article class="tx-transfer"><div class="tx-transfer-top"><b>'+esc(x.token)+' · '+esc(x.amount)+'</b><span class="tx-transfer-index">#'+(i+1)+'</span></div>'+
    '<div class="tx-address-row"><span>Desde</span><code>'+esc(x.from)+'</code>'+txCopyButton(x.from)+'</div>'+
    '<div class="tx-address-row"><span>Hacia</span><code>'+esc(x.to)+'</code>'+txCopyButton(x.to)+'</div>'+
    '<div class="tx-address-row"><span>Contrato</span><code>'+esc(x.contract)+'</code>'+txCopyButton(x.contract)+'</div></article>').join('')+'</section>'
   :'<section class="tx-transfer-list"><div class="tx-detail-heading">TRANSFERENCIAS ERC-20</div><p class="muted">No se detectaron eventos Transfer de USDT o USDC en esta transacción.</p></section>';
  const input=String(t.input||'0x');
  box.innerHTML='<div class="tx-detail-head"><div><div class="eyebrow">TRANSACTION RECEIPT</div><h3>Detalle de transacción</h3><p class="muted">'+esc(txShort(t.hash))+' · '+esc(txDate(t.timestamp))+'</p></div><span class="tx-status-pill '+esc(statusClass)+'">'+esc(status)+'</span></div>'+
   '<div class="result-grid tx-detail-grid">'+fields+'</div>'+transfers+
   '<details class="tx-input"><summary>Datos de entrada (Input Data)</summary><div class="tx-input-tools"><span class="muted">'+input.length.toLocaleString()+' caracteres</span>'+txCopyButton(input,'Copiar datos')+'</div><pre>'+esc(input)+'</pre></details>';
 }catch(e){box.innerHTML='<p class="error">'+esc(e.message)+'</p>';}
}
tx$('tx-refresh').addEventListener('click',txLoadRecent);
tx$('tx-asset-filter').addEventListener('change',txRender);
tx$('tx-status-filter').addEventListener('change',txRender);
tx$('tx-rows').addEventListener('click',e=>{const b=e.target.closest('[data-hash]');if(b){tx$('tx-search-hash').value=b.dataset.hash;txDetails(b.dataset.hash);}});
tx$('tx-search-form').addEventListener('submit',e=>{e.preventDefault();txDetails(tx$('tx-search-hash').value.trim());});
tx$('tx-detail').addEventListener('click',async e=>{
 const b=e.target.closest('[data-copy]');if(!b)return;
 const value=b.getAttribute('data-copy');
 try{await navigator.clipboard.writeText(value);const old=b.textContent;b.textContent='Copiado';setTimeout(()=>b.textContent=old,1200);}
 catch{b.textContent='No disponible';}
});
const txDashboard=tx$('dashboard-view');
if(txDashboard){const txObserver=new MutationObserver(()=>{if(!txDashboard.classList.contains('hidden')&&!txDashboard.dataset.txLoaded){txDashboard.dataset.txLoaded='1';txLoadRecent();}});txObserver.observe(txDashboard,{attributes:true,attributeFilter:['class']});if(!txDashboard.classList.contains('hidden')){txDashboard.dataset.txLoaded='1';txLoadRecent();}}
