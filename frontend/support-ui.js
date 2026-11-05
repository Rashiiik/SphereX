import { initialViewState, isEmbedded } from './share.js';
import { createSupportController, catalogCsv } from './support-core.js';
import { wisePixels } from './wise-render.js';

const $=id=>document.getElementById(id),panel=$('supporting-data');
let region={raDeg:initialViewState.raDeg,decDeg:initialViewState.decDeg,fovArcmin:initialViewState.fovArcmin},tab='gaia',page=0;
let result=null,grid=null,imageAbort,worker,imageSerial=0,hasSpherex=false;
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e};
const show=v=>v===null||v===undefined?'Not reported':typeof v==='number'?Number(v.toPrecision(8)).toString():String(v);
const api=createSupportController({onChange:update});
if(isEmbedded)panel.hidden=true;

function clearImage(message='Choose a historical exposure to load its image.'){
  imageSerial++;imageAbort?.abort();worker?.terminate();worker=null;grid=null;
  $('support-wise-canvas').hidden=true;$('support-wise-caption').textContent=message;
}
function clearComparison(){hasSpherex=false;$('support-spherex-canvas').hidden=true;$('support-spherex-caption').textContent='Choose a SPHEREx observation in the main viewer.'}
function reset(){
  api.cancel();result=null;page=0;$('support-table').replaceChildren();$('support-pagination').hidden=true;$('support-download').disabled=true;clearImage();
  if(panel.open)search();
}
function params(){return new URLSearchParams(region)}
function search(){
  if(!panel.open||panel.hidden)return;
  result=null;page=0;$('support-download').disabled=true;
  const p=params();
  if(tab==='images'){
    clearImage();p.set('band',$('support-band').value);p.set('startDate',$('support-start').value);p.set('endDate',$('support-end').value);
    if(!p.get('startDate')||!p.get('endDate')){update({state:'error',error:'Enter both historical dates.'});return}
    api.load('/api/wise-images?'+p);
  }else{p.set('catalog',tab);api.load('/api/support-catalog?'+p)}
}
function update({state,result:data,error}){
  $('support-content').setAttribute('aria-busy',String(state==='loading'));
  $('support-retry').disabled=state==='loading';$('support-table').replaceChildren();$('support-pagination').hidden=true;
  $('support-source').textContent='';
  if(state==='loading'){$('support-status').textContent='Searching supporting archive…';return}
  if(state==='error'){$('support-status').textContent=error;return}
  if(!data||!Array.isArray(tab==='images'?data.images:data.rows)){$('support-status').textContent='The archive response is incomplete. Retry shortly.';return}
  result=data;
  const count=tab==='images'?data.images.length:data.rows.length;
  $('support-status').textContent=(count?`${count} ${tab==='images'?'dated exposures':'catalog candidates'} returned.`:`No ${tab==='images'?'historical exposures':'catalog sources'} returned for this region and selection.`)+(data.truncated?' Results are incomplete.':'')+' '+(data.warnings||[]).join(' ');
  $('support-source').textContent=`${data.source.name} · ${data.source.release} · Retrieved ${data.source.retrievedAt}${data.cached?' · cached metadata':''} · ${region.raDeg.toFixed(6)}°, ${region.decDeg.toFixed(6)}° ICRS · ${region.fovArcmin}′ square`;
  $('support-download').disabled=tab==='images';render();
}
const columns={
  gaia:[['source_id','Gaia DR3 ID'],['separation_arcsec','Separation (arcsec)'],['ra','RA (deg)'],['dec','Dec (deg)'],['ref_epoch','Reference epoch (TCB Julian year)'],['ra_error','RA error (mas)'],['dec_error','Dec error (mas)'],['phot_g_mean_mag','G (mag)'],['phot_bp_mean_mag','BP (mag)'],['phot_rp_mean_mag','RP (mag)'],['parallax','Parallax (mas)'],['parallax_error','Parallax error (mas)'],['pmra','μα* (mas/yr)'],['pmra_error','μα* error (mas/yr)'],['pmdec','μδ (mas/yr)'],['pmdec_error','μδ error (mas/yr)'],['ruwe','RUWE']],
  allwise:[['designation','AllWISE designation'],['separation_arcsec','Separation (arcsec)'],['ra','RA (deg)'],['dec','Dec (deg)'],['sigra','RA uncertainty (arcsec)'],['sigdec','Dec uncertainty (arcsec)'],...['w1','w2','w3','w4'].flatMap(b=>[[b+'mpro',b.toUpperCase()+' (Vega mag)'],[b+'sigmpro',b.toUpperCase()+' error (mag)'],[b+'snr',b.toUpperCase()+' S/N']]),['ph_qual','Photometric quality'],['cc_flags','Artifact flags'],['ext_flg','Extension flag']],
  images:[['observedUtc','Observed (UTC)'],['missionPhase','Mission phase'],['band','Band'],['productId','Exposure ID'],['observedMjd','Observed MJD'],['quality','Frame quality'],['actions','Image']]
};
function render(){
  if(!result)return;
  const rows=tab==='images'?result.images:result.rows,table=el('table');table.className='observation-table';
  const cap=el('caption',tab==='images'?'WISE/NEOWISE single exposures overlapping the selected field.':'Catalog candidates in the selected fixed sky region.');cap.className='sr-only';table.append(cap);
  const head=el('thead'),hr=el('tr');
  for(const [,title]of columns[tab]){const th=el('th',title);th.scope='col';hr.append(th)}head.append(hr);table.append(head);
  const body=el('tbody');
  for(const row of rows.slice(page*25,page*25+25)){
    const tr=el('tr');
    for(const [key]of columns[tab]){
      const td=el('td');
      if(key==='actions'){
        const button=el('button','Compare');button.type='button';button.className='reset-settings';button.addEventListener('click',()=>loadImage(row));td.append(button,' ');
        const link=el('a','FITS ↗');link.href=row.archiveUrl;link.target='_blank';link.rel='noopener noreferrer';td.append(link);
      }else td.textContent=key==='quality'?show(row.quality?.qual_frame):show(row[key]);
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body);$('support-table').replaceChildren(table);
  $('support-pagination').hidden=rows.length<=25;
  $('support-page').textContent=`Page ${page+1} of ${Math.max(1,Math.ceil(rows.length/25))}`;
  $('support-prev').disabled=page===0;$('support-next').disabled=(page+1)*25>=rows.length;
}
async function boundedBytes(response,signal){
  if(!response.ok){let error;try{error=await response.json()}catch{}throw new Error(error?.error||'Historical cutout could not be retrieved.')}
  if(!response.body)throw new Error('The archive returned no image.');
  const reader=response.body.getReader(),chunks=[];let length=0;
  try{while(true){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>24*1024*1024)throw new Error('Historical cutout exceeds 24 MiB. Choose a smaller field.');chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}return bytes.buffer;
}
async function loadImage(row){
  clearImage('Loading WISE cutout…');const current=imageSerial;imageAbort=new AbortController();const activeController=imageAbort,signal=activeController.signal;
  const p=params();p.set('productId',row.productId);
  const timer=setTimeout(()=>activeController.abort(new Error('Historical image timed out. Select Compare to retry.')),100000);
  try{
    const response=await fetch('/api/wise-cutout?'+p,{signal});const bytes=await boundedBytes(response,signal);
    if(current!==imageSerial)return;
    worker=new Worker(new URL('./support-worker.js',import.meta.url),{type:'module'});
    const active=worker;
    const projected=await new Promise((resolve,reject)=>{
      active.onmessage=event=>event.data.error?reject(new Error(event.data.error)):resolve(event.data.grid);
      active.onerror=()=>reject(new Error('The WISE image could not be decoded.'));
      active.postMessage({bytes,target:{...region},fovArcmin:region.fovArcmin},[bytes]);
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
    if(current!==imageSerial)return;
    grid=projected;paintWise();
    $('support-wise-caption').textContent=`${row.missionPhase} · ${row.band} · ${row.observedUtc} · MJD ${row.observedMjd} · ${row.productId} · ${region.fovArcmin}′ square · ${Math.round(grid.coverage*100)}% geometric coverage · NASA/IPAC IRSA`;
    snapshotSpherex();
  }catch(error){if(current===imageSerial){$('support-wise-canvas').hidden=true;$('support-wise-caption').textContent=error?.message||'Image request cancelled. Select Compare to retry.'}}
  finally{clearTimeout(timer);if(current===imageSerial){worker?.terminate();worker=null}}
}
function paintWise(){
  if(!grid)return;
  const canvas=$('support-wise-canvas');canvas.width=grid.width;canvas.height=grid.width;
  canvas.getContext('2d').putImageData(new ImageData(wisePixels(grid,$('support-stretch').value,Number($('support-contrast').value)),grid.width,grid.width),0,0);canvas.hidden=false;
}
function snapshotSpherex(){
  if(!panel.open||!hasSpherex)return;
  const source=$('sky-canvas'),dest=$('support-spherex-canvas');dest.width=source.width;dest.height=source.height;dest.getContext('2d').drawImage(source,0,0);dest.hidden=false;
  $('support-spherex-caption').textContent=$('cutout-caption').textContent;
}
panel.addEventListener('toggle',()=>{if(panel.open){snapshotSpherex();if(!result)search()}else{api.cancel();if(!result)$('support-status').textContent='Open the panel to search.';clearImage()}});
document.querySelectorAll('[data-support-tab]').forEach(button=>button.addEventListener('click',()=>{
  tab=button.dataset.supportTab;
  document.querySelectorAll('[data-support-tab]').forEach(b=>{const selected=b===button;b.setAttribute('aria-selected',String(selected));b.tabIndex=selected?0:-1});
  $('support-content').setAttribute('aria-labelledby',button.id);
  $('support-history-controls').hidden=tab!=='images';$('support-comparison').hidden=tab!=='images';$('support-download').hidden=tab==='images';reset();
}));
const tabs=[...document.querySelectorAll('[data-support-tab]')];
tabs.forEach((b,i)=>b.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const index=event.key==='Home'?0:event.key==='End'?tabs.length-1:(i+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[index].focus();tabs[index].click()}));
$('support-history-form').addEventListener('submit',event=>{event.preventDefault();api.cancel();search()});
$('support-retry').addEventListener('click',search);
$('support-prev').addEventListener('click',()=>{page--;render()});$('support-next').addEventListener('click',()=>{page++;render()});
$('support-stretch').addEventListener('change',paintWise);$('support-contrast').addEventListener('input',paintWise);
$('support-download').addEventListener('click',()=>{
  if(!result||tab==='images')return;
  const url=URL.createObjectURL(new Blob([catalogCsv(result)],{type:'text/csv;charset=utf-8'})),a=el('a');a.href=url;a.download=`spherex-${tab}-catalog.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
window.addEventListener('sky:target-selected',event=>{region={...region,raDeg:event.detail.raDeg,decDeg:event.detail.decDeg};clearComparison();reset()});
window.addEventListener('sky:viewer-settings-changed',event=>{if(event.detail.fovArcmin!==region.fovArcmin){region.fovArcmin=event.detail.fovArcmin;clearComparison();reset()}});
window.addEventListener('sky:cutout-rendered',()=>{hasSpherex=true;snapshotSpherex()});
window.addEventListener('sky:display-updated',snapshotSpherex);
