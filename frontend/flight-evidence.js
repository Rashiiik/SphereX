import { imagePipeline } from './image-pipeline.js';
import { assertStackBudget, ByteCache, createCacheBudget } from './lib/image-resources.js';
import { canvasSizeFor } from './sky-projection.js';
import { frameTime } from './timelapse-core.js';

export function wavelengthRange(exposures) {
  const bounds = exposures.map(({ wavelengthMinUm, wavelengthMaxUm }) => [wavelengthMinUm, wavelengthMaxUm]);
  if (!bounds.length || bounds.some(([low, high]) => !Number.isFinite(low) || !Number.isFinite(high) || high <= low)) return null;
  const low = Math.max(...bounds.map(bound => bound[0]));
  const high = Math.min(...bounds.map(bound => bound[1]));
  return high > low ? [low, high] : null;
}

export function differenceGrid(first, second) {
  const [earlier, later] = frameTime(first.frame) < frameTime(second.frame) ? [first, second] : [second, first];
  if (frameTime(earlier.frame) === frameTime(later.frame)) throw new Error('Choose observations at two different times.');
  if (Number(earlier.frame.detector) !== Number(later.frame.detector)) throw new Error('Difference requires the same detector.');
  if (!earlier.band || !later.band || Math.max(earlier.band[0], later.band[0]) >= Math.min(earlier.band[1], later.band[1])) {
    throw new Error('Difference requires overlapping wavelength coverage.');
  }
  if (!earlier.unit || earlier.unit !== later.unit) {
    throw new Error('Difference requires compatible science units.');
  }
  if (earlier.values.length !== later.values.length) throw new Error('Difference requires two frames on the same sky grid.');
  const values = earlier.values.map((value, index) => later.values[index] - value);
  if (!values.some(Number.isFinite)) throw new Error('These frames have no common valid pixels.');
  return { earlier, later, values };
}

export function evidenceLoader(target, fovArcmin) {
  const cache = new ByteCache(createCacheBudget(16 * 1024 * 1024));
  const settings = { fovArcmin, hideBadPixels: true };
  const width = canvasSizeFor(fovArcmin);
  async function load(frame, signal) {
    signal.throwIfAborted();
    const cached = cache.get(frame);
    if (cached) return cached;
    assertStackBudget([frame], fovArcmin);
    const exposures = frame.exposures || [frame];
    const settled = await Promise.allSettled(exposures.map(async exposure => {
      const query = new URLSearchParams({ raDeg: target.raDeg, decDeg: target.decDeg, fovArcmin,
        url: exposure.accessUrl, aligned: '1', revision: exposure.productModifiedAt || exposure.metadataModifiedAt || '' });
      const image = await imagePipeline.load('/api/cutout?' + query, exposure.accessUrl, target, settings, { signal, priority: 0 });
      const { projection } = image;
      if (!projection?.values.some(Number.isFinite) || projection.width !== width) throw new Error('No usable pixels in this field.');
      const unit = typeof image.header.BUNIT === 'string' ? image.header.BUNIT.replace(/\s+/g, '') : '';
      return { exposure, values: projection.values, unit };
    }));
    signal.throwIfAborted();
    const usable = settled.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    if (!usable.length) throw settled[0]?.reason || new Error('No exposures are available for this frame.');
    const units = new Set(usable.map(item => item.unit));
    if (units.size > 1) throw new Error('This frame contains exposures with incompatible science units.');
    const values = usable.length === 1 ? usable[0].values : (await imagePipeline.median(usable.map(item => item.values), signal)).values;
    signal.throwIfAborted();
    const result = { frame, values, band: wavelengthRange(usable.map(item => item.exposure)),
      unit: usable[0].unit || null, used: usable.length, total: exposures.length };
    cache.set(frame, result);
    return result;
  }
  return { load, dispose: () => cache.clear() };
}

const quantile = (sorted, fraction) => sorted[Math.floor((sorted.length - 1) * fraction)];

export function evidenceStretch(grids, signed = false) {
  const sorted = grids.flatMap(grid => Array.from(grid).filter(Number.isFinite)).map(value => signed ? Math.abs(value) : value).sort((a, b) => a - b);
  const low = signed ? 0 : quantile(sorted, .02) ?? 0;
  const high = quantile(sorted, .995);
  return { low, span: high > low ? high - low : sorted.at(-1) > low ? sorted.at(-1) - low : 1 };
}

export function paintEvidence(canvas, values, { low, span }, signed = false) {
  const context = canvas.getContext('2d');
  const image = context.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (!Number.isFinite(value)) {
      const shade = ((i % canvas.width + Math.floor(i / canvas.width)) % 6 < 2) ? 39 : 23;
      image.data.set([shade, 20, shade + 12, 255], i * 4);
      continue;
    }
    const scaled = Math.min(1, Math.max(0, ((signed ? Math.abs(value) : value) - low) / span));
    const t = Math.asinh(scaled * 8) / Math.asinh(8);
    const color = !signed ? [255, 255, 255] : value < 0 ? [90, 155, 255] : [255, 153, 82];
    image.data.set([...color.map(channel => channel * t), 255], i * 4);
  }
  context.putImageData(image, 0, 0);
}
