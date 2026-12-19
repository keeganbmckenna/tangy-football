import { beforeEach, describe, expect, it, vi } from 'vitest';

// unstable_cache as it behaves after a quiet spell: a copy past its revalidate time is handed
// back as it was (the refresh happens in the background, too late for this request)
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

// A tiny Redis behind Upstash's REST pipeline: the week's hours and each hour's entries
const lists = new Map<string, string[]>();
const sets = new Map<string, Set<string>>();
const fetchMock = vi.fn(async (_url: string, init?: { body?: string }) => ({
  ok: true,
  json: async () =>
    (JSON.parse(init!.body!) as Array<Array<string | number>>).map(([cmd, key]) => ({
      result: cmd === 'LRANGE' ? (lists.get(String(key)) ?? []) : [...(sets.get(String(key)) ?? [])],
    })),
}));

const HOUR = 492_000;
const write = (t: number) => {
  const hour = Math.floor(t / 3600);
  const base = 'nfl:v1:2026:15';
  sets.set(`${base}:hours`, new Set([...(sets.get(`${base}:hours`) ?? []), String(hour)]));
  lists.set(`${base}:h:${hour}`, [...(lists.get(`${base}:h:${hour}`) ?? []), JSON.stringify({ t })]);
};

describe('reading the week log after a quiet spell', () => {
  beforeEach(() => {
    vi.resetModules();
    store.clear();
    lists.clear();
    sets.clear();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('KV_REST_API_URL', 'https://redis.test');
    vi.stubEnv('KV_REST_API_TOKEN', 'token');
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  it('reads Redis again rather than serve a stale copy of the hour being written', async () => {
    const { weekLog } = await import('../statsLog');
    const start = HOUR * 3600 + 60;
    vi.setSystemTime(start * 1000);
    write(start);
    expect((await weekLog('2026', 15)).map((e) => e.t)).toEqual([start]);
    // Ten quiet minutes of writes, then the next request
    for (let t = start + 60; t <= start + 600; t += 60) write(t);
    vi.setSystemTime((start + 610) * 1000);
    expect((await weekLog('2026', 15)).at(-1)!.t).toBe(start + 600);
  });

  it('finds an hour that began after the hours were last read', async () => {
    const { logHours } = await import('../statsLog');
    const start = HOUR * 3600 + 3000;
    vi.setSystemTime(start * 1000);
    write(start);
    expect((await logHours('2026', 15)).open).toEqual([HOUR]);
    write(start + 900);
    vi.setSystemTime((start + 905) * 1000);
    expect(await logHours('2026', 15)).toEqual({ finished: [HOUR], open: [HOUR + 1] });
  });

  it('keeps sharing a copy that is still fresh', async () => {
    const { weekLog } = await import('../statsLog');
    const start = HOUR * 3600 + 60;
    vi.setSystemTime(start * 1000);
    write(start);
    await weekLog('2026', 15);
    const calls = fetchMock.mock.calls.length;
    write(start + 10);
    vi.setSystemTime((start + 10) * 1000);
    expect((await weekLog('2026', 15)).map((e) => e.t)).toEqual([start]);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});
