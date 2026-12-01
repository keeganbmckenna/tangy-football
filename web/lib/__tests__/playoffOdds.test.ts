import { describe, it, expect } from 'vitest';
import {
  seedTeams,
  projectedBracket,
  bestLineupPoints,
  playerValue,
  teamStrength,
  fittedStrength,
  fittedWeights,
  singleGameModel,
  singleGameWeights,
  simulatePlayoffOdds,
  pickedScores,
  liveGameFor,
  shiftedLiveGame,
  normalCdf,
  strengthRanks,
  rankTau,
  statusFor,
  playoffScenarios,
  likeliestPaths,
  pointsRaces,
  toiletSeeds,
  projectedToiletBracket,
  formatOdds,
  type OddsTeam,
  type PlayoffFormat,
  type RemainingGame,
  withinScenarios,
  withinBranchScenarios,
  STILL_POSSIBLE,
  type TeamOdds,
  type TeamScenarios,
  type OddsResult,
  withFinishedLive,
} from '../analyze/playoffOdds';
import fittedOdds from './fixtures/fittedOdds.json';

const team = (rosterId: number, division: number, wins: number, losses: number, pointsFor = 1000): OddsTeam => ({
  rosterId, teamName: `T${rosterId}`, username: `u${rosterId}`, division, wins, losses, ties: 0, pointsFor,
});

// 6 teams, 2 divisions, 3 playoff spots (2 division winners + 1 wild card), 1 bye
const FORMAT: PlayoffFormat = { playoffTeams: 3, hasDivisions: true, byes: 1 };

describe('seedTeams', () => {
  it('gives division winners the top seeds even with a worse record', () => {
    const teams = [team(1, 1, 8, 2), team(2, 1, 7, 3), team(3, 2, 5, 5), team(4, 2, 4, 6)];
    const { seeds, divisionWinners } = seedTeams(teams, { playoffTeams: 3, hasDivisions: true, byes: 2 });
    expect([...divisionWinners].sort()).toEqual([1, 3]);
    expect(seeds).toEqual([1, 3, 2]);
  });

  it('breaks ties on record with points for', () => {
    const teams = [team(1, 0, 5, 5, 900), team(2, 0, 5, 5, 950), team(3, 0, 4, 6, 2000)];
    expect(seedTeams(teams, { playoffTeams: 2, hasDivisions: false, byes: 1 }).seeds).toEqual([2, 1]);
  });

  it('counts a tie as half a win', () => {
    const tied = { ...team(1, 0, 5, 4, 0), ties: 1 };
    const teams = [tied, team(2, 0, 5, 5, 9999)];
    expect(seedTeams(teams, { playoffTeams: 1, hasDivisions: false, byes: 0 }).seeds).toEqual([1]);
  });
});

describe('projectedBracket', () => {
  it('matches the league bracket: 4 v 5, 3 v 6, then 1 and 2 host', () => {
    const games = projectedBracket([11, 12, 13, 14, 15, 16], 15);
    expect(games.map((g) => g.label)).toEqual(['Round 1', 'Round 1', 'Semifinal', 'Semifinal', 'Final']);
    expect(games[0]).toMatchObject({ week: 15, top: { seed: 4, rosterId: 14 }, bottom: { seed: 5, rosterId: 15 } });
    expect(games[1]).toMatchObject({ top: { seed: 3 }, bottom: { seed: 6 } });
    expect(games[2]).toMatchObject({ week: 16, top: { seed: 1, rosterId: 11 }, bottom: { from: 'Winner of 4 v 5' } });
    expect(games[3]).toMatchObject({ top: { seed: 2 }, bottom: { from: 'Winner of 3 v 6' } });
    expect(games[4].week).toBe(17);
  });

  it('is empty without six seeds', () => {
    expect(projectedBracket([1, 2, 3], 15)).toEqual([]);
  });
});

