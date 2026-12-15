/**
 * The Ask chat: a question about the league, answered by a model (through OpenRouter) that queries
 * the league's history (lib/chat/leagueDb.ts) with read-only SQL. Its cost is capped at every level:
 * the OpenRouter key's own credit limit (set on OpenRouter: the hard cap), a daily spend and question
 * count for the site and for each visitor, and per question a few queries, short answers and trimmed
 * results. The visitor and site caps are kept in memory, so they hold per server instance; the
 * key's credit limit holds everywhere.
 */

import type { DatabaseSync } from 'node:sqlite';
import { runQuery, type QueryResult } from '@/lib/chat/leagueDb';
export { allowedLink } from '@/lib/chat/links';
import { DAILY, LIMITS, admit, limitsFor, recordSpend, resetDaily } from '@/lib/chat/limits';
import { REFUSAL, refusalFor, systemMessage, systemPrompt, type PromptContext, type Tone } from '@/lib/chat/prompt';
import { TOOL_MARKUP, TOOLS as DB_TOOLS, readDoc, teamOutlook } from '@/lib/chat/tools';
import { MODEL_TOOLS, MODEL_TOOL_NAMES, runModelTool } from '@/lib/chat/modelTools';

const TOOLS = [...DB_TOOLS, ...MODEL_TOOLS];
export { DAILY, LIMITS, admit, recordSpend, resetDaily, REFUSAL, systemPrompt, TOOL_MARKUP, readDoc, teamOutlook };
export type { PromptContext };
import { fitHistory, historyFor, withQueries } from '@/lib/chat/history';
import { queriesSigned, signQueries } from '@/lib/chat/answerSig';
import { recordSpendShared } from '@/lib/chat/sharedLimits';
import { repeatStart } from '@/lib/chat/repeats';

/**
 * Which providers serve a model, in order: a prompt's cached start only helps when the next call
 * goes to the same provider, and OpenRouter otherwise spreads calls across dozens (some running a
 * heavily compressed copy). CHAT_PROVIDERS (comma-separated) overrides; models not listed get
 * OpenRouter's own routing (their few providers cache on their own).
 */
const PROVIDERS: Record<string, string[]> = {
  // fp8 copies, cheap, caching (checked 2026-12-01: the cached prompt cost ~7x less per call)
  'deepseek/deepseek-v4.1-flash-1017': ['DeepInfra', 'Tenstorrent', 'Pareto Inference'],
};

export function providerRouting(model: string): { provider: { order: string[]; allow_fallbacks: boolean } } | Record<string, never> {
  const order = process.env.CHAT_PROVIDERS?.split(',').map((p) => p.trim()).filter(Boolean) ?? PROVIDERS[model];
  return order?.length ? { provider: { order, allow_fallbacks: true } } : {};
}

/** OpenRouter's chat endpoint (CHAT_API_URL points elsewhere: a local stand-in for testing) */
export const OPENROUTER_URL = process.env.CHAT_API_URL || 'https://openrouter.ai/api/v1/chat/completions';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** An earlier answer's queries (SQL only), sent so a follow-up can rerun or change them */
  queries?: string[];
}

/** What the browser hears as the answer is worked out (one JSON object per line) */
export type AskEvent =
  /** First: this question's id in the server log, and the model answering */
  | { type: 'start'; id: string; model: string }
  | { type: 'query'; sql: string; rows: number; error?: string }
  | { type: 'text'; delta: string }
  /** Throw away the text so far (an answer the harness stopped: REFUSAL follows) */
  | { type: 'reset' }
  /** What's happening before the answer starts (loading the league's history) */
  | { type: 'status'; text: string }
  /** The answer's links that point somewhere real (checked against the database): only these are clickable */
  | { type: 'links'; ok: string[] }
  /** sig: the server's mark on the queries that ran, sent back with the answer in a follow-up (answerSig.ts) */
  | { type: 'done'; cost: number | null; sig?: string | null }
  /** A chat's title, after its first answer (titleFor) */
  | { type: 'title'; title: string }
  | { type: 'error'; message: string };

// ---------------------------------------------------------------------------
// The conversation

