// Executes the AI guide's validated tool calls on the real viewer and returns
// grounded, plain-data results. It talks to the other modules only through the
// same window events the controls use, then waits for the viewer to report
// what it actually rendered.

import { shareUrl } from './share.js';
import { presets } from './presets.js';

const BANDS = ['0.75–1.09 μm', '1.10–1.62 μm', '1.63–2.41 μm', '2.42–3.82 μm', '3.83–4.41 μm', '4.42–5.00 μm'];
const DISPLAY_KEYS = ['look', 'brightness', 'contrast', 'stretch', 'scaleMode', 'colours', 'invert', 'smoothing'];
const MODE_KEYS = ['referenceFrame', 'blinkIntervalMs', 'differenceThreshold', 'differenceFlatten', 'trailWindow', 'maxStackFrames', 'followProperMotion'];

const pick = (object, keys) => Object.fromEntries(keys.filter(key => object?.[key] !== undefined).map(key => [key, object[key]]));
const $ = id => document.getElementById(id);
const emit = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));

export function createViewerController() {
  const latest = { settings: {}, playback: null, summary: null, summarySeq: 0, target: null, observations: { loading: false, count: 0, failed: false }, deepStack: null };
  window.addEventListener('sky:viewer-settings-changed', event => { latest.settings = { ...latest.settings, ...event.detail }; });
  window.addEventListener('sky:playback-state', event => { latest.playback = event.detail; });
  window.addEventListener('sky:view-summary', event => { latest.summary = event.detail; latest.summarySeq++; });
  window.addEventListener('sky:target-selected', event => { latest.target = { ...event.detail }; latest.summary = null; latest.deepStack = null; });
  window.addEventListener('sky:observations-loading', () => { latest.observations = { loading: true, count: 0, failed: false }; });
  window.addEventListener('sky:observations-loaded', event => {
    latest.observations = { loading: false, count: Array.isArray(event.detail?.observations) ? event.detail.observations.length : 0, failed: Boolean(event.detail?.failed) };
  });
  window.addEventListener('sky:deep-stack-built', event => { latest.deepStack = event.detail?.record || null; });

  /** Resolve with an event's detail (or null on timeout / abort). */
  function waitFor(type, { timeout = 15000, signal, test = () => true } = {}) {
    return new Promise(resolve => {
      let timer;
      const finish = value => { clearTimeout(timer); window.removeEventListener(type, listener); signal?.removeEventListener('abort', onAbort); resolve(value); };
      const listener = event => { if (test(event.detail)) finish(event.detail ?? {}); };
      const onAbort = () => finish(null);
      timer = setTimeout(() => finish(null), timeout);
      window.addEventListener(type, listener);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Wait until the viewer has rendered at least once and then gone quiet. */
  async function settle({ timeout = 15000, quiet = 700, signal, since = latest.summarySeq } = {}) {
    const deadline = Date.now() + timeout;
    while (latest.summarySeq === since) {
      if (signal?.aborted || Date.now() > deadline) return false;
      const remaining = deadline - Date.now();
      if (!(await waitFor('sky:view-summary', { timeout: remaining, signal }))) return false;
    }
    for (;;) {
      const seen = latest.summarySeq;
      await new Promise(resolve => setTimeout(resolve, quiet));
      if (latest.summarySeq === seen || signal?.aborted || Date.now() > deadline) return true;
    }
  }

  function playbackCommand(action, extra = {}) {
    return new Promise(resolve => {
      let answered = false;
      const respond = result => { if (!answered) { answered = true; resolve(result); } };
      emit('sky:agent-playback', { action, ...extra, respond });
      setTimeout(() => respond({ ok: false, error: 'The timeline did not respond.' }), 30000);
    });
  }

  function refreshPlayback() { emit('sky:agent-state-requested'); return latest.playback; }

  function imageSummary() {
    const summary = latest.summary;
    if (!summary) return null;
    const result = { ...summary };
    if (result.limits) result.limits = { low: Number(result.limits.low?.toPrecision?.(4)), high: Number(result.limits.high?.toPrecision?.(4)) };
    if (Number.isFinite(result.sigma)) result.sigma = Number(result.sigma.toPrecision(3));
    return result;
  }

  function snapshot() {
    const settings = latest.settings;
    const playback = refreshPlayback();
    const presetId = latest.target?.targetId;
    return {
      target: {
        name: $('object-name')?.textContent || '',
        raDeg: Number.isFinite(latest.target?.raDeg) ? Number(latest.target.raDeg.toFixed(5)) : null,
        decDeg: Number.isFinite(latest.target?.decDeg) ? Number(latest.target.decDeg.toFixed(5)) : null,
        ...(presetId && presets[presetId] ? { preset: presetId, about: presets[presetId].description } : {})
      },
      band: settings.band ? { detector: settings.band, wavelength: BANDS[settings.band - 1] } : null,
      fieldOfViewArcmin: settings.fovArcmin,
      viewMode: settings.viewMode,
      modeOptions: pick(settings, MODE_KEYS),
      display: pick(settings, DISPLAY_KEYS),
      overlays: { gaia: Boolean($('gaia-stars')?.checked), crosshair: settings.showCrosshair, compass: settings.showCompass, qualityOverlay: settings.qualityOverlay },
      observations: latest.observations,
      timeline: playback && playback.count ? playback : { count: 0, note: latest.observations.loading ? 'Observations are still loading.' : 'No frames loaded.' },
      image: imageSummary(),
      status: $('cutout-status')?.hidden ? undefined : $('cutout-status')?.textContent || undefined
    };
  }

  function current() {
    const state = snapshot();
    return { viewMode: state.viewMode, timeline: state.timeline, image: state.image, ...(state.status ? { status: state.status } : {}) };
  }

  async function applySettings(changes, { signal, timeout = 15000 } = {}) {
    const since = latest.summarySeq;
    emit('sky:agent-settings-requested', { changes });
    const rendered = await settle({ timeout, signal, since });
    return rendered;
  }

  async function needFrames(signal) {
    if (latest.observations.loading) await waitFor('sky:observations-loaded', { timeout: 45000, signal });
    const playback = refreshPlayback();
    return playback?.count ? playback : null;
  }

  async function goToFrame(playback, { frame, date }) {
    if (frame) return playbackCommand('go_to_frame', { frame: Math.min(frame, playback.count) });
    if (date) return playbackCommand('go_to_date', { date });
    return playbackCommand('last_frame');
  }

  const handlers = {
    async get_view_state() { return snapshot(); },

    async set_display({ changes }, { signal }) {
      const rendered = await applySettings(changes, { signal, timeout: 10000 });
      return { ok: true, applied: changes, display: pick(latest.settings, DISPLAY_KEYS), ...(rendered ? { image: imageSummary() } : { note: 'Settings applied; no image is on screen yet.' }) };
    },

    async set_view_mode({ changes }, { signal }) {
      if (changes.viewMode === 'deep-stack') {
        latest.deepStack = null;
        const built = waitFor('sky:deep-stack-built', { timeout: 60000, signal });
        emit('sky:agent-settings-requested', { changes });
        const record = await built;
        if (!record) return { ok: true, pending: 'The deep stack is still building (it downloads many days of data). Check again with get_view_state shortly.', ...current() };
        await settle({ timeout: 3000, signal });
        return { ok: true, ...current() };
      }
      const rendered = await applySettings(changes, { signal, timeout: 20000 });
      return { ok: true, applied: changes, ...current(), ...(rendered ? {} : { pending: 'The view is still loading.' }) };
    },

    async compare_frames(args, { signal }) {
      const playback = await needFrames(signal);
      if (!playback) return { ok: false, error: 'No observations are loaded for this target yet.' };
      if (playback.count < 2) return { ok: false, error: 'Only one frame is available, so there is nothing to compare against.' };
      const view = args.view;
      if (args.reference === 'frame') {
        // Pin the chosen reference, then move to the frame being compared.
        // A deep stack ignores the timeline, so switch to the comparison view first.
        if (latest.settings.viewMode !== view) await applySettings({ viewMode: view }, { signal, timeout: 8000 });
        await playbackCommand('pause');
        const moved = await goToFrame(playback, { frame: args.reference_frame, date: args.reference_date });
        if (!moved.ok) return moved;
        await playbackCommand('pin_reference');
      } else {
        await applySettings({ viewMode: view, referenceFrame: args.reference }, { signal, timeout: 8000 });
      }
      const since = latest.summarySeq;
      const moved = await goToFrame(playback, { frame: args.target_frame, date: args.target_date });
      if (!moved.ok) return moved;
      await settle({ timeout: 20000, signal, since });
      return { ok: true, compared: { view, reference: args.reference }, ...current() };
    },

    async playback(args, { signal }) {
      if (!(await needFrames(signal))) return { ok: false, error: 'No observations are loaded for this target yet.' };
      const since = latest.summarySeq;
      const result = await playbackCommand(args.action, args);
      if (!result.ok) return result;
      if (!['play', 'pause', 'set_speed'].includes(args.action)) await settle({ timeout: 8000, signal, since });
      return { ok: true, ...current() };
    },

    async set_band({ changes }, { signal }) {
      const rendered = await applySettings(changes, { signal, timeout: 30000 });
      return { ok: true, band: { detector: changes.band, wavelength: BANDS[changes.band - 1] }, ...current(), ...(rendered ? {} : { pending: 'Images for this band are still loading.' }) };
    },

    async set_field_of_view({ changes }, { signal }) {
      const rendered = await applySettings(changes, { signal, timeout: 30000 });
      return { ok: true, fieldOfViewArcmin: changes.fovArcmin, ...current(), ...(rendered ? {} : { pending: 'New cutouts are still downloading.' }) };
    },

    async set_overlays({ changes, gaia }, { signal }) {
      if (Object.keys(changes).length) await applySettings(changes, { signal, timeout: 4000 });
      const toggle = $('gaia-stars');
      if (typeof gaia === 'boolean' && toggle && toggle.checked !== gaia) {
        toggle.checked = gaia;
        toggle.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return { ok: true, overlays: snapshot().overlays };
    },

    async go_to_target(args, { signal }) {
      const selected = waitFor('sky:target-selected', { timeout: args.name && !Number.isFinite(args.raDeg) ? 15000 : 3000, signal });
      emit('sky:agent-navigate', args);
      if (!(await selected)) {
        const reason = $('lookup-status')?.textContent?.trim();
        return { ok: false, error: reason || 'That target could not be found. Try a preset, another name, or coordinates.' };
      }
      const loaded = await waitFor('sky:observations-loaded', { timeout: 60000, signal });
      if (!loaded) return { ok: true, pending: 'Moved to the target; the archive search is still running.', target: snapshot().target };
      if (loaded.failed) return { ok: false, error: 'Moved to the target, but the archive search failed.', target: snapshot().target };
      const rendered = await settle({ timeout: 30000, signal });
      return { ok: true, ...snapshot(), ...(rendered ? {} : { pending: 'Moved to the target; the image is still loading.' }) };
    },

    async make_share_link({ note }) {
      refreshPlayback();
      // Give share.js its scheduled address-bar write a moment, then build the link.
      await new Promise(resolve => setTimeout(resolve, 250));
      const url = shareUrl({ embed: false, note });
      return { ok: true, url, note };
    }
  };

  async function execute(name, args, { signal } = {}) {
    const handler = handlers[name];
    if (!handler) return { ok: false, error: `Unknown tool ${name}.` };
    try { return await handler(args, { signal }); }
    catch (error) { return { ok: false, error: error?.message || 'The viewer could not do that.' }; }
  }

  return { execute, snapshot };
}
