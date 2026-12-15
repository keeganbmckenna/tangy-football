// @vitest-environment node
import { describe, expect, it, beforeAll } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { addSeason, buildLeagueDb, createLeagueDb, dbSeasons, runQuery, scoredPoints, MAX_ROWS, type SeasonSource } from '@/lib/chat/leagueDb';
import { archivedSeason, hasArchivedSeason } from '@/lib/chat/archiveSource';

const rows = (db: DatabaseSync, sql: string) => {
  const r = runQuery(db, sql);
  if (!r.ok) throw new Error(r.error);
  return r.rows;
};

describe.runIf(hasArchivedSeason('2025'))('the league database, from the archived 2025 season', () => {
  let db: DatabaseSync;
  let source: SeasonSource;
  beforeAll(() => {
    source = archivedSeason('2025');
    db = buildLeagueDb({
      seasons: [source],
      legacy: [{ season: '2021', playoffTeams: 6, toiletLoser: 'x', teams: [{ owner: 'a', teamName: 'A', wins: 9, losses: 4, rank: 1, finish: 1 }] }],
      legacyChampions: [{ season: '2016', owner: 'b' }],
      odds: [],
      firstNames: {},
      generatedAt: '',
    });
  });

  it("scores every player the way Sleeper's lineups do", () => {
    // Every rostered player's week: points from his stats and the league's scoring = Sleeper's own
    const [[mismatches, total]] = rows(
      db,
      `SELECT SUM(ABS(l.points - pw.points) > 0.011), COUNT(*) FROM lineups l JOIN player_weeks pw
       ON pw.season = l.season AND pw.week = l.week AND pw.player_id = l.player_id WHERE l.week <= 14`
    ) as number[][];
    expect(total).toBeGreaterThan(2000);
    expect(mismatches / total).toBeLessThan(0.005);
  });

  it('records the games rostered players missed, not their byes', () => {
    // Joe Burrow, 2025: hurt in week 2, back in week 13; Cincinnati's bye was week 10
    const weeks = rows(db, `SELECT week FROM missed_games WHERE season = '2025' AND player_id = '6770' AND week <= 14 ORDER BY week`).map((r) => r[0]);
    expect(weeks).toEqual([3, 4, 5, 6, 7, 8, 9, 11, 12]);
    const [[healthy]] = rows(db, `SELECT healthy_projection FROM missed_games WHERE season = '2025' AND player_id = '6770' AND week = 3`) as number[][];
    expect(healthy).toBeGreaterThan(15);
    // A week he played has his projection beside his points
    const [[projected]] = rows(db, `SELECT projected FROM player_weeks WHERE season = '2025' AND player_id = '6770' AND week = 1`) as number[][];
    expect(projected).toBeGreaterThan(10);
  });

  it("matches each team's season points and record to Sleeper's", () => {
    for (const r of source.rosters) {
      const [[pf, wins]] = rows(
        db,
        `SELECT ROUND(SUM(points), 2), SUM(result = 'W') FROM games WHERE season = '2025' AND roster_id = ${r.roster_id} AND kind = 'regular'`
      ) as number[][];
      expect(pf).toBeCloseTo(r.settings.fpts + (r.settings.fpts_decimal ?? 0) / 100, 1);
      expect(wins).toBe(r.settings.wins);
    }
  });

  it('knows the champion and the lineups', () => {
    const final = source.winners!.find((g) => g.p === 1)!;
    const [[champ]] = rows(db, `SELECT roster_id FROM teams WHERE season = '2025' AND playoff_finish = 1`) as number[][];
    expect(champ).toBe(final.w);
    // Ten starters a week (the league's lineup), a defense among them
    const [[starters, defs]] = rows(db, `SELECT COUNT(*), SUM(position = 'DEF') FROM starters WHERE season = '2025' AND week = 1 AND roster_id = 1`) as number[][];
    expect(starters).toBe(10);
    expect(defs).toBe(1);
    // The best defense season by a starting lineup, the kind of question it's for
    const best = rows(db, `SELECT roster_id, ROUND(SUM(points), 2) AS pts FROM starters WHERE position = 'DEF' AND season = '2025' GROUP BY roster_id ORDER BY pts DESC LIMIT 1`);
    expect(best.length).toBe(1);
    // A free agent's week is there too
    const [[free]] = rows(db, `SELECT COUNT(*) FROM player_weeks WHERE season = '2025' AND rostered_by_roster_id IS NULL AND points > 10`) as number[][];
    expect(free).toBeGreaterThan(50);
    // Max points: never below what was scored
    const [[under]] = rows(db, `SELECT COUNT(*) FROM games WHERE max_points < points - 0.01`) as number[][];
    expect(under).toBe(0);
  });

  it('has transactions and the draft', () => {
    const [[trades]] = rows(db, `SELECT COUNT(*) FROM transactions WHERE type = 'trade' AND status = 'complete'`) as number[][];
    expect(trades).toBeGreaterThan(0);
    const [[picks, priced]] = rows(db, `SELECT COUNT(*), COUNT(amount) FROM draft_picks WHERE season = '2025'`) as number[][];
    expect(picks).toBe(source.draftPicks.length);
    expect(priced).toBe(picks);
  });

  it('only reads, and caps what it returns', () => {
    expect(runQuery(db, 'DELETE FROM teams')).toMatchObject({ ok: false });
    expect(runQuery(db, "SELECT 1; DROP TABLE teams")).toMatchObject({ ok: false });
    expect(runQuery(db, 'PRAGMA table_info(teams)')).toMatchObject({ ok: false });
    // A write that slips past the check is still refused by SQLite (query_only)
    expect(runQuery(db, "WITH x AS (SELECT 1) SELECT * FROM x")).toMatchObject({ ok: true });
    expect(() => db.exec('DELETE FROM teams')).toThrow();
    const many = runQuery(db, 'SELECT * FROM player_weeks');
    expect(many.ok && many.rows.length).toBe(MAX_ROWS);
    expect(many.ok && many.truncated).toBe(true);
    expect(runQuery(db, 'SELECT nope FROM teams')).toMatchObject({ ok: false });
    // A word like "update" inside a string is fine
    expect(runQuery(db, "SELECT 'update' AS word")).toMatchObject({ ok: true });
  });
});

describe('scoredPoints', () => {
  it('sums each stat times its setting', () => {
    expect(scoredPoints({ pass_yd: 250, pass_td: 2, rec: 3, gp: 1 }, { pass_yd: 0.04, pass_td: 4, rec: 0.5 })).toBe(19.5);
  });
});

describe.runIf(hasArchivedSeason('2024') && hasArchivedSeason('2025'))('building the database a season at a time', () => {
  it('adds a season again in place, and matches building it all at once', () => {
    const s24 = archivedSeason('2024');
    const s25 = archivedSeason('2025');
    const whole = buildLeagueDb({ seasons: [s24, s25], legacy: [], legacyChampions: [], odds: [], firstNames: {}, generatedAt: '' });
    const parts = createLeagueDb();
    addSeason(parts, s24, {});
    addSeason(parts, s25, {});
    // The current season is added again as it's played: no duplicates
    addSeason(parts, s25, {});
    const counts = (db: DatabaseSync) =>
      ['games', 'lineups', 'player_weeks', 'transactions', 'draft_picks', 'teams', 'managers', 'players'].map((t) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n);
    expect(counts(parts)).toEqual(counts(whole));
    expect(dbSeasons(parts)).toEqual(['2024', '2025']);
  });
});
