/**
 * One-time repair of the 2026 projections Sleeper blanked before ffbrains began saving them at
 * kickoff (lib/savedProjections.ts). Sleeper blanks the projection of a player hurt in a game once
 * he's ruled out; this writes each finished week's projections to the saved store, as follows:
 *
 *   - every projection Sleeper still has, as it is now (before it can be blanked too);
 *   - a player who played but whose projection is blank: his projection in the latest saved copy
 *     of Sleeper's projections that still had one, taken by the day after his game: this site's
 *     prediction snapshots (the prediction-log branch, weeks 7 on). Sleeper blanks a projection as
 *     soon as the player is ruled out after getting hurt, within hours (Brenton Strange's was
 *     blank, and he was Out, by 5 PM the day of his week 12 game). So a copy from his game day
 *     that's blank too means Sleeper never projected him (a questionable player who played
 *     anyway), unless it already lists him as out;
 *   - with no such copy (weeks 1-6, and Thursday games the Sunday snapshot came too late for) an
 *     estimate, marked as one: his projection in the last week he had one (within three weeks),
 *     when it was at least 5 points. A quarterback or kicker whose teammate at his position was
 *     projected to start that week is left alone: he was a backup who came in, not a starter
 *     Sleeper blanked.
 *
 * Each week's saved projections are replaced whole.
 *
 * --snapshot WEEK=FILE@DATE adds another saved copy of Sleeper's projections for a week (JSON,
 * gzipped or not) taken on DATE (YYYY-MM-DD, UTC). For 2026, ffbrains' research copy of week 12
 * (pipeline/data/sleeper/2026/proj_12.json.gz, saved two days before the games) covers the
 * Thanksgiving games, already blanked by the Sunday snapshot.
 *
 * Writes nothing without --write. Needs Redis (run with the site's .env.local):
 *
 *   cd web && git fetch origin prediction-log
 *   npx tsx --env-file=.env.local scripts/repair-projections.ts 2026 --through 14 \
 *     --snapshot 12=../../ffbrains/pipeline/data/sleeper/2026/proj_12.json.gz@2026-11-24 [--write]
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { redis, redisEnabled } from '../lib/redis';
import { projectionsKey, projectsPoints, type SavedProjection } from '../lib/savedProjections';

interface Row {
  player_id: string;
  team?: string | null;
  game_id?: string | null;
  player?: { first_name?: string; last_name?: string; position?: string; injury_status?: string | null } | null;
  stats?: Record<string, number> | null;
}

const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const QUERY = POSITIONS.map((p) => `position%5B%5D=${p}`).join('&');
const NOT_STATS = /^(adp_|pos_adp_|rank|pos_rank)/;
/** An estimate only for a player projected at least this much in his last week */
const ESTIMATE_FROM = 5;
/** Statuses Sleeper gives a player hurt in a game (and blanks his projection with) */
const RULED_OUT = /^(out|ir|pup|sus|na|dnr|doubtful)/i;
/** A teammate projected this much at quarterback (kicker) was the starter */
const STARTER: Record<string, number> = { QB: 10, K: 5 };

const args = process.argv.slice(2);
const season = args.find((a) => /^\d{4}$/.test(a)) ?? '2026';
const through = Number(args[args.indexOf('--through') + 1] || 14);
const write = args.includes('--write');
/** week -> files given with --snapshot */
const extra = new Map<number, string[]>();
args.forEach((a, i) => {
  if (a !== '--snapshot') return;
  const [week, file] = (args[i + 1] ?? '').split('=');
  if (!file || !/@\d{4}-\d{2}-\d{2}$/.test(file)) throw new Error('--snapshot WEEK=FILE@YYYY-MM-DD');
  extra.set(Number(week), [...(extra.get(Number(week)) ?? []), file]);
});

async function sleeper(kind: 'projections' | 'stats', week: number): Promise<Row[]> {
  const res = await fetch(`https://api.sleeper.com/${kind}/nfl/${season}/${week}?season_type=regular&${QUERY}`, { headers: { 'User-Agent': 'curl/8' } });
  if (!res.ok) throw new Error(`Sleeper ${kind} ${week}: ${res.status}`);
  return (await res.json()) as Row[];
}

function line(row: Row): SavedProjection | null {
  if (!projectsPoints(row.stats ?? undefined)) return null;
  const s: Record<string, number> = {};
  for (const [k, v] of Object.entries(row.stats ?? {})) if (typeof v === 'number' && v !== 0 && !NOT_STATS.test(k)) s[k] = Math.round(v * 100) / 100;
  return { s, ...(row.team && { t: row.team }), ...(row.game_id && { g: row.game_id }) };
}

interface Snapshot {
  /** When it was taken (YYYY-MM-DD, UTC) */
  date: string;
  rows: Map<string, Row>;
}

const byPlayer = (rows: Row[]) => new Map(rows.map((r) => [r.player_id, r]));

