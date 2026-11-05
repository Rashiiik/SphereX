import { projectWise } from './wise-render.js';
self.onmessage=({data})=>{
  try{const grid=projectWise(data.bytes,data.target,data.fovArcmin);self.postMessage({grid},[grid.values.buffer])}
  catch(error){self.postMessage({error:error.message})}
};
