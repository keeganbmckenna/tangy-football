/**
 * The site's own analyses as tables for the Ask chat (lib/chat/leagueDb.ts): each season's
 * lineup decisions and waiver pickups (season insights), trades with the Trades page's verdicts,
 * draft results, how accurate the odds have been, each game's win-probability swings, and the
 * league's settings season by season. Built from the same responses the pages read, so the bot's
 * numbers are the site's.
 */

import type { DatabaseSync } from 'node:sqlite';
import type { SeasonInsights } from '@/lib/analyze/insights';
import type { TradeHistoryResponse } from '@/lib/analyze/trade';
import type { DraftData } from '@/lib/analyze/draft';
import type { SleeperLeague } from '@/lib/types';
import { netHindsight } from '@/lib/analyze/tradeLeaders';

export interface WinHistoryWeek {
  season: string;
  week: number;
  matchups: Array<{ matchupId: number; a: number; b: number; odds: number[] }>;
}

export interface AccuracyData {
  games: Array<{ season: string; week: number; p: number; won: boolean }>;
  playoffs: Array<{ season: string; week: number; p: number; made: boolean }>;
}

export interface SiteSources {
  leagues: SleeperLeague[];
  insights: SeasonInsights[];
  trades: TradeHistoryResponse[];
  drafts: DraftData[];
  accuracy: AccuracyData | null;
  winHistory: WinHistoryWeek[];
}

export const SITE_SCHEMA = `
-- The league's settings each Sleeper season (the rules): roster spots, playoff size, FAAB, trade deadline. scoring is in seasons.scoring.
league_settings(season TEXT, teams INT, divisions INT, playoff_teams INT, playoff_week_start INT, toilet_bowl INT, roster_positions TEXT /*e.g. QB,RB,RB,WR,WR,WR,TE,FLEX,K,DEF,BN...*/, faab_budget INT, trade_deadline_week INT /*0: none*/, waiver_type TEXT, max_keepers INT)

-- Each team's regular-season weeks, its lineup decisions (the site's Season in Review and awards): optimal = best possible lineup at the points scored; projected = its starters' projections before kickoff; projected_best = what the lineup its projections recommended would have scored.
team_weeks(season TEXT, week INT, roster_id INT, points REAL, opponent_points REAL, optimal REAL, projected REAL, projected_best REAL)

-- Every waiver claim and free-agent pickup, with what the player went on to do for that team: started_points and started_weeks count his starts for it until he left. losing_bids: the bids it beat (roster_id:bid, ...). FAAB spent per team: faab_spent.
waiver_pickups(season TEXT, week INT, roster_id INT, player_id TEXT, type TEXT, bid INT, losing_bids TEXT, dropped TEXT /*player_ids*/, started_points REAL, started_weeks INT)
faab_spent(season TEXT, roster_id INT, spent INT, budget INT)

-- Every trade side, as the Trades page judges it. received/sent: player names. playoffs_before/after: its playoff chances the week of the trade without and with it. hindsight_points: what the players it got scored in its lineup afterward; net_hindsight: the Trades page's verdict (what it got minus what it gave up, over a waiver pickup where known): positive = it won the trade. market_value_* (FantasyCalc, today's values, display only): see trade_values_now.
trade_sides(season TEXT, trade_id TEXT, week INT, roster_id INT, received TEXT, sent TEXT, picks TEXT, faab INT, playoffs_before REAL, playoffs_after REAL, title_before REAL, title_after REAL, lineup_per_week REAL /*projected weekly lineup change*/, hindsight_points REAL, hindsight_starts INT, net_hindsight REAL)
trade_players(season TEXT, trade_id TEXT, roster_id INT, player_id TEXT, direction TEXT /*'received' or 'sent'*/, points_for_new_team REAL /*his starting-lineup points for the team that got him*/)

-- Draft results with how each pick turned out that season (the Draft tab): total and points per week available (ppw).
draft_results(season TEXT, pick_no INT, round INT, roster_id INT, player_id TEXT, name TEXT, position TEXT, amount INT /*auction price*/, games INT, total REAL, ppw REAL, median_ppg REAL)

-- How the site's odds have done: each game's pre-week win chance and whether that team won; each team's playoff chance at a week and whether it made it.
odds_accuracy_games(season TEXT, week INT, win_chance REAL, won INT)
odds_accuracy_playoffs(season TEXT, week INT, playoff_chance REAL, made INT)

-- Each game's live win-probability swings (2022 on, this season included; the week being played as saved so far, its winner NULL until it's over; others' winner from the real result): a's chance at kickoff, lowest and highest, the winner's lowest chance (lower = bigger comeback), and how many times the favorite changed.
game_win_odds(season TEXT, week INT, a_roster_id INT, b_roster_id INT, a_kickoff REAL, a_low REAL, a_high REAL, winner_roster_id INT, winner_low REAL, lead_changes INT)
`.trim();

