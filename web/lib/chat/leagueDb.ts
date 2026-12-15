/**
 * The league's history as a SQLite database the Ask chat queries (lib/chat/ask.ts): every Sleeper
 * season's teams, games, lineups, transactions and drafts, every NFL player's weekly points under
 * that season's scoring, the seasons before Sleeper, and the playoff odds week by week. Built in
 * memory from plain data (lib/chat/leagueSources.ts fetches it), so it's testable without Sleeper.
 * Opened read-only for queries: only one SELECT at a time, results capped.
 */

import { scoreEdit } from '@/lib/scoreEdits';
import { DatabaseSync } from 'node:sqlite';
import { bestLineupPoints } from '@/lib/analyze/playoffOdds';
import { bracketResults, postseasonKind } from '@/lib/analyze/history';
import { addSiteRows, createSiteTables, type SiteSources } from '@/lib/chat/siteTables';
import type { SleeperBracketMatchup, SleeperDraftPick, SleeperLeague, SleeperMatchup, SleeperRoster, SleeperTransaction, SleeperUser } from '@/lib/types';

/** One NFL player's week, as the stats endpoint gives it (only the fields kept) */
export interface StatRow {
  id: string;
  name: string;
  position: string;
  team: string | null;
  opponent: string | null;
  stats: Record<string, number>;
}

/** A player's Sleeper projection for a week, cut down */
export interface ProjectionRow {
  id: string;
  name: string;
  position: string;
  team: string | null;
  /** His NFL team has a game that week (not a bye); a player ruled out keeps the game but loses the opponent */
  game: boolean;
  stats: Record<string, number>;
}

export interface SeasonSource {
  league: SleeperLeague;
  users: SleeperUser[];
  rosters: SleeperRoster[];
  winners: SleeperBracketMatchup[] | null;
  losers: SleeperBracketMatchup[] | null;
  /** By week (index week - 1), scored weeks only */
  matchups: SleeperMatchup[][];
  /** By week (index week - 1) */
  transactions: SleeperTransaction[][];
  draftPicks: SleeperDraftPick[];
  draftType: string | null;
  /** By week: every NFL player with a stat line that week */
  stats: Record<number, StatRow[]>;
  /** By week: Sleeper's projections from before the games (where they're there) */
  projections?: Record<number, ProjectionRow[]>;
}

export interface LegacySource {
  season: string;
  playoffTeams: number;
  toiletLoser?: string;
  teams: Array<{ owner: string; teamName: string; wins: number; losses: number; rank: number; finish?: number }>;
}

export interface OddsSource {
  season: string;
  checkpoints: Array<{ week: number; odds: Record<string, { playoffs?: number; bye?: number; champion?: number | null; lastPlace?: number | null }> }>;
}

export interface LeagueSources {
  seasons: SeasonSource[];
  legacy: LegacySource[];
  legacyChampions: Array<{ season: string; owner: string; runnerUp?: string; teams?: number }>;
  odds: OddsSource[];
  /** The site's analyses (lib/chat/siteTables.ts); absent in tests that don't need them */
  site?: SiteSources;
  firstNames: Record<string, string>;
  /** Through this week of the current season (lock step with Sleeper) */
  generatedAt: string;
}

/** Stat columns kept on player_weeks (Sleeper's keys), besides points */
const STAT_COLUMNS: Array<[column: string, key: string]> = [
  ['pass_yd', 'pass_yd'],
  ['pass_td', 'pass_td'],
  ['pass_int', 'pass_int'],
  ['rush_att', 'rush_att'],
  ['rush_yd', 'rush_yd'],
  ['rush_td', 'rush_td'],
  ['targets', 'rec_tgt'],
  ['rec', 'rec'],
  ['rec_yd', 'rec_yd'],
  ['rec_td', 'rec_td'],
  ['fum_lost', 'fum_lost'],
  ['fgm', 'fgm'],
  ['fga', 'fga'],
  ['xpm', 'xpm'],
  ['def_sacks', 'sack'],
  ['def_int', 'int'],
  ['def_fum_rec', 'fum_rec'],
  ['def_td', 'def_td'],
  ['def_pts_allowed', 'pts_allow'],
];