describe('bestLineupPoints', () => {
  it('fills dedicated slots first, then flex, including K and DEF', () => {
    const proj = {
      qb: { position: 'QB', points: 20 },
      rb1: { position: 'RB', points: 15 },
      rb2: { position: 'RB', points: 12 },
      wr1: { position: 'WR', points: 14 },
      te: { position: 'TE', points: 9 },
      k: { position: 'K', points: 8 },
      dst: { position: 'DEF', points: 7 },
    };
    const players = Object.keys(proj);
    // RB slot takes rb1; flex takes rb2 (12) over nothing better; WR takes wr1
    expect(bestLineupPoints(players, proj, ['QB', 'RB', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN', 'BN'])).toBe(20 + 15 + 14 + 9 + 12 + 8 + 7);
  });

  it('ignores players without projections and leaves unfillable slots empty', () => {
    expect(bestLineupPoints(['x'], { qb: { position: 'QB', points: 20 } }, ['QB', 'RB'])).toBe(0);
  });
});

describe('playerValue', () => {
  it('blends his projection with his season points per game, padded with 3 games of projection', () => {
    // 4 games, 80 points: (80 + 3 * 15) / 7 = 17.86 per game; half of that plus half of 15
    expect(playerValue(15, 80, 4)).toBeCloseTo(0.5 * 15 + 0.5 * (125 / 7));
  });

  it('is his projection before he has played', () => {
    expect(playerValue(12, 0, 0)).toBeCloseTo(12);
  });

  it('is nothing when he is projected for nothing (bye, out)', () => {
    expect(playerValue(0, 120, 5)).toBe(0);
  });
});

describe('teamStrength', () => {
  const scores = { 1: [120, 130], 2: [80, 90] };

  it('uses shrunk season form without lineups', () => {
    const { meanByWeek, spread } = teamStrength(scores, [3, 4], null);
    // league 105; team 1: (250 + 2*105) / 4 = 115
    expect(meanByWeek[3][1]).toBeCloseTo(115);
    expect(meanByWeek[4][2]).toBeCloseTo(95);
    expect(spread).toBe(15); // floored
  });

  it('is the league average plus 75% of how far each lineup is from the average lineup', () => {
    // Week 3: team 1 has players on bye; week 4 it's back to full strength
    const { meanByWeek } = teamStrength(scores, [3, 4], { 3: { 1: 100, 2: 140 }, 4: { 1: 140, 2: 140 } });
    // Week 3: average lineup 120; team 1 is 20 below, team 2 20 above the league's 105
    expect(meanByWeek[3][1]).toBeCloseTo(105 - 0.75 * 20);
    expect(meanByWeek[3][2]).toBeCloseTo(105 + 0.75 * 20);
    // Week 4: equal lineups -> both at the league average; past scoring doesn't count
    expect(meanByWeek[4][1]).toBeCloseTo(105);
    expect(meanByWeek[4][2]).toBeCloseTo(105);
  });

  it("falls back to form for a week missing a team's lineup", () => {
    const { meanByWeek } = teamStrength(scores, [3], { 3: { 1: 100 } });
    expect(meanByWeek[3][1]).toBeCloseTo(115);
  });
});

describe('fittedStrength', () => {
  const scores = { 1: [120, 130], 2: [80, 90] };
  const lineups = { 3: { 1: 100, 2: 140 }, 4: { 1: 140, 2: 140 } };

  it('is the league average plus the fitted weights on the lineup gap and the points-per-game gap', () => {
    const c = fittedWeights(3);
    const r = fittedStrength(scores, [3, 4, 15], [3, 4], lineups, 3)!;
    // league 105; lineups average 120 (team 1) and 140 (team 2): gap -10 / +10; ppg 125 / 85: gap +20 / -20
    expect(r.meanByWeek[3][1]).toBeCloseTo(105 - 10 * c.lineup + 20 * c.ppg);
    expect(r.meanByWeek[3][2]).toBeCloseTo(105 + 10 * c.lineup - 20 * c.ppg);
    // the same every week, playoff weeks included
    expect(r.meanByWeek[15][1]).toBeCloseTo(r.meanByWeek[3][1]);
    expect(r.spread).toBe(15);
    expect(r.teamSpread).toBe(c.tau);
  });

  it('uses the nearest fitted week outside the weeks fitted', () => {
    expect(fittedWeights(1)).toEqual(fittedWeights(3));
    expect(fittedWeights(17)).toEqual(fittedWeights(14));
  });

  it('is null without a lineup for every team', () => {
    expect(fittedStrength(scores, [3], [3], { 3: { 1: 100 } }, 3)).toBeNull();
  });
});

describe('singleGameModel', () => {
  const scores = { 1: [120, 130], 2: [80, 90] };
  const lineups = { 3: { 1: 100, 2: 140 }, 4: { 1: 140, 2: 140 } };

  it("is each week's single-game lineup weight on that week's lineup gap plus the points-per-game weight", () => {
    const g = singleGameModel(scores, [3, 4], lineups, 2)!;
    const next = singleGameWeights(3, 1);
    const later = singleGameWeights(3, 2);
    // week 3 (next week): lineups 100 / 140 -> gaps -20 / +20; ppg 125 / 85 -> +20 / -20
    expect(g.meanByWeek[3][1]).toBeCloseTo(-20 * next.lineup + 20 * next.ppg);
    expect(g.meanByWeek[4][1]).toBeCloseTo(20 * later.ppg); // equal lineups in week 4
    expect(g.spreadByWeek[3]).toBe(next.sd);
    expect(g.lineupWeightByWeek[4]).toBe(later.lineup);
    // next week's lineup counts more than a later week's
    expect(next.lineup).toBeGreaterThan(later.lineup);
  });

  it('is null without a lineup for every team', () => {
    expect(singleGameModel(scores, [3], { 3: { 1: 100 } }, 2)).toBeNull();
  });
});

describe('simulatePlayoffOdds', () => {
  const teams = [team(1, 1, 3, 1), team(2, 1, 2, 2), team(3, 1, 1, 3), team(4, 2, 3, 1), team(5, 2, 2, 2), team(6, 2, 1, 3)];
  const remaining: RemainingGame[] = [
    { week: 5, a: 1, b: 2 }, { week: 5, a: 3, b: 4 }, { week: 5, a: 5, b: 6 },
    { week: 6, a: 1, b: 3 }, { week: 6, a: 2, b: 5 }, { week: 6, a: 4, b: 6 },
  ];
  const perTeam = { 1: 110, 2: 100, 3: 100, 4: 100, 5: 100, 6: 90 };
  const mean = { 5: perTeam, 6: perTeam };

  it('gives playoff odds for the seasons where a team wins out', () => {
    const { teams: odds } = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 4000);
    // 1 at 3-1 wins out to 5-1: in every time
    expect(odds[1].ifWinOut).toBe(1);
    // Winning out can only help
    for (const o of Object.values(odds)) if (o.ifWinOut !== null) expect(o.ifWinOut).toBeGreaterThanOrEqual(o.playoffs - 0.02);
  });

  it('produces consistent totals', () => {
    const { teams: odds } = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 4000);
    const sum = (f: (o: (typeof odds)[number]) => number) => Object.values(odds).reduce((s, o) => s + f(o), 0);
    expect(sum((o) => o.playoffs)).toBeCloseTo(3);
    expect(sum((o) => o.division)).toBeCloseTo(2);
    expect(sum((o) => o.bye)).toBeCloseTo(1);
    for (const o of Object.values(odds)) expect(o.seedOdds.reduce((s, v) => s + v, 0)).toBeCloseTo(o.playoffs);
  });

  it('always gives a picked result, and leaves the odds alone without picks', () => {
    // Week 6: 4 v 6 is game index 5; team 6 (90) picked over team 4 (100)
    const plain = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 4000, 7);
    const picked = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 4000, 7, undefined, true, 0, { 5: 6 });
    const none = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 4000, 7, undefined, true, 0, {});
    // Team 6 plays two games; picked to win one, its expected wins rise by its chance of losing it
    expect(picked.teams[6].expectedWins - plain.teams[6].expectedWins).toBeGreaterThan(0.5);
    expect(picked.teams[4].expectedWins).toBeLessThan(plain.teams[4].expectedWins - 0.5);
    expect(none.teams[1].playoffs).toBe(plain.teams[1].playoffs);
    // Games not picked keep their draws: teams outside the picked game win exactly as often
    for (const id of [1, 2, 3, 5]) expect(picked.teams[id].expectedWins).toBe(plain.teams[id].expectedWins);
  });

  it('draws a picked upset from the model given the result, not by swapping', () => {
    // A 100-point team picked over a 130-point one, sd 25: given the upset, E[a] = 124.9, E[b] = 105.1
    const normal = (() => {
      let s = 12345;
      const u = () => ((s = (s * 1103515245 + 12345) % 2147483648) + 1) / 2147483649;
      return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
    })();
    let ta = 0;
    let tb = 0;
    const n = 40000;
    for (let i = 0; i < n; i++) {
      const [a, b] = pickedScores(() => [100 + 25 * normal(), 130 + 25 * normal()], true);
      expect(a).toBeGreaterThanOrEqual(b);
      ta += a;
      tb += b;
    }
    expect(ta / n).toBeCloseTo(124.9, 0);
    expect(tb / n).toBeCloseTo(105.1, 0);
  });

  it('is deterministic for a given seed', () => {
    const a = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7);
    const b = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7);
    expect(a.teams[1].playoffs).toBe(b.teams[1].playoffs);
  });

  it('leaves the odds unchanged without persistent team uncertainty, and evens them out with it', () => {
    const plain = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7);
    const zero = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7, undefined, true, 0);
    expect(zero.teams[1].playoffs).toBe(plain.teams[1].playoffs);
    const wide = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 8000, 7, undefined, true, 30);
    const base = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 8000, 7);
    // the favorite's odds come down when team strength is uncertain
    expect(wide.teams[1].playoffs).toBeLessThan(base.teams[1].playoffs);
  });

  it('holds picked results fixed, and changes nothing without picks', () => {
    const plain = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7);
    const none = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7, undefined, true, 0, {});
    expect(none.teams).toEqual(plain.teams);
    // Team 6 wins both its games: always 2 more wins, and better odds than without the picks
    const picked = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7, undefined, true, 0, { 2: 6, 5: 6 });
    expect(picked.teams[6].expectedWins).toBe(2);
    expect(picked.teams[5].expectedWins).toBeLessThan(plain.teams[5].expectedWins);
    expect(picked.teams[6].playoffs).toBeGreaterThan(plain.teams[6].playoffs);
  });

  it('plays the week being played at its live odds, leaving every other game alone', () => {
    const plain = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 20000, 7);
    // Team 1 (the favorite before kickoff) trails live: 20% to win, given with the teams the other way round
    const live = [{ week: 5, a: 2, b: 1, aMean: 120, bMean: 105, sd: 15, aWins: 0.8 }];
    const withLive = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 20000, 7, undefined, true, 0, undefined, live);
    const lost = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 20000, 7, undefined, true, 0, { 0: 2 });
    // The week-6 draws line up, so the difference is how often team 1 won its live game
    expect(withLive.teams[1].expectedWins - lost.teams[1].expectedWins).toBeCloseTo(0.2, 1);
    for (const id of [3, 4, 5, 6]) expect(withLive.teams[id].expectedWins).toBe(plain.teams[id].expectedWins);
    expect(withLive.teams[1].playoffs).toBeLessThan(plain.teams[1].playoffs);
    // A finished game is always its real result
    const final = [{ week: 5, a: 1, b: 2, aMean: 98, bMean: 104, sd: 0, aWins: 0 }];
    const done = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7, undefined, true, 0, undefined, final);
    const forced = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 2000, 7, undefined, true, 0, { 0: 2 });
    for (const id of [1, 2, 3, 4, 5, 6]) expect(done.teams[id].expectedWins).toBe(forced.teams[id].expectedWins);
    // A decided game has no win/loss split to report, so it can't be a rooting interest
    expect(done.nextWeekGames[0].settled).toBe(true);
    expect(done.nextWeekGames[1].settled).toBe(false);
    expect(done.teams[1].ifWin).toBeNull();
    expect(done.teams[3].ifWin).not.toBeNull();
  });

  it('finds and moves live games', () => {
    const g = { week: 5, a: 2, b: 1, aMean: 120, bMean: 105, sd: 15, aWins: 0.8 };
    expect(liveGameFor([g], 5, 1, 2)).toMatchObject({ a: 1, b: 2, aMean: 105, bMean: 120, aWins: expect.closeTo(0.2, 9) });
    expect(liveGameFor([g], 6, 1, 2)).toBeNull();
    // 6 more points for a, at sd 15, moves its z by 0.4
    const moved = shiftedLiveGame(g, 6, 0);
    expect(moved.aMean).toBe(126);
    expect(moved.aWins).toBeCloseTo(normalCdf(0.8416 + 0.4), 3);
    expect(shiftedLiveGame(g, 0, 0)).toBe(g);
  });

  it('reports how this week changes the odds', () => {
    const { teams: odds, nextWeekGames } = simulatePlayoffOdds(teams, remaining, FORMAT, mean, 20, 4000);
    expect(nextWeekGames.map((g) => g.week)).toEqual([5, 5, 5]);
    expect(odds[2].ifWin!.playoffs).toBeGreaterThan(odds[2].ifLoss!.playoffs);
    expect(odds[2].ifWin!.division).toBeGreaterThanOrEqual(odds[2].ifLoss!.division);
  });
});

