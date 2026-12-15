/**
 * The Ask database's life on a server. Finished seasons never change, so they're built ahead of
 * time into a file shipped with the site (scripts/build-ask-db.ts: .ask/history.db); a fresh server
 * copies it and adds only what moves: the current season (again every half hour, and as soon as a
 * week is scored) and the season-as-it-stands tables (each minute while a week is live). Without
 * the file (or a season it doesn't have) it loads from Sleeper and the site's saved files instead.
 * The database is a file in the server's temp folder so the query worker can open it too.
 */

import { copyFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import { DatabaseSync as Database } from 'node:sqlite';
import { addLegacy, addOdds, addSeason, addSite, createLeagueDb, dbSeasons, runQuery } from '@/lib/chat/leagueDb';
import { fillWinners } from '@/lib/chat/siteTables';
import { fetchSeasonSource, leagueChain, legacySources, savedAccuracy, savedOdds, savedSiteSources } from '@/lib/chat/seasonLoader';
import { currentSiteSources, siteIo } from '@/lib/chat/leagueSources';
import { loadNow, nowRows } from '@/lib/chat/currentSeason';
import { QueryRunner } from '@/lib/chat/queryWorker';
import { getPlayoffOdds } from '@/lib/playoffOddsServer';
import { getTradeData } from '@/lib/tradeDataServer';
import { liveMatchups } from '@/lib/liveData';
import { liveWeekOdds } from '@/lib/liveWeek';
import type { SleeperLeague } from '@/lib/types';
import { currentLeagueId } from '@/lib/currentLeague';

/** The history built ahead of time (next.config.ts ships it with the Ask route) */
export const HISTORY_FILE = join(process.cwd(), '.ask', 'history.db');

/** The current season's history tables are loaded again this often (and when a week is scored) */
const CURRENT_EVERY_MS = 30 * 60_000;

interface State {
  db: DatabaseSync;
  queries: QueryRunner;
  /** The database file (other readers, like the MCP endpoint's own query worker, open it too) */
  path: string;
  /** The prebuilt file this copy came from (null: built here) */
  from: string | null;
  /** The current season's key when it was last loaded: last scored week and half-hour */
  currentKey: string | null;
  nowAt: number;
  nowLive: boolean;
}

let state: State | null = null;
let opening: Promise<State> | null = null;
let syncing: Promise<void> | null = null;
let refreshingNow: Promise<void> | null = null;

/** Writes go between these: the database is otherwise query-only */
function writing(db: DatabaseSync, f: () => void) {
  db.exec('PRAGMA query_only = OFF');
  try {
    f();
  } finally {
    db.exec('PRAGMA query_only = ON');
  }
}

/** A copy of the prebuilt history (or a new database) in the temp folder, open */
async function open(): Promise<State> {
  const path = join(tmpdir(), `ask-${process.pid}-${Date.now().toString(36)}.db`);
  let from: string | null = null;
  if (existsSync(HISTORY_FILE) && (await stat(HISTORY_FILE)).size > 0) {
    await copyFile(HISTORY_FILE, path);
    from = HISTORY_FILE;
  }
  const db = from ? new Database(path) : createLeagueDb(path);
  // Readers (the query worker) don't wait on the writes
  db.exec('PRAGMA journal_mode = WAL');
  if (!from) {
    const legacy = legacySources();
    addLegacy(db, legacy.legacy, legacy.legacyChampions);
    const accuracy = await savedAccuracy();
    if (accuracy) addSite(db, { leagues: [], insights: [], trades: [], drafts: [], accuracy, winHistory: [] });
  }
  db.exec('PRAGMA query_only = ON');
  return { db, queries: new QueryRunner(path), path, from, currentKey: null, nowAt: 0, nowLive: false };
}

/** Every Sleeper season in place: finished ones once, the current one again when it's moved on */
async function sync(s: State, chain: SleeperLeague[]) {
  const have = new Set(dbSeasons(s.db));
  const firstNames = legacySources().firstNames;
  // Oldest first, so the latest names win
  for (const league of [...chain].reverse()) {
    const season = league.season;
    const scored = league.settings?.last_scored_leg ?? 0;
    if (league.status === 'complete') {
      if (have.has(season)) continue;
      const [src, site, odds] = await Promise.all([fetchSeasonSource(league, siteIo), savedSiteSources(league), savedOdds(season)]);
      writing(s.db, () => {
        addSeason(s.db, src, firstNames);
        addSite(s.db, site);
        if (odds) addOdds(s.db, [odds]);
      });
      continue;
    }
    if (scored === 0 && (league.settings?.leg ?? 0) === 0) continue;
    const key = `${season}:${scored}:${Math.floor(Date.now() / CURRENT_EVERY_MS)}`;
    if (s.currentKey === key) continue;
    const [src, site] = await Promise.all([fetchSeasonSource(league, siteIo), currentSiteSources(league)]);
    writing(s.db, () => {
      addSeason(s.db, src, firstNames);
      addSite(s.db, site);
    });
    s.currentKey = key;
  }
  writing(s.db, () => fillWinners(s.db));
}

/**
 * The season as it stands (lib/chat/currentSeason.ts), from the Playoffs and Trades pages' own
 * data: again each minute while a week is live, otherwise every five
 */
async function refreshNow(s: State, league: SleeperLeague) {
  if (Date.now() - s.nowAt < (s.nowLive ? 60_000 : 300_000)) return;
  const [odds, trade] = await Promise.all([getPlayoffOdds().catch(() => null), getTradeData().catch(() => null)]);
  if (!odds) return;
  // The playoffs' week being played isn't in the odds' live part (the run plays it): the Live tab's own
  const liveWeek = odds.live ? null : odds.run ? await liveWeekOdds(league).catch(() => null) : null;
  const week = odds.live?.week ?? liveWeek?.week ?? null;
  const live = week !== null ? await liveMatchups((await currentLeagueId()), league.season, week, league.scoring_settings ?? {}, false, league).catch(() => null) : null;
  const names = runQuery(s.db, `SELECT roster_id, team_name FROM teams WHERE season = '${league.season.replace(/'/g, '')}' LIMIT 50`);
  const nameOf = new Map(names.ok ? names.rows.map(([id, n]) => [Number(id), String(n)]) : []);
  const rows = nowRows(odds, (id) => nameOf.get(id) ?? `Team ${id}`, { trade, liveMatchups: live?.matchups ?? null, liveWeek });
  loadNow(s.db, rows);
  s.nowAt = Date.now();
  s.nowLive = week !== null;
}

/** Whether a question now would wait for the database (a fresh server, or a season to load) */
export function isWarm(): boolean {
  return !!state && !syncing;
}

/**
 * The database, up to date: opened (once per server), every season in place, the current season
 * and its live tables fresh. Concurrent callers share the work in flight.
 */
export async function askDatabase(): Promise<{ db: DatabaseSync; queries: QueryRunner; path: string; league: SleeperLeague; from: string | null }> {
  if (!state) {
    opening ??= open().finally(() => (opening = null));
    state = await opening;
  }
  const s = state;
  const chain = await leagueChain(siteIo, (await currentLeagueId()));
  syncing ??= sync(s, chain)
    .catch((e) => console.error('Ask: loading seasons failed:', e))
    .finally(() => (syncing = null));
  await syncing;
  refreshingNow ??= refreshNow(s, chain[0])
    .catch((e) => console.error('Ask: current-season tables unavailable:', e))
    .finally(() => (refreshingNow = null));
  await refreshingNow;
  return { db: s.db, queries: s.queries, path: s.path, league: chain[0], from: s.from };
}
