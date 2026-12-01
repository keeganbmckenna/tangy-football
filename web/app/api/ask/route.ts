import { NextResponse } from 'next/server';
import type { DatabaseSync } from 'node:sqlite';
import { SLEEPER_CONFIG } from '@/lib/config';
import { fetchLeague } from '@/lib/sleeper';
import { buildLeagueDb, runQuery } from '@/lib/chat/leagueDb';
import { loadLeagueSources } from '@/lib/chat/leagueSources';
import { admit, answer, cleanMessages, titleFor, type AskEvent, type PromptContext } from '@/lib/chat/ask';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A question's few model calls and queries; a cold database build fetches a few hundred Sleeper requests first
export const maxDuration = 120;

/** The model to use (OpenRouter's name for it): set CHAT_MODEL to change it */
// Picked by the test set (scripts/chat-eval.ts, 2026-12-01): 29 of 29, about $0.0005 a question; a dated version, so it doesn't change underneath
const DEFAULT_MODEL = 'deepseek/deepseek-v4.1-flash-1017';

/** The database, built once per server instance and rebuilt when a new week is scored (or after a day) */
let built: { key: string; db: Promise<DatabaseSync> } | null = null;

async function leagueDb(origin: string, lastScored: number): Promise<DatabaseSync> {
  const key = `${lastScored}:${new Date().toISOString().slice(0, 10)}`;
  if (built?.key !== key) {
    const db = loadLeagueSources(origin).then(buildLeagueDb);
    built = { key, db };
    db.catch(() => {
      if (built?.db === db) built = null;
    });
  }
  return built.db;
}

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

/** Whether Ask is switched on (an OpenRouter key is set) */
export async function GET() {
  return NextResponse.json({ enabled: !!process.env.OPENROUTER_API_KEY && process.env.CHAT_ENABLED !== 'false' });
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

  const body = (await request.json().catch(() => null)) as { messages?: unknown; myUserId?: unknown } | null;
  const messages = cleanMessages(body?.messages);
  if (!messages) return NextResponse.json({ error: 'Ask a question (500 characters at most).' }, { status: 400 });
  const visitor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
  const refused = admit(visitor);
  if (refused) return NextResponse.json({ error: refused }, { status: 429 });

  const league = await fetchLeague(SLEEPER_CONFIG.baseUrl, SLEEPER_CONFIG.leagueId);
  const lastScored = league.settings?.last_scored_leg ?? 0;
  const myUserId = typeof body?.myUserId === 'string' ? body.myUserId : null;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: AskEvent) => controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
      try {
        const db = await leagueDb(origin, lastScored);
        const model = process.env.CHAT_MODEL || DEFAULT_MODEL;
        const reply = await answer({ db, messages, context: promptContext(db, league.season, lastScored, myUserId), apiKey, model, emit });
        // A new chat's first answer: name it (a cheaper model can do this: CHAT_TITLE_MODEL)
        if (messages.length === 1 && reply) {
          const title = await titleFor({ question: messages[0].content, answer: reply, apiKey, model: process.env.CHAT_TITLE_MODEL || model });
          if (title) emit({ type: 'title', title });
        }
      } catch (e) {
        console.error('Ask failed:', e);
        emit({ type: 'error', message: "Couldn't load the league's data. Try again in a minute." });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
}
