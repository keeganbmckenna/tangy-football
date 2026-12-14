/**
 * A player's page (components/PlayerSheet.tsx): who he is, every NFL season's points week by week
 * under this league's scoring (with his NFL team each week and his rank at his position), and his
 * time in this league: who had him each week, whether they started him, and how he moved (the
 * draft, trades, waivers and free agency). Sleeper's undocumented api.sleeper.com has the player
 * and his stats; the league's own matchups, transactions and drafts have the rest.
 */

import { unstable_cache } from 'next/cache';
import { CACHE_CONFIG, SLEEPER_CONFIG } from '@/lib/config';
import { buildLeagueChain, rostersUrl } from '@/lib/sleeper';
import { discountInjured, fetchJson, projectedPoints, teamsPlaying, weekValues, type ProjectedPlayer, type SeasonProduction } from '@/lib/oddsData';
import { leaguePoints } from '@/lib/analyze/live';
import { getAvatarUrl, getTeamName } from '@/lib/analyze/teamIdentity';
import type { LeagueData, SleeperDraft, SleeperDraftPick, SleeperLeague, SleeperMatchup, SleeperRoster, SleeperTransaction, SleeperUser } from '@/lib/types';
import { currentLeagueId } from '@/lib/currentLeague';
import { scoreboard } from '@/lib/liveData';

const SLEEPER_COM = 'https://api.sleeper.com';
/** NFL seasons on a player's page at first (more if the league goes back further); earlier ones come on request */
const FIRST_SEASONS = 5;
/** At most this many: the rest come on request, this many at a time */
const MAX_SEASONS = 10;
/** Before Sleeper had stats for every season */
const FIRST_STATS_SEASON = 2009;
/** The last week projections are shown for (fantasy seasons end in week 17) */
const LAST_FANTASY_WEEK = 17;

export interface PlayerWeek {
  week: number;
  /** His NFL team and opponent that week */
  team: string | null;
  opponent: string | null;
  /** Fantasy points under the season's scoring */
  points: number;
  /** The week being played: his game is over (Sleeper scores the week once every game has been played) */
  final?: boolean;
  /** The week being played: his team's game is over and he never got on the field (out, inactive) */
  didNotPlay?: boolean;
}

export interface PlayerSeason {
  season: string;
  /** Whose scoring the points use: the league's that season, or (before the league) its first season's */
  scoringFrom: string;
  /** Games played, total and per game */
  games: number;
  points: number;
  /** His rank at his position by total points, among everyone with a stat line */
  rank: number | null;
  /** His NFL teams that season, in order */
  teams: string[];
  /** The last week counted (a season in progress: the last one Sleeper has scored) */
  throughWeek: number;
  /**
   * A season in progress: his expected points for each week still to be scored, the site's player
   * value (what the playoff odds, trade tools and Lineup Assistant use: half Sleeper's projection,
   * half his points per game, injured players discounted by their chance of being back), half-PPR
   */
  projected?: PlayerWeek[];
  /** The week being played, not yet scored by Sleeper: his points so far */
  inProgress?: PlayerWeek[];
  weeks: PlayerWeek[];
}

export interface LeagueTeamRef {
  name: string;
  username: string;
  avatarUrl: string | null;
}

export interface PlayerMove {
  week: number;
  /** Unix ms, for ordering within a week */
  at: number;
  kind: 'draft' | 'trade' | 'waiver' | 'free_agent' | 'drop';
  /** The roster he went to (draft, trade, add) or left (drop) */
  to: number | null;
  /** The roster he left (trade) */
  from: number | null;
  /** FAAB bid, auction price, or draft round and pick */
  bid?: number;
  round?: number;
  pick?: number;
  keeper?: boolean;
}

export interface PlayerLeagueSeason {
  season: string;
  /** The season's teams that had him, by roster */
  teams: Record<number, LeagueTeamRef>;
  /** Each scored week he was on a roster: whose, whether started, his points there */
  weeks: Array<{ week: number; roster: number; started: boolean; points: number }>;
  moves: PlayerMove[];
  /** The week the playoffs start (for marking playoff weeks) */
  playoffStart: number;
  /** The week being played (not yet scored): whose roster he's on and whether he's started */
  playing?: { week: number; roster: number; started: boolean };
}