/** The tables, as the model reads them: every column explained */
export const SCHEMA = `
-- Seasons on Sleeper (2022 on). season is TEXT like '2025'. Weeks run 1..18; the playoffs start at playoff_week_start.
seasons(season TEXT, teams INT, playoff_week_start INT, playoff_teams INT, last_scored_week INT, complete INT /*1 once the season is over*/, champion_manager_id TEXT, runner_up_manager_id TEXT, last_place_manager_id TEXT /*lost the toilet bowl*/, scoring TEXT /*JSON of the scoring settings*/)

-- Every manager who has played on Sleeper. Join on manager_id; one manager can have different team names each season.
managers(manager_id TEXT, username TEXT /*Sleeper display name*/, first_name TEXT)

-- One row per team per Sleeper season. roster_id is only unique within a season. Records and points are the regular season.
teams(season TEXT, roster_id INT, manager_id TEXT, team_name TEXT, wins INT, losses INT, ties INT, points_for REAL, points_against REAL, max_points REAL /*best possible lineup every week*/, regular_season_rank INT /*1 = best record*/, made_playoffs INT, playoff_finish INT /*1 champion, 2 runner-up, 3, ... from placement games; NULL if not decided*/, last_place INT /*1 if lost the toilet bowl*/)

-- One row per team per game (each game appears twice, once from each side). kind: 'regular', 'playoff', 'placement' (playoff-bracket games for 3rd/5th...), 'toilet' (toilet bowl), 'consolation'.
-- "Points left on the bench" for a game is max_points - points (how far short of its best lineup it fell).
-- points is the official score: a commissioner can set a score by hand, and commissioner_adjustment is then how far that moved it from the lineup's own points (NULL when not edited).
games(season TEXT, week INT, roster_id INT, manager_id TEXT, opponent_roster_id INT, opponent_manager_id TEXT, points REAL, opponent_points REAL, result TEXT /*'W','L','T'*/, kind TEXT, max_points REAL /*that week's best possible lineup*/, matchup_id INT /*Sleeper's matchup number that week: for a link to the game*/, commissioner_adjustment REAL)

-- Every player on every team's roster each week the team played a game: started = 1 for the lineup, 0 for the bench (bench players' own points: started = 0). slot is the lineup slot ('QB','RB','WR','TE','FLEX','K','DEF', ...) or 'BN'.
lineups(season TEXT, week INT, roster_id INT, manager_id TEXT, player_id TEXT, position TEXT, slot TEXT, started INT, points REAL)

-- Every NFL player (and team defense: player_id is the team abbreviation, position 'DEF'). name and nfl_team are the latest seen.
players(player_id TEXT, name TEXT, position TEXT, nfl_team TEXT)

-- Every NFL player's every regular-season week with a stat line (Sleeper seasons only), points under that season's league scoring, whether rostered in the league or not. rostered_by_roster_id is NULL for a free agent that week. projected: Sleeper's projection before the games under the league's scoring (0 when he was expected not to play; NULL where there's none).
player_weeks(season TEXT, week INT, player_id TEXT, position TEXT, nfl_team TEXT, opponent TEXT, points REAL, ${STAT_COLUMNS.map(([c]) => `${c} REAL`).join(', ')}, rostered_by_roster_id INT, started INT /*1 if in a league lineup*/, projected REAL)

-- Games a rostered player missed (Sleeper seasons, regular-season NFL weeks): his NFL team played and he didn't (injured, inactive, suspended or benched: Sleeper keeps no weekly injury reports, so the cause isn't known; byes aren't here). healthy_projection: his projection the last week he played (or the first week after, if he hadn't played yet that season), so how much the team lost; started = 1 if he was left in the lineup anyway. For a player's injury today see players_now.injury.
missed_games(season TEXT, week INT, player_id TEXT, roster_id INT, manager_id TEXT, position TEXT, started INT, healthy_projection REAL)

-- Trades, waiver claims and free-agent moves. type 'trade' | 'waiver' | 'free_agent'; status 'complete' or 'failed' (failed waiver claims are kept: losing bids). created_at is ISO time.
transactions(season TEXT, week INT, transaction_id TEXT, type TEXT, status TEXT, created_at TEXT, faab_bid INT /*waiver bid, NULL otherwise*/)

-- The players each transaction moved: action 'add' (to roster_id) or 'drop' (from roster_id).
transaction_players(transaction_id TEXT, season TEXT, roster_id INT, manager_id TEXT, player_id TEXT, action TEXT)

-- Draft picks traded in a trade: from_roster_id gave it to to_roster_id.
transaction_picks(transaction_id TEXT, season TEXT, pick_season TEXT, round INT, original_roster_id INT, from_roster_id INT, to_roster_id INT)

-- Every draft pick. pick_no counts from 1 across the draft; amount is the auction price (NULL in a snake draft).
draft_picks(season TEXT, round INT, pick_no INT, draft_slot INT, roster_id INT, manager_id TEXT, player_id TEXT, is_keeper INT, amount INT)

-- Seasons before Sleeper (2014-2021): final standings only, no weekly scores. owner is a Sleeper display name (managers.username) or a plain name. finish 1/2/3 = champion/runner-up/third.
legacy_teams(season TEXT, owner TEXT, team_name TEXT, wins INT, losses INT, rank INT, finish INT)
legacy_champions(season TEXT, champion TEXT, runner_up TEXT, last_place TEXT)

-- The site's playoff odds as each week finished (week 0 = preseason), from 20,000 simulated seasons.
odds_by_week(season TEXT, week INT, roster_id INT, playoffs REAL, bye REAL, champion REAL, last_place REAL)

-- Views for common questions:
-- team_seasons: teams joined with managers (username, first_name) plus point differential.
-- starters: lineups where started = 1, with the player's name.
-- manager_careers: each manager's Sleeper totals only, 2022 on (seasons, wins, losses, ties, points_for, titles, playoff_appearances). Not all-time: for titles ever, use championships.
-- championships: one row per title, every season 2014 on (season, manager_id, username, first_name, era 'sleeper' or 'before sleeper'); a champion from before Sleeper is matched by username, manager_id NULL when they never joined Sleeper. "How many titles" or "ever won" means count these.
-- all_play: each team's regular-season week against every other team's score that week (wins, losses, ties).
-- luck: each team's regular season as the site's Luck card judges it: real wins (ties half) minus expected wins (its all-play win rate times games played); luck > 0 = lucky. Also its record in close games (decided by under 10 points).
`.trim();

