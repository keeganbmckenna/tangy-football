/**
 * The Playoffs tab's data (/api/playoff-odds): seeds, simulated odds, exact scenarios and the
 * likeliest ways in for the regular season, the brackets' odds once it's over, and the week being
 * played at its live odds. Shared by the route and the Ask chat (lib/chat), so both read the same
 * cache entries.
 */

import { unstable_cache } from 'next/cache';
import { SLEEPER_CONFIG, CACHE_CONFIG, FRESH_TAG, divisionRecordTiebreak, type Tiebreak } from '@/lib/config';
import type { SleeperLeague } from '@/lib/types';
import { fetchJson, loadOddsInputs } from '@/lib/oddsData';
import {
  playoffScenarios,
  pointsRaces,
  projectedBracket,
  projectedToiletBracket,
  seedTeams,
  toiletSeeds,
  simulatePlayoffOdds,
  strengthRanks,
  rankTau,
  liveGameFor,
  withinScenarios,
  withinBranchScenarios,
  withFinishedLive,
  likeliestPaths,
  MAX_ENUMERATED_GAMES,
  type RemainingGame,
  type PlayoffOddsResponse,
} from '@/lib/analyze/playoffOdds';
import { liveWeekOdds } from '@/lib/liveWeek';
import { weeklyWinProbability } from '@/lib/analyze/trade';
import { loadPlayoffRunBase, runPlayoffs, type PlayoffRunBase } from '@/lib/playoffRunData';
import type { PlayoffRun } from '@/lib/analyze/playoffRun';
import { currentLeagueId } from '@/lib/currentLeague';


// Bump when the model or response shape changes: cached results outlive deploys
const CACHE_VERSION = 'v31'; // v31: division records and the division-record tiebreak

type Built = PlayoffOddsResponse & { runBase: PlayoffRunBase | null };

/**
 * The likeliest way in for each team still in the race, from each game's odds and each team's
 * expected points (null without projections, or with too many games left to check every outcome)
 */
function pathsFor(
  teams: PlayoffOddsResponse['teams'],
  remaining: RemainingGame[],
  format: PlayoffOddsResponse['format'],
  gameOdds: PlayoffOddsResponse['gameOdds'],
  gamePoints: PlayoffOddsResponse['gamePoints'],
  spreadByWeek: Record<number, number> | null
): PlayoffOddsResponse['paths'] {
  if (!gameOdds || !gamePoints || !remaining.length || remaining.length > MAX_ENUMERATED_GAMES) return null;
  const aWins = remaining.map((g) => {
    const o = gameOdds.find((x) => x.week === g.week && (x.a === g.a || x.b === g.a));
    return !o ? 0.5 : o.a === g.a ? o.aWins : 1 - o.aWins;
  });
  return likeliestPaths(teams, remaining, format, aWins, {
    expected: (id, week) => gamePoints[week]?.[id] ?? 0,
    marginSd: (week) => spreadByWeek?.[week] ?? 25,
  });
}

async function build(league: SleeperLeague, tiebreak: Tiebreak): Promise<Built> {
  const inputs = await loadOddsInputs(league, tiebreak);
  const { format, teams, remaining, lastScoredWeek, regularSeasonEnd, playoffWeekStart, hasToiletBowl } = inputs;
  // The fitted model (fittedStrength); the earlier one only without projections
  const { meanByWeek, spread } = inputs.fitted ?? inputs;
  const teamSpread = inputs.fitted?.teamSpread ?? 0;
  const { seeds, divisionWinners } = seedTeams(teams, format);
  const toilet = toiletSeeds(teams, seeds);
  const status = lastScoredWeek >= regularSeasonEnd ? 'complete' : lastScoredWeek === 0 ? 'not_started' : 'in_progress';
  const scenarios = playoffScenarios(teams, remaining, format);
  const gameOdds = inputs.games
    ? remaining.map((g) => {
        const mean = inputs.games!.meanByWeek[g.week] ?? {};
        return { week: g.week, a: g.a, b: g.b, aWins: weeklyWinProbability(mean[g.a] ?? 0, mean[g.b] ?? 0, inputs.games!.spreadByWeek[g.week] ?? 25) };
      })
    : null;
  const gamePoints =
    inputs.games && lastScoredWeek > 0
      ? (() => {
          const league = teams.reduce((t, x) => t + x.pointsFor, 0) / (teams.length * lastScoredWeek);
          return Object.fromEntries(
            Object.entries(inputs.games!.meanByWeek).map(([w, m]) => [w, Object.fromEntries(Object.entries(m).map(([id, v]) => [id, league + v]))])
          );
        })()
      : null;
  const spreadByWeek = inputs.games?.spreadByWeek ?? null;

  return {
    status,
    season: league.season,
    lastScoredWeek,
    regularSeasonEnd,
    playoffWeekStart,
    format,
    teams,
    seeds,
    divisionWinners: [...divisionWinners],
    bracket: projectedBracket(seeds, playoffWeekStart),
    toiletSeeds: toilet,
    toiletBracket: hasToiletBowl ? projectedToiletBracket(toilet, playoffWeekStart) : [],
    // Kept within the exact scenarios: never 0% while there's a way in, never 100% before a clinch
    odds: remaining.length
      ? withinBranchScenarios(
          withinScenarios(simulatePlayoffOdds(teams, remaining, format, meanByWeek, spread, 20000, 2026, playoffWeekStart, hasToiletBowl, teamSpread), scenarios),
          teams,
          remaining,
          format
        )
      : null,
    previousModel:
      remaining.length && inputs.fitted
        ? Object.fromEntries(
            Object.values(
              simulatePlayoffOdds(teams, remaining, format, inputs.meanByWeek, inputs.spread, 20000, 2026, playoffWeekStart, hasToiletBowl).teams
            ).map((o) => [o.rosterId, { playoffs: o.playoffs, bye: o.bye, champion: o.champion }])
          )
        : null,
    scenarios,
    pointsRaces: pointsRaces(teams, format),
    gameOdds,
    gamePoints,
    spreadByWeek,
    paths: pathsFor(teams, remaining, format, gameOdds, gamePoints, spreadByWeek),
    strength: inputs.fitted
      ? strengthRanks(
          Object.fromEntries(teams.map((t) => [t.rosterId, Object.values(inputs.fitted!.meanByWeek)[0]?.[t.rosterId] ?? 0])),
          rankTau(lastScoredWeek + 1)
        )
      : null,
    model: remaining.length ? { remaining, meanByWeek, spread, teamSpread } : null,
    remainingWeeks: inputs.remainingWeeks.length,
    projectionWeeks: inputs.projectionWeeks,
    // Once the regular season is over: the brackets as they're played
    runBase: status === 'complete' ? await loadPlayoffRunBase(league, inputs).catch((e) => (console.error('Playoff run unavailable:', e), null)) : null,
    generatedAt: new Date().toISOString(),
  };
}

