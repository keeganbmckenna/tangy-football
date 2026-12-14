import { describe, expect, it } from 'vitest';
import { calculateWeeklyRankings } from '../analyze/timeSeries';
import type { TeamStats } from '../types';

const team = (username: string, weeklyScores: number[]) => ({ username, weeklyScores }) as TeamStats;

describe('calculateWeeklyRankings', () => {
  it('gives equal scores the same rank and skips the next one', () => {
    const ranks = calculateWeeklyRankings([team('a', [100]), team('b', [77.63]), team('c', [120]), team('d', [77.63]), team('e', [50])]);
    expect(ranks).toEqual({ a: [2], b: [3], c: [1], d: [3], e: [5] });
  });
});
