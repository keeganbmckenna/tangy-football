/**
 * Shared Sleeper API fetch helpers for server routes
 */

import { CACHE_CONFIG, cacheFor } from '@/lib/config';
import type { SleeperLeague } from '@/lib/types';

/**
 * A league's rosters, keyed on its last scored week. The records in them change only when Sleeper
 * scores a week, and a cached copy past its time is served once more, so without the key the
 * standings could show last week's records next to the newly scored week (Sleeper ignores the query).
 */
export const rostersUrl = (baseUrl: string, league: Pick<SleeperLeague, 'league_id' | 'settings'>) =>
  `${baseUrl}/league/${league.league_id}/rosters?scored=${league.settings?.last_scored_leg ?? 0}`;

export const fetchLeague = async (baseUrl: string, leagueId: string) => {
  const response = await fetch(`${baseUrl}/league/${leagueId}`, { ...cacheFor(CACHE_CONFIG.leagueData), signal: AbortSignal.timeout(20_000) });

  if (!response.ok) {
    throw new Error(`Failed to fetch league ${leagueId}`);
  }

  return response.json() as Promise<SleeperLeague>;
};

/**
 * Walks previous_league_id links from the current league back through past
 * seasons. Newest season first.
 */
export const buildLeagueChain = async (baseUrl: string, leagueId: string) => {
  const leagues: SleeperLeague[] = [];
  const visited = new Set<string>();
  let currentLeagueId: string | null | undefined = leagueId;

  while (currentLeagueId && !visited.has(currentLeagueId)) {
    visited.add(currentLeagueId);
    const league = await fetchLeague(baseUrl, currentLeagueId);
    leagues.push(league);
    currentLeagueId = league.previous_league_id;
  }

  return leagues;
};
