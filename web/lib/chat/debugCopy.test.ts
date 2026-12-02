import { describe, expect, it } from 'vitest';
import { chatForDebugging } from './debugCopy';
import type { Chat } from './chatStore';

const ctx = { url: 'https://example.test/?tab=ask&chat=c1', version: 'abc1234', myUserId: null, userAgent: 'UA', viewport: '375x812', remembersFrom: 0 };

describe('chatForDebugging', () => {
  it('lists each question and answer with its searches, model, cost and log id', () => {
    const chat: Chat = {
      id: 'c1',
      title: 'All-time ranks',
      titleFrom: 'model',
      createdAt: Date.UTC(2026, 11, 1),
      updatedAt: Date.UTC(2026, 11, 1, 0, 5),
      messages: [
        { role: 'user', content: 'Rank everyone all time' },
        {
          role: 'assistant',
          content: "I couldn't finish working that out.",
          queries: [{ sql: 'SELECT 1', rows: 1 }, { sql: 'SELECT nope', rows: 0, error: 'no such column' }],
          links: [],
          debug: { id: 'ab12cd34', model: 'deepseek/x', cost: 0.0012, ms: 41_200, at: Date.UTC(2026, 11, 1, 0, 4) },
        },
        { role: 'user', content: 'I meant all time' },
        { role: 'assistant', content: 'Partial', stopped: true, links: [] },
      ],
    };
    const text = chatForDebugging(chat, ctx);
    expect(text).toContain('# Ask chat for debugging: All-time ranks');
    expect(text).toContain('## Q1\n\nRank everyone all time');
    expect(text).toContain('## A1 (deepseek/x · $0.00120 · 41.2 s · log id ab12cd34');
    expect(text).toContain('2. error: no such column\n```sql\nSELECT nope\n```');
    expect(text).toContain('## A2 (model ? · cost ? · STOPPED)');
    expect(text).toContain('version abc1234');
  });
});
