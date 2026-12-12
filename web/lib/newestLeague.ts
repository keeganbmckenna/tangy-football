/**
 * The league's newest season on Sleeper, found from any earlier one. When a commissioner renews a
 * league, Sleeper makes a new league (a new ID) whose previous_league_id points back. Nothing points
 * forward, so each season's renewal is found among its managers' leagues for the next season:
 * the owners' first (they renew it), then everyone else's.
 *
 * A renewal counts once its draft has started: until then it's an empty shell (Sleeper's
 * 'pre_draft'), and the season before is the one worth showing. The site, the build scripts
 * (web/scripts) and the Python scripts (scripts/current_league.py) all go by this, so the
 * configured ID only has to be some season of the league, and a new season needs no change.
 */

export interface LeagueLink {
  league_id: string;
  season: string;
  status?: string;
  previous_league_id?: string | null;
}

interface LeagueUser {
  user_id: string;
  is_owner?: boolean | null;
}

/** Sleeper's API, as each caller fetches it (cached on the site, plain in scripts) */
export interface NewestLeagueIo {
  league: (id: string) => Promise<LeagueLink | null>;
  users: (id: string) => Promise<LeagueUser[] | null>;
  /** A user's leagues for a season */
  userLeagues: (userId: string, season: string) => Promise<LeagueLink[] | null>;
}

/** A renewal still before its draft isn't shown yet */
export const started = (l: LeagueLink) => !!l.status && l.status !== 'pre_draft';

/** The renewal of a league for the next season, if there is one (whatever its status) */
export async function renewalOf(io: NewestLeagueIo, league: LeagueLink): Promise<LeagueLink | null> {
  const next = String(Number(league.season) + 1);
  const users = (await io.users(league.league_id)) ?? [];
  // Owners first: they renew the league, and one lookup usually finds it
  const order = [...users.filter((u) => u.is_owner), ...users.filter((u) => !u.is_owner)];
  for (const u of order) {
    const found = (await io.userLeagues(u.user_id, next))?.find((l) => l.previous_league_id === league.league_id);
    if (found) return found;
  }
  return null;
}

/** The newest started season's league ID, from `anchorId` (any season of the league) */
export async function newestLeagueId(io: NewestLeagueIo, anchorId: string, maxSeasons = 10): Promise<string> {
  let current = await io.league(anchorId);
  if (!current) return anchorId;
  for (let i = 0; i < maxSeasons; i++) {
    const next = await renewalOf(io, current);
    if (!next || !started(next)) break;
    current = next;
  }
  return current.league_id;
}

/** The same with plain fetches (the build scripts, outside Next): null for a 404, throws on any other failure */
export function plainNewestLeagueIo(baseUrl: string): NewestLeagueIo {
  const getJson = async <T,>(url: string): Promise<T | null> => {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Sleeper request failed (${res.status}): ${url}`);
    return (await res.json()) as T;
  };
  return {
    league: (id) => getJson(`${baseUrl}/league/${id}`),
    users: (id) => getJson(`${baseUrl}/league/${id}/users`),
    userLeagues: (userId, season) => getJson(`${baseUrl}/user/${userId}/leagues/nfl/${season}`),
  };
}
