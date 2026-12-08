import { describe, expect, it } from 'vitest';
import {
  likeliestPaths,
  playoffScenarios,
  pointsRaces,
  seedTeams,
  simulatePlayoffOdds,
  withFinishedLive,
  type OddsTeam,
  type PlayoffFormat,
  type RemainingGame,
} from '../analyze/playoffOdds';
import { calculateDivisionStandings, calculateWildCardStandings } from '../analyze/playoffs';
import { scenarioStandings } from '../analyze/scenarioStandings';
import { divisionRecordTiebreak, LEAGUE_RULES } from '../config';
import type { TeamStats } from '../types';

/**
 * The league's own division tiebreak (lib/config.ts LEAGUE_RULES): a tie on record for a division
 * goes to division record, then points for; wild cards still go to points for.
 */

const team = (rosterId: number, division: number, wins: number, losses: number, pointsFor: number, divWins = 0, divLosses = 0): OddsTeam => ({
  rosterId, teamName: `T${rosterId}`, username: `u${rosterId}`, division, wins, losses, ties: 0, pointsFor, divWins, divLosses, divTies: 0,
});

const SLEEPER: PlayoffFormat = { playoffTeams: 3, hasDivisions: true, byes: 1 };
const LEAGUE: PlayoffFormat = { ...SLEEPER, divisionRecordTiebreak: true };

// Like 2025's division 3 going into week 14: 2 is a game up with the better division record, 1 has
// more points, and they play: 1 winning leaves them level at 8-6
const before = [team(1, 1, 7, 6, 1600, 1, 4), team(2, 1, 8, 5, 1500, 4, 1), team(3, 2, 10, 3, 1700, 4, 1), team(4, 2, 2, 11, 1200, 1, 4)];
const week14: RemainingGame[] = [
  { week: 14, a: 1, b: 2 },
  { week: 14, a: 3, b: 4 },
];

describe('the switch', () => {
  it('starts with the 2026 season', () => {
    expect(LEAGUE_RULES.divisionRecordTiebreakFrom).toBe(2026);
    expect(divisionRecordTiebreak('2025')).toBe(false);
    expect(divisionRecordTiebreak('2026')).toBe(true);
    expect(divisionRecordTiebreak(2027)).toBe(true);
  });
});

describe('seedTeams', () => {
  // Both 8-6 after 1 beats 2: 1 is 2-4 in the division, 2 is 4-2
  const after = [team(1, 1, 8, 6, 1720, 2, 4), team(2, 1, 8, 6, 1600, 4, 2), team(3, 2, 11, 3, 1820, 5, 1), team(4, 2, 2, 12, 1300, 1, 5)];

  it("gives the division to the better division record with the league's rule, to points for without it", () => {
    expect([...seedTeams(after, SLEEPER).divisionWinners].sort()).toEqual([1, 3]);
    expect([...seedTeams(after, LEAGUE).divisionWinners].sort()).toEqual([2, 3]);
  });

  it('still seeds division winners by record, then the wild cards by record and points', () => {
    // 3 (11-3) first, 2 (the division winner at 8-6) second, then 1 as the wild card
    expect(seedTeams(after, LEAGUE).seeds).toEqual([3, 2, 1]);
  });

  it('goes to points for when the division records are level too', () => {
    const level = [team(1, 1, 8, 6, 1720, 3, 3), team(2, 1, 8, 6, 1600, 3, 3), team(3, 2, 11, 3, 1820, 5, 1)];
    expect(seedTeams(level, LEAGUE).divisionWinners.has(1)).toBe(true);
  });
});

describe('playoffScenarios', () => {
  it("clinches the division for the team ahead on division record, whoever wins their game", () => {
    const league = playoffScenarios(before, week14, LEAGUE);
    expect(league[2].clinchedDivision).toBe(true);
    expect(league[1].eliminatedFromDivision).toBe(true);
    // On points for alone, it's still open: 1 wins it by beating 2 (and staying ahead on points)
    const sleeper = playoffScenarios(before, week14, SLEEPER);
    expect(sleeper[2].clinchedDivision).toBe(false);
    expect(sleeper[1].eliminatedFromDivision).toBe(false);
  });
});

describe('simulatePlayoffOdds', () => {
  const means = { 14: { 1: 120, 2: 100, 3: 110, 4: 90 } };
  it('follows the division record in every simulated season', () => {
    const league = simulatePlayoffOdds(before, week14, LEAGUE, means, 20, 2000);
    expect(league.teams[2].division).toBe(1);
    expect(league.teams[1].division).toBe(0);
    const sleeper = simulatePlayoffOdds(before, week14, SLEEPER, means, 20, 2000);
    expect(sleeper.teams[1].division).toBeGreaterThan(0.5);
  });
});

