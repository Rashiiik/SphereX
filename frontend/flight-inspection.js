import { differenceGrid, evidenceLoader, evidenceStretch, paintEvidence } from './flight-evidence.js';
import { InspectionScene } from './flight-inspection-scene.js';
import { canvasSizeFor } from './sky-projection.js';
import { frameDelayMs, frameTime, observationKey } from './timelapse-core.js';

const markup = `
  <header class="inspection-header">
    <div><h2 id="inspection-title">SPHEREx verification flight</h2><p data-ui="field"></p></div>
    <div class="inspection-row"><button data-ui="catalog" type="button">Catalog flight</button>
      <button data-ui="exit" type="button" autofocus>Return to image viewer</button></div>
  </header>
  <div class="inspection-viewport">
    <canvas class="flight-view" aria-label="Spaceship and the aligned SPHEREx observation field"></canvas>
  </div>
  <section class="inspection-controls" aria-label="Flight and comparison controls">
    <div class="inspection-row">
      <button class="flight-primary" data-ui="fly" type="button">Fly to marker</button>
      <button data-ui="skip" type="button" hidden>Skip flight</button>
      <button data-ui="overview" type="button" hidden>Back to field</button>
      <span data-ui="marker"></span>
      <span data-ui="mask-legend" hidden>Hatched pixels have no usable data.</span>
    </div>
    <div class="inspection-row" data-ui="controls">
      <label>View <select data-ui="mode"><option value="time-lapse">Time-lapse</option><option value="blink">Blink</option><option value="difference">Difference</option></select></label>
      <div class="inspection-row" data-ui="sequence">
        <button data-ui="previous" type="button" aria-label="Previous frame">‹</button>
        <label>Frame <input data-ui="frame" type="range" min="0" step="1"></label>
        <button data-ui="next" type="button" aria-label="Next frame">›</button>
      </div>
      <div class="inspection-row" data-ui="pair" hidden>
        <label>Frame A <select data-ui="first"></select></label>
        <label>Frame B <select data-ui="second"></select></label>
      </div>
      <button data-ui="play" type="button">Play</button>
      <label data-ui="rate">Speed <select data-ui="speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label>
    </div>
    <p data-ui="caption" class="inspection-caption"></p>
    <div class="inspection-row"><p data-ui="status" role="status"></p><button data-ui="retry" type="button" hidden>Retry frame</button></div>
  </section>`;

const dateLabel = frame => (frame.observedStartUtc || '').replace('T', ' ').slice(0, 19) + ' UTC';
const bandLabel = band => band ? `${band[0].toFixed(3)}–${band[1].toFixed(3)} µm` : 'wavelength unavailable';
const frameLabel = entry => `${dateLabel(entry.frame)} · D${entry.frame.detector} · ${bandLabel(entry.band)}`
  + (entry.used < entry.total ? ` · ${entry.used}/${entry.total} exposures loaded` : entry.used > 1 ? ` · ${entry.used} exposures stacked` : '');

