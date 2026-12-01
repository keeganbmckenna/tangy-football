// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addSiteTables, siteRows, winSwings, type SiteSources, type WinHistoryWeek } from '@/lib/chat/siteTables';
import { netHindsight } from '@/lib/analyze/tradeLeaders';
import type { TradeHistoryResponse } from '@/lib/analyze/trade';

const DATA = path.resolve(__dirname, '../../public/data');
const json = <T,>(p: string): T => JSON.parse(readFileSync(path.join(DATA, p), 'utf8')) as T;

function sources(): SiteSources {
  const wh = readdirSync(path.join(DATA, 'win-history/2025')).map((f) => json<WinHistoryWeek>(`win-history/2025/${f}`));
  return {
    leagues: [],
    insights: [json('season-insights/2025.json')],
    trades: [json('trades/2025.json')],
    drafts: [json('drafts/2025.json')],
    accuracy: json('accuracy.json'),
    winHistory: wh,
  };
}

describe.runIf(existsSync(path.join(DATA, 'trades/2025.json')))("the site's analyses as tables (2025)", () => {
  it('keeps every trade side with the Trades page verdict, and every pickup and pick', () => {
    const src = sources();
    const rows = siteRows(src);
    const trades = src.trades[0] as TradeHistoryResponse;
    expect(rows.trade_sides).toHaveLength(trades.trades.reduce((n, t) => n + t.sides.length, 0));
    const first = trades.trades[0];
    const row = rows.trade_sides.find((r) => r[1] === first.id && r[3] === first.sides[0].rosterId)!;
    expect(row[15]).toBe(netHindsight(first, first.sides[0]));
    expect(rows.waiver_pickups.length).toBe(src.insights[0].waivers.length);
    expect(rows.draft_results.length).toBe(src.drafts[0].picks.length);
    expect(rows.team_weeks.length).toBe(Object.values(src.insights[0].teams).reduce((n, w) => n + w.length, 0));
  });

  it('loads into SQLite and answers the questions it is for', () => {
    const db = new DatabaseSync(':memory:');
    addSiteTables(db, sources());
    const best = db.prepare('SELECT player_id, started_points FROM waiver_pickups ORDER BY started_points DESC LIMIT 1').get() as { started_points: number };
    expect(best.started_points).toBeGreaterThan(50);
    const comeback = db.prepare('SELECT winner_low FROM game_win_odds WHERE winner_low IS NOT NULL ORDER BY winner_low LIMIT 1').get() as { winner_low: number };
    expect(comeback.winner_low).toBeLessThan(0.5);
    const games = db.prepare('SELECT COUNT(*) AS n FROM game_win_odds').get() as { n: number };
    expect(games.n).toBeGreaterThan(50);
  });
});

describe('winSwings', () => {
  it('finds the winner, its lowest chance and the lead changes', () => {
    expect(winSwings([0.6, 0.4, 0.3, 0.7, 1])).toEqual({ kickoff: 0.6, low: 0.3, high: 1, aWon: true, winnerLow: 0.3, leadChanges: 2 });
    const bWon = winSwings([0.6, 0.8, 0])!;
    expect(bWon.aWon).toBe(false);
    expect(bWon.winnerLow).toBeCloseTo(0.2, 10);
    // Saved mid-game: no winner yet
    expect(winSwings([0.6, 0.7])).toMatchObject({ aWon: null, winnerLow: null });
  });
});
