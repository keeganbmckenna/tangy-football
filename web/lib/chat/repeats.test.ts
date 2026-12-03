import { describe, expect, it } from 'vitest';
import { repeatStart } from './repeats';

const para = (n: number) => `Paragraph ${n}: the Ol' Factory is 1-11, and the family tree says this is the worst stretch the league has seen in years.`;

describe('repeatStart', () => {
  it('finds where a looping answer starts repeating a paragraph', () => {
    const text = [para(1), para(2), para(3), para(2), para(3), ''].join('\n\n');
    const at = repeatStart(text);
    expect(at).not.toBeNull();
    expect(text.slice(0, at!).trim()).toBe([para(1), para(2), para(3)].join('\n\n'));
  });

  it('ignores spacing and bold differences, short repeats, and a paragraph still being written', () => {
    expect(repeatStart([para(1), `**${para(1)}**  `, ''].join('\n\n'))).not.toBeNull();
    expect(repeatStart(['---', 'Yes.', '---', 'Yes.', ''].join('\n\n'))).toBeNull();
    // The second copy isn't finished (no blank line after it yet)
    expect(repeatStart([para(1), para(1)].join('\n\n'))).toBeNull();
    expect(repeatStart([para(1), para(2), ''].join('\n\n'))).toBeNull();
  });
});
