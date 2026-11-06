import { createSearchResources, createWorkGate } from './resources.js';
import { matrixFor, parseHeader, projectSkyToPixel, skyGrid } from './fits-engine.js';

const gaiaUrl = 'https://irsa.ipac.caltech.edu/TAP/sync';
const ps1 = 'https://ps1images.stsci.edu/cgi-bin/';
const maxStars = 2000;
const fields = ['source_id', 'ra', 'dec', 'ref_epoch', 'pmra', 'pmdec', 'parallax', 'parallax_error', 'phot_g_mean_mag', 'ruwe'];
const optionalFields = ['bp_rp', 'teff_gspphot'];

class ArchiveError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function number(params, key, min, max) {
  const [raw, duplicate] = params.getAll(key);
  if (!raw?.trim() || duplicate !== undefined || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) {
    throw new ArchiveError(400, 'Enter a valid ' + key + '.');
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max || (key === 'raDeg' && value === 360)) {
    throw new ArchiveError(400, key + ' is outside the supported range.');
  }
  return value;
}

async function readBounded(response, limit, signal) {
  if (!response.body) throw new ArchiveError(502, 'The archive returned an empty response.');
  const declared = Number(response.headers.get('content-length'));
  if (declared > limit) {
    await response.body.cancel();
    throw new ArchiveError(502, 'The archive response exceeds the flight data budget.');
  }
  const reader = response.body.getReader();
  let bytes = new Uint8Array(declared || Math.min(65536, limit)), size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, size);
      const next = size + value.length;
      if (next > limit) throw new ArchiveError(502, 'The archive response exceeds the flight data budget.');
      if (next > bytes.length) {
        const larger = new Uint8Array(Math.min(limit, Math.max(next, bytes.length * 2)));
        larger.set(bytes);
        bytes = larger;
      }
      bytes.set(value, size);
      size = next;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function archiveFetch(fetchImpl, url, signal, options = {}) {
  const response = await fetchImpl(url, { ...options, signal, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ArchiveError(502, 'The upstream archive is temporarily unavailable.');
  }
  return response;
}

function decodeGaia(csv) {
  const [first, ...lines] = csv.trim().split(/\r?\n/);
  const columns = first.replace(/"/g, '').trim().toLowerCase().split(',').map(name => name.trim());
  if (!fields.every(field => columns.includes(field))) throw new ArchiveError(502, 'Gaia returned an unexpected catalog response.');
  const stars = [];
  for (const line of lines) {
    const values = line.replace(/"/g, '').split(',');
    const row = Object.fromEntries([...fields, ...optionalFields].map(field => {
      const value = values[columns.indexOf(field)]?.trim();
      return [field, field === 'source_id' ? value : value && Number.isFinite(Number(value)) ? Number(value) : null];
    }));
    if (/^\d+$/.test(row.source_id) && Number.isFinite(row.ra) && Number.isFinite(row.dec)) stars.push(row);
  }
  return { source: 'Gaia DR3 via IRSA', stars: stars.slice(0, maxStars), truncated: stars.length > maxStars };
}

async function starsFromArchive({ raDeg, decDeg, size }, signal, fetchImpl) {
  const query = 'SELECT TOP 2001 ' + [...fields, ...optionalFields].join(', ') + ' FROM gaia_dr3_source '
    + 'WHERE CONTAINS(POINT(ra, dec), CIRCLE(' + [raDeg, decDeg, size].join(', ') + '))=1 '
    + 'AND phot_g_mean_mag IS NOT NULL ORDER BY phot_g_mean_mag, source_id';
  const response = await archiveFetch(fetchImpl, gaiaUrl, signal, {
    method: 'POST', body: new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: query })
  });
  return decodeGaia(new TextDecoder().decode(await readBounded(response, 1024 * 1024, signal)));
}

async function profileFromArchive(sourceId, signal, fetchImpl) {
  const query = 'SELECT source_id, radius_gspphot FROM gaiadr3.astrophysical_parameters WHERE source_id = ' + sourceId;
  const url = new URL('https://gaia.aip.de/tap/sync');
  url.search = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'votable', QUERY: query });
  const response = await archiveFetch(fetchImpl, url, signal);
  const body = new TextDecoder().decode(await readBounded(response, 8192, signal));
  const table = /<TABLEDATA(?:\s*\/>|>([\s\S]*?)<\/TABLEDATA>)/i.exec(body);
  if (!table || !/<INFO\s+name="QUERY_STATUS"\s+value="OK"/i.test(body)
    || !/<FIELD\s+name="source_id"[\s\S]*?<FIELD\s+name="radius_gspphot"/i.test(body)) {
    throw new ArchiveError(502, 'Gaia returned an unexpected stellar profile.');
  }
  const rows = table[1]?.trim() ?? '';
  const row = /<TR>\s*<TD>\s*(\d+)\s*<\/TD>\s*(?:<TD>\s*([^<]*?)\s*<\/TD>|<TD\s*\/>)\s*<\/TR>/i.exec(rows);
  if (rows && row?.[1] !== sourceId) throw new ArchiveError(502, 'Gaia returned a profile for a different source.');
  const radius = row?.[2];
  const value = Number(radius);
  return { sourceId, radiusSolar: Number.isFinite(value) && value > 0 ? value : null };
}

function opticalFilename(table) {
  const [first, ...rows] = table.trim().split(/\r?\n/);
  const index = first.trim().split(/\s+/).indexOf('filename');
  if (index === -1) throw new ArchiveError(502, 'Pan-STARRS returned an unexpected image list.');
  return rows.map(row => row.trim().split(/\s+/)[index])
    .find(file => /^\/?rings[\w./-]+\.fits$/i.test(file || '') && !file.includes('..'));
}