const DDL = `
CREATE TABLE seasons(season TEXT, teams INT, playoff_week_start INT, playoff_teams INT, last_scored_week INT, complete INT, champion_manager_id TEXT, runner_up_manager_id TEXT, last_place_manager_id TEXT, scoring TEXT);
CREATE TABLE managers(manager_id TEXT PRIMARY KEY, username TEXT, first_name TEXT);
CREATE TABLE teams(season TEXT, roster_id INT, manager_id TEXT, team_name TEXT, wins INT, losses INT, ties INT, points_for REAL, points_against REAL, max_points REAL, regular_season_rank INT, made_playoffs INT, playoff_finish INT, last_place INT);
CREATE TABLE games(season TEXT, week INT, roster_id INT, manager_id TEXT, opponent_roster_id INT, opponent_manager_id TEXT, points REAL, opponent_points REAL, result TEXT, kind TEXT, max_points REAL, matchup_id INT, commissioner_adjustment REAL);
CREATE TABLE lineups(season TEXT, week INT, roster_id INT, manager_id TEXT, player_id TEXT, position TEXT, slot TEXT, started INT, points REAL);
CREATE TABLE players(player_id TEXT PRIMARY KEY, name TEXT, position TEXT, nfl_team TEXT);
CREATE TABLE player_weeks(season TEXT, week INT, player_id TEXT, position TEXT, nfl_team TEXT, opponent TEXT, points REAL, ${STAT_COLUMNS.map(([c]) => `${c} REAL`).join(', ')}, rostered_by_roster_id INT, started INT, projected REAL);
CREATE TABLE missed_games(season TEXT, week INT, player_id TEXT, roster_id INT, manager_id TEXT, position TEXT, started INT, healthy_projection REAL);
CREATE TABLE transactions(season TEXT, week INT, transaction_id TEXT, type TEXT, status TEXT, created_at TEXT, faab_bid INT);
CREATE TABLE transaction_players(transaction_id TEXT, season TEXT, roster_id INT, manager_id TEXT, player_id TEXT, action TEXT);
CREATE TABLE transaction_picks(transaction_id TEXT, season TEXT, pick_season TEXT, round INT, original_roster_id INT, from_roster_id INT, to_roster_id INT);
CREATE TABLE draft_picks(season TEXT, round INT, pick_no INT, draft_slot INT, roster_id INT, manager_id TEXT, player_id TEXT, is_keeper INT, amount INT);
CREATE TABLE legacy_teams(season TEXT, owner TEXT, team_name TEXT, wins INT, losses INT, rank INT, finish INT);
CREATE TABLE legacy_champions(season TEXT, champion TEXT, runner_up TEXT, last_place TEXT);
CREATE TABLE odds_by_week(season TEXT, week INT, roster_id INT, playoffs REAL, bye REAL, champion REAL, last_place REAL);
CREATE INDEX lineups_player ON lineups(player_id);
CREATE INDEX lineups_team ON lineups(season, roster_id);
CREATE INDEX pw_player ON player_weeks(player_id);
CREATE INDEX pw_season ON player_weeks(season, position);
CREATE INDEX games_team ON games(season, roster_id);
CREATE INDEX missed_team ON missed_games(season, roster_id);
CREATE VIEW team_seasons AS
  SELECT t.*, m.username, m.first_name, ROUND(t.points_for - t.points_against, 2) AS point_diff
  FROM teams t LEFT JOIN managers m ON m.manager_id = t.manager_id;
CREATE VIEW starters AS
  SELECT l.*, p.name FROM lineups l LEFT JOIN players p ON p.player_id = l.player_id WHERE l.started = 1;
CREATE INDEX games_week ON games(season, week);
CREATE VIEW all_play AS
  SELECT g.season, g.week, g.roster_id, g.manager_id, g.points,
    (SELECT COUNT(*) FROM games o WHERE o.season = g.season AND o.week = g.week AND o.kind = 'regular' AND o.roster_id <> g.roster_id AND o.points < g.points) AS wins,
    (SELECT COUNT(*) FROM games o WHERE o.season = g.season AND o.week = g.week AND o.kind = 'regular' AND o.roster_id <> g.roster_id AND o.points > g.points) AS losses,
    (SELECT COUNT(*) FROM games o WHERE o.season = g.season AND o.week = g.week AND o.kind = 'regular' AND o.roster_id <> g.roster_id AND o.points = g.points) AS ties
  FROM games g WHERE g.kind = 'regular';
CREATE VIEW luck AS
  WITH ap AS (SELECT season, roster_id, SUM(wins) AS w, SUM(losses) AS l, SUM(ties) AS t FROM all_play GROUP BY season, roster_id),
  real AS (
    SELECT season, roster_id, manager_id, COUNT(*) AS games, SUM(result = 'W') AS wins, SUM(result = 'L') AS losses, SUM(result = 'T') AS ties,
      SUM(ABS(points - opponent_points) < 10 AND result = 'W') AS close_wins, SUM(ABS(points - opponent_points) < 10 AND result = 'L') AS close_losses
    FROM games WHERE kind = 'regular' GROUP BY season, roster_id
  )
  SELECT r.season, r.roster_id, r.manager_id, r.wins, r.losses, r.ties, ap.w AS all_play_wins, ap.l AS all_play_losses, ap.t AS all_play_ties,
    ROUND((ap.w + ap.t / 2.0) / NULLIF(ap.w + ap.l + ap.t, 0) * r.games, 2) AS expected_wins,
    ROUND(r.wins + r.ties / 2.0 - (ap.w + ap.t / 2.0) / NULLIF(ap.w + ap.l + ap.t, 0) * r.games, 2) AS luck,
    r.close_wins, r.close_losses
  FROM real r JOIN ap ON ap.season = r.season AND ap.roster_id = r.roster_id;
CREATE VIEW manager_careers AS
  SELECT m.manager_id, m.username, m.first_name, COUNT(*) AS seasons, SUM(t.wins) AS wins, SUM(t.losses) AS losses, SUM(t.ties) AS ties,
    ROUND(SUM(t.points_for), 2) AS points_for, SUM(t.playoff_finish = 1) AS titles, SUM(t.made_playoffs) AS playoff_appearances
  FROM teams t JOIN managers m ON m.manager_id = t.manager_id GROUP BY m.manager_id;
CREATE VIEW championships AS
  SELECT s.season, m.manager_id, m.username, m.first_name, 'sleeper' AS era
    FROM seasons s JOIN managers m ON m.manager_id = s.champion_manager_id
  UNION ALL
  SELECT c.season, m.manager_id, c.champion AS username, COALESCE(m.first_name, c.champion) AS first_name, 'before sleeper' AS era
    FROM legacy_champions c LEFT JOIN managers m ON m.username = c.champion
    WHERE c.champion IS NOT NULL;
`;