/** The question and the conversation so far, trimmed to the limits (null if there's no question) */
export function cleanMessages(input: unknown, tone: Tone = 'normal'): ChatMessage[] | null {
  if (!Array.isArray(input)) return null;
  const msgs: ChatMessage[] = input
    .filter((m): m is ChatMessage => !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({
      role: m.role,
      content: m.content.trim(),
      // An answer's queries count only with the server's mark on them: the browser could make them up
      ...(m.role === 'assistant' && Array.isArray(m.queries) && queriesSigned(m.queries.filter((q): q is string => typeof q === 'string'), (m as { sig?: unknown }).sig)
        ? { queries: m.queries.filter((q): q is string => typeof q === 'string') }
        : {}),
    }))
    .filter((m) => m.content || m.queries?.length);
  const last = msgs[msgs.length - 1];
  if (!last || last.role !== 'user' || last.content.length > limitsFor(tone).questionChars) return null;
  return [...fitHistory(msgs.slice(0, -1), historyFor(tone)).kept, { role: 'user', content: last.content }];
}

interface ToolCall {
  id: string;
  function: { name: string; arguments: string };
}

type ApiMessage =
  | ReturnType<typeof systemMessage>
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: Array<ToolCall & { type: 'function' }> }
  | { role: 'tool'; tool_call_id: string; content: string };

/** Read an OpenRouter streamed reply: its text as it comes, its tool calls, and its cost */
export async function readStream(
  body: ReadableStream<Uint8Array>,
  onText: (delta: string) => void,
  /** Anything arriving (text, tool calls, keep-alives): the model is still working */
  onActivity?: () => void
): Promise<{ text: string; toolCalls: ToolCall[]; cost: number | null; finish: string | null; reasoningTokens: number | null }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let cost: number | null = null;
  let finish: string | null = null;
  let reasoningTokens: number | null = null;
  const calls: ToolCall[] = [];
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return; // ": OPENROUTER PROCESSING" keep-alives and blanks
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk: { choices?: Array<{ finish_reason?: string | null; delta?: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> } }>; usage?: { cost?: number; completion_tokens_details?: { reasoning_tokens?: number } }; error?: { message?: string } };
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    if (chunk.error) throw new Error(chunk.error.message ?? 'The model failed');
    if (typeof chunk.usage?.cost === 'number') cost = chunk.usage.cost;
    if (typeof chunk.usage?.completion_tokens_details?.reasoning_tokens === 'number') reasoningTokens = chunk.usage.completion_tokens_details.reasoning_tokens;
    if (chunk.choices?.[0]?.finish_reason) finish = chunk.choices[0].finish_reason;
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
    onActivity?.();
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, nl).trim());
      buffer = buffer.slice(nl + 1);
    }
  }
  if (buffer.trim()) handle(buffer.trim());
  return { text, toolCalls: calls.filter(Boolean), cost, finish, reasoningTokens };
}

/** The writing step's own rule: the searching is over */
const WRITING_RULE =
  "The searching is over: write the whole answer now from the results above, then stop. Don't offer, promise or pretend to run more queries, and don't keep going after it's said.";

const THINK_END = '</think>';

/** An answer without any draft a model wrote before closing its thinking (</think>) */
export function afterThinking(text: string): string {
  const at = text.lastIndexOf(THINK_END);
  return at < 0 ? text : text.slice(at + THINK_END.length).replace(/^\s+/, '');
}

