/**
 * What the playoffs' live odds run on (lib/analyze/playoffRun.ts): Sleeper's brackets as they
 * stand, the playoff weeks scored so far and the model for the weeks to come. Loaded once the
 * regular season is over; the week being played's live odds are added per request.
 */

import { SLEEPER_CONFIG, CACHE_CONFIG } from '@/lib/config';
import type { SleeperBracketMatchup, SleeperLeague, SleeperMatchup } from '@/lib/types';
import { fetchJson, type OddsInputs } from '@/lib/oddsData';
import { rankTau, seedTeams, toiletSeeds, type LiveGameOdds } from '@/lib/analyze/playoffOdds';
import { currentWeek } from '@/lib/analyze/live';
import { playoffRoundWeeks, simulatePlayoffRun, type BracketKind, type PlayoffRun, type WeekModel } from '@/lib/analyze/playoffRun';

/** Everything but the live odds: plain data, so it can be cached */
export interface PlayoffRunBase {
  winners: SleeperBracketMatchup[];
  losers: SleeperBracketMatchup[] | null;
  toiletBowl: boolean;
  seeds: Record<BracketKind, Record<number, number>>;
  /** bracket -> round -> its weeks */
  roundWeeks: Record<BracketKind, Record<number, number[]>>;
  points: Record<number, Record<number, number>>;
  lastScoredWeek: number;
  week: number;
  /** Absolute expected scores per week and each team's spread: the single-game model's for the next week, the season model's after */
  models: Record<number, { mean: Record<number, number>; sd: number }>;
  /** Strength uncertainty over the playoff weeks left (rankTau at the snapshot week) */
  tau: number;
}

export async function loadPlayoffRunBase(league: SleeperLeague, inputs: OddsInputs): Promise<PlayoffRunBase | null> {
  const { baseUrl, maxWeeks } = SLEEPER_CONFIG;
  const settings = league.settings ?? {};
  const { playoffWeekStart, lastScoredWeek, teams, format } = inputs;
  if (lastScoredWeek < inputs.regularSeasonEnd) return null;
  const toiletBowl = inputs.hasToiletBowl && (settings.playoff_type ?? 0) === 0;
  // Both brackets exist all season (the losers bracket's id only once the playoffs start)
  const revalidate = CACHE_CONFIG.currentWeek;
  const [winners, losers] = await Promise.all([
    fetchJson<SleeperBracketMatchup[]>(`${baseUrl}/league/${league.league_id}/winners_bracket`, revalidate).catch(() => null),
    inputs.hasToiletBowl || league.loser_bracket_id
      ? fetchJson<SleeperBracketMatchup[]>(`${baseUrl}/league/${league.league_id}/losers_bracket`, revalidate).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (!winners?.length) return null;

  const roundType = settings.playoff_round_type ?? 0;
  const roundWeeksOf = (list: SleeperBracketMatchup[] | null) => {
    const finalRound = Math.max(0, ...(list ?? []).map((g) => g.r));
    return Object.fromEntries(
      [...new Set((list ?? []).map((g) => g.r))].map((r) => [r, playoffRoundWeeks(playoffWeekStart, roundType, r, finalRound)])
    );
  };
  const roundWeeks = { winners: roundWeeksOf(winners), losers: roundWeeksOf(losers) };
  const lastPlayoffWeek = Math.min(maxWeeks, Math.max(...Object.values({ ...roundWeeks.winners, ...roundWeeks.losers }).flat()));

  // Playoff weeks scored so far
  const scored = Array.from({ length: Math.max(0, Math.min(lastScoredWeek, lastPlayoffWeek) - playoffWeekStart + 1) }, (_, i) => playoffWeekStart + i);
  const weekMatchups = await Promise.all(scored.map((w) => fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${league.league_id}/matchups/${w}`, CACHE_CONFIG.completedWeek)));
  const points = Object.fromEntries(scored.map((w, i) => [w, Object.fromEntries(weekMatchups[i].map((m) => [m.roster_id, m.points ?? 0]))]));

  // Seeds: the winners bracket's by the regular season's final standings, the losers bracket's worst first
  const { seeds } = seedTeams(teams, format);
  const toilet = toiletSeeds(teams, seeds);
  const losersSeeds = toiletBowl ? toilet : [...toilet].reverse();

  // The model: the single-game model for the week up next (its weights fit for one game), the season model after
  const week = Math.min(currentWeek(settings.leg ?? 0, lastScoredWeek), maxWeeks);
  const league_ = teams.reduce((t, x) => t + x.pointsFor, 0) / Math.max(1, teams.length * inputs.regularSeasonEnd);
  const models: PlayoffRunBase['models'] = {};
  const fitted = inputs.fitted ?? inputs;
  for (let w = lastScoredWeek + 1; w <= lastPlayoffWeek; w++) {
    const single = inputs.games?.meanByWeek[w];
    if (w === week && single) {
      models[w] = { mean: Object.fromEntries(Object.entries(single).map(([id, v]) => [id, league_ + v])), sd: inputs.games!.spreadByWeek[w] ?? fitted.spread };
    } else if (fitted.meanByWeek[w]) {
      models[w] = { mean: fitted.meanByWeek[w], sd: fitted.spread };
    }
  }

  return {
    winners,
    losers: losers?.length ? losers : null,
    toiletBowl,
    seeds: {
      winners: Object.fromEntries(seeds.map((id, i) => [id, i + 1])),
      losers: Object.fromEntries(losersSeeds.map((id, i) => [id, i + 1])),
    },
    roundWeeks,
    points,
    lastScoredWeek,
    week,
    models,
    tau: rankTau(lastScoredWeek + 1),
  };
}

/** The run, with the week being played's live odds when there are any */
export function runPlayoffs(base: PlayoffRunBase, live?: LiveGameOdds[] | null): PlayoffRun {
  return simulatePlayoffRun({
    winners: base.winners,
    losers: base.losers,
    toiletBowl: base.toiletBowl,
    seeds: base.seeds,
    roundWeeks: (b, r) => base.roundWeeks[b][r] ?? [],
    points: base.points,
    lastScoredWeek: base.lastScoredWeek,
    week: base.week,
    live,
    model: (w): WeekModel | null => {
      const m = base.models[w];
      return m ? { mean: (id) => m.mean[id] ?? 0, sd: m.sd } : null;
    },
    tau: base.tau ?? 0,
  });
}
