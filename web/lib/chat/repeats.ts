/**
 * A model stuck in a loop writes the same paragraphs over and over until its token cap (an Unhinged
 * answer once repeated three paragraphs for 8,000 tokens). This finds where an answer starts
 * repeating itself: the start of a finished paragraph that's the same as one before it.
 */

/** A paragraph as compared: spacing, emphasis marks and punctuation ignored */
const norm = (p: string) =>
  p
    .replace(/[*_()]/g, '')
    .replace(/[.!?,…:;"'’]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * A loop of short paragraphs ("Go.", "**DONE.**", "*(Running.)*" over and over): of the last
 * WINDOW finished paragraphs, at least SHORT_REPEATS are copies of earlier ones
 */
const WINDOW = 10;
const SHORT_REPEATS = 6;

/**
 * Where the repeating begins, or null: the start of a finished paragraph that copies a long one
 * before it, or where a run of short copies begins. Short paragraphs repeating now and then ("---",
 * "Yes.") don't count.
 */
export function repeatStart(text: string, minChars = 80): number | null {
  const seen = new Set<string>();
  const breaks = /\n\s*\n/g;
  // The recent finished paragraphs: where each starts, and whether it copies an earlier one
  const recent: { start: number; copy: boolean }[] = [];
  let start = 0;
  let m: RegExpExecArray | null;
  // Only finished paragraphs (followed by a blank line): the last one may still be coming
  while ((m = breaks.exec(text))) {
    const p = norm(text.slice(start, m.index));
    if (p) {
      const copy = seen.has(p);
      if (copy && p.length >= minChars) return start;
      seen.add(p);
      recent.push({ start, copy });
      if (recent.length > WINDOW) recent.shift();
      if (recent.filter((r) => r.copy).length >= SHORT_REPEATS) return recent.find((r) => r.copy)!.start;
    }
    start = m.index + m[0].length;
  }
  return null;
}
