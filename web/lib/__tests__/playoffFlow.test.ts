import { describe, expect, it } from 'vitest';
import { FLOW_STEP_SECONDS, flowPoints, playoffFlow, teamsBefore } from '../playoffFlow';
import type { OddsTeam, PlayoffFormat, RemainingGame } from '../analyze/playoffOdds';
import type { SleeperMatchup, SleeperRoster } from '../types';
import type { WinHistory } from '../winHistory';

const format: PlayoffFormat = { playoffTeams: 2, hasDivisions: false, byes: 0 };
const team = (rosterId: number, wins: number, pointsFor: number): OddsTeam => ({ rosterId, teamName: '', username: '', division: 0, wins, losses: 2 - wins, ties: 0, pointsFor });
// Two spots: 1 is in at 2-0 whatever happens; 2 (1-1) and 3 (1-1) are both at stake; 4 (0-2) is out
const teams = [team(1, 2, 300), team(2, 1, 200), team(3, 1, 210), team(4, 0, 100)];
const remaining: RemainingGame[] = [
  { week: 3, a: 1, b: 4 },
  { week: 3, a: 2, b: 3 },
];
const T0 = 1_000_000;

/** A week's replay: game 2 v 3 swings from even to 2 sure to win; 1 v 4 stays 1's */
function history(n: number): WinHistory {
  const times = Array.from({ length: n }, (_, i) => T0 + i * 60);
  const odds = times.map((_, i) => (i === n - 1 ? 1 : 0.5 + (0.45 * i) / (n - 1)));
  return {
    season: '2026',
    week: 3,
    times,
    matchups: [
      { matchupId: 1, a: 1, b: 4, odds: times.map(() => 0.9), scores: times.map(() => [0, 0] as [number, number]), projected: times.map(() => [120, 90] as [number, number]), sd: times.map(() => 25) },
      { matchupId: 2, a: 2, b: 3, odds, scores: times.map(() => [0, 0] as [number, number]), projected: times.map(() => [110, 100] as [number, number]), sd: times.map(() => 25) },
    ],
  };
}

describe('playoffFlow', () => {
  it('picks a point every few minutes of game time, and the last', () => {
    const times = Array.from({ length: 10 }, (_, i) => T0 + i * 60);
    const picked = flowPoints(times).map((i) => times[i]);
    expect(picked[0]).toBe(T0);
    expect(picked[picked.length - 1]).toBe(times[9]);
    expect(picked.slice(1, -1).every((t, i) => t - picked[i] >= FLOW_STEP_SECONDS)).toBe(true);
  });

  it('draws only the teams in doubt, following their game to the end', () => {
    const flow = playoffFlow(teams, remaining, format, history(31))!;
    expect(flow.teams.map((t) => t.rosterId).sort()).toEqual([2, 3]);
    const two = flow.teams.find((t) => t.rosterId === 2)!.playoffs;
    expect(two[0]).toBeGreaterThan(0.3);
    expect(two[0]).toBeLessThan(0.7);
    // Won: in for sure
    expect(two[two.length - 1]).toBe(1);
    expect(flow.teams.find((t) => t.rosterId === 3)!.playoffs.at(-1)).toBe(0);
  });

  it('draws nothing without the spreads (a replay saved before them) or with nothing in doubt', () => {
    const h = history(31);
    expect(playoffFlow(teams, remaining, format, { ...h, matchups: h.matchups.map((m) => ({ ...m, sd: undefined })) })).toBeNull();
    const settled = { ...h, matchups: h.matchups.map((m) => ({ ...m, odds: m.odds.map(() => 1) })) };
    expect(playoffFlow(teams, remaining, format, settled)).toBeNull();
  });

  it('builds the standings before the week from its matchups', () => {
    const m = (roster_id: number, matchup_id: number, points: number) => ({ roster_id, matchup_id, points }) as SleeperMatchup;
    const rosters = [1, 2].map((roster_id) => ({ roster_id, settings: {} }) as SleeperRoster);
    const matchups = { 1: [m(1, 1, 100), m(2, 1, 90)], 2: [m(1, 1, 50), m(2, 1, 60)] };
    const before = teamsBefore(rosters, matchups, 2, format);
    expect(before.find((t) => t.rosterId === 1)).toMatchObject({ wins: 1, losses: 0, pointsFor: 100 });
  });
});
