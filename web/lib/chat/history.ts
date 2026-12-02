/**
 * What of a chat goes to the model with each question (shared by the server, which enforces it,
 * and the Ask tab, which says when older messages are left out). The newest messages until a
 * size budget, not a fixed count, so one long answer can't push out several short ones; each
 * earlier answer goes with the SQL behind it (not its rows), so a follow-up ("now for kickers")
 * can rerun it with a change. Older messages are simply left out: the cost per question stays
 * flat however long a chat runs.
 */

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  /** An answer's queries (SQL only) */
  queries?: string[];
}

export const HISTORY = {
  /** Characters of earlier messages sent with a question (text and SQL together) */
  budget: 10000,
  /** Characters of any one message's text */
  messageChars: 2000,
  /** Queries kept per answer, and characters of each */
  queries: 6,
  queryChars: 600,
};

const sizeOf = (m: HistoryMessage) => m.content.length + (m.queries ?? []).reduce((t, q) => t + q.length, 0);

/** One earlier message trimmed to the limits */
function trim(m: HistoryMessage): HistoryMessage {
  const queries = (m.queries ?? []).filter((q) => typeof q === 'string' && q.trim()).slice(-HISTORY.queries).map((q) => q.trim().slice(0, HISTORY.queryChars));
  return { role: m.role, content: m.content.trim().slice(0, HISTORY.messageChars), ...(m.role === 'assistant' && queries.length ? { queries } : {}) };
}

/**
 * The earlier messages that fit, newest kept first (oldest dropped), and how many were left out.
 * A question is never sent without the answer that followed it, nor an answer without its question.
 */
export function fitHistory(earlier: HistoryMessage[]): { kept: HistoryMessage[]; dropped: number } {
  const msgs = earlier.map(trim).filter((m) => m.content || m.queries?.length);
  let used = 0;
  let start = msgs.length;
  while (start > 0) {
    const next = sizeOf(msgs[start - 1]);
    if (used + next > HISTORY.budget) break;
    used += next;
    start--;
  }
  // Begin on a question, so an answer never arrives without what it answered
  while (start < msgs.length && msgs[start].role !== 'user') start++;
  return { kept: msgs.slice(start), dropped: start };
}

/** An earlier answer as the model reads it: its text, then the queries it ran */
export function withQueries(m: HistoryMessage): string {
  if (m.role !== 'assistant' || !m.queries?.length) return m.content;
  return `${m.content}\n\n(The queries behind this answer, to rerun or change for a follow-up:\n${m.queries.map((q) => `- ${q}`).join('\n')})`;
}
