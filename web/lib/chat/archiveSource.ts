/**
 * A season as scripts/archive_season.py saved it (data/sleeper/{season}, gzipped), in the form
 * the Ask database is built from (lib/chat/leagueDb.ts). For tests and the model test set
 * (scripts/chat-eval.ts): the same tables as the live site, from files instead of Sleeper.
 */

import { withScoreEdits } from '@/lib/scoreEdits';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import type { ProjectionRow, SeasonSource, StatRow } from '@/lib/chat/leagueDb';
import { POSITIONS, cutProjections, type ProjectionResponseRow } from '@/lib/chat/seasonLoader';

export const ARCHIVE_DIR = path.resolve(process.cwd(), '..', 'data', 'sleeper');

export function hasArchivedSeason(season: string, dir = ARCHIVE_DIR): boolean {
  return existsSync(path.join(dir, season, 'league.json.gz'));
}

export function archivedSeason(season: string, dir = ARCHIVE_DIR): SeasonSource {
  const base = path.join(dir, season);
  const load = <T,>(file: string): T => JSON.parse(gunzipSync(readFileSync(path.join(base, file))).toString()) as T;
  const players = load<Record<string, { first_name?: string; last_name?: string; position?: string; team?: string | null }>>('players.json.gz');
  const weeks = Array.from({ length: 18 }, (_, i) => i + 1).filter((w) => existsSync(path.join(base, 'matchups', `${w}.json.gz`)));
  const stats: Record<number, StatRow[]> = {};
  for (const w of weeks) {
    const raw = load<Record<string, Record<string, number>>>(`stats/${w}.json.gz`);
    stats[w] = Object.entries(raw)
      // The positions the league plays, as the live loader fetches them
      .filter(([id]) => POSITIONS.includes(players[id]?.position ?? ''))
      .map(([id, s]) => ({ id, name: `${players[id].first_name ?? ''} ${players[id].last_name ?? ''}`.trim(), position: players[id].position!, team: players[id].team ?? null, opponent: null, stats: s }));
  }
  const projections: Record<number, ProjectionRow[]> = {};
  for (const w of weeks) {
    if (existsSync(path.join(base, 'projections', `${w}.json.gz`))) projections[w] = cutProjections(load<ProjectionResponseRow[]>(`projections/${w}.json.gz`));
  }
  const draft = existsSync(path.join(base, 'draft.json.gz')) ? load<{ type?: string }>('draft.json.gz') : null;
  return {
    league: load('league.json.gz'),
    users: load('users.json.gz'),
    rosters: load('rosters.json.gz'),
    winners: load('winners_bracket.json.gz'),
    losers: load('losers_bracket.json.gz'),
    matchups: weeks.map((w) => withScoreEdits(load(`matchups/${w}.json.gz`))),
    transactions: weeks.map((w) => (existsSync(path.join(base, 'transactions', `${w}.json.gz`)) ? load(`transactions/${w}.json.gz`) : [])),
    draftPicks: existsSync(path.join(base, 'draft_picks.json.gz')) ? load('draft_picks.json.gz') : [],
    draftType: draft?.type ?? null,
    stats,
    projections,
  };
}
