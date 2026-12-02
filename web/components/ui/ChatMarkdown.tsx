import { Fragment, type ReactNode } from 'react';
import { allowedLink, navigateTo } from '@/lib/chat/links';

/**
 * **bold**, *italic*, ~~struck~~, `code` and [links](/?tab=...) within a line, as React nodes (never
 * HTML). Only the site's own links (lib/chat/links.ts) become links, opening in place; any other
 * stays plain text. Italic is *stars* only: underscores are in managers' usernames (A_Schoell).
 */
function inline(text: string, links?: string[]): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\s](?:[^*]*[^*\s])?\*|\[[^\]]+\]\([^)\s]+\))/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{inline(p.slice(2, -2), links)}</strong>;
    if (p.startsWith('~~') && p.endsWith('~~') && p.length > 4) return <s key={i}>{p.slice(2, -2)}</s>;
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) return <code key={i} className="rounded bg-[var(--surface)] px-1 font-mono text-[0.85em]">{p.slice(1, -1)}</code>;
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return <em key={i}>{inline(p.slice(1, -1), links)}</em>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(p);
    if (link) {
      const [, label, href] = link;
      if (!allowedLink(href) || (links && !links.includes(href))) return <Fragment key={i}>{label}</Fragment>;
      return (
        <a
          key={i}
          href={href}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            navigateTo(href);
          }}
          className="font-medium text-[var(--info-text)] underline decoration-1 underline-offset-2 hover:decoration-2"
        >
          {label}
        </a>
      );
    }
    // Markdown escapes (\[Intro\], \*) show as the plain character
    return <Fragment key={i}>{p.replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, '$1')}</Fragment>;
  });
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Lines kept as lines (a poem, an address): each after the first on a new line */
function lineByLine(rows: string[], links?: string[]): ReactNode {
  return rows.map((r, k) => (
    <Fragment key={k}>
      {k > 0 && <br />}
      {inline(r, links)}
    </Fragment>
  ));
}

const FENCE = /^\s*```/;
const QUOTE = /^\s*>\s?/;
const HEADING = /^\s*#{1,6}\s+/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

/**
 * The little markdown a chat answer uses: paragraphs (a line break stays a line break, so a poem
 * keeps its lines), **bold**, bulleted and numbered lists, > quotes, ``` blocks, and tables (which
 * scroll sideways on a phone rather than squeeze). Plain text otherwise.
 */
export default function ChatMarkdown({ text, links }: { text: string; links?: string[] }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    // A table: a header row, a --- row, then rows
    if (line.trim().startsWith('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const head = cells(line);
      const body: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) body.push(cells(lines[i++]));
      const numeric = head.map((_, c) => body.length > 0 && body.every((r) => /^[-+]?[\d.,%$]+$/.test(r[c] ?? '')));
      blocks.push(
        <div key={blocks.length} className="-mx-1 overflow-x-auto">
          <table className="my-1 min-w-full text-[0.8125rem]">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                {head.map((h, c) => (
                  <th key={c} className={`whitespace-nowrap px-1 py-1 font-medium ${numeric[c] ? 'text-right' : ''}`}>{inline(h, links)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k} className="border-b border-[var(--border)] last:border-0">
                  {head.map((_, c) => (
                    <td key={c} className={`px-1 py-1 align-top ${numeric[c] ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{inline(r[c] ?? '', links)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    // A heading: a short bold line of its own
    if (HEADING.test(line)) {
      blocks.push(
        <p key={blocks.length} className="pt-1 font-semibold text-[var(--foreground)]">
          {inline(line.replace(HEADING, '').replace(/\s*#+\s*$/, ''), links)}
        </p>
      );
      i++;
      continue;
    }
    // A divider
    if (RULE.test(line)) {
      blocks.push(<hr key={blocks.length} className="border-[var(--border)]" />);
      i++;
      continue;
    }
    // A ``` block, to its closing ``` (or the end, while it's still streaming): kept exactly as written
    if (FENCE.test(line)) {
      const rows: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) rows.push(lines[i++]);
      i++;
      blocks.push(
        <pre key={blocks.length} className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface)] px-3 py-2 font-sans">
          {rows.join('\n').trim()}
        </pre>
      );
      continue;
    }
    // A quote: its lines, each kept on its own line
    if (QUOTE.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) rows.push(lines[i++].replace(QUOTE, ''));
      blocks.push(
        <blockquote key={blocks.length} className="border-l-2 border-[var(--border)] pl-3 italic">
          {lineByLine(rows, links)}
        </blockquote>
      );
      continue;
    }
    // A numbered item is 1-3 digits: a line starting with a year ("2022. Wincago Bears…") is text, not item 2022
    const bullet = /^\s*(?:[-*•]|\d{1,3}[.)])\s+/;
    if (bullet.test(line)) {
      const ordered = /^\s*\d/.test(line);
      // A numbered list starts where its first number says (a list split by a table goes on from 4)
      const start = ordered ? Number(/\d+/.exec(line)![0]) : undefined;
      const items: string[] = [];
      while (i < lines.length && bullet.test(lines[i])) items.push(lines[i++].replace(bullet, ''));
      const List = ordered ? 'ol' : 'ul';
      blocks.push(
        <List key={blocks.length} start={start !== 1 ? start : undefined} className={`ml-5 space-y-0.5 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((t, k) => (
            <li key={k}>{inline(t, links)}</li>
          ))}
        </List>
      );
      continue;
    }
    // A paragraph: this line (whatever it is: a table row without its --- row yet, while streaming,
    // reads as text), then lines up to a blank line or another block
    const para: string[] = [lines[i++]];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !bullet.test(lines[i]) &&
      !lines[i].trim().startsWith('|') &&
      !FENCE.test(lines[i]) &&
      !QUOTE.test(lines[i]) &&
      !HEADING.test(lines[i]) &&
      !RULE.test(lines[i])
    )
      para.push(lines[i++]);
    blocks.push(<p key={blocks.length}>{lineByLine(para, links)}</p>);
  }
  // Long unbroken words (a URL, a run of characters) wrap rather than push past the screen's edge
  return <div className="space-y-2 break-words">{blocks}</div>;
}