export function projectOpticalFits(bytes, target, fovArcmin) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { header, dataOffset } = parseHeader(bytes, 0);
  const { NAXIS, NAXIS1: width, NAXIS2: height, BITPIX, BSCALE = 1, BZERO = 0, BLANK } = header;
  const pixelBytes = Math.abs(BITPIX) / 8;
  const read = new Map([[-32, view.getFloat32], [-64, view.getFloat64], [8, view.getUint8], [16, view.getInt16], [32, view.getInt32]]).get(BITPIX);
  if (!header.SIMPLE || NAXIS !== 2 || !read || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 2 || height < 2 || dataOffset + width * height * pixelBytes > view.byteLength) {
    throw new ArchiveError(502, 'Pan-STARRS returned an unsupported FITS cutout.');
  }
  // Some PS1 files spell the PC matrix indices with three digits.
  for (const [standard, legacy] of Object.entries({ PC1_1: 'PC001001', PC1_2: 'PC001002', PC2_1: 'PC002001', PC2_2: 'PC002002' })) {
    if (header[standard] === undefined && header[legacy] !== undefined) header[standard] = header[legacy];
  }
  const image = { header, matrix: matrixFor(header) };
  const grid = skyGrid(target, fovArcmin);
  const values = [];
  for (let index = 0; index < grid.coordinates.length; index += 2) {
    const point = projectSkyToPixel(image, grid.coordinates[index], grid.coordinates[index + 1]);
    const x = Math.round(point?.[0]), y = Math.round(point?.[1]);
    if (!(x >= 0 && x < width && y >= 0 && y < height)) { values.push(null); continue; }
    const value = read.call(view, dataOffset + (y * width + x) * pixelBytes, false);
    const scaled = value * BSCALE + BZERO;
    values.push(value === BLANK || !Number.isFinite(scaled) ? null : scaled);
  }
  const valid = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!valid.length) return null;
  const low = valid[Math.floor((valid.length - 1) * 0.05)];
  const high = valid[Math.floor((valid.length - 1) * 0.998)];
  const span = high > low ? high - low : 1;
  const pixels = values.map(value => value === null ? null : Math.round(
    255 * Math.asinh(8 * Math.max(0, Math.min(1, (value - low) / span))) / Math.asinh(8)
  ));
  return { pixels, width: grid.width, coverage: valid.length / values.length, fovArcmin };
}

async function opticalFromArchive({ raDeg, decDeg, size }, signal, fetchImpl) {
  const parameters = { ra: raDeg, dec: decDeg, filters: 'r', type: 'stack' };
  const list = new URL('ps1filenames.py', ps1);
  list.search = new URLSearchParams(parameters);
  const response = await archiveFetch(fetchImpl, list, signal);
  const filename = opticalFilename(new TextDecoder().decode(await readBounded(response, 65536, signal)));
  const source = 'Pan-STARRS PS1 r-band stack via MAST';
  if (!filename) return { source, image: null };
  const cutout = new URL('fitscut.cgi', ps1);
  const nativeSize = Math.ceil(size * 240) + 8;
  // Request a downsampled FITS with adjusted WCS, retaining the full footprint
  // without transferring a native-resolution (up to 59 MB) cutout.
  cutout.search = new URLSearchParams({ ra: raDeg, dec: decDeg, size: nativeSize,
    output_size: Math.min(512, nativeSize), format: 'fits', red: filename });
  const fits = await archiveFetch(fetchImpl, cutout, signal);
  const image = projectOpticalFits(await readBounded(fits, 4 * 1024 * 1024, signal), { raDeg, decDeg }, size);
  return { source, image };
}

export function createFlightArchiveHandler(kind, fetchImpl = fetch, gate = createWorkGate()) {
  const gaia = kind === 'stars';
  const profile = kind === 'profile';
  const load = gaia ? starsFromArchive : opticalFromArchive;
  const cache = profile && createSearchResources({ maxEntries: 128, maxBytes: 32768, gate });
  return async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      res.statusCode = 405;
      res.end(JSON.stringify({ error: 'Use GET to load a destination layer.' }));
      return;
    }
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(profile ? 8000 : 25000);
    const signal = AbortSignal.any([controller.signal, timeout]);
    const disconnect = () => controller.abort();
    res.once('close', disconnect);
    let release;
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      let data;
      if (profile) {
        const [sourceId, duplicate] = params.getAll('sourceId');
        if (duplicate !== undefined || !/^[1-9]\d{0,18}$/.test(sourceId || '') || BigInt(sourceId) > 9223372036854775807n) {
          throw new ArchiveError(400, 'Enter a Gaia DR3 source ID.');
        }
        data = cache.get(sourceId, Date.now());
        if (!data) {
          release = cache.gate.acquire();
          data = await profileFromArchive(sourceId, signal, fetchImpl);
          cache.set(sourceId, data, Date.now() + 3600000, Date.now());
        }
      } else {
        const raDeg = number(params, 'raDeg', 0, 360);
        const decDeg = number(params, 'decDeg', -90, 90);
        const size = gaia ? number(params, 'radiusDeg', 0.1, 4) : number(params, 'fovArcmin', 1, 16);
        release = gate.acquire();
        data = await load({ raDeg, decDeg, size }, signal, fetchImpl);
      }
      if (!res.destroyed) {
        res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=3600');
        res.end(JSON.stringify(data));
      }
    } catch (error) {
      if (res.destroyed) return;
      if (error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
      res.statusCode = timeout.aborted ? 504 : error.status || 502;
      const message = timeout.aborted ? 'The archive took too long to respond.' : error.status ? error.message : 'The archive layer could not be loaded.';
      res.end(JSON.stringify({ error: message }));
    } finally {
      res.off('close', disconnect);
      release?.();
    }
  };
}
