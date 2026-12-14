import { describe, expect, it } from 'vitest';
import { ordinal, pathTeams, playoffWeek } from '@/lib/analyze/playoffGames';
import type { SleeperBracketMatchup } from '@/lib/types';

// Sleeper's 6-team layout as it stands before the playoffs: seeds 4v5 and 6v3, 1 and 2 waiting
const bracket = (ids: number[]): SleeperBracketMatchup[] => {
  const [s1, s2, s3, s4, s5, s6] = ids;
  return [
    { r: 1, m: 1, t1: s4, t2: s5 },
    { r: 1, m: 2, t1: s6, t2: s3 },
    { r: 2, m: 3, t1: s1, t2: null, t2_from: { w: 1 } },
    { r: 2, m: 4, t1: s2, t2: null, t2_from: { w: 2 } },
    { r: 2, m: 5, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 }, p: 5 },
    { r: 3, m: 6, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 }, p: 1 },
    { r: 3, m: 7, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 }, p: 3 },
  ];
};
const names: Record<number, string> = { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'E', 6: 'F', 7: 'G', 8: 'H', 9: 'I', 10: 'J', 11: 'K', 12: 'L' };
const args = (week: number, winners = bracket([1, 2, 3, 4, 5, 6]), losers = bracket([12, 11, 10, 9, 8, 7])) => ({
  winners,
  losers,
  toiletBowl: true,
  totalTeams: 12,
  roundWeeks: (_b: string, r: number) => [14 + r],
  week,
  name: (id: number) => names[id],
});

describe('playoffWeek', () => {
  it('names round 1 and says what each result means, in both brackets', () => {
    const w = playoffWeek(args(15));
    expect(w.roundName).toEqual({ winners: 'Round 1', losers: 'Toilet bowl round 1' });
    const g = w.games.find((x) => x.bracket === 'winners' && x.m === 1)!;
    expect(g).toMatchObject({ label: 'Round 1', winner: 'semifinal vs A', loser: '5th place game', seeds: { 4: 4, 5: 5, 1: 1 } });
    // Toilet bowl: losing moves you on, winning is safe
    const t = w.games.find((x) => x.bracket === 'losers' && x.m === 1)!;
    expect(t).toMatchObject({ label: 'Toilet bowl round 1', winner: 'safe, 7th place game', loser: 'toilet bowl semifinal vs L' });
    expect(w.byes.map((b) => b.rosterId)).toEqual([1, 2, 12, 11]);
    // The championship bracket first
    expect(w.games[0].bracket).toBe('winners');
  });

  it('names the semifinals, with the possible opponents in the final', () => {
    const winners = bracket([1, 2, 3, 4, 5, 6]);
    Object.assign(winners[0], { w: 4, l: 5 });
    Object.assign(winners[1], { w: 3, l: 6 });
    Object.assign(winners[2], { t2: 4 });
    Object.assign(winners[3], { t2: 3 });
    Object.assign(winners[4], { t1: 5, t2: 6 });
    const w = playoffWeek(args(16, winners));
    expect(w.roundName.winners).toBe('Semifinals');
    const semi = w.games.find((x) => x.m === 3 && x.bracket === 'winners')!;
    expect(semi).toMatchObject({ label: 'Semifinal', winner: 'the final vs B or C', loser: '3rd place game' });
    const fifth = w.games.find((x) => x.m === 5 && x.bracket === 'winners')!;
    expect(fifth).toMatchObject({ label: '5th place', winner: '5th', loser: '6th', main: false });
    expect(w.byes).toEqual([]);
  });

  it('says the finals outright', () => {
    const winners = bracket([1, 2, 3, 4, 5, 6]);
    Object.assign(winners[5], { t1: 1, t2: 2 });
    Object.assign(winners[6], { t1: 3, t2: 4 });
    const losers = bracket([12, 11, 10, 9, 8, 7]);
    Object.assign(losers[5], { t1: 12, t2: 11 });
    Object.assign(losers[6], { t1: 10, t2: 9 });
    const w = playoffWeek(args(17, winners, losers));
    expect(w.games.find((x) => x.bracket === 'winners' && x.p === 1)).toMatchObject({ label: 'Final', isFinal: true, winner: 'champion', loser: 'runner-up' });
    expect(w.games.find((x) => x.bracket === 'losers' && x.p === 1)).toMatchObject({ label: 'Toilet bowl final', isFinal: true, winner: '11th', loser: 'last place' });
    expect(w.games.find((x) => x.bracket === 'losers' && x.p === 3)).toMatchObject({ label: '9th place', winner: '9th', loser: '10th' });
    // The finals first, then placement games
    expect(w.games.map((g) => g.label)).toEqual(['Final', 'Toilet bowl final', '3rd place', '9th place']);
  });

  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  });
});

describe('playoffWeek with games over this week', () => {
  it('names the next opponent from a game that is over but not settled yet', () => {
    const winners = bracket([1, 2, 3, 4, 5, 6]);
    Object.assign(winners[0], { w: 4, l: 5 });
    Object.assign(winners[1], { w: 3, l: 6 });
    Object.assign(winners[2], { t2: 4 });
    Object.assign(winners[3], { t2: 3 });
    const losers = bracket([12, 11, 10, 9, 8, 7]);
    Object.assign(losers[0], { w: 9, l: 8 });
    Object.assign(losers[1], { w: 10, l: 7 });
    Object.assign(losers[2], { t2: 9 });
    Object.assign(losers[3], { t2: 10 });
    // 3 outscored 2; in the toilet bowl 10 outscored 11, so 11 moves on to the final
    const over = (a: number, b: number) => (a === 2 && b === 3 ? 3 : a === 11 && b === 10 ? 10 : null);
    const w = playoffWeek({ ...args(16, winners, losers), overWinner: over });
    expect(w.games.find((g) => g.bracket === 'winners' && g.m === 3)!.winner).toBe('the final vs C');
    expect(w.games.find((g) => g.bracket === 'winners' && g.m === 3)!.loser).toBe('3rd place game');
    expect(w.games.find((g) => g.bracket === 'losers' && g.m === 3)!.loser).toBe('the toilet bowl final vs K');
  });
});

describe('pathTeams', () => {
  // A 6-team bracket: 3v6 and 4v5 in round 1, the top two seeds waiting in round 2
  const round1 = [
    { r: 1, m: 1, t1: 3, t2: 6, w: null, l: null },
    { r: 1, m: 2, t1: 4, t2: 5, w: null, l: null },
    { r: 2, m: 3, t1: 1, t2: null, t2_from: { w: 1 } },
    { r: 2, m: 4, t1: 2, t2: null, t2_from: { w: 2 } },
  ];
  it('counts every team as alive before a game is played', () => {
    expect(pathTeams(round1)).toEqual({ alive: 6, out: 0 });
  });
  it('drops the losers of path games, not of placement games', () => {
    const after = [
      { ...round1[0], w: 3, l: 6 },
      { ...round1[1], w: 4, l: 5 },
      { r: 2, m: 3, t1: 1, t2: 3, w: null, l: null },
      { r: 2, m: 4, t1: 2, t2: 4, w: null, l: null },
      { r: 2, m: 5, t1: 6, t2: 5, w: 5, l: 6, p: 5 },
    ];
    expect(pathTeams(after)).toEqual({ alive: 4, out: 2 });
  });
});
