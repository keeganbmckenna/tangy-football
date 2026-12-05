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

  it('finds a loop of short paragraphs, cutting where the copies begin', () => {
    const intro = [para(1), 'Say the word.', 'Go.', '**GO.**', '*(Still waiting.)*'];
    const loop = ['Go.', '*(Running.)*', '**DONE.**', 'Go.', '*(running)*', 'Done.', '**Go.**', 'RUNNING.'];
    const text = [...intro, ...loop, ''].join('\n\n');
    const at = repeatStart(text);
    expect(at).not.toBeNull();
    // The first copy is the second "Go." (the "**GO.**" right after the first one)
    expect(text.slice(0, at!).trim()).toBe([para(1), 'Say the word.', 'Go.'].join('\n\n'));
  });

  it("leaves an answer alone that repeats a short line now and then", () => {
    const parts = [para(1), '---', para(2), '---', para(3), '---', para(4), 'Yes.', para(5), 'Yes.', para(6), '---', ''];
    expect(repeatStart(parts.join('\n\n'))).toBeNull();
  });
});
