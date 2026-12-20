/**
 * The week in progress's win-probability history (the Game flow chart until the week's
 * play-by-play replay is built, public/data/win-history), worked out on read from the shared log
 * of the NFL week that ffbrains' scheduled pings write to the same Redis database (lib/statsLog.ts):
 * the log's stat lines through the league's scoring and lineups give every starter's points at each
 * moment, the logged game states give the clock, and the Live tab's model gives the odds. Big plays
 * come from each starter's points moving, matched to his play in ESPN's play-by-play.
 *
 * This site only reads. The replay is checkpointed by the hour: where it stood at the end of each
 * finished hour is cached (for the lineup), so a request during games only replays the hour in
 * progress. Copied from ffbrains (web/lib/winReplay.ts); keep the two alike.
 */

import { unstable_cache } from 'next/cache';
import { allowedPoints, leaguePoints, liveWinOdds, type LiveGame, type LiveProjection } from '@/lib/analyze/live';
import { CACHE_CONFIG, SLEEPER_CONFIG } from '@/lib/config';
import { fetchGamePlays, gamePlays, scoreboard } from '@/lib/liveData';
import { allowedScoring, fetchJson, starterProjections } from '@/lib/liveProjections';
import { seasonSpread } from '@/lib/liveSave';
import { logHours, weekLog, type GameState, type LogEntry } from '@/lib/statsLog';
import type { SleeperLeague, SleeperMatchup } from '@/lib/types';
import { BIG_PLAYS_KEPT, biggestPlays, dropRetractions, liveMoments, roundOdds, type GamePlays, type LiveState, type PlayEvent, type WinHistory } from '@/lib/winHistory';
import { currentLeagueId } from '@/lib/currentLeague';

/** Seconds between the chart's points while games are on (the log has one entry per 30 at most) */
export const STEP_SECONDS = 60;
/** Bump when the replay's output or state changes, so cached checkpoints aren't reused */
const VERSION = 'v6'; // v6: a small gain doesn't take a touchdown's play (v5 could drop the touchdown)

const isTeam = (id: string) => /^[A-Z]{2,3}$/.test(id);
const tenth = (x: number) => Math.round(x * 10) / 10;
const startersOf = (m: SleeperMatchup) => (m.starters ?? []).filter((id) => id && id !== '0');

/** What the replay needs besides the log, fetched once (split out so tests can give their own) */
export interface ReplayInputs {
  matchups: SleeperMatchup[];
  /** Each team's game this week as the scoreboard has it now: its opponent, side and ESPN ID */
  games: Record<string, LiveGame>;
  projections: Record<string, LiveProjection>;
  spread: number;
  scoring: Record<string, number>;
  /** Each team's game's plays (for big plays), by team: the cached copy, which can be minutes old */
  plays: GamePlays;
  /** The same straight from ESPN, throwing if a game's don't come (for the checkpoints) */
  freshPlays?: () => Promise<GamePlays>;
  /**
   * A scored week: each starter's official points less what the log ends at (stat corrections, made
   * days after the games, and anything the live stats missed), spread over his game, so the chart
   * ends at the official scores
   */
  gaps?: Record<string, number>;
}

interface Series {
  a: number;
  b: number;
  odds: number[];
  scores: Array<[number, number]>;
  projected: Array<[number, number]>;
  sd: number[];
  events: PlayEvent[];
}

/** Where a replay stands after some of the log: plain data, so it can be cached and picked up again */
export interface ReplayState {
  /** The last entry applied (0 before any) */
  t: number;
  /** Starters' stat lines and points, and each defense's points allowed, so far */
  stats: Record<string, Record<string, number>>;
  points: Record<string, number>;
  allowed: Record<string, number>;
  states: Record<string, GameState>;
  /** What the big plays are measured from (null before the first entry) */
  moments: LiveState | null;
  lastSample: number;
  times: number[];
  series: Record<number, Series>;
}

export const emptyState = (): ReplayState => ({ t: 0, stats: {}, points: {}, allowed: {}, states: {}, moments: null, lastSample: -1e12, times: [], series: {} });

/**
 * The replay carried on through more of the log (entries after state.t). With end, the last entry
 * is always a point on the chart (the end of what's logged); without it, points only fall every
 * STEP_SECONDS, so carrying on from a checkpoint draws the same chart as one run.
 */
