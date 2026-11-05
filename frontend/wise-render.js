import { readFits, prepareImage, matrixFor } from './lib/fits-engine.js';

export function projectWise(bytes,target,fovArcmin) {
  const image=readFits(bytes,{allowIntegerImages:true});
  const frame=String(image.header.RADESYS||image.header.RADECSYS||'ICRS').toUpperCase();
  if(frame==='FK5' && Number(image.header.EQUINOX)===2000)image.worldFrame='fk5j2000';
  else if(frame!=='ICRS')throw new Error('The WISE image has an unsupported coordinate frame.');
  for(const k of ['CUNIT1','CUNIT2'])if(image.header[k] && String(image.header[k]).toLowerCase()!=='deg')throw new Error('The WISE WCS units are unsupported.');
  image.matrix=matrixFor(image.header,{allowSin:true});
  // WISE has its own mask products. Never interpret them as SPHEREx FLAGS.
  image.flags=null;
  const result=prepareImage(image,target,{fovArcmin,hideBadPixels:false}).projection;
  return {values:result.values,width:result.width,coverage:result.coverage,nativeWcsFrame:frame};
}
export function wisePixels(grid,stretch='asinh',contrast=1) {
  const good=Array.from(grid.values).filter(Number.isFinite).sort((a,b)=>a-b);
  if(!good.length)throw new Error('No valid WISE image pixels cover this field.');
  const lo=good[Math.floor((good.length-1)*0.01)],hi=good[Math.floor((good.length-1)*0.995)];
  const span=Math.max(hi-lo,1e-12),rgba=new Uint8ClampedArray(grid.values.length*4);
  for(let i=0;i<grid.values.length;i++){
    let v=(grid.values[i]-lo)/span;
    if(Number.isFinite(v)){v=Math.max(0,Math.min(1,v*contrast));if(stretch==='asinh')v=Math.asinh(10*v)/Math.asinh(10);else if(stretch==='log')v=Math.log1p(100*v)/Math.log1p(100)}else v=0;
    const c=Math.round(v*255);rgba.set([c,c,c,255],i*4);
  }
  return rgba;
}
