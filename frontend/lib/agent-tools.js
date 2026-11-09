// Tool definitions for the SphereX AI guide. Pure: shared by the Groq proxy
// (which sends the schemas to the model) and the browser (which validates the
// model's arguments before touching the viewer), so both always agree.

import { checkSetting, settingRule, VIEW_MODES } from '../viewer-settings.js';

export const PRESET_IDS = ['barnard', 'epsilon', 'wise', 'aurigae', 'draconis'];
export const PLAYBACK_ACTIONS = ['play', 'pause', 'step_forward', 'step_back', 'go_to_frame', 'go_to_date', 'set_speed', 'first_frame', 'last_frame'];
export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4];
export const COMPARE_REFERENCES = ['first', 'previous', 'deep-stack', 'frame'];
export const NOTE_MAX = 200;

const values = key => settingRule(key).values;
const range = (key, description) => {
  const rule = settingRule(key);
  return { type: 'integer', minimum: rule.min, maximum: rule.max, description };
};
const frameNumber = description => ({ type: 'integer', minimum: 1, description });
const isoDate = description => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description });
const tool = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } }
});

export const AGENT_TOOLS = Object.freeze([
  tool('get_view_state', 'Read what the viewer is showing right now: target, detector band, view mode, display settings, timeline position, playback, and the latest rendered image summary (difference pixel counts, deep-stack record). Call before describing the image.'),
  tool('set_display', 'Change how the image looks. Only pass what should change. brightness 50 is neutral (higher is brighter); contrast is a percentage. look applies a preset: natural, faint (reveals faint detail), contrast (high contrast).', {
    look: { type: 'string', enum: values('look').filter(look => look !== 'custom') },
    brightness: range('brightness', '0-100, 50 neutral'),
    contrast: range('contrast', 'percent'),
    stretch: { type: 'string', enum: values('stretch') },
    scaleMode: { type: 'string', enum: values('scaleMode').filter(mode => mode !== 'manual') },
    colours: { type: 'string', enum: values('colours') },
    invert: { type: 'boolean', description: 'dark stars on a light background' },
    smoothing: { type: 'integer', enum: values('smoothing'), description: '0 off, 1 light, 2 strong blur to pull faint sources out of noise' }
  }),
  tool('set_view_mode', 'Switch view mode. time-lapse plays dates; blink flips against a reference frame to reveal motion; difference subtracts a reference to highlight brightening/fading; motion-trail streaks moving objects; deep-stack combines many days to reveal faint sources (slow).', {
    mode: { type: 'string', enum: VIEW_MODES },
    referenceFrame: { type: 'string', enum: values('referenceFrame'), description: 'reference for blink and difference' },
    blinkIntervalMs: range('blinkIntervalMs', 'blink speed per frame in ms'),
    differenceThreshold: range('differenceThreshold', 'sigma threshold for highlighted changes'),
    differenceFlatten: { type: 'boolean', description: 'remove background differences' },
    trailWindow: range('trailWindow', 'frames either side for motion trail, 0 = all'),
    maxStackFrames: range('maxStackFrames', 'max observing days in a deep stack'),
    followProperMotion: { type: 'boolean', description: 'keep a fast-moving preset star centred; false holds the sky fixed so its motion shows' }
  }, ['mode']),
  tool('compare_frames', 'Compare two observations. Moves to the target frame and shows a difference (or blink) against the reference. Returns noise sigma and counts of pixels that got brighter or fainter. Frames are 1-based; omit target to use the latest frame.', {
    reference: { type: 'string', enum: COMPARE_REFERENCES, description: 'frame = a specific frame given by reference_frame or reference_date' },
    reference_frame: frameNumber('1-based frame number of the reference'),
    reference_date: isoDate('reference observation date YYYY-MM-DD (nearest frame is used)'),
    target_frame: frameNumber('1-based frame number to compare'),
    target_date: isoDate('date YYYY-MM-DD of the frame to compare'),
    view: { type: 'string', enum: ['difference', 'blink'] }
  }, ['reference']),
  tool('playback', 'Control the time-lapse timeline. Frames are 1-based.', {
    action: { type: 'string', enum: PLAYBACK_ACTIONS },
    frame: frameNumber('for go_to_frame'),
    date: isoDate('for go_to_date; nearest frame is used'),
    speed: { type: 'number', enum: PLAYBACK_SPEEDS, description: 'for set_speed' }
  }, ['action']),
  tool('set_band', 'Choose the SPHEREx detector band. D1 0.75-1.09 um, D2 1.10-1.62, D3 1.63-2.41, D4 2.42-3.82, D5 3.83-4.41, D6 4.42-5.00 um.', {
    detector: range('band', 'detector 1-6')
  }, ['detector']),
  tool('set_field_of_view', 'Set the square cutout width in arcminutes. Larger shows more context but loads slower.', {
    arcmin: range('fovArcmin', 'arcminutes')
  }, ['arcmin']),
  tool('set_overlays', 'Toggle overlays on the image.', {
    gaia: { type: 'boolean', description: 'Gaia catalogue star markers' },
    crosshair: { type: 'boolean', description: 'target crosshair' },
    compass: { type: 'boolean', description: 'north/east arrows and scale bar' },
    qualityOverlay: { type: 'boolean', description: 'colour pixels by pipeline quality flag' }
  }),
  tool('go_to_target', 'Move the viewer to a new sky target and load its observations. Give one of: preset, name (catalog name such as M31 or Vega), or raDeg+decDeg.', {
    preset: { type: 'string', enum: PRESET_IDS, description: 'barnard = Barnard\'s Star, epsilon = Epsilon Indi B, wise = WISE 0855, aurigae = RW Aurigae, draconis = R Draconis' },
    name: { type: 'string', maxLength: 80 },
    raDeg: { type: 'number', minimum: 0, maximum: 360 },
    decDeg: { type: 'number', minimum: -90, maximum: 90 }
  }),
  tool('make_share_link', 'Create a link that reopens the current view (target, band, mode, display, frame) with a short note for whoever opens it.', {
    note: { type: 'string', maxLength: NOTE_MAX, description: 'one plain-language sentence about what to look at' }
  }, ['note'])
]);

