/**
 * Everything the Ask chat's database (lib/chat/leagueDb.ts) is built from, fetched from Sleeper for
 * every season in the league's chain and cached: a finished season's data for a day at a time (it
 * doesn't change), the current season's until its next week is scored. Each week's NFL stats are
 * cut down to what the database keeps before they're cached (the full response is too big for the
 * cache). Only scored weeks, in lock step with Sleeper.
 */

import { unstable_cache } from 'next/cache';
import { CACHE_CONFIG, SLEEPER_CONFIG } from '@/lib/config';
import { buildLeagueChain } from '@/lib/sleeper';
import { fetchJson } from '@/lib/oddsData';
import { LEGACY_CHAMPIONS, LEGACY_SEASONS, MANAGER_FIRST_NAMES } from '@/lib/data/legacyHistory';
import type { SleeperBracketMatchup, SleeperDraft, SleeperDraftPick, SleeperLeague, SleeperMatchup, SleeperRoster, SleeperTransaction, SleeperUser } from '@/lib/types';
import type { LeagueSources, OddsSource, SeasonSource, StatRow } from '@/lib/chat/leagueDb';
import type { AccuracyData, SiteSources, WinHistoryWeek } from '@/lib/chat/siteTables';
import type { SeasonInsights } from '@/lib/analyze/insights';
import type { TradeHistoryResponse } from '@/lib/analyze/trade';
import type { DraftData } from '@/lib/analyze/draft';
import { NextRequest } from 'next/server';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GET as insightsRoute } from '@/app/api/season-insights/[season]/route';
import { GET as tradesRoute } from '@/app/api/trades/[season]/route';
import { GET as draftRoute } from '@/app/api/draft/[season]/route';
import { readSnapshots } from '@/lib/liveHistory';

const STATS_URL = 'https://api.sleeper.com/stats/nfl';
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
/** Requests in flight at once (Sleeper asks for under 1,000 a minute; a cold build is a few hundred) */
const PARALLEL = 6;

/** Run fns a few at a time */
async function pooled<T>(fns: Array<() => Promise<T>>): Promise<T[]> {
  const out: T[] = new Array(fns.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, fns.length) }, async () => {
      while (next < fns.length) {
        const i = next++;
        out[i] = await fns[i]();
      }
    })
  );
  return out;
}

interface StatsResponseRow {
  player_id: string;
  team?: string | null;
  opponent?: string | null;
  player?: { first_name?: string; last_name?: string; position?: string; team?: string | null } | null;
  stats?: Record<string, number> | null;
}

/** A week's NFL stat lines, cut down to what the database keeps */
function weekStats(season: string, week: number, final: boolean): Promise<StatRow[]> {
  return unstable_cache(
    async () => {
      const query = POSITIONS.map((p) => `position%5B%5D=${p}`).join('&');
      const res = await fetch(`${STATS_URL}/${season}/${week}?season_type=regular&${query}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`Sleeper stats ${season} week ${week}: ${res.status}`);
      const rows = (await res.json()) as StatsResponseRow[];
      return rows
        .filter((r) => r.player?.position && r.stats)
        .map((r) => ({
          id: r.player_id,
          name: r.player!.position === 'DEF' ? `${r.player!.first_name ?? r.player_id} ${r.player!.last_name ?? ''}`.trim() : `${r.player!.first_name ?? ''} ${r.player!.last_name ?? ''}`.trim(),
          position: r.player!.position!,
          team: r.team ?? r.player!.team ?? null,
          opponent: r.opponent ?? null,
          // Only non-zero stats: most are zero for most players
          stats: Object.fromEntries(Object.entries(r.stats!).filter(([k, v]) => v !== 0 && !k.startsWith('pos_rank') && !k.startsWith('rank_'))),
        }));
    },
    ['chat-week-stats', season, String(week)],
    { revalidate: final ? CACHE_CONFIG.completedWeek : CACHE_CONFIG.leagueData }
  )();
}

async function seasonSource(league: SleeperLeague): Promise<SeasonSource> {
  const { baseUrl } = SLEEPER_CONFIG;
  const id = league.league_id;
  const complete = league.status === 'complete';
  const lastScored = complete ? 18 : (league.settings?.last_scored_leg ?? 0);
  const cache = complete ? CACHE_CONFIG.completedWeek : CACHE_CONFIG.leagueData;
  const weeks = Array.from({ length: Math.min(lastScored, 18) }, (_, i) => i + 1);
  const bracket = (path: string, present: unknown) =>
    present ? () => fetchJson<SleeperBracketMatchup[]>(`${baseUrl}/league/${id}/${path}`, cache).catch(() => null) : () => Promise.resolve(null);
  const [users, rosters, winners, losers, drafts] = (await pooled<unknown>([
    () => fetchJson<SleeperUser[]>(`${baseUrl}/league/${id}/users`, cache),
    () => fetchJson<SleeperRoster[]>(`${baseUrl}/league/${id}/rosters`, cache),
    bracket('winners_bracket', league.bracket_id),
    bracket('losers_bracket', league.loser_bracket_id),
    () => fetchJson<SleeperDraft[]>(`${baseUrl}/league/${id}/drafts`, cache).catch(() => []),
  ])) as [SleeperUser[], SleeperRoster[], SleeperBracketMatchup[] | null, SleeperBracketMatchup[] | null, SleeperDraft[]];
  const draft = drafts.find((d) => d.status === 'complete') ?? drafts[0] ?? null;
  const [matchups, transactions, stats, draftPicks] = await Promise.all([
    pooled(weeks.map((w) => () => fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${id}/matchups/${w}`, w <= (league.settings?.last_scored_leg ?? 0) || complete ? CACHE_CONFIG.completedWeek : cache))),
    pooled(weeks.map((w) => () => fetchJson<SleeperTransaction[]>(`${baseUrl}/league/${id}/transactions/${w}`, cache).catch(() => []))),
    pooled(weeks.map((w) => () => weekStats(league.season, w, complete || w < lastScored).catch(() => [] as StatRow[]))),
    draft ? fetchJson<SleeperDraftPick[]>(`${baseUrl}/draft/${draft.draft_id}/picks`, cache).catch(() => []) : Promise.resolve([]),
  ]);
  return {
    league,
    users,
    rosters,
    winners,
    losers,
    matchups,
    transactions,
    draftPicks,
    draftType: draft?.type ?? null,
    stats: Object.fromEntries(weeks.map((w, i) => [w, stats[i]])),
  };
}

