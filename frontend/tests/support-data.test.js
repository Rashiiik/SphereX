import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { CATALOG_COLUMNS, GAIA_TAP, WISE_PHASES, validateRegion, inRegion, catalogQuery, normalizeCatalog, validateWiseSearch, wiseProduct, wiseInventoryUrl, normalizeWise, createSupportService } from '../lib/support-data.js';
import { createSearchResources, createWorkGate } from '../lib/resources.js';
import { createSupportHandler } from '../api/support-catalog.js';
import { createWiseCutoutHandler, validateWiseCutout } from '../api/wise-cutout.js';
import { createAppServer } from '../server.mjs';
import { canvasToSky, skyToCanvas, canvasSizeFor } from '../sky-projection.js';
import { readFits, matrixFor, projectSkyToPixel, icrsToFk5J2000 } from '../lib/fits-engine.js';
import { projectWise, wisePixels } from '../wise-render.js';
import { catalogCsv, createSupportController } from '../support-core.js';
import { header, pad } from './fixtures/fits-builder.js';

const region={raDeg:359.999,decDeg:4.69,fovArcmin:5};
const params=(extra={})=>new URLSearchParams({...region,...extra});
const csv=(catalog,rows=[])=>[CATALOG_COLUMNS[catalog].join(','),...rows.map(r=>CATALOG_COLUMNS[catalog].map(k=>r[k]??'').join(','))].join('\n');
const gaia={source_id:'6999999999999999999',ra:359.999,dec:4.69,ref_epoch:2016,parallax:-0.2,cc_flags:'0000'};
const inventory='scan_id,frame_num,band,date_obs,mjd_obs,qual_frame\n07128a,120,2,2010-07-01T00:00:00,55378,10\n';
const resources=()=>createSearchResources({maxEntries:8,maxBytes:4000000});
const response=text=>new Response(text,{headers:{'content-type':'text/csv'}});
async function serve(t,handler){const s=createServer(handler);s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>{s.closeAllConnections();s.close()});return `http://127.0.0.1:${s.address().port}`}

