import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import observationsHandler from './api/observations.js';
import qualityHandler from './api/observation-quality.js';
import indexStatusHandler from './api/index-status.js';
import resolveObjectHandler from './api/resolve-object.js';
import cutoutHandler from './api/cutout.js';
import pixelQualityHandler from './api/pixel-quality.js';
import movingObservationsHandler from './api/moving-observations.js';
import flightStarsHandler from './api/flight-stars.js';
import flightOpticalHandler from './api/flight-optical.js';
import flightStarProfileHandler from './api/flight-star-profile.js';
const root = fileURLToPath(new URL('.', import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.jpg': 'image/jpeg' };
export function createAppServer() { return createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === '/api/resolve-object') { await resolveObjectHandler(req, res); return; }
    if (pathname === '/api/observations') { await observationsHandler(req, res); return; }
    if (pathname === '/api/moving-observations') { await movingObservationsHandler(req, res); return; }
    if (pathname === '/api/observation-quality') { await qualityHandler(req, res); return; }
    if (pathname === '/api/index-status') { await indexStatusHandler(req, res); return; }
    if (pathname === '/api/cutout') { await cutoutHandler(req, res); return; }
    if (pathname === '/api/pixel-quality') { await pixelQualityHandler(req, res); return; }
    if (pathname === '/api/flight-stars') { await flightStarsHandler(req, res); return; }
    if (pathname === '/api/flight-optical') { await flightOpticalHandler(req, res); return; }
    if (pathname === '/api/flight-star-profile') { await flightStarProfileHandler(req, res); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    if (pathname === '/vendor/three.module.js' || pathname === '/vendor/three.core.js' || pathname === '/vendor/three-LICENSE.txt') {
      const vendor = path.basename(pathname);
      const location = vendor === 'three-LICENSE.txt' ? '../node_modules/three/LICENSE' : '../node_modules/three/build/' + vendor;
      const bytes = await readFile(new URL(location, import.meta.url));
      res.setHeader('Content-Type', vendor.endsWith('.js') ? 'text/javascript' : 'text/plain; charset=utf-8');
      res.end(req.method === 'HEAD' ? undefined : bytes);
      return;
    }
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(root, file).replaceAll('\\', '/');
    if (!['index.html', 'comet-benchmark.js', 'comet-benchmark.json', 'styles.css', 'app.js', 'coordinates.js', 'presets.js', 'object-lookup.js', 'object-names.js', 'observations-ui.js', 'observation-products.js', 'fits-viewer.js', 'cutout-loader.js', 'timelapse.js', 'timelapse-core.js', 'url-state.js', 'sky-projection.js', 'share.js', 'share-ui.js', 'lib/pixel-quality.js', 'lib/rice.js', 'lib/background.js', 'lib/stack.js', 'image-worker.js', 'image-pipeline.js', 'lib/fits-engine.js', 'lib/range-fits.js', 'lib/image-resources.js', 'lib/image-scheduler.js',
      'moving-target.js', 'moving-worker.js', 'lib/moving-view.js', 'lib/moving-stack.js', 'lib/moving-psf.js', 'lib/wavelength.js', 'lib/comet-native-fit.js', 'lib/comet-profile.js',
      'flight-ui.js', 'flight-scene.js', 'flight-data.js', 'flight.css', 'flight-star-map.jpg',
      'flight-inspection.js', 'flight-inspection-scene.js', 'flight-evidence.js'].includes(relative)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] });
    res.end(await readFile(file));
  } catch { res.writeHead(404).end('Not found'); }
}); }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 5173;
  const host = process.env.HOST || '127.0.0.1';
  createAppServer().listen(port, host, () => console.log(`Listening: http://${host}:${port}`));
}
