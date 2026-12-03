/**
 * A model stuck in a loop writes the same paragraphs over and over until its token cap (an Unhinged
 * answer once repeated three paragraphs for 8,000 tokens). This finds where an answer starts
 * repeating itself: the start of a finished paragraph that's the same as one before it.
 */

/** A paragraph as compared: spacing and bold marks ignored */
const norm = (p: string) => p.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Where the repeating begins (the second copy's first character), or null; short paragraphs (a "---", "Yes.") don't count */
export function repeatStart(text: string, minChars = 80): number | null {
  const seen = new Set<string>();
  const breaks = /\n\s*\n/g;
  let start = 0;
  let m: RegExpExecArray | null;
  // Only finished paragraphs (followed by a blank line): the last one may still be coming
  while ((m = breaks.exec(text))) {
    const p = norm(text.slice(start, m.index));
    if (p.length >= minChars) {
      if (seen.has(p)) return start;
      seen.add(p);
    }
    start = m.index + m[0].length;
  }
  return null;
}