export function advance(from: ReplayState, entries: LogEntry[], inputs: ReplayInputs, end: boolean): ReplayState {
  const state: ReplayState = structuredClone(from);
  const { matchups, projections, spread, scoring } = inputs;
  const ptsAllowed = allowedScoring(scoring);
  const kickoffBaseline = allowedPoints(0, ptsAllowed);
  const pairs = new Map<number, SleeperMatchup[]>();
  for (const m of matchups) if (m.matchup_id) pairs.set(m.matchup_id, [...(pairs.get(m.matchup_id) ?? []), m]);
  const sides = [...pairs.entries()]
    .filter(([, ms]) => ms.length === 2)
    .map(([matchupId, [x, y]]) => ({ matchupId, a: startersOf(x), b: startersOf(y) }));
  const starterIds = new Set(sides.flatMap((s) => [...s.a, ...s.b]));
  const teamOf = (id: string) => projections[id]?.team ?? (isTeam(id) ? id : null);
  const nameOf = (id: string) => {
    const p = projections[id];
    return p ? (p.position === 'DEF' ? p.name : p.name.replace(/^(\S)\S*\s+(?=\S)/, '$1. ')) : id;
  };
  const { stats, points, allowed, states } = state;

  const gamesNow = (): Record<string, LiveGame> => {
    const out: Record<string, LiveGame> = {};
    for (const [team, g] of Object.entries(inputs.games)) {
      const s = states[team];
      const now = !s || s[0] === 0 ? 'pre' : s[0] === 1 ? 'in' : 'post';
      out[team] = {
        ...g,
        drive: undefined,
        state: now,
        remaining: now === 'pre' ? 1 : s![1],
        label: now === 'post' ? 'Final' : now === 'in' ? '' : g.label,
        ...(now === 'pre' ? { score: undefined, opponentScore: undefined } : { score: s![2], opponentScore: s![3] }),
      };
    }
    return out;
  };
  // Every starter's points and each matchup's odds now
  const gaps = inputs.gaps ?? {};
  const evaluate = () => {
    const games = gamesNow();
    // A gap comes in with the share of the player's game played
    const playedShare = (id: string) => {
      const g = games[teamOf(id) ?? ''];
      return !g || g.state === 'pre' ? 0 : g.state === 'post' ? 1 : Math.min(1, Math.max(0, 1 - g.remaining));
    };
    const atT = matchups.map((m) => {
      const ids = startersOf(m);
      const players_points = Object.fromEntries(ids.map((id) => [id, (points[id] ?? 0) + (gaps[id] ? gaps[id] * playedShare(id) : 0)]));
      return { ...m, players_points, points: Math.round(ids.reduce((t, id) => t + players_points[id], 0) * 100) / 100 };
    });
    const oddsOf = (ms: SleeperMatchup[]) => liveWinOdds(ms, projections, games, spread, { allowed: { ...allowed }, allowedScoring: ptsAllowed });
    return { games, atT, odds: oddsOf(atT), oddsOf };
  };
  const sample = (t: number, now: ReturnType<typeof evaluate>) => {
    state.lastSample = t;
    state.times.push(t);
    for (const o of now.odds) {
      const s = (state.series[o.matchupId] ??= { a: o.a.rosterId, b: o.b.rosterId, odds: [], scores: [], projected: [], sd: [], events: [] });
      // A matchup missing from earlier points starts where it first appears
      while (s.odds.length < state.times.length) {
        s.odds.push(roundOdds(o.aWinOdds));
        s.scores.push([tenth(o.a.score), tenth(o.b.score)]);
        s.projected.push([tenth(o.a.projected), tenth(o.b.projected)]);
        s.sd.push(tenth(o.sd));
      }
    }
  };

  const todo = entries.filter((e) => e.t > from.t);
  todo.forEach((entry, i) => {
    state.t = entry.t;
    for (const [id, changed] of Object.entries(entry.s ?? {})) {
      const defense = isTeam(id);
      // Only starters count, and every defense's points allowed (the model needs them)
      if (!starterIds.has(id) && !defense) continue;
      const line = (stats[id] ??= {});
      for (const [k, v] of Object.entries(changed)) {
        if (v === 0) delete line[k];
        else line[k] = v;
      }
      if (starterIds.has(id)) points[id] = leaguePoints(line, scoring);
      if (defense && line.gp) allowed[id] = line.pts_allow ?? 0;
    }
    Object.assign(states, entry.g ?? {});
    // A gain held for its play is looked at again every entry, as the live saves did, until it's found or given up
    const held = Object.keys(state.moments?.pending ?? {}).length > 0;
    const moved = held || Object.keys(entry.s ?? {}).some((id) => starterIds.has(id));
    const due = entry.t - state.lastSample >= STEP_SECONDS || (end && i === todo.length - 1);
    if (!moved && !due && state.moments) return;
    const now = evaluate();

    // Big plays: what each starter's points did since the entry before
    const pts: Record<string, number> = {};
    for (const m of now.atT) {
      for (const id of startersOf(m)) pts[id] = (m.players_points?.[id] ?? 0) - (isTeam(id) && now.games[id] && now.games[id].state !== 'pre' ? kickoffBaseline : 0);
    }
    if (!state.moments) {
      state.moments = { t: entry.t, pts, odds: Object.fromEntries(now.odds.map((o) => [o.matchupId, o.aWinOdds])), played: {} };
    } else if (moved) {
      const found = liveMoments(state.moments, { t: entry.t, pts }, sides, {
        nameOf,
        teamOf,
        plays: inputs.plays,
        oddsWithout: (taken) => {
          const adjusted = now.atT.map((m) => {
            const gone = startersOf(m).filter((id) => taken[id]);
            if (!gone.length) return m;
            const players_points = { ...m.players_points };
            for (const id of gone) players_points[id] = (players_points[id] ?? 0) - taken[id];
            return { ...m, players_points, points: (m.points ?? 0) - gone.reduce((s, id) => s + taken[id], 0) };
          });
          return Object.fromEntries(now.oddsOf(adjusted).map((o) => [o.matchupId, o.aWinOdds]));
        },
      });
      state.moments = found.state;
      for (const { matchupId, event } of found.events) {
        const s = (state.series[matchupId] ??= { a: 0, b: 0, odds: [], scores: [], projected: [], sd: [], events: [] });
        s.events.push(event);
      }
    }
    if (due) sample(entry.t, now);
  });
  // The end of what's logged is a point, even when it fell inside an earlier run
  if (end && state.t > state.lastSample && state.moments) sample(state.t, evaluate());
  return state;
}