describe('statusFor', () => {
  const div = new Map([[1, 1], [2, 1], [3, 1], [4, 2], [5, 2], [6, 2]]);
  const rec = (r: number[]) => new Map(r.map((v, i) => [i + 1, v]));

  it('division winner is in', () => {
    expect(statusFor(1, rec([9, 5, 5, 8, 7, 4]), div, FORMAT)).toEqual({ playoffs: 'in', division: 'in' });
  });

  it('a tie for a division lead or the last spot depends on points', () => {
    // 1 and 2 tie for division 1; wild card: 1 spot
    expect(statusFor(1, rec([7, 7, 2, 9, 3, 1]), div, FORMAT)).toEqual({ playoffs: 'in', division: 'points' });
    // 2 and 5 tie for the wild card behind division winners 1 and 4
    expect(statusFor(2, rec([9, 6, 2, 9, 6, 1]), div, FORMAT).playoffs).toBe('points');
  });

  it('out when too many non-winners are ahead', () => {
    expect(statusFor(3, rec([9, 8, 2, 9, 8, 1]), div, FORMAT)).toEqual({ playoffs: 'out', division: 'out' });
  });
});

describe('playoffScenarios', () => {
  // One week left. Div 1: 1 (8-4), 2 (7-5), 3 (3-9). Div 2: 4 (9-3), 5 (6-6), 6 (2-10).
  const teams = [team(1, 1, 8, 4), team(2, 1, 7, 5), team(3, 1, 3, 9), team(4, 2, 9, 3), team(5, 2, 6, 6), team(6, 2, 2, 10)];
  const lastWeek: RemainingGame[] = [{ week: 13, a: 1, b: 2 }, { week: 13, a: 3, b: 5 }, { week: 13, a: 4, b: 6 }];

  it('finds clinches, eliminations and what each team needs', () => {
    const s = playoffScenarios(teams, lastWeek, FORMAT);
    expect(s[4]).toMatchObject({ exact: true, clinchedPlayoffs: true, clinchedDivision: true });
    expect(s[1]).toMatchObject({ clinchedPlayoffs: true, clinchedDivision: false, winOutAndDivision: true });
    expect(s[3]).toMatchObject({ eliminated: true, eliminatedFromDivision: true });
    expect(s[6].eliminated).toBe(true);
    // If 2 beats 1 they're both 8-5 and the loser of that points tiebreak is
    // still the wild card, so a win gets 2 in. If 2 loses (7-6) and 5 wins
    // (7-6), the wild card comes down to points.
    expect(s[2]).toMatchObject({ clinchedPlayoffs: false, winOutAndIn: true });
    // 5 isn't out yet, but even winning only gets it to a points tiebreak, and
    // only if 2 loses
    expect(s[5]).toMatchObject({ eliminated: false, winOutAndIn: false, winOutPointsAtWorst: false });
  });

  it('identifies win-and-in and the help a team needs', () => {
    // 3 teams chasing one wild card with one week left
    const t = [team(1, 1, 10, 2), team(2, 1, 7, 5), team(3, 1, 7, 5), team(4, 2, 10, 2), team(5, 2, 6, 6), team(6, 2, 2, 10)];
    const games: RemainingGame[] = [{ week: 13, a: 2, b: 4 }, { week: 13, a: 3, b: 6 }, { week: 13, a: 1, b: 5 }];
    const s = playoffScenarios(t, games, FORMAT);
    // 2 wins -> 8-5; 3 can also reach 8-5: 2 needs 3 to lose, or wins on points
    expect(s[2].winOutAndIn).toBe(false);
    expect(s[2].winOutPointsAtWorst).toBe(true);
    expect(s[2].helpNeeded).toEqual([{ winner: 6, loser: 3, week: 13 }]);
    // ... and the team it could tie is 3
    expect(s[2].winOutTies).toEqual([3]);
    // 5 at best 7-6 can tie 2 and 3 only if both lose: depends on points at best
    expect(s[5].eliminated).toBe(false);
    expect(s[5].winOutAndIn).toBe(false);
  });

  it('uses safe bounds when too many games remain to enumerate', () => {
    const t = [team(1, 1, 9, 0), team(2, 1, 0, 9), team(3, 1, 0, 9), team(4, 2, 5, 4), team(5, 2, 4, 5), team(6, 2, 4, 5)];
    const games: RemainingGame[] = [];
    for (let w = 10; w <= 16; w++) games.push({ week: w, a: 1, b: 2 }, { week: w, a: 3, b: 4 }, { week: w, a: 5, b: 6 });
    const s = playoffScenarios(t, games, FORMAT);
    expect(s[1].exact).toBe(false);
    // 1 at 9 wins can be caught by nobody in its division (rivals max 7)
    expect(s[1].clinchedDivision).toBe(true);
    expect(s[4].clinchedPlayoffs).toBe(false);
    expect(s[4].eliminated).toBe(false);
  });

  it('enumerates three weeks of a 12-team league quickly', () => {
    const t = Array.from({ length: 12 }, (_, i) => team(i + 1, (i % 3) + 1, 5 + (i % 4), 6 - (i % 4)));
    const games: RemainingGame[] = [];
    for (let w = 12; w <= 14; w++) for (let k = 0; k < 6; k++) games.push({ week: w, a: ((k + w) % 12) + 1, b: ((k + w + 6) % 12) + 1 });
    const start = Date.now();
    const s = playoffScenarios(t, games, { playoffTeams: 6, hasDivisions: true, byes: 2 });
    expect(Object.values(s).every((x) => x.exact)).toBe(true);
    expect(Date.now() - start).toBeLessThan(10000);
  });
});