export interface PlayerPageData {
  id: string;
  name: string;
  position: string;
  team: string | null;
  age: number | null;
  yearsExp: number | null;
  college: string | null;
  number: number | null;
  height: string | null;
  weight: string | null;
  injury: string | null;
  /** On a roster in the league now, and whose */
  rosteredBy: LeagueTeamRef | null;
  /** The league's first season on Sleeper */
  leagueSince: string;
  seasons: PlayerSeason[];
  /** Whether he has NFL seasons before the earliest here (playerEarlierSeasons fetches them) */
  moreSeasons: boolean;
  league: PlayerLeagueSeason[];
}

interface SleeperPlayer {
  player_id: string;
  first_name?: string;
  last_name?: string;
  position?: string;
  team?: string | null;
  age?: number | null;
  years_exp?: number | null;
  college?: string | null;
  number?: number | null;
  height?: string | null;
  weight?: string | null;
  injury_status?: string | null;
  metadata?: { rookie_year?: string } | null;
}

interface StatsRow {
  player_id: string;
  team?: string | null;
  opponent?: string | null;
  stats?: Record<string, number> | null;
}

/** Player IDs are numbers, or a team's abbreviation for a defense */
export const validPlayerId = (id: string) => /^(\d{1,8}|[A-Z]{2,3})$/.test(id);

const nameOf = (p: SleeperPlayer) =>
  p.position === 'DEF' ? `${p.first_name ?? p.player_id} ${p.last_name ?? ''}`.trim() : `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() || p.player_id;

/** A stable short key for a scoring setup (cache keys) */
function scoringKey(scoring: Record<string, number>): string {
  const s = Object.entries(scoring).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}${v}`).join();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Everyone's season points at a position under a scoring setup, best first (for ranks). The full
 * response is too big for the cache, so only the points are kept: for good once a season is over.
 */
