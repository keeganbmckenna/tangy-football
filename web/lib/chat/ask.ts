/**
 * The Ask chat: a question about the league, answered by a model (through OpenRouter) that queries
 * the league's history (lib/chat/leagueDb.ts) with read-only SQL. Its cost is capped at every level:
 * the OpenRouter key's own credit limit (set on OpenRouter: the hard cap), a daily spend and question
 * count for the site and for each visitor, and per question a few queries, short answers and trimmed
 * results. The visitor and site caps are kept in memory, so they hold per server instance; the
 * key's credit limit holds everywhere.
 */

import type { DatabaseSync } from 'node:sqlite';
import { runQuery, SCHEMA } from '@/lib/chat/leagueDb';

/** OpenRouter's chat endpoint (CHAT_API_URL points elsewhere: a local stand-in for testing) */
export const OPENROUTER_URL = process.env.CHAT_API_URL || 'https://openrouter.ai/api/v1/chat/completions';

/** Per question */
export const LIMITS = {
  /** Characters in a question */
  questionChars: 500,
  /** Earlier messages sent along (the conversation so far), and characters in each */
  history: 6,
  historyChars: 2000,
  /** Model calls: each one may run queries; the last must answer */
  rounds: 5,
  /** Queries the model may run in one call */
  queriesPerRound: 3,
  /** Tokens the model may write per call */
  maxTokens: 900,
};

/** Per day, unless set in the environment */
export const DAILY = {
  perVisitor: Number(process.env.CHAT_VISITOR_DAILY_LIMIT ?? 20),
  site: Number(process.env.CHAT_SITE_DAILY_LIMIT ?? 400),
  /** Dollars the site may spend a day (OpenRouter reports each call's cost) */
  budget: Number(process.env.CHAT_DAILY_BUDGET_USD ?? 1),
};

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** What the browser hears as the answer is worked out (one JSON object per line) */
export type AskEvent =
  | { type: 'query'; sql: string; rows: number; error?: string }
  | { type: 'text'; delta: string }
  | { type: 'done'; cost: number | null }
  | { type: 'error'; message: string };

// ---------------------------------------------------------------------------
// Daily caps (in memory)

interface Day {
  date: string;
  visitors: Map<string, number>;
  questions: number;
  spent: number;
}
let day: Day = { date: '', visitors: new Map(), questions: 0, spent: 0 };
const today = () => new Date().toISOString().slice(0, 10);
const current = (): Day => (day.date === today() ? day : (day = { date: today(), visitors: new Map(), questions: 0, spent: 0 }));

/** Take one question from today's allowance, or say why not */
export function admit(visitor: string): string | null {
  const d = current();
  if (d.spent >= DAILY.budget) return "The Ask bot has used today's budget. It's back tomorrow.";
  if (d.questions >= DAILY.site) return "The Ask bot has answered all it can today. It's back tomorrow.";
  const n = d.visitors.get(visitor) ?? 0;
  if (n >= DAILY.perVisitor) return `That's ${DAILY.perVisitor} questions today, the most for one person. Back tomorrow.`;
  d.visitors.set(visitor, n + 1);
  d.questions++;
  return null;
}

export function recordSpend(cost: number) {
  current().spent += cost;
}

/** For tests */
export function resetDaily() {
  day = { date: '', visitors: new Map(), questions: 0, spent: 0 };
}

// ---------------------------------------------------------------------------
// The conversation

/** The question and the conversation so far, trimmed to the limits (null if there's no question) */
export function cleanMessages(input: unknown): ChatMessage[] | null {
  if (!Array.isArray(input)) return null;
  const msgs = input
    .filter((m): m is ChatMessage => !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.trim() }))
    .filter((m) => m.content);
  const last = msgs[msgs.length - 1];
  if (!last || last.role !== 'user' || last.content.length > LIMITS.questionChars) return null;
  const earlier = msgs.slice(0, -1).slice(-LIMITS.history).map((m) => ({ ...m, content: m.content.slice(0, LIMITS.historyChars) }));
  return [...earlier, last];
}

export interface PromptContext {
  /** The current season and its last scored week */
  season: string;
  lastScoredWeek: number;
  /** Managers and this season's team names, so simple questions need no lookup */
  managers: Array<{ managerId: string; username: string; firstName: string | null; teamName: string | null; rosterId: number | null }>;
  /** The team picked on the site ("Pick your team"), if any */
  myRosterId: number | null;
}

