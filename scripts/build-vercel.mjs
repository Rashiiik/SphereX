import { mkdir, copyFile, writeFile, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const frontend = path.join(root, 'frontend');
const output = path.join(root, '.vercel', 'output');
const publicFiles = ['index.html', 'comet-benchmark.js', 'comet-benchmark.json', 'styles.css', 'app.js', 'coordinates.js', 'presets.js', 'object-lookup.js', 'object-names.js', 'observations-ui.js', 'observation-products.js', 'fits-viewer.js', 'cutout-loader.js', 'timelapse.js', 'timelapse-core.js', 'url-state.js', 'sky-projection.js', 'share.js', 'share-ui.js', 'lib/pixel-quality.js', 'lib/rice.js', 'lib/background.js', 'lib/stack.js', 'image-worker.js', 'image-pipeline.js', 'lib/fits-engine.js', 'lib/range-fits.js', 'lib/image-resources.js', 'lib/image-scheduler.js'];
// Emit Vercel's documented Build Output API, avoiding framework auto-detection.
publicFiles.push('moving-target.js', 'moving-worker.js', 'lib/moving-view.js', 'lib/moving-stack.js', 'lib/moving-psf.js',
  'lib/wavelength.js', 'lib/comet-native-fit.js', 'lib/comet-profile.js');
publicFiles.push('flight-ui.js', 'flight-scene.js', 'flight-data.js', 'flight.css', 'flight-star-map.jpg');
publicFiles.push('flight-inspection.js', 'flight-inspection-scene.js', 'flight-evidence.js');
await mkdir(path.join(output, 'static'), { recursive: true });
for (const file of publicFiles) {
  const destination = path.join(output, 'static', file);
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(path.join(frontend, file), destination);
}
const vendor = path.join(output, 'static', 'vendor');
await mkdir(vendor, { recursive: true });
for (const file of ['three.module.js', 'three.core.js']) {
  await copyFile(path.join(root, 'node_modules', 'three', 'build', file), path.join(vendor, file));
}
await copyFile(path.join(root, 'node_modules', 'three', 'LICENSE'), path.join(vendor, 'three-LICENSE.txt'));
for (const [name, maxDuration] of [['observations', 120], ['moving-observations', 120], ['observation-quality', 30], ['pixel-quality', 10], ['index-status', 10], ['cutout', 120], ['resolve-object', 15]]) {
  const directory = path.join(output, 'functions', 'api', `${name}.func`);
  await mkdir(path.join(directory, 'api'), { recursive: true });
  await mkdir(path.join(directory, 'lib'), { recursive: true });
  await copyFile(path.join(frontend, 'api', name + '.js'), path.join(directory, 'api', name + '.js'));
  if (name !== 'resolve-object') await copyFile(path.join(frontend, 'lib', 'resources.js'), path.join(directory, 'lib', 'resources.js'));
  await copyFile(path.join(frontend, 'observation-products.js'), path.join(directory, 'observation-products.js'));
  if (name === 'resolve-object') await copyFile(path.join(frontend, 'lib', 'name-resolver.js'), path.join(directory, 'lib', 'name-resolver.js'));
  if (name === 'pixel-quality') await copyFile(path.join(frontend, 'lib', 'pixel-quality.js'), path.join(directory, 'lib', 'pixel-quality.js'));
  if (name === 'resolve-object') await copyFile(path.join(frontend, 'coordinates.js'), path.join(directory, 'coordinates.js'));
  if (!['cutout', 'resolve-object'].includes(name)) {
    await copyFile(path.join(frontend, 'presets.js'), path.join(directory, 'presets.js'));
    const libraries = name === 'moving-observations' ? ['observations.js'] : ['observations.js', 'quality.js', 'index-store.js'];
    for (const library of libraries) await copyFile(path.join(frontend, 'lib', library), path.join(directory, 'lib', library));
  }
  if (!['moving-observations', 'observation-quality', 'cutout', 'resolve-object'].includes(name)) {
    try { await cp(path.join(frontend, 'data'), path.join(directory, 'data'), { recursive: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
  await writeFile(path.join(directory, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs24.x', handler: `api/${name}.js`, launcherType: 'Nodejs', maxDuration }, null, 2));
}
for (const name of ['flight-stars', 'flight-optical', 'flight-star-profile']) {
  const directory = path.join(output, 'functions', 'api', name + '.func');
  await mkdir(path.join(directory, 'api'), { recursive: true });
  await mkdir(path.join(directory, 'lib'), { recursive: true });
  await copyFile(path.join(frontend, 'api', name + '.js'), path.join(directory, 'api', name + '.js'));
  for (const library of ['flight-archive.js', 'resources.js', 'fits-engine.js', 'rice.js', 'background.js', 'pixel-quality.js']) {
    await copyFile(path.join(frontend, 'lib', library), path.join(directory, 'lib', library));
  }
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
  await writeFile(path.join(directory, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs24.x', handler: 'api/' + name + '.js', launcherType: 'Nodejs', maxDuration: 30 }, null, 2));
}
await writeFile(path.join(output, 'config.json'), JSON.stringify({ version: 3 }, null, 2));
console.log(`Vercel output ready: ${publicFiles.length} app assets, Three.js, ten Node.js API functions, and the preset observation index.`);