export const positionTotals = (season: string, position: string, scoring: Record<string, number>, final: boolean) =>
  unstable_cache(
    async () => {
      const res = await fetch(`${SLEEPER_COM}/stats/nfl/${season}?season_type=regular&position%5B%5D=${position}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`Sleeper season stats ${season} ${position}: ${res.status}`);
      const rows = (await res.json()) as StatsRow[];
      return rows
        .filter((r) => r.stats && (r.stats.gp ?? 0) > 0)
        .map((r) => [r.player_id, leaguePoints(r.stats!, scoring)] as [string, number])
        .sort((a, b) => b[1] - a[1]);
    },
    ['player-position-totals', season, position, scoringKey(scoring)],
    { revalidate: final ? CACHE_CONFIG.completedWeek * 7 : CACHE_CONFIG.draftData }
  )();

/**
 * His player value for each week still to be scored, built exactly as the odds and trade tools build
 * everyone's (lib/oddsData.ts currentValues): each week's projection blended with his season so far,
 * nothing on a bye, discounted while he's hurt by his chance of being back
 */
async function expectedWeeks(
  id: string,
  player: SleeperPlayer,
  season: string,
  throughWeek: number,
  stats: Record<string, (StatsRow & { week?: number }) | null>,
  playedNowWeeks: Set<string>
): Promise<PlayerWeek[]> {
  const position = player.position ?? '';
  const [proj, schedule] = await Promise.all([
    fetchJson<Record<string, (StatsRow & { week?: number }) | null>>(
      `${SLEEPER_COM}/projections/nfl/player/${id}?season_type=regular&season=${season}&grouping=week`,
      CACHE_CONFIG.draftData
    ),
    teamsPlaying(season),
  ]);
  const weeks = Array.from({ length: LAST_FANTASY_WEEK - throughWeek }, (_, i) => throughWeek + 1 + i);
  const players: Record<number, Record<string, ProjectedPlayer>> = {};
  for (const w of weeks) {
    const row = proj?.[String(w)];
    const team = row?.team ?? player.team ?? null;
    players[w] = {
      [id]: { position, points: row?.stats ? projectedPoints(position, row.stats) : 0, name: '', team, injury: player.injury_status ?? null },
    };
  }
  const production: SeasonProduction = { points: { [id]: 0 }, games: { [id]: 0 }, playedWeeks: { [id]: [] } };
  for (const [w, row] of Object.entries(stats)) {
    if (!row?.stats?.gp || Number(w) > throughWeek) continue;
    production.points[id] += row.stats.pts_half_ppr ?? 0;
    production.games[id] += row.stats.gp;
    production.playedWeeks[id].push(Number(w));
  }
  const values: Record<number, Record<string, { position: string; points: number }>> = {};
  for (const w of weeks) values[w] = weekValues(players[w], production);
  const current = String(throughWeek + 1);
  if (schedule) discountInjured(values, players, production, schedule, throughWeek, weeks, playedNowWeeks.has(current) ? new Set([id]) : new Set());
  return weeks
    .filter((w) => {
      const p = players[w][id];
      // A bye: nothing to show
      return !(schedule?.[w] && !(position === 'DEF' ? schedule[w].has(id) : p.team && schedule[w].has(p.team)));
    })
    .map((w) => {
      const row = proj?.[String(w)];
      return { week: w, team: row?.team ?? players[w][id].team, opponent: row?.opponent ?? null, points: Math.round((values[w][id]?.points ?? 0) * 100) / 100 };
    });
}

/** One NFL season, week by week, under a scoring setup */
async function nflSeason(
  id: string,
  position: string,
  season: string,
  scoring: Record<string, number>,
  scoringFrom: string,
  final: boolean,
  throughWeek = 18,
  player?: SleeperPlayer
): Promise<PlayerSeason | null> {
  const byWeek = await fetchJson<Record<string, (StatsRow & { week?: number }) | null>>(
    `${SLEEPER_COM}/stats/nfl/player/${id}?season_type=regular&season=${season}&grouping=week`,
    // A season in progress: uncached. A cached copy is served stale once before it refreshes, and a
    // copy from before his game, beside a scoreboard saying it's over, read as a week he didn't play
    final ? CACHE_CONFIG.completedWeek : false
  ).catch(() => null);
  if (!byWeek) return null;
  const weeks: PlayerWeek[] = [];
  for (const [w, row] of Object.entries(byWeek)) {
    // Scored weeks only, in step with Sleeper (not the week being played)
    if (!row?.stats || !((row.stats.gp ?? 0) > 0) || Number(w) > throughWeek) continue;
    weeks.push({ week: Number(w), team: row.team ?? null, opponent: row.opponent ?? null, points: leaguePoints(row.stats, scoring) });
  }
  // A season in progress: the week being played (his points so far) and the site's expected points
  // for each week still to come
  const inProgress: PlayerWeek[] = [];
  let projected: PlayerWeek[] = [];
  if (!final && player) {
    for (const [w, row] of Object.entries(byWeek)) {
      if (row?.stats && (row.stats.gp ?? 0) > 0 && Number(w) > throughWeek) {
        inProgress.push({ week: Number(w), team: row.team ?? null, opponent: row.opponent ?? null, points: leaguePoints(row.stats, scoring) });
      }
    }
    // His game over (the NFL scoreboard the Live tab reads): his points are final before Sleeper scores the week
    for (const w of inProgress) {
      const games = w.team ? await scoreboard(season, w.week, CACHE_CONFIG.liveData) : null;
      if (games?.[w.team!]?.state === 'post') w.final = true;
    }
    // His team's game over without him (out, inactive): a final week he didn't play, not one still to come
    const current = throughWeek + 1;
    const team = player.position === 'DEF' ? id : player.team;
    if (team && current <= LAST_FANTASY_WEEK && !inProgress.some((w) => w.week === current)) {
      const game = (await scoreboard(season, current, CACHE_CONFIG.liveData))?.[team];
      if (game?.state === 'post') inProgress.push({ week: current, team, opponent: game.opponent ?? null, points: 0, final: true, didNotPlay: true });
    }
    projected = await expectedWeeks(id, player, season, throughWeek, byWeek, new Set(inProgress.filter((w) => w.points !== 0).map((w) => String(w.week)))).catch(() => []);
  }
  if (!weeks.length && !projected.length) return null;
  weeks.sort((a, b) => a.week - b.week);
  const points = Math.round(weeks.reduce((t, w) => t + w.points, 0) * 100) / 100;
  const totals = await positionTotals(season, position, scoring, final).catch(() => null);
  const at = totals?.findIndex(([pid]) => pid === id) ?? -1;
  const teams: string[] = [];
  for (const w of weeks) if (w.team && teams[teams.length - 1] !== w.team) teams.push(w.team);
  return { season, scoringFrom, games: weeks.length, points, rank: at >= 0 ? at + 1 : null, teams, throughWeek: Math.min(throughWeek, 18), weeks, ...(projected.length ? { projected } : {}), ...(inProgress.length ? { inProgress } : {}) };
}

/** The scored weeks he was on a roster: whose, whether started, his points there (weeks by index, week 1 first) */
export function heldWeeks(id: string, matchups: SleeperMatchup[][]): PlayerLeagueSeason['weeks'] {
  const weeks: PlayerLeagueSeason['weeks'] = [];
  matchups.forEach((ms, i) => {
    const m = ms.find((x) => x.players?.includes(id));
    // Unplayed weeks come back with nobody's points
    if (!m || !ms.some((x) => (x.points ?? 0) > 0)) return;
    weeks.push({ week: i + 1, roster: m.roster_id, started: !!m.starters?.includes(id), points: m.players_points?.[id] ?? 0 });
  });
  return weeks;
}

/** How he moved in a season: drafted, traded, claimed, picked up, dropped (in order) */
export function playerMoves(id: string, picks: SleeperDraftPick[], transactions: SleeperTransaction[], faab = false): PlayerMove[] {
  const moves: PlayerMove[] = [];
  const pick = picks.find((p) => p.player_id === id);
  if (pick && pick.roster_id != null) {
    const amount = Number(pick.metadata?.amount);
    moves.push({
      week: 0,
      at: 0,
      kind: 'draft',
      to: pick.roster_id,
      from: null,
      round: pick.round ?? undefined,
      pick: pick.pick_no,
      ...(Number.isFinite(amount) && amount > 0 ? { bid: amount } : {}),
      ...(pick.is_keeper ? { keeper: true } : {}),
    });
  }
  for (const t of transactions) {
    if (t.status !== 'complete') continue;
    const to = t.adds?.[id];
    const from = t.drops?.[id];
    if (to === undefined && from === undefined) continue;
    const at = t.status_updated ?? t.created;
    if (t.type === 'trade' && to !== undefined) moves.push({ week: t.leg, at, kind: 'trade', to, from: from ?? null });
    else {
      // A drop and an add in one move (a swap): the drop first
      if (from !== undefined) moves.push({ week: t.leg, at: at - 1, kind: 'drop', to: null, from });
      if (to !== undefined) {
        // In a FAAB league every claim has a bid, $0 included
        const bid = t.settings?.waiver_bid;
        moves.push({ week: t.leg, at, kind: t.type === 'waiver' ? 'waiver' : 'free_agent', to, from: null, ...(typeof bid === 'number' && (bid > 0 || faab) ? { bid } : {}) });
      }
    }
  }
  return moves.sort((a, b) => a.week - b.week || a.at - b.at);
}

/** His time in one season of the league */
async function leagueSeason(id: string, league: SleeperLeague): Promise<{ data: PlayerLeagueSeason | null; rosteredBy: number | null; teamRefs: Record<number, LeagueTeamRef> }> {
  const { baseUrl } = SLEEPER_CONFIG;
  const lid = league.league_id;
  const complete = league.status === 'complete';
  const settings = league.settings ?? {};
  const playoffStart = settings.playoff_week_start ?? 15;
  const lastScored = complete ? playoffStart + 2 : Math.min(settings.last_scored_leg ?? 0, playoffStart + 2);
  const cache = complete ? CACHE_CONFIG.completedWeek : CACHE_CONFIG.leagueData;
  const weeksList = Array.from({ length: Math.max(lastScored, 0) }, (_, i) => i + 1);
  const [users, rosters, matchups, transactions, drafts] = await Promise.all([
    fetchJson<SleeperUser[]>(`${baseUrl}/league/${lid}/users`, cache),
    fetchJson<SleeperRoster[]>(rostersUrl(baseUrl, league), cache),
    Promise.all(weeksList.map((w) => fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${lid}/matchups/${w}`, w <= (settings.last_scored_leg ?? 0) || complete ? CACHE_CONFIG.completedWeek : cache).catch(() => []))),
    // Transactions run a week past the last scored one (this week's adds)
    Promise.all([...weeksList, lastScored + 1].filter((w) => w <= 18).map((w) => fetchJson<SleeperTransaction[]>(`${baseUrl}/league/${lid}/transactions/${w}`, cache).catch(() => []))),
    fetchJson<SleeperDraft[]>(`${baseUrl}/league/${lid}/drafts`, cache).catch(() => [] as SleeperDraft[]),
  ]);
  // The week being played, at the Live tab's pace: whose he is this week and whether he's started
  const playingWeek = lastScored + 1;
  const current =
    !complete && playingWeek <= playoffStart + 2
      ? (await fetchJson<SleeperMatchup[]>(`${baseUrl}/league/${lid}/matchups/${playingWeek}`, CACHE_CONFIG.liveData).catch(() => [])).find((m) => m.players?.includes(id))
      : undefined;
  const playing = current ? { week: playingWeek, roster: current.roster_id, started: !!current.starters?.includes(id) } : undefined;
  const draft = drafts.find((d) => d.status === 'complete') ?? null;
  const picks = draft ? await fetchJson<SleeperDraftPick[]>(`${baseUrl}/draft/${draft.draft_id}/picks`, CACHE_CONFIG.completedWeek).catch(() => []) : [];

  const data = {
    users,
    rosters,
    userMap: Object.fromEntries(users.map((u) => [u.user_id, u])),
    rosterToUserMap: Object.fromEntries(rosters.map((r) => [r.roster_id, r.owner_id])),
  } as unknown as LeagueData;
  const teamRefs: Record<number, LeagueTeamRef> = {};
  const ref = (rosterId: number) => {
    if (!teamRefs[rosterId]) {
      const { name, username } = getTeamName(rosterId, data);
      teamRefs[rosterId] = { name, username, avatarUrl: getAvatarUrl(data.userMap[data.rosterToUserMap[rosterId]]) };
    }
    return rosterId;
  };

  const weeks = heldWeeks(id, matchups);
  // Sleeper's waiver_type 2 is FAAB
  const moves = playerMoves(id, picks, transactions.flat(), settings.waiver_type === 2);
  for (const r of [...weeks.map((w) => w.roster), ...moves.flatMap((m) => [m.to, m.from]), playing?.roster ?? null]) if (r !== null) ref(r);

  const holder = rosters.find((r) => r.players?.includes(id));
  if (holder) ref(holder.roster_id);
  const usedRosters = new Set([...weeks.map((w) => w.roster), ...(playing ? [playing.roster] : []), ...moves.flatMap((m) => [m.to, m.from]).filter((r): r is number => r !== null)]);
  const teams = Object.fromEntries(Object.entries(teamRefs).filter(([r]) => usedRosters.has(Number(r))));
  return {
    data: weeks.length || moves.length || playing ? { season: league.season, teams, weeks, moves, playoffStart, ...(playing && { playing }) } : null,
    rosteredBy: holder?.roster_id ?? null,
    teamRefs,
  };
}

