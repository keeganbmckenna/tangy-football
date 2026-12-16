/**
 * A season's analyses as the site serves them, built from Sleeper and cached: shared by their
 * routes (/api/season-insights, /api/trades, /api/draft) and the Ask chat, so both read the same
 * numbers from the same cache entries.
 */

import { unstable_cache } from 'next/cache';
import { SLEEPER_CONFIG, CACHE_CONFIG } from '@/lib/config';
import { buildLeagueChain } from '@/lib/sleeper';
import { buildSeasonInsights } from '@/lib/seasonInsights';
import { buildTradeHistory } from '@/lib/tradeHistory';
import { buildDraftData } from '@/lib/analyze/draft';
import type { SleeperDraft, SleeperDraftPick, SleeperLeague, SleeperPlayerWeekStats, SleeperRoster } from '@/lib/types';
import { currentLeagueId } from '@/lib/currentLeague';

// Bump when a response shape changes: cached results outlive deploys
const INSIGHTS_VERSION = 'v6'; // v6: projections Sleeper blanked after kickoff filled from the saved ones
const TRADES_VERSION = 'v16'; // v16: saved kickoff projections
/** Bump when buildDraftData's output changes: cached drafts outlive deploys */
const DRAFT_VERSION = 'v1';

/** The league for a season in the chain (null if the league didn't play it on Sleeper) */
export async function leagueForSeason(season: string): Promise<SleeperLeague | null> {
  const leagues = await buildLeagueChain(SLEEPER_CONFIG.baseUrl, (await currentLeagueId()));
  return leagues.find((l) => l.season === season) ?? null;
}

/** A season's lineups, projections and waiver moves (lib/seasonInsights.ts), rebuilt when a week is scored */
export function seasonInsightsFor(league: SleeperLeague) {
  const lastScored = league.settings?.last_scored_leg ?? 0;
  return unstable_cache(() => buildSeasonInsights(league), ['season-insights', INSIGHTS_VERSION, league.league_id, String(lastScored)], {
    revalidate: CACHE_CONFIG.seasonInsights,
  })();
}

/** A season's completed trades, graded at the time and in hindsight (lib/tradeHistory.ts) */
export function tradeHistoryFor(league: SleeperLeague) {
  const lastScored = league.settings?.last_scored_leg ?? 0;
  return unstable_cache(() => buildTradeHistory(league), ['trade-history', TRADES_VERSION, league.league_id, String(lastScored)], {
    revalidate: CACHE_CONFIG.tradeHistory,
  })();
}

/** Sleeper's weekly stats cover every NFL player and exceed the fetch cache's 2MB: not cached, the built result is */
const fetchUncached = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Sleeper request failed (${response.status}): ${url}`);
  return response.json() as Promise<T>;
};

/** A season's draft board with how each pick has done (null without a draft) */
export function draftDataFor(league: SleeperLeague) {
  const { baseUrl, maxWeeks } = SLEEPER_CONFIG;
  if (!league.draft_id) return Promise.resolve(null);
  const draftId = league.draft_id;
  const lastScoredWeek = Math.min(league.settings?.last_scored_leg ?? 0, maxWeeks);
  return unstable_cache(
    async () => {
      const weeks = Array.from({ length: lastScoredWeek }, (_, i) => i + 1);
      const [draft, picks, rosters, weeklyStats] = await Promise.all([
        fetchUncached<SleeperDraft>(`${baseUrl}/draft/${draftId}`),
        fetchUncached<SleeperDraftPick[]>(`${baseUrl}/draft/${draftId}/picks`),
        fetchUncached<SleeperRoster[]>(`${baseUrl}/league/${league.league_id}/rosters`),
        Promise.all(weeks.map((week) => fetchUncached<Record<string, SleeperPlayerWeekStats>>(`${baseUrl}/stats/nfl/regular/${league.season}/${week}`))),
      ]);
      return buildDraftData(draft, picks, rosters, weeklyStats);
    },
    ['draft', DRAFT_VERSION, league.league_id, draftId, String(lastScoredWeek)],
    { revalidate: CACHE_CONFIG.draftData }
  )();
}
