import { NextResponse, after } from 'next/server';
import type { DatabaseSync } from 'node:sqlite';
import { runQuery } from '@/lib/chat/leagueDb';
import { checkLinks } from '@/lib/chat/links';
import { askDatabase, isWarm } from '@/lib/chat/server';
import { admit, answer, cleanMessages, titleFor, type AskEvent, type PromptContext } from '@/lib/chat/ask';
import { limitsFor } from '@/lib/chat/limits';
import { LOCAL_MODEL, localConfigured, localEndpoint, localStatus, passcodeLocked, passcodeMissed, passcodeOk } from '@/lib/chat/local';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A question's few model calls and queries; a fresh server without the prebuilt history loads it first
export const maxDuration = 300;

/** The model to use (OpenRouter's name for it): set CHAT_MODEL to change it */
// Picked by the test set (scripts/chat-eval.ts, 2026-12-01): 48 of 48, about $0.0005 a question; a dated version, so it doesn't change underneath
const DEFAULT_MODEL = 'deepseek/deepseek-v4.1-flash-1017';

/** Managers and their current-season teams, for the prompt */
function promptContext(db: DatabaseSync, season: string, lastScoredWeek: number, myUserId: string | null): PromptContext {
  const r = runQuery(
    db,
    `SELECT m.manager_id, m.username, m.first_name, t.team_name, t.roster_id FROM managers m
     LEFT JOIN teams t ON t.manager_id = m.manager_id AND t.season = '${season.replace(/'/g, '')}' ORDER BY t.roster_id IS NULL, t.roster_id LIMIT 50`
  );
  const managers = r.ok
    ? r.rows.map(([managerId, username, firstName, teamName, rosterId]) => ({
        managerId: String(managerId),
        username: String(username),
        firstName: (firstName as string | null) ?? null,
        teamName: (teamName as string | null) ?? null,
        rosterId: (rosterId as number | null) ?? null,
      }))
    : [];
  const mine = managers.find((m) => m.managerId === myUserId);
  return { season, lastScoredWeek, managers, myRosterId: mine?.rosterId ?? null };
}

/** The database's checks for an answer's links: the game, manager and season exist */
function linkChecks(db: DatabaseSync) {
  const one = (sql: string, ...args: Array<string | number>) => !!db.prepare(sql).get(...args);
  return {
    game: (season: string, week: number, matchup: number) => one('SELECT 1 FROM games WHERE season = ? AND week = ? AND matchup_id = ?', season, week, matchup),
    manager: (id: string) => one('SELECT 1 FROM managers WHERE manager_id = ?', id),
    season: (season: string) => one('SELECT 1 FROM seasons WHERE season = ? UNION SELECT 1 FROM legacy_champions WHERE season = ?', season, season),
  };
}

/**
 * Whether Ask is switched on (an OpenRouter key is set), and whether Unhinged mode's model (the
 * owner's PC) is online: null when the mode isn't set up. ?warm=1 (the site loading) also gets the
 * database ready on this server, so it's there by the time anyone asks.
 */
