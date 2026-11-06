import test from 'node:test';
import assert from 'node:assert/strict';
import { differenceGrid, evidenceLoader, evidenceStretch, wavelengthRange } from '../flight-evidence.js';
import { makeFits } from './fixtures/fits-builder.js';
import { browserWorkerClass } from './fixtures/browser-worker.js';

function frame(day, detector = 1) {
  return { observedStartUtc: `2026-03-0${day}T00:00:00Z`, detector, wavelengthMinUm: .8, wavelengthMaxUm: 1.05,
    accessUrl: `https://irsa.ipac.caltech.edu/ibe/data/spherex/qr3/level2/test${day}.fits` };
}

test('difference preserves the sign and excludes pixels missing from either observation', () => {
  const first = { frame: frame(1), values: Float32Array.of(2, 8, NaN, 7, 4), unit: 'MJy/sr', band: [.8, 1.05] };
  const second = { frame: frame(2), values: Float32Array.of(5, 3, 5, NaN, 4), unit: 'MJy/sr', band: [.9, 1.08] };
  const result = differenceGrid(second, first);
  assert.equal(result.earlier, first);
  assert.deepEqual([...result.values], [3, -5, NaN, NaN, 0]);
  assert.throws(() => differenceGrid(first, first), /different times/);
  assert.throws(() => differenceGrid(first, { ...second, frame: frame(2, 2) }), /same detector/);
  assert.throws(() => differenceGrid(first, { ...second, band: [1.05, 1.4] }), /overlapping wavelength/);
  assert.throws(() => differenceGrid(first, { ...second, unit: null }), /science units/);
  assert.throws(() => differenceGrid(first, { ...second, unit: 'mJy/sr' }), /science units/);
  assert.throws(() => differenceGrid(first, { ...second, values: Float32Array.of(1) }), /same sky grid/);
  assert.throws(() => differenceGrid(first, { ...second, values: Float32Array.of(NaN, NaN, 1, NaN, NaN) }), /common valid pixels/);
  assert.deepEqual(evidenceStretch([Float32Array.of(2, 2, 2, 20)]), { low: 2, span: 18 });
  assert.deepEqual(wavelengthRange([frame(1), { wavelengthMinUm: .92, wavelengthMaxUm: 1.2 }]), [.92, 1.05]);
  assert.equal(wavelengthRange([frame(1), {}]), null);
});

test('verification loads dated FITS observations onto one fixed grid, including across RA zero', async () => {
  const Worker = browserWorkerClass(makeFits());
  globalThis.Worker = Worker;
  const loader = evidenceLoader({ raDeg: .005, decDeg: 4.69 }, 8);
  try {
    const signal = new AbortController().signal;
    const first = frame(1), second = { ...frame(2), exposures: [frame(2), frame(3)] };
    const [a, b] = await Promise.all([loader.load(first, signal), loader.load(second, signal)]);
    assert.deepEqual(a.values, b.values);
    assert.equal(b.used, 2);
    assert.equal(b.unit, 'MJy/sr');
    assert.ok(a.values.some(Number.isNaN));
    assert.ok(differenceGrid(a, b).values.every(value => value === 0 || Number.isNaN(value)));
    assert.equal(await loader.load(first, signal), a);
    await assert.rejects(loader.load(first, AbortSignal.abort()), { name: 'AbortError' });
  } finally {
    loader.dispose();
    delete globalThis.Worker;
    await Worker.close();
  }
});
