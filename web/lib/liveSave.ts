/**
 * The week in progress's odds right now, as the Live tab works them out (for the share cards and
 * the Ask chat), and the season's score spread they use (also the Game flow replay's).
 */

import { SLEEPER_CONFIG, CACHE_CONFIG } from '@/lib/config';
import type { SleeperLeague, SleeperMatchup, TeamStats } from '@/lib/types';
import { liveWinOdds, scoreSpread, type LiveGame, type LiveMatchupOdds } from '@/lib/analyze/live';
import { liveMatchups, scoreboard } from '@/lib/liveData';
import { allowedScoring, fetchJson, starterProjections } from '@/lib/liveProjections';
import { currentLeagueId } from '@/lib/currentLeague';

/** The spread the Live tab's odds use: the season's week-to-week spread through the last scored week */
export async function seasonSpread(baseUrl: string, leagueId: string, lastScoredWeek: number): Promise<number> {
  const weeks = await Promise.all(
    Array.from({ length: lastScoredWeek }, (_, i) => fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${leagueId}/matchups/${i + 1}`, CACHE_CONFIG.completedWeek))
  );
  const scores = new Map<number, number[]>();
  for (const week of weeks) for (const m of week) scores.set(m.roster_id, [...(scores.get(m.roster_id) ?? []), m.points ?? 0]);
  return scoreSpread([...scores.values()].map((weeklyScores) => ({ weeklyScores }) as TeamStats), lastScoredWeek);
}

/**
 * The week in progress's odds and scores right now, as the Live tab works them out (for the share
 * cards: between games the Game flow chart stands still, but the odds can still move with injury
 * news). Null without the scoreboard or projections.
 */
export async function liveOddsNow(league: SleeperLeague, week: number): Promise<LiveMatchupOdds[] | null> {
  return (await liveWeekNow(league, week))?.odds ?? null;
}

/** The week in progress right now as the Live tab works it out: its odds, NFL game clocks and matchups */
export async function liveWeekNow(
  league: SleeperLeague,
  week: number,
  /** Scores and game clocks straight from Sleeper and ESPN, past every cache */
  fresh = false
): Promise<{ odds: LiveMatchupOdds[]; games: Record<string, LiveGame>; matchups: SleeperMatchup[] } | null> {
  const lastScoredWeek = league.settings?.last_scored_leg ?? 0;
  if (week <= lastScoredWeek) return null;
  const scoring = league.scoring_settings ?? {};
  const [{ matchups, allowed }, games] = await Promise.all([liveMatchups((await currentLeagueId()), league.season, week, scoring, fresh, league), scoreboard(league.season, week, fresh ? false : 5)]);
  if (!games || !matchups.length) return null;
  const [projections, spread] = await Promise.all([
    starterProjections(league.season, week, lastScoredWeek, matchups, games, scoring),
    seasonSpread(SLEEPER_CONFIG.baseUrl, (await currentLeagueId()), lastScoredWeek),
  ]);
  if (!projections) return null;
  return { odds: liveWinOdds(matchups, projections, games, spread, { allowed, allowedScoring: allowedScoring(scoring) }), games, matchups };
}