/** Unhinged mode's way to end the searching: the answer is then written with thinking off */
const READY_TOOL = {
  type: 'function' as const,
  function: {
    name: 'ready_to_write',
    description: 'Call this once your searches have found what the answer needs. The answer is written next, with no more searching.',
    parameters: { type: 'object', properties: {} },
  },
};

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
  /** How the model's queries run (the server's worker with its time limit); in-thread if not given */
  query?: (sql: string) => Promise<QueryResult>;
  /** The asker stopped it (closed the stream): no more model calls */
  signal?: AbortSignal;
  /** Where the model is (OpenRouter unless given: the owner's own, for Unhinged chats) */
  url?: string;
  tone?: Tone;
  /** Sent with each model call (Unhinged: the answer's id, so Stop can cancel it on the owner's PC) */
  headers?: Record<string, string>;
}): Promise<string> {
  // The tone's limits: Unhinged (the owner's GPU) gets far looser ones
  const LIMITS = limitsFor(opts.tone ?? 'normal');
  const query = opts.query ?? ((sql: string) => Promise.resolve(runQuery(opts.db, sql)));
  const { db, apiKey, model, emit } = opts;
  const doFetch = opts.fetchImpl ?? fetch;
  const messages: ApiMessage[] = [
    systemMessage(opts.model, opts.context, opts.tone ?? 'normal'),
    ...opts.messages.map((m) => ({ role: m.role, content: withQueries(m) }) as ApiMessage),
  ];
  let spent = 0;
  let known = false;
  let final = '';
  // Queries that returned rows or ran cleanly: what makes an answer about the league
  let grounded = 0;
  // The queries that ran, in the order the browser lists them, for the answer's mark (answerSig.ts)
  const ranOk: string[] = [];
  // A chat already built on queries: a follow-up may rework the last answer without a new one
  const followUp = opts.messages.some((m) => m.role === 'assistant' && (m.queries?.length ?? 0) > 0);
  const ungroundedLimit = followUp ? LIMITS.followUpChars : LIMITS.ungroundedChars;
  let cut = false;
  const started = Date.now();
  // Unhinged answers come in two steps: searching (thinking on, for good SQL; the model says when it's
  // ready with ready_to_write), then writing (thinking off, so it doesn't talk itself into playing it
  // safe), with the owner's private style reminder as the last thing it reads ([[UNHINGED_REMINDER]],
  // filled in by the gatekeeper on the owner's PC)
  const split = opts.tone === 'unhinged';
  let writing = false;
  let pushedToSearch = false;
  const startWriting = () => {
    if (writing) return;
    writing = true;
    // Plus what the writing step can't do: it has no searches left, so it ends once it's answered
    // instead of offering (or pretending) to run more
    messages.push({ role: 'user', content: `[[UNHINGED_REMINDER]]\n\n${WRITING_RULE}` });
  };
  // A call that ran out of room thinking gets one more go, told to answer without thinking
  let extra = 0;
  let noThinking = false;
  let toldToAnswer = false;
  const answerNow = (why: string) => {
    if (toldToAnswer) return;
    toldToAnswer = true;
    messages.push({ role: 'user', content: `${why} Answer now from the results above. If something is missing, give what you found and say what you couldn't check.` });
  };
  try {
    for (let round = 0; round < LIMITS.rounds + extra; round++) {
      if (opts.signal?.aborted) return final;
      const elapsed = Date.now() - started;
      // The last call answers: out of searches, out of time, or a second go after running out of room
      const last = round >= LIMITS.rounds - 1 || noThinking || elapsed > LIMITS.wrapUpMs || writing;
      if (last && round > 0 && !writing) answerNow(elapsed > LIMITS.wrapUpMs ? "That's all the time for this question." : "That's all the searching for this question.");
      if (split && last) startWriting();
      const stop = new AbortController();
      // Stopped only when nothing has come for a while (still streaming: it carries on), or at the
      // question's overall limit
      const idle = new AbortController();
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const poke = (ms = LIMITS.idleMs) => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => idle.abort(), ms);
      };
      poke(round === 0 ? LIMITS.firstWaitMs : LIMITS.idleMs);
      const res = await doFetch(opts.url ?? OPENROUTER_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...opts.headers },
        body: JSON.stringify({
          model,
          messages,
          tools: split && !last ? [...TOOLS, READY_TOOL] : TOOLS,
          // Unhinged searching rounds must call a tool (a search, or ready_to_write): no answer written with thinking on
          tool_choice: last ? 'none' : split ? 'required' : 'auto',
          max_tokens: LIMITS.maxTokens,
          // Normal (OpenRouter): a low temperature for precise SQL. Unhinged (Qwen on the owner's PC):
          // its searching runs Qwen's recommended thinking settings (a low temperature sends its
          // thinking into endless repetition until the token cap), and its writing runs looser for
          // comedy, min_p keeping it coherent. No DRY anywhere: it made the model mangle what it must
          // copy exactly (column names, ids, links); a looping answer is caught by repeatStart instead
          temperature: opts.tone === 'unhinged' ? (writing ? 0.8 : 0.6) : 0.2,
          ...(opts.tone === 'unhinged' ? (writing ? { min_p: 0.05 } : { top_p: 0.95, top_k: 20 }) : {}),
          stream: true,
          usage: { include: true },
          ...(noThinking || writing ? { reasoning: { enabled: false } } : {}),
          ...(writing ? { chat_template_kwargs: { enable_thinking: false } } : {}),
          ...providerRouting(model),
        }),
        signal: AbortSignal.any([
          stop.signal,
          idle.signal,
          AbortSignal.timeout(Math.max(1000, LIMITS.totalMs - (Date.now() - started))),
          ...(opts.signal ? [opts.signal] : []),
        ]),
      }).catch((e) => {
        clearTimeout(idleTimer);
        if (idle.signal.aborted) throw new Error('The model service stopped responding. Try again.');
        throw e;
      });
      if (!res.ok || !res.body) {
        const detail = await res.text().catch(() => '');
        // Stopped by the asker (the owner's PC has been told): end quietly with what's written
        if (res.status === 409 && detail.includes('stopped')) return final;
        // The owner's PC turned busy (or went away) between calls
        if (res.status === 503 && /busy|offline/.test(detail)) throw new Error(detail.includes('busy') ? 'The unhinged bot got busy partway. Try again in a minute.' : 'The unhinged bot went offline partway.');
        throw new Error(res.status === 402 ? 'The Ask bot is out of credit for now.' : `The model service failed (${res.status}). ${detail.slice(0, 200)}`);
      }
      let written = 0;
      // An Unhinged searching round's text is held back (a draft written alongside ready_to_write
      // would flash up and vanish); shown only if the round turns out to be the answer
      const holdBack = split && !last;
      let held = '';
      // The round's text so far, and where it was cut if the model started looping (repeating a
      // paragraph it already wrote): what came before stays as the answer
      let sofar = '';
      let looped: string | null = null;
      let result: Awaited<ReturnType<typeof readStream>>;
      try {
        result = await readStream(res.body, (delta) => {
          written += delta.length;
          sofar += delta;
          // A draft before a </think> (a model that thinks in its answer when thinking is off): the
          // answer starts after it, and what was shown of the draft goes
          const thinkEnd = sofar.lastIndexOf(THINK_END);
          if (thinkEnd >= 0) {
            sofar = sofar.slice(thinkEnd + THINK_END.length).replace(/^\s+/, '');
            if (holdBack) held = sofar;
            else {
              emit({ type: 'reset' });
              if (sofar) emit({ type: 'text', delta: sofar });
            }
            return;
          }
          if (delta.includes('\n')) {
            const at = repeatStart(sofar);
            if (at !== null) {
              looped = sofar.slice(0, at).trimEnd();
              stop.abort();
              throw new Error('looped');
            }
          }
          // Too long to be a greeting or a follow-up, with nothing from the database behind it: stop
          if (!grounded && written > ungroundedLimit) {
            cut = true;
            stop.abort();
            throw new Error('ungrounded');
          }
          if (holdBack) held += delta;
          else emit({ type: 'text', delta });
        }, poke);
      } catch (e) {
        if (looped !== null) {
          // Stuck in a loop: what was written before the repeating is the answer
          if (!holdBack) emit({ type: 'reset' });
          final = looped;
          emit({ type: 'text', delta: final });
          break;
        }
        if (!cut) throw idle.signal.aborted && !opts.signal?.aborted ? new Error('The model service stopped responding. Try again.') : e;
        emit({ type: 'reset' });
        final = refusalFor(opts.tone ?? 'normal');
        emit({ type: 'text', delta: final });
        break;
      }
      clearTimeout(idleTimer);
      const { text, toolCalls, cost } = result;
      if (process.env.ASK_DEBUG || process.env.NODE_ENV === 'development') console.info(JSON.stringify({ round, finish: result.finish, reasoningTokens: result.reasoningTokens, chars: text.length, calls: toolCalls.length }));
      final = afterThinking(text);
      // Ran out of room while thinking, with nothing written: once more, thinking off, told to answer
      if (!text.trim() && !toolCalls.length && result.finish === 'length' && !noThinking) {
        if (cost !== null) {
          spent += cost;
          known = true;
          recordSpendShared(cost);
        }
        noThinking = true;
        extra = 1;
        answerNow('You ran out of room thinking.');
        continue;
      }
      // A tool call written out as text (some models slip into their own markup): throw it away
      // and have the model call the tool properly
      if (TOOL_MARKUP.test(text) && !toolCalls.length) {
        emit({ type: 'reset' });
        // On the last call, keep whatever it wrote before the markup
        const before = text.slice(0, text.search(TOOL_MARKUP)).trim();
        final = last ? before : '';
        if (final) emit({ type: 'text', delta: final });
        if (cost !== null) {
          spent += cost;
          known = true;
          recordSpendShared(cost);
        }
        if (last) break;
        messages.push({ role: 'user', content: 'Your last reply wrote a tool call as text. Call the tool through the tool interface instead, or answer in plain words.' });
        continue;
      }
      if (cost !== null) {
        spent += cost;
        known = true;
        recordSpendShared(cost);
      }
      const calls = toolCalls.filter((c) => ['run_sql', 'read_doc', 'team_outlook', ...MODEL_TOOL_NAMES].includes(c.function.name)).slice(0, LIMITS.queriesPerRound);
      const ready = split && toolCalls.find((c) => c.function.name === READY_TOOL.function.name);
      // Unhinged skipped the searching altogether (it can write instead of calling a tool, told not
      // to or not): once, its words are dropped and it's told to search first
      if (split && !last && !calls.length && !ready && grounded === 0 && !pushedToSearch) {
        pushedToSearch = true;
        messages.push({ role: 'assistant', content: text || null });
        messages.push({ role: 'user', content: 'Search the data first: call run_sql (or another tool) now, then ready_to_write when you have what the answer needs.' });
        continue;
      }
      if (last || (!calls.length && !ready)) {
        if (held) emit({ type: 'text', delta: held });
        break;
      }
      // What it searched (and its ready_to_write), then each result, as the next call reads them
      const asked = ready ? [...calls, ready] : calls;
      messages.push({ role: 'assistant', content: text || null, tool_calls: asked.map((c) => ({ ...c, type: 'function' as const })) });
      if (ready) messages.push({ role: 'tool', tool_call_id: ready.id, content: 'Write the answer now.' });
      if (ready && !calls.length) {
        startWriting();
        continue;
      }
      for (const c of calls) {
        let args: { sql?: unknown; doc?: unknown; section?: unknown; roster_id?: unknown } = {};
        try {
          args = JSON.parse(c.function.arguments || '{}');
        } catch {
          args = {};
        }
        if (MODEL_TOOL_NAMES.includes(c.function.name)) {
          const { ok, label, result } = await runModelTool(c.function.name, args as Record<string, unknown>);
          if (ok) grounded++;
          const error = ok ? undefined : String((result as { error?: unknown }).error ?? 'That tool failed.');
          emit({ type: 'query', sql: label, rows: ok ? 1 : 0, ...(error ? { error } : {}) });
          if (ok) ranOk.push(label);
          messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result).slice(0, 16000) });
          continue;
        }
        if (c.function.name === 'team_outlook') {
          const rid = Number(args.roster_id);
          const result = Number.isFinite(rid) ? teamOutlook(db, rid) : ({ ok: false, error: 'Give a roster_id.' } as const);
          if (result.ok) grounded++;
          emit({ type: 'query', sql: `Team outlook: roster ${Number.isFinite(rid) ? rid : '?'}`, rows: result.ok ? 1 : 0, ...(result.ok ? {} : { error: result.error }) });
          if (result.ok) ranOk.push(`Team outlook: roster ${Number.isFinite(rid) ? rid : '?'}`);
          messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result) });
          continue;
        }
        if (c.function.name === 'read_doc') {
          const doc = String(args.doc ?? '');
          const section = String(args.section ?? '');
          const result = readDoc(doc, section);
          // A doc read grounds an answer about how the site works, as a query does
          if (result.ok) grounded++;
          emit({ type: 'query', sql: `Read the docs: ${doc} › ${section}`, rows: result.ok ? 1 : 0, ...(result.ok ? {} : { error: result.error }) });
          if (result.ok) ranOk.push(`Read the docs: ${doc} › ${section}`);
          messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result) });
          continue;
        }
        const sql = String(args.sql ?? '');
        const result: QueryResult = sql ? await query(sql) : { ok: false, error: 'No SQL given.' };
        if (result.ok) grounded++;
        emit({ type: 'query', sql, rows: result.ok ? result.rows.length : 0, ...(result.ok ? {} : { error: result.error }) });
        if (result.ok) ranOk.push(sql);
        messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result) });
      }
      if (ready) startWriting();
    }
    // Out of rounds with nothing written: say so rather than leave the answer blank
    if (!final.trim() && !cut) {
      final = "I couldn't finish working that out. Try asking it more narrowly (one team, one season).";
      emit({ type: 'text', delta: final });
    }
    emit({ type: 'done', cost: known ? spent : null, sig: signQueries(ranOk) });
    return final;
  } catch (e) {
    // Stopped by the asker: nobody to tell
    if (opts.signal?.aborted) return final;
    // The question's overall time ran out mid-call: say so plainly (not "aborted due to timeout")
    const timedOut = e instanceof Error && e.name === 'TimeoutError';
    emit({ type: 'error', message: timedOut ? 'That ran out of time before it finished. Try asking it more narrowly.' : e instanceof Error ? e.message : 'Something went wrong.' });
    return '';
  }
}

