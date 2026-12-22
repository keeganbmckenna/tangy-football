import { describe, expect, it } from 'vitest';
import { bracketAsOf, pairByBrackets, settledSlots, simulatePlayoffRun, type RunInput } from '@/lib/analyze/playoffRun';
import type { SleeperBracketMatchup, SleeperMatchup } from '@/lib/types';

/** Sleeper's 6-team layout: 4v5 and 3v6, 1 and 2 waiting, then the final, 3rd and 5th place games */
function sixTeam(ids: number[], results: Record<number, number> = {}): SleeperBracketMatchup[] {
  const [s1, s2, s3, s4, s5, s6] = ids;
  const games: SleeperBracketMatchup[] = [
    { r: 1, m: 1, t1: s4, t2: s5 },
    { r: 1, m: 2, t1: s3, t2: s6 },
    { r: 2, m: 3, t1: s1, t2: null, t2_from: { w: 1 } },
    { r: 2, m: 4, t1: s2, t2: null, t2_from: { w: 2 } },
    { r: 2, m: 5, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 }, p: 5 },
    { r: 3, m: 6, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 }, p: 1 },
    { r: 3, m: 7, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 }, p: 3 },
  ];
  // A settled game: its winner, and its teams filled in later games as Sleeper does
  for (const [m, w] of Object.entries(results)) {
    const g = games.find((x) => x.m === Number(m))!;
    g.w = w;
    g.l = g.t1 === w ? (g.t2 as number) : (g.t1 as number);
  }
  return games;
}

const seedsOf = (ids: number[]) => Object.fromEntries(ids.map((id, i) => [id, i + 1]));
const W = [1, 2, 3, 4, 5, 6];
const L = [12, 11, 10, 9, 8, 7];

function input(over: Partial<RunInput> = {}): RunInput {
  return {
    winners: sixTeam(W),
    losers: sixTeam(L),
    toiletBowl: true,
    seeds: { winners: seedsOf(W), losers: seedsOf(L) },
    roundWeeks: (_b, r) => [14 + r],
    points: {},
    lastScoredWeek: 14,
    week: 15,
    model: () => ({ mean: () => 100, sd: 20 }),
    sims: 40000,
    ...over,
  };
}

const odds = (run: ReturnType<typeof simulatePlayoffRun>, id: number) => run.teams.find((t) => t.rosterId === id)!;

