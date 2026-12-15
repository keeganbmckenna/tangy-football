/**
 * How each team's odds moved through a season: the playoff-odds model re-run as of the draft
 * and after every completed regular-season week, with only what was known then.
 *
 * Each checkpoint uses that time's rosters (the drafted rosters, then each week's), records and
 * weekly scores so far, each player's season production so far, and the projections published
 * for the next week, carried forward to later weeks with each NFL team's byes (as the model was
 * backtested and as the trade grades are made); a player out that week counts from the week he's
 * projected back (lib/oddsData.ts carriedValues). Injury statuses from back then aren't kept, so
 * past checkpoints don't discount injured players. The latest checkpoint is the week still to be
 * played: it uses the Playoffs tab's values (injury discount included), so the chart ends where
 * the tab's odds are.
 */

import { rostersUrl } from '@/lib/sleeper';
import { SLEEPER_CONFIG, CACHE_CONFIG } from '@/lib/config';
import type { SleeperLeague, SleeperMatchup, SleeperRoster } from '@/lib/types';
import {
  cumulativeProduction,
  fetchJson,
  playoffFormat,
  playedIn,
  teamsPlaying,
  valuesAsOf,
  weekProjections,
  type ProjectedPlayer,
} from '@/lib/oddsData';
import {
  bestLineupPoints,
  fittedStrength,
  simulatePlayoffOdds,
  teamStrength,
  type OddsTeam,
} from '@/lib/analyze/playoffOdds';
import { gamesFrom, record } from '@/lib/tradeHistory';
import { bracketAsOf, playoffRoundWeeks, simulatePlayoffRun, type BracketKind } from '@/lib/analyze/playoffRun';
import { rankTau, toiletSeeds, seedTeams } from '@/lib/analyze/playoffOdds';
import type { SleeperBracketMatchup } from '@/lib/types';

/** Fewer runs than the live odds: a season has up to 15 checkpoints (±1 point at 10,000) */
const HISTORY_SIMS = 10000;

/** The outcomes the chart can show, per team */
export interface OddsSnapshot {
  playoffs: number;
  division: number;
  bye: number;
  champion: number | null;
  lastPlace: number | null;
  toiletBye: number | null;
}

export interface OddsCheckpoint {
  /** Weeks completed: 0 is right after the draft; past the regular season, playoff weeks (title and last-place odds only move) */
  week: number;
  /** rosterId -> odds */
  odds: Record<number, OddsSnapshot>;
  /** rosterId -> the model's expected weekly score then (power rankings); missing in older files */
  strength?: Record<number, number>;
}

/** /api/odds-history/{season} */
export interface OddsHistoryResponse {
  season: string;
  /** Regular-season length, so the chart's axis covers the whole season */
  regularSeasonEnd: number;
  /** The playoffs' last week (checkpoints after regularSeasonEnd are playoff weeks); missing in older files */
  lastPlayoffWeek?: number;
  hasDivisions: boolean;
  hasToiletBowl: boolean;
  complete: boolean;
  checkpoints: OddsCheckpoint[];
  generatedAt: string;
}