/** The chart from a replay (null with too little to draw) */
export function history(season: string, week: number, state: ReplayState): WinHistory | null {
  if (state.times.length < 2) return null;
  return {
    season,
    week,
    times: state.times,
    matchups: Object.entries(state.series)
      .filter(([, s]) => s.odds.length)
      .map(([matchupId, s]) => ({
        matchupId: Number(matchupId),
        a: s.a,
        b: s.b,
        odds: s.odds,
        scores: s.scores,
        projected: s.projected,
        sd: s.sd,
        // Only moments with their play, the biggest kept
        events: biggestPlays(dropRetractions(s.events).filter((e) => e.desc), BIG_PLAYS_KEPT),
      })),
  };
}

/** The whole week in one run */
export function replay(season: string, week: number, log: LogEntry[], inputs: ReplayInputs): WinHistory | null {
  return history(season, week, advance(emptyState(), log, inputs, true));
}

/**
 * Each starter's official points less what the log's stats give him (only gaps of a hundredth or
 * more): the stat corrections Sleeper makes after a week, which the log, written while games are on,
 * never sees
 */
export function correctionGaps(log: LogEntry[], matchups: SleeperMatchup[], scoring: Record<string, number>): Record<string, number> {
  const ids = new Set(matchups.flatMap(startersOf));
  const lines: Record<string, Record<string, number>> = {};
  for (const e of log) {
    for (const [id, changed] of Object.entries(e.s ?? {})) {
      if (!ids.has(id)) continue;
      const line = (lines[id] ??= {});
      for (const [k, v] of Object.entries(changed)) {
        if (v === 0) delete line[k];
        else line[k] = v;
      }
    }
  }
  const gaps: Record<string, number> = {};
  for (const m of matchups) {
    for (const id of startersOf(m)) {
      const official = m.players_points?.[id];
      if (official === undefined) continue;
      const gap = Math.round((official - leaguePoints(lines[id] ?? {}, scoring)) * 100) / 100;
      if (Math.abs(gap) >= 0.01) gaps[id] = gap;
    }
  }
  return gaps;
}

