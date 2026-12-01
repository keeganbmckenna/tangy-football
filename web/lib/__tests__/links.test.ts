import { describe, expect, it } from 'vitest';
import { checkLinks, linkGuide, parseLink, sectionAnchor } from '@/lib/chat/links';

describe('links in answers', () => {
  it('reads games, managers and sections, in a season', () => {
    expect(parseLink('/?season=2026&week=10&matchup=3')).toEqual({ kind: 'game', season: '2026', week: 10, matchup: 3 });
    expect(parseLink('/?tab=draft&season=2023#draft-results')).toEqual({ kind: 'page', tab: 'draft', season: '2023', manager: null, anchor: 'draft-results' });
    expect(parseLink('/?tab=history&manager=470855357208457216#head-to-head')).toMatchObject({ kind: 'page', manager: '470855357208457216', anchor: 'head-to-head' });
    expect(parseLink('/#standings')).toMatchObject({ tab: 'overview', anchor: 'standings' });
    expect(parseLink('/?season=2023#season-in-review')).toMatchObject({ tab: 'overview', season: '2023' });
  });

  it('refuses anything else', () => {
    for (const bad of [
      'https://evil.example/',
      '//evil.example/x',
      '/admin',
      '/?tab=draft#nope',
      '/?tab=stats&manager=1',
      '/?season=2026&week=10',
      '/?season=2026&week=10&matchup=3#x',
      '/?tab=bogus',
      '/?tab=history&manager=abc',
      '/?tab=draft&season=23',
      '/?tab=draft&x=1',
    ]) expect(parseLink(bad), bad).toBeNull();
  });

  it('keeps only links the database confirms', () => {
    const text = 'See [the comeback](/?season=2026&week=10&matchup=3), [a made-up game](/?season=2026&week=10&matchup=9), [Caleb](/?tab=history&manager=1), [nobody](/?tab=history&manager=2), [2019](/?season=2019) and [2030](/?season=2030).';
    const ok = checkLinks(text, {
      game: (s, w, m) => s === '2026' && w === 10 && m === 3,
      manager: (id) => id === '1',
      season: (s) => s === '2026' || s === '2019',
    });
    expect(ok).toEqual(['/?season=2026&week=10&matchup=3', '/?tab=history&manager=1', '/?season=2019']);
  });

  it('turns titles into anchors the way the prompt names them', () => {
    expect(sectionAnchor('How Accurate Are the Odds?')).toBe('how-accurate-are-the-odds');
    expect(sectionAnchor('Lifetime Luck')).toBe('lifetime-luck');
    expect(linkGuide()).toContain('#how-accurate-are-the-odds');
  });
});
