import { parseCoordinate } from './coordinates.js';
import { presets } from './presets.js';
import { skyToCanvas } from './sky-projection.js';
import { loadDestination, loadInfrared, loadOptical, loadStarProfile, pleiades, prepareStars, shipCoordinates } from './flight-data.js';
import { FlightScene } from './flight-scene.js';

const markup = '<div class="flight-shell">'
  + '<canvas class="flight-view" aria-label="Third-person view of Endurance"></canvas>'
  + '<header class="flight-header"><div><h2 id="flight-title">Endurance</h2><p data-ui="location"></p></div>'
  + '<div class="flight-actions"><button data-ui="sound" aria-pressed="false">Sound off</button>'
  + '<button data-ui="exit" autofocus>Return to image viewer</button></div></header>'
  + '<div class="flight-status" data-ui="status" role="status" aria-live="polite"></div>'
  + '<div class="flight-position" data-ui="ship-position" aria-label="Live simulated ship coordinates" hidden><strong>Ship position</strong>'
  + '<span data-ui="ship-sky"></span><span data-ui="ship-local"></span></div>'
  + '<a class="flight-sky-credit" href="https://svs.gsfc.nasa.gov/4851/" target="_blank" rel="noopener noreferrer">Distant sky · NASA Goddard SVS</a>'
  + '<div class="flight-surveys" data-ui="surveys" hidden><div class="flight-plates" data-ui="plates">'
  + '<canvas data-ui="chart" aria-label="Earth-view Gaia positions"></canvas></div>'
  + '<label data-ui="blend-row" hidden>Infrared <input data-ui="blend" type="range" min="0" max="100" value="0" aria-label="Infrared and optical blend"> Optical</label>'
  + '<div data-ui="credits"></div></div>'
  + '<div class="flight-card" data-ui="hint" hidden><p>Fly with WASD or the direction arrows. Drag or use IJKL to look around. Select a star for its details.</p>'
  + '<button data-ui="dismiss">Got it</button></div>'
  + '<div class="flight-card flight-star" data-ui="star" hidden><strong data-ui="star-title"></strong><p data-ui="star-details"></p>'
  + '<button class="flight-primary" data-ui="approach" hidden>Approach</button> '
  + '<button data-ui="clear-star" hidden>Close details</button></div>'
  + '<div class="flight-overlay-actions" data-ui="travel-actions"><button data-ui="skip">Skip animation</button>'
  + '<button data-ui="cancel" hidden>Cancel jump</button><button data-ui="retry" hidden>Retry destination</button>'
  + '<button data-ui="try-pleiades" hidden>Try the Pleiades</button>'
  + '<button data-ui="use-images" hidden>View destination images</button></div>'
  + '<div class="flight-hud" data-ui="hud" hidden>'
  + '<div class="flight-dpad" role="group" aria-label="Ship direction"><button data-direction="forward" aria-label="Fly forward">↑</button>'
  + '<button data-direction="left" aria-label="Strafe left">←</button><button data-direction="reverse" aria-label="Reverse">↓</button>'
  + '<button data-direction="right" aria-label="Strafe right">→</button></div>'
  + '<div class="flight-nav"><label class="flight-star-list">Inspect a star <select data-ui="star-list"></select></label>'
  + '<button data-ui="earth" aria-pressed="false">Earth view</button><button data-ui="recenter">Recenter camera</button>'
  + '<button data-ui="look-back" aria-pressed="false">Look back</button><button data-ui="return-cruise" hidden>Return to cruise</button>'
  + '<button class="flight-primary" data-ui="jump">Hyperjump</button></div></div>'
  + '<form class="flight-jump-panel" data-ui="jump-panel" aria-labelledby="flight-jump-title" hidden>'
  + '<h3 id="flight-jump-title">Set hyperjump destination</h3>'
  + '<label>Destination <select data-ui="target"></select></label>'
  + '<div data-ui="coords" hidden><label>Coordinate format <select data-ui="format"><option value="degrees">Decimal degrees</option><option value="sexagesimal">Hours / degrees, minutes, seconds</option></select></label>'
  + '<label>Right ascension <input data-ui="ra" autocomplete="off"></label><label>Declination <input data-ui="dec" autocomplete="off"></label></div>'
  + '<p data-ui="confirmation"></p><p data-ui="error" role="alert"></p>'
  + '<div class="flight-actions"><button data-ui="back" type="button">Back</button><button class="flight-primary" type="submit">Jump</button></div></form></div>';