export const TOOL_NAMES = AGENT_TOOLS.map(entry => entry.function.name);

const DISPLAY_FIELDS = ['look', 'brightness', 'contrast', 'stretch', 'scaleMode', 'colours', 'invert', 'smoothing'];
const MODE_FIELDS = { mode: 'viewMode', referenceFrame: 'referenceFrame', blinkIntervalMs: 'blinkIntervalMs', differenceThreshold: 'differenceThreshold', differenceFlatten: 'differenceFlatten', trailWindow: 'trailWindow', maxStackFrames: 'maxStackFrames', followProperMotion: 'followProperMotion' };
const OVERLAY_FIELDS = { crosshair: 'showCrosshair', compass: 'showCompass', qualityOverlay: 'qualityOverlay' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Strip control characters and trim to a safe one-line note. */
export function sanitizeNote(text, max = NOTE_MAX) {
  return [...String(text ?? '')].map(char => { const code = char.codePointAt(0); return code < 32 || code === 127 || code === 0x2028 || code === 0x2029 ? ' ' : char; }).join('').replace(/\s+/g, ' ').trim().slice(0, max);
}

function coerce(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

function settingsFrom(args, mapping, errors) {
  const changes = {};
  for (const [field, key] of Object.entries(mapping)) {
    if (args[field] === undefined || args[field] === null) continue;
    const checked = checkSetting(key, coerce(args[field]));
    if (checked.ok) changes[key] = checked.value; else errors.push(`${field}: ${checked.error}`);
  }
  return changes;
}

function positiveInt(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : null;
}

function validDate(value) {
  return typeof value === 'string' && DATE.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) ? value : null;
}

/**
 * Parse and validate a model tool call. Returns { ok: true, name, args } with
 * normalised arguments, or { ok: false, error } explaining what to fix, which
 * is sent back to the model as the tool result.
 */
export function validateToolCall(name, rawArgs) {
  if (!TOOL_NAMES.includes(name)) return { ok: false, error: `Unknown tool ${name}.` };
  let args = rawArgs;
  if (typeof rawArgs === 'string') {
    try { args = rawArgs.trim() ? JSON.parse(rawArgs) : {}; } catch { return { ok: false, error: 'Arguments were not valid JSON.' }; }
  }
  if (args === null || args === undefined) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) return { ok: false, error: 'Arguments must be an object.' };
  const errors = [];
  const done = result => errors.length ? { ok: false, error: errors.join(' ') } : { ok: true, name, args: result };
  switch (name) {
    case 'get_view_state': return done({});
    case 'set_display': {
      const changes = settingsFrom(args, Object.fromEntries(DISPLAY_FIELDS.map(field => [field, field])), errors);
      if (changes.look === 'custom') delete changes.look;
      if (!errors.length && !Object.keys(changes).length) errors.push('Pass at least one display setting to change.');
      return done({ changes });
    }
    case 'set_view_mode': {
      if (args.mode === undefined) errors.push('mode is required.');
      return done({ changes: settingsFrom(args, MODE_FIELDS, errors) });
    }
    case 'compare_frames': {
      const reference = COMPARE_REFERENCES.includes(args.reference) ? args.reference : null;
      if (!reference) errors.push(`reference must be one of ${COMPARE_REFERENCES.join(', ')}.`);
      const result = { reference, view: args.view === 'blink' ? 'blink' : 'difference' };
      for (const [field, parse] of [['reference_frame', positiveInt], ['target_frame', positiveInt], ['reference_date', validDate], ['target_date', validDate]]) {
        if (args[field] === undefined || args[field] === null) continue;
        const parsed = parse(args[field]);
        if (parsed === null) errors.push(`${field} is not valid.`); else result[field] = parsed;
      }
      if (reference === 'frame' && !result.reference_frame && !result.reference_date) errors.push('reference "frame" needs reference_frame or reference_date.');
      return done(result);
    }
    case 'playback': {
      if (!PLAYBACK_ACTIONS.includes(args.action)) { errors.push(`action must be one of ${PLAYBACK_ACTIONS.join(', ')}.`); return done({}); }
      const result = { action: args.action };
      if (args.action === 'go_to_frame') { result.frame = positiveInt(args.frame); if (!result.frame) errors.push('go_to_frame needs a 1-based frame.'); }
      if (args.action === 'go_to_date') { result.date = validDate(args.date); if (!result.date) errors.push('go_to_date needs date YYYY-MM-DD.'); }
      if (args.action === 'set_speed') { result.speed = Number(args.speed); if (!PLAYBACK_SPEEDS.includes(result.speed)) errors.push(`speed must be one of ${PLAYBACK_SPEEDS.join(', ')}.`); }
      return done(result);
    }
    case 'set_band': {
      const changes = settingsFrom(args, { detector: 'band' }, errors);
      if (!errors.length && changes.band === undefined) errors.push('detector is required.');
      return done({ changes });
    }
    case 'set_field_of_view': {
      const changes = settingsFrom(args, { arcmin: 'fovArcmin' }, errors);
      if (!errors.length && changes.fovArcmin === undefined) errors.push('arcmin is required.');
      return done({ changes });
    }
    case 'set_overlays': {
      const changes = settingsFrom(args, OVERLAY_FIELDS, errors);
      const gaia = coerce(args.gaia);
      if (gaia !== undefined && gaia !== null && typeof gaia !== 'boolean') errors.push('gaia must be true or false.');
      if (!errors.length && !Object.keys(changes).length && typeof gaia !== 'boolean') errors.push('Pass at least one overlay to change.');
      return done({ changes, ...(typeof gaia === 'boolean' ? { gaia } : {}) });
    }
    case 'go_to_target': {
      if (args.preset !== undefined && args.preset !== null) {
        if (!PRESET_IDS.includes(args.preset)) errors.push(`preset must be one of ${PRESET_IDS.join(', ')}.`);
        return done({ preset: args.preset });
      }
      const ra = Number(args.raDeg), dec = Number(args.decDeg);
      if (args.raDeg !== undefined && args.decDeg !== undefined) {
        if (!Number.isFinite(ra) || !Number.isFinite(dec) || dec < -90 || dec > 90) errors.push('raDeg/decDeg are out of range.');
        return done({ raDeg: ((ra % 360) + 360) % 360, decDeg: dec, ...(typeof args.name === 'string' ? { name: sanitizeNote(args.name, 80) } : {}) });
      }
      const query = sanitizeNote(args.name, 80);
      if (!query) errors.push('Give a preset, a name, or raDeg and decDeg.');
      return done({ name: query });
    }
    case 'make_share_link': {
      return done({ note: sanitizeNote(args.note) });
    }
    default: return { ok: false, error: `Unhandled tool ${name}.` };
  }
}
