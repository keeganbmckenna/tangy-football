/**
 * The site's side of loading the Ask database (lib/chat/seasonLoader.ts does the loading): Sleeper
 * through the site's caches (a finished week or season kept for a day, the rest until the next
 * scored week; each week's NFL stats cut down before they're cached, since the full response is
 * too big for the cache), and the current season's analyses from the same cached builders the
 * Rosters, Trades and Draft tabs use. Only scored weeks, in lock step with Sleeper.
 */

import { unstable_cache } from 'next/cache';
import { CACHE_CONFIG } from '@/lib/config';
import { fetchJson } from '@/lib/oddsData';
import { draftDataFor, seasonInsightsFor, tradeHistoryFor } from '@/lib/seasonData';
import { replayHistory } from '@/lib/winReplay';
import { fetchWeekProjections, fetchWeekStats, pooled, readSaved, type SleeperIo } from '@/lib/chat/seasonLoader';
import type { SleeperLeague } from '@/lib/types';
import type { SiteSources, WinHistoryWeek } from '@/lib/chat/siteTables';

/** Sleeper through the site's caches */
export const siteIo: SleeperIo = {
  json: <T,>(url: string, final: boolean) => fetchJson<T>(url, final ? CACHE_CONFIG.completedWeek : CACHE_CONFIG.leagueData),
  weekStats: (season, week, final) =>
    unstable_cache(() => fetchWeekStats(season, week), ['chat-week-stats', season, String(week)], {
      revalidate: final ? CACHE_CONFIG.completedWeek : CACHE_CONFIG.leagueData,
    })(),
  weekProjections: (season, week, final) =>
    unstable_cache(() => fetchWeekProjections(season, week), ['chat-week-projections', 'v2', season, String(week)], {
      revalidate: final ? CACHE_CONFIG.completedWeek : CACHE_CONFIG.leagueData,
    })(),
};

/**
 * The current season's analyses: what the Rosters, Trades and Draft tabs show (their cached
 * builders), and each week's win-probability timeline (the replayed file once built, else the
 * replay of the shared NFL week log, for the week in progress until its file is built)
 */
export async function currentSiteSources(league: SleeperLeague): Promise<SiteSources> {
  const season = league.season;
  const [ins, tr, dr] = await Promise.all([
    seasonInsightsFor(league).catch(() => null),
    tradeHistoryFor(league).catch(() => null),
    draftDataFor(league).catch(() => null),
  ]);
  const throughWeek = Math.min(18, Math.max(league.settings?.leg ?? 0, league.settings?.last_scored_leg ?? 0));
  const weeks = await pooled(
    Array.from({ length: throughWeek }, (_, i) => async () => {
      const w = i + 1;
      const file = await readSaved<WinHistoryWeek>(`/data/win-history/${season}/${w}.json`);
      return file ?? ((await replayHistory(season, w).catch(() => null)) as WinHistoryWeek | null);
    })
  );
  return {
    leagues: [league],
    insights: ins && Array.isArray(ins.waivers) ? [ins] : [],
    trades: tr && Array.isArray(tr.trades) ? [tr] : [],
    drafts: dr && Array.isArray(dr.picks) ? [dr] : [],
    accuracy: null,
    winHistory: weeks.filter((w): w is WinHistoryWeek => !!w && Array.isArray(w.matchups)),
  };
}