const directions = new Map(Object.entries({
  KeyW: 'forward', ArrowUp: 'forward', KeyS: 'reverse', ArrowDown: 'reverse',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right'
}));
const lookKeys = new Set(['KeyI', 'KeyJ', 'KeyK', 'KeyL']);
const choices = [pleiades, ...Object.values(presets)];
const surveyNames = { gaia: 'Gaia DR3', infrared: 'SPHEREx infrared', optical: 'Pan-STARRS optical' };
const positionLabel = target => target.raDeg.toFixed(5) + '°, ' + target.decDeg.toFixed(5) + '°';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function option(label, value) {
  const item = document.createElement('option');
  item.textContent = label;
  item.value = value;
  return item;
}

function loadSetting(key) {
  try { return localStorage.getItem('spherex-flight-' + key) === '1'; } catch { return false; }
}

function saveSetting(key, value) {
  try { localStorage.setItem('spherex-flight-' + key, value ? '1' : '0'); } catch { /* optional storage */ }
}

class HullSound {
  async enable() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return false;
    if (!this.context) {
      const context = this.context = new Audio();
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 135;
      filter.Q.value = .55;
      this.level = context.createGain();
      this.level.gain.value = 0;
      filter.connect(this.level).connect(context.destination);
      for (const [frequency, volume] of [[48, .6], [67, .2]]) {
        const oscillator = context.createOscillator(), mix = context.createGain();
        oscillator.type = 'triangle';
        oscillator.frequency.value = frequency;
        mix.gain.value = volume;
        oscillator.connect(mix).connect(filter);
        oscillator.start();
      }
      // Synthesized, looping hull texture. No licensed show audio is used.
      const noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const noise = noiseBuffer.getChannelData(0);
      for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
      const source = context.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
      source.connect(filter);
      source.start();
    }
    await this.context.resume();
    return true;
  }

  volume(value) {
    if (!this.context || this.context.state !== 'running') return;
    this.level.gain.setTargetAtTime(value * .16, this.context.currentTime, .075);
  }

  suspend() { this.volume(0); this.context?.suspend().catch(() => {}); }
  dispose() { this.context?.close().catch(() => {}); }
}

function dateLabel(layer) {
  const dates = layer.stack?.contributors?.map(item => item.observedStartUtc?.slice(0, 10)).filter(Boolean).sort();
  const date = dates?.[0] || layer.observation.observedStartUtc?.slice(0, 10);
  const end = dates?.at(-1) || layer.observation.observedEndUtc?.slice(0, 10);
  const detector = Number.isFinite(layer.observation.detector) ? ' · D' + layer.observation.detector : '';
  const { wavelengthMinUm: low, wavelengthMaxUm: high } = layer.observation;
  const band = Number.isFinite(low) && Number.isFinite(high) ? ' · ' + low.toFixed(2) + '–' + high.toFixed(2) + ' µm' : '';
  return (layer.stack ? 'stack · ' : '') + (date || 'date unavailable') + (layer.stack && end && date !== end ? ' to ' + end : '') + detector + band;
}

