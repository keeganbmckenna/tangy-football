import { describe, expect, it } from 'vitest';
import { weekGames } from '@/lib/analyze/waiverFinder';
import type { TradeDataResponse } from '@/lib/analyze/trade';

const data = (remaining: { week: number; a: number; b: number }[], live: { week: number; a: number; b: number }[] | null) =>
  ({ remaining, model: { live: live && { week: 15, games: live.map((g) => ({ ...g, aMean: 100, bMean: 100, sd: 25, aWins: 0.5 })), locked: [] } } }) as unknown as TradeDataResponse;

describe('weekGames', () => {
  it('uses the regular season games left while there are any', () => {
    expect(weekGames(data([{ week: 14, a: 1, b: 2 }], [{ week: 14, a: 1, b: 2 }]))).toEqual([{ week: 14, a: 1, b: 2 }]);
  });
  it("uses the playoff week's games in the playoffs", () => {
    expect(weekGames(data([], [{ week: 15, a: 1, b: 6 }]))).toEqual([{ week: 15, a: 1, b: 6 }]);
  });
  it('has none before Sleeper pairs the playoff week', () => {
    expect(weekGames(data([], null))).toEqual([]);
  });
});
