import { describe, expect, it } from 'vitest';
import { clinchText, thisWeekLine } from '../analyze/liveNeeds';

describe('thisWeekLine', () => {
  it('says how this week is going for a team that needs to win out', () => {
    expect(thisWeekLine(0.09)).toEqual({ tone: 'bad', text: 'But they’re losing this week’s game, only 9.0% to win it, so it’s slipping away.' });
    expect(thisWeekLine(0.88)).toEqual({ tone: 'good', text: 'They’re on track this week: 88% to win.' });
    expect(thisWeekLine(0.55)?.tone).toBe('neutral');
    expect(thisWeekLine(0.55)?.text).toContain('could go either way: 55% to win');
  });

  it('says nothing once the game is decided, or without one this week', () => {
    expect(thisWeekLine(0)).toBeNull();
    expect(thisWeekLine(1)).toBeNull();
    expect(thisWeekLine(null)).toBeNull();
  });
});

describe('clinchText', () => {
  it('says the fewest wins that get them in', () => {
    expect(clinchText({ gamesLeft: 3, clinchWins: 1, nextGameClinches: 13 }, 13)).toBe('Win this week and they’re in.');
    expect(clinchText({ gamesLeft: 2, clinchWins: 2, nextGameClinches: 14 }, 13)).toBe('Win in week 14 and they’re in.');
    expect(clinchText({ gamesLeft: 3, clinchWins: 2, nextGameClinches: null }, 12)).toBe('Win 2 of their last 3 and they’re in.');
    expect(clinchText({ gamesLeft: 3, clinchWins: 1, nextGameClinches: null }, 12)).toBe('Win any 1 of their last 3 and they’re in.');
    expect(clinchText({ gamesLeft: 3, clinchWins: 3, nextGameClinches: null }, 12)).toBe('Win out and they’re in.');
    expect(clinchText({}, 12)).toBe('Win out and they’re in.');
  });
});