/** A saved file the site serves (a finished season's), from this deployment */
async function staticJson<T>(origin: string, path: string): Promise<T | null> {
  // From disk first: next.config.ts ships public/data with this route. Over HTTP only as a
  // fallback (a preview behind Vercel's login turns that into a login page)
  try {
    return JSON.parse(await readFile(join(process.cwd(), 'public', path), 'utf8')) as T;
  } catch {
    // Not on disk here
  }
  try {
    const res = await fetch(new URL(path, origin), { next: { revalidate: CACHE_CONFIG.completedWeek } });
    return res.ok && (res.headers.get('content-type') ?? '').includes('json') ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** A season's data from the site's own route (the current season, or a saved file that couldn't be read) */
async function fromRoute<T>(route: (req: NextRequest, ctx: { params: Promise<{ season: string }> }) => Promise<Response>, season: string): Promise<T | null> {
  try {
    const res = await route(new NextRequest('http://localhost/'), { params: Promise.resolve({ season }) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/**
 * The site's analyses for every season (lib/chat/siteTables.ts): what the Rosters, Trades and
 * Draft tabs show, the odds' accuracy and each game's win-probability swings. A finished season's
 * from its saved file, the current one's from the route that builds it.
 */
async function loadSiteSources(origin: string, chain: SleeperLeague[]): Promise<SiteSources> {
  const insights: SeasonInsights[] = [];
  const trades: TradeHistoryResponse[] = [];
  const drafts: DraftData[] = [];
  const winHistory: WinHistoryWeek[] = [];
  for (const league of chain) {
    const season = league.season;
    const done = league.status === 'complete';
    const [ins, tr, dr] = await Promise.all([
      (done ? staticJson<SeasonInsights>(origin, `/data/season-insights/${season}.json`) : Promise.resolve(null)).then((x) => x ?? fromRoute<SeasonInsights>(insightsRoute, season)),
      (done ? staticJson<TradeHistoryResponse>(origin, `/data/trades/${season}.json`) : Promise.resolve(null)).then((x) => x ?? fromRoute<TradeHistoryResponse>(tradesRoute, season)),
      (done ? staticJson<DraftData>(origin, `/data/drafts/${season}.json`) : Promise.resolve(null)).then((x) => x ?? fromRoute<DraftData>(draftRoute, season)),
    ]);
    if (ins && Array.isArray((ins as { waivers?: unknown }).waivers)) insights.push(ins);
    if (tr && Array.isArray(tr.trades)) trades.push(tr);
    if (dr && Array.isArray(dr.picks)) drafts.push(dr);
    // Each week's win-probability timeline: the replayed file once built (finished weeks, this
    // season's too), else the odds saved live during the games (the week in progress, until its replay)
    const throughWeek = done ? 18 : Math.min(18, Math.max(league.settings?.leg ?? 0, league.settings?.last_scored_leg ?? 0));
    const weeks = await pooled(
      Array.from({ length: throughWeek }, (_, i) => async () => {
        const w = i + 1;
        const file = await staticJson<WinHistoryWeek>(origin, `/data/win-history/${season}/${w}.json`);
        if (file || done) return file;
        return (await readSnapshots(season, w).catch(() => null)) as WinHistoryWeek | null;
      })
    );
    for (const w of weeks) if (w && Array.isArray(w.matchups)) winHistory.push(w);
  }
  return { leagues: chain, insights, trades, drafts, accuracy: await staticJson<AccuracyData>(origin, '/data/accuracy.json'), winHistory };
}

/**
 * Every season's sources, newest first, plus the seasons before Sleeper and the site's saved
 * playoff odds (fetched from the site itself: origin is this deployment's)
 */
export async function loadLeagueSources(origin: string): Promise<LeagueSources> {
  const { baseUrl, leagueId } = SLEEPER_CONFIG;
  const chain = await buildLeagueChain(baseUrl, leagueId);
  // One season at a time keeps requests in flight to PARALLEL
  const seasons: SeasonSource[] = [];
  for (const league of chain) {
    if ((league.settings?.last_scored_leg ?? 0) === 0 && league.status !== 'complete') continue;
    seasons.push(await seasonSource(league));
  }
  const odds = (
    await Promise.all(
      chain
        .filter((l) => l.status === 'complete')
        .map((l) => staticJson<OddsSource>(origin, `/data/odds-history/${l.season}.json`))
    )
  ).filter((o): o is OddsSource => !!o);
  return {
    seasons,
    legacy: LEGACY_SEASONS.map((s) => ({ season: s.season, playoffTeams: s.playoffTeams, toiletLoser: s.toiletLoser, teams: s.teams })),
    legacyChampions: LEGACY_CHAMPIONS.map((c) => ({ season: c.season, owner: c.owner, runnerUp: c.runnerUp, teams: c.teams })),
    odds,
    site: await loadSiteSources(origin, chain),
    firstNames: MANAGER_FIRST_NAMES,
    generatedAt: new Date().toISOString(),
  };
}
