import { describe, expect, it } from 'vitest';
import { newestLeagueId, type LeagueLink, type NewestLeagueIo } from '../newestLeague';

// 2025 -> 2026 (in season) -> 2027 (status set per test), renewed by the owner u1; u2 also manages
function sleeper(next: LeagueLink | null, renewedBy = 'u1'): NewestLeagueIo & { calls: string[] } {
  const leagues: Record<string, LeagueLink> = {
    L25: { league_id: 'L25', season: '2025', status: 'complete', previous_league_id: null },
    L26: { league_id: 'L26', season: '2026', status: 'in_season', previous_league_id: 'L25' },
    ...(next ? { [next.league_id]: next } : {}),
  };
  const calls: string[] = [];
  return {
    calls,
    league: async (id) => leagues[id] ?? null,
    users: async () => [
      { user_id: 'u2', is_owner: false },
      { user_id: 'u1', is_owner: true },
    ],
    userLeagues: async (userId, season) => {
      calls.push(`${userId}:${season}`);
      // Each manager has other leagues too
      const other = { league_id: `X${season}${userId}`, season, status: 'in_season', previous_league_id: 'someone-else' };
      return Object.values(leagues).filter((l) => l.season === season && userId === renewedBy).concat(other);
    },
  };
}

describe('newestLeagueId', () => {
  it('follows renewals forward from any earlier season', async () => {
    expect(await newestLeagueId(sleeper(null), 'L25')).toBe('L26');
    expect(await newestLeagueId(sleeper(null), 'L26')).toBe('L26');
  });

  it('moves to the renewal once its draft has started, not while it is an empty shell', async () => {
    const shell = { league_id: 'L27', season: '2027', status: 'pre_draft', previous_league_id: 'L26' };
    expect(await newestLeagueId(sleeper(shell), 'L26')).toBe('L26');
    expect(await newestLeagueId(sleeper({ ...shell, status: 'drafting' }), 'L26')).toBe('L27');
    expect(await newestLeagueId(sleeper({ ...shell, status: 'in_season' }), 'L25')).toBe('L27');
  });

  it('asks the owner first, then the other managers', async () => {
    const io = sleeper(null);
    await newestLeagueId(io, 'L26');
    expect(io.calls[0]).toBe('u1:2027');
    const byManager = sleeper({ league_id: 'L27', season: '2027', status: 'in_season', previous_league_id: 'L26' }, 'u2');
    expect(await newestLeagueId(byManager, 'L26')).toBe('L27');
  });

  it('keeps the configured league when Sleeper has no such league', async () => {
    expect(await newestLeagueId(sleeper(null), 'missing')).toBe('missing');
  });
});
