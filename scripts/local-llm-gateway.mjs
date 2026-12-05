#!/usr/bin/env node
/**
 * The gatekeeper between the site's Unhinged Ask mode and a llama.cpp server on the owner's PC
 * (docs/ask.md#unhinged-mode). It's what Tailscale Funnel exposes, never llama-server itself:
 *
 * - Every request needs its own key (GATE_KEY), not llama-server's.
 * - Only two things get through: GET /status (online, and whether the GPU is free) and
 *   POST /v1/chat/completions for one fixed model (GATE_MODEL), which it sets itself. Other
 *   models, llama-server's web UI, its MCP tools and every other endpoint stay unreachable.
 * - "Free" means nothing is being worked on: no slot of whichever model is loaded is processing.
 *   A loaded but idle model may be swapped for GATE_MODEL; a busy one never is (503 busy).
 *
 *   GATE_KEY=... LLAMA_KEY_FILE=~/.config/llama.cpp/api-key node scripts/local-llm-gateway.mjs
 *
 * Settings (environment): GATE_KEY or GATE_KEY_FILE (required), GATE_PORT (9932), GATE_MODEL
 * (Qwen4-35B-A3B-Uncensored-GGUF), LLAMA_URL (http://127.0.0.1:9931), LLAMA_KEY_FILE.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';

const GATE_KEY = (process.env.GATE_KEY ?? (process.env.GATE_KEY_FILE ? readFileSync(process.env.GATE_KEY_FILE.replace(/^~/, homedir()), 'utf8') : '')).trim();
if (GATE_KEY.length < 24) {
  console.error('Set GATE_KEY or GATE_KEY_FILE (24+ characters): the key the site sends.');
  process.exit(1);
}
const PORT = Number(process.env.GATE_PORT ?? 9932);
const MODEL = process.env.GATE_MODEL ?? 'Qwen4-35B-A3B-Uncensored-GGUF';
const LLAMA = process.env.LLAMA_URL ?? 'http://127.0.0.1:9931';
const keyFile = (process.env.LLAMA_KEY_FILE ?? '~/.config/llama.cpp/api-key').replace(/^~/, homedir());
const LLAMA_KEY = readFileSync(keyFile, 'utf8').trim();

/**
 * Unhinged mode's tone, kept private on this PC (never in the public repo or on Vercel): the site's
 * system prompt carries a marker, swapped here for the file's text on every request, so editing
 * the file changes the next answer with no restart or deploy. Without the file, a plain stand-in.
 */
const TONE_MARKER = '[[UNHINGED_TONE]]';
const toneFile = (process.env.GATE_PROMPT_FILE ?? '~/.config/llama.cpp/unhinged-prompt.txt').replace(/^~/, homedir());
const FALLBACK_TONE = "- Unhinged mode: the league's adult members chose it. Roast the managers hard, with swearing, using the data as ammunition.\n- The only lines: no slurs, nothing sexual involving minors, no real threats, and nothing true about anyone's life outside the league.";

/**
 * The style reminder: the site sends [[UNHINGED_REMINDER]] as the last message before an answer is
 * written (after all the data), and it's swapped for this private file's text, read fresh each time
 */
const REMINDER_MARKER = '[[UNHINGED_REMINDER]]';
const reminderFile = (process.env.GATE_REMINDER_FILE ?? '~/.config/llama.cpp/unhinged-reminder.txt').replace(/^~/, homedir());
const FALLBACK_REMINDER = 'Now write the answer, in the Unhinged voice from your instructions, built on the results above.';

const readOr = (file, fallback) => {
  try {
    return readFileSync(file, 'utf8').trim() || fallback;
  } catch {
    return fallback;
  }
};

function withTone(messages) {
  if (!Array.isArray(messages)) return messages;
  const tone = readOr(toneFile, FALLBACK_TONE);
  const reminder = readOr(reminderFile, FALLBACK_REMINDER);
  const swap = (text) => (typeof text === 'string' ? text.split(TONE_MARKER).join(tone).split(REMINDER_MARKER).join(reminder) : text);
  return messages.map((m) => {
    if (m?.role !== 'system' && m?.role !== 'user') return m;
    if (typeof m.content === 'string') return { ...m, content: swap(m.content) };
    if (Array.isArray(m.content)) return { ...m, content: m.content.map((p) => (p?.type === 'text' ? { ...p, text: swap(p.text) } : p)) };
    return m;
  });
}
const llamaHeaders = { Authorization: `Bearer ${LLAMA_KEY}` };

/** The request fields passed on; anything else (other models, server options) is dropped */
const ALLOWED = ['messages', 'tools', 'tool_choice', 'max_tokens', 'temperature', 'stream', 'reasoning', 'stop', 'top_p', 'chat_template_kwargs', 'min_p', 'top_k'];
const MAX_BODY = 2_000_000;
/** The most tokens one request may generate (the site asks for 8,000 at most) */
const MAX_TOKENS = 8000;

