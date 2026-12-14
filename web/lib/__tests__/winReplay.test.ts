import { describe, expect, it } from 'vitest';
import type { LiveGame, LiveProjection } from '../analyze/live';
import type { LogEntry } from '../statsLog';
import type { SleeperMatchup } from '../types';
import { advance, correctionGaps, emptyState, history, replay, STEP_SECONDS, type ReplayInputs } from '../winReplay';

// One matchup: team 1 starts a1 (AAA), team 2 starts b1 (BBB); AAA plays BBB
const proj = (points: number, team: string, name: string): LiveProjection => ({ points, team, spreadRatio: 0.6, name, position: 'WR', injury: null });
const scoring = { rec: 1, rec_yd: 0.1, rec_td: 6 };
const matchup = (rosterId: number, starter: string, official?: number): SleeperMatchup =>
  ({ roster_id: rosterId, matchup_id: 1, starters: [starter], players: [starter], points: 0, ...(official !== undefined && { players_points: { [starter]: official } }) }) as SleeperMatchup;
const game = (opponent: string, home: boolean): LiveGame => ({ state: 'pre', remaining: 1, label: 'Sun 1:00 PM', opponent, home, espnId: '9' });
const T0 = 1_800_000_000;
const tdPlay = { t: T0 + 1790, text: 'J.Goff pass short right to M.Lemon for 12 yards, TOUCHDOWN.', scoring: true };

const inputs = (officialA?: number): ReplayInputs => ({
  matchups: [matchup(1, 'a1', officialA), matchup(2, 'b1', 0)],
  games: { AAA: game('BBB', true), BBB: game('AAA', false) },
  projections: { a1: proj(15, 'AAA', 'Mike Lemon'), b1: proj(15, 'BBB', 'Other Guy') },
  spread: 25,
  scoring,
  plays: { AAA: { plays: [tdPlay], teams: ['AAA', 'BBB'] }, BBB: { plays: [tdPlay], teams: ['BBB', 'AAA'] } },
});

// Kickoff, a catch (1.8), a touchdown catch half an hour in (8.2), then the game ends (an entry every 30 seconds)
const log: LogEntry[] = [{ t: T0, g: { AAA: [1, 1, 0, 0], BBB: [1, 1, 0, 0] } }];
for (let k = 1; k <= 120; k++) {
  const t = T0 + 30 * k;
  const entry: LogEntry = { t, g: { AAA: [1, Math.round((1 - k / 120) * 1000) / 1000, k >= 60 ? 7 : 0, 0], BBB: [1, Math.round((1 - k / 120) * 1000) / 1000, 0, k >= 60 ? 7 : 0] } };
  if (k === 10) entry.s = { a1: { rec: 1, rec_yd: 8 } };
  if (k === 60) entry.s = { a1: { rec: 2, rec_yd: 20, rec_td: 1 } };
  if (k === 120) entry.g = { AAA: [2, 0, 7, 0], BBB: [2, 0, 0, 7] };
  log.push(entry);
}

describe('win replay', () => {
  it("draws each matchup's odds and scores through the week from the shared log", () => {
    const h = replay('2026', 13, log, inputs())!;
    expect(h.times[0]).toBe(T0);
    expect(h.times.slice(1).every((t, i) => t - h.times[i] >= STEP_SECONDS || t === log[log.length - 1].t)).toBe(true);
    const m = h.matchups[0];
    expect(m).toMatchObject({ a: 1, b: 2 });
    // 2 catches, 20 yards and a touchdown: 2 + 2 + 6
    expect(m.scores[m.scores.length - 1]).toEqual([10, 0]);
    expect(m.odds[m.odds.length - 1]).toBe(1);
    expect(m.odds[0]).toBeCloseTo(0.5, 1);
    // The margin's spread at every point, for the final week's playoff odds; none once it's settled
    expect(m.sd).toHaveLength(h.times.length);
    expect(m.sd![0]).toBeGreaterThan(0);
  });

  it('finds the big play in the play-by-play', () => {
    const m = replay('2026', 13, log, inputs())!.matchups[0];
    expect(m.events).toEqual([expect.objectContaining({ t: tdPlay.t, players: [expect.objectContaining({ side: 'a', name: 'M. Lemon', pts: 8.2 })] })]);
  });

  it('draws the same chart carried on from hourly checkpoints as in one run', () => {
    const whole = replay('2026', 13, log, inputs());
    let state = emptyState();
    for (const part of [log.slice(0, 37), log.slice(37, 90), log.slice(90)]) state = advance(state, part, inputs(), false);
    // Checkpoints are cached as JSON
    state = JSON.parse(JSON.stringify(state));
    expect(history('2026', 13, advance(state, [], inputs(), true))).toEqual(whole);
  });

  it('ends at the official points after a stat correction, spread over the game', () => {
    // Sleeper took the touchdown's yards down to 10 after the game: 9 points, not 10
    const gaps = correctionGaps(log, inputs(9).matchups, scoring);
    expect(gaps).toEqual({ a1: -1 });
    const m = replay('2026', 13, log, { ...inputs(9), gaps })!.matchups[0];
    expect(m.scores[m.scores.length - 1]).toEqual([9, 0]);
    // Halfway through the game, half the correction is in
    const half = replay('2026', 13, log, inputs())!.matchups[0];
    const i = replay('2026', 13, log, inputs())!.times.indexOf(T0 + 30 * 60);
    expect(m.scores[i][0]).toBeCloseTo(half.scores[i][0] - 0.5, 1);
  });

  it('needs two points to draw anything', () => {
    expect(replay('2026', 13, log.slice(0, 1), inputs())).toBeNull();
  });
});
