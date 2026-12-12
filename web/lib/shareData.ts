/**
 * What the share cards show (link previews, lib/sharePreview.ts and app/preview): one matchup's teams, scores, win-odds line and the play
 * that swung it most, or a week's awards and its biggest swing. From the same sources as the site:
 * Sleeper's league data, and the week's win history (the pre-built file once the week's replay is
 * built, the replay of the shared NFL week log before that).
 */

import { weekAwards, type Award } from '@/lib/analyze/awards';
import { getWeeklyMatchups } from '@/lib/analyze/matchups';
import { getTeamName, teamAvatarUrl } from '@/lib/analyze/teamIdentity';
import { loadLeagueData } from '@/lib/leagueData';
import { replayHistory } from '@/lib/winReplay';
import { liveOddsNow } from '@/lib/liveSave';
import { weekProjections } from '@/lib/oddsData';
import { cleanPlay, type PlayEvent, type WinHistory, type WinHistoryMatchup } from '@/lib/winHistory';
import type { LeagueData, SleeperMatchup } from '@/lib/types';

export interface ShareTeam {
  rosterId: number;
  name: string;
  username: string;
  avatarUrl: string | null;
  score: number;
  /** Projected final: live, the score plus what's still expected (the Live tab's); final, the starters' pregame projections */
  projected: number | null;
}

/** The play that moved a matchup's odds most, from the side it helped */
export interface ShareSwing {
  desc: string;
  /** The starters it counted for */
  players: string[];
  /** The team it helped, and that team's odds before and after */
  team: string;
  from: number;
  to: number;
}

export interface ShareMatchup {
  season: string;
  week: number;
  matchupId: number;
  /** Final once Sleeper has scored the week */
  status: 'final' | 'live';
  a: ShareTeam;
  b: ShareTeam;
  /** a's win odds through the week (null without a win history yet) */
  odds: number[] | null;
  swing: ShareSwing | null;
  /** Times the favorite flipped (past 55% the other way), as the chart counts them */
  leadChanges: number;
}

export interface ShareWeek {
  season: string;
  week: number;
  status: 'final' | 'live';
  /** The week's awards (final weeks only) */
  awards: Award[];
  /** The week's biggest single swing, and the matchup it was in */
  swing: (ShareSwing & { matchup: string }) | null;
  games: ShareMatchup[];
}

/** Play text short enough for a card */
const MAX_DESC = 140;
const shortDesc = (desc: string) => {
  const d = cleanPlay(desc);
  return d.length > MAX_DESC ? `${d.slice(0, MAX_DESC - 3).trimEnd()}...` : d;
};

/** The week's win history: the pre-built file for a replayed week, else the replay of the week's log */
async function winHistory(origin: string, season: string, week: number): Promise<WinHistory | null> {
  try {
    const res = await fetch(`${origin}/data/win-history/${season}/${week}.json`, { next: { revalidate: 3600 } });
    if (res.ok) return (await res.json()) as WinHistory;
  } catch {
    // Not built yet: the replay of the week's log
  }
  return replayHistory(season, week);
}

/** Lead changes in a's odds: the favorite flipping past 55% the other way */
export function leadChanges(odds: number[]): number {
  let swings = 0;
  let side = 0;
  for (const p of odds) {
    const now = p > 0.55 ? 1 : p < 0.45 ? -1 : 0;
    if (now && side && now !== side) swings++;
    if (now) side = now;
  }
  return swings;
}

/** The play that moved this matchup's odds most */
export function biggestSwing(h: WinHistoryMatchup, nameOf: (rosterId: number) => string): ShareSwing | null {
  const best = (h.events ?? [])
    .filter((e) => e.desc)
    .reduce<PlayEvent | null>((top, e) => (!top || Math.abs(e.after - e.before) > Math.abs(top.after - top.before) ? e : top), null);
  if (!best || Math.abs(best.after - best.before) < 0.01) return null;
  const forA = best.after >= best.before;
  return {
    desc: shortDesc(best.desc!),
    players: best.players.map((p) => p.name),
    team: nameOf(forA ? h.a : h.b),
    from: forA ? best.before : 1 - best.before,
    to: forA ? best.after : 1 - best.after,
  };
}

function team(data: LeagueData, rosterId: number, score: number, projected: number | null): ShareTeam {
  const { name, username } = getTeamName(rosterId, data);
  return { rosterId, name, username, avatarUrl: teamAvatarUrl(data, rosterId), score, projected };
}

