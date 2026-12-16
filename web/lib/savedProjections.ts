/**
 * Sleeper's projections as they stood at kickoff, which ffbrains saves to the Redis database this
 * site shares (ffbrains web/lib/savedProjections.ts, the writer: its scheduled pings save each
 * player's projection just before his game). Sleeper doesn't keep them: it blanks the projection
 * of a player hurt in a game as soon as he's ruled out, within hours (from 2026 on), and the blank row looks exactly like a
 * backup's who was never projected to play, so every feature that reads a finished week again
 * (season insights, Game flow, odds and trade history, Ask) would count him as projected 0.
 *
 * withSaved only fills the rows Sleeper has blanked: a projection Sleeper still has is never
 * changed. The 2026 weeks before saving began were repaired once by scripts/repair-projections.ts
 * (from this site's pre-kickoff prediction snapshots; a few early-season ones estimated).
 *
 * Read from Redis, or without it (the GitHub workflows that rebuild Game flow and the archive)
 * from the deployed site's /api/saved-projections, when SAVED_PROJECTIONS_FROM names the site.
 */

import { redis, redisEnabled } from '@/lib/redis';
import { KEY_VERSION } from '@/lib/statsLog';

/** One player's saved projection */
export interface SavedProjection {
  /** His projected stat line (non-zero stats, Sleeper's names) */
  s: Record<string, number>;
  /** His team that week */
  t?: string;
  /** Sleeper's game ID */
  g?: string;
  /** Estimated, not saved before the game (the first 2026 weeks) */
  e?: 1;
}

export const projectionsKey = (season: string, week: number) => `nfl:${KEY_VERSION}:${season}:${week}:proj`;

/** Whether a stat line projects any points (a blanked or unprojected row doesn't) */
export const projectsPoints = (stats: Record<string, number> | undefined | null) =>
  !!stats && ((stats.pts_ppr ?? 0) > 0 || (stats.pts_half_ppr ?? 0) > 0 || (stats.pts_std ?? 0) > 0);

const KEEP_MS = 10 * 60_000;
const kept = new Map<string, { at: number; value: Promise<Record<string, SavedProjection>> }>();

async function load(season: string, week: number): Promise<Record<string, SavedProjection>> {
  if (redisEnabled()) {
    const res = await redis([['HGETALL', projectionsKey(season, week)]], 8000);
    if (!res) throw new Error('Redis unavailable');
    const flat = (res[0] as string[] | null) ?? [];
    const out: Record<string, SavedProjection> = {};
    for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]) as SavedProjection;
    return out;
  }
  const site = process.env.SAVED_PROJECTIONS_FROM;
  if (!site) return {};
  const res = await fetch(`${site.replace(/\/$/, '')}/api/saved-projections/${season}/${week}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Saved projections failed (${res.status})`);
  return (await res.json()) as Record<string, SavedProjection>;
}

/** A week's saved projections (player -> saved line), kept in this instance ten minutes; empty when unavailable */
export function savedProjections(season: string, week: number): Promise<Record<string, SavedProjection>> {
  const key = `${season}:${week}`;
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = load(season, week).catch((error) => {
    console.error(`Saved projections unavailable for ${season} week ${week}:`, error);
    kept.delete(key);
    return {} as Record<string, SavedProjection>;
  });
  kept.set(key, { at: Date.now(), value });
  if (kept.size > 40) kept.delete(kept.keys().next().value!);
  return value;
}

/**
 * Sleeper's projection rows with the saved projection filled in for each row Sleeper blanked:
 * rows that still project points are left as they are
 */
export function withSaved<R extends { player_id: string; team?: string | null; game_id?: string | null; stats?: Record<string, number> | null }>(
  rows: R[],
  saved: Record<string, SavedProjection>
): R[] {
  if (!Object.keys(saved).length) return rows;
  return rows.map((r) => {
    const s = saved[r.player_id];
    if (!s || projectsPoints(r.stats)) return r;
    return { ...r, team: r.team ?? s.t ?? null, game_id: r.game_id ?? s.g ?? null, stats: { ...s.s } } as R;
  });
}
