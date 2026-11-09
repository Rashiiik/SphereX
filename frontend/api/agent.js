// SphereX AI guide: a thin, stateless proxy to Groq's OpenAI-compatible chat
// completions API. The browser runs the agent loop and executes tool calls on
// the real viewer; this function only owns the key, the system prompt and the
// tool schemas, so the endpoint cannot be used as a general-purpose LLM relay.

import { AGENT_TOOLS, TOOL_NAMES } from '../lib/agent-tools.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const MAX_BODY_BYTES = 48 * 1024;
const MAX_MESSAGES = 40;
const MAX_USER_CHARS = 2000;
const MAX_TOOL_CHARS = 6000;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 30;

export const SYSTEM_PROMPT = `You are the SphereX sky guide inside a web viewer of real NASA SPHEREx infrared images. Visitors are curious members of the public, not astronomers.
You control the viewer with tools: change brightness and contrast, blink frames, compare frames (difference), play or step the time-lapse, build deep stacks, switch detector band, change field of view, toggle overlays, move to a new target, and make share links.
Rules:
- Act, don't just explain: when the visitor asks to see something, call the tools that show it, then say in 1-3 short friendly sentences what is on screen and what to look for.
- Ground every statement about the image in tool results (get_view_state, compare_frames, deep-stack records). Never claim to see an object, motion or change that no tool result reports. If a tool says something is still loading, say so.
- Frames are numbered from 1. Dates are UTC.
- In difference views orange means brighter and blue means fainter. SPHEREx observes each spot at a slightly different wavelength on each visit, so some residuals around stars are normal and not real changes.
- A deep stack can take a while to build; tell the visitor it is building.
- Use plain words; explain jargon (sigma = how many times above the noise) briefly the first time.
- When the visitor wants to share, or after building a notable view if they ask for a link, call make_share_link with one helpful sentence as the note, then give them the link.
- Stay on the topic of the sky, SPHEREx and this viewer. Politely decline unrelated requests.`;

const hits = new Map();
function rateLimited(key, now = Date.now()) {
  if (hits.size > 5000) for (const [entry, list] of hits) if (!list.length || now - list.at(-1) > RATE_WINDOW_MS) hits.delete(entry);
  const recent = (hits.get(key) || []).filter(time => now - time < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > RATE_LIMIT;
}

class AgentError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function readJson(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
    const text = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new AgentError(413, 'TOO_LARGE', 'The conversation is too long. Start a new chat.');
    return JSON.parse(text);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new AgentError(413, 'TOO_LARGE', 'The conversation is too long. Start a new chat.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

/** Keep only well-formed user / assistant / tool turns; drop anything else. */
export function sanitizeMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) throw new AgentError(400, 'BAD_REQUEST', 'Send at least one message.');
  const kept = [];
  for (const message of messages.slice(-MAX_MESSAGES)) {
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'user') {
      const content = text(message.content, MAX_USER_CHARS).trim();
      if (content) kept.push({ role: 'user', content });
    } else if (message.role === 'assistant') {
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls
        .filter(call => call && typeof call.id === 'string' && TOOL_NAMES.includes(call.function?.name))
        .slice(0, 4)
        .map(call => ({ id: call.id.slice(0, 64), type: 'function', function: { name: call.function.name, arguments: text(call.function.arguments, 2000) || '{}' } })) : [];
      const content = text(message.content, MAX_TOOL_CHARS);
      if (calls.length) kept.push({ role: 'assistant', content: content || null, tool_calls: calls });
      else if (content) kept.push({ role: 'assistant', content });
    } else if (message.role === 'tool') {
      if (typeof message.tool_call_id !== 'string') continue;
      kept.push({ role: 'tool', tool_call_id: message.tool_call_id.slice(0, 64), content: text(message.content, MAX_TOOL_CHARS) || '{}' });
    }
  }
  // A tool result must follow the assistant turn that asked for it; trimming the
  // history can orphan some, which the API rejects.
  const asked = new Set();
  const ordered = kept.filter(message => {
    if (message.role === 'assistant') for (const call of message.tool_calls || []) asked.add(call.id);
    return message.role !== 'tool' || asked.has(message.tool_call_id);
  });
  while (ordered.length && ordered[0].role !== 'user') ordered.shift();
  if (!ordered.length) throw new AgentError(400, 'BAD_REQUEST', 'Send at least one message.');
  return ordered;
}

