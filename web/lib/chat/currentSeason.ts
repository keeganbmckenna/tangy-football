/**
 * The season as it stands, for the Ask chat: the same numbers the Playoffs tab shows (the
 * playoff-odds route's response, the week being played counted as the tab counts it), laid out as
 * tables next to the league's history (lib/chat/leagueDb.ts). The ingredients rather than finished
 * sentences, so the model can answer however it's asked: the remaining schedule and each game's
 * odds, each team's chances and what a win or loss does to them, what's clinched, the results that
 * would help, the likeliest way in (worded as the tab words it), and who to root for this week.
 * Rebuilt every minute or so while a week is played.
 */

import type { DatabaseSync } from 'node:sqlite';
import type { LiveGameOdds, PlayoffOddsResponse } from '@/lib/analyze/playoffOdds';
import type { TradeDataResponse } from '@/lib/analyze/trade';
import type { SleeperMatchup } from '@/lib/types';
import { pathLines } from '@/lib/analyze/liveNeeds';

export const NOW_SCHEMA = `
-- The current season as it stands (the Playoffs tab's numbers). roster_id is this season's (join teams on season = now_info.season). Chances are 0-1.
now_info(season TEXT, phase TEXT /*'regular' while the regular season is played, 'playoffs' once its brackets are, 'offseason'*/, last_scored_week INT, week_being_played INT /*NULL if none is live*/, regular_season_end INT, updated_at TEXT)

-- Each team's chances now, and its playoff chances after a win or a loss in its next game.
odds_now(roster_id INT, playoffs REAL, division REAL, bye REAL, title REAL, last_place REAL, if_win_playoffs REAL, if_loss_playoffs REAL, if_win_out_playoffs REAL /*if it wins every game left*/)

-- Certainties (every remaining result checked, points tiebreaks included). wins_to_clinch: the fewest wins that put it in whatever else happens (NULL: no number of wins is enough on its own).
scenarios_now(roster_id INT, clinched_playoffs INT, eliminated INT, clinched_division INT, clinched_bye INT, win_out_and_in INT, win_out_points_at_worst INT /*winning out leaves at worst a points tiebreak*/, games_left INT, wins_to_clinch INT)

-- Single other results that, together with winning out, put the team in for sure.
help_now(roster_id INT, week INT, winner_roster_id INT, loser_roster_id INT)

-- The likeliest way into the playoffs, as the Playoffs tab words it ('sure' needs no points tiebreak; 'points' runs through one). chance: of that path.
paths_now(roster_id INT, kind TEXT, chance REAL, text TEXT)

-- Seeds if the season ended now (NULL: out), and the current division leaders.
seeds_now(roster_id INT, seed INT, division_leader INT)

-- The regular-season games left, one row per team per game: its chance of winning (the week being played at its live chance).
games_left(week INT, roster_id INT, opponent_roster_id INT, win_chance REAL, live INT)

-- Who to root for: for each game in the next week, a team's playoff chances if a wins and if b wins (only where it moves them at least 1 point).
rooting_now(week INT, a_roster_id INT, b_roster_id INT, roster_id INT, playoffs_if_a_wins REAL, playoffs_if_b_wins REAL)

-- During the playoffs: each bracket team's chance of finishing first in it (winners: the title; toilet bowl: last place) and of reaching its final.
brackets_now(roster_id INT, bracket TEXT, alive INT, first_chance REAL, final_chance REAL)

-- Power rankings: each team's expected weekly score from the site's model, its rank (1 = strongest) and an 80% range for that rank.
strength_now(roster_id INT, expected_weekly REAL, rank INT, rank_low INT, rank_high INT)

-- Today's rosters (ir = 1 in an IR slot). Players: every rostered player plus the best free agents. expected_per_week: the site's projection per remaining regular-season week; market_value: FantasyCalc's redraft value today, as the Trades page shows it (higher = more valuable; display only).
rosters_now(roster_id INT, player_id TEXT, ir INT)
players_now(player_id TEXT, name TEXT, position TEXT, nfl_team TEXT, injury TEXT /*Sleeper's status today: Questionable, Doubtful, Out, IR, PUP, Sus, NA; NULL if healthy*/, roster_id INT /*NULL: free agent*/, expected_per_week REAL, season_per_game REAL, market_value REAL, bye_week INT, injury_body_part TEXT, injury_notes TEXT, injury_start_date TEXT /*YYYY-MM-DD*/)

-- The week being played, while it's live: each team's points so far, projected final and chance to win.
live_now(week INT, roster_id INT, opponent_roster_id INT, points REAL, projected_final REAL, win_chance REAL)
`.trim();

