import { describe, expect, it } from 'vitest';
import { buildPostseasonBrackets } from '../analyze/brackets';
import { getLeagueSettings } from '../leagueSettings';
import type { LeagueData, SleeperBracketMatchup, SleeperMatchup, SleeperRoster } from '../types';

// Eight teams; week 15 is round 1 of both brackets. Sleeper hasn't set w or l yet
const roster = (id: number): SleeperRoster =>
  ({ roster_id: id, owner_id: `u${id}`, settings: { wins: 14 - id, losses: id, ties: 0, fpts: 1500 - id * 10, fpts_decimal: 0, fpts_against: 1400 }, players: [], starters: [] }) as unknown as SleeperRoster;
const m = (roster_id: number, matchup_id: number, points: number): SleeperMatchup => ({ roster_id, matchup_id, points }) as SleeperMatchup;
const winners: SleeperBracketMatchup[] = [
  { r: 1, m: 1, t1: 3, t2: 4, w: null, l: null },
  { r: 2, m: 2, t1: 1, t2: null, t2_from: { w: 1 }, w: null, l: null },
  { r: 2, m: 3, t1: 2, t2: null, t2_from: { l: 1 }, w: null, l: null, p: 3 },
] as SleeperBracketMatchup[];
const losers: SleeperBracketMatchup[] = [
  { r: 1, m: 1, t1: 5, t2: 6, w: null, l: null },
  { r: 2, m: 2, t1: 8, t2: null, t2_from: { w: 1 }, w: null, l: null },
] as SleeperBracketMatchup[];
const data = (lastScoredWeek: number): LeagueData =>
  ({
    league: { season: '2026', loser_bracket_id: 1, settings: { playoff_teams: 4, divisions: 0, playoff_week_start: 15, num_teams: 8 } },
    users: [],
    rosters: Array.from({ length: 8 }, (_, i) => roster(i + 1)),
    matchups: { 15: [m(3, 1, 40), m(4, 1, 0), m(5, 2, 30), m(6, 2, 10)] },
    userMap: {},
    rosterToUserMap: {},
    lastScoredWeek,
    availableSeasons: ['2026'],
    winnersBracket: winners,
    losersBracket: losers,
  }) as unknown as LeagueData;

const round2 = (d: LeagueData) => {
  const b = buildPostseasonBrackets(d, getLeagueSettings(d.league))!;
  const teams = (g: { team1: { rosterId: number | null }; team2: { rosterId: number | null } }) => [g.team1.rosterId, g.team2.rosterId];
  return {
    winners: teams(b.winnersRounds[1].games[0]),
    third: teams(b.winnersPlacements[0]),
    toilet: teams(b.losersRounds[1].games[0]),
    leader: b.winnersRounds[0].games[0].team1.isWinner,
  };
};

describe('brackets while a round is being played', () => {
  it("advance nobody on live scores before Sleeper's week is scored", () => {
    const r = round2(data(14));
    expect(r.winners).toEqual([1, null]);
    expect(r.third).toEqual([2, null]);
    expect(r.toilet).toEqual([8, null]);
    expect(r.leader).toBe(false);
  });

  it('advance from the final scores once the week is scored: the lower score in the toilet bowl', () => {
    const r = round2(data(15));
    expect(r.winners).toEqual([1, 3]);
    expect(r.third).toEqual([2, 4]);
    expect(r.toilet).toEqual([8, 6]);
    expect(r.leader).toBe(true);
  });
});