function authorized(req) {
  const given = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  const want = Buffer.from(GATE_KEY);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Whether llama-server is up and nothing on the GPU is being worked on */
async function status() {
  try {
    const models = await fetch(`${LLAMA}/models`, { headers: llamaHeaders, signal: AbortSignal.timeout(2000) }).then((r) => r.json());
    const loaded = (models.data ?? []).filter((m) => m.status?.value === 'loaded' || m.status?.value === 'loading').map((m) => m.id);
    for (const id of loaded) {
      const slots = await fetch(`${LLAMA}/slots?model=${encodeURIComponent(id)}`, { headers: llamaHeaders, signal: AbortSignal.timeout(2000) }).then((r) => r.json());
      if (!Array.isArray(slots) || slots.some((s) => s.is_processing)) return { online: true, free: false };
    }
    return { online: true, free: true, ready: loaded.includes(MODEL) };
  } catch {
    return { online: false, free: false };
  }
}

/**
 * Stopping: the site can't count on its connection here closing when someone presses Stop (Vercel
 * keeps the request running), so it says so: POST /cancel {id} ends everything running for that
 * answer (X-Ask-Id on each request) and turns away its later calls for ten minutes
 */
const running = new Map(); // answer id -> Set of AbortControllers
const cancelled = new Map(); // answer id -> when
const CANCELLED_FOR_MS = 10 * 60_000;
const askId = (req) => {
  const id = String(req.headers['x-ask-id'] ?? '');
  return /^[0-9a-f-]{8,36}$/.test(id) ? id : null;
};
function cancel(id) {
  cancelled.set(id, Date.now());
  for (const c of running.get(id) ?? []) c.abort();
  running.delete(id);
  for (const [k, at] of cancelled) if (Date.now() - at > CANCELLED_FOR_MS) cancelled.delete(k);
}

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

/**
 * Who sent a request: Funnel adds the sender's address to the end of X-Forwarded-For (anything before
 * it, the sender could have written themselves); without the header, it's this PC
 */
const sender = (req) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '?').split(',').pop().trim().slice(0, 64);

/**
 * Wrong keys: an address that fails the key 10 times in 10 minutes is refused outright for an hour
 * (scanners try hundreds of paths; a real caller has the key)
 */
const FAILS_ALLOWED = 10;
const FAIL_WINDOW_MS = 10 * 60_000;
const BLOCK_MS = 60 * 60_000;
const fails = new Map(); // address -> { n, since, blockedUntil }
function blocked(addr) {
  const f = fails.get(addr);
  return !!f && f.blockedUntil > Date.now();
}
function failed(addr) {
  const now = Date.now();
  const f = fails.get(addr);
  const next = f && now - f.since < FAIL_WINDOW_MS ? { ...f, n: f.n + 1 } : { n: 1, since: now, blockedUntil: 0 };
  if (next.n >= FAILS_ALLOWED && !(next.blockedUntil > now)) {
    next.blockedUntil = now + BLOCK_MS;
    console.log(`BLOCKED ${addr} for an hour after ${next.n} wrong keys`);
  }
  fails.set(addr, next);
  // Forget the old ones
  if (fails.size > 1000) for (const [k, v] of fails) if (now - v.since > FAIL_WINDOW_MS && v.blockedUntil < now) fails.delete(k);
}

createServer(async (req, res) => {
  const addr = sender(req);
  // One line per request, for the journal (journalctl --user -u tangy-gateway): who, what, how it
  // went; never the key
  res.on('finish', () => console.log(`${req.method} ${String(req.url).slice(0, 200)} ${res.statusCode} ${addr}`));
  if (blocked(addr)) return send(res, 429, { error: 'blocked' });
  if (!authorized(req)) {
    failed(addr);
    return send(res, 401, { error: 'unauthorized' });
  }
  if (req.method === 'GET' && req.url === '/status') return send(res, 200, await status());
  if (req.method === 'POST' && req.url === '/cancel') {
    const id = askId(req);
    if (!id) return send(res, 400, { error: 'no id' });
    cancel(id);
    return send(res, 200, { ok: true });
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return send(res, 404, { error: 'not found' });
  const id = askId(req);
  if (id && cancelled.has(id)) return send(res, 409, { error: 'stopped' });

  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) return send(res, 413, { error: 'too large' });
    chunks.push(c);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return send(res, 400, { error: 'bad json' });
  }
  // llama-server takes a moment to mark a slot free after an answer ends, and an answer's next step
  // (or a follow-up) comes right after: if it looks busy, look again for up to 3 seconds before
  // turning the request away
  let s = await status();
  for (let i = 0; i < 12 && s.online && !s.free; i++) {
    await new Promise((r) => setTimeout(r, 250));
    s = await status();
  }
  if (!s.online) return send(res, 503, { error: 'offline' });
  if (!s.free) return send(res, 503, { error: 'busy' });

  const forward = { model: MODEL };
  for (const k of ALLOWED) if (k in body) forward[k] = body[k];
  forward.messages = withTone(forward.messages);
  // However much a request asks for, one answer can't hold the GPU long
  forward.max_tokens = Math.min(Number(forward.max_tokens) || MAX_TOKENS, MAX_TOKENS);
  // DRY makes the model mangle what it has to copy exactly (column names, ids, links): never passed
  // on, whatever a request asks
  for (const k of ['dry_multiplier', 'dry_base', 'dry_allowed_length', 'dry_penalty_last_n']) delete forward[k];
  // A searching step (it must call a tool) thinks first: Qwen's recommended thinking settings (a low
  // temperature sends its thinking into endless repetition)
  if (forward.tool_choice === 'required') {
    delete forward.min_p;
    Object.assign(forward, { temperature: 0.6, top_p: 0.95, top_k: 20 });
  }
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  if (id) {
    if (!running.has(id)) running.set(id, new Set());
    running.get(id).add(stop);
  }
  try {
    const up = await fetch(`${LLAMA}/v1/chat/completions`, {
      method: 'POST',
      headers: { ...llamaHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(forward),
      signal: stop.signal,
    });
    res.writeHead(up.status, { 'Content-Type': up.headers.get('content-type') ?? 'application/json' });
    if (up.body) for await (const c of up.body) res.write(c);
    res.end();
  } catch {
    if (!res.headersSent) send(res, stop.signal.aborted && id && cancelled.has(id) ? 409 : 502, { error: stop.signal.aborted ? 'stopped' : 'model failed' });
    else res.end();
  } finally {
    running.get(id)?.delete(stop);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`gateway on 127.0.0.1:${PORT} for ${MODEL}`));
