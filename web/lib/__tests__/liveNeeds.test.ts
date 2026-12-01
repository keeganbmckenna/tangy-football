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
    expect(pathLines({ certain: sure, onPoints: null }, 1, name, pf, false).map((l) => l.text)).toEqual([
      'Likeliest way in, 26%: beat Casa (week 13, 48%) and The Gibbys beat Hogs (week 14, 55%).',
    ]);
  });

  it('puts a likelier points path first, with where the points race stands', () => {
    const onPoints = { results: [{ week: 13, winner: 1, loser: 4, chance: 0.48 }], chance: 0.48, pointsRivals: [2], pointsChance: 0.7 };
    expect(pathLines({ certain: sure, onPoints }, 1, name, pf, false).map((l) => l.text)).toEqual([
      'Likeliest way in, about 34%: beat Casa (48%), then beat Hogs on points if they end level (up 12.4 now).',
      'Without needing points, 26%: beat Casa (week 13, 48%) and The Gibbys beat Hogs (week 14, 55%).',
    ]);
  });

  it('says nothing new when winning out is the likeliest way and already gets it in', () => {
    const own = { results: [{ week: 13, winner: 1, loser: 4, chance: 0.6 }], chance: 0.6, pointsRivals: [], pointsChance: 1 };
    expect(pathLines({ certain: own, onPoints: null }, 1, name, pf, true)).toEqual([]);
  });
});

describe('pathLines for a long shot', () => {
  const name = (id: number) => ({ 1: 'Us', 2: 'Hogs', 3: 'The Gibbys', 4: 'Casa', 5: 'Naber' })[id] ?? `Team ${id}`;
  const pf = (id: number) => ({ 1: 1300 })[id] ?? 1350;
  it('spells out the likeliest way when every way in runs through points', () => {
    const onPoints = { results: [{ week: 13, winner: 1, loser: 4, chance: 0.4 }], chance: 0.4, pointsRivals: [2, 3], pointsChance: 0.002 };
    expect(pathLines({ certain: null, onPoints }, 1, name, pf, false).map((l) => l.text)).toEqual([
      'Only ways in go through points; the likeliest, under 0.1%: beat Casa (40%), then beat whichever of Hogs (down 50.0 now) and The Gibbys (down 50.0 now) they end level with on points.',
    ]);
    const many = { ...onPoints, pointsRivals: [2, 3, 4, 5] };
    const listed = pathLines({ certain: null, onPoints: many }, 1, name, pf, false)[0];
    expect(listed.text).toContain('then beat whichever of these they end level with on points (behind all of them now):');
    // Ahead of every one of them: said plainly, not "behind 0"
    expect(pathLines({ certain: null, onPoints: many }, 1, name, () => 0, false)[0].text).toContain('(ahead of all of them now)');
    expect(listed.rivals).toEqual(['Hogs (down 50.0 now)', 'The Gibbys (down 50.0 now)', 'Casa (down 50.0 now)', 'Naber (down 50.0 now)']);
  });
});

describe('pathLines for a long path', () => {
  it('lists more than three results by week', () => {
    const name = (id: number) => `T${id}`;
    const r = (week: number, winner: number, loser: number) => ({ week, winner, loser, chance: 0.5 });
    const onPoints = { results: [r(13, 1, 2), r(14, 1, 3), r(13, 4, 5), r(14, 6, 7)], chance: 0.0625, pointsRivals: [8], pointsChance: 0.5 };
    const [line] = pathLines({ certain: null, onPoints }, 1, name, () => 0, false);
    expect(line.text).toBe('Only ways in go through points; the likeliest, about 3.1%, all of:');
    expect(line.steps).toEqual([
      { week: 13, results: ['beat T2 (50%)', 'T4 beats T5 (50%)'] },
      { week: 14, results: ['beat T3 (50%)', 'T6 beats T7 (50%)'] },
    ]);
    expect(line.after).toBe('Then beat T8 on points if they end level (up 0.0 now).');
  });
});
