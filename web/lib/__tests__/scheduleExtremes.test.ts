import { describe, expect, it } from 'vitest';
import { assign, extremeSchedules, scheduleDivisionSize } from '@/lib/analyze/scheduleExtremes';
import type { TeamStats, WeekMatchup } from '@/lib/types';

/** A seeded random number generator (mulberry32) */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const permutations = <T,>(items: T[]): T[][] =>
  items.length <= 1 ? [items] : items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [x, ...p]));

describe('assign', () => {
  it('finds the cheapest assignment', () => {
    const cost = [
      [4, 1, 3],
      [2, 0, 5],
      [3, 2, 2],
    ];
    const a = assign(cost);
    expect(a.reduce((s, j, i) => s + cost[i][j], 0)).toBe(5);
    expect(new Set(a).size).toBe(3);
  });
});

describe('extremeSchedules', () => {
  // Every order of the team's opponents over the round robin's slots, the way the simulation schedules
  const bruteForce = (scores: number[][], me: number, weeks: number) => {
    const others: (number | null)[] = scores.map((_, i) => i).filter((i) => i !== me);
    if (scores.length % 2) others.push(null);
    const wins = permutations(others).map((order) => {
      let w = 0;
      for (let week = 0; week < weeks; week++) {
        const o = order[week % order.length];
        if (o === null) continue;
        w += scores[me][week] > scores[o][week] ? 1 : scores[me][week] === scores[o][week] ? 0.5 : 0;
      }
      return w;
    });
    return { best: Math.max(...wins), worst: Math.min(...wins) };
  };

  for (const n of [4, 5, 6, 7]) {
    it(`matches every possible schedule with ${n} teams`, () => {
      const random = rng(n);
      for (let trial = 0; trial < 20; trial++) {
        const weeks = 2 + Math.floor(random() * 10);
        // Whole points, so ties happen
        const scores = Array.from({ length: n }, () => Array.from({ length: weeks }, () => Math.floor(random() * 8)));
        const teams = scores.map((s, i) => ({ username: `t${i}`, teamName: `T${i}`, wins: 0, ties: 0, weeklyScores: s }));
        const me = Math.floor(random() * n);
        const got = extremeSchedules(teams, `t${me}`)!;
        const want = bruteForce(scores, me, weeks);
        expect(got.best.wins).toBe(want.best);
        expect(got.worst.wins).toBe(want.worst);
        expect(got.best.games).toHaveLength(weeks);
      }
    });
  }

  it('repeats the first weeks and lists the division', () => {
    const scores = [
      [10, 10, 10, 10, 10],
      [5, 20, 5, 20, 5],
      [20, 5, 20, 5, 20],
      [1, 1, 1, 1, 1],
    ];
    const teams = scores.map((s, i) => ({ username: `t${i}`, teamName: `T${i}`, wins: 0, ties: 0, weeklyScores: s }));
    const { best, worst } = extremeSchedules(teams, 't0', 5, 2)!;
    expect(best.wins).toBe(4);
    expect(worst.wins).toBe(3);
    // Week 4 replays week 1's opponent
    expect(best.games[3].opponent).toBe(best.games[0].opponent);
    expect(best.division).toEqual([best.games[0].opponent]);
  });

  it('counts ties as half a win', () => {
    const teams = [
      { username: 'a', teamName: 'A', wins: 0, ties: 0, weeklyScores: [5] },
      { username: 'b', teamName: 'B', wins: 0, ties: 0, weeklyScores: [5] },
    ];
    const { best } = extremeSchedules(teams, 'a')!;
    expect(best).toMatchObject({ wins: 0.5, losses: 0, ties: 1 });
  });
});

describe('scheduleDivisionSize', () => {
  const team = (rosterId: number, division: number) => ({ rosterId, division }) as TeamStats;
  const game = (week: number, a: number, b: number) =>
    ({ week, matchupId: a, team1: { rosterId: a }, team2: { rosterId: b } }) as WeekMatchup;
  const teams = [team(1, 1), team(2, 1), team(3, 2), team(4, 2)];

  it('finds a division-first schedule', () => {
    expect(scheduleDivisionSize(teams, { 1: [game(1, 1, 2), game(1, 3, 4)] })).toBe(2);
  });
  it('is null when the first weeks cross divisions or there are none', () => {
    expect(scheduleDivisionSize(teams, { 1: [game(1, 1, 3), game(1, 2, 4)] })).toBeNull();
    expect(scheduleDivisionSize([team(1, 0), team(2, 0)], { 1: [game(1, 1, 2)] })).toBeNull();
  });
});