const DDL = `
CREATE TABLE IF NOT EXISTS now_info(season TEXT, phase TEXT, last_scored_week INT, week_being_played INT, regular_season_end INT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS odds_now(roster_id INT, playoffs REAL, division REAL, bye REAL, title REAL, last_place REAL, if_win_playoffs REAL, if_loss_playoffs REAL, if_win_out_playoffs REAL);
CREATE TABLE IF NOT EXISTS scenarios_now(roster_id INT, clinched_playoffs INT, eliminated INT, clinched_division INT, clinched_bye INT, win_out_and_in INT, win_out_points_at_worst INT, games_left INT, wins_to_clinch INT);
CREATE TABLE IF NOT EXISTS help_now(roster_id INT, week INT, winner_roster_id INT, loser_roster_id INT);
CREATE TABLE IF NOT EXISTS paths_now(roster_id INT, kind TEXT, chance REAL, text TEXT);
CREATE TABLE IF NOT EXISTS seeds_now(roster_id INT, seed INT, division_leader INT);
CREATE TABLE IF NOT EXISTS games_left(week INT, roster_id INT, opponent_roster_id INT, win_chance REAL, live INT);
CREATE TABLE IF NOT EXISTS rooting_now(week INT, a_roster_id INT, b_roster_id INT, roster_id INT, playoffs_if_a_wins REAL, playoffs_if_b_wins REAL);
CREATE TABLE IF NOT EXISTS brackets_now(roster_id INT, bracket TEXT, alive INT, first_chance REAL, final_chance REAL);
CREATE TABLE IF NOT EXISTS strength_now(roster_id INT, expected_weekly REAL, rank INT, rank_low INT, rank_high INT);
CREATE TABLE IF NOT EXISTS rosters_now(roster_id INT, player_id TEXT, ir INT);
CREATE TABLE IF NOT EXISTS players_now(player_id TEXT, name TEXT, position TEXT, nfl_team TEXT, injury TEXT, roster_id INT, expected_per_week REAL, season_per_game REAL, market_value REAL, bye_week INT, injury_body_part TEXT, injury_notes TEXT, injury_start_date TEXT);
CREATE TABLE IF NOT EXISTS live_now(week INT, roster_id INT, opponent_roster_id INT, points REAL, projected_final REAL, win_chance REAL);
`;

const TABLES = ['now_info', 'odds_now', 'scenarios_now', 'help_now', 'paths_now', 'seeds_now', 'games_left', 'rooting_now', 'brackets_now', 'strength_now', 'rosters_now', 'players_now', 'live_now'];

/** What else the current tables come from: the Trades page's data (rosters, players, values) and the live week's points */
export interface NowExtras {
  trade?: TradeDataResponse | null;
  liveMatchups?: SleeperMatchup[] | null;
  /** The week being played in the playoffs, where the odds carry no live part (the run plays it instead) */
  liveWeek?: { week: number; games: LiveGameOdds[] } | null;
}

// Chances kept to five places: a 0.04% chance is "<0.1%", not 0%
const r3 = (x: number | null | undefined) => (typeof x === 'number' ? Math.round(x * 100000) / 100000 : null);
const bit = (x: boolean | null | undefined) => (x == null ? null : x ? 1 : 0);

export type NowRows = Record<string, unknown[][]>;

