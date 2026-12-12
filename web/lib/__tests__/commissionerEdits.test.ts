import { describe, expect, it } from 'vitest';
import { scoreEdit, scoreEditsFor, withScoreEdits } from '../scoreEdits';
import { getWeeklyMatchups } from '../analyze/matchups';
import { buildSeedMap } from '../analyze/brackets';
import type { LeagueData, SleeperMatchup, SleeperRoster } from '../types';

const m = (roster_id: number, matchup_id: number, points: number, custom_points?: number | null): SleeperMatchup => ({ roster_id, matchup_id, points, custom_points });

describe('commissioner score edits', () => {
  it("replace a matchup's points and keep the lineup's own", () => {
    const [a, b] = withScoreEdits([m(1, 1, 98.5, 104), m(2, 1, 101.2, null)]);
    expect(a).toMatchObject({ points: 104, points_original: 98.5 });
    expect(b.points).toBe(101.2);
    expect(b.points_original).toBeUndefined();
    expect(scoreEdit(a)).toBe(5.5);
    expect(scoreEdit(b)).toBe(0);
  });

  it('touch only a week of matchups', () => {
    const data = [m(1, 1, 90, 95)];
    expect(scoreEditsFor('https://api.sleeper.app/v1/league/1/matchups/3', data)[0].points).toBe(95);
    expect(scoreEditsFor('https://api.sleeper.app/v1/league/1/rosters', data)[0].points).toBe(90);
  });

  it('decide the game and show on the weekly matchups', () => {
    const data = { matchups: { 3: withScoreEdits([m(1, 1, 98.5, 104), m(2, 1, 101.2)]) }, rosterToUserMap: {}, userMap: {}, rosters: [] } as unknown as LeagueData;
    const [game] = getWeeklyMatchups(data)[3];
    expect(game.winner).toBe('team1');
    expect(game.team1.edit).toBe(5.5);
    expect(game.team2.edit).toBeUndefined();
  });
});

describe('bracket seeds', () => {
  // Six playoff teams of eight, no divisions: by record, team r is seed r
  const roster = (id: number): SleeperRoster =>
    ({ roster_id: id, owner_id: `u${id}`, settings: { wins: 14 - id, losses: id, ties: 0, fpts: 1500 - id * 10, fpts_decimal: 0, fpts_against: 1400 }, players: [], starters: [] }) as unknown as SleeperRoster;
  const data = (winners: LeagueData['winnersBracket']): LeagueData =>
    ({
      league: { season: '2025', settings: { playoff_teams: 6, divisions: 0, playoff_week_start: 15 } },
      users: [],
      rosters: Array.from({ length: 8 }, (_, i) => roster(i + 1)),
      matchups: {},
      userMap: {},
      rosterToUserMap: {},
      lastScoredWeek: 14,
      availableSeasons: ['2025'],
      winnersBracket: winners,
    }) as unknown as LeagueData;
  const settings = { regularSeasonEnd: 14 } as Parameters<typeof buildSeedMap>[1];
  // Sleeper's six-team layout: 4 v 5 and 6 v 3 in round 1, 1 and 2 waiting
  const bracket = (s: number[]) => [
    { r: 1, m: 1, t1: s[3], t2: s[4] },
    { r: 1, m: 2, t1: s[5], t2: s[2] },
    { r: 2, m: 3, t1: s[0], t2_from: { w: 1 } },
    { r: 2, m: 4, t1: s[1], t2_from: { w: 2 } },
  ];

  it('follow the rules when Sleeper does', () => {
    const { seeds, ruleSeeds } = buildSeedMap(data(bracket([1, 2, 3, 4, 5, 6]) as LeagueData['winnersBracket']), settings);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((r) => seeds[r])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ruleSeeds).toEqual({});
  });

  it("take Sleeper's bracket where the commissioner reordered it, and keep the rule seeds", () => {
    // Teams 3 and 5 swapped
    const { seeds, ruleSeeds } = buildSeedMap(data(bracket([1, 2, 5, 4, 3, 6]) as LeagueData['winnersBracket']), settings);
    expect(seeds[5]).toBe(3);
    expect(seeds[3]).toBe(5);
    expect(ruleSeeds).toEqual({ 3: 3, 5: 5 });
  });
});

describe("Sleeper's float scores", () => {
  it('round an edit and ignore one that changes nothing', () => {
    const [a, b] = withScoreEdits([m(1, 1, 107.58, 108.08000183105469), m(2, 1, 123.38, 123.37999725341797)]);
    expect(a.points).toBe(108.08);
    expect(scoreEdit(a)).toBe(0.5);
    expect(b.points_original).toBeUndefined();
  });
});

describe('an edit during the live week', () => {
  it('stands when the live stats recount the lineup', async () => {
    const { withLivePoints } = await import('../analyze/live');
    const [edited] = withScoreEdits([
      { roster_id: 1, matchup_id: 1, points: 50, custom_points: 70, starters: ['a', 'b'], players: ['a', 'b'], players_points: { a: 20, b: 30 } },
    ] as unknown as SleeperMatchup[]);
    const [live] = withLivePoints([edited], { a: { pts_ppr: 25 } }, { pts_ppr: 1 });
    expect(live.points).toBe(70);
    // The lineup's own total follows the fresher stats
    expect(live.points_original).toBe(55);
    expect(scoreEdit(live)).toBe(15);
  });
});
