import type { LeagueData } from '@/lib/types';
import type { GameRef } from '@/hooks/useGameLink';
import type { LineupGame } from '@/components/useMatchupLineups';
import { getTeamName } from '@/lib/analyze/teamIdentity';

/** A game named by week and team (and opponent, for the postseason) as the lineups dialog takes it, from its season's data */
export function lineupGame(data: LeagueData, ref: GameRef): LineupGame | null {
  const rosterOf = (userId: string | undefined) =>
    userId === undefined ? undefined : Number(Object.entries(data.rosterToUserMap).find(([, u]) => u === userId)?.[0]);
  const rid = ref.rosterId ?? rosterOf(ref.userId);
  const games = data.matchups[ref.week] ?? [];
  const mine = games.find((m) => m.roster_id === rid);
  if (!mine) return null;
  const opponent = rosterOf(ref.opponent);
  const them =
    opponent !== undefined
      ? games.find((m) => m.roster_id === opponent)
      : mine.matchup_id != null
        ? games.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== mine.roster_id)
        : undefined;
  if (!them) return null;
  const side = (m: typeof mine) => ({ rosterId: m.roster_id, name: getTeamName(m.roster_id, data).name, points: m.points ?? 0 });
  return {
    week: ref.week,
    a: side(mine),
    b: side(them),
    ...(ref.label ? { label: ref.label } : {}),
    // A share link names a regular-season matchup
    ...(opponent === undefined && mine.matchup_id != null ? { matchupId: mine.matchup_id } : {}),
  };
}
