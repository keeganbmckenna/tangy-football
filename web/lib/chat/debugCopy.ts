/**
 * A whole Ask chat as text, for debugging: every question and answer as saved, each answer's
 * searches (SQL, rows or error), links, model, cost, time and its id in the server log, plus the
 * site version and device. Pasted into a conversation with Claude (or an issue) it says what
 * happened without a screenshot.
 */
import type { Chat, StoredMessage } from '@/lib/chat/chatStore';

export interface DebugContext {
  /** The page's address */
  url: string;
  /** The deployed commit (NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA), or 'local' */
  version: string;
  /** The team picked in the header (a Sleeper user id), if any */
  myUserId: string | null;
  userAgent: string;
  viewport: string;
  /** Messages the model no longer sees from this index on (the chat's "remembers from here" line) */
  remembersFrom: number;
}

const when = (t: number | undefined) => (t ? new Date(t).toISOString().replace('.000Z', 'Z') : '?');

function answerLine(m: StoredMessage): string {
  const d = m.debug ?? {};
  const parts = [
    d.model ?? 'model ?',
    d.cost != null ? `$${d.cost.toFixed(5)}` : 'cost ?',
    d.ms != null ? `${(d.ms / 1000).toFixed(1)} s` : null,
    d.id ? `log id ${d.id}` : null,
    d.at ? when(d.at) : null,
    m.stopped ? 'STOPPED' : null,
    m.error ? 'ERROR' : null,
  ].filter(Boolean);
  return parts.join(' · ');
}

export function chatForDebugging(chat: Chat, ctx: DebugContext): string {
  const out: string[] = [
    `# Ask chat for debugging: ${chat.title}`,
    '',
    `- Chat ${chat.id} (${chat.mode ?? 'normal'} mode), started ${when(chat.createdAt)}, last ${when(chat.updatedAt)}, title from ${chat.titleFrom}`,
    `- Site ${ctx.url} (version ${ctx.version})`,
    `- Your team: ${ctx.myUserId ?? 'not picked'}`,
    `- Device: ${ctx.userAgent} (${ctx.viewport})`,
  ];
  let n = 0;
  chat.messages.forEach((m, i) => {
    if (i === ctx.remembersFrom && i > 0) out.push('', '_(The model no longer sees the messages above this line.)_');
    if (m.role === 'user') {
      n++;
      out.push('', `## Q${n}`, '', m.content);
      return;
    }
    out.push('', `## A${n} (${answerLine(m)})`, '');
    if (m.debug?.status) out.push(`Status shown: ${m.debug.status}`, '');
    out.push(m.content || '_(no text)_');
    if (m.error) out.push('', `Error shown: ${m.error}`);
    const queries = m.queries ?? [];
    if (queries.length) {
      out.push('', `### Searches (${queries.length})`);
      queries.forEach((q, k) => {
        out.push('', `${k + 1}. ${q.error ? `error: ${q.error}` : `${q.rows} ${q.rows === 1 ? 'row' : 'rows'}`}`, '```sql', q.sql, '```');
      });
    }
    if (m.links) out.push('', `Links checked as real: ${m.links.length ? m.links.join(', ') : 'none'}`);
  });
  return out.join('\n') + '\n';
}
