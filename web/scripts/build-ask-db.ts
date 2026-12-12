/**
 * The Ask chat's history, built ahead of time: every finished Sleeper season (from the repo's
 * archive, data/sleeper, where it's there, else from Sleeper), the site's saved analyses for them,
 * the odds history and accuracy, and the seasons before Sleeper, into .ask/history.db. Shipped with
 * the Ask route (next.config.ts); a fresh server copies it and adds only the current season
 * (lib/chat/server.ts). Runs before every build (package.json prebuild). If anything fails it warns
 * and leaves no file: the server then loads everything itself, as it would without this.
 *
 *   npx tsx scripts/build-ask-db.ts
 */

import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { SLEEPER_CONFIG } from '@/lib/config';
import { addLegacy, addOdds, addSeason, addSite, createLeagueDb, dbSeasons } from '@/lib/chat/leagueDb';
import { fillWinners } from '@/lib/chat/siteTables';
import { archivedSeason, hasArchivedSeason } from '@/lib/chat/archiveSource';
import { fetchSeasonSource, leagueChain, legacySources, plainIo, savedAccuracy, savedOdds, savedSiteSources } from '@/lib/chat/seasonLoader';
import { newestLeagueId, plainNewestLeagueIo } from '@/lib/newestLeague';

const OUT_DIR = path.join(process.cwd(), '.ask');
const OUT = path.join(OUT_DIR, 'history.db');

async function main() {
  const started = Date.now();
  mkdirSync(OUT_DIR, { recursive: true });
  const tmp = `${OUT}.tmp`;
  rmSync(tmp, { force: true });
  // From the newest season Sleeper has (a renewed league has a new ID)
  const chain = await leagueChain(plainIo, await newestLeagueId(plainNewestLeagueIo(SLEEPER_CONFIG.baseUrl), SLEEPER_CONFIG.leagueId));
  const finished = chain.filter((l) => l.status === 'complete').reverse();
  const db = createLeagueDb(tmp);
  const { legacy, legacyChampions, firstNames } = legacySources();
  const from: string[] = [];
  for (const league of finished) {
    const archived = hasArchivedSeason(league.season);
    const src = archived ? archivedSeason(league.season) : await fetchSeasonSource(league, plainIo);
    from.push(`${league.season} (${archived ? 'archive' : 'Sleeper'})`);
    addSeason(db, src, firstNames);
    addSite(db, await savedSiteSources(league));
    const odds = await savedOdds(league.season);
    if (odds) addOdds(db, [odds]);
  }
  const accuracy = await savedAccuracy();
  if (accuracy) addSite(db, { leagues: [], insights: [], trades: [], drafts: [], accuracy, winHistory: [] });
  addLegacy(db, legacy, legacyChampions);
  fillWinners(db);
  db.prepare('INSERT OR REPLACE INTO ask_meta VALUES (?, ?)').run('built_at', new Date().toISOString());
  db.prepare('INSERT OR REPLACE INTO ask_meta VALUES (?, ?)').run('seasons', dbSeasons(db).join(','));
  db.exec('VACUUM');
  db.close();
  renameSync(tmp, OUT);
  const mb = (statSync(OUT).size / 1e6).toFixed(1);
  console.log(`build-ask-db: ${from.join(', ')} -> .ask/history.db (${mb} MB, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

main().catch((e) => {
  console.warn(`build-ask-db: skipped (${e instanceof Error ? e.message : e}); the server will load the history itself`);
  rmSync(`${OUT}.tmp`, { force: true });
  if (existsSync(OUT) && process.env.VERCEL) rmSync(OUT, { force: true });
  process.exit(0);
});
