import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { positionAt, prepareStars, shipCoordinates, starDistance } from '../flight-data.js';
import { createFlightArchiveHandler, projectOpticalFits } from '../lib/flight-archive.js';

const example = { source_id: '6999999999999999999', ra: 359.9999, dec: 0, ref_epoch: 2016, pmra: 1000, pmdec: 0,
  parallax: 8, parallax_error: .4, phot_g_mean_mag: 5 };
const skyCenter = { raDeg: 0, decDeg: 0 };

test('Gaia epoch propagation wraps RA and leaves missing motion at the reference epoch', () => {
  const position = positionAt(example, 2026);
  assert.ok(Math.abs(position.raDeg - .00267777777) < 1e-8);
  assert.equal(position.decDeg, 0);
  assert.equal(position.propagated, true);
  assert.equal(positionAt({ ...example, pmra: null }, 2026).epoch, 2016);
  assert.ok(positionAt({ ...example, dec: 90 }, 2026).direction.every(Number.isFinite));
});

test('flight stars have distance-scaled depth and no fabricated distances', () => {
  const reference = { ...example, ra: 0 };
  assert.deepEqual(starDistance(reference), { parsecs: 125, errorParsecs: 6.25 });
  assert.equal(starDistance({ ...reference, parallax: -8 }), null);
  const data = prepareStars([reference, { ...reference, parallax: 4 }, { ...reference, parallax_error: 2 }], skyCenter, null);
  assert.equal(data.stars.length, 3);
  assert.equal(data.flyable.length, 2);
  assert.equal(Math.abs(data.flyable[0].xyz[2] - data.flyable[1].xyz[2]), 125);
  assert.equal(data.stars[2].xyz, undefined);
  const exposure = prepareStars([reference], skyCenter, { observation: { observedStartUtc: '2026-01-01T00:00:00Z' } });
  assert.equal(exposure.stars[0].position.propagated, true);
  const stack = prepareStars([reference], skyCenter, { stack: {}, observation: { observedStartUtc: '2026-01-01T00:00:00Z' } });
  assert.equal(stack.stars[0].position.epoch, 2016);
});

test('ship coordinates invert the star frame and update with lateral and radial travel', () => {
  const target = { raDeg: 359.9, decDeg: 72 };
  const row = { ...example, ra: .1, dec: 72.2 };
  const { flyable: [star], originDistance } = prepareStars([row], target, null);
  const sky = shipCoordinates(target, originDistance, star.xyz);
  assert.ok(Math.abs(sky.raDeg - row.ra) < 1e-9);
  assert.ok(Math.abs(sky.decDeg - row.dec) < 1e-9);
  assert.ok(Math.abs(sky.distance - 125) < 1e-9);
  const moved = shipCoordinates(target, originDistance, [star.xyz[0] + 1, star.xyz[1], star.xyz[2] - 1]);
  assert.ok(Math.abs(moved.raDeg - sky.raDeg) > .1);
  assert.ok(moved.distance > sky.distance);
  assert.equal(shipCoordinates(skyCenter, 125, [0, 0, 125]), null);
});

function responseRecorder() {
  const response = new EventEmitter();
  response.statusCode = 200;
  response.headers = new Map();
  response.setHeader = (key, value) => response.headers.set(key, value);
  response.end = body => { response.body = JSON.parse(body); };
  return response;
}

test('Gaia proxy validates positions, preserves exact IDs, and preserves missing values', async () => {
  let calls = 0;
  const handler = createFlightArchiveHandler('stars', async (url, { body }) => {
    calls++;
    assert.equal(url, 'https://irsa.ipac.caltech.edu/TAP/sync');
    assert.match(body.get('QUERY'), /TOP 2001 .*CIRCLE\(0, 0, 1\)/);
    return new Response('source_id,ra,dec,ref_epoch,pmra,pmdec,parallax,parallax_error,phot_g_mean_mag,ruwe\n'
      + example.source_id + ',0,0,2016,,,8,.4,5,\n');
  });
  const invalid = responseRecorder();
  await handler({ method: 'GET', url: '/api/flight-stars?raDeg=0&raDeg=1&decDeg=0&radiusDeg=1' }, invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(calls, 0);
  const good = responseRecorder();
  await handler({ method: 'GET', url: '/api/flight-stars?raDeg=0&decDeg=0&radiusDeg=1' }, good);
  assert.equal(good.statusCode, 200);
  assert.equal(good.body.stars[0].source_id, example.source_id);
  assert.equal(good.body.stars[0].pmra, null);
});

test('stellar profile lookup validates string IDs and caches Gaia radius estimates', async () => {
  let calls = 0;
  const handler = createFlightArchiveHandler('profile', async url => {
    calls++;
    assert.match(url.searchParams.get('QUERY'), /WHERE source_id = 6999999999999999999$/);
    return new Response('<VOTABLE><INFO name="QUERY_STATUS" value="OK"/><TABLE>'
      + '<FIELD name="source_id"/><FIELD name="radius_gspphot"/><TABLEDATA><TR><TD>'
      + example.source_id + '</TD><TD>1.2</TD></TR></TABLEDATA></TABLE></VOTABLE>');
  });
  const invalid = responseRecorder();
  await handler({ method: 'GET', url: '/api/flight-star-profile?sourceId=9223372036854775808' }, invalid);
  assert.equal(invalid.statusCode, 400);
  for (let i = 0; i < 2; i++) {
    const response = responseRecorder();
    await handler({ method: 'GET', url: '/api/flight-star-profile?sourceId=' + example.source_id }, response);
    assert.deepEqual(response.body, { sourceId: example.source_id, radiusSolar: 1.2 });
  }
  assert.equal(calls, 1);
});

test('optical FITS projection is north-up, east-left and keeps uncovered pixels transparent', () => {
  const scale = 6.15 / 3600;
  const cards = ['SIMPLE  = T', 'BITPIX  = -32', 'NAXIS   = 2', 'NAXIS1  = 8', 'NAXIS2  = 8',
    "CTYPE1  = 'RA---TAN'", "CTYPE2  = 'DEC--TAN'", 'CRVAL1  = 0', 'CRVAL2  = 0',
    'CRPIX1  = 4.5', 'CRPIX2  = 4.5', 'CDELT1  = ' + scale, 'CDELT2  = ' + scale, 'END'];
  const bytes = new Uint8Array(5760);
  bytes.set(new TextEncoder().encode(cards.map(card => card.padEnd(80)).join('').padEnd(2880)));
  const view = new DataView(bytes.buffer);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    view.setFloat32(2880 + (y * 8 + x) * 4, y * 20 + x);
  }
  const image = projectOpticalFits(bytes, skyCenter, 1);
  assert.equal(image.width, 10);
  assert.equal(image.pixels[0], null);
  assert.ok(image.coverage > .5 && image.coverage < 1);
  const at = (x, y) => image.pixels[y * image.width + x];
  assert.ok(at(3, 4) > at(6, 4));
  assert.ok(at(5, 3) > at(5, 6));
});
