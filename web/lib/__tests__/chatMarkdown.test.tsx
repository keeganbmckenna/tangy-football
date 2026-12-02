import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import ChatMarkdown from '@/components/ui/ChatMarkdown';

describe('ChatMarkdown', () => {
  it('renders bold, lists and tables, numbers right-aligned', () => {
    const { container } = render(<ChatMarkdown text={'The best is **Hogs**.\n\n- one\n- two\n\n| Team | Pts |\n|---|---|\n| Hogs | 214.3 |'} />);
    expect(container.querySelector('strong')?.textContent).toBe('Hogs');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('td.text-right')?.textContent).toBe('214.3');
  });

  it('keeps a poem\'s lines: line breaks, > quotes and ``` blocks', () => {
    const plain = render(<ChatMarkdown text={'There once was a man\nwho went 0-14'} />).container;
    expect(plain.querySelectorAll('p br')).toHaveLength(1);
    const quote = render(<ChatMarkdown text={'Here:\n\n> Line one,\n> line **two**.'} />).container;
    expect(quote.querySelector('blockquote')?.querySelectorAll('br')).toHaveLength(1);
    expect(quote.querySelector('blockquote strong')?.textContent).toBe('two');
    expect(quote.textContent).not.toContain('>');
    const fenced = render(<ChatMarkdown text={'```\nTwo brothers,\none went lame.\n```\nAfter.'} />).container;
    expect(fenced.querySelector('pre')?.textContent).toBe('Two brothers,\none went lame.');
    expect(fenced.textContent).not.toContain('```');
    // Still streaming, no closing fence yet
    expect(render(<ChatMarkdown text={'```\nTwo brothers'} />).container.querySelector('pre')?.textContent).toBe('Two brothers');
  });

  it('renders italics, struck text, code, headings, dividers and a list starting past 1', () => {
    const c = render(<ChatMarkdown text={'## Top teams\n\nNot *that* bad, ~~never~~, see `luck`.\n\n---\n\n4. fourth\n5. fifth\n\nA_Schoell and B_Team stay plain.'} />).container;
    expect(c.querySelector('p.font-semibold')?.textContent).toBe('Top teams');
    expect(c.querySelector('em')?.textContent).toBe('that');
    expect(c.querySelector('s')?.textContent).toBe('never');
    expect(c.querySelector('code')?.textContent).toBe('luck');
    expect(c.querySelector('hr')).not.toBeNull();
    expect(c.querySelector('ol')?.getAttribute('start')).toBe('4');
    expect(c.textContent).toContain('A_Schoell and B_Team stay plain.');
    expect(c.textContent).not.toMatch(/[#*~`]/);
  });

  it('shows markdown escapes as the plain character', () => {
    const c = render(<ChatMarkdown text={'**\\[Intro\\]** and 2\\*3'} />).container;
    expect(c.textContent).toBe('[Intro] and 2*3');
  });

  it('reads a line starting with a year as text, not a list numbered from 2022', () => {
    const c = render(<ChatMarkdown text={'2022. Wincago Bears, 0-14.\n\n2023. The Honey Pot, 3-11.'} />).container;
    expect(c.querySelector('ol')).toBeNull();
    expect(c.textContent).toContain('2022. Wincago Bears');
  });

  it('keeps a bullet list with * markers a list, not italics', () => {
    const c = render(<ChatMarkdown text={'* one\n* two'} />).container;
    expect(c.querySelectorAll('li')).toHaveLength(2);
    expect(c.querySelector('em')).toBeNull();
  });

  it('copes with a table still streaming in (its header before its --- row)', () => {
    for (const partial of ['| Team | Pts |', 'Intro\n\n| Team | Pts |\n|--', '| Team |\n|---|\n| Hogs', '|', '||\n|']) {
      const { container } = render(<ChatMarkdown text={partial} />);
      expect(container.textContent?.length).toBeGreaterThan(0);
    }
  });

  it('never renders HTML', () => {
    const { container } = render(<ChatMarkdown text={'<img src=x onerror=alert(1)>'} />);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('links in answers', () => {
  it('links only to the site’s own sections, opening in place', () => {
    const { container } = render(<ChatMarkdown text={'See [What each team needs](/?tab=postseason#playoffs-needs) or [evil](https://evil.example) or [Jon](/?tab=history&manager=123)'} />);
    const links = [...container.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/?tab=postseason#playoffs-needs', '/?tab=history&manager=123']);
    expect(container.textContent).toContain('evil');
  });
});

describe('game links', () => {
  it('links to one game, nothing like it', () => {
    const { container } = render(<ChatMarkdown text={'[The comeback](/?season=2026&week=10&matchup=3) and [bad](/?season=2026&week=10&matchup=3&x=1)'} />);
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/?season=2026&week=10&matchup=3']);
  });
});

describe('links the server checked', () => {
  it('are clickable only when confirmed, and none while the answer is coming', () => {
    const text = '[Game A](/?season=2026&week=10&matchup=3) and [Game B](/?season=2026&week=10&matchup=9)';
    const checked = render(<ChatMarkdown text={text} links={['/?season=2026&week=10&matchup=3']} />).container;
    expect([...checked.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Game A']);
    const pending = render(<ChatMarkdown text={text} links={[]} />).container;
    expect(pending.querySelectorAll('a')).toHaveLength(0);
  });

  it('works inside a table, one link per row', () => {
    const { container } = render(<ChatMarkdown text={'| Game | Score |\n|---|---|\n| [W10](/?season=2026&week=10&matchup=3) | 146.8 |\n| [W1](/?season=2023&week=1&matchup=2) | 76.9 |'} />);
    expect([...container.querySelectorAll('td a')].map((a) => a.getAttribute('href'))).toEqual(['/?season=2026&week=10&matchup=3', '/?season=2023&week=1&matchup=2']);
  });
});