/** A week's saved copies of Sleeper's projections, newest first: those given with --snapshot and the prediction-log branch's pre-kickoff ones */
function snapshots(week: number): Snapshot[] {
  const given = (extra.get(week) ?? []).map((arg) => {
    const [file, date] = [arg.slice(0, -11), arg.slice(-10)];
    const raw = readFileSync(file);
    return { date, rows: byPlayer(JSON.parse((file.endsWith('.gz') ? gunzipSync(raw) : raw).toString()) as Row[]) };
  });
  const prefix = `predictions/${season}/w${String(week).padStart(2, '0')}-pre-`;
  const logged = execFileSync('git', ['ls-tree', '-r', '--full-tree', '--name-only', 'origin/prediction-log'], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n')
    .filter((n) => n.startsWith(prefix))
    .map((n) => {
      const taken = n.match(/-(\d{4})(\d{2})(\d{2})T\d{4}Z\.json\.gz$/)!;
      const snap = JSON.parse(gunzipSync(execFileSync('git', ['show', `origin/prediction-log:${n}`], { maxBuffer: 1 << 28 })).toString()) as { takenAt?: string; projections?: Row[] };
      return { date: `${taken[1]}-${taken[2]}-${taken[3]}`, at: snap.takenAt ?? '', rows: byPlayer(snap.projections ?? []) };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  return [...logged, ...given.sort((a, b) => b.date.localeCompare(a.date))].sort((a, b) => b.date.localeCompare(a.date));
}

/** Each team's game date that week (YYYY-MM-DD, US Eastern), from Sleeper's schedule */
async function gameDates(): Promise<Map<string, string>> {
  const res = await fetch(`https://api.sleeper.com/schedule/nfl/regular/${season}`, { headers: { 'User-Agent': 'curl/8' } });
  if (!res.ok) throw new Error(`Sleeper schedule: ${res.status}`);
  const out = new Map<string, string>();
  for (const g of (await res.json()) as Array<{ week: number; date: string; home: string; away: string }>) {
    out.set(`${g.week}:${g.home}`, g.date);
    out.set(`${g.week}:${g.away}`, g.date);
  }
  return out;
}

/** The day after a date (YYYY-MM-DD) */
const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const name = (r: Row | undefined) => `${r?.player?.first_name ?? ''} ${r?.player?.last_name ?? ''}`.trim() || r?.player_id;

async function main() {
  if (write && !redisEnabled()) throw new Error('Writing needs Redis: run with --env-file=.env.local');
  const history: Array<Map<string, Row>> = [];
  const dates = await gameDates();
  let total = 0;
  for (let week = 1; week <= through; week++) {
    const [projections, stats] = await Promise.all([sleeper('projections', week), sleeper('stats', week)]);
    const rows = new Map(projections.map((r) => [r.player_id, r]));
    history[week] = rows;
    const out: Record<string, SavedProjection> = {};
    for (const r of projections) {
      const l = line(r);
      if (l) out[r.player_id] = l;
    }

    const snaps = snapshots(week);
    const filled: string[] = [];
    const estimated: string[] = [];
    for (const st of stats) {
      const position = st.player?.position ?? '';
      if (!(st.stats?.gp ?? 0) || position === 'DEF' || out[st.player_id]) continue;
      const now = rows.get(st.player_id);
      // As in the latest copy taken by the day after his game, before Sleeper blanked it
      const played = dates.get(`${week}:${now?.team ?? st.team ?? ''}`);
      let decided = false;
      for (const copy of played ? snaps.filter((c) => c.date <= dayAfter(played)) : []) {
        const r = copy.rows.get(st.player_id);
        const l = r && line(r);
        if (l) {
          out[st.player_id] = { ...l, ...(now?.team && { t: now.team }) };
          filled.push(`${name(st)} ${l.s.pts_ppr ?? 0}`);
          decided = true;
          break;
        }
        // Blank on his game day and not ruled out: never projected
        if (r && copy.date >= played! && !RULED_OUT.test(r.player?.injury_status ?? '')) {
          decided = true;
          break;
        }
      }
      if (decided) continue;
      // An estimate from his last projected week
      const last = [1, 2, 3].map((k) => history[week - k]?.get(st.player_id)).find((r) => r && line(r));
      const lastLine = last && line(last);
      if (!lastLine || (lastLine.s.pts_ppr ?? 0) < ESTIMATE_FROM) continue;
      const team = now?.team ?? lastLine.t;
      const starter = STARTER[position];
      if (starter !== undefined) {
        const teammateStarts = projections.some(
          (r) => r.player_id !== st.player_id && r.team === team && r.player?.position === position && (r.stats?.pts_ppr ?? 0) >= starter
        );
        if (teammateStarts) continue;
      }
      out[st.player_id] = { s: lastLine.s, ...(team && { t: team }), e: 1 };
      estimated.push(`${name(st)} ${lastLine.s.pts_ppr ?? 0}`);
    }

    const count = Object.keys(out).length;
    total += count;
    console.log(`week ${week}: ${count} players${filled.length ? `; from snapshots: ${filled.join(', ')}` : ''}${estimated.length ? `; estimated: ${estimated.join(', ')}` : ''}`);
    if (write && count) {
      const flat = Object.entries(out).flatMap(([id, l]) => [id, JSON.stringify(l)]);
      for (let i = 0; i < flat.length; i += 400) {
        const ok = await redis([...(i === 0 ? [['DEL', projectionsKey(season, week)]] : []), ['HSET', projectionsKey(season, week), ...flat.slice(i, i + 400)]], 15_000);
        if (!ok) throw new Error(`Redis write failed for week ${week}`);
      }
    }
  }
  console.log(`${write ? 'Wrote' : 'Would write'} ${total} saved projections for ${season} weeks 1-${through}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