export function systemPrompt(ctx: PromptContext): string {
  const mine = ctx.managers.find((m) => m.rosterId !== null && m.rosterId === ctx.myRosterId);
  return `You answer questions about one fantasy football league, from its history in a SQLite database you query with the run_sql tool.

Today is ${today()}. The current season is ${ctx.season}; weeks through ${ctx.lastScoredWeek} are scored (nothing later exists yet).${
    mine ? ` The person asking manages ${mine.teamName ?? mine.username} (roster_id ${mine.rosterId} in ${ctx.season}, manager_id ${mine.managerId}): "my team" means them.` : ''
  }

Managers (manager_id, Sleeper name, first name, ${ctx.season} team name and roster_id):
${ctx.managers.map((m) => `${m.managerId} | ${m.username} | ${m.firstName ?? ''} | ${m.teamName ?? ''} | ${m.rosterId ?? ''}`).join('\n')}

Database:
${SCHEMA}

How to answer:
- Every number comes from a query. Never guess or use outside knowledge of players' stats. If the data can't answer it, say so plainly (weekly scores exist from 2022, when the league moved to Sleeper; 2014-2021 have final standings only).
- Write one SELECT at a time, always with a LIMIT (25 or fewer). season is TEXT ('2025'). roster_id is only unique within a season: join on season too, and use manager_id across seasons.
- Name teams by the season's team_name and the manager's first name (or username), e.g. "Bass Pro Shop (Rich)".
- Fantasy points for lineups are in lineups/starters; any NFL player's weekly points under the league's scoring are in player_weeks (regular-season NFL weeks only).
- "A season" means the regular season unless the question says otherwise (games.kind = 'regular').
- Keep answers short: a sentence or two, then a small markdown table for a list (10 rows at most). Round to 1 decimal.
- Only answer questions about this league and its players. For anything else, say you only know the league.`;
}

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'run_sql',
      description: 'Run one read-only SQLite SELECT on the league database. Returns columns and up to 50 rows.',
      parameters: { type: 'object', properties: { sql: { type: 'string', description: 'A single SELECT statement, with a LIMIT' } }, required: ['sql'] },
    },
  },
];

interface ToolCall {
  id: string;
  function: { name: string; arguments: string };
}

type ApiMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: Array<ToolCall & { type: 'function' }> }
  | { role: 'tool'; tool_call_id: string; content: string };

/** Read an OpenRouter streamed reply: its text as it comes, its tool calls, and its cost */
export async function readStream(
  body: ReadableStream<Uint8Array>,
  onText: (delta: string) => void
): Promise<{ text: string; toolCalls: ToolCall[]; cost: number | null }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let cost: number | null = null;
  const calls: ToolCall[] = [];
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return; // ": OPENROUTER PROCESSING" keep-alives and blanks
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk: { choices?: Array<{ delta?: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> } }>; usage?: { cost?: number }; error?: { message?: string } };
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    if (chunk.error) throw new Error(chunk.error.message ?? 'The model failed');
    if (typeof chunk.usage?.cost === 'number') cost = chunk.usage.cost;
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) {
      text += delta.content;
      onText(delta.content);
    }
    for (const tc of delta?.tool_calls ?? []) {
      const c = (calls[tc.index] ??= { id: '', function: { name: '', arguments: '' } });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.function.name += tc.function.name;
      if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, nl).trim());
      buffer = buffer.slice(nl + 1);
    }
  }
  if (buffer.trim()) handle(buffer.trim());
  return { text, toolCalls: calls.filter(Boolean), cost };
}

/**
 * Answer the conversation's last question: the model queries until it can answer (or runs out of
 * rounds, when it must answer with what it has). Events go to emit as they happen.
 */
export async function answer(opts: {
  db: DatabaseSync;
  messages: ChatMessage[];
  context: PromptContext;
  apiKey: string;
  model: string;
  emit: (e: AskEvent) => void;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const { db, apiKey, model, emit } = opts;
  const doFetch = opts.fetchImpl ?? fetch;
  const messages: ApiMessage[] = [{ role: 'system', content: systemPrompt(opts.context) }, ...opts.messages];
  let spent = 0;
  let known = false;
  try {
    for (let round = 0; round < LIMITS.rounds; round++) {
      const last = round === LIMITS.rounds - 1;
      const res = await doFetch(OPENROUTER_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          tools: TOOLS,
          tool_choice: last ? 'none' : 'auto',
          max_tokens: LIMITS.maxTokens,
          temperature: 0.2,
          stream: true,
          usage: { include: true },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok || !res.body) {
        const detail = await res.text().catch(() => '');
        throw new Error(res.status === 402 ? 'The Ask bot is out of credit for now.' : `The model service failed (${res.status}). ${detail.slice(0, 200)}`);
      }
      const { text, toolCalls, cost } = await readStream(res.body, (delta) => emit({ type: 'text', delta }));
      if (cost !== null) {
        spent += cost;
        known = true;
        recordSpend(cost);
      }
      const calls = toolCalls.filter((c) => c.function.name === 'run_sql').slice(0, LIMITS.queriesPerRound);
      if (!calls.length || last) break;
      messages.push({ role: 'assistant', content: text || null, tool_calls: calls.map((c) => ({ ...c, type: 'function' as const })) });
      for (const c of calls) {
        let sql = '';
        try {
          sql = String((JSON.parse(c.function.arguments || '{}') as { sql?: unknown }).sql ?? '');
        } catch {
          sql = '';
        }
        const result = sql ? runQuery(db, sql) : ({ ok: false, error: 'No SQL given.' } as const);
        emit({ type: 'query', sql, rows: result.ok ? result.rows.length : 0, ...(result.ok ? {} : { error: result.error }) });
        messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result) });
      }
    }
    emit({ type: 'done', cost: known ? spent : null });
  } catch (e) {
    emit({ type: 'error', message: e instanceof Error ? e.message : 'Something went wrong.' });
  }
}
