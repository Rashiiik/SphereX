// DOM-free request state; stale target/date responses can never replace a newer view.
export function createSupportController({fetchImpl=fetch,onChange=()=>{}}={}) {
  let serial=0,controller;
  return {
    cancel(){serial++;controller?.abort();controller=null},
    async load(url){
      controller?.abort();controller=new AbortController();const active=controller,current=++serial;
      onChange({state:'loading'});
      try{
        const response=await fetchImpl(url,{signal:active.signal});
        const type=response.headers.get('content-type')||'';
        if(!type.includes('application/json'))throw new Error('Supporting-data API is unavailable. Retry shortly.');
        const result=await response.json();
        if(!response.ok)throw new Error(result.error||'Archive request failed.');
        if(current===serial)onChange({state:'ready',result});
      }catch(error){if(current===serial&&!active.signal.aborted)onChange({state:'error',error:error.message})}
    }
  };
}
export function catalogCsv(result) {
  const rows=result.rows;
  // Include provenance even for an empty catalog response.
  const keys=rows.length?Object.keys(rows[0]):['source_id','ra','dec'];
  const metadata={query_ra_deg:result.query.raDeg,query_dec_deg:result.query.decDeg,fov_arcmin:result.query.fovArcmin,frame:'ICRS',release:result.source.release,retrieved_at:result.source.retrievedAt,incomplete:result.truncated};
  const headers=[...Object.keys(metadata),...keys];
  const cell=v=>{let s=String(v??'');if(/^[=+@\t\r]/.test(s)||/^-(?!\d)/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  return '\uFEFF'+[headers,...(rows.length?rows:[{}]).map(r=>headers.map(h=>Object.hasOwn(metadata,h)?metadata[h]:r[h]))].map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n';
}
