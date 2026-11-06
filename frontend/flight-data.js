import { imagePipeline } from './image-pipeline.js';
import { exposureMidpointMjd } from './presets.js';
import { angularSeparationArcsec } from './sky-projection.js';

const rad = Math.PI / 180;
const mas = rad / 3600000;
export const pleiades = { name: 'Pleiades', raDeg: 56.600833, decDeg: 24.113889 };

export function flightAxes(raDeg, decDeg) {
  const ra = raDeg * rad, dec = decDeg * rad;
  const cosRa = Math.cos(ra), sinRa = Math.sin(ra), cosDec = Math.cos(dec), sinDec = Math.sin(dec);
  return {
    forward: [cosDec * cosRa, cosDec * sinRa, sinDec],
    east: [-sinRa, cosRa, 0],
    north: [-sinDec * cosRa, -sinDec * sinRa, cosDec]
  };
}

export function positionAt(star, epoch) {
  const { forward, east, north } = flightAxes(star.ra, star.dec);
  const canPropagate = [epoch, star.ref_epoch, star.pmra, star.pmdec].every(Number.isFinite);
  if (!canPropagate) return { raDeg: star.ra, decDeg: star.dec, epoch: star.ref_epoch, propagated: false, direction: forward };
  const years = epoch - star.ref_epoch;
  // Gaia pmra is already scaled by cos(dec). Work in the local tangent basis,
  // including near the poles and when crossing the zero-hour meridian.
  const direction = forward.map((value, index) => value + years * mas * (star.pmra * east[index] + star.pmdec * north[index]));
  const length = Math.hypot(...direction);
  const [x, y, z] = direction.map(value => value / length);
  const raDeg = (Math.atan2(y, x) / rad + 360) % 360;
  return { raDeg, decDeg: Math.atan2(z, Math.hypot(x, y)) / rad, epoch, propagated: true, direction: [x, y, z] };
}

export function starDistance(star) {
  const { parallax, parallax_error: error } = star;
  if (![parallax, error].every(Number.isFinite) || error <= 0 || parallax / error < 10) return null;
  return { parsecs: 1000 / parallax, errorParsecs: 1000 * error / parallax ** 2 };
}

const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);

export function prepareStars(rows, target, infrared) {
  const mjd = infrared && !infrared.stack ? exposureMidpointMjd(infrared.observation) : NaN;
  const epoch = Number.isFinite(mjd) ? 2000 + (mjd - 51544.5) / 365.25 : null;
  const stars = rows.map(row => ({ ...row, position: positionAt(row, epoch), distance: starDistance(row) }));
  const flyable = stars.filter(star => star.distance);
  const nearestDirection = flyable.slice().sort((a, b) =>
    angularSeparationArcsec(target.raDeg, target.decDeg, a.ra, a.dec)
    - angularSeparationArcsec(target.raDeg, target.decDeg, b.ra, b.dec));
  const central = nearestDirection.slice(0, 15).map(star => star.distance.parsecs).sort((a, b) => a - b);
  const originDistance = central[Math.floor(central.length / 2)] ?? 0;
  const { forward, east, north } = flightAxes(target.raDeg, target.decDeg);
  for (const star of flyable) {
    const { direction } = star.position;
    const distance = star.distance.parsecs;
    star.xyz = [-dot(direction, east) * distance, dot(direction, north) * distance, originDistance - dot(direction, forward) * distance];
  }
  return { stars, flyable, originDistance, epoch };
}

export const solarRadiusParsecs = 695700 / 3.08567758149e13;

export function shipCoordinates(target, originDistance, [x, y, z]) {
  const { forward, east, north } = flightAxes(target.raDeg, target.decDeg);
  const [a, b, c] = forward.map((value, index) => value * (originDistance - z) - x * east[index] + y * north[index]);
  const distance = Math.hypot(a, b, c);
  if (!distance) return null;
  return { raDeg: (Math.atan2(b, a) / rad + 360) % 360, decDeg: Math.atan2(c, Math.hypot(a, b)) / rad, distance };
}