describe('likeliestPaths', () => {
  it("doesn't offer a way into the division through points when division record decides it", () => {
    // Two spots: the division winners only. 1 can't win the division, so it has no way in
    const twoIn: PlayoffFormat = { playoffTeams: 2, hasDivisions: true, byes: 1, divisionRecordTiebreak: true };
    const paths = likeliestPaths(before, week14, twoIn, [0.6, 0.7], { expected: () => 100, marginSd: () => 25 });
    expect(paths[1]).toBeUndefined();
    const sleeper = likeliestPaths(before, week14, { ...twoIn, divisionRecordTiebreak: false }, [0.6, 0.7], { expected: () => 100, marginSd: () => 25 });
    expect(sleeper[1]?.onPoints ?? sleeper[1]?.certain).toBeTruthy();
  });
});

describe('pointsRaces', () => {
  it("leaves out a division lead that division record decides", () => {
    const level = [team(1, 1, 8, 6, 1720, 2, 4), team(2, 1, 8, 6, 1600, 4, 2), team(3, 2, 11, 3, 1820)];
    expect(pointsRaces(level, SLEEPER)[1]?.some((r) => r.kind === 'division')).toBe(true);
    expect(pointsRaces(level, LEAGUE)[1]?.some((r) => r.kind === 'division') ?? false).toBe(false);
  });
});

describe('withFinishedLive', () => {
  it('counts a finished division game in both division records', () => {
    const live = [{ week: 14, a: 1, b: 2, aMean: 120, bMean: 100, sd: 0, aWins: 1 }];
    const { teams } = withFinishedLive(before, week14, live, 14);
    const byId = new Map(teams.map((t) => [t.rosterId, t]));
    expect([byId.get(1)!.divWins, byId.get(1)!.divLosses]).toEqual([2, 4]);
    expect([byId.get(2)!.divWins, byId.get(2)!.divLosses]).toEqual([4, 2]);
  });
});

describe('scenarioStandings', () => {
  it('picks the division winner by division record, counting picked division games', () => {
    const decided = { 0: 1, 1: 3 };
    const league = scenarioStandings({ teams: before, format: LEAGUE, remaining: week14, decided });
    expect(league.leaders.map((r) => r.rosterId)).toEqual([3, 2]);
    const two = league.leaders.find((r) => r.rosterId === 2)!;
    expect([two.divWins, two.divLosses]).toEqual([4, 2]);
    // Decided by division record, not points: no tie flagged
    expect(two.tiedFor).toBeNull();
    const sleeper = scenarioStandings({ teams: before, format: SLEEPER, remaining: week14, decided });
    expect(sleeper.leaders.map((r) => r.rosterId)).toEqual([3, 1]);
  });
});

describe('Overview standings', () => {
  const stats = (rosterId: number, division: number, wins: number, losses: number, totalPoints: number, divWins: number, divLosses: number) =>
    ({
      rosterId, division, divisionName: `Division ${division}`, wins, losses, ties: 0, totalPoints,
      standingValue: wins + totalPoints / 10000,
      divisionRecord: { wins: divWins, losses: divLosses, ties: 0 },
    }) as unknown as TeamStats;
  const teams = () => [stats(1, 1, 8, 6, 1720, 2, 4), stats(2, 1, 8, 6, 1600, 4, 2), stats(3, 1, 5, 9, 1500, 3, 3), stats(4, 2, 11, 3, 1820, 5, 1), stats(5, 2, 7, 7, 1700, 1, 5), stats(6, 2, 6, 8, 1650, 2, 4)];

  it('orders a division by record, then division record, then points', () => {
    const [d1] = calculateDivisionStandings(teams(), true);
    expect(d1.teams.map((t) => t.rosterId)).toEqual([2, 1, 3]);
    expect(d1.leader.rosterId).toBe(2);
    const [s1] = calculateDivisionStandings(teams(), false);
    expect(s1.leader.rosterId).toBe(1);
  });

  it('leaves the wild card race on points for', () => {
    const all = teams();
    calculateDivisionStandings(all, true);
    // 1 (8-6) is the first wild card, then 5 (7-7) ahead of 6 (6-8)
    expect(calculateWildCardStandings(all, 4).map((w) => w.team.rosterId)).toEqual([1, 5, 6, 3]);
  });
});
