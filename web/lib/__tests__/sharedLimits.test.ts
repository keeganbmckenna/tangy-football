import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAILY, resetDaily } from '@/lib/chat/limits';
import { admitShared } from '@/lib/chat/sharedLimits';

describe('admitShared', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetDaily();
  });

  it('falls back to the in-memory caps without Redis', async () => {
    for (let i = 0; i < DAILY.perVisitor; i++) expect(await admitShared('a')).toBeNull();
    expect(await admitShared('a')).toMatch(/most for one person/);
  });

  it('counts in Redis when it is set up, and refuses once the visitor is at the cap', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://redis.test');
    vi.stubEnv('KV_REST_API_TOKEN', 't');
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const commands = JSON.parse(String(init.body)) as string[][];
      sent.push(commands);
      // Spent, site questions, this visitor's: the visitor is at the cap
      const result = commands[0][0] === 'GET' ? [0, 10, DAILY.perVisitor] : commands.map(() => 1);
      return new Response(JSON.stringify(result.map((r) => ({ result: r }))));
    });
    expect(await admitShared('b')).toMatch(/most for one person/);
    // Checked, but nothing counted for a refused question
    expect(sent).toHaveLength(1);
  });
});