/** What the replay needs for a league's week (null when Sleeper or the scoreboard didn't answer) */
async function inputsFor(league: SleeperLeague, week: number, injuries?: Record<string, string>): Promise<ReplayInputs | null> {
  const finished = week <= (league.settings?.last_scored_leg ?? 0);
  const { baseUrl } = SLEEPER_CONFIG;
  const scoring = league.scoring_settings ?? {};
  const [matchups, games, spread] = await Promise.all([
    fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${league.league_id}/matchups/${week}`, finished ? CACHE_CONFIG.completedWeek : 60),
    scoreboard(league.season, week, finished ? CACHE_CONFIG.completedWeek : 60),
    seasonSpread(baseUrl, league.league_id, week - 1),
  ]);
  if (!games || !matchups.length) return null;
  // Projections as they were before kickoff: the model works out each game's share left itself
  const pregame = Object.fromEntries(Object.entries(games).map(([team, g]) => [team, { ...g, state: 'pre', remaining: 1 } as LiveGame]));
  const projections = await starterProjections(league.season, week, week - 1, matchups, pregame, scoring, injuries).catch(() => null);
  if (!projections) return null;
  // Each starter's game's plays, for the big plays: a finished game's never change
  const teams = new Set(matchups.flatMap((m) => startersOf(m).map((id) => projections[id]?.team ?? (isTeam(id) ? id : null)).filter((x): x is string => !!x)));
  const plays = await playsFor(teams, games, false);
  return { matchups, games, projections, spread, scoring, plays, freshPlays: () => playsFor(teams, games, true) };
}

/**
 * These teams' games' plays, by team. fresh: straight from ESPN, throwing if a game's don't come;
 * otherwise cached (a copy past its time is served once more while it refreshes, so it can be
 * minutes old) and a game left without plays when ESPN didn't answer
 */
async function playsFor(teams: Set<string>, games: Record<string, LiveGame>, fresh: boolean): Promise<GamePlays> {
  const ids = [...new Set([...teams].map((t) => games[t]?.espnId).filter((x): x is string => !!x))];
  const fetched = new Map(
    await Promise.all(
      ids.map(async (id) => {
        if (fresh) return [id, await fetchGamePlays(id, false)] as const;
        const over = Object.values(games).some((g) => g.espnId === id && g.state === 'post');
        return [id, await gamePlays(id, over ? CACHE_CONFIG.completedWeek : 20)] as const;
      })
    )
  );
  const plays: GamePlays = {};
  for (const t of teams) {
    const g = games[t];
    const list = g?.espnId ? fetched.get(g.espnId) : undefined;
    if (list) plays[t] = { plays: list, teams: g.opponent ? [t, g.opponent] : [t] };
  }
  return plays;
}

/** ESPN's play-by-play didn't come for a checkpoint (so it isn't cached) */
class PlaysUnavailable extends Error {
  constructor(cause: unknown) {
    super('Play-by-play unavailable', { cause });
  }
}

/** A league's week, replayed from the shared log (null without a log; throws without the inputs) */
export async function replayWeek(league: SleeperLeague, week: number): Promise<WinHistory | null> {
  const { finished, open } = await logHours(league.season, week);
  if (!finished.length && !open.length) return null;
  const inputs = await inputsFor(league, week);
  // Not "nothing logged": an error, so the route doesn't cache it
  if (!inputs) throw new Error('Replay inputs unavailable (Sleeper or the scoreboard)');
  // A scored week ends at the official points, stat corrections included (Sleeper's matchups carry
  // them; the route caches a scored week for a day, so a correction shows within one)
  if (week <= (league.settings?.last_scored_leg ?? 0)) {
    inputs.gaps = correctionGaps(await weekLog(league.season, week, [...finished, ...open]), inputs.matchups, inputs.scoring);
  }
  // Checkpoints belong to a lineup and its corrections: either changing replays the week from the start
  const lineup = inputs.matchups.map((m) => `${m.roster_id}:${startersOf(m).join(',')}`).join('|');
  const corrections = Object.entries(inputs.gaps ?? {}).map(([id, g]) => `${id}:${g}`).join(',');

  // Where the replay stood at the end of each finished hour, each built on the one before and cached
  // for a day: from the play-by-play fetched fresh, since with a stale or missing copy the hour's
  // big plays would be gone for the day (2026-12-20: a Sunday's first hour had none). When ESPN
  // doesn't answer, the hour is replayed from the cached copy for this request only
  let fresh: Promise<GamePlays> | undefined;
  const checkpointInputs = async (): Promise<ReplayInputs> => {
    try {
      return { ...inputs, plays: await (fresh ??= inputs.freshPlays ? inputs.freshPlays() : Promise.resolve(inputs.plays)) };
    } catch (error) {
      throw new PlaysUnavailable(error);
    }
  };
  const through = async (k: number): Promise<ReplayState> => {
    if (k < 0) return emptyState();
    const build = async (exact: ReplayInputs) => {
      const [before, entries] = await Promise.all([through(k - 1), weekLog(league.season, week, [finished[k]])]);
      return advance(before, entries, exact, false);
    };
    try {
      return await unstable_cache(
        async () => build(await checkpointInputs()),
        ['win-replay', VERSION, league.league_id, league.season, String(week), String(finished[k]), lineup, corrections],
        { revalidate: CACHE_CONFIG.completedWeek }
      )();
    } catch (error) {
      if (!(error instanceof PlaysUnavailable)) throw error;
      return build(inputs);
    }
  };
  const settled = await through(finished.length - 1);
  const rest = open.length ? await weekLog(league.season, week, open) : [];
  return history(league.season, week, advance(settled, rest, inputs, true));
}

/** This league's week from the shared log, in the chart's shape (null for another season or without a log) */
export async function replayHistory(season: string, week: number): Promise<WinHistory | null> {
  const league = await fetchJson<SleeperLeague>(`${SLEEPER_CONFIG.baseUrl}/league/${(await currentLeagueId())}`, 60);
  if (league.season !== season) return null;
  return replayWeek(league, week);
}
