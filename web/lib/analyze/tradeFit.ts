/**
 * What the Trade Analyzer shows beside each roster: how strong each team's lineup is and where it's
 * short, each player's role on his own team, and how he'd fit the other team (would he start for
 * them, and over whom). Everything is on expected points per remaining week, the odds model's
 * player value; a rebuilding dynasty team is also read on trade value (the seasons ahead).
 *
 * The same file in tangy-football and ffbrains.
 */
import { bestLineup, type LineupSlot } from './playoffOdds';
import { leagueNeeds, NEED_POSITIONS, type NeedPosition } from './positionalNeeds';

export interface FitPlayer {
  name: string;
  position: string;
  expectedPerWeek: number;
  value: number | null;
  injury: string | null;
  yearsExp?: number | null;
}

/** Where a player stands on his own team */
export type Role =
  /** In the best lineup, at or above the league's starter level for his position */
  | 'starter'
  /** In the best lineup but under the league's starter level: a spot the team could upgrade */
  | 'weak'
  /** On the bench but starter-caliber: depth another team could use */
  | 'bench-starter'
  | 'bench';

export interface Fit {
  /** Short tag, e.g. "starts over C. Williams (+3.4)" */
  label: string;
  /** The longer reason, for a tooltip */
  detail: string;
  /** Whether the other team has a use for him (the row stays bright) */
  useful: boolean;
}

export interface TeamOutlook {
  /** Best lineup's expected points per remaining week */
  perWeek: number;
  /** Share of the league's best lineup */
  share: number;
  /** Lineup rank in the league (1 = best) */
  rank: number;
  teams: number;
  /** Positions short of starter-caliber players, on the horizon the team is read on */
  needs: NeedPosition[];
}

/** Gains smaller than this (points a week) aren't called a start */
export const START_GAIN = 0.5;

/** "Caleb Williams" -> "C. Williams"; defenses and one-word names as they are */
export const shortName = (name: string) => {
  const parts = name.split(' ');
  return parts.length < 2 ? name : `${parts[0][0]}. ${parts.slice(1).join(' ')}`;
};

/** Age in years (one decimal) on a date, from a YYYY-MM-DD birth date */
export function ageOn(birthDate: string | null | undefined, now = new Date()): number | null {
  if (!birthDate) return null;
  const born = new Date(`${birthDate}T00:00:00Z`);
  if (Number.isNaN(born.getTime())) return null;
  return Math.floor(((now.getTime() - born.getTime()) / (365.25 * 86400000)) * 10) / 10;
}

/**
 * The fit context for a league: rosters (players each team can start this season), lineup slots and
 * player info. future (dynasty): every roster read on trade value instead, for rebuilding teams.
 */
