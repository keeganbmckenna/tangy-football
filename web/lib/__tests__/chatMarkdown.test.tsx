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