export function openInspection({ field, fovArcmin, detector, frames, selectedFrame, marker, evidenceFrameIds }, trigger, openCatalog) {
  const dialog = document.createElement('dialog');
  dialog.className = 'flight-dialog inspection-dialog';
  dialog.setAttribute('aria-labelledby', 'inspection-title');
  dialog.innerHTML = markup;
  const ui = Object.fromEntries([...dialog.querySelectorAll('[data-ui]')].map(node => [node.dataset.ui, node]));
  const canvas = dialog.querySelector('canvas');
  const size = canvasSizeFor(fovArcmin);
  const loader = evidenceLoader(field, fovArcmin);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const count = frames.length;
  let scene, request, timer, displayed, timeStretch;
  let playing = false, loading = false, closed = false, ready = false, travelling = false, closeView = false, hasImage = false;
  let index = Math.max(0, frames.findIndex(frame => observationKey(frame) === observationKey(selectedFrame)));
  let mode = 'time-lapse';

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    request?.abort();
    loader.dispose();
    scene?.dispose();
    dialog.close();
    dialog.remove();
    window.dispatchEvent(new Event('sky:flight-closed'));
    trigger.focus({ preventScroll: true });
  }

  function setMarker(sky) {
    const visible = scene.setMarker(sky);
    ui.marker.textContent = visible ? `Marker · RA ${sky.raDeg.toFixed(5)}° · Dec ${sky.decDeg.toFixed(5)}°`
      : sky ? 'The saved marker is outside this field. Select a point on the image.' : 'Select a point on the image to mark it.';
    return visible;
  }

  function updateFlightControls() {
    ui.fly.disabled = !scene.marker.visible || !hasImage || travelling;
    ui.skip.hidden = !travelling;
    ui.overview.hidden = !closeView && !travelling;
  }

  function fly(closeUp, skip = false) {
    closeView = closeUp;
    travelling = true;
    updateFlightControls();
    scene.fly(closeUp, skip || reduceMotion.matches ? 0 : 1450, () => {
      travelling = false;
      updateFlightControls();
    });
  }

  function updateControls() {
    const comparison = mode !== 'time-lapse';
    ui.sequence.hidden = comparison;
    ui.pair.hidden = !comparison;
    ui.play.hidden = ui.rate.hidden = mode === 'difference';
    ui.play.textContent = playing ? 'Pause' : 'Play';
    ui.play.disabled = !playing && (!ready || count < 2 || loading);
    ui.previous.disabled = index <= 0;
    ui.next.disabled = index >= count - 1;
    ui.frame.value = index;
    if (count) ui.frame.setAttribute('aria-valuetext', `${index + 1} of ${count} · ${dateLabel(frames[index])}`);
  }

  function draw(entry, limits, caption, signed = false) {
    paintEvidence(scene.image, entry.values, limits, signed);
    scene.updateImage();
    ui.caption.textContent = caption;
    ui['mask-legend'].hidden = !entry.values.some(Number.isNaN);
    hasImage = true;
    updateFlightControls();
  }

  function drawBlink() {
    const { entries, limits, side } = displayed;
    draw(entries[side], limits, `${side ? 'B' : 'A'} · ${frameLabel(entries[side])} · shared stretch`);
  }

  function schedule() {
    clearTimeout(timer);
    if (!playing || loading || !ready || closed) return;
    timer = setTimeout(() => {
      if (mode === 'blink') {
        displayed.side = 1 - displayed.side;
        drawBlink();
        schedule();
      } else {
        index = (index + 1) % count;
        void loadView();
      }
    }, frameDelayMs(Number(ui.speed.value)));
  }

  async function loadView() {
    clearTimeout(timer);
    request?.abort();
    const controller = request = new AbortController();
    const { signal } = controller;
    const requestedMode = mode;
    const selection = requestedMode === 'time-lapse' ? [frames[index]] : [frames[Number(ui.first.value)], frames[Number(ui.second.value)]];
    loading = true;
    ready = false;
    ui.retry.hidden = true;
    updateControls();
    ui.status.textContent = `Loading ${selection.map(dateLabel).join(' and ')}…`;
    try {
      if (selection.length === 2 && (selection[0] === selection[1] || frameTime(selection[0]) === frameTime(selection[1]))) {
        throw new Error('Choose two different observation times.');
      }
      const entries = await Promise.all(selection.map(frame => loader.load(frame, signal)));
      if (signal.aborted) return;
      const [first, second] = entries;
      if (requestedMode === 'time-lapse') {
        timeStretch ??= evidenceStretch([first.values]);
        draw(first, timeStretch, `${frameLabel(first)} · frame ${index + 1} of ${count} · fixed stretch`);
      } else if (requestedMode === 'blink') {
        displayed = { entries, limits: evidenceStretch(entries.map(entry => entry.values)), side: 0 };
        drawBlink();
      } else {
        const difference = differenceGrid(first, second);
        draw(difference, evidenceStretch([difference.values], true), `${frameLabel(difference.later)} minus ${frameLabel(difference.earlier)} · orange brighter · blue fainter`, true);
      }
      ui.status.textContent = requestedMode === 'difference'
        ? 'Visual comparison. Background, calibration, wavelength and image sharpness can leave residuals.'
        : count < 2 ? 'Only one dated frame is available for this detector. Load more observations to compare.' : '';
      ready = true;
    } catch (error) {
      if (signal.aborted) return;
      controller.abort();
      playing = false;
      ui.status.textContent = `${error.message}${hasImage ? ' The last good view is still shown.' : ''}`;
      ui.retry.hidden = false;
    } finally {
      if (request === controller && !closed) {
        loading = false;
        updateControls();
        schedule();
      }
    }
  }

  ui.field.textContent = `${field.name} · D${detector} · ${fovArcmin}′ field · fixed sky alignment`;
  ui.controls.hidden = !count;
  ui.frame.max = Math.max(0, count - 1);
  ui.frame.disabled = count < 2;
  ui.mode.disabled = count < 2;
  for (const [i, frame] of frames.entries()) {
    for (const select of [ui.first, ui.second]) select.add(new Option(dateLabel(frame), i));
  }
  const evidenceIndex = id => id == null ? -1 : frames.findIndex(frame => observationKey(frame) === id || frame.observationId === id || frame.productId === id);
  const [firstIndex, secondIndex] = (evidenceFrameIds || []).map(evidenceIndex);
  ui.first.value = firstIndex >= 0 ? firstIndex : 0;
  ui.second.value = secondIndex >= 0 ? secondIndex : count - 1;

  (document.fullscreenElement || document.body).append(dialog);
  try {
    scene = new InspectionScene(canvas, field, size, () => {
      close();
      trigger.dispatchEvent(new CustomEvent('sky:flight-unavailable', { detail: 'The 3D renderer lost its connection. Reopen flight to retry.' }));
    });
    dialog.showModal();
  } catch (error) {
    scene?.dispose();
    dialog.remove();
    throw error;
  }
  window.dispatchEvent(new Event('sky:flight-opened'));
  setMarker(marker);
  updateFlightControls();
  updateControls();
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  ui.exit.onclick = close;
  ui.catalog.onclick = () => { close(); void openCatalog(); };
  ui.fly.onclick = () => fly(true);
  ui.skip.onclick = () => fly(closeView, true);
  ui.overview.onclick = () => fly(false, travelling);
  canvas.onclick = event => {
    if (travelling) return;
    const sky = scene.pick(event);
    if (sky) { setMarker(sky); updateFlightControls(); }
  };
  ui.mode.onchange = () => { mode = ui.mode.value; playing = false; void loadView(); };
  ui.frame.oninput = () => { index = Number(ui.frame.value); playing = false; void loadView(); };
  ui.previous.onclick = () => { index--; playing = false; void loadView(); };
  ui.next.onclick = () => { index++; playing = false; void loadView(); };
  ui.first.onchange = ui.second.onchange = () => { playing = false; void loadView(); };
  ui.retry.onclick = () => void loadView();
  ui.play.onclick = () => { playing = !playing; updateControls(); schedule(); };
  ui.speed.onchange = schedule;
  if (count) void loadView();
  else ui.status.textContent = 'Return to the image viewer and search for dated SPHEREx observations to verify this field.';
}