describe('pointsRaces', () => {
  it('finds teams level on record across the playoff line and for division leads', () => {
    const t = [team(1, 1, 8, 4, 1500), team(2, 1, 8, 4, 1400), team(3, 1, 7, 5, 1300), team(4, 2, 9, 3), team(5, 2, 7, 5, 1350), team(6, 2, 2, 10)];
    const r = pointsRaces(t, FORMAT);
    // Division 1 lead decided on points: 1 ahead of 2 by 100
    expect(r[1]).toContainEqual({ rival: 2, margin: 100, kind: 'division' });
    expect(r[2]).toContainEqual({ rival: 1, margin: -100, kind: 'division' });
    // Wild card is 2 (8-4); no one else at 8-4 outside, so no cutoff race
    expect(r[5]).toBeUndefined();
  });
});

describe('toilet bowl', () => {
  it('seeds non-playoff teams worst first, ties going to fewer points for', () => {
    const teams = [
      team(1, 0, 9, 1), team(2, 0, 3, 7, 900), team(3, 0, 5, 5, 1200),
      team(4, 0, 5, 5, 1100), team(5, 0, 1, 9), team(6, 0, 8, 2),
    ];
    // Playoff seeds 1 and 6; of the rest, 5 is worst, then 2, then 4 (5-5, fewer points) before 3
    expect(toiletSeeds(teams, [1, 6])).toEqual([5, 2, 4, 3]);
  });

  it('builds the lower-score-advances bracket', () => {
    const games = projectedToiletBracket([21, 22, 23, 24, 25, 26], 15);
    expect(games.map((g) => g.label)).toEqual(['Round 1', 'Round 1', 'Semifinal', 'Semifinal', 'Last-place game']);
    expect(games[0]).toMatchObject({ top: { seed: 4, rosterId: 24 }, bottom: { seed: 5, rosterId: 25 } });
    expect(games[1]).toMatchObject({ top: { seed: 3 }, bottom: { seed: 6 } });
    expect(games[2]).toMatchObject({ week: 16, top: { seed: 1, rosterId: 21 }, bottom: { from: 'Lower score of 4 v 5' } });
    expect(games[4].week).toBe(17);
    expect(projectedToiletBracket([1, 2, 3], 15)).toEqual([]);
  });

  // 12 teams, 6 playoff spots, so 6 in the toilet bowl
  const twelve = Array.from({ length: 12 }, (_, i) => team(i + 1, (i % 3) + 1, 6, 6));
  const games: RemainingGame[] = [];
  for (let k = 0; k < 6; k++) games.push({ week: 14, a: k + 1, b: k + 7 });
  const means = (weakest: number) => {
    const m: Record<number, number> = {};
    for (let i = 1; i <= 12; i++) m[i] = i === weakest ? 60 : 110;
    return { 14: m, 15: m, 16: m, 17: m };
  };
  const big: PlayoffFormat = { playoffTeams: 6, hasDivisions: true, byes: 2 };

  it('simulates last place when the toilet bowl has six teams', () => {
    const { teams: odds } = simulatePlayoffOdds(twelve, games, big, means(12), 20, 4000, 1, 15);
    const total = Object.values(odds).reduce((s, o) => s + (o.lastPlace ?? 0), 0);
    expect(total).toBeCloseTo(1);
    // Two toilet bowl byes per season
    expect(Object.values(odds).reduce((s, o) => s + (o.toiletBye ?? 0), 0)).toBeCloseTo(2);
    // The far weakest team is the most likely to be one of the two worst
    expect(odds[12].toiletBye!).toBeGreaterThan(0.5);
    const ranked = Object.values(odds).sort((a, b) => (b.lastPlace ?? 0) - (a.lastPlace ?? 0));
    // The far weakest team is the most likely to finish last
    expect(ranked[0].rosterId).toBe(12);
  });

  it('simulates the championship: higher score advances', () => {
    // 12 is far stronger than everyone this time
    const strong: Record<number, number> = {};
    for (let i = 1; i <= 12; i++) strong[i] = i === 12 ? 200 : 100;
    const m = { 14: strong, 15: strong, 16: strong, 17: strong };
    const { teams: odds } = simulatePlayoffOdds(twelve, games, big, m, 20, 4000, 1, 15);
    const total = Object.values(odds).reduce((s, o) => s + (o.champion ?? 0), 0);
    expect(total).toBeCloseTo(1);
    // Champion must have made the playoffs
    for (const o of Object.values(odds)) expect(o.champion!).toBeLessThanOrEqual(o.playoffs + 1e-9);
    expect(odds[12].champion!).toBeGreaterThan(0.8);
  });

  it('splits every outcome by this week\'s result, consistent with the overall odds', () => {
    const { teams: odds } = simulatePlayoffOdds(twelve, games, big, means(12), 20, 6000, 3, 15);
    const o = odds[12];
    // Team 12 plays team 6 in week 14: winning helps the title, losing hurts in the toilet bowl
    expect(o.ifWin!.champion!).toBeGreaterThanOrEqual(o.ifLoss!.champion!);
    expect(o.ifLoss!.lastPlace!).toBeGreaterThan(o.ifWin!.lastPlace!);
    // Overall odds sit between the two branches
    for (const k of ['playoffs', 'lastPlace'] as const) {
      const lo = Math.min(o.ifWin![k]!, o.ifLoss![k]!) - 1e-9;
      const hi = Math.max(o.ifWin![k]!, o.ifLoss![k]!) + 1e-9;
      expect(o[k]!).toBeGreaterThanOrEqual(lo);
      expect(o[k]!).toBeLessThanOrEqual(hi);
    }
  });

  it('can skip the toilet bowl but still simulate the championship', () => {
    const { teams: odds } = simulatePlayoffOdds(twelve, games, big, means(12), 20, 500, 1, 15, false);
    expect(odds[1].lastPlace).toBeNull();
    expect(odds[1].toiletBye).toBeNull();
    expect(odds[1].champion).not.toBeNull();
  });

  it('leaves last place out without a playoff start week or a six-team toilet bowl', () => {
    expect(simulatePlayoffOdds(twelve, games, big, means(12), 20, 500, 1).teams[1].lastPlace).toBeNull();
    expect(simulatePlayoffOdds(twelve, games, big, means(12), 20, 500, 1).teams[1].champion).toBeNull();
    const t6 = twelve.slice(0, 6);
    const g6: RemainingGame[] = [{ week: 14, a: 1, b: 2 }];
    expect(simulatePlayoffOdds(t6, g6, { playoffTeams: 3, hasDivisions: false, byes: 1 }, means(6), 20, 500, 1, 15).teams[1].lastPlace).toBeNull();
  });
});