/** Everything on a player's page */
/** His first NFL season with stats */
function firstSeason(player: SleeperPlayer, currentSeason: number): number {
  const rookie = Number(player.metadata?.rookie_year) || (player.years_exp != null ? currentSeason - player.years_exp : NaN);
  return Math.max(Number.isFinite(rookie) ? rookie : FIRST_STATS_SEASON, FIRST_STATS_SEASON);
}

/** One NFL season under the scoring the league used then (its first season's before then) */
function seasonFor(id: string, position: string, season: string, chain: SleeperLeague[], player: SleeperPlayer) {
  const current = chain[0];
  const oldest = chain[chain.length - 1];
  const l = chain.find((c) => c.season === season) ?? (Number(season) < Number(oldest.season) ? oldest : current);
  const final = Number(season) < Number(current.season) || current.status === 'complete';
  return nflSeason(id, position, season, l.scoring_settings ?? {}, l.season, final, final ? 18 : current.settings?.last_scored_leg ?? 0, player);
}

/** His NFL seasons before `before`, up to ten (the player page's "earlier seasons") */
export async function playerEarlierSeasons(id: string, before: number): Promise<{ seasons: PlayerSeason[]; moreSeasons: boolean } | null> {
  const player = await fetchJson<SleeperPlayer | null>(`${SLEEPER_COM}/players/nfl/${id}`, CACHE_CONFIG.playerData).catch(() => null);
  if (!player?.player_id) return null;
  const chain = await buildLeagueChain(SLEEPER_CONFIG.baseUrl, (await currentLeagueId()));
  const first = firstSeason(player, Number(chain[0].season));
  const from = Math.max(first, before - MAX_SEASONS);
  const names = Array.from({ length: Math.max(0, before - from) }, (_, i) => String(before - 1 - i));
  const seasons = await Promise.all(names.map((s) => seasonFor(id, player.position ?? '', s, chain, player)));
  const found = seasons.filter((s): s is PlayerSeason => !!s);
  // Ten seasons with no stats: his career doesn't go back further (an unknown rookie year)
  return { seasons: found, moreSeasons: found.length > 0 && from > first };
}

