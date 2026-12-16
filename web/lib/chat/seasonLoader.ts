/**
 * Loading what the Ask database (lib/chat/leagueDb.ts) is built from, without Next.js: a season
 * from Sleeper (through whatever fetching it's given: cached on the site, plain in the build
 * script), the site's saved files from disk, and the seasons before Sleeper. The site wraps it
 * with its caches (lib/chat/leagueSources.ts); scripts/build-ask-db.ts uses it as it is.
 */

import { savedProjections, withSaved } from '@/lib/savedProjections';
import { withScoreEdits } from '@/lib/scoreEdits';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LEGACY_CHAMPIONS, LEGACY_SEASONS, MANAGER_FIRST_NAMES } from '@/lib/data/legacyHistory';
import type { SleeperBracketMatchup, SleeperDraft, SleeperDraftPick, SleeperLeague, SleeperMatchup, SleeperRoster, SleeperTransaction, SleeperUser } from '@/lib/types';
import type { LeagueSources, OddsSource, ProjectionRow, SeasonSource, StatRow } from '@/lib/chat/leagueDb';
import type { AccuracyData, SiteSources, WinHistoryWeek } from '@/lib/chat/siteTables';
import type { SeasonInsights } from '@/lib/analyze/insights';
import type { TradeHistoryResponse } from '@/lib/analyze/trade';
import type { DraftData } from '@/lib/analyze/draft';

export const SLEEPER_API = 'https://api.sleeper.app/v1';
const STATS_URL = 'https://api.sleeper.com/stats/nfl';
const PROJECTIONS_URL = 'https://api.sleeper.com/projections/nfl';
/** The positions the league plays (Sleeper's stats cover others too) */
export const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
/** Requests in flight at once (Sleeper asks for under 1,000 a minute; a full load is a few hundred) */
const PARALLEL = 6;

/** Run fns a few at a time */
export async function pooled<T>(fns: Array<() => Promise<T>>): Promise<T[]> {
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

/** How a season is fetched: final = it won't change (a finished week or season), so it can be kept longer */
export interface SleeperIo {
  json<T>(url: string, final: boolean): Promise<T>;
  weekStats(season: string, week: number, final: boolean): Promise<StatRow[]>;
  weekProjections(season: string, week: number, final: boolean): Promise<ProjectionRow[]>;
}

interface StatsResponseRow {
  player_id: string;
  team?: string | null;
  opponent?: string | null;
  player?: { first_name?: string; last_name?: string; position?: string; team?: string | null } | null;
  stats?: Record<string, number> | null;
}

/** A week's NFL stat lines from Sleeper, cut down to what the database keeps */
export async function fetchWeekStats(season: string, week: number): Promise<StatRow[]> {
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
}

export interface ProjectionResponseRow {
  player_id: string;
  team?: string | null;
  opponent?: string | null;
  game_id?: string | null;
  player?: { first_name?: string; last_name?: string; position?: string; team?: string | null } | null;
  stats?: Record<string, number> | null;
}

/**
 * A week's projections cut down to what the database needs (the league's positions, the stats a
 * score is made of, two decimals): about a tenth of the response, small enough to cache
 */
export function cutProjections(rows: ProjectionResponseRow[]): ProjectionRow[] {
  return rows
    .filter((r) => r.player?.position && POSITIONS.includes(r.player.position))
    .map((r) => ({
      id: r.player_id,
      name: r.player!.position === 'DEF' ? `${r.player!.first_name ?? r.player_id} ${r.player!.last_name ?? ''}`.trim() : `${r.player!.first_name ?? ''} ${r.player!.last_name ?? ''}`.trim(),
      position: r.player!.position!,
      team: r.team ?? r.player!.team ?? null,
      game: !!(r.game_id || r.opponent),
      stats: Object.fromEntries(
        Object.entries(r.stats ?? {})
          .filter(([k, v]) => v && !/^(adp|pos_adp|pts_|rank|pos_rank|gp|gs|gms_active)/.test(k))
          .map(([k, v]) => [k, Math.round(v * 100) / 100])
      ),
    }));
}

/** A week's projections from Sleeper, made before the games */
export async function fetchWeekProjections(season: string, week: number): Promise<ProjectionRow[]> {
  const query = POSITIONS.map((p) => `position%5B%5D=${p}`).join('&');
  const res = await fetch(`${PROJECTIONS_URL}/${season}/${week}?season_type=regular&${query}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Sleeper projections ${season} week ${week}: ${res.status}`);
  // Rows Sleeper blanked after kickoff (players hurt in the game) get the projection saved then
  return cutProjections(withSaved((await res.json()) as ProjectionResponseRow[], await savedProjections(season, week)));
}

/** Plain fetching with a couple of retries (the build script) */
export const plainIo: SleeperIo = {
  async json<T>(url: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`Sleeper request failed (${res.status}): ${url}`);
        return (await res.json()) as T;
      } catch (e) {
        if (attempt >= 2) throw e;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  },
  weekStats: (season, week) => fetchWeekStats(season, week),
  weekProjections: (season, week) => fetchWeekProjections(season, week),
};

/** The league's seasons on Sleeper, newest first (previous_league_id links) */
export async function leagueChain(io: SleeperIo, leagueId: string): Promise<SleeperLeague[]> {
  const out: SleeperLeague[] = [];
  const seen = new Set<string>();
  let id: string | null | undefined = leagueId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const league: SleeperLeague = await io.json<SleeperLeague>(`${SLEEPER_API}/league/${id}`, false);
    out.push(league);
    id = league.previous_league_id;
  }
  return out;
}

