import { describe, expect, it } from 'vitest';
import { clinchText, pathLines, thisWeekLine } from '../analyze/liveNeeds';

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

describe('pathLines', () => {
  const name = (id: number) => ({ 1: 'Us', 2: 'Hogs', 3: 'The Gibbys', 4: 'Casa' })[id] ?? `Team ${id}`;
  const pf = (id: number) => ({ 1: 1500, 2: 1487.6 })[id] ?? 1400;
  const sure = { results: [{ week: 13, winner: 1, loser: 4, chance: 0.48 }, { week: 14, winner: 3, loser: 2, chance: 0.55 }], chance: 0.264, pointsRivals: [], pointsChance: 1 };

  it('spells out a sure path', () => {
    expect(pathLines({ certain: sure, onPoints: null }, 1, name, pf, false)).toEqual([
      'Likeliest way in, 26%: beat Casa (week 13, 48%) and The Gibbys beat Hogs (week 14, 55%).',
    ]);
  });

  it('puts a likelier points path first, with where the points race stands', () => {
    const onPoints = { results: [{ week: 13, winner: 1, loser: 4, chance: 0.48 }], chance: 0.48, pointsRivals: [2], pointsChance: 0.7 };
    expect(pathLines({ certain: sure, onPoints }, 1, name, pf, false)).toEqual([
      'Likeliest way in, about 34%: beat Casa (48%), then finish ahead of Hogs (up 12.4 now) on points.',
      'Without needing points, 26%: beat Casa (week 13, 48%) and The Gibbys beat Hogs (week 14, 55%).',
    ]);
  });

  it('says nothing new when winning out is the likeliest way and already gets it in', () => {
    const own = { results: [{ week: 13, winner: 1, loser: 4, chance: 0.6 }], chance: 0.6, pointsRivals: [], pointsChance: 1 };
    expect(pathLines({ certain: own, onPoints: null }, 1, name, pf, true)).toEqual([]);
  });
});