export async function playerPage(id: string): Promise<PlayerPageData | null> {
  const player = await fetchJson<SleeperPlayer | null>(`${SLEEPER_COM}/players/nfl/${id}`, CACHE_CONFIG.playerData).catch(() => null);
  if (!player?.player_id) return null;
  const position = player.position ?? '';
  const chain = await buildLeagueChain(SLEEPER_CONFIG.baseUrl, (await currentLeagueId()));
  const current = chain[0];
  const oldest = chain[chain.length - 1];
  const currentSeason = Number(current.season);
  const first = firstSeason(player, currentSeason);
  // The last few seasons, back to the league's first on Sleeper (so every league season has its NFL
  // season beside it), ten at most; earlier ones come on request (playerEarlierSeasons)
  const from = Math.max(first, Math.min(currentSeason - FIRST_SEASONS + 1, Number(oldest.season)), currentSeason - MAX_SEASONS + 1);
  const seasonNames = Array.from({ length: currentSeason - from + 1 }, (_, i) => String(currentSeason - i));
  const [seasons, league] = await Promise.all([
    Promise.all(seasonNames.map((s) => seasonFor(id, position, s, chain, player))),
    Promise.all(chain.filter((l) => Number(l.season) >= first).map((l) => leagueSeason(id, l).catch(() => null))),
  ]);
  // The current season comes first (it's always on or after his first)
  const now = league[0];
  const rosteredBy = now && now.rosteredBy !== null ? now.teamRefs[now.rosteredBy] ?? null : null;
  return {
    id: player.player_id,
    name: nameOf(player),
    position,
    team: player.team ?? null,
    age: player.age ?? null,
    yearsExp: player.years_exp ?? null,
    college: player.college ?? null,
    number: player.number ?? null,
    height: player.height ?? null,
    weight: player.weight ?? null,
    injury: player.injury_status ?? null,
    rosteredBy,
    leagueSince: oldest.season,
    seasons: seasons.filter((s): s is PlayerSeason => !!s),
    moreSeasons: from > first,
    league: league.map((l) => l?.data).filter((l): l is PlayerLeagueSeason => !!l),
  };
}