export async function GET(request: Request) {
  const enabled = !!process.env.OPENROUTER_API_KEY && process.env.CHAT_ENABLED !== 'false';
  if (enabled && new URL(request.url).searchParams.get('warm') === '1') {
    after(async () => {
      const started = Date.now();
      const fresh = !isWarm();
      try {
        const { from } = await askDatabase();
        if (fresh) console.info(JSON.stringify({ askWarmUp: Date.now() - started, database: from ? 'prebuilt' : 'built here' }));
      } catch (e) {
        console.error('Ask warm-up failed:', e);
      }
    });
  }
  const unhinged = enabled && localConfigured() ? ((await localStatus()) === 'offline' ? 'offline' : 'online') : null;
  return NextResponse.json({ enabled, unhinged }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * A question about the league: streamed back as JSON lines (lib/chat/ask.ts AskEvent), the queries
 * as they run and the answer as it's written. Only from this site's own pages.
 */
export async function POST(request: Request) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey || process.env.CHAT_ENABLED === 'false') return NextResponse.json({ error: "Ask isn't switched on." }, { status: 503 });
  // Same-origin only: a browser always sends Origin on a POST
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !host || new URL(origin).host !== host) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 });

  const body = (await request.json().catch(() => null)) as { messages?: unknown; myUserId?: unknown; mode?: unknown; passcode?: unknown } | null;
  const tone = body?.mode === 'unhinged' ? 'unhinged' : 'normal';
  const messages = cleanMessages(body?.messages, tone);
  if (!messages) return NextResponse.json({ error: `Ask a question (${limitsFor(tone).questionChars} characters at most).` }, { status: 400 });
  const visitor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
  // Unhinged chats: the owner's PC only, never OpenRouter; with the passcode, and only while it's free
  const unhinged = body?.mode === 'unhinged';
  if (unhinged) {
    if (!localConfigured()) return NextResponse.json({ error: "Unhinged mode isn't set up.", code: 'offline' }, { status: 404 });
    if (passcodeLocked(visitor)) return NextResponse.json({ error: 'Too many wrong passcodes. Try again in an hour.', code: 'passcode' }, { status: 429 });
    if (!passcodeOk(body?.passcode)) {
      passcodeMissed(visitor);
      return NextResponse.json({ error: 'That passcode is wrong.', code: 'passcode' }, { status: 403 });
    }
    const pc = await localStatus(true);
    if (pc === 'offline') return NextResponse.json({ error: 'The unhinged bot is offline right now.', code: 'offline' }, { status: 503 });
    if (pc === 'busy') return NextResponse.json({ error: 'The unhinged bot is busy right now. Try again in a minute.', code: 'busy' }, { status: 503 });
  }
  const refused = admit(visitor, tone);
  if (refused) return NextResponse.json({ error: refused }, { status: 429 });
  const myUserId = typeof body?.myUserId === 'string' ? body.myUserId : null;
  const model = unhinged ? LOCAL_MODEL : process.env.CHAT_MODEL || DEFAULT_MODEL;
  const endpoint = unhinged ? localEndpoint() : { url: undefined, key: apiKey };

  const encoder = new TextEncoder();
  // The asker pressed Stop or left: the stream is cancelled, and the model calls stop with it
  const stopped = new AbortController();
  request.signal?.addEventListener('abort', () => stopped.abort());
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      stopped.abort();
    },
    async start(controller) {
      // What happened, for the server log: one line per question
      const log = { queries: 0, failedQueries: 0, cut: false, error: null as string | null, cost: null as number | null };
      const send = (e: AskEvent) => {
        if (stopped.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          // The stream closed under us: the asker has gone
        }
      };
      const emit = (e: AskEvent) => {
        if (e.type === 'query') {
          log.queries++;
          if (e.error) log.failedQueries++;
        } else if (e.type === 'reset') log.cut = true;
        else if (e.type === 'error') log.error = e.message;
        else if (e.type === 'done') log.cost = e.cost;
        send(e);
      };
      const t0 = Date.now();
      const warm = isWarm();
      // An id to find this question in the server log (a chat copied for debugging carries it)
      const id = crypto.randomUUID().slice(0, 8);
      emit({ type: 'start', id, model });
      let t1 = t0;
      let from: string | null = null;
      try {
        // A fresh server gets its database ready first: say so while it does
        if (!warm) emit({ type: 'status', text: "Loading the league's history (the first question after a while takes longer)…" });
        const { db, queries, league, from: prebuilt } = await askDatabase();
        from = prebuilt;
        t1 = Date.now();
        const lastScored = league.settings?.last_scored_leg ?? 0;
        const reply = await answer({
          db,
          messages,
          context: promptContext(db, league.season, lastScored, myUserId),
          apiKey: endpoint.key,
          model,
          emit,
          query: (sql) => queries.run(sql),
          signal: stopped.signal,
          url: endpoint.url,
          tone: unhinged ? 'unhinged' : 'normal',
          ...(unhinged ? { headers: { 'X-Ask-Id': id } } : {}),
        });
        if (stopped.signal.aborted) throw new Error('stopped');
        // Which links point somewhere real: only those become clickable
        emit({ type: 'links', ok: checkLinks(reply, linkChecks(db)) });
        // A new chat's first answer: name it (a cheaper model can do this: CHAT_TITLE_MODEL)
        if (messages.length === 1 && reply) {
          const title = await titleFor({ question: messages[0].content, answer: reply, apiKey: endpoint.key, url: endpoint.url, model: unhinged ? model : process.env.CHAT_TITLE_MODEL || model, ...(unhinged ? { headers: { 'X-Ask-Id': id } } : {}) });
          if (title) emit({ type: 'title', title });
        }
      } catch (e) {
        if (!stopped.signal.aborted) {
          console.error('Ask failed:', e);
          emit({ type: 'error', message: "Couldn't load the league's data. Try again in a minute." });
        }
      }
      try {
        controller.close();
      } catch {
        // Already cancelled
      }
      const outcome = stopped.signal.aborted ? 'stopped' : log.error ? 'error' : log.cut ? 'refused' : 'answered';
      after(() =>
        console.info(
          JSON.stringify({
            ask: outcome,
            id,
            model,
            mode: unhinged ? 'unhinged' : 'normal',
            databaseMs: t1 - t0,
            database: warm ? 'warm' : from ? 'prebuilt' : 'built here',
            answerMs: Date.now() - t1,
            queries: log.queries,
            failedQueries: log.failedQueries,
            cost: log.cost,
            // The question only when something went wrong, to look into it
            ...(outcome === 'error' || log.failedQueries ? { question: messages[messages.length - 1].content.slice(0, 200), error: log.error } : {}),
          })
        )
      );
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
}