/** One season from Sleeper: everything the database's history tables hold (scored weeks only) */
export async function fetchSeasonSource(league: SleeperLeague, io: SleeperIo): Promise<SeasonSource> {
  const id = league.league_id;
  const complete = league.status === 'complete';
  const lastScored = complete ? 18 : (league.settings?.last_scored_leg ?? 0);
  const weeks = Array.from({ length: Math.min(lastScored, 18) }, (_, i) => i + 1);
  // Sleeper makes the brackets once the regular season is scored, sometimes before it sets the
  // league's bracket ids (2026): fetched either way from then on, an empty one counting as none
  const bracketsMade = (league.settings?.last_scored_leg ?? 0) >= (league.settings?.playoff_week_start || 15) - 1;
  const bracket = (path: string, present: unknown) =>
    present || bracketsMade
      ? () =>
          io
            .json<SleeperBracketMatchup[]>(`${SLEEPER_API}/league/${id}/${path}`, complete)
            .then((b) => (present || b?.length ? b : null))
            .catch(() => null)
      : () => Promise.resolve(null);
  const [users, rosters, winners, losers, drafts] = (await pooled<unknown>([
    () => io.json<SleeperUser[]>(`${SLEEPER_API}/league/${id}/users`, complete),
    () => io.json<SleeperRoster[]>(`${SLEEPER_API}/league/${id}/rosters`, complete),
    bracket('winners_bracket', league.bracket_id),
    bracket('losers_bracket', league.loser_bracket_id),
    () => io.json<SleeperDraft[]>(`${SLEEPER_API}/league/${id}/drafts`, complete).catch(() => []),
  ])) as [SleeperUser[], SleeperRoster[], SleeperBracketMatchup[] | null, SleeperBracketMatchup[] | null, SleeperDraft[]];
  const draft = drafts.find((d) => d.status === 'complete') ?? drafts[0] ?? null;
  const scored = league.settings?.last_scored_leg ?? 0;
  const [matchups, transactions, stats, draftPicks, projections] = await Promise.all([
    pooled(weeks.map((w) => () => io.json<SleeperMatchup[]>(`${SLEEPER_API}/league/${id}/matchups/${w}`, complete || w <= scored).then(withScoreEdits))),
    pooled(weeks.map((w) => () => io.json<SleeperTransaction[]>(`${SLEEPER_API}/league/${id}/transactions/${w}`, complete).catch(() => []))),
    pooled(weeks.map((w) => () => io.weekStats(league.season, w, complete || w < lastScored).catch(() => [] as StatRow[]))),
    draft ? io.json<SleeperDraftPick[]>(`${SLEEPER_API}/draft/${draft.draft_id}/picks`, complete).catch(() => []) : Promise.resolve([]),
    pooled(weeks.filter((w) => w <= 18).map((w) => () => io.weekProjections(league.season, w, complete || w < lastScored).catch(() => null))),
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
    // A week whose projections didn't load is left out (its missed games with it)
    projections: Object.fromEntries(weeks.map((w, i) => [w, projections[i]]).filter(([, p]) => p)),
  };
}

/** A file the site serves from public/ (a finished season's saved analyses), read from disk */
export async function readSaved<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(join(process.cwd(), 'public', path), 'utf8')) as T;
  } catch {
    return null;
  }
}

/** A finished season's saved analyses and win-probability timelines (what's there of them) */
export async function savedSiteSources(league: SleeperLeague): Promise<SiteSources> {
  const season = league.season;
  const [ins, tr, dr] = await Promise.all([
    readSaved<SeasonInsights>(`/data/season-insights/${season}.json`),
    readSaved<TradeHistoryResponse>(`/data/trades/${season}.json`),
    readSaved<DraftData>(`/data/drafts/${season}.json`),
  ]);
  const weeks = await Promise.all(Array.from({ length: 18 }, (_, i) => readSaved<WinHistoryWeek>(`/data/win-history/${season}/${i + 1}.json`)));
  return {
    leagues: [league],
    insights: ins && Array.isArray(ins.waivers) ? [ins] : [],
    trades: tr && Array.isArray(tr.trades) ? [tr] : [],
    drafts: dr && Array.isArray(dr.picks) ? [dr] : [],
    accuracy: null,
    winHistory: weeks.filter((w): w is WinHistoryWeek => !!w && Array.isArray(w.matchups)),
  };
}

/** A finished season's saved playoff odds, week by week */
export const savedOdds = (season: string) => readSaved<OddsSource>(`/data/odds-history/${season}.json`);

/** How the site's odds have done (every season) */
export const savedAccuracy = () => readSaved<AccuracyData>('/data/accuracy.json');

/** The seasons before Sleeper, and the managers' first names */
export function legacySources(): Pick<LeagueSources, 'legacy' | 'legacyChampions' | 'firstNames'> {
  return {
    legacy: LEGACY_SEASONS.map((s) => ({ season: s.season, playoffTeams: s.playoffTeams, toiletLoser: s.toiletLoser, teams: s.teams })),
    legacyChampions: LEGACY_CHAMPIONS.map((c) => ({ season: c.season, owner: c.owner, runnerUp: c.runnerUp, teams: c.teams })),
    firstNames: MANAGER_FIRST_NAMES,
  };
}