export function openFlight(launch, trigger) {
  const dialog = document.createElement('dialog');
  dialog.className = 'flight-dialog';
  dialog.setAttribute('aria-labelledby', 'flight-title');
  dialog.innerHTML = markup;
  (document.fullscreenElement || document.body).append(dialog);
  const ui = Object.fromEntries([...dialog.querySelectorAll('[data-ui]')].map(node => [node.dataset.ui, node]));
  const canvas = dialog.querySelector('.flight-view');
  const shell = dialog.firstElementChild;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const sound = new HullSound();
  const events = new AbortController();
  let scene, active, attempted, imageFallback, operation, layerRetry, pausedForFlight = false;
  let mode = 'launch', menu = false, earth = false, frame = 0, last = 0, visualTime = 0, flightStarted = 0;
  let pinned = null, shownStar = null, chartStars = [], starUpdate = 0;
  let profile, lastPositionUpdate = -Infinity;
  let muted = !loadSetting('sound'), soundAvailable = true;
  const keys = new Set(), buttons = new Map(), pointers = new Map();

  function on(node, type, listener, options = {}) {
    node.addEventListener(type, listener, { ...options, signal: events.signal });
  }

  function clearInput() {
    keys.clear();
    for (const { button } of buttons.values()) button.classList.remove('is-held');
    buttons.clear();
    pointers.clear();
  }

  function close() {
    if (events.signal.aborted) return;
    operation?.controller.abort();
    layerRetry?.abort();
    profile?.controller.abort();
    events.abort();
    cancelAnimationFrame(frame);
    scene?.dispose();
    sound.dispose();
    if (dialog.open) dialog.close();
    dialog.remove();
    if (pausedForFlight) window.dispatchEvent(new Event('sky:flight-closed'));
    trigger.focus({ preventScroll: true });
  }

  function setMode(next) {
    mode = next;
    shell.dataset.mode = next;
    flightStarted = performance.now();
    clearInput();
  }

  function setLocation(target) {
    ui.location.textContent = target.name ? target.name + ' · ' + positionLabel(target) : positionLabel(target);
  }

  function showStar(star, pin = false) {
    if (pin) pinned = star || null;
    const candidate = pinned || star;
    if (shownStar === candidate && !pin) return;
    shownStar = candidate;
    ui.star.hidden = !candidate;
    ui['clear-star'].hidden = !pinned;
    refreshApproach();
    if (!candidate) return;
    ui['star-title'].textContent = 'Gaia DR3 ' + candidate.source_id;
    const mag = Number.isFinite(candidate.phot_g_mean_mag) ? 'G ' + candidate.phot_g_mean_mag.toFixed(2) + ' mag' : 'Brightness unavailable';
    const distance = candidate.distance ? candidate.distance.parsecs.toFixed(2) + ' ± ' + candidate.distance.errorParsecs.toFixed(2) + ' pc (estimate)' : 'Distance unavailable';
    const { position } = candidate;
    const label = position.propagated ? 'Position estimated for exposure · ' : 'Gaia catalog epoch · ';
    const epoch = Number.isFinite(position.epoch) ? position.epoch.toFixed(2) : 'unavailable';
    const temperature = Number.isFinite(candidate.teff_gspphot) ? ' · ' + Math.round(candidate.teff_gspphot) + ' K estimate' : '';
    const close = scene?.closeFlight?.star.source_id === candidate.source_id ? scene.closeFlight : null;
    const size = close ? close.radiusSolar ? ' · estimated radius ' + close.radiusSolar.toPrecision(3) + ' R☉' : ' · illustrative size' : '';
    ui['star-details'].textContent = mag + ' · ' + distance + ' · ' + label + epoch + temperature + size;
  }

  function refreshApproach() {
    ui['clear-star'].hidden = !pinned || Boolean(scene?.approach);
    ui.approach.hidden = !pinned || earth || mode !== 'flight' || Boolean(scene?.closeFlight);
    ui.approach.disabled = !scene?.approach && !pinned?.xyz;
    ui.approach.textContent = scene?.approach ? 'Cancel approach' : pinned?.xyz ? 'Approach' : 'Approach unavailable · no usable distance';
  }

  function refreshNavigation() {
    ui['look-back'].setAttribute('aria-pressed', String(Boolean(scene?.lookingBack)));
    ui['look-back'].textContent = scene?.lookingBack ? 'Look forward' : 'Look back';
    ui['look-back'].hidden = mode === 'images' || earth || Boolean(scene?.approach);
    ui['return-cruise'].hidden = !scene?.closeFlight;
    ui.earth.hidden = mode === 'images' || Boolean(scene?.closeFlight || scene?.approach);
    ui['star-list'].disabled = !active?.stars.length || Boolean(scene?.closeFlight || scene?.approach);
    ui['star-list'].closest('label').hidden = Boolean(scene?.closeFlight);
    refreshApproach();
  }

  function clearProfile() {
    profile?.controller.abort();
    profile = null;
  }

  function cancelApproach(announce = true) {
    if (!scene?.approach) return;
    scene.cancelApproach();
    clearProfile();
    refreshNavigation();
    if (announce) ui.status.textContent = 'Approach canceled · manual flight';
  }

  function startApproach() {
    if (scene.approach) { cancelApproach(); return; }
    if (!isFlying() || !pinned?.xyz || scene.closeFlight) return;
    const star = pinned;
    clearInput();
    clearProfile();
    ui.hint.hidden = true;
    scene.beginApproach(star, reducedMotion.matches);
    const selected = profile = { sourceId: star.source_id, controller: new AbortController() };
    ui.status.textContent = 'Approaching Gaia DR3 ' + star.source_id;
    refreshNavigation();
    void loadStarProfile(selected.sourceId, selected.controller.signal).then(data => {
      if (profile !== selected || data.sourceId !== selected.sourceId) return;
      selected.radiusSolar = data.radiusSolar;
      scene.setProfile(selected.sourceId, selected.radiusSolar);
      if (pinned?.source_id === selected.sourceId) showStar(pinned, true);
    }).catch(() => { /* Close flight can use an illustrative radius. */ });
  }

  function returnToCruise() {
    scene.returnToCruise();
    clearProfile();
    showStar(pinned, true);
    refreshNavigation();
    ui.status.textContent = 'Manual flight · Gaia star field';
    ui.recenter.focus();
  }

  function updatePosition(now) {
    const visible = isFlying();
    ui['ship-position'].hidden = !visible;
    if (!visible || now - lastPositionUpdate < 100) return;
    lastPositionUpdate = now;
    const close = scene.closeFlight;
    const { local, cruise, radiusSolar, remaining } = scene.position();
    const sky = shipCoordinates(active.target, active.originDistance, cruise);
    ui['ship-sky'].textContent = sky
      ? (close && !radiusSolar ? 'Star reference · ' : 'ICRS · ') + 'RA ' + sky.raDeg.toFixed(5) + '° · Dec ' + sky.decDeg.toFixed(5)
        + '° · ' + sky.distance.toFixed(3) + ' pc'
      : 'ICRS direction unavailable at the reference origin';
    const units = close ? 'model R' : 'pc';
    const localText = local.map((value, index) => ['X', 'Y', 'Z'][index] + ' ' + value.toFixed(close ? 2 : 4)).join(' · ') + ' ' + units;
    const distanceText = close ? ' · Altitude ' + (Math.hypot(...local) - 1).toFixed(2) + ' R'
      : Number.isFinite(remaining) ? ' · ' + remaining.toFixed(3) + ' pc to star' : '';
    ui['ship-local'].textContent = localText + distanceText;
  }

  function surveyVisibility(visible) {
    ui.surveys.hidden = !visible;
    shell.classList.toggle('is-earth', visible);
  }

  function updateBlend() {
    const { infrared, optical } = ui.plates.dataset;
    const blend = Number(ui.blend.value) / 100;
    const layer = ui.plates.querySelector('.flight-optical');
    if (layer) layer.style.opacity = infrared === 'yes' && optical === 'yes' ? blend : 1;
    const ir = ui.plates.querySelector('.flight-infrared');
    if (ir) ir.style.visibility = optical === 'yes' && blend === 1 ? 'hidden' : 'visible';
  }

  function drawSurvey({ target, fovArcmin, results, stars = [] }) {
    const infrared = results.infrared?.value, optical = results.optical?.value;
    ui.plates.querySelectorAll('.flight-image').forEach(layer => layer.remove());
    for (const [kind, layer] of [['infrared', infrared], ['optical', optical]]) {
      if (!layer?.canvas) continue;
      const size = Math.min(100, 100 * layer.fovArcmin / fovArcmin);
      const rendered = layer.canvas;
      rendered.className = 'flight-image flight-' + kind;
      rendered.style.width = rendered.style.height = size + '%';
      ui.plates.prepend(rendered);
    }
    ui.plates.dataset.infrared = infrared ? 'yes' : 'no';
    ui.plates.dataset.optical = optical ? 'yes' : 'no';
    ui['blend-row'].hidden = !(infrared && optical);
    ui.blend.value = infrared ? 0 : 100;
    updateBlend();

    const chart = ui.chart, size = 700;
    chart.width = chart.height = size;
    const ctx = chart.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = '#95dfff';
    chartStars = [];
    for (const star of stars) {
      const point = skyToCanvas({ ...star.position, size, centerRaDeg: target.raDeg, centerDecDeg: target.decDeg,
        arcsecPerPixel: fovArcmin * 60 / size });
      if (!point || point.x < 0 || point.y < 0 || point.x >= size || point.y >= size) continue;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2);
      ctx.stroke();
      chartStars.push({ point, star });
    }

    const rows = [];
    for (const [key, layer, description] of [
      ['infrared', infrared, infrared && dateLabel(infrared)],
      ['optical', optical, optical && 'PS1 r-band stack · multiple observation dates']
    ]) {
      const row = document.createElement('p');
      row.textContent = surveyNames[key] + ' · ' + (layer
        ? description + (layer.coverage < .98 ? ' · ' + Math.round(100 * layer.coverage) + '% coverage' : '')
        : results[key]?.state || 'loading');
      if (layer && layer.fovArcmin < fovArcmin - .02) row.append(' · central ' + layer.fovArcmin.toFixed(1) + '′');
      if (active && ['timed out', 'unavailable'].includes(results[key]?.state)) {
        const retry = document.createElement('button');
        retry.textContent = 'Retry ' + (key === 'optical' ? 'optical' : 'infrared') + ' image';
        retry.addEventListener('click', () => void retryLayer(key));
        row.append(' ', retry);
      }
      rows.push(row);
    }
    const catalog = document.createElement('p');
    catalog.textContent = stars.length
      ? 'Gaia DR3 · cyan source markers' + (results.gaia?.value?.truncated ? ' · limited to the 2,000 brightest returned sources' : '')
      : 'Gaia DR3 · ' + (results.gaia?.state || 'loading');
    rows.push(catalog);
    ui.credits.replaceChildren(...rows);
  }

  function updateStarList(destination) {
    ui['star-list'].replaceChildren(option('Select a star', ''));
    for (const star of destination.stars) {
      const magnitude = Number.isFinite(star.phot_g_mean_mag) ? ' · G ' + star.phot_g_mean_mag.toFixed(1) : '';
      ui['star-list'].append(option(star.source_id + magnitude, star.source_id));
    }
  }

  function reportArrival(destination) {
    const missing = Object.entries(destination.results).filter(([, result]) => result.state !== 'ready')
      .map(([key, result]) => surveyNames[key] + ' ' + result.state);
    const status = mode === 'images' ? 'Survey view · usable Gaia distances unavailable'
      : 'Arrived · ' + destination.flyable.length.toLocaleString() + ' Gaia stars with distance estimates';
    ui.status.textContent = status + (missing.length ? ' · ' + missing.join(' · ') : '');
  }

  async function retryLayer(key) {
    if (!active || layerRetry || operation) return;
    const destination = active, controller = layerRetry = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(key === 'infrared' ? 90000 : 30000)]);
    const { target, fovArcmin, detector, results } = destination;
    const previous = results[key];
    results[key] = { value: null, state: 'loading' };
    drawSurvey(destination);
    try {
      const value = await (key === 'optical' ? loadOptical(target, fovArcmin, signal) : loadInfrared(target, fovArcmin, detector, signal));
      if (controller.signal.aborted || active !== destination) return;
      results[key] = { value, state: value ? 'ready' : 'no coverage' };
    } catch {
      if (controller.signal.aborted || active !== destination) return;
      results[key] = { value: null, state: signal.aborted ? 'timed out' : 'unavailable' };
    } finally {
      if (controller.signal.aborted) results[key] = previous;
      if (layerRetry === controller) layerRetry = null;
    }
    if (active !== destination || events.signal.aborted) return;
    destination.stars = prepareStars(results.gaia.value?.stars || [], target, results.infrared.value).stars;
    drawSurvey(destination);
    updateStarList(destination);
    reportArrival(destination);
  }

  function arrived(destination, imagesOnly = false) {
    clearProfile();
    scene.returnToCruise();
    active = destination;
    imageFallback = null;
    earth = imagesOnly;
    setMode(imagesOnly ? 'images' : 'flight');
    shell.classList.remove('is-loading', 'flight-transition');
    setLocation(destination.target);
    if (!imagesOnly) scene.setStars(destination.flyable, destination.target);
    showStar(null, true);
    drawSurvey(destination);
    updateStarList(destination);
    surveyVisibility(earth);
    ui.earth.setAttribute('aria-pressed', String(earth));
    ui.earth.textContent = 'Earth view';
    ui.earth.hidden = imagesOnly;
    ui.recenter.hidden = imagesOnly;
    ui.hud.hidden = false;
    ui['star-list'].disabled = !destination.stars.length;
    refreshNavigation();
    ui['travel-actions'].hidden = true;
    ui.hint.hidden = imagesOnly || loadSetting('hint');
    reportArrival(destination);
    ui.jump.focus({ preventScroll: true });
  }

  function restorePrevious() {
    shell.classList.remove('is-loading', 'flight-transition');
    ui['travel-actions'].hidden = true;
    imageFallback = null;
    if (!active) { close(); return; }
    setMode(earth ? 'images' : 'flight');
    setLocation(active.target);
    drawSurvey(active);
    ui.earth.hidden = !active.flyable.length;
    ui.recenter.hidden = !active.flyable.length;
    ui.hud.hidden = false;
    surveyVisibility(earth);
    ui.hint.hidden = earth || loadSetting('hint');
    ui.star.hidden = !pinned;
    refreshNavigation();
    ui.status.textContent = 'Still at ' + (active.target.name || positionLabel(active.target));
    ui.jump.focus({ preventScroll: true });
  }

  async function travel(input, initial = false) {
    if (operation) return;
    cancelApproach(false);
    layerRetry?.abort();
    const controller = new AbortController();
    const trip = operation = { controller, skip: reducedMotion.matches };
    attempted = input;
    imageFallback = null;
    setMode(initial ? 'launch' : 'jump');
    shell.classList.add('is-loading');
    shell.classList.toggle('flight-transition', initial && !trip.skip);
    ui.hud.hidden = ui.hint.hidden = ui.star.hidden = true;
    ui['travel-actions'].hidden = false;
    ui.skip.hidden = trip.skip;
    ui.cancel.hidden = initial;
    ui.cancel.textContent = 'Cancel jump';
    ui.retry.hidden = ui['use-images'].hidden = ui['try-pleiades'].hidden = true;
    setLocation(input.target);
    ui.status.textContent = 'Finding stars · preparing survey images';
    if (initial && input.infrared && !trip.skip) {
      drawSurvey({ ...input, results: { infrared: { value: input.infrared } } });
      surveyVisibility(true);
    } else surveyVisibility(false);
    const began = performance.now();
    const minimum = initial ? 1450 : 1200;
    try {
      const destination = await loadDestination(input, controller.signal, layers => {
        const pending = Object.keys(surveyNames).filter(key => !layers[key]).map(key => surveyNames[key]);
        ui.status.textContent = pending.length ? 'Preparing ' + pending.join(' · ') : 'Preparing arrival';
      });
      const remaining = minimum - (performance.now() - began);
      if (!trip.skip && remaining > 0) {
        await Promise.race([wait(remaining), new Promise(resolve => { trip.skipWait = resolve; })]);
      }
      if (operation !== trip || controller.signal.aborted) return;
      if (destination.flyable.length) {
        arrived(destination);
      } else {
        setMode('hold');
        shell.classList.remove('is-loading', 'flight-transition');
        surveyVisibility(false);
        imageFallback = destination.results.infrared.value || destination.results.optical.value ? destination : null;
        ui.skip.hidden = true;
        ui.retry.hidden = false;
        ui.cancel.hidden = !active;
        ui.cancel.textContent = 'Back to flight';
        ui['try-pleiades'].hidden = input.target === pleiades;
        ui['use-images'].hidden = !imageFallback;
        const gaia = destination.results.gaia;
        ui.status.textContent = gaia.state === 'ready' ? 'This field has no usable Gaia distance estimates.'
          : 'Cannot start 3D flight · Gaia ' + gaia.state + '.';
      }
    } catch {
      if (operation === trip && !controller.signal.aborted) {
        setMode('hold');
        ui.status.textContent = 'Destination loading failed. You can retry.';
        ui.retry.hidden = false;
        ui.skip.hidden = true;
        ui.cancel.hidden = !active;
        ui.cancel.textContent = 'Back to flight';
        ui['try-pleiades'].hidden = input.target === pleiades;
        shell.classList.remove('is-loading', 'flight-transition');
        surveyVisibility(false);
      }
    } finally { if (operation === trip) operation = null; }
  }

  function cancelTravel() {
    const trip = operation;
    operation = null;
    trip?.controller.abort();
    trip?.skipWait?.();
    restorePrevious();
  }

  function toggleEarth() {
    if (mode !== 'flight' || !active || menu || scene.closeFlight || scene.approach) return;
    earth = !earth;
    clearInput();
    surveyVisibility(earth);
    ui.hint.hidden = earth || loadSetting('hint');
    ui.earth.setAttribute('aria-pressed', String(earth));
    ui.earth.textContent = earth ? 'Resume flight' : 'Earth view';
    showStar(null, true);
    refreshNavigation();
  }

  function targetFromMenu() {
    const choice = choices[Number(ui.target.value)];
    if (ui.target.value !== 'manual' && choice) return choice;
    return {
      raDeg: parseCoordinate(ui.ra.value, 'ra', ui.format.value),
      decDeg: parseCoordinate(ui.dec.value, 'dec', ui.format.value)
    };
  }

  function confirmTarget() {
    const manual = ui.target.value === 'manual';
    ui.coords.hidden = !manual;
    ui.error.textContent = '';
    try {
      const target = targetFromMenu();
      ui.confirmation.textContent = (target.name ? target.name + ' · ' : '') + positionLabel(target) + ' ICRS';
    } catch { ui.confirmation.textContent = 'Enter right ascension and declination for a fixed sky position.'; }
  }

  function showMenu(open) {
    if (open) cancelApproach();
    menu = open;
    clearInput();
    ui['jump-panel'].hidden = !open;
    for (const element of [ui.hud, ui.surveys, ui.hint, ui.star]) element.inert = open;
    if (open) { confirmTarget(); ui.target.focus(); } else ui.jump.focus();
  }

  const isFlying = () => mode === 'flight' && !earth && !menu;
  function moveInput() {
    if (!isFlying()) return { forward: 0, strafe: 0 };
    const pressed = new Set([...keys].map(key => directions.get(key)));
    for (const { button } of buttons.values()) pressed.add(button.dataset.direction);
    return { forward: Number(pressed.has('forward')) - Number(pressed.has('reverse')),
      strafe: Number(pressed.has('right')) - Number(pressed.has('left')) };
  }

  function animate(now) {
    const dt = Math.min(.05, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    visualTime += dt;
    const input = moveInput();
    if (scene.approach && (input.forward || input.strafe)) cancelApproach();
    if (isFlying()) {
      const horizontal = Number(keys.has('KeyL')) - Number(keys.has('KeyJ'));
      const vertical = Number(keys.has('KeyK')) - Number(keys.has('KeyI'));
      if (horizontal || vertical) scene.look(horizontal * dt * 215, vertical * dt * 215);
    }
    const cinematic = (mode === 'launch' || mode === 'jump') && !reducedMotion.matches && !operation?.skip;
    const drawMode = mode === 'jump' ? cinematic ? 'jump' : 'still-jump'
      : cinematic && mode === 'launch' ? 'launch' : isFlying() ? 'flight' : 'idle';
    const arrivedAtStar = scene.update(dt, input, drawMode, visualTime, (now - flightStarted) / 1000);
    if (arrivedAtStar) {
      const { star } = scene.closeFlight;
      scene.setProfile(star.source_id, profile?.radiusSolar);
      showStar(star, true);
      refreshNavigation();
      ui.status.textContent = 'Close flight · Simulated star appearance';
      ui['return-cruise'].focus({ preventScroll: true });
    }
    updatePosition(now);
    sound.volume(!muted && soundAvailable ? cinematic ? .65 : isFlying() ? (scene.approach ? .6 : Math.hypot(input.forward, input.strafe) * .55) : 0 : 0);
    frame = requestAnimationFrame(animate);
  }

  function resumeRender() {
    if (!scene || document.hidden || events.signal.aborted || frame) return;
    last = 0;
    frame = requestAnimationFrame(animate);
  }

  function pauseRender() {
    cancelAnimationFrame(frame);
    frame = 0;
    clearInput();
    sound.suspend();
  }

  function refreshSound() {
    ui.sound.textContent = soundAvailable ? muted ? 'Sound off' : 'Sound on' : 'Sound unavailable';
    ui.sound.disabled = !soundAvailable;
    ui.sound.setAttribute('aria-pressed', String(soundAvailable && !muted));
    if (muted) sound.volume(0);
  }

  function resumeSound() {
    void sound.enable().then(available => { soundAvailable = available; refreshSound(); })
      .catch(() => { muted = true; refreshSound(); });
  }

  function readChart(event) {
    const rect = ui.chart.getBoundingClientRect();
    const x = (event.clientX - rect.left) * ui.chart.width / rect.width;
    const y = (event.clientY - rect.top) * ui.chart.height / rect.height;
    let star = null, best = 17 ** 2;
    for (const candidate of chartStars) {
      const distance = (candidate.point.x - x) ** 2 + (candidate.point.y - y) ** 2;
      if (distance < best) { star = candidate.star; best = distance; }
    }
    return star;
  }

  on(dialog, 'cancel', event => {
    event.preventDefault();
    if (menu) showMenu(false);
    else if (scene?.approach) cancelApproach();
    else if (mode === 'jump' || (mode === 'hold' && active)) cancelTravel();
    else close();
  });
  on(ui.exit, 'click', close);
  on(ui.sound, 'click', () => {
    muted = !muted;
    saveSetting('sound', !muted);
    if (!muted) resumeSound();
    else sound.suspend();
    refreshSound();
  });
  on(ui.dismiss, 'click', () => { saveSetting('hint', true); ui.hint.hidden = true; });
  on(ui['clear-star'], 'click', () => showStar(null, true));
  on(ui.approach, 'click', startApproach);
  on(ui['return-cruise'], 'click', returnToCruise);
  on(ui['look-back'], 'click', () => {
    if (!isFlying() || scene.approach) return;
    scene.toggleLookBack();
    refreshNavigation();
  });
  on(ui.jump, 'click', () => showMenu(true));
  on(ui.back, 'click', () => showMenu(false));
  on(ui.earth, 'click', toggleEarth);
  on(ui.recenter, 'click', () => {
    if (scene.approach) return;
    scene.recenter();
    refreshNavigation();
  });
  on(ui.blend, 'input', updateBlend);
  on(ui.cancel, 'click', cancelTravel);
  on(ui.retry, 'click', () => void travel(attempted, !active));
  on(ui['try-pleiades'], 'click', () => void travel({ target: pleiades, fovArcmin: 16, detector: launch.detector }, !active));
  on(ui['use-images'], 'click', () => { if (imageFallback) arrived(imageFallback, true); });
  on(ui.skip, 'click', () => {
    if (!operation) return;
    operation.skip = true;
    operation.skipWait?.();
    shell.classList.remove('flight-transition');
    if (mode === 'launch') surveyVisibility(false);
    ui.skip.hidden = true;
  });
  on(ui['star-list'], 'change', () => showStar(active?.stars.find(star => star.source_id === ui['star-list'].value), true));
  on(ui.chart, 'pointermove', event => { if (!menu && earth && event.pointerType === 'mouse') showStar(readChart(event)); });
  on(ui.chart, 'pointerleave', () => showStar(null));
  on(ui.chart, 'click', event => { if (!menu && earth) showStar(readChart(event), true); });
  ui.target.append(...choices.map((target, index) => option(target.name, String(index))), option('Enter coordinates', 'manual'));
  for (const field of [ui.target, ui.format, ui.ra, ui.dec]) on(field, 'input', confirmTarget);
  on(ui['jump-panel'], 'submit', event => {
    event.preventDefault();
    try {
      const target = targetFromMenu();
      showMenu(false);
      void travel({ target, fovArcmin: active?.fovArcmin || 16, detector: active?.detector || launch.detector });
    } catch (error) { ui.error.textContent = error.message; }
  });

  on(window, 'keydown', event => {
    if (!isFlying() || !(directions.has(event.code) || lookKeys.has(event.code)) || event.altKey || event.ctrlKey || event.metaKey
      || event.target.closest?.('input, select, textarea, [contenteditable]')) return;
    event.preventDefault();
    keys.add(event.code);
  });
  on(window, 'keyup', event => keys.delete(event.code));
  on(window, 'blur', clearInput);
  on(document, 'visibilitychange', () => {
    if (document.hidden) pauseRender();
    else { resumeRender(); if (!muted) resumeSound(); }
  });

  for (const button of dialog.querySelectorAll('[data-direction]')) {
    on(button, 'pointerdown', event => {
      if (!isFlying() || event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      buttons.set(event.pointerId, { button });
      button.classList.add('is-held');
    });
    const release = event => { buttons.delete(event.pointerId); button.classList.remove('is-held'); };
    on(button, 'pointerup', release);
    on(button, 'pointercancel', release);
    on(button, 'lostpointercapture', release);
    for (const type of ['keydown', 'keyup']) on(button, type, event => {
      if (!['Space', 'Enter'].includes(event.code) || !isFlying()) return;
      event.preventDefault();
      const key = button.dataset.direction;
      if (type === 'keydown') buttons.set(key, { button });
      else buttons.delete(key);
    });
    on(button, 'blur', () => buttons.delete(button.dataset.direction));
  }

  on(canvas, 'pointerdown', event => {
    if (!isFlying() || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, distance: 0 });
    if (pointers.size > 1) for (const pointer of pointers.values()) pointer.distance = 20;
  });
  on(canvas, 'pointermove', event => {
    if (!isFlying()) return;
    const pointer = pointers.get(event.pointerId);
    if (!pointer) {
      if (event.pointerType === 'mouse' && !pinned && performance.now() - starUpdate > 65) {
        starUpdate = performance.now();
        showStar(scene.pick(event));
      }
      return;
    }
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(pointer.x - other.x, pointer.y - other.y);
      const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      if (before > 10 && after > 10) scene.zoom(Math.log(before / after));
    } else scene.look(dx, dy);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.distance += Math.hypot(dx, dy);
  });
  on(canvas, 'pointerup', event => {
    const pointer = pointers.get(event.pointerId);
    pointers.delete(event.pointerId);
    if (isFlying() && !scene.approach && pointer?.distance < 7) showStar(scene.pick(event), true);
  });
  on(canvas, 'pointerleave', () => showStar(null));
  on(canvas, 'pointercancel', event => pointers.delete(event.pointerId));
  on(canvas, 'lostpointercapture', event => pointers.delete(event.pointerId));
  on(canvas, 'wheel', event => {
    if (!isFlying()) return;
    event.preventDefault();
    scene.zoom(Math.max(-.22, Math.min(.22, event.deltaY * .0015)));
  }, { passive: false });

  dialog.showModal();
  refreshSound();
  try {
    scene = new FlightScene(canvas, () => {
      operation?.controller.abort();
      layerRetry?.abort();
      pauseRender();
      ui.status.textContent = 'The 3D graphics context was lost. Return to the image viewer to relaunch.';
      ui.hud.hidden = ui['travel-actions'].hidden = ui['jump-panel'].hidden = true;
      ui.exit.focus();
    });
  } catch (error) {
    setMode('hold');
    ui.status.textContent = error.message;
    ui['travel-actions'].hidden = true;
    return;
  }
  window.dispatchEvent(new Event('sky:flight-opened'));
  pausedForFlight = true;
  if (!muted) resumeSound();
  resumeRender();
  void travel(launch, true);
}
