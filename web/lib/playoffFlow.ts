/**
 * The final regular-season week's playoff odds as its games were played: the Game flow replay
 * (lib/winReplay.ts) gives every matchup's live odds, projected finals and spread through the
 * week, and at points through it the playoff odds are run again from the standings before the
 * week, with this week's games at their odds then. Only this week's games are left, so the
 * playoff odds depend on nothing else (the strength model only plays out the brackets, which this
 * leaves out); that also means the chart can be rebuilt after the week is scored.
 */

import { createHash } from 'node:crypto';
import { unstable_cache } from 'next/cache';
import { CACHE_CONFIG, SLEEPER_CONFIG, divisionRecordTiebreak, type Tiebreak } from '@/lib/config';
import { currentLeagueId } from '@/lib/currentLeague';
import { fetchJson } from '@/lib/liveProjections';
import { playoffFormat } from '@/lib/oddsData';
import { rostersUrl } from '@/lib/sleeper';
import { gamesFrom, record } from '@/lib/tradeHistory';
import { replayWeek } from '@/lib/winReplay';
import type { WinHistory } from '@/lib/winHistory';
import type { SleeperLeague, SleeperMatchup, SleeperRoster } from '@/lib/types';
import {
  playoffScenarios,
  simulatePlayoffOdds,
  withFinishedLive,
  withinScenarios,
  type LiveGameOdds,
  type OddsTeam,
  type PlayoffFormat,
  type RemainingGame,
} from '@/lib/analyze/playoffOdds';

export interface PlayoffFlow {
  season: string;
  week: number;
  /** Unix seconds: only game time, every few minutes, and the end of what's logged */
  times: number[];
  /** Teams whose chance moved off a sure thing at some point (the rest were in or out all week) */
  teams: Array<{ rosterId: number; playoffs: number[] }>;
}

/** Bump when the odds at a point change, so cached hours aren't reused */
const FLOW_VERSION = 'v1';
/** Runs per point: the same seed at every point, so the lines only move when the games do */
export const FLOW_SIMS = 4000;
/** Seconds between the chart's points (the replay has one a minute) */
export const FLOW_STEP_SECONDS = 180;
/** A team is drawn if its chance was ever between these (anything else was settled all week) */
export const FLOW_UNSETTLED = [0.02, 0.98] as const;

/** The standings before a week: records, points and division records through the week before */
export function teamsBefore(rosters: SleeperRoster[], matchups: Record<number, SleeperMatchup[]>, week: number, format: PlayoffFormat): OddsTeam[] {
  const division = new Map(rosters.map((r) => [r.roster_id, format.hasDivisions ? r.settings.division ?? 0 : 0]));
  return rosters.map((r) => {
    const { wins, losses, ties, pointsFor, divWins, divLosses, divTies } = record(matchups, r.roster_id, week - 1, division);
    return {
      rosterId: r.roster_id,
      teamName: '',
      username: '',
      division: division.get(r.roster_id) ?? 0,
      wins,
      losses,
      ties,
      pointsFor,
      ...(format.hasDivisions ? { divWins, divLosses, divTies } : {}),
    };
  });
}

/** Which of the replay's points to run: every FLOW_STEP_SECONDS of game time, and the last */
export function flowPoints(times: number[]): number[] {
  const picked: number[] = [];
  let last = -Infinity;
  times.forEach((t, i) => {
    if (i === times.length - 1 || t - last >= FLOW_STEP_SECONDS) {
      picked.push(i);
      last = t;
    }
  });
  return picked;
}

/** Each chosen point's games at their live odds then (null if a point lacks a game's spread: a replay saved before they were) */
export function flowGames(history: WinHistory, remaining: RemainingGame[]): Array<{ t: number; live: LiveGameOdds[] }> | null {
  const { week } = history;
  const out: Array<{ t: number; live: LiveGameOdds[] }> = [];
  for (const i of flowPoints(history.times)) {
    const live: LiveGameOdds[] = history.matchups.flatMap((m) => {
      const proj = m.projected?.[i];
      const sd = m.sd?.[i];
      return proj && sd !== undefined ? [{ week, a: m.a, b: m.b, aMean: proj[0], bMean: proj[1], sd, aWins: m.odds[i] }] : [];
    });
    if (live.length < remaining.length) return null;
    out.push({ t: history.times[i], live });
  }
  return out;
}

