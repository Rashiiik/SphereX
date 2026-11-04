export const SESAME_URL = 'https://cds.unistra.fr/cgi-bin/nph-sesame/-oI/SNV';
export class ResolveError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
export function validateName(params) {
  const names = params.getAll('name');
  const raw = names[0] || '';
  if (names.length !== 1 || !raw.trim() || raw.length > 200 || /[\p{Cc}\p{Cf}&;]/u.test(raw)) {
    throw new ResolveError('Enter one object name, up to 200 characters.', 400, 'INVALID_NAME');
  }
  return raw.trim();
}
export function parseSesame(text) {
  if (text.length > 1000000 || !/^#\s/m.test(text) || /<\s*(?:!doctype|html)/i.test(text)) throw new ResolveError('The resolver returned an invalid response. Please retry.', 502, 'UPSTREAM_ERROR');
  const sections = text.split(/^#=/m).slice(1);
  const section = sections.find(part => /^%J\s/m.test(part));
  if (!section) {
    const reportsSuccess = /^#=[SNV]=[^\n]*:\s*[1-9]\d*\s*$/m.test(text);
    if (!reportsSuccess && (/^#=[SNV]=[^\n]*:\s*0\s*$/m.test(text) || /^#!.*(?:nothing found|not found|no match)/im.test(text))) throw new ResolveError('No object found. Check the spelling or try a catalog identifier.', 404, 'NOT_FOUND');
    throw new ResolveError('The resolver returned an invalid response. Please retry.', 502, 'UPSTREAM_ERROR');
  }
  const source = section.match(/^([SNV])=([^\n]+?):\s*\d+/);
  const match = section.match(/^%J\s+(\S+)\s+(\S+)(?:\s|$)/m);
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const raDeg = Number(match?.[1]), decDeg = Number(match?.[2]);
  if (!source || !match || !numeric.test(match[1]) || !numeric.test(match[2]) || !Number.isFinite(raDeg) || !Number.isFinite(decDeg) || raDeg < 0 || raDeg >= 360 || decDeg < -90 || decDeg > 90) throw new ResolveError('The resolver returned invalid coordinates. Please retry.', 502, 'UPSTREAM_ERROR');
  return { resolvedName: section.match(/^%I\.0\s+(.+)$/m)?.[1].trim() || null, raDeg, decDeg, frame: 'icrs', source: { name: 'CDS Sesame', resolver: { S: 'SIMBAD', N: 'NED', V: 'VizieR' }[source[1]], url: 'https://cds.unistra.fr/cgi-bin/Sesame' } };
}
export function createNameResolver({ fetchImpl = fetch, now = Date.now, timeoutMs = 10000, ttlMs = 86400000, maxEntries = 200 } = {}) {
  const cache = new Map();
  return async params => {
    const submittedName = validateName(params), key = submittedName.toLowerCase();
    const cached = cache.get(key);
    if (cached && now() - cached.at < ttlMs) return { ...cached.data, submittedName };
    cache.delete(key);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(SESAME_URL + '?' + encodeURIComponent(submittedName), { signal: controller.signal, redirect: 'error', headers: { Accept: 'text/plain' } });
      if (!response.ok) throw new ResolveError('Object lookup is temporarily unavailable. Retry or use presets or coordinates.', 502, 'UPSTREAM_ERROR');
      const data = { ...parseSesame(await response.text()), retrievedAt: new Date(now()).toISOString() };
      cache.set(key, { at: now(), data });
      while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
      return { ...data, submittedName };
    } catch (error) {
      if (controller.signal.aborted) throw new ResolveError('Object lookup timed out. Retry or use presets or coordinates.', 504, 'TIMEOUT');
      if (error instanceof ResolveError) throw error;
      throw new ResolveError('Object lookup is temporarily unavailable. Retry or use presets or coordinates.', 502, 'UPSTREAM_ERROR');
    } finally { clearTimeout(timer); }
  };
}