describe('formatOdds', () => {
  it('uses one decimal under 10% and over 90%, whole numbers between', () => {
    expect(formatOdds(0.014)).toBe('1.4%');
    expect(formatOdds(0.073)).toBe('7.3%');
    expect(formatOdds(0.36)).toBe('36%');
    expect(formatOdds(0.497)).toBe('50%');
    expect(formatOdds(0.984)).toBe('98.4%');
    expect(formatOdds(0.9961)).toBe('99.6%');
  });

  it('handles the edges', () => {
    expect(formatOdds(0)).toBe('0%');
    expect(formatOdds(1)).toBe('100%');
    expect(formatOdds(0.0004)).toBe('<0.1%');
    expect(formatOdds(0.9996)).toBe('>99.9%');
    expect(formatOdds(0.0996)).toBe('10%');
    expect(formatOdds(0.9004)).toBe('90%');
  });
});

// Two of our league's real snapshots (2025 week 8, 2024 week 5, with divisions) and the Python
// reference's odds from 200,000 simulated seasons (scripts/backtests/export_model.py --fixture)
describe('fitted model parity with the Python reference', () => {
  for (const fx of fittedOdds) {
    it(`matches ${fx.season} week ${fx.snapshotWeek} within simulation error`, () => {
      expect(fittedWeights(fx.snapshotWeek)).toEqual(fx.model);
      const weeks = Array.from({ length: fx.regularSeasonEnd - fx.snapshotWeek + 1 }, (_, i) => fx.snapshotWeek + i);
      const lineups = fx.lineups as unknown as Record<number, Record<number, number>>;
      const r = fittedStrength(fx.weeklyScores as unknown as Record<number, number[]>, weeks, weeks, lineups, fx.snapshotWeek)!;
      expect(r.spread).toBeCloseTo(fx.spread, 6);
      const teams: OddsTeam[] = fx.teams.map((t) => ({ ...t, teamName: '', username: '' }));
      const { teams: odds } = simulatePlayoffOdds(teams, fx.remaining, fx.format, r.meanByWeek, r.spread, 20000, 1, undefined, true, r.teamSpread);
      const ref = fx.reference as Record<string, { playoffs: number; bye: number }>;
      for (const t of fx.teams) {
        // 20,000 seasons: sd at most 0.0035 per probability; 0.015 is over 4 sd
        expect(Math.abs(odds[t.rosterId].playoffs - ref[t.rosterId].playoffs)).toBeLessThan(0.015);
        expect(Math.abs(odds[t.rosterId].bye - ref[t.rosterId].bye)).toBeLessThan(0.015);
      }
    });
  }
});


