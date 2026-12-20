import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveGame, LiveProjection } from '../analyze/live';
import type { EspnPlay } from '../liveData';
import type { LogEntry } from '../statsLog';
import type { SleeperLeague, SleeperMatchup } from '../types';

// A finished hour's checkpoint is kept (here: for good), so what it was built from is what the chart shows
const store = new Map<string, unknown>();
vi.mock('next/cache', () => ({
  unstable_cache:
    <T,>(fn: () => Promise<T>, key: string[]) =>
    async () => {
      const k = key.join('|');
      if (!store.has(k)) store.set(k, await fn());
      return store.get(k) as T;
    },
}));

// One matchup: team 1 starts a1 (AAA), team 2 starts b1 (BBB); a1 catches a touchdown half an hour in
const T0 = 1_800_000_000; // the start of hour 500000
const tdPlay: EspnPlay = { t: T0 + 1790, text: 'J.Goff pass short right to M.Lemon for 12 yards, TOUCHDOWN.', scoring: true };
const log: LogEntry[] = [{ t: T0, g: { AAA: [1, 1, 0, 0], BBB: [1, 1, 0, 0] } }];
for (let k = 1; k <= 130; k++) {
  const t = T0 + 30 * k;
  const left = Math.max(0, Math.round((1 - k / 120) * 1000) / 1000);
  const entry: LogEntry = { t, g: { AAA: [1, left, k >= 60 ? 7 : 0, 0], BBB: [1, left, 0, k >= 60 ? 7 : 0] } };
  if (k === 60) entry.s = { a1: { rec: 1, rec_yd: 12, rec_td: 1 } };
  log.push(entry);
}
const hourOf = (t: number) => Math.floor(t / 3600);

vi.mock('@/lib/statsLog', () => ({
  // The touchdown's hour is finished, the next one still being written
  logHours: async () => ({ finished: [hourOf(T0)], open: [hourOf(T0) + 1] }),
  weekLog: async (_season: string, _week: number, hours: number[]) => log.filter((e) => hours.includes(hourOf(e.t))),
}));

const game = (opponent: string, home: boolean): LiveGame => ({ state: 'in', remaining: 0.5, label: 'Q3', opponent, home, espnId: '9' });
const proj = (team: string, name: string): LiveProjection => ({ points: 15, team, spreadRatio: 0.6, name, position: 'WR', injury: null });
const matchup = (rosterId: number, starter: string) => ({ roster_id: rosterId, matchup_id: 1, starters: [starter], players: [starter], points: 0 }) as SleeperMatchup;

vi.mock('@/lib/liveProjections', () => ({
  fetchJson: async () => [matchup(1, 'a1'), matchup(2, 'b1')],
  starterProjections: async () => ({ a1: proj('AAA', 'Mike Lemon'), b1: proj('BBB', 'Other Guy') }),
  allowedScoring: () => ({}),
}));
vi.mock('@/lib/liveSave', () => ({ seasonSpread: async () => 25 }));

// The cached play-by-play: from before the touchdown (a stale copy); straight from ESPN: up to date
const espn = { fresh: async (): Promise<EspnPlay[]> => [tdPlay] };
vi.mock('@/lib/liveData', () => ({
  scoreboard: async () => ({ AAA: game('BBB', true), BBB: game('AAA', false) }),
  gamePlays: async () => [],
  fetchGamePlays: () => espn.fresh(),
}));

const league = { league_id: 'L', season: '2026', scoring_settings: { rec: 1, rec_yd: 0.1, rec_td: 6 }, settings: {} } as unknown as SleeperLeague;
const touchdowns = async () => {
  const { replayWeek } = await import('../winReplay');
  const [m] = (await replayWeek(league, 15))?.matchups ?? [];
  return (m?.events ?? []).filter((e) => e.t === tdPlay.t).length;
};

describe("a finished hour's checkpoint", () => {
  beforeEach(() => {
    store.clear();
    espn.fresh = async () => [tdPlay];
  });

  it('keeps the big plays a stale copy of the play-by-play would have missed', async () => {
    expect(await touchdowns()).toBe(1);
    // And from the kept checkpoint on the next request
    expect(store.size).toBe(1);
    expect(await touchdowns()).toBe(1);
  });

  it("isn't kept when ESPN doesn't answer, so the next request builds it with the plays", async () => {
    espn.fresh = async () => {
      throw new Error('ESPN timed out');
    };
    expect(await touchdowns()).toBe(0);
    expect(store.size).toBe(0);
    espn.fresh = async () => [tdPlay];
    expect(await touchdowns()).toBe(1);
  });
});