async function json(path, params, signal) {
  const response = await fetch(path + '?' + new URLSearchParams(params), { signal });
  const data = await response.json();
  if (response.status === 504) throw new DOMException(data.error || 'The survey took too long to respond.', 'TimeoutError');
  if (!response.ok) throw new Error(data.error || 'The survey request failed.');
  return data;
}

export async function loadStarProfile(sourceId, signal) {
  return json('/api/flight-star-profile', { sourceId }, signal);
}

function canvasFor(width, pixels) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = width;
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, width);
  for (let i = 0; i < pixels.length; i++) {
    const value = pixels[i];
    if (value === null) continue;
    const offset = i * 4;
    image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = value;
    image.data[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

export async function loadOptical(target, fovArcmin, signal) {
  const { source, image } = await json('/api/flight-optical', {
    raDeg: target.raDeg, decDeg: target.decDeg, fovArcmin: Math.max(1, Math.min(fovArcmin, 16))
  }, signal);
  return image && { ...image, source, canvas: canvasFor(image.width, image.pixels), pixels: undefined };
}

export async function loadInfrared(target, fovArcmin, detector, signal) {
  const params = { raDeg: target.raDeg, decDeg: target.decDeg, detector };
  // The moving Barnard preset is treated as the fixed coordinates shown in the flight menu.
  const { observations, source } = await json('/api/observations', params, signal);
  if (!Array.isArray(observations)) throw new Error('SPHEREx returned an unexpected response.');
  if (!observations.length && source?.fallback) throw new Error('SPHEREx coverage could not be checked.');
  const candidates = observations.filter(item => item.accessUrl)
    .sort((a, b) => (b.observedStartUtc || '').localeCompare(a.observedStartUtc || '')).slice(0, 3);
  const settings = { fovArcmin, hideBadPixels: true };
  let lastError;
  for (const observation of candidates) {
    signal.throwIfAborted();
    const query = new URLSearchParams({ ...params, fovArcmin, url: observation.accessUrl, aligned: '1',
      revision: observation.productModifiedAt || observation.metadataModifiedAt || '' });
    try {
      const image = await imagePipeline.load('/api/cutout?' + query, observation.accessUrl, target, settings, { signal, priority: 0 });
      const { values, width } = image.projection;
      const good = Array.from(values).filter(Number.isFinite).sort((a, b) => a - b);
      if (!good.length) continue;
      const low = good[Math.floor((good.length - 1) * 0.05)];
      const high = good[Math.floor((good.length - 1) * 0.995)];
      const span = high > low ? high - low : 1;
      const pixels = Array.from(values, value => Number.isFinite(value) ? Math.round(
        255 * Math.asinh(8 * Math.max(0, Math.min(1, (value - low) / span))) / Math.asinh(8)
      ) : null);
      return { canvas: canvasFor(width, pixels), observation, stack: null, fovArcmin, coverage: good.length / values.length };
    } catch (error) {
      signal.throwIfAborted();
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return null;
}

export async function loadDestination({ target, fovArcmin, detector, infrared }, signal, progress) {
  const deadline = AbortSignal.timeout(30000);
  const requestSignal = AbortSignal.any([signal, deadline]);
  const results = {};
  const load = async (key, task) => {
    try {
      const value = await task();
      results[key] = { value, state: value && (key !== 'gaia' || value.stars.length) ? 'ready' : 'no coverage' };
    } catch (error) {
      results[key] = { value: null, state: deadline.aborted || error.name === 'TimeoutError' ? 'timed out' : 'unavailable', error: error.message };
    }
    if (!signal.aborted) progress(results);
  };
  await Promise.all([
    load('gaia', () => json('/api/flight-stars', {
      raDeg: target.raDeg, decDeg: target.decDeg, radiusDeg: Math.max(1, fovArcmin * Math.SQRT2 / 120)
    }, requestSignal)),
    load('infrared', () => infrared || loadInfrared(target, fovArcmin, detector, requestSignal)),
    load('optical', () => loadOptical(target, fovArcmin, requestSignal))
  ]);
  signal.throwIfAborted();
  return { target, detector, fovArcmin, results, ...prepareStars(results.gaia.value?.stars || [], target, results.infrared.value) };
}