/** The tables' rows from the playoff-odds response (names: this season's team names, for the path wording) */
export function nowRows(data: PlayoffOddsResponse, name: (rosterId: number) => string, extras: NowExtras = {}): NowRows {
  const live = data.live ?? null;
  const odds = (live?.odds ?? data.odds)?.teams ?? {};
  const scenarios = live?.scenarios ?? data.scenarios ?? {};
  const paths = live ? (live.paths ?? null) : (data.paths ?? null);
  const gameOdds = live?.gameOdds ?? data.gameOdds ?? [];
  const run = data.run ?? null;
  const phase = data.status === 'complete' ? (run && (run.champion === null || run.lastPlace === null) ? 'playoffs' : 'offseason') : data.status === 'in_progress' ? 'regular' : 'offseason';
  // Points for as they stand, the week being played's points so far included
  const pf = new Map(data.teams.map((t) => [t.rosterId, t.pointsFor + (live?.points?.[t.rosterId] ?? 0)]));
  const rows: NowRows = Object.fromEntries(TABLES.map((t) => [t, []]));
  // The week being played: the regular season's live odds, or in the playoffs the Live tab's own
  const liveWeek = live ?? extras.liveWeek ?? null;
  rows.now_info.push([data.season, phase, data.lastScoredWeek, liveWeek?.week ?? null, data.regularSeasonEnd, new Date().toISOString()]);
  for (const t of data.teams) {
    const id = t.rosterId;
    const o = odds[id];
    if (o) rows.odds_now.push([id, r3(o.playoffs), r3(o.division), r3(o.bye), r3(o.champion), r3(o.lastPlace), r3(o.ifWin?.playoffs), r3(o.ifLoss?.playoffs), r3(o.ifWinOut)]);
    const sc = scenarios[id];
    if (sc) {
      rows.scenarios_now.push([id, bit(sc.clinchedPlayoffs), bit(sc.eliminated), bit(sc.clinchedDivision), bit(sc.clinchedBye), bit(sc.winOutAndIn), bit(sc.winOutPointsAtWorst), sc.gamesLeft ?? null, sc.clinchWins ?? null]);
      for (const h of sc.helpNeeded ?? []) rows.help_now.push([id, h.week, h.winner, h.loser]);
    }
    const p = paths?.[id];
    if (p) {
      // Worded as the Playoffs tab words it; a long path's results listed, by week
      const lines = pathLines(p, id, name, (r) => pf.get(r) ?? 0, !!sc?.winOutAndIn);
      const kinds: Array<['points' | 'sure', number | null]> = [];
      if (p.onPoints) kinds.push(['points', p.onPoints.chance * p.onPoints.pointsChance]);
      if (p.certain) kinds.push(['sure', p.certain.chance]);
      lines.forEach((l, i) => {
        const text = [l.text, ...(l.steps ?? []).map((s) => `Week ${s.week}: ${s.results.join('; ')}`), l.after ?? '', ...(l.rivals ?? [])].filter(Boolean).join(' ');
        rows.paths_now.push([id, kinds[i]?.[0] ?? 'sure', r3(kinds[i]?.[1]), text]);
      });
    }
    const seed = data.seeds.indexOf(id);
    rows.seeds_now.push([id, seed >= 0 ? seed + 1 : null, data.divisionWinners.includes(id) ? 1 : 0]);
  }
  for (const g of gameOdds) {
    const isLive = live && g.week === live.week ? 1 : 0;
    rows.games_left.push([g.week, g.a, g.b, r3(g.aWins), isLive], [g.week, g.b, g.a, r3(1 - g.aWins), isLive]);
  }
  for (const g of (live?.odds ?? data.odds)?.nextWeekGames ?? []) {
    if (g.settled) continue;
    for (const t of data.teams) {
      const a = g.ifAWins[t.rosterId];
      const b = g.ifBWins[t.rosterId];
      if (a == null || b == null || Math.abs(a - b) < 0.01) continue;
      rows.rooting_now.push([g.week, g.a, g.b, t.rosterId, r3(a), r3(b)]);
    }
  }
  for (const t of run?.teams ?? []) rows.brackets_now.push([t.rosterId, t.bracket, bit(t.alive), r3(t.first), r3(t.final)]);
  for (const [rid, st] of Object.entries(data.strength ?? {})) rows.strength_now.push([Number(rid), Math.round(st.mean * 10) / 10, st.rank, st.rankLow, st.rankHigh]);
  const trade = extras.trade ?? null;
  if (trade) {
    const owner = new Map<string, number>();
    for (const [rid, players] of Object.entries(trade.inputs.rosters)) {
      const ir = new Set(trade.inputs.reserve?.[Number(rid)] ?? []);
      for (const p of players) {
        owner.set(p, Number(rid));
        rows.rosters_now.push([Number(rid), p, ir.has(p) ? 1 : 0]);
      }
      for (const p of ir) if (!players.includes(p)) { owner.set(p, Number(rid)); rows.rosters_now.push([Number(rid), p, 1]); }
    }
    for (const p of Object.values(trade.players)) {
      rows.players_now.push([p.id, p.name, p.position, p.team, p.injury, owner.get(p.id) ?? null, Math.round(p.expectedPerWeek * 10) / 10, p.seasonPerGame == null ? null : Math.round(p.seasonPerGame * 10) / 10, p.value, p.byeWeek, p.injuryDetail?.bodyPart ?? null, p.injuryDetail?.notes ?? null, p.injuryDetail?.start ?? null]);
    }
  }
  if (liveWeek && extras.liveMatchups) {
    const points = new Map(extras.liveMatchups.map((m) => [m.roster_id, m.points ?? 0]));
    for (const g of liveWeek.games) {
      if (g.week !== liveWeek.week) continue;
      rows.live_now.push([g.week, g.a, g.b, points.get(g.a) ?? null, Math.round(g.aMean * 10) / 10, r3(g.aWins)], [g.week, g.b, g.a, points.get(g.b) ?? null, Math.round(g.bMean * 10) / 10, r3(1 - g.aWins)]);
    }
  }
  return rows;
}

/** Replace the current-season tables (the database is query-only otherwise) */
export function loadNow(db: DatabaseSync, rows: NowRows) {
  db.exec('PRAGMA query_only = OFF');
  try {
    db.exec(DDL);
    db.exec('BEGIN');
    for (const t of TABLES) {
      db.exec(`DELETE FROM ${t}`);
      const list = rows[t] ?? [];
      if (!list.length) continue;
      const stmt = db.prepare(`INSERT INTO ${t} VALUES (${list[0].map(() => '?').join(',')})`);
      for (const r of list) stmt.run(...(r as Array<string | number | null>));
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    db.exec('PRAGMA query_only = ON');
  }
}