/** The brackets' odds, with the week being played at its live odds once a game has kicked off */
async function playoffRun(league: SleeperLeague, base: PlayoffRunBase, tiebreak: Tiebreak): Promise<PlayoffRun> {
  const live = base.week > base.lastScoredWeek ? await liveWeekOdds(league) : null;
  const games = live?.week === base.week ? live.games : null;
  return unstable_cache(async () => runPlayoffs(base, games), [
    'playoff-run',
    CACHE_VERSION,
    tiebreak,
    league.league_id,
    String(base.lastScoredWeek),
    String(base.week),
    live?.fetchedAt ?? 'pre',
  ], { revalidate: games ? CACHE_CONFIG.liveData : CACHE_CONFIG.playoffOdds })();
}

/** The odds with the week being played's games at their live odds, once one has kicked off */
async function withLive(league: SleeperLeague, base: PlayoffOddsResponse, tiebreak: Tiebreak): Promise<PlayoffOddsResponse['live']> {
  const model = base.model;
  const live = model ? await liveWeekOdds(league) : null;
  if (!model || !live || !model.remaining.some((g) => g.week === live.week)) return null;
  const run = unstable_cache(
    async () =>
      simulatePlayoffOdds(base.teams, model.remaining, base.format, model.meanByWeek, model.spread, 20000, 2026, base.playoffWeekStart, base.toiletBracket.length > 0, model.teamSpread, undefined, live.games),
    ['playoff-odds-live', CACHE_VERSION, tiebreak, league.league_id, String(live.week), live.fetchedAt],
    // A new entry comes every live refresh: let the old ones expire
    { revalidate: CACHE_CONFIG.liveData }
  );
  // The exact scenarios as the week is played: its finished games counted as results
  const settled = withFinishedLive(base.teams, model.remaining, live.games, live.week);
  const scenarios = playoffScenarios(settled.teams, settled.remaining, base.format);
  const gameOdds =
    base.gameOdds?.map((g) => {
      const l = g.week === live.week ? liveGameFor(live.games, g.week, g.a, g.b) : null;
      return l ? { ...g, aWins: l.aWins } : g;
    }) ?? null;
  return {
    week: live.week,
    games: live.games,
    // The splits for the games still to finish, from the week as it stands
    odds: withinBranchScenarios(withinScenarios(await run(), scenarios), settled.teams, settled.remaining, base.format),
    scenarios,
    pointsRaces: pointsRaces(settled.teams, base.format),
    gameOdds,
    paths: pathsFor(settled.teams, settled.remaining, base.format, gameOdds, base.gamePoints ?? null, base.spreadByWeek ?? null),
    points: live.points,
    fetchedAt: live.fetchedAt,
  };
}

/**
 * Playoff picture for the current season's regular season: seeds if it ended
 * now, simulated odds over the remaining schedule, and exact clinch /
 * elimination scenarios. Cached until the next week is scored (and at most
 * CACHE_CONFIG.playoffOdds seconds, so roster moves feed the projections).
 */

/**
 * Playoff picture for the current season's regular season: seeds if it ended
 * now, simulated odds over the remaining schedule, and exact clinch /
 * elimination scenarios. Cached until the next week is scored (and at most
 * CACHE_CONFIG.playoffOdds seconds, so roster moves feed the projections).
 */
export async function getPlayoffOdds(asked: Tiebreak = 'league'): Promise<PlayoffOddsResponse> {
  const { baseUrl } = SLEEPER_CONFIG;
  const leagueId = await currentLeagueId();
  const league = await fetchJson<SleeperLeague>(`${baseUrl}/league/${leagueId}`, CACHE_CONFIG.leagueData);
  const lastScored = league.settings?.last_scored_leg ?? 0;
  // A season without the league's own tiebreak is the same either way: one copy
  const tiebreak: Tiebreak = divisionRecordTiebreak(league.season) ? asked : 'league';
  const cached = unstable_cache(() => build(league, tiebreak), ['playoff-odds', CACHE_VERSION, tiebreak, league.league_id, String(lastScored)], {
    revalidate: CACHE_CONFIG.playoffOdds,
    tags: [FRESH_TAG],
  });
  const { runBase, ...base } = await cached();
  return {
    ...base,
    live: base.status === 'in_progress' ? await withLive(league, base, tiebreak) : null,
    run: runBase ? await playoffRun(league, runBase, tiebreak) : null,
  };
}