test('support inputs reject injection, repeated values, unsupported fields and impossible dates',()=>{
  assert.equal(validateRegion(params()).raDeg,359.999);
  for(const bad of [{raDeg:360},{raDeg:'1;DROP TABLE x'},{decDeg:91},{fovArcmin:6},{raDeg:''}])assert.throws(()=>validateRegion(params(bad)),{status:400});
  const repeated=params();repeated.append('raDeg','5');assert.throws(()=>validateRegion(repeated),{status:400});
  for(const bad of [{band:'W3'},{startDate:'2010-02-30'},{startDate:'2011-01-01',endDate:'2010-01-01'}])assert.throws(()=>validateWiseSearch(params(bad)),{status:400});
  assert.equal(validateWiseSearch(params()).startDate,'2010-01-01');
  assert.throws(()=>catalogQuery('other',region),{status:400});
  assert.match(catalogQuery('gaia',region),/SELECT TOP 501 source_id/);assert.match(catalogQuery('gaia',region),/gaiadr3.gaia_source/);
});
test('footprint matches the tangent display square across RA wrap and near both poles',()=>{
  for(const dec of [0,89.99,-89.99]){
    const r={...region,decDeg:dec},size=canvasSizeFor(r.fovArcmin);
    for(const [x,y,inside]of [[0,0,true],[size-1,size-1,true],[-2,0,false],[size+1,size+1,false]]){
      const p=canvasToSky({x,y,size,centerRaDeg:r.raDeg,centerDecDeg:r.decDeg});assert.equal(inRegion({ra:p.raDeg,dec:p.decDeg},r),inside);
    }
  }
  assert.equal(inRegion({ra:179.999,dec:-4.69},region),false);
});
test('catalogs preserve huge IDs, nulls, negative parallax, flags and conservative overflow',()=>{
  const result=normalizeCatalog(csv('gaia',[gaia,{...gaia,source_id:'2',ra:120}]),'gaia',region);
  assert.equal(result.rows.length,1);assert.equal(result.rows[0].source_id,gaia.source_id);assert.equal(result.rows[0].parallax,-.2);assert.equal(result.rows[0].pmra,null);
  assert.equal(result.rows[0].ref_epoch,2016);assert.equal(result.truncated,false);
  const crowded=Array.from({length:501},(_,i)=>({...gaia,source_id:String(i+1)}));const many=normalizeCatalog(csv('gaia',crowded),'gaia',region);assert.equal(many.rows.length,500);assert.equal(many.truncated,true);
  const wise=normalizeCatalog(csv('allwise',[{designation:'J235959.76+044124.0',ra:359.999,dec:4.69,cc_flags:'0000',ph_qual:'AUUU',w1mpro:13}]),'allwise',region);
  assert.equal(wise.rows[0].cc_flags,'0000');assert.equal(wise.rows[0].w2sigmpro,null);
  assert.throws(()=>normalizeCatalog('<html>error</html>','gaia',region));
  assert.throws(()=>normalizeCatalog(csv('gaia',[{...gaia,ra:'NaN'}]),'gaia',region));
});
test('WISE four phases construct official paths and preserve actual dates and quality',()=>{
  const r=validateWiseSearch(params());
  for(const phase of Object.keys(WISE_PHASES)){
    const rows=normalizeWise(inventory,phase,r);assert.equal(rows.length,1);assert.equal(rows[0].quality.qual_frame,10);assert.equal(rows[0].observedMjd,55378);
    assert.match(rows[0].archiveUrl,new RegExp(`/wise/${phase}/${WISE_PHASES[phase].table}/8a/07128a/120/07128a120-w2-int-1b.fits$`));
    const url=wiseInventoryUrl(phase,r);assert.equal(url.searchParams.get('INTERSECT'),'OVERLAPS');assert.match(url.searchParams.get('where'),/band=2 AND mjd_obs>=/);
  }
  for(const id of ['https://evil.test/a','allsky:../foo:001:W2','allsky:07128a:001:W3','unknown:07128a:120:W2'])assert.throws(()=>wiseProduct(id),{status:400});
  const input=validateWiseCutout(params({productId:'allsky:07128a:120:W2'}));assert.equal(input.aligned,true);assert.match(input.url,/irsa.ipac.caltech.edu/);
});
test('support metadata cache, deduplication and subscriber cancellation are independent',async()=>{
  let calls=0,upstreamSignal,release;
  const wait=new Promise(resolve=>{release=resolve});
  const service=createSupportService({resources:resources(),fetchImpl:async(url,options)=>{calls++;upstreamSignal=options.signal;assert.equal(url,GAIA_TAP);assert.equal(new URLSearchParams(options.body).get('FORMAT'),'csv');await wait;return response(csv('gaia',[gaia]))}});
  const a=new AbortController(),b=new AbortController();
  const p1=service('catalog',params({catalog:'gaia'}),{signal:a.signal});
  const p2=service('catalog',params({catalog:'gaia'}),{signal:b.signal});
  a.abort();await assert.rejects(p1,{name:'AbortError'});assert.equal(upstreamSignal.aborted,false);release();
  assert.equal((await p2).rows[0].source_id,gaia.source_id);assert.equal(calls,1);
  assert.equal((await service('catalog',params({catalog:'gaia'}))).cached,true);assert.equal(calls,1);
});
test('metadata deadlines and last-client abort release admission without caching failures',async()=>{
  const state=resources();let calls=0;
  const service=createSupportService({resources:state,timeoutMs:15,fetchImpl:async(_,options)=>{calls++;return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))}});
  await assert.rejects(service('catalog',params({catalog:'gaia'})),{status:504});
  assert.equal(state.pending.size,0);assert.equal(calls,1);
  const controller=new AbortController(),request=service('catalog',params({catalog:'gaia'}),{signal:controller.signal});controller.abort();await assert.rejects(request);await new Promise(resolve=>setTimeout(resolve,5));assert.equal(state.pending.size,0);
});
test('WISE discovery deduplicates, sorts and rejects oversized or partial searches',async()=>{
  const duplicate=inventory+inventory.split('\n')[1]+'\n';
  const service=createSupportService({resources:resources(),fetchImpl:async()=>response(duplicate)});
  const result=await service('images',params());assert.equal(result.images.length,3);assert.equal(result.truncated,false);assert.deepEqual(result.source.queriedPhases,['allsky','cryo_3band','postcryo']);
  const huge='scan_id,frame_num,band,date_obs,mjd_obs,qual_frame\n'+Array.from({length:501},(_,i)=>`07128a,${i},2,,55378,10`).join('\n');
  const overflowing=createSupportService({resources:resources(),fetchImpl:async()=>response(huge)});await assert.rejects(overflowing('images',params()),{status:413,code:'TOO_MANY_IMAGES'});
  let n=0;const outage=createSupportService({resources:resources(),fetchImpl:async()=>++n===2?new Response('no',{status:503}):response(inventory)});await assert.rejects(outage('images',params()),{status:502});
  const oversized=createSupportService({resources:resources(),fetchImpl:async()=>response('x'.repeat(2100000))});await assert.rejects(oversized('images',params()),{status:413});
});
test('catalog API publishes data and method errors; local server serves new modules and routes',async t=>{
  const root=await serve(t,createSupportHandler('catalog',async()=>({rows:[gaia]})));
  assert.equal((await (await fetch(root)).json()).rows[0].source_id,gaia.source_id);assert.equal((await fetch(root,{method:'POST'})).status,405);
  const s=createAppServer();s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>{s.closeAllConnections();s.close()});const local=`http://127.0.0.1:${s.address().port}`;
  for(const p of ['/api/support-catalog','/api/wise-images','/api/wise-cutout'])assert.equal((await fetch(local+p)).status,400);
  for(const p of ['/support-ui.js','/support-core.js','/support-worker.js','/wise-render.js'])assert.equal((await fetch(local+p)).status,200);
  assert.equal((await fetch(local+'/lib/support-data.js')).status,404);
});
function wiseFits({bitpix=-32,rotation=30,ra=359.999,dec=4.69}={}){
  const width=96,scale=2.75/3600,a=rotation*Math.PI/180;
  const wcs={CTYPE1:'RA---TAN',CTYPE2:'DEC--TAN',CRVAL1:ra,CRVAL2:dec,CRPIX1:48.5,CRPIX2:48.5,CD1_1:-scale*Math.cos(a),CD1_2:scale*Math.sin(a),CD2_1:scale*Math.sin(a),CD2_2:scale*Math.cos(a)};
  const values=Buffer.alloc(width*width*Math.abs(bitpix)/8);
  for(let y=0;y<width;y++)for(let x=0;x<width;x++){const n=Math.round(100+1000*Math.exp(-((x-47.5)**2+(y-47.5)**2)/5));if(bitpix===16)values.writeInt16BE(n,(y*width+x)*2);else values.writeFloatBE(n,(y*width+x)*4)}
  if(bitpix===16)values.writeInt16BE(-32768,0);
  const bytes=Buffer.concat([header({SIMPLE:true,BITPIX:bitpix,NAXIS:2,NAXIS1:width,NAXIS2:width,BSCALE:2,BZERO:3,BLANK:-32768,...wcs}),pad(values)]);
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
}
test('WISE primary float/integer FITS, rotated WCS and partial coverage align to fixed sky grid',()=>{
  for(const bitpix of [-32,16])for(const dec of [4.69,89.99]){
    const bytes=wiseFits({bitpix,dec}),image=readFits(bytes,{allowIntegerImages:true});image.matrix=matrixFor(image.header);
    const [x,y]=projectSkyToPixel(image,359.999,dec);assert(Math.abs(x-47.5)<1e-8&&Math.abs(y-47.5)<1e-8);
    if(bitpix===16)assert(Number.isNaN(image.values[0]));
    const grid=projectWise(bytes,{raDeg:359.999,decDeg:dec},5);assert(grid.coverage>0&&grid.coverage<1);
    let peak=0;for(let i=1;i<grid.values.length;i++)if(!Number.isFinite(grid.values[peak])||grid.values[i]>grid.values[peak])peak=i;
    assert(Math.abs(peak%grid.width-(grid.width-1)/2)<=1);assert(Math.abs(Math.floor(peak/grid.width)-(grid.width-1)/2)<=1);
    const pixels=wisePixels(grid);assert.equal(pixels.length,grid.width**2*4);
    assert.notDeepEqual(wisePixels(grid,'linear'),wisePixels(grid,'asinh'));
  }
  assert.throws(()=>readFits(wiseFits({bitpix:16})),/No science image/);
});
test('WISE streaming is bounded, uncompressed, shared-gated and rejects invalid content before success',async t=>{
  let requested;
  const bytes=wiseFits();const handler=createWiseCutoutHandler(async(url)=>{requested=url;return new Response(bytes)},{gate:createWorkGate()});
  const root=await serve(t,handler),p=params({productId:'allsky:07128a:120:W2'});
  const res=await fetch(root+'?'+p);assert.equal(res.status,200);assert.deepEqual(new Uint8Array(await res.arrayBuffer()),new Uint8Array(bytes));assert.equal(requested.searchParams.get('gzip'),'false');assert(Number(requested.searchParams.get('size').replace('arcmin',''))>5);
  assert.equal((await fetch(root+'?'+params({productId:'https://evil.test'}))).status,400);
  const invalid=await serve(t,createWiseCutoutHandler(async()=>new Response('x'.repeat(90)),{gate:createWorkGate()}));assert.equal((await fetch(invalid+'?'+p)).status,502);
  const huge=await serve(t,createWiseCutoutHandler(async()=>new Response('x',{headers:{'content-length':String(25*1024*1024)}}),{gate:createWorkGate()}));assert.equal((await fetch(huge+'?'+p)).status,413);
});
test('UI request state suppresses old target responses; CSV preserves provenance and large IDs',async()=>{
  let resolveFirst;const states=[];let count=0;
  const controller=createSupportController({fetchImpl:async()=>{if(!count++)await new Promise(resolve=>{resolveFirst=resolve});return new Response(JSON.stringify({rows:[{source_id:String(count)}]}),{headers:{'content-type':'application/json'}})},onChange:s=>states.push(s)});
  const old=controller.load('/old');await controller.load('/new');resolveFirst();await old;assert.equal(states.filter(s=>s.state==='ready').length,1);
  const text=catalogCsv({query:region,source:{release:'Gaia DR3',retrievedAt:'2026-11-06'},truncated:true,rows:[gaia]});assert(text.includes(gaia.source_id));assert(text.includes('query_ra_deg'));assert(text.includes('"true"'));assert(text.includes('"-0.2"'));
});
test('real WISE SIN-SIP header round-trips independent pixel-to-world geometry below 0.001 pixel',async()=>{
  const {wcs:h}=JSON.parse(await readFile(new URL('./fixtures/wise-sin-sip-header.json',import.meta.url),'utf8'));
  assert.throws(()=>matrixFor(h),/unsupported/);const image={header:h,matrix:matrixFor(h,{allowSin:true})};
  const rad=Math.PI/180;
  const poly=(prefix,x,y)=>{let v=0;for(let i=0;i<=h[prefix+'_ORDER'];i++)for(let j=0;j<=h[prefix+'_ORDER']-i;j++)v+=(h[`${prefix}_${i}_${j}`]||0)*x**i*y**j;return v};
  for(const [px,py]of [[0,0],[87,88],[175,177],[42,120]]){
    const x=px+1-h.CRPIX1,y=py+1-h.CRPIX2,u=x+poly('A',x,y),v=y+poly('B',x,y);
    const xi=(h.CD1_1*u+h.CD1_2*v)*rad,eta=(h.CD2_1*u+h.CD2_2*v)*rad,z=Math.sqrt(1-xi*xi-eta*eta),d0=h.CRVAL2*rad;
    const ra=(h.CRVAL1*rad+Math.atan2(xi,z*Math.cos(d0)-eta*Math.sin(d0)))/rad;
    const dec=Math.asin(z*Math.sin(d0)+eta*Math.cos(d0))/rad;
    const actual=projectSkyToPixel(image,ra,dec);assert(Math.abs(actual[0]-px)<.001);assert(Math.abs(actual[1]-py)<.001);
  }
  assert.throws(()=>matrixFor({...h,PV2_1:.1},{allowSin:true}),/unsupported/);
});
test('WISE FK5 J2000 orientation is applied without epoch propagation',()=>{
  const [ra,dec]=icrsToFk5J2000(0,0);assert(Math.abs(ra*3600000-22.9)<.00001);assert(Math.abs(dec*3600000-9.1)<.00001);
  const [poleRa,poleDec]=icrsToFk5J2000(359.999,89.999);assert(Number.isFinite(poleRa)&&Number.isFinite(poleDec));
});
test('historical searches skip phases outside the documented observing dates',async()=>{
  let calls=0;const service=createSupportService({resources:resources(),fetchImpl:async url=>{calls++;assert.match(String(url),/neowiser/);return response(inventory.split('\n')[0]+'\n')}});
  const data=await service('images',params({startDate:'2014-01-01',endDate:'2014-12-31'}));assert.equal(calls,1);assert.equal(data.images.length,0);
  const gap=await service('images',params({startDate:'2012-01-01',endDate:'2012-12-31'}));assert.equal(calls,1);assert.equal(gap.images.length,0);assert.deepEqual(gap.source.queriedPhases,[]);
});
