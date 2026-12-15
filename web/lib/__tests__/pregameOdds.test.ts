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

  it("gives a bracket game the single-game odds from the week's expected scores (as the title odds)", () => {
    // 2026 week 15: Perceive Me 136.3 vs Battle Brawlers 123.9 at 23.3 per team, 64.7%
    const playoff = [{ a: side(10), b: side(4), aWinOdds: 0.55 }];
    const out = withPregameOdds(playoff, { CIN: game('pre') }, [], 15, { points: { 10: 136.31, 4: 123.89 }, spread: 23.324 });
    expect(out[0].aWinOdds).toBeCloseTo(0.647, 3);
    // and the live odds once a game kicks off
    expect(withPregameOdds(playoff, { CIN: game('in') }, [], 15, { points: { 10: 136.31, 4: 123.89 }, spread: 23.324 })[0].aWinOdds).toBe(0.55);
  });
});
