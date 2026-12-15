'use client';

import { useMemo } from 'react';
import { useLiveFeed } from '@/hooks/useLiveFeed';
import { usePlayoffOdds } from '@/hooks/useOddsData';
import { liveTeamStats, matchupModels, scoreSpread, withPregameOdds } from '@/lib/analyze/live';
import type { LeagueData } from '@/lib/types';

/** One team's game in the week being played, as the Live tab shows it */
export interface LiveTeamGame {
  score: number;
  projected: number;
  /** Chance it wins */
  winOdds: number;
  /** A starter has kicked off (before that the score shows as a dash, as Sleeper does) */
  started: boolean;
}

/**
 * The week being played's live score, projection and win odds for each team in a game, the Live
 * tab's own (the same feed and model), for cards elsewhere (the brackets). Null while loading or
 * when no week is being played.
 */
export function useLiveTeamOdds(leagueData: LeagueData | null | undefined, lastWeek: number, enabled: boolean): { week: number; teams: Map<number, LiveTeamGame> } | null {
  const on = enabled && !!leagueData;
  const { live, week, isCurrentSeason } = useLiveFeed({ season: leagueData?.league.season ?? '', lastWeek, enabled: on });
  const { data: oddsData } = usePlayoffOdds(on);
  return useMemo(() => {
    if (!on || !leagueData || !live || week === null || !isCurrentSeason || !live.projections || !live.games) return null;
    const teams = liveTeamStats(leagueData, live);
    const models = withPregameOdds(
      matchupModels(live.matchups, live.projections, live.games, scoreSpread(teams, live.lastScoredWeek), { allowed: live.allowed, allowedScoring: live.allowedScoring }),
      live.games,
      oddsData?.gameOdds,
      live.week
    );
    const out = new Map<number, LiveTeamGame>();
    for (const m of models) {
      const side = (s: typeof m.a.s, odds: number) => ({ score: s.score, projected: s.projected, winOdds: odds, started: s.started > 0 });
      out.set(m.a.s.rosterId, side(m.a.s, m.aWinOdds));
      out.set(m.b.s.rosterId, side(m.b.s, 1 - m.aWinOdds));
    }
    return { week: live.week, teams: out };
  }, [on, leagueData, live, week, isCurrentSeason, oddsData]);
}
