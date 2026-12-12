/**
 * What the site's search (components/SearchDialog.tsx) looks through, built on the server and
 * searched in the browser as you type: every NFL player at a fantasy position (with his points this
 * season in the league's scoring, Sleeper's popularity rank, whether he's retired and who has him
 * in the league) and every manager the league has had (with each team name they've used).
 */

import { unstable_cache } from 'next/cache';
import { CACHE_CONFIG, SLEEPER_CONFIG } from '@/lib/config';
import { fetchJson } from '@/lib/oddsData';
import { rostersUrl } from '@/lib/sleeper';
import { cachedHistory } from '@/lib/historyData';
import { positionTotals } from '@/lib/playerPage';
import { getTeamName } from '@/lib/analyze/teamIdentity';
import type { HistoryData } from '@/lib/analyze/history';
import type { LeagueData, SleeperLeague, SleeperRoster, SleeperUser } from '@/lib/types';
import { currentLeagueId } from '@/lib/currentLeague';

const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];

/** A player, in short keys (about 4,000 of them go to the browser) */
export interface SearchPlayer {
  /** Sleeper player ID */
  i: string;
  /** Name */
  n: string;
  /** Position */
  p: string;
  /** NFL team (none: a free agent or retired) */
  t?: string;
  /** Retired or inactive */
  x?: 1;
  /** Points this season in the league's scoring */
  s?: number;
  /** Sleeper's popularity rank (lower is more popular) */
  r?: number;
  /** The league team that has him now */
  o?: string;
}

export interface SearchManager {
  userId: string;
  name: string;
  firstName: string | null;
  avatarUrl: string | null;
  /** Every team name they've used, newest first */
  teams: string[];
  /** First and last season, and titles */
  from: string;
  to: string;
  titles: number;
  /** Place in the standings search lists managers by (none: not in that season) */
  rank?: number;
}

export interface SearchIndex {
  season: string;
  /** What managers' rank is: "2026 standings", or "2025 final standings" between seasons */
  standingsLabel: string;
  players: SearchPlayer[];
  managers: SearchManager[];
}

interface SleeperPlayerRow {
  player_id: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
  position?: string;
  team?: string | null;
  active?: boolean;
  status?: string | null;
  search_rank?: number | null;
}

/**
 * Every player at a fantasy position, with this season's points. Sleeper's full player list is
 * about 15 MB (too big for the fetch cache), so only this cut is kept: for a day, and anew once a
 * week is scored.
 */
const players = (season: string, lastScored: number, scoring: Record<string, number>, final: boolean) =>
  unstable_cache(
    async (): Promise<SearchPlayer[]> => {
      const res = await fetch(`${SLEEPER_CONFIG.baseUrl}/players/nfl`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Sleeper players: ${res.status}`);
      const all = (await res.json()) as Record<string, SleeperPlayerRow>;
      const totals = await Promise.all(POSITIONS.map((p) => positionTotals(season, p, scoring, final).catch(() => [] as Array<[string, number]>)));
      const points = new Map(totals.flat());
      const out: SearchPlayer[] = [];
      for (const p of Object.values(all)) {
        if (!p.position || !POSITIONS.includes(p.position)) continue;
        const name = p.position === 'DEF' ? `${p.first_name ?? p.player_id} ${p.last_name ?? ''}`.trim() : p.full_name || `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim();
        if (!name) continue;
        const pts = points.get(p.player_id);
        out.push({
          i: p.player_id,
          n: name,
          p: p.position,
          ...(p.team ? { t: p.team } : {}),
          ...(p.active === false || p.status === 'Inactive' ? { x: 1 as const } : {}),
          ...(pts ? { s: Math.round(pts * 10) / 10 } : {}),
          ...(p.search_rank && p.search_rank < 9_999_999 ? { r: p.search_rank } : {}),
        });
      }
      return out;
    },
    ['search-players', season, String(lastScored), String(final)],
    { revalidate: CACHE_CONFIG.playerData }
  )();

/**
 * The order managers are listed in before anything is typed: this season's standings (by record,
 * then points, as Sleeper ranks them), or once a season is over its final finish (the bracket's
 * places first, then everyone else by record). Between seasons, before the new one has a scored
 * week, last season's.
 */
