import { describe, expect, it } from 'vitest';
import { heldWeeks, playerMoves, validPlayerId } from '@/lib/playerPage';
import type { SleeperDraftPick, SleeperMatchup, SleeperTransaction } from '@/lib/types';

const m = (roster_id: number, players: string[], starters: string[], points: number, pp: Record<string, number> = {}): SleeperMatchup =>
  ({ roster_id, matchup_id: 1, points, players, starters, players_points: pp }) as SleeperMatchup;

const tx = (t: Partial<SleeperTransaction>): SleeperTransaction =>
  ({ type: 'free_agent', transaction_id: 'x', status: 'complete', leg: 1, settings: null, roster_ids: [], adds: null, drops: null, created: 1, status_updated: 1, creator: '', consenter_ids: [], ...t }) as SleeperTransaction;

describe('player page', () => {
  it('accepts player and defense ids only', () => {
    expect(validPlayerId('7564')).toBe(true);
    expect(validPlayerId('CIN')).toBe(true);
    expect(validPlayerId('../x')).toBe(false);
    expect(validPlayerId('')).toBe(false);
  });

  it('lists the weeks he was rostered, started or not, skipping unplayed weeks', () => {
    const weeks = heldWeeks('p', [
      [m(1, ['p', 'q'], ['p'], 100, { p: 12.5 }), m(2, ['r'], ['r'], 90)],
      [m(1, ['q'], ['q'], 80), m(3, ['p'], [], 70, { p: 4 })],
      [m(3, ['p'], ['p'], 0), m(2, ['r'], ['r'], 0)],
    ]);
    expect(weeks).toEqual([
      { week: 1, roster: 1, started: true, points: 12.5 },
      { week: 2, roster: 3, started: false, points: 4 },
    ]);
  });

  it('keeps a $0 FAAB bid in a FAAB league only', () => {
    const claim = [tx({ type: 'waiver', leg: 2, adds: { p: 3 }, settings: { waiver_bid: 0 } })];
    expect(playerMoves('p', [], claim, true)[0].bid).toBe(0);
    expect(playerMoves('p', [], claim, false)[0].bid).toBeUndefined();
  });

  it('orders his moves: the draft, then drops before adds in the same move, trades with both sides', () => {
    const picks = [{ pick_no: 5, round: 1, draft_slot: 5, player_id: 'p', picked_by: 'u', roster_id: 4, metadata: { amount: '68' } }] as SleeperDraftPick[];
    const moves = playerMoves('p', picks, [
      tx({ type: 'trade', leg: 4, adds: { p: 2 }, drops: { p: 4 }, status_updated: 50 }),
      tx({ type: 'waiver', leg: 6, adds: { p: 7 }, drops: { p: 2 }, settings: { waiver_bid: 12 }, status_updated: 80 }),
      tx({ type: 'free_agent', leg: 3, adds: { q: 1 }, status_updated: 10 }),
      tx({ type: 'waiver', leg: 5, adds: { p: 9 }, status: 'failed', status_updated: 60 }),
    ]);
    expect(moves.map((x) => [x.kind, x.week, x.to, x.from, x.bid])).toEqual([
      ['draft', 0, 4, null, 68],
      ['trade', 4, 2, 4, undefined],
      ['drop', 6, null, 2, undefined],
      ['waiver', 6, 7, null, 12],
    ]);
  });
});