const DDL = `
CREATE TABLE IF NOT EXISTS league_settings(season TEXT, teams INT, divisions INT, playoff_teams INT, playoff_week_start INT, toilet_bowl INT, roster_positions TEXT, faab_budget INT, trade_deadline_week INT, waiver_type TEXT, max_keepers INT);
CREATE TABLE IF NOT EXISTS team_weeks(season TEXT, week INT, roster_id INT, points REAL, opponent_points REAL, optimal REAL, projected REAL, projected_best REAL);
CREATE TABLE IF NOT EXISTS waiver_pickups(season TEXT, week INT, roster_id INT, player_id TEXT, type TEXT, bid INT, losing_bids TEXT, dropped TEXT, started_points REAL, started_weeks INT);
CREATE TABLE IF NOT EXISTS faab_spent(season TEXT, roster_id INT, spent INT, budget INT);
CREATE TABLE IF NOT EXISTS trade_sides(season TEXT, trade_id TEXT, week INT, roster_id INT, received TEXT, sent TEXT, picks TEXT, faab INT, playoffs_before REAL, playoffs_after REAL, title_before REAL, title_after REAL, lineup_per_week REAL, hindsight_points REAL, hindsight_starts INT, net_hindsight REAL);
CREATE TABLE IF NOT EXISTS trade_players(season TEXT, trade_id TEXT, roster_id INT, player_id TEXT, direction TEXT, points_for_new_team REAL);
CREATE TABLE IF NOT EXISTS draft_results(season TEXT, pick_no INT, round INT, roster_id INT, player_id TEXT, name TEXT, position TEXT, amount INT, games INT, total REAL, ppw REAL, median_ppg REAL);
CREATE TABLE IF NOT EXISTS odds_accuracy_games(season TEXT, week INT, win_chance REAL, won INT);
CREATE TABLE IF NOT EXISTS odds_accuracy_playoffs(season TEXT, week INT, playoff_chance REAL, made INT);
CREATE TABLE IF NOT EXISTS game_win_odds(season TEXT, week INT, a_roster_id INT, b_roster_id INT, a_kickoff REAL, a_low REAL, a_high REAL, winner_roster_id INT, winner_low REAL, lead_changes INT);
`;

type Row = Array<string | number | null>;
const r3 = (x: number | null | undefined) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

/** A game's win-probability line, condensed */
export function winSwings(odds: number[]): { kickoff: number; low: number; high: number; aWon: boolean | null; winnerLow: number | null; leadChanges: number } | null {
  const xs = odds.filter((x) => typeof x === 'number');
  if (xs.length < 2) return null;
  const last = xs[xs.length - 1];
  // Settled games end at 0 or 1; anything else was saved mid-game
  const aWon = last >= 0.999 ? true : last <= 0.001 ? false : null;
  let changes = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i - 1] !== 0.5 && xs[i] !== 0.5 && xs[i - 1] > 0.5 !== xs[i] > 0.5) changes++;
  const low = Math.min(...xs);
  const high = Math.max(...xs);
  return { kickoff: xs[0], low, high, aWon, winnerLow: aWon === null ? null : aWon ? low : 1 - high, leadChanges: changes };
}

