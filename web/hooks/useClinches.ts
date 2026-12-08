'use client';

import { useMemo } from 'react';
import { usePlayoffOdds } from '@/hooks/useOddsData';
import { bracketSeeds } from '@/lib/analyze/playoffGames';
import type { LeagueData, TeamStats } from '@/lib/types';

/** What a team has made sure of: a playoff spot, its division, a first-round bye */
export interface Clinch {
  playoffs: boolean;
  division: boolean;
  bye: boolean;
  /** No way into the playoffs left (shown while the season is played) */
  eliminated?: boolean;
}

export interface Clinches {
  byTeam: Map<number, Clinch>;
  /** The regular season is over: these are what each team got, not what it has locked up */
  final: boolean;
}

/**
 * Each team's clinches for the standings. While the season is played they come from the exact
 * scenarios (lib/analyze/playoffOdds.ts playoffScenarios: certain whatever the remaining games and
 * points do); once the regular season is over, from the playoff bracket Sleeper set. Null when
 * there is nothing to show.
 *
 * By default only the weeks Sleeper has scored count, so the marks agree with the records beside
 * them (a clinch from a game that's over shows once Sleeper scores the week, usually Tuesday).
 * `live` counts the week being played's finished games too, for the Live tab's "if the week ended
 * now" standings.
 */
export function useClinches(leagueData: LeagueData | null, standings: TeamStats[], isCurrentSeason: boolean, live = false): Clinches | null {
  const { data } = usePlayoffOdds(isCurrentSeason);
  return useMemo(() => {
    if (!leagueData) return null;
    const bracket = leagueData.winnersBracket ?? [];
    if (bracket.length && (!isCurrentSeason || data?.status === 'complete')) {
      const seeds = bracketSeeds(bracket);
      const first = Math.min(...bracket.map((g) => g.r));
      // Seeds placed straight into a later round skip the first
      const byes = new Set(
        bracket.filter((g) => g.r > first).flatMap((g) => (['t1', 't2'] as const).filter((s) => !g[`${s}_from`] && typeof g[s] === 'number').map((s) => g[s] as number))
      );
      const hasDivisions = standings.some((t) => t.isDivisionLeader);
      const byTeam = new Map<number, Clinch>();
      for (const t of standings) {
        if (seeds[t.rosterId] === undefined) continue;
        byTeam.set(t.rosterId, { playoffs: true, division: hasDivisions && !!t.isDivisionLeader, bye: byes.has(t.rosterId) });
      }
      return byTeam.size ? { byTeam, final: true } : null;
    }
    if (!isCurrentSeason || data?.status !== 'in_progress') return null;
    const scenarios = (live ? data.live?.scenarios : null) ?? data.scenarios;
    const byTeam = new Map<number, Clinch>();
    for (const sc of Object.values(scenarios)) {
      if (sc.eliminated) byTeam.set(sc.rosterId, { playoffs: false, division: false, bye: false, eliminated: true });
      else if (sc.clinchedPlayoffs || sc.clinchedDivision) byTeam.set(sc.rosterId, { playoffs: true, division: sc.clinchedDivision, bye: !!sc.clinchedBye });
    }
    return { byTeam, final: false };
  }, [leagueData, standings, isCurrentSeason, data, live]);
}
