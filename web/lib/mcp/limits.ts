/**
 * Rate limits for the public MCP endpoint (/api/mcp). Fixed windows counted in Redis, so they hold
 * across every server instance; without Redis, or if a call fails, each instance counts in its own
 * memory instead (looser, but never unlimited). Callers are kept as a hash of their address, never
 * the address itself.
 *
 * Every request counts against the caller's minute, hour and day, and the site's day. Heavy tools
 * (a caller's own SQL, a trade simulation, a live matchup) count against a tighter per-minute window
 * too. The point is fair sharing of one small server, not secrecy: everything here is public.
 */

import { createHash } from 'node:crypto';
import { redis, redisEnabled } from '@/lib/redis';

export const MCP_LIMITS = {
  /** Requests per caller */
  perMinute: 60,
  perHour: 600,
  perDay: 3000,
  /** Heavy tool calls per caller per minute */
  heavyPerMinute: 12,
  /** Requests across every caller per day */
  sitePerDay: 50_000,
} as const;

/** Tools that run a query someone wrote, a 20,000-season simulation or fetch the live week */
export const HEAVY_TOOLS = new Set(['run_sql', 'evaluate_trade', 'matchup']);

export interface LimitResult {
  ok: boolean;
  /** Seconds until the window that refused it resets (refused only) */
  retryAfter: number;
  /** The caller's per-minute window, for RateLimit headers */
  limit: number;
  remaining: number;
  reset: number;
  /** What was hit, in words */
  reason?: string;
}

type Window = { key: string; limit: number; seconds: number; label: string };

const caller = (visitor: string) => createHash('sha256').update(`mcp-caller:${visitor}`).digest('hex').slice(0, 24);

function windows(visitor: string, heavy: boolean, now: number): Window[] {
  const v = caller(visitor);
  const at = (seconds: number) => Math.floor(now / 1000 / seconds);
  const list: Window[] = [
    { key: `mcp:m:${v}:${at(60)}`, limit: MCP_LIMITS.perMinute, seconds: 60, label: `${MCP_LIMITS.perMinute} requests a minute` },
    { key: `mcp:h:${v}:${at(3600)}`, limit: MCP_LIMITS.perHour, seconds: 3600, label: `${MCP_LIMITS.perHour} requests an hour` },
    { key: `mcp:d:${v}:${at(86400)}`, limit: MCP_LIMITS.perDay, seconds: 86400, label: `${MCP_LIMITS.perDay} requests a day` },
    { key: `mcp:site:${at(86400)}`, limit: MCP_LIMITS.sitePerDay, seconds: 86400, label: 'the site’s daily total' },
  ];
  if (heavy) list.push({ key: `mcp:x:${v}:${at(60)}`, limit: MCP_LIMITS.heavyPerMinute, seconds: 60, label: `${MCP_LIMITS.heavyPerMinute} heavy tool calls (run_sql, evaluate_trade, matchup) a minute` });
  return list;
}

// This instance's own counts, when Redis isn't there
const local = new Map<string, number>();
let localSweep = 0;

function countLocally(list: Window[], now: number): number[] {
  if (now - localSweep > 60_000) {
    // Old windows' keys end in an older window number: drop anything not current
    const live = new Set(list.map((w) => w.key));
    for (const k of local.keys()) if (!live.has(k) && !k.startsWith('mcp:d:') && !k.startsWith('mcp:site:') && !k.startsWith('mcp:h:')) local.delete(k);
    if (local.size > 50_000) local.clear();
    localSweep = now;
  }
  return list.map((w) => {
    const n = (local.get(w.key) ?? 0) + 1;
    local.set(w.key, n);
    return n;
  });
}

/** Count one request (heavy: a heavy tool call) and say whether it may go ahead */
export async function admitMcp(visitor: string, heavy: boolean, now = Date.now()): Promise<LimitResult> {
  const list = windows(visitor, heavy, now);
  let counts: number[] | null = null;
  if (redisEnabled()) {
    const r = await redis(list.flatMap((w) => [['INCR', w.key], ['EXPIRE', w.key, w.seconds + 60]]), 1500);
    if (r) counts = list.map((_, i) => Number(r[2 * i]));
  }
  counts ??= countLocally(list, now);
  const minute = list[0];
  const reset = (w: Window) => w.seconds - (Math.floor(now / 1000) % w.seconds);
  const base = { limit: minute.limit, remaining: Math.max(0, minute.limit - counts[0]), reset: reset(minute) };
  const over = list.findIndex((w, i) => counts![i] > w.limit);
  if (over < 0) return { ok: true, retryAfter: 0, ...base };
  return { ok: false, retryAfter: reset(list[over]), ...base, reason: `Rate limit: ${list[over].label}.` };
}

/**
 * One heavy job at a time on this instance (a caller's SQL runs in a single worker, so a slow query
 * would hold the rest up), with a short queue; past it, callers are told to try again.
 */
const MAX_WAITING = 4;
let running = 0;
const waiting: Array<() => void> = [];

export async function oneAtATime<T>(job: () => Promise<T>): Promise<T | { busy: true }> {
  if (running > 0 && waiting.length >= MAX_WAITING) return { busy: true };
  if (running > 0) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}
