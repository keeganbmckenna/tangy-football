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
 * (Qwen3.8-27B-abliterated-GGUF), LLAMA_URL (http://127.0.0.1:9931), LLAMA_KEY_FILE.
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
const MODEL = process.env.GATE_MODEL ?? 'Qwen3.8-27B-abliterated-GGUF';
const LLAMA = process.env.LLAMA_URL ?? 'http://127.0.0.1:9931';
const keyFile = (process.env.LLAMA_KEY_FILE ?? '~/.config/llama.cpp/api-key').replace(/^~/, homedir());
const LLAMA_KEY = readFileSync(keyFile, 'utf8').trim();
const llamaHeaders = { Authorization: `Bearer ${LLAMA_KEY}` };

/** The request fields passed on; anything else (other models, server options) is dropped */
const ALLOWED = ['messages', 'tools', 'tool_choice', 'max_tokens', 'temperature', 'stream', 'reasoning', 'stop', 'top_p', 'chat_template_kwargs', 'min_p', 'dry_multiplier', 'dry_base', 'dry_allowed_length'];
const MAX_BODY = 2_000_000;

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

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  // One line per request, for the journal (journalctl --user -u tangy-gateway): never the key
  res.on('finish', () => console.log(`${req.method} ${req.url} ${res.statusCode}`));
  if (!authorized(req)) return send(res, 401, { error: 'unauthorized' });
  if (req.method === 'GET' && req.url === '/status') return send(res, 200, await status());
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return send(res, 404, { error: 'not found' });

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
  const s = await status();
  if (!s.online) return send(res, 503, { error: 'offline' });
  if (!s.free) return send(res, 503, { error: 'busy' });

  const forward = { model: MODEL };
  for (const k of ALLOWED) if (k in body) forward[k] = body[k];
  const stop = new AbortController();
  res.on('close', () => stop.abort());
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
    if (!res.headersSent) send(res, 502, { error: 'model failed' });
    else res.end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`gateway on 127.0.0.1:${PORT} for ${MODEL}`));