describe('strengthRanks', () => {
  it('ranks by expected score, with rank intervals that widen with uncertainty', () => {
    const means = { 1: 120, 2: 110, 3: 109, 4: 90 };
    const sure = strengthRanks(means, 0);
    expect([1, 2, 3, 4].map((id) => sure[id].rank)).toEqual([1, 2, 3, 4]);
    expect(sure[2]).toMatchObject({ rankLow: 2, rankHigh: 2 });
    const unsure = strengthRanks(means, 8);
    // 2 and 3 are a point apart: either could be second or third
    expect(unsure[2].rankLow).toBeLessThanOrEqual(2);
    expect(unsure[2].rankHigh).toBeGreaterThanOrEqual(3);
    expect(unsure[3].rankLow).toBeLessThanOrEqual(2);
    expect(unsure[4].rankHigh).toBe(4);
  });

  it('keeps the ranges open late in the season', () => {
    // Measured over the remaining weeks incl. the playoffs, uncertainty stays near 9 all season
    expect(rankTau(3)).toBeGreaterThan(8);
    expect(rankTau(14)).toBeGreaterThan(8);
    expect(rankTau(14)).toBeLessThanOrEqual(rankTau(3));
  });
});

describe('withinScenarios', () => {
  const team = (rosterId: number, playoffs: number, division: number) =>
    ({ rosterId, playoffs, division, bye: 0, seedOdds: [], ifWin: null, ifLoss: null, lastPlace: null, champion: null, toiletBye: null }) as unknown as TeamOdds;
  const sc = (rosterId: number, over: Partial<TeamScenarios>): TeamScenarios => ({
    rosterId, exact: true, clinchedPlayoffs: false, eliminated: false, clinchedDivision: false, eliminatedFromDivision: false,
    winOutAndIn: null, winOutPointsAtWorst: null, winOutAndDivision: null, helpNeeded: [], winOutTies: [], ...over,
  });
  const odds = { teams: { 1: team(1, 0, 0), 2: team(2, 1, 1), 3: team(3, 0, 0), 4: team(4, 0.4, 0) }, nextWeekGames: [], sims: 100 } as unknown as OddsResult;

  it('never shows 0% while a team has a way in, nor 100% before a clinch', () => {
    const out = withinScenarios(odds, { 1: sc(1, {}), 2: sc(2, {}), 3: sc(3, { eliminated: true, eliminatedFromDivision: true }), 4: sc(4, { exact: false }) });
    expect(out.teams[1].playoffs).toBe(STILL_POSSIBLE);
    expect(out.teams[1].division).toBe(STILL_POSSIBLE);
    expect(out.teams[2].playoffs).toBe(1 - STILL_POSSIBLE);
    expect(out.teams[3].playoffs).toBe(0);
    // Not exact: left as simulated
    expect(out.teams[4]).toEqual(odds.teams[4]);
  });

  it('keeps clinched teams at 100%', () => {
    expect(withinScenarios(odds, { 2: sc(2, { clinchedPlayoffs: true, clinchedDivision: true }) }).teams[2].playoffs).toBe(1);
  });
});

describe('withFinishedLive', () => {
  const t = (rosterId: number, wins: number, losses: number, pointsFor: number) =>
    ({ rosterId, wins, losses, ties: 0, pointsFor, division: 1, teamName: '', username: '' }) as unknown as OddsTeam;
  const teams = [t(1, 5, 5, 1000), t(2, 5, 5, 1000), t(3, 5, 5, 1000), t(4, 5, 5, 1000)];
  const remaining = [{ week: 12, a: 1, b: 2 }, { week: 12, a: 3, b: 4 }, { week: 13, a: 1, b: 3 }];
  const live = [
    { week: 12, a: 2, b: 1, aMean: 90, bMean: 120, sd: 0, aWins: 0 },
    { week: 12, a: 3, b: 4, aMean: 100, bMean: 95, sd: 10, aWins: 0.6 },
  ];

  it("counts the week's finished games and leaves the rest to play", () => {
    const out = withFinishedLive(teams, remaining, live, 12);
    const by = (id: number) => out.teams.find((x) => x.rosterId === id)!;
    // Game 1 v 2 is over (listed the other way round): 1 won 120-90
    expect([by(1).wins, by(1).losses, by(1).pointsFor]).toEqual([6, 5, 1120]);
    expect([by(2).wins, by(2).losses, by(2).pointsFor]).toEqual([5, 6, 1090]);
    // 3 v 4 still going, and next week's game: still to play
    expect(out.remaining).toEqual([remaining[1], remaining[2]]);
    expect(by(3).wins).toBe(5);
  });
});