async function standingsOrder(league: SleeperLeague, history: HistoryData | null): Promise<{ label: string; rank: Map<string, number> }> {
  const { baseUrl } = SLEEPER_CONFIG;
  const started = (league.settings?.last_scored_leg ?? 0) > 0;
  const shown = !started && league.previous_league_id ? await fetchJson<SleeperLeague>(`${baseUrl}/league/${league.previous_league_id}`, CACHE_CONFIG.leagueData).catch(() => league) : league;
  const rosters = await fetchJson<SleeperRoster[]>(`${baseUrl}/league/${shown.league_id}/rosters`, CACHE_CONFIG.leagueData).catch(() => [] as SleeperRoster[]);
  const final = shown !== league || league.status === 'complete';
  const placements = final ? history?.seasons.find((h) => h.season === shown.season)?.placements ?? {} : {};
  const record = (r: SleeperRoster) => ({
    place: (r.owner_id && placements[r.owner_id]) || Infinity,
    wins: r.settings?.wins ?? 0,
    ties: r.settings?.ties ?? 0,
    points: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
  });
  const order = rosters
    .filter((r) => r.owner_id)
    .map((r) => ({ userId: r.owner_id!, ...record(r) }))
    .sort((a, b) => a.place - b.place || b.wins - a.wins || b.ties - a.ties || b.points - a.points);
  return {
    label: `${shown.season} ${final ? 'final standings' : 'standings'}`,
    rank: new Map(order.map((o, i) => [o.userId, i + 1])),
  };
}

/** The search index: players (with who has them now) and managers */
export async function searchIndex(): Promise<SearchIndex> {
  const { baseUrl } = SLEEPER_CONFIG;
  const leagueId = await currentLeagueId();
  const league = await fetchJson<SleeperLeague>(`${baseUrl}/league/${leagueId}`, CACHE_CONFIG.leagueData);
  const final = league.status === 'complete';
  const [list, rosters, users, history] = await Promise.all([
    players(league.season, league.settings?.last_scored_leg ?? 0, league.scoring_settings ?? {}, final),
    fetchJson<SleeperRoster[]>(rostersUrl(baseUrl, league), CACHE_CONFIG.leagueData),
    fetchJson<SleeperUser[]>(`${baseUrl}/league/${leagueId}/users`, CACHE_CONFIG.leagueData),
    cachedHistory().catch(() => null),
  ]);
  const data = {
    users,
    rosters,
    userMap: Object.fromEntries(users.map((u) => [u.user_id, u])),
    rosterToUserMap: Object.fromEntries(rosters.map((r) => [r.roster_id, r.owner_id])),
  } as unknown as LeagueData;
  const owner = new Map<string, string>();
  for (const r of rosters) for (const pid of r.players ?? []) owner.set(pid, getTeamName(r.roster_id, data).name);

  const standings = await standingsOrder(league, history);
  const managers: SearchManager[] = (history?.managers ?? []).map((m) => {
    const seasons = (history?.seasons ?? []).filter((s) => s.teams.some((t) => t.userId === m.userId) || s.champion === m.userId || s.runnerUp === m.userId);
    const teams: string[] = [];
    for (const s of seasons) for (const t of s.teams) if (t.userId === m.userId && t.teamName && !teams.includes(t.teamName.trim())) teams.push(t.teamName.trim());
    return {
      userId: m.userId,
      name: m.name,
      firstName: m.firstName ?? null,
      avatarUrl: m.avatarUrl,
      teams,
      from: seasons[seasons.length - 1]?.season ?? '',
      to: seasons[0]?.season ?? '',
      titles: seasons.filter((s) => s.champion === m.userId).length,
      ...(standings.rank.has(m.userId) ? { rank: standings.rank.get(m.userId) } : {}),
    };
  });

  return {
    season: league.season,
    standingsLabel: standings.label,
    players: list.map((p) => (owner.has(p.i) ? { ...p, o: owner.get(p.i) } : p)),
    managers,
  };
}