export function siteRows(src: SiteSources): Record<string, Row[]> {
  const out: Record<string, Row[]> = {
    league_settings: [], team_weeks: [], waiver_pickups: [], faab_spent: [], trade_sides: [], trade_players: [],
    draft_results: [], odds_accuracy_games: [], odds_accuracy_playoffs: [], game_win_odds: [],
  };
  for (const l of src.leagues) {
    const s = l.settings ?? {};
    out.league_settings.push([
      l.season, s.num_teams ?? null, s.divisions ?? null, s.playoff_teams ?? null, s.playoff_week_start ?? null,
      (s.playoff_type ?? 0) === 0 && l.loser_bracket_id ? 1 : 0, (l.roster_positions ?? []).join(','),
      s.waiver_budget ?? null, s.trade_deadline ?? null, s.waiver_type === 2 ? 'FAAB' : s.waiver_type === 1 ? 'reverse standings' : s.waiver_type === 0 ? 'rolling' : null,
      s.max_keepers ?? null,
    ]);
  }
  for (const ins of src.insights) {
    for (const [rid, weeks] of Object.entries(ins.teams ?? {})) {
      for (const w of weeks) out.team_weeks.push([ins.season, w.week, Number(rid), w.points, w.opponentPoints, w.optimal, w.projected, w.projectedBest ?? null]);
    }
    for (const m of ins.waivers ?? []) {
      out.waiver_pickups.push([ins.season, m.week, m.rosterId, m.playerId, m.type, m.bid, m.losingBids.map((b) => `${b.rosterId}:${b.bid}`).join(', ') || null, m.dropped.join(',') || null, m.startedPoints, m.startedWeeks]);
    }
    for (const [rid, spent] of Object.entries(ins.faabUsed ?? {})) out.faab_spent.push([ins.season, Number(rid), spent, ins.faabBudget]);
  }
  for (const t of src.trades) {
    const name = (id: string) => t.players[id]?.name ?? id;
    for (const trade of t.trades) {
      for (const side of trade.sides) {
        const at = side.atTime;
        out.trade_sides.push([
          t.season, trade.id, trade.effectiveWeek ?? trade.week, side.rosterId, side.receives.map(name).join(', '), side.sends.map(name).join(', '),
          side.picks.join(', ') || null, side.faab, r3(at?.before.playoffs), r3(at?.after.playoffs), r3(at?.before.champion), r3(at?.after.champion),
          at?.lineupPerWeek ?? null, side.hindsight.points, side.hindsight.starts, netHindsight(trade, side),
        ]);
        for (const p of side.receives) out.trade_players.push([t.season, trade.id, side.rosterId, p, 'received', side.hindsight.byPlayer?.[p] ?? null]);
        for (const p of side.sends) out.trade_players.push([t.season, trade.id, side.rosterId, p, 'sent', null]);
      }
    }
  }
  for (const d of src.drafts) {
    for (const p of d.picks ?? []) {
      out.draft_results.push([d.season, p.pick_no, p.round, p.roster_id, p.player_id, p.name, p.position, p.amount ?? null, p.games ?? null, p.total ?? null, p.ppw ?? null, p.median_ppg ?? null]);
    }
  }
  for (const g of src.accuracy?.games ?? []) out.odds_accuracy_games.push([g.season, g.week, r3(g.p), g.won ? 1 : 0]);
  for (const g of src.accuracy?.playoffs ?? []) out.odds_accuracy_playoffs.push([g.season, g.week, r3(g.p), g.made ? 1 : 0]);
  for (const wk of src.winHistory) {
    for (const m of wk.matchups) {
      const s = winSwings(m.odds);
      if (!s) continue;
      out.game_win_odds.push([wk.season, wk.week, m.a, m.b, r3(s.kickoff), r3(s.low), r3(s.high), s.aWon === null ? null : s.aWon ? m.a : m.b, r3(s.winnerLow), s.leadChanges]);
    }
  }
  return out;
}

/** The site's tables, empty */
export function createSiteTables(db: DatabaseSync) {
  db.exec(DDL);
}

/** The seasons each source covers, so adding them again replaces their rows */
function sourceSeasons(src: SiteSources): Record<string, Set<string>> {
  const s = (xs: Array<{ season: string }>) => new Set(xs.map((x) => x.season));
  const settings = s(src.leagues);
  return {
    league_settings: settings,
    team_weeks: s(src.insights),
    waiver_pickups: s(src.insights),
    faab_spent: s(src.insights),
    trade_sides: s(src.trades),
    trade_players: s(src.trades),
    draft_results: s(src.drafts),
    game_win_odds: s(src.winHistory),
  };
}

/** The site's analyses into a database being built (replacing what's there for the same seasons) */
export function addSiteRows(db: DatabaseSync, src: SiteSources) {
  createSiteTables(db);
  for (const [table, seasons] of Object.entries(sourceSeasons(src))) {
    for (const season of seasons) db.prepare(`DELETE FROM ${table} WHERE season = ?`).run(season);
  }
  if (src.accuracy) db.exec('DELETE FROM odds_accuracy_games; DELETE FROM odds_accuracy_playoffs;');
  const rows = siteRows(src);
  for (const [table, list] of Object.entries(rows)) {
    if (!list.length) continue;
    const stmt = db.prepare(`INSERT INTO ${table} VALUES (${list[0].map(() => '?').join(',')})`);
    for (const r of list) stmt.run(...r);
  }
  fillWinners(db);
}

/**
 * A timeline saved before its game was decided (it ends short of 0 or 1): the real result, from
 * the games table, names the winner (when the history is in this database)
 */
export function fillWinners(db: DatabaseSync) {
  const hasGames = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'games'").get();
  if (hasGames) db.exec(`
    UPDATE game_win_odds SET winner_roster_id = (
      SELECT CASE g.result WHEN 'W' THEN game_win_odds.a_roster_id WHEN 'L' THEN game_win_odds.b_roster_id END
      FROM games g WHERE g.season = game_win_odds.season AND g.week = game_win_odds.week AND g.roster_id = game_win_odds.a_roster_id AND g.opponent_roster_id = game_win_odds.b_roster_id
    ) WHERE winner_roster_id IS NULL;
    UPDATE game_win_odds SET winner_low = CASE WHEN winner_roster_id = a_roster_id THEN a_low ELSE ROUND(1 - a_high, 3) END
    WHERE winner_roster_id IS NOT NULL AND winner_low IS NULL;
  `);
}