describe('simulatePlayoffRun', () => {
  it("gives each team playing this week its odds if it gets through, and none for a bye", () => {
    const run = simulatePlayoffRun(input());
    // Equal teams: the 4 seed needs two more wins after this week's, the toilet bowl's 4 seed two more losses
    expect(odds(run, 4).ifAdvances).toBeCloseTo(0.25, 1);
    expect(odds(run, 9).ifAdvances).toBeCloseTo(0.25, 1);
    expect(odds(run, 1).ifAdvances).toBeUndefined();
    expect(odds(run, 12).ifAdvances).toBeUndefined();
    // Getting through is the only way on: the odds now are the chance of it times the odds after it
    for (const id of [3, 4, 5, 6]) expect(odds(run, id).first).toBeCloseTo(0.5 * odds(run, id).ifAdvances!, 2);
  });

  it('gives teams with a bye half again the title odds when everyone is equal', () => {
    const run = simulatePlayoffRun(input());
    const title = W.map((id) => odds(run, id).first);
    expect(title.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    expect(title[0]).toBeCloseTo(0.25, 1);
    expect(title[3]).toBeCloseTo(0.125, 1);
    expect(odds(run, 1).final).toBeCloseTo(0.5, 1);
    // Last place sums to 1 across the toilet bowl
    expect(L.map((id) => odds(run, id).first).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    expect(run.currentRound).toEqual({ winners: 1, losers: 1 });
  });

  it('knocks out a settled game’s loser and keeps its winner alive', () => {
    const run = simulatePlayoffRun(input({ winners: sixTeam(W, { 1: 4 }), lastScoredWeek: 15, week: 16 }));
    expect(odds(run, 5)).toMatchObject({ alive: false, first: 0 });
    expect(odds(run, 4).alive).toBe(true);
    expect(run.games.find((g) => g.bracket === 'winners' && g.m === 1)!.t1Advances).toBe(1);
  });

  it('uses the live odds for the week being played', () => {
    const live = [{ week: 15, a: 4, b: 5, aMean: 120, bMean: 100, sd: 10, aWins: 0.9 }];
    const run = simulatePlayoffRun(input({ live }));
    const g = run.games.find((x) => x.bracket === 'winners' && x.m === 1)!;
    expect(g.t1Advances).toBe(0.9);
    // In the toilet bowl the lower score advances: a live game's favourite is the one likely safe
    const toilet = [{ week: 15, a: 9, b: 8, aMean: 120, bMean: 100, sd: 10, aWins: 0.9 }];
    const t = simulatePlayoffRun(input({ live: toilet })).games.find((x) => x.bracket === 'losers' && x.m === 1)!;
    expect(t.t1Advances).toBeCloseTo(0.1, 10);
    // And the title odds follow: 4 reaches the semifinal 90% of the time
    expect(odds(run, 4).first).toBeGreaterThan(odds(run, 5).first * 5);
  });

  it('favours the stronger team in weeks not played', () => {
    const run = simulatePlayoffRun(input({ model: () => ({ mean: (id) => (id === 3 ? 130 : 100), sd: 20 }) }));
    expect(odds(run, 3).first).toBeGreaterThan(odds(run, 1).first);
  });

  it('pulls a strong team toward the field with strength uncertainty (tau)', () => {
    const strong = { model: () => ({ mean: (id: number) => (id === 3 ? 130 : 100), sd: 20 }) };
    const sure = odds(simulatePlayoffRun(input(strong)), 3).first;
    const unsure = odds(simulatePlayoffRun(input({ ...strong, tau: 9 })), 3).first;
    expect(unsure).toBeLessThan(sure - 0.02);
    // and spreads an even field no wider than before (the seeds' byes still decide it)
    expect(odds(simulatePlayoffRun(input({ tau: 9 })), 1).first).toBeCloseTo(0.25, 1);
  });

  it('reports the champion and last place once the finals are settled', () => {
    const winners = sixTeam(W, { 1: 4, 2: 3 });
    winners.find((g) => g.m === 3)!.t2 = 4;
    winners.find((g) => g.m === 4)!.t2 = 3;
    Object.assign(winners.find((g) => g.m === 3)!, { w: 1, l: 4 });
    Object.assign(winners.find((g) => g.m === 4)!, { w: 3, l: 2 });
    Object.assign(winners.find((g) => g.m === 6)!, { t1: 1, t2: 3, w: 3, l: 1 });
    const losers = sixTeam(L, { 1: 9, 2: 10 });
    Object.assign(losers.find((g) => g.m === 3)!, { t2: 9, w: 12, l: 9 });
    Object.assign(losers.find((g) => g.m === 4)!, { t2: 10, w: 10, l: 11 });
    Object.assign(losers.find((g) => g.m === 6)!, { t1: 12, t2: 10, w: 10, l: 12 });
    const run = simulatePlayoffRun(input({ winners, losers, lastScoredWeek: 17, week: 18 }));
    expect(run.champion).toBe(3);
    expect(run.lastPlace).toBe(10);
    expect(odds(run, 3)).toMatchObject({ alive: true, first: 1 });
    expect(odds(run, 1)).toMatchObject({ alive: false, first: 0, final: 1 });
    expect(run.currentRound).toEqual({ winners: null, losers: null });
  });

  it('sums a two-week round over its weeks, the scored week counting as it was', () => {
    // A two-week final with week 1 scored: 1 is 60 points up, so wins nearly every time
    const winners = sixTeam(W, { 1: 4, 2: 3 });
    Object.assign(winners.find((g) => g.m === 3)!, { t2: 4, w: 1, l: 4 });
    Object.assign(winners.find((g) => g.m === 4)!, { t2: 3, w: 2, l: 3 });
    Object.assign(winners.find((g) => g.m === 6)!, { t1: 1, t2: 2 });
    const run = simulatePlayoffRun(
      input({
        winners,
        losers: null,
        roundWeeks: (_b, r) => (r === 3 ? [17, 18] : [14 + r]),
        points: { 17: { 1: 160, 2: 100 } },
        lastScoredWeek: 17,
        week: 18,
      })
    );
    const final = run.games.find((g) => g.m === 6)!;
    expect(final.t1Points).toBe(160);
    expect(final.t1Advances).toBeGreaterThan(0.95);
    expect(odds(run, 1).first).toBeCloseTo(final.t1Advances!, 5);
  });

  it('pairs a reseeded round best seed against worst', () => {
    // 4 teams, reseeded: round 2's slots are empty until round 1 is played
    const winners: SleeperBracketMatchup[] = [
      { r: 1, m: 1, t1: 1, t2: 4 },
      { r: 1, m: 2, t1: 2, t2: 3, w: 3, l: 2 },
      { r: 2, m: 3, t1: null, t2: null, p: 1 },
    ];
    const run = simulatePlayoffRun(
      input({ winners, losers: null, seeds: { winners: seedsOf([1, 2, 3, 4]), losers: {} }, roundWeeks: (_b, r) => [14 + r] })
    );
    expect(odds(run, 2).alive).toBe(false);
    expect(odds(run, 3).final).toBeCloseTo(1, 5);
  });
});

describe('simulatePlayoffRun with a game over this week', () => {
  it('counts a live game that is over as settled for who is still alive', () => {
    const live = [
      { week: 15, a: 4, b: 5, aMean: 120, bMean: 100, sd: 0, aWins: 1 },
      { week: 15, a: 9, b: 8, aMean: 120, bMean: 100, sd: 0, aWins: 1 },
    ];
    const run = simulatePlayoffRun(input({ live }));
    expect(odds(run, 5)).toMatchObject({ alive: false, first: 0 });
    expect(odds(run, 4).alive).toBe(true);
    // Toilet bowl: 9 outscored 8, so 9 is safe and 8 plays on
    expect(odds(run, 9)).toMatchObject({ alive: false, first: 0 });
    expect(odds(run, 8).alive).toBe(true);
  });
});

describe('bracketAsOf', () => {
  it('clears results not played yet and the teams they sent on', () => {
    const done = sixTeam(W, { 1: 4, 2: 3 });
    Object.assign(done.find((g) => g.m === 3)!, { t2: 4, w: 1, l: 4 });
    Object.assign(done.find((g) => g.m === 4)!, { t2: 3, w: 3, l: 2 });
    Object.assign(done.find((g) => g.m === 5)!, { t1: 5, t2: 6, w: 5, l: 6 });
    Object.assign(done.find((g) => g.m === 6)!, { t1: 1, t2: 3, w: 3, l: 1 });
    const asOf = bracketAsOf(done, 15, (r) => [14 + r]);
    expect(asOf.find((g) => g.m === 1)).toMatchObject({ w: 4 });
    expect(asOf.find((g) => g.m === 3)).toMatchObject({ t1: 1, t2: 4, w: null });
    expect(asOf.find((g) => g.m === 5)).toMatchObject({ t1: 5, t2: 6, w: null });
    expect(asOf.find((g) => g.m === 6)).toMatchObject({ t1: null, t2: null, w: null });
  });
});

describe('pairByBrackets', () => {
  const m = (roster_id: number, matchup_id: number | null) => ({ roster_id, matchup_id: matchup_id as number, points: 0 });
  const winners = [
    { m: 1, r: 1, t1: 1, t2: 6, w: null, l: null },
    { m: 2, r: 1, t1: 10, t2: 4, w: null, l: null },
    { m: 3, r: 2, t1: 8, t2: null, w: null, l: null, t2_from: { w: 1 } },
    { m: 4, r: 2, t1: 11, t2: null, w: null, l: null, t2_from: { w: 2 } },
  ] as unknown as SleeperBracketMatchup[];
  const losers = [{ m: 1, r: 1, t1: 3, t2: 12, w: null, l: null }] as unknown as SleeperBracketMatchup[];
  // 2026 week 15 before Sleeper built the brackets: the schedule's next week
  const schedule = [m(1, 2), m(4, 2), m(2, 4), m(6, 4), m(3, 5), m(5, 5), m(7, 6), m(12, 6), m(8, 1), m(9, 1), m(10, 3), m(11, 3)];
  const pairs = (list: { roster_id: number; matchup_id: number }[]) => {
    const by = new Map<number, number[]>();
    for (const x of list) if (x.matchup_id != null) by.set(x.matchup_id, [...(by.get(x.matchup_id) ?? []), x.roster_id]);
    return [...by.values()].map((p) => p.sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
  };

  it('pairs a playoff week by the brackets, byes and everyone else without a game', () => {
    const out = pairByBrackets(schedule, 15, 15, 0, [winners, losers]);
    expect(pairs(out)).toEqual([[1, 6], [3, 12], [4, 10]]);
    expect(out.find((x) => x.roster_id === 8)?.matchup_id).toBeNull();
  });

  it('leaves regular-season weeks and already-paired playoff weeks alone', () => {
    expect(pairByBrackets(schedule, 14, 15, 0, [winners])).toBe(schedule);
    const built = [m(1, 1), m(6, 1), m(10, 2), m(4, 2), m(8, null), m(11, null)];
    expect(pairByBrackets(built, 15, 15, 0, [winners])).toBe(built);
  });

  it('pairs a later round once its teams are known', () => {
    const r2 = winners.map((g) => (g.m === 3 ? { ...g, t2: 1 } : g));
    expect(pairs(pairByBrackets(schedule, 16, 15, 0, [r2]))).toEqual([[1, 8]]);
  });
});

describe('settledSlots', () => {
  // 2026-12-22: week 15 scored, but Sleeper's brackets still had no results and round 2 half empty
  const layout = (): SleeperBracketMatchup[] => [
    { r: 1, m: 1, t1: 1, t2: 6, w: null, l: null },
    { r: 1, m: 2, t1: 10, t2: 4, w: null, l: null },
    { r: 2, m: 3, t1: 8, t2: null, t2_from: { w: 1 } },
    { r: 2, m: 4, t1: 11, t2: null, t2_from: { w: 2 } },
    { r: 2, m: 5, p: 5, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 } },
    { r: 3, m: 6, p: 1, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
  ];
  const week15 = { 15: new Map([[1, 143.8], [6, 68.71], [10, 114.24], [4, 103.61], [8, 111.98], [11, 122.45]]) };

  it("fills round 2 from round 1's scores, and pairs week 16 by them", () => {
    const filled = settledSlots(layout(), 15, 0, week15, false);
    expect(filled.find((g) => g.m === 3)).toMatchObject({ t1: 8, t2: 1 });
    expect(filled.find((g) => g.m === 4)).toMatchObject({ t1: 11, t2: 10 });
    expect(filled.find((g) => g.m === 5)).toMatchObject({ t1: 6, t2: 4 });
    // The final waits for week 16
    expect(filled.find((g) => g.m === 6)).toMatchObject({ t1: null, t2: null });
    const unpaired = [1, 4, 6, 8, 10, 11].map((roster_id) => ({ roster_id, matchup_id: null }) as unknown as SleeperMatchup);
    const paired = pairByBrackets(unpaired, 16, 15, 0, [filled]);
    const id = (r: number) => paired.find((m) => m.roster_id === r)?.matchup_id;
    expect(id(8)).toBe(id(1));
    expect(id(11)).toBe(id(10));
    expect(id(6)).toBe(id(4));
    expect(new Set([id(8), id(11), id(6)]).size).toBe(3);
  });

  it('advances the lower score in a toilet bowl, and leaves unscored and tied games open', () => {
    expect(settledSlots(layout(), 15, 0, week15, true).find((g) => g.m === 3)).toMatchObject({ t2: 6 });
    expect(settledSlots(layout(), 15, 0, {}, false).find((g) => g.m === 3)?.t2).toBeNull();
    const tied = { 15: new Map([...week15[15], [6, 143.8]]) };
    expect(settledSlots(layout(), 15, 0, tied, false).find((g) => g.m === 3)?.t2).toBeNull();
    // Sleeper's own result stands
    const settled = layout().map((g) => (g.m === 1 ? { ...g, w: 6, l: 1 } : g));
    expect(settledSlots(settled, 15, 0, week15, false).find((g) => g.m === 3)?.t2).toBe(6);
  });
});
