import { describe, expect, it } from 'vitest';
import { admitMcp, MCP_LIMITS, oneAtATime } from '@/lib/mcp/limits';

// Without Redis (no KV_REST_API_* in tests) each instance counts in memory
describe('admitMcp', () => {
  it('lets a caller through up to the per-minute limit, then refuses with when to retry', async () => {
    const t = Date.parse('2026-12-15T12:00:10Z');
    for (let i = 0; i < MCP_LIMITS.perMinute; i++) expect((await admitMcp('a', false, t)).ok).toBe(true);
    const over = await admitMcp('a', false, t);
    expect(over.ok).toBe(false);
    expect(over.retryAfter).toBe(50);
    expect(over.remaining).toBe(0);
    // Another caller isn't affected, and the next minute starts over
    expect((await admitMcp('b', false, t)).ok).toBe(true);
    expect((await admitMcp('a', false, t + 60_000)).ok).toBe(true);
  });

  it('holds heavy tools to their own tighter limit', async () => {
    const t = Date.parse('2026-12-15T13:00:00Z');
    for (let i = 0; i < MCP_LIMITS.heavyPerMinute; i++) expect((await admitMcp('c', true, t)).ok).toBe(true);
    const over = await admitMcp('c', true, t);
    expect(over.ok).toBe(false);
    expect(over.reason).toMatch(/heavy/);
    expect((await admitMcp('c', false, t)).ok).toBe(true);
  });
});

describe('oneAtATime', () => {
  it('runs heavy jobs one by one and turns callers away past a short queue', async () => {
    let release!: () => void;
    const first = oneAtATime(() => new Promise<number>((r) => (release = () => r(1))));
    const queued = Array.from({ length: 4 }, (_, i) => oneAtATime(async () => i + 2));
    expect(await oneAtATime(async () => 99)).toEqual({ busy: true });
    release();
    expect(await first).toBe(1);
    expect(await Promise.all(queued)).toEqual([2, 3, 4, 5]);
  });
});