describe('playoffScenarios: the fewest wins that clinch', () => {
  // Small random leagues, checked against a brute force: "in for sure" with k wins means every outcome
  // where the team wins k or more of its games leaves fewer than the playoff spots' worth of teams level or ahead
  const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  it('matches a brute force on random leagues', () => {
    const rand = rng(7);
    for (let trial = 0; trial < 30; trial++) {
      const n = 6;
      const teams = Array.from({ length: n }, (_, i) => ({ rosterId: i + 1, wins: Math.floor(rand() * 8), losses: 0, ties: 0, pointsFor: 1000 + i, division: 0, teamName: '', username: '' }) as unknown as OddsTeam);
      const remaining = [13, 14].flatMap((week) => [[1, 2], [3, 4], [5, 6]].map(([a, b]) => (week === 14 ? { week, a, b: b === 2 ? 4 : b === 4 ? 6 : 2 } : { week, a, b })));
      const format = { playoffTeams: 3, hasDivisions: false, byes: 0 } as PlayoffFormat;
      const sc = playoffScenarios(teams, remaining, format);
      for (const t of teams) {
        const mine = remaining.map((g, i) => [g, i] as const).filter(([g]) => g.a === t.rosterId || g.b === t.rosterId);
        const inWith = (k: number) => {
          for (let mask = 0; mask < 1 << remaining.length; mask++) {
            const rec = new Map(teams.map((x) => [x.rosterId, x.wins]));
            remaining.forEach((g, i) => rec.set(mask & (1 << i) ? g.a : g.b, rec.get(mask & (1 << i) ? g.a : g.b)! + 1));
            const won = mine.filter(([g, i]) => (mask & (1 << i) ? g.a : g.b) === t.rosterId).length;
            if (won < k) continue;
            const ahead = teams.filter((x) => x.rosterId !== t.rosterId && rec.get(x.rosterId)! >= rec.get(t.rosterId)!).length;
            if (ahead >= format.playoffTeams) return false;
          }
          return true;
        };
        const s = sc[t.rosterId];
        if (s.clinchedPlayoffs) continue;
        const expected = [1, 2].find((k) => k <= mine.length && inWith(k)) ?? null;
        expect(s.clinchWins ?? null, `trial ${trial} team ${t.rosterId}`).toBe(expected);
      }
    }
  });
});

describe('withinBranchScenarios', () => {
  // 4 teams, no divisions, 2 make it; one week left: 1 v 3 and 2 v 4
  const fmt: PlayoffFormat = { playoffTeams: 2, hasDivisions: false, byes: 0 };
  const teams = [team(1, 0, 8, 4, 1500), team(2, 0, 8, 4, 1400), team(3, 0, 7, 5, 1000), team(4, 0, 5, 7, 900)];
  const remaining: RemainingGame[] = [{ week: 13, a: 1, b: 3 }, { week: 13, a: 2, b: 4 }];
  const split = (playoffs: number) => ({ playoffs, division: 0, bye: 0, champion: null, lastPlace: null, toiletBye: null });
  const t = (rosterId: number, win: number, loss: number) =>
    ({ rosterId, playoffs: 0.1, division: 0, bye: 0, seedOdds: [], ifWin: split(win), ifLoss: split(loss), lastPlace: null, champion: null, toiletBye: null }) as unknown as TeamOdds;
  const odds = { teams: { 1: t(1, 1, 0.5), 2: t(2, 1, 0.5), 3: t(3, 0, 0), 4: t(4, 0, 0) }, nextWeekGames: [], sims: 100 } as unknown as OddsResult;

  it('shows a long shot after a result as still possible, and 0% only when it eliminates', () => {
    const out = withinBranchScenarios(odds, teams, remaining, fmt);
    // 3 beating 1 ties 1 at 8-5 (and 2 too if 2 loses): points could still put 3 in
    expect(out.teams[3].ifWin!.playoffs).toBe(STILL_POSSIBLE);
    // Losing leaves 3 at 7-6, behind both
    expect(out.teams[3].ifLoss!.playoffs).toBe(0);
    // 4 can't get in either way
    expect(out.teams[4].ifWin!.playoffs).toBe(0);
    // 1 winning clinches: stays 100%
    expect(out.teams[1].ifWin!.playoffs).toBe(1);
  });
});

describe('playoffScenarios: a clinched bye', () => {
  // Checked against a brute force: in a bye in every outcome even with x losing every tie on points
  const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  it('matches a brute force on random leagues, with and without divisions', () => {
    const rand = rng(11);
    let clinches = 0;
    for (let trial = 0; trial < 60; trial++) {
      const hasDivisions = trial % 2 === 0;
      const teams = Array.from({ length: 6 }, (_, i) => team(i + 1, hasDivisions ? (i % 2) + 1 : 0, Math.floor(rand() * 8), 0, 1000 + i));
      const remaining: RemainingGame[] = [
        { week: 13, a: 1, b: 2 }, { week: 13, a: 3, b: 4 }, { week: 13, a: 5, b: 6 },
        { week: 14, a: 1, b: 4 }, { week: 14, a: 3, b: 6 }, { week: 14, a: 5, b: 2 },
      ];
      const format: PlayoffFormat = { playoffTeams: 4, hasDivisions, byes: 2 };
      const sc = playoffScenarios(teams, remaining, format);
      for (const x of teams) {
        let always = true;
        for (let mask = 0; mask < 1 << remaining.length && always; mask++) {
          const after = teams.map((t) => ({ ...t, pointsFor: t.rosterId === x.rosterId ? 0 : t.pointsFor }));
          remaining.forEach((g, i) => after.find((t) => t.rosterId === (mask & (1 << i) ? g.a : g.b))!.wins++);
          if (seedTeams(after, format).seeds.indexOf(x.rosterId) >= format.byes || !seedTeams(after, format).seeds.includes(x.rosterId)) always = false;
        }
        expect(sc[x.rosterId].clinchedBye).toBe(always);
        if (always) clinches++;
      }
    }
    expect(clinches).toBeGreaterThan(5);
  });
});