function groqError(status, body) {
  if (status === 401 || status === 403) return new AgentError(502, 'AGENT_AUTH', 'The guide is not configured correctly (API key rejected).');
  if (status === 429) return new AgentError(429, 'AGENT_BUSY', 'The guide is busy right now. Please wait a few seconds and try again.');
  if (status === 413) return new AgentError(413, 'TOO_LARGE', 'The conversation is too long. Start a new chat.');
  const detail = body?.error?.message ? `: ${String(body.error.message).slice(0, 160)}` : '';
  return new AgentError(502, 'AGENT_UPSTREAM', `The guide could not answer${detail}.`);
}

export function createAgentHandler({ fetchImpl = (...args) => fetch(...args), env = process.env, now = () => Date.now() } = {}) {
  return async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const fail = error => {
      res.statusCode = error instanceof AgentError ? error.status : 500;
      res.end(JSON.stringify({ error: error instanceof AgentError ? error.message : 'The guide failed unexpectedly. Please retry.', code: error instanceof AgentError ? error.code : 'INTERNAL_ERROR' }));
    };
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); fail(new AgentError(405, 'METHOD_NOT_ALLOWED', 'Use POST to talk to the guide.')); return; }
    const key = env.GROQ_API_KEY;
    if (!key) { fail(new AgentError(503, 'AGENT_UNCONFIGURED', 'The AI guide is not set up on this server yet (missing GROQ_API_KEY).')); return; }
    const client = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'local';
    if (rateLimited(client, now())) { fail(new AgentError(429, 'RATE_LIMITED', 'Too many questions in a minute. Please slow down a little.')); return; }
    try {
      let body;
      try { body = await readJson(req); } catch (error) { if (error instanceof AgentError) throw error; throw new AgentError(400, 'BAD_REQUEST', 'The request was not valid JSON.'); }
      const messages = sanitizeMessages(body?.messages);
      const model = env.GROQ_MODEL || DEFAULT_MODEL;
      const payload = {
        model,
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
        tools: AGENT_TOOLS,
        tool_choice: 'auto',
        parallel_tool_calls: false,
        temperature: 0.3,
        max_completion_tokens: 1024,
        ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {})
      };
      let reply;
      // Groq answers 400 tool_use_failed when the model emits a malformed call;
      // one retry usually succeeds.
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetchImpl(GROQ_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(25_000)
        });
        const data = await response.json().catch(() => null);
        if (response.ok) { reply = data; break; }
        if (response.status === 400 && data?.error?.code === 'tool_use_failed' && attempt === 0) continue;
        throw groqError(response.status, data);
      }
      const message = reply?.choices?.[0]?.message;
      if (!message) throw new AgentError(502, 'AGENT_UPSTREAM', 'The guide returned an empty answer. Please retry.');
      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls
        .filter(call => TOOL_NAMES.includes(call?.function?.name))
        .map(call => ({ id: String(call.id), type: 'function', function: { name: call.function.name, arguments: String(call.function.arguments ?? '{}') } })) : [];
      res.end(JSON.stringify({
        message: { role: 'assistant', content: typeof message.content === 'string' ? message.content : null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
        model
      }));
    } catch (error) {
      if (error?.name === 'TimeoutError') { fail(new AgentError(504, 'AGENT_TIMEOUT', 'The guide took too long to answer. Please retry.')); return; }
      fail(error);
    }
  };
}

export default createAgentHandler();
