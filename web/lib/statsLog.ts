/**
 * Reading the shared log of the NFL week that ffbrains writes to the same Upstash Redis database
 * (ffbrains web/lib/statsLog.ts, the writer: its scheduled pings log Sleeper's live player stats and
 * ESPN's game states every 30 seconds while games are on). This site never writes it. The keys carry
 * ffbrains' KEY_VERSION: a change to what's stored goes under new keys, so this copy finds nothing
 * rather than misreading it until it's updated to match.
 */

import { unstable_cache } from 'next/cache';
import { redis, redisEnabled } from '@/lib/redis';

/** An hour is finished, and cached for good, this long after it ends (a write can land late) */
const SETTLE_SECONDS = 120;

/** A game's state as logged: [0 pre, 1 in, 2 post; share of the game left, 3 places; score; opponent's] */
export type GameState = [number, number, number, number];

export interface LogEntry {
  t: number;
  /** Stat lines that changed since the entry before: player -> the changed stats' new values */
  s?: Record<string, Record<string, number>>;
  /** Teams whose game changed: team -> its state */
  g?: Record<string, GameState>;
}

/** ffbrains' KEY_VERSION, which this copy reads */
export const KEY_VERSION = 'v1';
const base = (season: string, week: number) => `nfl:${KEY_VERSION}:${season}:${week}`;
const hourKey = (season: string, week: number, hour: number) => `${base(season, week)}:h:${hour}`;

/** How long the hours with entries, and the hour still being written, are shared across requests */
const OPEN_SECONDS = 15;

/**
 * A read shared across requests for `revalidate` seconds (false: for good). After a quiet spell
 * the cache hands back its old copy while it refreshes in the background (it could be an hour
 * behind), so a copy older than twice that is read again for this request instead
 */
async function shared<T>(read: () => Promise<T>, key: string[], revalidate: number | false): Promise<T> {
  const copy = await unstable_cache(async () => ({ at: Date.now(), value: await read() }), key, { revalidate })();
  if (revalidate !== false && Date.now() - copy.at > 2 * revalidate * 1000) return read();
  return copy.value;
}

/** The hours (Unix seconds / 3600) with entries; shared across requests for a few seconds */
const hoursOf = (season: string, week: number) =>
  shared(
    async () => {
      const res = await redis([['SMEMBERS', `${base(season, week)}:hours`]]);
      return ((res?.[0] as string[] | null) ?? []).map(Number).sort((a, b) => a - b);
    },
    ['nfl-log-hours', 'v2', season, String(week)],
    OPEN_SECONDS
  );

/** One hour's entries: a finished hour cached for good, the current one for a few seconds */
const hourOf = (season: string, week: number, hour: number, finished: boolean) =>
  shared(
    async () => {
      const res = await redis([['LRANGE', hourKey(season, week, hour), 0, -1]], 8000);
      if (!res) throw new Error('Redis unavailable');
      return ((res[0] as string[] | null) ?? []).map((r) => JSON.parse(r) as LogEntry);
    },
    ['nfl-log-hour', 'v2', season, String(week), String(hour), finished ? 'final' : 'open'],
    finished ? false : OPEN_SECONDS
  );

/** The hours with entries: finished ones (cached for good) and the one still being written */
export async function logHours(season: string, week: number): Promise<{ finished: number[]; open: number[] }> {
  if (!redisEnabled()) return { finished: [], open: [] };
  const now = Math.round(Date.now() / 1000);
  const hours = await hoursOf(season, week);
  const done = (h: number) => now >= (h + 1) * 3600 + SETTLE_SECONDS;
  return { finished: hours.filter(done), open: hours.filter((h) => !done(h)) };
}

/** The log's entries in these hours (or all of the week's), oldest first; empty without Redis */
export async function weekLog(season: string, week: number, hours?: number[]): Promise<LogEntry[]> {
  if (!redisEnabled()) return [];
  const now = Math.round(Date.now() / 1000);
  const list = hours ?? (await hoursOf(season, week));
  const chunks = await Promise.all(list.map((h) => hourOf(season, week, h, now >= (h + 1) * 3600 + SETTLE_SECONDS).catch(() => [] as LogEntry[])));
  return chunks.flat().sort((a, b) => a.t - b.t);
}
