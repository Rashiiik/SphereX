import { parseCsv } from './observations.js';
import { createSearchResources } from './resources.js';
import { canvasSizeFor, skyToCanvas, angularSeparationArcsec } from '../sky-projection.js';

export class SupportError extends Error {
  constructor(message, status = 502, code = 'ARCHIVE_ERROR') { super(message); this.status = status; this.code = code; }
}
export const GAIA_TAP = 'https://gea.esac.esa.int/tap-server/tap/sync';
export const IRSA_TAP = 'https://irsa.ipac.caltech.edu/TAP/sync';
export const CATALOG_COLUMNS = {
  gaia: ['source_id','ra','dec','ref_epoch','ra_error','dec_error','phot_g_mean_mag','phot_bp_mean_mag','phot_rp_mean_mag','parallax','parallax_error','pmra','pmra_error','pmdec','pmdec_error','ruwe'],
  allwise: ['designation','ra','dec','sigra','sigdec',...['w1','w2','w3','w4'].flatMap(b => [b+'mpro',b+'sigmpro',b+'snr']),'ph_qual','cc_flags','ext_flg']
};
export const WISE_PHASES = {
  // Inclusive observing dates from IRSA's WISE image-service overview:
  // https://irsa.ipac.caltech.edu/onlinehelp/wise/wise/overview.html
  allsky: { table: '4band_p1bm_frm', label: 'WISE four-band cryogenic', firstDate:'2009-12-14', lastDate:'2010-08-06' },
  cryo_3band: { table: '3band_p1bm_frm', label: 'WISE three-band cryogenic', firstDate:'2010-08-06', lastDate:'2010-09-29' },
  postcryo: { table: '2band_p1bm_frm', label: 'WISE post-cryo', firstDate:'2010-09-29', lastDate:'2011-02-01' },
  neowiser: { table: 'p1bm_frm', label: 'NEOWISE-R', firstDate:'2013-12-13', lastDate:'2024-08-08' }
};
function number(params, key, min, max, exclusive = false) {
  const raw = params.get(key);
  if (raw === null || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) throw new SupportError(`Enter a valid ${key}.`, 400, 'INVALID_INPUT');
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || (exclusive ? value >= max : value > max)) throw new SupportError(`${key} is outside the supported range.`, 400, 'INVALID_INPUT');
  return value;
}
export function validateRegion(params) {
  for (const key of params.keys()) if (params.getAll(key).length !== 1) throw new SupportError('Repeated parameters are not supported.', 400, 'INVALID_INPUT');
  const region = { raDeg: number(params,'raDeg',0,360,true), decDeg: number(params,'decDeg',-90,90), fovArcmin: number(params,'fovArcmin',5,25), frame: 'icrs' };
  if (![5,10,16,25].includes(region.fovArcmin)) throw new SupportError('Choose a supported field of view.', 400, 'INVALID_INPUT');
  return region;
}
export function inRegion(row, region) {
  const size = canvasSizeFor(region.fovArcmin);
  const p = skyToCanvas({ raDeg: row.ra, decDeg: row.dec, size, centerRaDeg: region.raDeg, centerDecDeg: region.decDeg });
  return Boolean(p && p.x >= -0.5 && p.y >= -0.5 && p.x <= size - 0.5 && p.y <= size - 0.5);
}
export function catalogQuery(catalog, r) {
  if (!Object.hasOwn(CATALOG_COLUMNS,catalog)) throw new SupportError('Choose Gaia or AllWISE.',400,'INVALID_INPUT');
  // Enclose the exact rounded viewer grid, including pixel edges.
  const radius = Math.atan(Math.SQRT2 * canvasSizeFor(r.fovArcmin) * 6.15 / 7200 * Math.PI / 180) * 180 / Math.PI + 1e-8;
  const point = "POINT('ICRS',ra,dec)", center = `POINT('ICRS',${r.raDeg},${r.decDeg})`;
  return `SELECT TOP 501 ${CATALOG_COLUMNS[catalog].join(',')},DISTANCE(${point},${center}) AS separation_deg FROM ${catalog === 'gaia' ? 'gaiadr3.gaia_source' : 'allwise_p3as_psd'} WHERE 1=CONTAINS(${point},CIRCLE('ICRS',${r.raDeg},${r.decDeg},${radius})) ORDER BY separation_deg ASC`;
}
const numeric = value => value === undefined || value === null || String(value).trim() === '' || String(value).toLowerCase() === 'null' ? null : Number(value);
function finite(value) { const n = numeric(value); if (n !== null && !Number.isFinite(n)) throw new SupportError('The archive returned a malformed numeric measurement.'); return n; }
export function normalizeCatalog(text, catalog, region) {
  const id = catalog === 'gaia' ? 'source_id' : 'designation';
  const raw = parseCsv(text,id);
  const strings = new Set([id,'ph_qual','cc_flags']);
  const seen = new Set();
  const rows = raw.map(row => {
    if (CATALOG_COLUMNS[catalog].some(k => !(k in row))) throw new SupportError('The archive catalog schema is incomplete.');
    if (!row[id] || (catalog === 'gaia' && !/^\d+$/.test(row[id]))) throw new SupportError('The archive returned an invalid source identifier.');
    const result = Object.fromEntries(CATALOG_COLUMNS[catalog].map(k => [k, strings.has(k) ? row[k] || null : finite(row[k])]));
    if (result.ra === null || result.dec === null || result.ra < 0 || result.ra >= 360 || Math.abs(result.dec) > 90) throw new SupportError('The archive returned invalid source coordinates.');
    result.separation_arcsec = angularSeparationArcsec(region.raDeg,region.decDeg,result.ra,result.dec);
    return result;
  }).filter(row => { if (seen.has(row[id])) return false; seen.add(row[id]); return inRegion(row,region); });
  rows.sort((a,b) => a.separation_arcsec-b.separation_arcsec || String(a[id]).localeCompare(String(b[id])));
  const truncated = raw.length >= 501;
  return { rows: rows.slice(0,500), truncated, warnings: [
    'Fixed catalog coordinates at their reported epochs. Nearby sources are candidates, not confirmed counterparts; proper motion is not propagated.',
    ...(truncated ? ['Incomplete catalog results: the enclosing cone exceeded 500 sources. Narrow the field or use the archive for a complete query.'] : [])
  ] };
}
function dateMjd(value, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new SupportError('Historical dates must use YYYY-MM-DD.',400,'INVALID_INPUT');
  const time = Date.parse(value+'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10)!==value) throw new SupportError('Enter a real historical date.',400,'INVALID_INPUT');
  return time / 86400000 + 40587 + Number(end);
}
export function validateWiseSearch(params) {
  const region=validateRegion(params), band=params.get('band')||'W2';
  if (!['W1','W2'].includes(band)) throw new SupportError('Choose W1 or W2.',400,'INVALID_INPUT');
  const startDate=params.get('startDate')||'2010-01-01', endDate=params.get('endDate')||'2010-12-31';
  const startMjd=dateMjd(startDate), endMjd=dateMjd(endDate,true);
  if (startMjd>=endMjd) throw new SupportError('Historical end date must be on or after start date.',400,'INVALID_INPUT');
  return {...region,band,startDate,endDate,startMjd,endMjd};
}
export function wiseProduct(productId) {
  const match=/^(allsky|cryo_3band|postcryo|neowiser):(\d{5}[a-z]):(\d{3}):W([12])$/.exec(productId||'');
  if (!match) throw new SupportError('Choose a valid WISE exposure identifier.',400,'INVALID_INPUT');
  const [,phase,scanId,frame,band]=match;
  return { productId, phase, band:'W'+band, archiveUrl:`https://irsa.ipac.caltech.edu/ibe/data/wise/${phase}/${WISE_PHASES[phase].table}/${scanId.slice(-2)}/${scanId}/${frame}/${scanId}${frame}-w${band}-int-1b.fits` };
}
export function wiseInventoryUrl(phase, r) {
  const url=new URL(`https://irsa.ipac.caltech.edu/ibe/search/wise/${phase}/${WISE_PHASES[phase].table}`);
  url.search=new URLSearchParams({POS:`${r.raDeg},${r.decDeg}`,SIZE:String(r.fovArcmin/60),INTERSECT:'OVERLAPS',columns:'scan_id,frame_num,band,date_obs,mjd_obs,qual_frame',where:`band=${r.band.slice(1)} AND mjd_obs>=${r.startMjd} AND mjd_obs<${r.endMjd}`,ct:'csv'}).toString();
  return url;
}
export function normalizeWise(text,phase,r) {
  return parseCsv(text,'scan_id').map(row => {
    const frame=finite(row.frame_num), band=finite(row.band), mjd=finite(row.mjd_obs);
    if (!Number.isInteger(frame)||frame<0||frame>999||![1,2].includes(band)||mjd===null) throw new SupportError('The WISE inventory returned an invalid exposure.');
    const product=wiseProduct(`${phase}:${row.scan_id}:${String(frame).padStart(3,'0')}:W${band}`);
    const ms=(mjd-40587)*86400000;
    if (!Number.isFinite(ms)||Math.abs(ms)>8.64e15) throw new SupportError('Invalid WISE observation date.');
    return {...product,missionPhase:WISE_PHASES[phase].label,observedMjd:mjd,observedUtc:new Date(ms).toISOString(),archiveDate:row.date_obs||null,quality:{qual_frame:finite(row.qual_frame)}};
  }).filter(row => row.band===r.band && row.observedMjd>=r.startMjd && row.observedMjd<r.endMjd);
}
async function tableText(fetchImpl,url,options,signal) {
  const response=await fetchImpl(url,{...options,signal,redirect:'error'});
  if (!response.ok) { await response.body?.cancel(); throw new SupportError(`Archive request failed (${response.status}). Retry shortly.`); }
  if (!response.body) throw new SupportError('The archive returned an empty response.');
  const reader=response.body.getReader(), chunks=[]; let bytes=0;
  try {
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;
      if(bytes>2*1024*1024)throw new SupportError('Archive results are too large. Narrow the field or historical dates.',413,'RESULT_LIMIT');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(()=>{}); }
  signal.throwIfAborted();
  return Buffer.concat(chunks).toString('utf8');
}

// Shared by both support APIs in each process; metadata only, never image bytes.
export const supportResources=createSearchResources({maxEntries:8,maxBytes:4*1024*1024});
export function createSupportService({fetchImpl=fetch,resources=supportResources,timeoutMs=30000,now=Date.now}={}) {
  async function retrieve(kind,input,signal){
    if(kind==='catalog'){
      const endpoint=input.catalog==='gaia'?GAIA_TAP:IRSA_TAP;
      const text=await tableText(fetchImpl,endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'text/csv'},body:new URLSearchParams({REQUEST:'doQuery',LANG:'ADQL',FORMAT:'csv',QUERY:catalogQuery(input.catalog,input),MAXREC:'501'}).toString()},signal);
      return {query:input,...normalizeCatalog(text,input.catalog,input),source:{name:input.catalog==='gaia'?'ESA Gaia DR3 / DPAC':'NASA/IPAC IRSA AllWISE',release:input.catalog==='gaia'?'Gaia DR3':'AllWISE',service:endpoint,retrievedAt:new Date(now()).toISOString()}};
    }
    const unique=new Map();
    const phases=Object.keys(WISE_PHASES).filter(phase=>input.startMjd<dateMjd(WISE_PHASES[phase].lastDate,true)&&input.endMjd>dateMjd(WISE_PHASES[phase].firstDate));
    for(const phase of phases){
      const text=await tableText(fetchImpl,wiseInventoryUrl(phase,input),{},signal);
      for(const row of normalizeWise(text,phase,input))unique.set(row.productId,row);
      if(unique.size>500)throw new SupportError('More than 500 historical images cover this search. Narrow the historical date range.',413,'TOO_MANY_IMAGES');
    }
    return {query:input,images:[...unique.values()].sort((a,b)=>a.observedMjd-b.observedMjd||a.productId.localeCompare(b.productId)),truncated:false,source:{name:'NASA/IPAC IRSA WISE/NEOWISE',service:'https://irsa.ipac.caltech.edu/ibe/',release:'WISE/NEOWISE single exposures',queriedPhases:phases,retrievedAt:new Date(now()).toISOString()}};
  }
  return function search(kind,params,{signal}={}){
    const input=kind==='catalog'?{...validateRegion(params),catalog:params.get('catalog')}:validateWiseSearch(params);
    if(kind==='catalog')catalogQuery(input.catalog,input);
    const key='support:'+kind+':'+JSON.stringify(input);
    signal?.throwIfAborted();
    const cached=resources.get(key,now()); if(cached)return Promise.resolve({...cached,cached:true});
    let task=resources.pending.get(key);
    if(!task){
      const release=resources.gate.acquire(),controller=new AbortController();
      task={controller,clients:0};
      const timer=setTimeout(()=>controller.abort(new SupportError('The supporting archive search timed out. Retry or narrow the search.',504,'TIMEOUT')),timeoutMs);
      task.promise=retrieve(kind,input,controller.signal).then(result=>{controller.signal.throwIfAborted();resources.set(key,result,now()+300000,now());return result;}).catch(error=>{if(controller.signal.aborted)throw controller.signal.reason;if(error instanceof SupportError||error.status)throw error;throw new SupportError('Could not read the supporting archive. Retry shortly.');}).finally(()=>{clearTimeout(timer);release();if(resources.pending.get(key)===task)resources.pending.delete(key)});
      resources.pending.set(key,task);
    }
    task.clients++;
    return new Promise((resolve,reject)=>{
      let settled=false;
      const finish=(fn,value)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);task.clients--;if(task.clients===0)task.controller.abort(new DOMException('No subscribers','AbortError'));fn(value)};
      const abort=()=>finish(reject,signal.reason||new DOMException('Cancelled','AbortError'));
      signal?.addEventListener('abort',abort,{once:true});
      task.promise.then(value=>finish(resolve,value),error=>finish(reject,error));
      if(signal?.aborted)abort();
    });
  };
}
export const searchSupport=createSupportService();