export function tradeFitContext(args: {
  rosters: Record<number, string[]>;
  rosterPositions: string[];
  players: Record<string, FitPlayer>;
  future?: { rosters: Record<number, string[]>; rebuilding: (rosterId: number) => boolean } | null;
}) {
  const { rosters, rosterPositions, players } = args;
  const points = (id: string) => players[id]?.expectedPerWeek ?? 0;
  const position = (id: string) => players[id]?.position;
  const projections = (ids: string[]) =>
    Object.fromEntries(ids.filter((id) => players[id]).map((id) => [id, { position: players[id].position, points: points(id) }]));
  const lineup = (ids: string[]) => bestLineup(ids, projections(ids), rosterPositions);
  const season = leagueNeeds({ rosters, rosterPositions, measure: points, position });
  const future = args.future
    ? leagueNeeds({ rosters: args.future.rosters, rosterPositions, measure: (id) => players[id]?.value ?? 0, position })
    : null;

  const lineups = new Map<number, { total: number; starters: LineupSlot[] }>();
  const lineupOf = (id: number) => {
    let l = lineups.get(id);
    if (!l) lineups.set(id, (l = lineup(rosters[id] ?? [])));
    return l;
  };
  const totals = Object.keys(rosters).map((id) => lineupOf(Number(id)).total);
  const best = Math.max(0, ...totals);
  const rebuilding = (id: number) => !!(future && args.future?.rebuilding(id));
  const short = (id: number) => {
    const needs = rebuilding(id) ? future!.of(args.future!.rosters[id] ?? []) : season.of(rosters[id] ?? []);
    return needs.filter((n) => n.starters.length < n.required).map((n) => n.position);
  };

  /** A team's lineup strength and needs */
  const outlook = (id: number): TeamOutlook => {
    const perWeek = lineupOf(id).total;
    return {
      perWeek,
      share: best > 0 ? perWeek / best : 0,
      rank: 1 + totals.filter((t) => t > perWeek + 1e-9).length,
      teams: totals.length,
      needs: short(id),
    };
  };

  /** Each player's role on his own team (players he can't start this season count as bench) */
  const roles = (id: number, roster: string[]): Record<string, Role> => {
    const starters = new Set(lineupOf(id).starters.map((s) => s.playerId));
    return Object.fromEntries(
      roster.map((p) => {
        const pos = position(p) as NeedPosition | undefined;
        const level = pos && (NEED_POSITIONS as readonly string[]).includes(pos) ? season.levels[pos] : null;
        const caliber = level === null || (points(p) >= level && points(p) > 0);
        const role: Role = starters.has(p) ? (caliber ? 'starter' : 'weak') : level !== null && caliber ? 'bench-starter' : 'bench';
        return [p, role];
      })
    );
  };

  /** How a player would fit another team: would he start for them, fill a need, or sit */
  const fit = (p: string, them: number): Fit | null => {
    const info = players[p];
    if (!info) return null;
    const roster = (rosters[them] ?? []).filter((x) => x !== p);
    const base = lineupOf(them);
    const pos = info.position as NeedPosition;
    // A rebuilding team: the seasons ahead first (a starter-caliber player by trade value where it's short)
    if (rebuilding(them) && future && (NEED_POSITIONS as readonly string[]).includes(pos)) {
      const level = future.levels[pos];
      const need = future.of(args.future!.rosters[them] ?? []).find((n) => n.position === pos);
      if (level !== null && (info.value ?? 0) >= level && need && need.starters.length < need.required) {
        return { label: `fills their future ${pos}`, detail: `Starter-caliber by trade value at ${pos}, where their rebuild is short`, useful: true };
      }
    }
    const withHim = lineup([...roster, p]);
    const gain = withHim.total - base.total;
    if (gain >= START_GAIN) {
      // Who he'd replace, named only at his own position: through flex slots the player who drops
      // out of the lineup can be at another one, which reads wrong
      const now = new Set(withHim.starters.map((s) => s.playerId));
      const out = base.starters.find((s) => !now.has(s.playerId) && position(s.playerId) === info.position);
      const outName = out ? players[out.playerId]?.name ?? null : null;
      return {
        label: outName ? `starts over ${shortName(outName)} (+${gain.toFixed(1)})` : `starts for them (+${gain.toFixed(1)})`,
        detail: `Would start for them${outName ? ` in place of ${outName}` : ''}: +${gain.toFixed(1)} expected points a week`,
        useful: true,
      };
    }
    if (info.expectedPerWeek < START_GAIN && info.injury) {
      return { label: 'no help this season', detail: `${info.injury}: not expected to score this season`, useful: rebuilding(them) };
    }
    // Depth: starter-caliber, and better than anyone on their bench at his position
    const level = (NEED_POSITIONS as readonly string[]).includes(pos) ? season.levels[pos] : null;
    const starting = new Set(base.starters.map((s) => s.playerId));
    const bench = roster.filter((x) => position(x) === info.position && !starting.has(x)).map(points);
    if (level !== null && points(p) >= level && points(p) > Math.max(0, ...bench)) {
      return { label: 'depth for them', detail: `Starter-caliber, better than anyone on their bench at ${info.position}`, useful: true };
    }
    return { label: 'no spot in their lineup', detail: `Wouldn't start for them, or beat their ${info.position} depth`, useful: false };
  };

  return { outlook, roles, fit };
}
