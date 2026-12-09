import { describe, expect, it } from 'vitest';
import { withPregameOdds, type LiveGame, type LiveSide } from '@/lib/analyze/live';

const side = (rosterId: number) => ({ s: { rosterId, score: 0, projected: 100, toPlay: 9, playing: 0, started: 0 } as LiveSide });
const models = [{ a: side(1), b: side(10), aWinOdds: 0.25 }];
const odds = [{ week: 14, a: 10, b: 1, aWins: 0.64 }];
const game = (state: LiveGame['state']) => ({ state, remaining: 1, label: '' }) as LiveGame;

describe('withPregameOdds', () => {
  it("uses the playoff model's odds before the week's first kickoff, either way round", () => {
    expect(withPregameOdds(models, { CIN: game('pre'), DET: game('pre') }, odds, 14)[0].aWinOdds).toBeCloseTo(0.36);
  });

  it('keeps the live odds once any game has kicked off', () => {
    expect(withPregameOdds(models, { CIN: game('pre'), DET: game('in') }, odds, 14)[0].aWinOdds).toBe(0.25);
  });

  it('keeps the live odds for games the playoff model has no odds for', () => {
    expect(withPregameOdds(models, { CIN: game('pre') }, odds, 15)[0].aWinOdds).toBe(0.25);
  });
});