// ---------------------------------------------------------------------------
// Titles

/**
 * The prompt for a chat's title. As other chat apps do it (Open WebUI's title task, LibreChat's
 * titleConvo): one short call once the first answer is in, a few words naming what was found.
 */
export const TITLE_PROMPT = `Write a title for this chat about a fantasy football league: 2 to 4 words, 28 characters at most, naming its subject and, if there is one, the answer (a team, player or record). Sentence case. No quotes, no ending punctuation, no emoji. Reply with the title only.`;

/** A model's title, cleaned: one line, no quotes or "Title:", at most 60 characters (null if unusable) */
export function cleanTitle(raw: string): string | null {
  const line = raw.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  const t = line
    .replace(/^(title|chat title)\s*:\s*/i, '')
    .replace(/^["'“”‘’*#\s]+|["'“”‘’*\s.!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.length < 2) return null;
  // Short enough for the chat list (two lines at most), cut at a word
  return t.length > 36 ? `${t.slice(0, 35).replace(/\s+\S*$/, '')}…` : t;
}

/** A chat's title from its first question and answer: one small call (its cost counts toward the day's budget) */
export async function titleFor(opts: {
  question: string;
  answer: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  /** Where the model is (OpenRouter unless given) */
  url?: string;
  /** Sent with the call (Unhinged: the answer's id, so a stopped answer gets no title call either) */
  headers?: Record<string, string>;
}): Promise<string | null> {
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch(opts.url ?? OPENROUTER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json', ...opts.headers },
      body: JSON.stringify({
        model: opts.model,
        messages: [
          { role: 'system', content: TITLE_PROMPT },
          { role: 'user', content: `Question: ${opts.question.slice(0, 500)}\n\nAnswer: ${opts.answer.slice(0, 800)}` },
        ],
        // Room to spare: a model that thinks anyway (not every one honors the switch below) still
        // has tokens left for the title; it only uses what it needs
        max_tokens: 300,
        temperature: 0.3,
        // A title needs no thinking: models that think first could spend the budget on it (and write
        // nothing), or the time (the owner's own model: llama.cpp's switch is chat_template_kwargs)
        reasoning: { enabled: false },
        ...(opts.url ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        usage: { include: true },
        ...providerRouting(opts.model),
      }),
      signal: AbortSignal.timeout(opts.url ? 30_000 : 15_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; usage?: { cost?: number } };
    if (typeof body.usage?.cost === 'number') recordSpendShared(body.usage.cost);
    return cleanTitle(body.choices?.[0]?.message?.content ?? '');
  } catch {
    return null;
  }
}
