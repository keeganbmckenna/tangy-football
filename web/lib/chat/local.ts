/**
 * Unhinged mode's model: the owner's own, on their PC, reached through the gatekeeper in
 * scripts/local-llm-gateway.mjs (docs/ask.md#unhinged-mode). Unhinged chats only ever go there,
 * and normal ones only to OpenRouter, so nothing unhinged reaches OpenRouter.
 *
 * LOCAL_LLM_URL (the gatekeeper's address), LOCAL_LLM_KEY (its key) and UNHINGED_PASSCODE (what
 * the league types to unlock the mode) switch it on; without all three the mode doesn't exist.
 */
import { timingSafeEqual } from 'node:crypto';

export const LOCAL_MODEL = 'Qwen3.8-27B-abliterated-GGUF';

export function localConfigured(): boolean {
  return !!(process.env.LOCAL_LLM_URL && process.env.LOCAL_LLM_KEY && process.env.UNHINGED_PASSCODE);
}

export function localEndpoint(): { url: string; key: string } {
  return { url: `${process.env.LOCAL_LLM_URL!.replace(/\/$/, '')}/v1/chat/completions`, key: process.env.LOCAL_LLM_KEY! };
}

export type LocalStatus = 'free' | 'busy' | 'offline';

/** The PC's state, asked again at most every 15 seconds (per server) */
let cached: { at: number; status: LocalStatus } | null = null;

export async function localStatus(fresh = false): Promise<LocalStatus> {
  if (!localConfigured()) return 'offline';
  if (!fresh && cached && Date.now() - cached.at < 15_000) return cached.status;
  let status: LocalStatus = 'offline';
  try {
    const res = await fetch(`${process.env.LOCAL_LLM_URL!.replace(/\/$/, '')}/status`, {
      headers: { Authorization: `Bearer ${process.env.LOCAL_LLM_KEY}` },
      signal: AbortSignal.timeout(2500),
      cache: 'no-store',
    });
    if (res.ok) {
      const body = (await res.json()) as { online?: boolean; free?: boolean };
      status = body.online ? (body.free ? 'free' : 'busy') : 'offline';
    }
  } catch {
    status = 'offline';
  }
  cached = { at: Date.now(), status };
  return status;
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
  const m = misses.get(visitor);
  misses.set(visitor, m && Date.now() - m.at < 3_600_000 ? { at: m.at, n: m.n + 1 } : { at: Date.now(), n: 1 });
}
