/**
 * A season's league data from Sleeper (the shape /api/league returns): the league, users,
 * rosters, every week's matchups so far and the playoff brackets. Shared by /api/league and the
 * link previews (lib/sharePreview.ts), which build their cards on the server.
 */

import { withScoreEdits } from '@/lib/scoreEdits';
import { SLEEPER_CONFIG, CACHE_CONFIG, cacheFor, FRESH_TAG } from '@/lib/config';
import { buildLeagueChain, rostersUrl } from '@/lib/sleeper';
import type { LeagueData, SleeperUser, SleeperRoster, SleeperMatchup, SleeperBracketMatchup } from '@/lib/types';
import { currentLeagueId } from '@/lib/currentLeague';
import { pairByBrackets, settledSlots } from '@/lib/analyze/playoffRun';

/** The season's league data (the latest season without one), or null for a season the league didn't play */
export async function loadLeagueData(seasonParam?: string | null): Promise<LeagueData | null> {
  const { baseUrl, maxWeeks } = SLEEPER_CONFIG;
  const baseLeagueId = await currentLeagueId();
  const leagues = await buildLeagueChain(baseUrl, baseLeagueId);
  const availableSeasons = Array.from(new Set(leagues.map((league) => league.season)));
  const targetLeague = seasonParam
    ? leagues.find((league) => league.season === seasonParam)
    : leagues[0];

  if (!targetLeague) return null;

  const targetLeagueId = targetLeague.league_id;

  // Get current week or default to max configured weeks
  const currentWeek = targetLeague.settings?.leg || maxWeeks;
  // 0 until Sleeper scores week 1 (as everywhere else): week 1 in progress isn't a scored week
  const lastScoredWeek = targetLeague.settings?.last_scored_leg ?? 0;

  // Fetch all data in parallel with configured cache
  const isPlayoffs = (targetLeague.settings?.playoff_week_start ?? Infinity) <= currentWeek;
  const isLiveWeek = currentWeek > lastScoredWeek;
  const bracketRevalidate = (isPlayoffs && isLiveWeek)
    ? CACHE_CONFIG.currentWeek
    : CACHE_CONFIG.completedWeek;

  // Sleeper makes the brackets once the regular season is scored, sometimes before it sets the
  // league's bracket ids (2026: neither set going into the playoffs): from then on they're fetched
  // either way, and one that isn't there yet comes back empty
  const bracketsMade = lastScoredWeek >= (targetLeague.settings?.playoff_week_start || 15) - 1;
  const bracketFor = (kind: 'winners_bracket' | 'losers_bracket', id: string | null | undefined) =>
    id || bracketsMade
      ? fetch(`${baseUrl}/league/${targetLeagueId}/${kind}`, {
        next: { revalidate: bracketRevalidate, tags: [FRESH_TAG] },
      })
        .then(res => (res.ok ? res.json() as Promise<SleeperBracketMatchup[] | null> : null))
        .then(b => (id || b?.length ? b : null))
        .catch(() => null)
      : Promise.resolve(null);
  const winnersBracketPromise = bracketFor('winners_bracket', targetLeague.bracket_id);
  const losersBracketPromise = bracketFor('losers_bracket', targetLeague.loser_bracket_id);

  const [usersRes, rostersRes, winnersFetched, losersFetched] = await Promise.all([
    fetch(`${baseUrl}/league/${targetLeagueId}/users`, cacheFor(CACHE_CONFIG.leagueData)),
    fetch(rostersUrl(baseUrl, targetLeague), cacheFor(CACHE_CONFIG.leagueData)),
    winnersBracketPromise,
    losersBracketPromise,
  ]);

  const users: SleeperUser[] = await usersRes.json();
  const rosters: SleeperRoster[] = await rostersRes.json();

  // Fetch matchups for all weeks
  const matchupPromises = [];
  for (let week = 1; week <= Math.min(currentWeek, maxWeeks); week++) {
    // Don't cache the current week's matchups - update in near real-time
    // Cache completed weeks for one day
    // The latest scored week also clears on a refresh (stat corrections)
    const isCurrentWeek = week === currentWeek && week > lastScoredWeek;
    matchupPromises.push(
      fetch(`${baseUrl}/league/${targetLeagueId}/matchups/${week}`, {
        next: {
          revalidate: isCurrentWeek ? CACHE_CONFIG.currentWeek : CACHE_CONFIG.completedWeek,
          ...(week === lastScoredWeek ? { tags: [FRESH_TAG] } : {}),
        },
      }).then(res => res.json()).then(withScoreEdits)
    );
  }
  const matchupsArray = await Promise.all(matchupPromises);

  // Create user map
  const userMap = users.reduce((acc: Record<string, SleeperUser>, user) => {
    acc[user.user_id] = user;
    return acc;
  }, {});

  // Create roster to user map
  const rosterToUserMap = rosters.reduce((acc: Record<number, string>, roster) => {
    acc[roster.roster_id] = roster.owner_id;
    return acc;
  }, {});

  // Process matchups by week
  const matchupsByWeek: Record<number, SleeperMatchup[]> = {};
  const playoffStart = targetLeague.settings?.playoff_week_start ?? 15;
  const roundType = targetLeague.settings?.playoff_round_type ?? 0;
  // Bracket slots fed by games already scored, filled from their points while Sleeper hasn't
  // settled them (settledSlots); a toilet bowl (playoff_type 0) advances the lower score
  const points: Record<number, Map<number, number>> = {};
  matchupsArray.forEach((matchups: SleeperMatchup[], index) => {
    const week = index + 1;
    if (week >= playoffStart && week <= lastScoredWeek) points[week] = new Map(matchups.map((m) => [m.roster_id, m.points ?? 0]));
  });
  const toilet = (targetLeague.settings?.playoff_type ?? 0) === 0;
  const winnersBracket = winnersFetched && settledSlots(winnersFetched, playoffStart, roundType, points, false);
  const losersBracket = losersFetched && settledSlots(losersFetched, playoffStart, roundType, points, toilet);
  // Playoff weeks Sleeper hasn't paired yet (no bracket ids, or the week not started): paired by the brackets
  const unpaired = !targetLeague.bracket_id;
  matchupsArray.forEach((matchups: SleeperMatchup[], index) => {
    matchupsByWeek[index + 1] = unpaired || matchups.every((m) => m.matchup_id == null)
      ? pairByBrackets(matchups, index + 1, playoffStart, roundType, [winnersBracket, losersBracket])
      : matchups;
  });

  // Build division names from league metadata
  const divisionNames: Record<number, string> = {};
  if (targetLeague.metadata) {
    if (targetLeague.metadata.division_1) divisionNames[1] = targetLeague.metadata.division_1;
    if (targetLeague.metadata.division_2) divisionNames[2] = targetLeague.metadata.division_2;
    if (targetLeague.metadata.division_3) divisionNames[3] = targetLeague.metadata.division_3;
  }
  const divisionAvatars: Record<number, string> = {};
  for (const n of [1, 2, 3] as const) {
    const url = targetLeague.metadata?.[`division_${n}_avatar`];
    if (url) divisionAvatars[n] = url;
  }

  return {
    // A bracket found without its id counts as the league's (the toilet bowl, finishes, the Playoffs tab)
    league: {
      ...targetLeague,
      bracket_id: targetLeague.bracket_id || (winnersBracket ? 'unlisted' : targetLeague.bracket_id),
      loser_bracket_id: targetLeague.loser_bracket_id || (losersBracket ? 'unlisted' : targetLeague.loser_bracket_id),
    },
    users,
    rosters,
    matchups: matchupsByWeek,
    userMap,
    rosterToUserMap,
    lastScoredWeek,
    availableSeasons,
    divisionNames,
    divisionAvatars,
    winnersBracket,
    losersBracket,
  };
}
