/**
 * Unhinged mode's model: the owner's own, on their PC, reached through the gatekeeper in
 * scripts/local-llm-gateway.mjs (docs/ask.md#unhinged-mode). Unhinged chats only ever go there,
 * and normal ones only to OpenRouter, so nothing unhinged reaches OpenRouter.
 *
 * LOCAL_LLM_URL (the gatekeeper's address), LOCAL_LLM_KEY (its key) and UNHINGED_PASSCODE (what
 * the league types to unlock the mode) switch it on; without all three the mode doesn't exist.
 */
import { timingSafeEqual } from 'node:crypto';

export const LOCAL_MODEL = 'Qwen4-35B-A3B-Uncensored-GGUF';

/** The settings, trimmed (a value pasted into Vercel can carry a space or line break) */
const base = () => (process.env.LOCAL_LLM_URL ?? '').trim().replace(/\/+$/, '');
const key = () => (process.env.LOCAL_LLM_KEY ?? '').trim();

export function localConfigured(): boolean {
  return !!(base() && key() && process.env.UNHINGED_PASSCODE?.trim());
}

export function localEndpoint(): { url: string; key: string } {
  return { url: `${base()}/v1/chat/completions`, key: key() };
}

/** The address's host only, for the log */
function safeHost(): string {
  try {
    return new URL(base()).host;
  } catch {
    return 'invalid address';
  }
}

export type LocalStatus = 'free' | 'busy' | 'offline';

/** The PC's state, asked again at most every 15 seconds (per server) */
let cached: { at: number; status: LocalStatus } | null = null;

export async function localStatus(fresh = false): Promise<LocalStatus> {
  if (!localConfigured()) return 'offline';
  if (!fresh && cached && Date.now() - cached.at < 15_000) return cached.status;
  let status: LocalStatus = 'offline';
  try {
    const res = await fetch(`${base()}/status`, {
      headers: { Authorization: `Bearer ${key()}` },
      signal: AbortSignal.timeout(2500),
      cache: 'no-store',
    });
    if (res.ok) {
      const body = (await res.json()) as { online?: boolean; free?: boolean };
      status = body.online ? (body.free ? 'free' : 'busy') : 'offline';
    } else console.warn(JSON.stringify({ unhingedStatus: res.status, host: safeHost() }));
  } catch (e) {
    // Why it couldn't be reached (never the key): a bad address, DNS, or the PC off
    console.warn(JSON.stringify({ unhingedStatus: 'unreachable', host: safeHost(), error: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : String(e) }));
    status = 'offline';
  }
  cached = { at: Date.now(), status };
  return status;
}

/** Stop an answer on the owner's PC: it ends what's running and turns away the answer's later calls */
export async function cancelLocal(id: string): Promise<boolean> {
  if (!localConfigured()) return false;
  try {
    const res = await fetch(`${base()}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key()}`, 'X-Ask-Id': id },
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function passcodeOk(given: unknown): boolean {
  const want = process.env.UNHINGED_PASSCODE;
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given.trim().toLowerCase());
  const b = Buffer.from(want.trim().toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Wrong passcodes per visitor per hour, so it can't be guessed by trying many */
const misses = new Map<string, { at: number; n: number }>();

export function passcodeLocked(visitor: string): boolean {
  const m = misses.get(visitor);
  return !!m && Date.now() - m.at < 3_600_000 && m.n >= 10;
}

export function passcodeMissed(visitor: string) {
  // Forget visitors whose hour is up, so the map doesn't grow for ever
  const now = Date.now();
  for (const [k, v] of misses) if (now - v.at >= 3_600_000) misses.delete(k);
  const m = misses.get(visitor);
  misses.set(visitor, m && Date.now() - m.at < 3_600_000 ? { at: m.at, n: m.n + 1 } : { at: Date.now(), n: 1 });
}
