import { searchSupport, SupportError } from '../lib/support-data.js';

export function createSupportHandler(kind,search=searchSupport) {
  return async function handler(req,res){
    res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    if(req.method!=='GET'){res.setHeader('Allow','GET');res.statusCode=405;res.end(JSON.stringify({error:'Use GET for supporting data.'}));return}
    const controller=new AbortController();
    const disconnect=()=>{if(!res.writableFinished)controller.abort()};res.once('close',disconnect);
    try{const data=await search(kind,new URL(req.url,'http://localhost').searchParams,{signal:controller.signal});if(!res.destroyed)res.end(JSON.stringify(data))}
    catch(error){if(res.destroyed)return;res.statusCode=error.status||500;if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter));res.end(JSON.stringify({error:error instanceof SupportError||error.retryAfter?error.message:'Supporting data could not be retrieved.',code:error.code||'SUPPORT_ERROR'}))}
    finally{res.off('close',disconnect)}
  };
}
export default createSupportHandler('catalog');