export async function buildOddsHistory(league: SleeperLeague): Promise<OddsHistoryResponse> {
  const { baseUrl } = SLEEPER_CONFIG;
  const id = league.league_id;
  const settings = league.settings ?? {};
  const playoffWeekStart = settings.playoff_week_start ?? 15;
  const regularSeasonEnd = playoffWeekStart - 1;
  const lastScoredWeek = Math.min(settings.last_scored_leg ?? 0, regularSeasonEnd);
  const complete = lastScoredWeek >= regularSeasonEnd;
  const format = playoffFormat(league);
  const weeks = Array.from({ length: regularSeasonEnd }, (_, i) => i + 1);
  const revalidate = (w: number) => (w <= lastScoredWeek ? CACHE_CONFIG.completedWeek : CACHE_CONFIG.leagueData);

  const [matchupList, rosters, picks, schedule] = await Promise.all([
    Promise.all(weeks.map((w) => fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${id}/matchups/${w}`, revalidate(w)))),
    fetchJson<SleeperRoster[]>(rostersUrl(baseUrl, league), CACHE_CONFIG.leagueData),
    league.draft_id
      ? fetchJson<Array<{ player_id: string; roster_id: number }>>(`${baseUrl}/draft/${league.draft_id}/picks`, CACHE_CONFIG.completedWeek).catch(() => [])
      : Promise.resolve([] as Array<{ player_id: string; roster_id: number }>),
    teamsPlaying(league.season),
  ]);
  const matchups: Record<number, SleeperMatchup[]> = Object.fromEntries(weeks.map((w, i) => [w, matchupList[i]]));
  const division = new Map(rosters.map((r) => [r.roster_id, format.hasDivisions ? r.settings.division ?? 0 : 0]));

  // Sleeper only sets the losers bracket's id once the playoffs start (2026: not even then), so
  // without it the season goes by last season's
  const previous = !league.loser_bracket_id && league.previous_league_id
    ? await fetchJson<SleeperLeague>(`${baseUrl}/league/${league.previous_league_id}`, CACHE_CONFIG.completedWeek).catch(() => null)
    : null;
  const hasToiletBowl = !!league.loser_bracket_id || !!previous?.loser_bracket_id;

  // Checkpoints: the draft (0 weeks played), then after each completed regular-season week
  const checkpointWeeks = Array.from({ length: lastScoredWeek + 1 }, (_, k) => k);
  // Each checkpoint's projections are for the next week (later weeks' too, for when a player out then is back)
  const projectionCache = new Map<number, Promise<Record<string, ProjectedPlayer> | null>>();
  const projectionsFor = (w: number) => {
    if (!projectionCache.has(w)) projectionCache.set(w, weekProjections(league.season, w));
    return projectionCache.get(w)!;
  };
  const [projectionList, weeklyStats] = await Promise.all([
    Promise.all(checkpointWeeks.map((k) => projectionsFor(Math.min(k + 1, regularSeasonEnd)))),
    Promise.all(
      Array.from({ length: lastScoredWeek }, (_, i) =>
        fetchJson<Record<string, { pts_half_ppr?: number; gp?: number }>>(`${baseUrl}/stats/nfl/regular/${league.season}/${i + 1}`, false).catch(
          () => ({}) as Record<string, { pts_half_ppr?: number; gp?: number }>
        )
      )
    ),
  ]);

  // Rosters at each checkpoint: the drafted rosters, then the rosters each next week was played with
  const drafted = new Map<number, string[]>();
  for (const p of picks) if (p.roster_id != null && p.player_id) drafted.set(p.roster_id, [...(drafted.get(p.roster_id) ?? []), p.player_id]);
  const rostersAt = (k: number) =>
    new Map(
      rosters.map((r) => {
        if (k === 0 && drafted.size) return [r.roster_id, drafted.get(r.roster_id) ?? []];
        const next = matchups[Math.min(k + 1, regularSeasonEnd)]?.find((m) => m.roster_id === r.roster_id)?.players;
        return [r.roster_id, next?.length ? next : r.players ?? []];
      })
    );
  const rosterPositions = league.roster_positions ?? [];

  const checkpoints: OddsCheckpoint[] = [];
  // The model as the regular season ended: what the playoff weeks' checkpoints play out with
  let endModel: { meanByWeek: Record<number, Record<number, number>>; spread: number } | null = null;
  for (const k of checkpointWeeks) {
    const proj = projectionList[k];
    if (!proj) continue;
    const remaining = gamesFrom(matchups, k + 1, regularSeasonEnd);
    const regularWeeks = [...new Set(remaining.map((g) => g.week))];
    const strengthWeeks = [...regularWeeks, playoffWeekStart, playoffWeekStart + 1, playoffWeekStart + 2];
    const production = cumulativeProduction(weeklyStats.slice(0, k));
    // Player values as known then (lib/oddsData.ts valuesAsOf): the latest checkpoint exactly as the
    // Playoffs tab has them now, earlier ones by that week's projections carried forward
    const projWeek = Math.min(k + 1, regularSeasonEnd);
    const byWeek = Object.fromEntries(await Promise.all([...new Set([projWeek, ...strengthWeeks])].map(async (w) => [w, w === projWeek ? proj : await projectionsFor(w)] as const)));
    const vals = valuesAsOf(projWeek, byWeek, strengthWeeks, production, schedule, lastScoredWeek, playedIn(matchups[lastScoredWeek + 1]));
    const roster = rostersAt(k);
    const lineups: Record<number, Record<number, number>> = {};
    for (const w of strengthWeeks) {
      const v = vals[w] ?? {};
      lineups[w] = Object.fromEntries(rosters.map((r) => [r.roster_id, bestLineupPoints(roster.get(r.roster_id) ?? [], v, rosterPositions)]));
    }
    const teams: OddsTeam[] = rosters.map((r) => {
      const rec = record(matchups, r.roster_id, k, division);
      return { rosterId: r.roster_id, teamName: '', username: '', division: division.get(r.roster_id) ?? 0, ...rec };
    });
    const weeklyScores = Object.fromEntries(rosters.map((r) => [r.roster_id, record(matchups, r.roster_id, k).scores]));
    // With the regular season over, the lineups averaged over the playoff weeks (as the live playoffs' odds)
    const lineupWeeks = regularWeeks.length ? regularWeeks : strengthWeeks;
    const fitted = fittedStrength(weeklyScores, strengthWeeks, lineupWeeks, lineups, k + 1);
    const { meanByWeek, spread } = fitted ?? teamStrength(weeklyScores, strengthWeeks, lineups);
    if (k === regularSeasonEnd) endModel = { meanByWeek, spread };
    const result = simulatePlayoffOdds(
      teams, remaining, format, meanByWeek, spread, HISTORY_SIMS, 2026, playoffWeekStart, hasToiletBowl, fitted?.teamSpread ?? 0
    );
    const firstWeek = meanByWeek[strengthWeeks[0]] ?? {};
    checkpoints.push({
      week: k,
      strength: Object.fromEntries(rosters.map((r) => [r.roster_id, Math.round((firstWeek[r.roster_id] ?? 0) * 100) / 100])),
      odds: Object.fromEntries(
        Object.values(result.teams).map((o) => [
          o.rosterId,
          { playoffs: o.playoffs, division: o.division, bye: o.bye, champion: o.champion, lastPlace: o.lastPlace, toiletBye: o.toiletBye },
        ])
      ),
    });
  }

  // The playoffs: after each playoff week scored, the brackets as they stood then, played out
  const roundType = settings.playoff_round_type ?? 0;
  const [winners, losers] = complete
    ? await Promise.all(
        (['winners_bracket', 'losers_bracket'] as const).map((b) =>
          fetchJson<SleeperBracketMatchup[]>(`${baseUrl}/league/${id}/${b}`, CACHE_CONFIG.leagueData).catch(() => null)
        )
      )
    : [null, null];
  const finalRound = (list: SleeperBracketMatchup[] | null) => Math.max(0, ...(list ?? []).map((g) => g.r));
  const roundWeeksOf = (b: BracketKind) => (r: number) =>
    playoffRoundWeeks(playoffWeekStart, roundType, r, finalRound(b === 'winners' ? winners : losers));
  const lastPlayoffWeek = winners?.length
    ? Math.max(...[...winners, ...(losers ?? [])].map((g) => roundWeeksOf(winners.includes(g) ? 'winners' : 'losers')(g.r)).flat())
    : regularSeasonEnd;
  const playoffScored = Math.min(settings.last_scored_leg ?? 0, lastPlayoffWeek);
  const last = checkpoints[checkpoints.length - 1];
  if (complete && winners?.length && endModel && last?.week === regularSeasonEnd && playoffScored >= playoffWeekStart) {
    const playoffWeeks = Array.from({ length: playoffScored - playoffWeekStart + 1 }, (_, i) => playoffWeekStart + i);
    const weekPoints = await Promise.all(
      playoffWeeks.map((w) => fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${id}/matchups/${w}`, CACHE_CONFIG.completedWeek).catch(() => []))
    );
    const points = Object.fromEntries(playoffWeeks.map((w, i) => [w, Object.fromEntries(weekPoints[i].map((m) => [m.roster_id, m.points ?? 0]))]));
    // Seeds from the final standings (tiebreaks)
    const finalTeams: OddsTeam[] = rosters.map((r) => ({
      rosterId: r.roster_id,
      teamName: '',
      username: '',
      division: division.get(r.roster_id) ?? 0,
      ...record(matchups, r.roster_id, regularSeasonEnd, division),
    }));
    const { seeds } = seedTeams(finalTeams, format);
    const toiletBowl = hasToiletBowl && (settings.playoff_type ?? 0) === 0;
    const losersSeeds = toiletBowl ? toiletSeeds(finalTeams, seeds) : [...toiletSeeds(finalTeams, seeds)].reverse();
    const model = endModel;
    for (const k of playoffWeeks) {
      const run = simulatePlayoffRun({
        winners: bracketAsOf(winners, k, roundWeeksOf('winners')),
        losers: losers?.length ? bracketAsOf(losers, k, roundWeeksOf('losers')) : null,
        toiletBowl,
        seeds: {
          winners: Object.fromEntries(seeds.map((r, i) => [r, i + 1])),
          losers: Object.fromEntries(losersSeeds.map((r, i) => [r, i + 1])),
        },
        roundWeeks: (b, r) => roundWeeksOf(b)(r),
        points,
        lastScoredWeek: k,
        week: k + 1,
        model: (w) => (model.meanByWeek[w] ? { mean: (rid) => model.meanByWeek[w][rid] ?? 0, sd: model.spread } : null),
        tau: rankTau(k + 1),
        sims: HISTORY_SIMS,
      });
      const first = new Map(run.teams.map((t) => [`${t.bracket}:${t.rosterId}`, t.first]));
      checkpoints.push({
        week: k,
        odds: Object.fromEntries(
          Object.entries(last.odds).map(([rid, o]) => [
            rid,
            {
              ...o,
              champion: o.champion === null ? null : first.get(`winners:${rid}`) ?? 0,
              lastPlace: o.lastPlace === null ? null : toiletBowl ? first.get(`losers:${rid}`) ?? 0 : null,
            },
          ])
        ),
      });
    }
  }

  return {
    season: league.season,
    regularSeasonEnd,
    lastPlayoffWeek,
    hasDivisions: format.hasDivisions,
    hasToiletBowl,
    complete,
    checkpoints,
    generatedAt: new Date().toISOString(),
  };
}