describe('likeliestPaths', () => {
  const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const noPoints = { expected: () => 0, marginSd: () => 25 };
  /** In for sure at the end of these results: x losing every tie on points */
  const inFor = (teams: OddsTeam[], remaining: RemainingGame[], mask: number, x: number, format: PlayoffFormat) => {
    const after = teams.map((t) => ({ ...t, pointsFor: t.rosterId === x ? 0 : t.pointsFor }));
    remaining.forEach((g, i) => after.find((t) => t.rosterId === (mask & (1 << i) ? g.a : g.b))!.wins++);
    return seedTeams(after, format).seeds.includes(x);
  };

  it('finds sure paths, close to the likeliest of all, on random leagues', () => {
    const rand = rng(5);
    let checked = 0, best = 0;
    for (let trial = 0; trial < 40; trial++) {
      const hasDivisions = trial % 2 === 0;
      const teams = Array.from({ length: 6 }, (_, i) => team(i + 1, hasDivisions ? (i % 2) + 1 : 0, Math.floor(rand() * 6), 0, 1000 + i * 7));
      const remaining: RemainingGame[] = [
        { week: 13, a: 1, b: 2 }, { week: 13, a: 3, b: 4 }, { week: 13, a: 5, b: 6 },
        { week: 14, a: 1, b: 4 }, { week: 14, a: 3, b: 6 }, { week: 14, a: 5, b: 2 },
      ];
      const aWins = remaining.map(() => 0.15 + rand() * 0.7);
      const format: PlayoffFormat = { playoffTeams: 3, hasDivisions, byes: 0 };
      const paths = likeliestPaths(teams, remaining, format, aWins, noPoints);
      for (const t of teams) {
        const x = t.rosterId;
        const sure = [...Array(64).keys()].filter((m) => inFor(teams, remaining, m, x, format));
        if (sure.length === 64) {
          expect(paths[x]).toBeUndefined();
          continue;
        }
        // No sure way in: at most a path through a points tiebreak
        if (sure.length === 0) {
          expect(paths[x]?.certain ?? null).toBeNull();
          // Still alive on points (x winning every tie): a points path, the only way in
          const alive = [...Array(64).keys()].some((m) => {
            const after = teams.map((t) => ({ ...t, pointsFor: t.rosterId === x ? 1e6 : t.pointsFor }));
            remaining.forEach((g, i) => after.find((t) => t.rosterId === (m & (1 << i) ? g.a : g.b))!.wins++);
            return seedTeams(after, format).seeds.includes(x);
          });
          if (alive) {
            const pts = paths[x]!.onPoints!;
            expect(pts.pointsRivals.length).toBeGreaterThan(0);
            // Only what's needed even winning every tie: without any one result, it can end up out
            const fixed = pts.results.map((r) => [remaining.findIndex((g) => (g.a === r.winner && g.b === r.loser) || (g.b === r.winner && g.a === r.loser)), r.winner] as const);
            const inWinningTies = (m: number) => {
              const after = teams.map((t) => ({ ...t, pointsFor: t.rosterId === x ? 1e6 : t.pointsFor }));
              remaining.forEach((g, k) => after.find((t) => t.rosterId === (m & (1 << k) ? g.a : g.b))!.wins++);
              return seedTeams(after, format).seeds.includes(x);
            };
            for (const [i] of fixed) {
              const rest = fixed.filter(([k]) => k !== i);
              expect([...Array(64).keys()].some((m) => rest.every(([k, w]) => (m & (1 << k) ? remaining[k].a : remaining[k].b) === w) && !inWinningTies(m))).toBe(true);
            }
          }
          else expect(paths[x]).toBeUndefined();
          continue;
        }
        const path = paths[x]?.certain;
        expect(path).toBeTruthy();
        // Sure: every way the other games go, it's in
        const fixed = new Map(path!.results.map((r) => [remaining.findIndex((g) => (g.a === r.winner && g.b === r.loser) || (g.b === r.winner && g.a === r.loser)), r.winner]));
        for (let m = 0; m < 64; m++) {
          const consistent = [...fixed].every(([i, w]) => (m & (1 << i) ? remaining[i].a : remaining[i].b) === w);
          if (consistent) expect(inFor(teams, remaining, m, x, format)).toBe(true);
        }
        expect(path!.chance).toBeCloseTo(path!.results.reduce((p, r) => p * r.chance, 1), 10);
        // Only what's needed: without any one of its results, some way the other games go leaves it out
        for (const [i] of fixed) {
          const rest = [...fixed].filter(([k]) => k !== i);
          const someOut = [...Array(64).keys()].some(
            (m) => rest.every(([k, w]) => (m & (1 << k) ? remaining[k].a : remaining[k].b) === w) && !inFor(teams, remaining, m, x, format)
          );
          expect(someOut).toBe(true);
        }
        // The likeliest sure set of results of all, by brute force over every partial set (3^6)
        let opt = 0;
        for (let code = 0; code < 729; code++) {
          const pick = [...Array(6).keys()].map((i) => Math.floor(code / 3 ** i) % 3); // 0 free, 1 a wins, 2 b wins
          let chance = 1;
          pick.forEach((v, i) => (chance *= v === 0 ? 1 : v === 1 ? aWins[i] : 1 - aWins[i]));
          if (chance <= opt) continue;
          const all = sure.length && [...Array(64).keys()].every((m) => pick.some((v, i) => v !== 0 && (v === 1) !== !!(m & (1 << i))) || inFor(teams, remaining, m, x, format));
          if (all) opt = chance;
        }
        checked++;
        if (path!.chance >= opt - 1e-12) best++;
        expect(path!.chance).toBeLessThanOrEqual(opt + 1e-12);
        expect(path!.chance).toBeGreaterThan(opt * 0.5);
      }
    }
    expect(checked).toBeGreaterThan(30);
    // The search finds the likeliest one nearly always
    expect(best / checked).toBeGreaterThan(0.9);
  });

  it('offers a points path when the only ways in run through a tie on record', () => {
    // 1 (6-6) and 2 (6-6) for the last spot; both play a 9-3 team. Ties on record are certain to stay level
    const teams = [team(1, 0, 6, 6, 1500), team(2, 0, 6, 6, 1400), team(3, 0, 9, 3), team(4, 0, 9, 3), team(5, 0, 2, 10), team(6, 0, 2, 10)];
    const remaining: RemainingGame[] = [{ week: 13, a: 1, b: 3 }, { week: 13, a: 2, b: 4 }, { week: 13, a: 5, b: 6 }];
    const format: PlayoffFormat = { playoffTeams: 3, hasDivisions: false, byes: 0 };
    const p = likeliestPaths(teams, remaining, format, [0.3, 0.3, 0.5], { expected: () => 100, marginSd: () => 25 });
    // Sure: 1 wins and 2 loses (0.3 x 0.7); on points: either both lose or both win, 1 ahead by 100
    expect(p[1].certain!.chance).toBeCloseTo(0.21, 10);
    expect(p[1].onPoints).not.toBeNull();
    expect(p[1].onPoints!.pointsRivals).toEqual([2]);
    expect(p[1].onPoints!.results.map((r) => r.winner)).toEqual([4]);
    expect(p[1].onPoints!.pointsChance).toBeGreaterThan(0.99);
  });
});
