import { Fragment, type ReactNode } from 'react';

/** **bold** within a line, as React nodes (never HTML) */
function inline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) => (p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : <Fragment key={i}>{p}</Fragment>));
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/**
 * The little markdown a chat answer uses: paragraphs, **bold**, bulleted and numbered lists, and
 * tables (which scroll sideways on a phone rather than squeeze). Plain text otherwise.
 */
export default function ChatMarkdown({ text }: { text: string }) {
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
                  <th key={c} className={`whitespace-nowrap px-1 py-1 font-medium ${numeric[c] ? 'text-right' : ''}`}>{inline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k} className="border-b border-[var(--border)] last:border-0">
                  {head.map((_, c) => (
                    <td key={c} className={`px-1 py-1 align-top ${numeric[c] ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{inline(r[c] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s+/;
    if (bullet.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      while (i < lines.length && bullet.test(lines[i])) items.push(lines[i++].replace(bullet, ''));
      const List = ordered ? 'ol' : 'ul';
      blocks.push(
        <List key={blocks.length} className={`ml-5 space-y-0.5 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((t, k) => (
            <li key={k}>{inline(t)}</li>
          ))}
        </List>
      );
      continue;
    }
    // A paragraph: this line (whatever it is: a table row without its --- row yet, while streaming,
    // reads as text), then lines up to a blank line or another block
    const para: string[] = [lines[i++].replace(/^#+\s*/, '')];
    while (i < lines.length && lines[i].trim() && !bullet.test(lines[i]) && !lines[i].trim().startsWith('|')) para.push(lines[i++].replace(/^#+\s*/, ''));
    blocks.push(<p key={blocks.length}>{inline(para.join(' '))}</p>);
  }
  return <div className="space-y-2">{blocks}</div>;
}
