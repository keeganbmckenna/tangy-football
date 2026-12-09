import { describe, expect, it } from 'vitest';
import { matchTier, normalize, searchManagers, searchPages, searchPlayers, SITE_SECTIONS } from '@/lib/search';
import type { SearchManager, SearchPlayer } from '@/lib/searchIndex';

const players: SearchPlayer[] = [
  { i: '1', n: 'Josh Allen', p: 'QB', t: 'BUF', s: 300, r: 3 },
  { i: '2', n: 'Josh Allen', p: 'QB', x: 1 },
  { i: '3', n: 'Josh Downs', p: 'WR', t: 'IND', s: 150, r: 80 },
  { i: '4', n: 'Joshua Palmer', p: 'WR', t: 'BUF', s: 40, r: 200 },
  { i: '5', n: 'Tom Brady', p: 'QB', x: 1 },
  { i: '9', n: 'Josh Free', p: 'QB', s: 5 },
  { i: '6', n: 'Kyle Allen', p: 'QB', t: 'BUF', r: 900 },
  { i: '10', n: 'Kyle Gone', p: 'QB', r: 50 },
  { i: "7", n: "Ja'Marr Chase", p: 'WR', t: 'CIN', s: 250, r: 4 },
  { i: 'CIN', n: 'Cincinnati Bengals', p: 'DEF', t: 'CIN', s: 90 },
];

describe('search', () => {
  it('normalizes names', () => {
    expect(normalize("Ja'Marr  Chase")).toBe('jamarr chase');
    expect(normalize('D.K. Metcalf')).toBe('dk metcalf');
  });

  it('tiers matches', () => {
    expect(matchTier('Josh Allen', 'josh allen')).toBe(0);
    expect(matchTier('Josh Allen', 'allen')).toBe(1);
    expect(matchTier('Josh Allen', 'jo al')).toBe(1);
    expect(matchTier('Christian McCaffrey', 'caffrey')).toBe(2);
    expect(matchTier('Christian McCaffrey', 'mccafrey')).toBe(3);
    expect(matchTier('Josh Allen', 'zzz')).toBeNull();
  });

  it('puts top scorers first and retired players last', () => {
    const ids = searchPlayers(players, 'josh', 10).map((r) => (r.kind === 'player' ? r.player.i : ''));
    expect(ids).toEqual(['1', '3', '4', '9', '2']);
    expect(searchPlayers(players, 'allen', 10).map((r) => (r.kind === 'player' ? r.player.i : ''))).toEqual(['1', '6', '2']);
    // Kyle Gone has no NFL team: after Kyle Allen, despite his better rank
    expect(searchPlayers(players, 'kyle', 10).map((r) => (r.kind === 'player' ? r.player.i : ''))).toEqual(['6', '10']);
  });

  it('finds apostrophes, defenses and typos', () => {
    expect(searchPlayers(players, 'jamarr', 5)[0]).toMatchObject({ player: { i: '7' } });
    expect(searchPlayers(players, 'cin', 5).map((r) => (r.kind === 'player' ? r.player.i : ''))).toContain('CIN');
    expect(searchPlayers(players, 'brday', 5)[0]).toMatchObject({ player: { i: '5' } });
  });

  it('finds managers by an old team name', () => {
    const managers: SearchManager[] = [{ userId: 'u', name: 'kbm', firstName: 'Keegan', avatarUrl: null, teams: ['Now Team', 'Old Squad'], from: '2017', to: '2026', titles: 1 }];
    expect(searchManagers(managers, 'keeg', 5)[0]).toMatchObject({ tier: 1, via: undefined });
    expect(searchManagers(managers, 'old squad', 5)[0]).toMatchObject({ tier: 0, via: 'Old Squad' });
  });

  it('finds cards by the words people use', () => {
    const pages = SITE_SECTIONS.map((s) => ({ ...s, sub: '' }));
    expect(searchPages(pages, 'faab', 5).map((r) => (r.kind === 'page' ? r.page.name : ''))).toContain('Waiver Finder');
    expect(searchPages(pages, 'play all', 5).map((r) => (r.kind === 'page' ? r.page.name : ''))).toContain('Live Play-All');
  });
});
