import { describe, it, expect } from 'vitest';
import { readChat, readManager, readUrlState, urlSearchFor } from '../urlState';

describe('url state', () => {
  it('round-trips a tab and season, leaving out the defaults', () => {
    expect(urlSearchFor('overview', '2026', '2026')).toBe('');
    expect(urlSearchFor('history', '2026', '2026')).toBe('?tab=history');
    expect(urlSearchFor('draft', '2023', '2026')).toBe('?tab=draft&season=2023');
    expect(readUrlState('?tab=draft&season=2023')).toEqual({ tab: 'draft', season: '2023' });
  });

  it('sends links to merged tabs to where their cards went', () => {
    expect(readUrlState('?tab=weekly').tab).toBe('stats');
    expect(readUrlState('?tab=trends&season=2024')).toEqual({ tab: 'stats', season: '2024' });
    expect(readUrlState('?tab=advanced').tab).toBe('stats');
    expect(readUrlState('?tab=trades').tab).toBe('rosters');
  });

  it('ignores unknown tabs and malformed seasons', () => {
    expect(readUrlState('?tab=nope&season=abc')).toEqual({ tab: null, season: null });
    expect(readUrlState('')).toEqual({ tab: null, season: null });
  });

  it('keeps a manager page in the History tab only', () => {
    expect(urlSearchFor('history', '2026', '2026', '123456')).toBe('?tab=history&manager=123456');
    expect(urlSearchFor('stats', '2026', '2026', '123456')).toBe('?tab=stats');
    expect(readManager('?tab=history&manager=123456')).toBe('123456');
    expect(readManager('?manager=abc')).toBeNull();
  });
});

describe('the Ask tab in the address bar', () => {
  it('keeps a chat only on Ask, and no season there', () => {
    expect(urlSearchFor('ask', '2024', '2026', null, 'abc123xyz')).toBe('?tab=ask&chat=abc123xyz');
    expect(urlSearchFor('ask', '2026', '2026', null, 'new')).toBe('?tab=ask&chat=new');
    expect(urlSearchFor('stats', '2026', '2026', null, 'abc123xyz')).toBe('?tab=stats');
    expect(readChat('?tab=ask&chat=abc123xyz')).toBe('abc123xyz');
    expect(readChat('?tab=ask&chat=<script>')).toBeNull();
    expect(readUrlState('?tab=ask').tab).toBe('ask');
  });
});