/** Each team's playoff chance at each point (rosterId -> chances, in point order) */
export function flowOdds(teams: OddsTeam[], remaining: RemainingGame[], format: PlayoffFormat, points: Array<{ live: LiveGameOdds[] }>): Record<number, number[]> {
  const out: Record<number, number[]> = Object.fromEntries(teams.map((t) => [t.rosterId, [] as number[]]));
  for (const { live } of points) {
    const week = live[0]?.week ?? 0;
    const settled = withFinishedLive(teams, remaining, live, week);
    const odds = withinScenarios(
      simulatePlayoffOdds(teams, remaining, format, {}, 0, FLOW_SIMS, 2026, undefined, false, 0, undefined, live),
      playoffScenarios(settled.teams, settled.remaining, format)
    );
    for (const t of teams) out[t.rosterId].push(Math.round((odds.teams[t.rosterId]?.playoffs ?? 0) * 1000) / 1000);
  }
  return out;
}

/** The chart from each point's odds: only the teams whose chance was ever in doubt (null if none, or too few points) */
export function flowChart(season: string, week: number, times: number[], odds: Record<number, number[]>): PlayoffFlow | null {
  const unsettled = Object.entries(odds).filter(([, list]) => list.some((p) => p > FLOW_UNSETTLED[0] && p < FLOW_UNSETTLED[1]));
  if (!unsettled.length || times.length < 2) return null;
  return { season, week, times, teams: unsettled.map(([id, playoffs]) => ({ rosterId: Number(id), playoffs })) };
}

/** The playoff odds at each point of a week's replay, in one run (null when it can't be drawn) */
export function playoffFlow(teams: OddsTeam[], remaining: RemainingGame[], format: PlayoffFormat, history: WinHistory): PlayoffFlow | null {
  if (!remaining.length || remaining.some((g) => g.week !== history.week)) return null;
  const points = flowGames(history, remaining);
  if (!points) return null;
  return flowChart(history.season, history.week, points.map((p) => p.t), flowOdds(teams, remaining, format, points));
}

/**
 * This league's final regular-season week as it was played (null for another season, before the
 * week kicks off, without a log, or with nothing in doubt)
 */
export async function playoffFlowFor(season: string, asked: Tiebreak = 'league'): Promise<PlayoffFlow | null> {
  const { baseUrl } = SLEEPER_CONFIG;
  const league = await fetchJson<SleeperLeague>(`${baseUrl}/league/${await currentLeagueId()}`, 60);
  if (league.season !== season) return null;
  const week = (league.settings?.playoff_week_start ?? 15) - 1;
  const lastScored = league.settings?.last_scored_leg ?? 0;
  const leg = league.settings?.leg ?? 0;
  // Not yet the final week
  if (Math.max(leg, lastScored) < week) return null;
  const history = await replayWeek(league, week);
  if (!history) return null;
  const tiebreak: Tiebreak = divisionRecordTiebreak(league.season) ? asked : 'league';
  const format = playoffFormat(league, tiebreak);
  const weeks = Array.from({ length: week }, (_, i) => i + 1);
  const [rosters, list] = await Promise.all([
    fetchJson<SleeperRoster[]>(rostersUrl(baseUrl, league), CACHE_CONFIG.leagueData),
    Promise.all(weeks.map((w) => fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${league.league_id}/matchups/${w}`, w < week ? CACHE_CONFIG.completedWeek : 60))),
  ]);
  const matchups: Record<number, SleeperMatchup[]> = Object.fromEntries(weeks.map((w, i) => [w, list[i]]));
  const teams = teamsBefore(rosters, matchups, week, format);
  const remaining = gamesFrom(matchups, week, week);
  if (!remaining.length) return null;
  const points = flowGames(history, remaining);
  if (!points) return null;
  // Run by the hour, each hour cached by what goes into it: a finished hour's never changes, so a
  // request during games only runs the hour in progress
  const hours = new Map<number, typeof points>();
  for (const p of points) hours.set(Math.floor(p.t / 3600), [...(hours.get(Math.floor(p.t / 3600)) ?? []), p]);
  const runs = await Promise.all(
    [...hours.values()].map((group) => {
      const key = createHash('sha1').update(JSON.stringify([teams, remaining, format, group])).digest('hex');
      return unstable_cache(async () => flowOdds(teams, remaining, format, group), ['playoff-flow', FLOW_VERSION, key], { revalidate: CACHE_CONFIG.completedWeek })();
    })
  );
  const odds: Record<number, number[]> = Object.fromEntries(teams.map((t) => [t.rosterId, runs.flatMap((r) => r[t.rosterId] ?? [])]));
  return flowChart(league.season, week, points.map((p) => p.t), odds);
}
