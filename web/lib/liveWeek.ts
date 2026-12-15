/**
 * The week being played, for the odds tools (playoff odds, What If, Games Ahead and the trade
 * tools): its games' odds are the Live tab's, before kickoff too (Sleeper's projections, then the
 * points scored and who is still to play). At kickoff they beat the single-game model in every
 * season 2020-2025 (scripts/backtests/LOG.md, 2026-12-15), so a game has one number everywhere.
 */

import { unstable_cache } from 'next/cache';
import { currentWeek } from '@/lib/analyze/live';
import type { LiveGameOdds } from '@/lib/analyze/playoffOdds';
import { liveWeekNow } from '@/lib/liveSave';
import { SLEEPER_CONFIG, CACHE_CONFIG } from '@/lib/config';
import type { SleeperLeague } from '@/lib/types';

export interface LiveWeekOdds {
  week: number;
  games: LiveGameOdds[];
  /** NFL teams whose game this week has kicked off */
  started: string[];
  /** rosterId -> its starters this week */
  starters: Record<number, string[]>;
  /** rosterId -> its points so far this week */
  points: Record<number, number>;
  fetchedAt: string;
}

/** The week being played at its live odds (null between weeks, with no matchups or on any failure) */
export async function liveWeekOdds(league: SleeperLeague): Promise<LiveWeekOdds | null> {
  const lastScored = league.settings?.last_scored_leg ?? 0;
  const week = Math.min(currentWeek(league.settings?.leg ?? 0, lastScored), SLEEPER_CONFIG.maxWeeks);
  if (week <= lastScored) return null;
  // Straight from Sleeper and ESPN: their cached copies can be as old as the last request
  const build = async (): Promise<LiveWeekOdds | null> => {
    const now = await liveWeekNow(league, week, true);
    if (!now) return null;
    const started = Object.entries(now.games).filter(([, g]) => g.state !== 'pre').map(([team]) => team);
    return {
      week,
      games: now.odds.map((o) => ({ week, a: o.a.rosterId, b: o.b.rosterId, aMean: o.a.projected, bMean: o.b.projected, sd: o.sd, aWins: o.aWinOdds })),
      started,
      starters: Object.fromEntries(now.matchups.map((m) => [m.roster_id, (m.starters ?? []).filter((id) => id && id !== '0')])),
      points: Object.fromEntries(now.matchups.map((m) => [m.roster_id, m.points ?? 0])),
      fetchedAt: new Date().toISOString(),
    };
  };
  // Shared across requests for as long as the Live tab's own feed
  const cached = unstable_cache(build, ['live-week-odds', 'v4', league.league_id, String(week), String(lastScored)], {
    revalidate: CACHE_CONFIG.liveData,
  });
  try {
    const shared = await cached();
    // After a quiet spell the cache hands back its old copy while it refreshes in the background
    // (it could be an hour behind): build this request's from scratch instead
    if (shared && Date.now() - Date.parse(shared.fetchedAt) > 2 * CACHE_CONFIG.liveData * 1000) {
      return (await build().catch(() => null)) ?? shared;
    }
    return shared;
  } catch (error) {
    console.error('Live week odds unavailable:', error);
    return null;
  }
}