/** Points under a season's scoring: each stat times its setting (Sleeper's own sums, checked against its lineups) */
export function scoredPoints(stats: Record<string, number>, scoring: Record<string, number>): number {
  let total = 0;
  for (const [k, v] of Object.entries(stats)) {
    const w = scoring[k];
    if (w) total += v * w;
  }
  return Math.round(total * 100) / 100;
}

/** The season-keyed tables a season's rows go in (cleared before a season is added again) */
const SEASON_TABLES = ['seasons', 'teams', 'games', 'lineups', 'player_weeks', 'missed_games', 'transactions', 'transaction_players', 'transaction_picks', 'draft_picks'];

const insert = (db: DatabaseSync, table: string, cols: number) => db.prepare(`INSERT INTO ${table} VALUES (${Array(cols).fill('?').join(',')})`);

/** In one transaction: all of it or none */
function inTransaction(db: DatabaseSync, f: () => void) {
  db.exec('BEGIN');
  try {
    f();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** A new league database (in memory, or a file to build ahead of time): its tables and views, empty */
export function createLeagueDb(path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(DDL);
  createSiteTables(db);
  db.exec('CREATE TABLE ask_meta(key TEXT PRIMARY KEY, value TEXT)');
  return db;
}

/** The Sleeper seasons a database holds, and when it was built (ask_meta) */
export function dbSeasons(db: DatabaseSync): string[] {
  return (db.prepare('SELECT season FROM seasons ORDER BY season').all() as Array<{ season: string }>).map((r) => r.season);
}

/**
 * The games rostered players missed: a week his NFL team played (a game in Sleeper's projections, and
 * the week has stats) and he has no game played. His healthy projection: the last
 * week he played (else the first week after); a player who never played that season isn't counted.
 */
function addMissedGames(
  s: SeasonSource,
  rostered: Map<string, number>,
  started: Set<string>,
  projRows: Map<string, ProjectionRow>,
  projected: Map<string, number>,
  ownerOf: (rosterId: number) => string | null,
  ins: { missed: ReturnType<DatabaseSync['prepare']>; playerIfNew: ReturnType<DatabaseSync['prepare']> }
) {
  const season = s.league.season;
  const played = new Set<string>();
  const statWeeks = new Set<number>();
  for (const [weekKey, rows] of Object.entries(s.stats)) {
    if (rows.length) statWeeks.add(Number(weekKey));
    for (const r of rows) if ((r.stats.gp ?? 0) > 0) played.add(`${weekKey}:${r.id}`);
  }
  // Weeks each player played, with his projection then
  const healthy = new Map<string, Array<[week: number, points: number]>>();
  for (const key of played) {
    const p = projected.get(key);
    if (!p) continue;
    const [w, id] = key.split(':');
    healthy.set(id, [...(healthy.get(id) ?? []), [Number(w), p]]);
  }
  for (const list of healthy.values()) list.sort((a, b) => a[0] - b[0]);
  for (const [key, rid] of rostered) {
    const [weekKey, id] = key.split(':');
    const w = Number(weekKey);
    const r = projRows.get(key);
    if (!r || !r.game || r.position === 'DEF' || !statWeeks.has(w) || played.has(key)) continue;
    const list = healthy.get(id);
    if (!list) continue;
    const before = list.filter(([x]) => x < w).at(-1);
    const value = (before ?? list.find(([x]) => x > w))?.[1];
    if (value === undefined) continue;
    ins.playerIfNew.run(id, r.name, r.position, r.team);
    ins.missed.run(season, w, id, rid, ownerOf(rid), r.position, started.has(key) ? 1 : 0, Math.round(value * 100) / 100);
  }
}

/**
 * One Sleeper season into the database, replacing it if it's there (the current season is added
 * again as it's played). Managers and players are kept up to date: a later season's names win.
 */
export function addSeason(db: DatabaseSync, s: SeasonSource, firstNames: Record<string, string>) {
  const season = s.league.season;
  const ins = {
    season: insert(db, 'seasons', 10),
    team: insert(db, 'teams', 14),
    game: insert(db, 'games', 13),
    lineup: insert(db, 'lineups', 9),
    playerWeek: insert(db, 'player_weeks', 10 + STAT_COLUMNS.length),
    missed: insert(db, 'missed_games', 8),
    txn: insert(db, 'transactions', 7),
    txnPlayer: insert(db, 'transaction_players', 6),
    txnPick: insert(db, 'transaction_picks', 7),
    pick: insert(db, 'draft_picks', 9),
    manager: db.prepare('INSERT OR REPLACE INTO managers VALUES (?, ?, ?)'),
    player: db.prepare('INSERT OR REPLACE INTO players VALUES (?, ?, ?, ?)'),
    playerIfNew: db.prepare('INSERT OR IGNORE INTO players VALUES (?, ?, ?, ?)'),
  };
  const knownPosition = db.prepare('SELECT position FROM players WHERE player_id = ?');
  const firstName = (name: string) => firstNames[name] ?? Object.entries(firstNames).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? null;
  inTransaction(db, () => {
    for (const t of SEASON_TABLES) db.prepare(`DELETE FROM ${t} WHERE season = ?`).run(season);
    const settings = s.league.settings ?? {};
    const scoring = (s.league.scoring_settings ?? {}) as Record<string, number>;
    const positions = s.league.roster_positions ?? [];
    const playoffStart = settings.playoff_week_start ?? 15;
    const owner = new Map(s.rosters.map((r) => [r.roster_id, r.owner_id ?? null]));
    for (const u of s.users) ins.manager.run(u.user_id, u.display_name, firstName(u.display_name));
    const results = bracketResults(s.winners, s.losers);
    const lastPlaceRoster = results.toiletLoser;
    const user = (id: string | null) => (id ? s.users.find((u) => u.user_id === id) : undefined);
    const teamName = (r: SleeperRoster) => user(r.owner_id)?.metadata?.team_name || user(r.owner_id)?.display_name || `Team ${r.roster_id}`;
    const playoffType = settings.playoff_type ?? 0;
    ins.season.run(
      season,
      s.rosters.length,
      playoffStart,
      settings.playoff_teams ?? null,
      settings.last_scored_leg ?? 0,
      s.league.status === 'complete' ? 1 : 0,
      results.champion ? owner.get(results.champion) ?? null : null,
      results.runnerUp ? owner.get(results.runnerUp) ?? null : null,
      playoffType === 0 && lastPlaceRoster ? owner.get(lastPlaceRoster) ?? null : null,
      JSON.stringify(scoring)
    );
    // Regular-season rank: record, then points
    const ranked = [...s.rosters].sort(
      (a, b) => b.settings.wins + (b.settings.ties ?? 0) / 2 - (a.settings.wins + (a.settings.ties ?? 0) / 2) || pts(b) - pts(a)
    );
    const inPlayoffs = new Set(results.playoffTeams);
    for (const r of s.rosters) {
      ins.team.run(
        season,
        r.roster_id,
        r.owner_id ?? null,
        teamName(r),
        r.settings.wins,
        r.settings.losses,
        r.settings.ties ?? 0,
        pts(r),
        (r.settings.fpts_against ?? 0) + (r.settings.fpts_against_decimal ?? 0) / 100,
        r.settings.ppts !== undefined ? r.settings.ppts + (r.settings.ppts_decimal ?? 0) / 100 : null,
        ranked.indexOf(r) + 1,
        inPlayoffs.has(r.roster_id) ? 1 : 0,
        results.placements[r.roster_id] ?? null,
        playoffType === 0 && r.roster_id === lastPlaceRoster ? 1 : 0
      );
    }
    // Who had each player each week, and who started him
    const rostered = new Map<string, number>();
    const started = new Set<string>();
    // Every player's position: from this season's stats, else what's known, else a team abbreviation is a defense
    const positionOf = new Map<string, string>();
    for (const rows of Object.values(s.stats)) for (const r of rows) positionOf.set(r.id, r.position);
    const pos = (id: string) => positionOf.get(id) ?? (knownPosition.get(id) as { position?: string } | undefined)?.position ?? (/^[A-Z]{2,3}$/.test(id) ? 'DEF' : null);
    s.matchups.forEach((week, i) => {
      const w = i + 1;
      const byMatchup = new Map<number, SleeperMatchup[]>();
      const maxPoints = new Map<number, number | null>();
      // Teams with a real game this week (a knocked-out team still has a lineup in Sleeper, with no game)
      const pairs = new Map<number, SleeperMatchup[]>();
      for (const m of week) if (m.matchup_id != null) pairs.set(m.matchup_id, [...(pairs.get(m.matchup_id) ?? []), m]);
      const played = new Set(
        [...pairs.values()].filter((p) => p.length === 2 && ((p[0].points ?? 0) !== 0 || (p[1].points ?? 0) !== 0)).flatMap((p) => p.map((m) => m.roster_id))
      );
      for (const m of week) {
        const pp = m.players_points ?? {};
        const lineupPositions = Object.fromEntries((m.players ?? []).map((id) => [id, { position: pos(id) ?? '', points: pp[id] ?? 0 }]));
        maxPoints.set(m.roster_id, m.players?.length ? Math.round(bestLineupPoints(m.players, lineupPositions, positions) * 100) / 100 : null);
        const startSlots = positions.filter((p) => p !== 'BN' && p !== 'IR' && p !== 'TAXI');
        (m.players ?? []).forEach((id) => {
          const slotIdx = (m.starters ?? []).indexOf(id);
          const isStarter = slotIdx >= 0;
          // Whose he was counts every week; his lineup only in a week the team played
          rostered.set(`${w}:${id}`, m.roster_id);
          if (!played.has(m.roster_id)) return;
          if (isStarter) started.add(`${w}:${id}`);
          ins.lineup.run(season, w, m.roster_id, owner.get(m.roster_id) ?? null, id, pos(id), isStarter ? startSlots[slotIdx] ?? 'FLEX' : 'BN', isStarter ? 1 : 0, pp[id] ?? 0);
        });
        if (m.matchup_id != null) byMatchup.set(m.matchup_id, [...(byMatchup.get(m.matchup_id) ?? []), m]);
      }
      for (const [x, y] of byMatchup.values()) {
        if (!x || !y) continue;
        if ((x.points ?? 0) === 0 && (y.points ?? 0) === 0) continue;
        const kind = w < playoffStart ? 'regular' : postseasonKind(w - playoffStart + 1, [x.roster_id, y.roster_id], s.winners, s.losers);
        for (const [a, b] of [[x, y], [y, x]] as const) {
          const result = a.points > b.points ? 'W' : a.points < b.points ? 'L' : 'T';
          ins.game.run(season, w, a.roster_id, owner.get(a.roster_id) ?? null, b.roster_id, owner.get(b.roster_id) ?? null, a.points, b.points, result, kind, maxPoints.get(a.roster_id) ?? null, a.matchup_id ?? null, scoreEdit(a) || null);
        }
      }
    });
    // Each player's projection each week, under the league's scoring
    const projected = new Map<string, number>();
    const projRows = new Map<string, ProjectionRow>();
    for (const [weekKey, rows] of Object.entries(s.projections ?? {})) {
      for (const r of rows) {
        projRows.set(`${weekKey}:${r.id}`, r);
        projected.set(`${weekKey}:${r.id}`, scoredPoints(r.stats, scoring));
      }
    }
    for (const [weekKey, rows] of Object.entries(s.stats)) {
      const w = Number(weekKey);
      for (const r of rows) {
        ins.player.run(r.id, r.name, r.position, r.team);
        const key = `${w}:${r.id}`;
        ins.playerWeek.run(
          season,
          w,
          r.id,
          r.position,
          r.team,
          r.opponent,
          scoredPoints(r.stats, scoring),
          ...STAT_COLUMNS.map(([, k]) => r.stats[k] ?? null),
          rostered.get(key) ?? null,
          started.has(key) ? 1 : 0,
          projected.has(key) ? projected.get(key)! : null
        );
      }
    }
    if (s.projections) addMissedGames(s, rostered, started, projRows, projected, (rid) => owner.get(rid) ?? null, ins);
    s.transactions.forEach((week, i) => {
      for (const t of week) {
        ins.txn.run(season, t.leg ?? i + 1, t.transaction_id, t.type, t.status, t.created ? new Date(t.created).toISOString() : null, t.settings?.waiver_bid ?? null);
        for (const [pid, rid] of Object.entries(t.adds ?? {})) ins.txnPlayer.run(t.transaction_id, season, rid, owner.get(rid) ?? null, pid, 'add');
        for (const [pid, rid] of Object.entries(t.drops ?? {})) ins.txnPlayer.run(t.transaction_id, season, rid, owner.get(rid) ?? null, pid, 'drop');
        for (const p of t.draft_picks ?? []) ins.txnPick.run(t.transaction_id, season, p.season, p.round, p.roster_id, p.previous_owner_id, p.owner_id);
      }
    });
    for (const p of s.draftPicks) {
      if (!p.player_id) continue;
      const meta = p.metadata ?? undefined;
      const amount = Number(meta?.amount);
      const rid = p.roster_id ?? null;
      ins.pick.run(season, p.round, p.pick_no, p.draft_slot, rid, (rid !== null ? owner.get(rid) : null) ?? p.picked_by ?? null, p.player_id, p.is_keeper ? 1 : 0, s.draftType === 'auction' && Number.isFinite(amount) ? amount : null);
      if (meta) ins.playerIfNew.run(p.player_id, `${meta.first_name ?? ''} ${meta.last_name ?? ''}`.trim(), meta.position ?? '', meta.team || null);
    }
  });
}

/** The seasons before Sleeper (they don't change: replaced whole) */
export function addLegacy(db: DatabaseSync, legacy: LeagueSources['legacy'], champions: LeagueSources['legacyChampions']) {
  const team = insert(db, 'legacy_teams', 7);
  const champ = insert(db, 'legacy_champions', 4);
  inTransaction(db, () => {
    db.exec('DELETE FROM legacy_teams; DELETE FROM legacy_champions;');
    for (const l of legacy) {
      for (const t of l.teams) team.run(l.season, t.owner, t.teamName, t.wins, t.losses, t.rank, t.finish ?? null);
      champ.run(l.season, l.teams.find((t) => t.finish === 1)?.owner ?? null, l.teams.find((t) => t.finish === 2)?.owner ?? null, l.toiletLoser ?? null);
    }
    for (const c of champions) champ.run(c.season, c.owner, c.runnerUp ?? null, null);
  });
}

/** The site's playoff odds week by week, for these seasons (replacing what's there for them) */
export function addOdds(db: DatabaseSync, odds: OddsSource[]) {
  const row = insert(db, 'odds_by_week', 7);
  inTransaction(db, () => {
    for (const o of odds) {
      db.prepare('DELETE FROM odds_by_week WHERE season = ?').run(o.season);
      for (const cp of o.checkpoints) {
        for (const [rid, v] of Object.entries(cp.odds)) row.run(o.season, cp.week, Number(rid), v.playoffs ?? null, v.bye ?? null, v.champion ?? null, v.lastPlace ?? null);
      }
    }
  });
}

/** The site's analyses for the seasons given (replacing what's there for them) */
export function addSite(db: DatabaseSync, site: SiteSources) {
  inTransaction(db, () => addSiteRows(db, site));
}

/** Everything at once, in memory, ready for queries (tests and the fallback when nothing was built ahead) */
export function buildLeagueDb(src: LeagueSources): DatabaseSync {
  const db = createLeagueDb();
  // Oldest first, so a player's latest name and team win
  for (const s of [...src.seasons].sort((a, b) => a.league.season.localeCompare(b.league.season))) addSeason(db, s, src.firstNames);
  addLegacy(db, src.legacy, src.legacyChampions);
  addOdds(db, src.odds);
  if (src.site) addSite(db, src.site);
  // Queries only from here on
  db.exec('PRAGMA query_only = ON');
  return db;
}

function pts(r: SleeperRoster): number {
  return r.settings.fpts + (r.settings.fpts_decimal ?? 0) / 100;
}

/** Most rows a query returns to the model */
export const MAX_ROWS = 100;
/** Most characters of results the model gets back from one query */
export const MAX_RESULT_CHARS = 16000;

export type QueryResult = { ok: true; columns: string[]; rows: unknown[][]; truncated: boolean } | { ok: false; error: string };

/**
 * One read-only query: a single SELECT (or WITH ... SELECT), at most MAX_ROWS rows and
 * MAX_RESULT_CHARS of output. Anything else is refused before it reaches SQLite, which is also
 * opened query-only.
 */
/** A query the model may run: one SELECT (or WITH ... SELECT), reading only; its text, trimmed */
export function checkQuery(sql: string): { ok: true; sql: string } | { ok: false; error: string } {
  const text = sql.trim().replace(/;\s*$/, '');
  if (!/^(select|with)\b/i.test(text)) return { ok: false, error: 'Only SELECT queries are allowed.' };
  if (text.includes(';')) return { ok: false, error: 'One statement at a time.' };
  if (/\b(attach|detach|pragma|vacuum|load_extension|insert|update|delete|drop|create|alter|replace)\b/i.test(text.replace(/'[^']*'/g, ''))) {
    return { ok: false, error: 'Only reading is allowed.' };
  }
  // Functions that only build big values out of nothing: no use for league questions
  if (/\b(randomblob|zeroblob)\s*\(/i.test(text)) return { ok: false, error: 'That function isn\'t allowed.' };
  return { ok: true, sql: text };
}

export function runQuery(db: DatabaseSync, sql: string): QueryResult {
  const checked = checkQuery(sql);
  if (!checked.ok) return checked;
  const text = checked.sql;
  try {
    const stmt = db.prepare(text);
    const rows: unknown[][] = [];
    let columns: string[] = [];
    let truncated = false;
    let chars = 0;
    for (const row of stmt.iterate() as Iterable<Record<string, unknown>>) {
      if (!columns.length) columns = Object.keys(row);
      if (rows.length >= MAX_ROWS) { truncated = true; break; }
      const values = columns.map((c) => {
        const v = row[c];
        // Points to three places; small numbers (a 0.04% chance) to three significant figures, never to 0
        if (typeof v !== 'number' || Number.isInteger(v)) return v;
        return Math.abs(v) < 1 ? Number(v.toPrecision(3)) : Math.round(v * 1000) / 1000;
      });
      chars += JSON.stringify(values).length;
      if (chars > MAX_RESULT_CHARS) { truncated = true; break; }
      rows.push(values);
    }
    if (!columns.length) columns = stmt.columns().map((c: { name: string }) => c.name);
    return { ok: true, columns, rows, truncated };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
