import { describe, expect, it } from 'vitest';
import { scenarioStandings } from '../analyze/scenarioStandings';
import type { OddsTeam, PlayoffFormat, RemainingGame } from '../analyze/playoffOdds';

// Two divisions of three, top four in: two division winners and two wild cards
const team = (rosterId: number, division: number, wins: number, losses: number, pointsFor: number) =>
  ({ rosterId, division, wins, losses, ties: 0, pointsFor, teamName: '', username: '' }) as unknown as OddsTeam;
const teams = [team(1, 1, 8, 4, 1500), team(2, 1, 7, 5, 1400), team(3, 1, 4, 8, 1100), team(4, 2, 9, 3, 1600), team(5, 2, 6, 6, 1300), team(6, 2, 6, 6, 1250)];
const format = { playoffTeams: 4, hasDivisions: true, byes: 2 } as PlayoffFormat;
const remaining: RemainingGame[] = [
  { week: 13, a: 1, b: 2 },
  { week: 13, a: 4, b: 5 },
  { week: 13, a: 3, b: 6 },
];
const gamePoints = { 13: { 1: 100, 2: 100, 3: 100, 4: 100, 5: 100, 6: 120 } };

describe('scenarioStandings', () => {
  it('counts picks, leaves the rest to play, and seeds division winners first', () => {
    const s = scenarioStandings({ teams, format, remaining, decided: { 0: 2, 1: 5 }, gamePoints });
    expect(s.leaders.map((r) => r.rosterId)).toEqual([4, 1]); // 9-4 and 8-5 (team 2 won but is 8-5 too, behind on points)
    const two = [...s.leaders, ...s.wildCards, ...s.out].find((r) => r.rosterId === 2)!;
    expect([two.wins, two.losses]).toEqual([8, 5]);
    // Teams 3 and 6 haven't played their game: still to play
    expect(s.out.concat(s.wildCards).find((r) => r.rosterId === 6)!.toPlay).toBe(1);
    // Projected points: so far plus each week left
    expect(s.leaders.find((r) => r.rosterId === 4)!.points).toBe(1700);
  });

  it('flags ties on record that points decide: the division and the last spot', () => {
    const s = scenarioStandings({ teams, format, remaining, decided: { 0: 2, 1: 5, 2: 3 }, gamePoints });
    const all = [...s.leaders, ...s.wildCards, ...s.out];
    const by = (id: number) => all.find((r) => r.rosterId === id)!;
    // 1 and 2 both 8-5 in division 1: points decide it
    expect(by(1).tiedFor).toBe('division');
    expect(by(2).tiedFor).toBe('division');
    // 5 (7-6) is in; 6 (6-7) is out: no tie for the spot
    expect(by(6).tiedFor).toBeNull();
  });

  it('without divisions, the top teams are simply in', () => {
    const s = scenarioStandings({ teams, format: { ...format, hasDivisions: false }, remaining, decided: {}, gamePoints });
    expect(s.leaders.map((r) => r.rosterId)).toEqual([4, 1, 2, 5]);
    expect(s.wildCards).toEqual([]);
    // 5 and 6 are level at 6-6 for the last spot (all three games still to play): points decide
    expect(s.leaders.find((r) => r.rosterId === 5)!.tiedFor).toBe('spot');
    expect(s.out.find((r) => r.rosterId === 6)!.tiedFor).toBe('spot');
  });
});
