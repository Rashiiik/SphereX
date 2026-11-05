import { createCutoutHandler } from './cutout.js';
import { validateRegion, wiseProduct } from '../lib/support-data.js';

export function validateWiseCutout(params) {
  const region=validateRegion(params),product=wiseProduct(params.get('productId'));
  return {...region,url:product.archiveUrl,aligned:true};
}
export function createWiseCutoutHandler(fetchImpl=fetch,options={}) {
  return createCutoutHandler(fetchImpl,{...options,validate:validateWiseCutout,cleanup:async()=>{},queryExtras:{gzip:'false'},fetchOptions:{redirect:'error'}});
}
export default createWiseCutoutHandler();