/** The week's matchups as cards, in matchup order (null for a week that hasn't started) */
async function weekGames(
  data: LeagueData,
  origin: string,
  season: string,
  week: number,
  withProjections = false
): Promise<{ status: 'final' | 'live'; games: ShareMatchup[]; history: WinHistory | null } | null> {
  const sleeper = data.matchups[week];
  if (!sleeper?.length) return null;
  const status = week <= data.lastScoredWeek ? 'final' : 'live';
  // Nothing scored yet: no card to make
  if (status === 'live' && !sleeper.some((m) => (m.points ?? 0) > 0)) return null;
  // A week in progress: the odds and scores right now, as the Live tab has them (the last save can
  // be hours old between games)
  // A finished week's projections (every player's: a big download, so only for a picture)
  const [history, now, pregame] = await Promise.all([
    winHistory(origin, season, week),
    status === 'live' ? liveOddsNow(data.league, week).catch(() => null) : Promise.resolve(null),
    status === 'final' && withProjections ? weekProjections(season, week).catch(() => null) : Promise.resolve(null),
  ]);
  const pregameTotal = (m: SleeperMatchup) =>
    pregame ? Math.round((m.starters ?? []).reduce((t, id) => t + (pregame[id]?.points ?? 0), 0) * 10) / 10 : null;
  const pairs = new Map<number, SleeperMatchup[]>();
  for (const m of sleeper) if (m.matchup_id != null) pairs.set(m.matchup_id, [...(pairs.get(m.matchup_id) ?? []), m]);
  const nameOf = (rosterId: number) => getTeamName(rosterId, data).name.trim();
  const games: ShareMatchup[] = [];
  for (const [matchupId, pair] of [...pairs].sort((x, y) => x[0] - y[0])) {
    if (pair.length !== 2) continue;
    const h = history?.matchups.find((x) => x.matchupId === matchupId);
    // The win history's sides when there is one (its odds are a's)
    const [ma, mb] = h && h.a === pair[1].roster_id ? [pair[1], pair[0]] : pair;
    // Live: the scores and odds now, ending the saved line; final: Sleeper's official scores
    const o = now?.find((x) => x.matchupId === matchupId);
    const aNow = o && (o.a.rosterId === ma.roster_id
      ? { odds: o.aWinOdds, sa: o.a.score, sb: o.b.score, pa: o.a.projected, pb: o.b.projected }
      : { odds: 1 - o.aWinOdds, sa: o.b.score, sb: o.a.score, pa: o.b.projected, pb: o.a.projected });
    const last = h && status === 'live' ? h.scores[h.scores.length - 1] : null;
    const odds = [...(h?.odds ?? []), ...(aNow ? [aNow.odds] : [])];
    games.push({
      season,
      week,
      matchupId,
      status,
      a: team(data, ma.roster_id, aNow ? aNow.sa : last ? last[0] : ma.points ?? 0, aNow ? aNow.pa : pregameTotal(ma)),
      b: team(data, mb.roster_id, aNow ? aNow.sb : last ? last[1] : mb.points ?? 0, aNow ? aNow.pb : pregameTotal(mb)),
      odds: odds.length ? odds : null,
      swing: h ? biggestSwing(h, nameOf) : null,
      leadChanges: leadChanges(odds),
    });
  }
  return { status, games, history };
}

/** The roster a share link puts first (?me=, the sharer's team), or null */
export const firstSide = (me: string | null | undefined): number | null => (me && /^\d{1,2}$/.test(me) ? Number(me) : null);

/** The same matchup from b's side: teams swapped, odds as b's */
const flipped = (m: ShareMatchup): ShareMatchup => ({ ...m, a: m.b, b: m.a, odds: m.odds && m.odds.map((p) => 1 - p) });

/**
 * Who's on the left: the sharer's team when it's in the game (as the site puts "You" first),
 * otherwise the winner of a finished game, otherwise Sleeper's order (roster ID)
 */
export function oriented(m: ShareMatchup, first: number | null): ShareMatchup {
  if (first === m.b.rosterId) return flipped(m);
  if (first === m.a.rosterId) return m;
  return m.status === 'final' && m.b.score > m.a.score ? flipped(m) : m;
}

const validWeek = (season: string, week: number) => /^\d{4}$/.test(season) && Number.isInteger(week) && week >= 1 && week <= 18;

/** One matchup's card, with this roster first if it's in it (null if there's no such matchup or it hasn't started) */
export async function shareMatchup(origin: string, season: string, week: number, matchupId: number, first: number | null = null, withProjections = false): Promise<ShareMatchup | null> {
  if (!validWeek(season, week)) return null;
  const data = await loadLeagueData(season);
  if (!data) return null;
  const w = await weekGames(data, origin, season, week, withProjections);
  const m = w?.games.find((g) => g.matchupId === matchupId);
  return m ? oriented(m, first) : null;
}

/** A week's card (null for a week that hasn't started) */
export async function shareWeek(origin: string, season: string, week: number): Promise<ShareWeek | null> {
  if (!validWeek(season, week)) return null;
  const data = await loadLeagueData(season);
  if (!data) return null;
  const w = await weekGames(data, origin, season, week);
  if (!w) return null;
  const awards = w.status === 'final' ? weekAwards(getWeeklyMatchups(data)[week] ?? []) : [];
  const swing = w.games
    .filter((g) => g.swing)
    .reduce<ShareWeek['swing']>((top, g) => {
      const s = { ...g.swing!, matchup: `${g.a.name} vs ${g.b.name}` };
      return !top || s.to - s.from > top.to - top.from ? s : top;
    }, null);
  return { season, week, status: w.status, awards, swing, games: w.games };
}

/** How long a live card's picture address stays the same: a new one after that, so no one keeps an old copy */
const LIVE_IMAGE_SECONDS = 120;

/** A card picture's path, with a time bucket for a live one */
export function picturePath(base: string, status: 'final' | 'live', query: Record<string, string | number> = {}): string {
  const q = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
  if (status === 'live') q.set('t', String(Math.floor(Date.now() / 1000 / LIVE_IMAGE_SECONDS)));
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

/**
 * The site's own address for a share request. On Vercel it comes from Vercel's settings, never the
 * request: the server fetches from it and link previews show it, so a forged Host header mustn't
 * be able to point either somewhere else. Only local runs go by the request's host.
 */
export function originOf(headers: Headers): string {
  const deployed = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  if (deployed) return `https://${deployed}`;
  const host = headers.get('host') ?? 'tangy-football.vercel.app';
  const proto = host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https';
  return `${proto}://${host}`;
}
