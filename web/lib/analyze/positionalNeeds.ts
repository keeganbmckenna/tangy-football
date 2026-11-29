/**
 * Positional needs: whether a team has enough starter-caliber players at each position, and whether a
 * trade leaves a hole.
 *
 * A player is starter-caliber when he's at or above his position's replacement level: the measure of
 * the last player the whole league needs to fill its starting slots there (12 teams with 2 starting
 * QBs: the 24th-best rostered QB). A superflex slot counts as a QB slot, since that's who fills it.
 * Flex slots aren't counted: depth there shows as more starter-caliber players than required.
 *
 * Two horizons, measured differently:
 * - season: expected points per week the rest of this season (contenders, and redraft leagues);
 * - future: trade value (dynasty), which prices age and the seasons ahead (rebuilders).
 * Values and points are kept apart: a need is never a mix of the two.
 */

export const NEED_POSITIONS = ['QB', 'RB', 'WR', 'TE'] as const;
export type NeedPosition = (typeof NEED_POSITIONS)[number];
export type NeedHorizon = 'season' | 'future';

/** Starting slots each position must fill: its own slots, and the superflex as a QB slot */
export function requiredStarters(rosterPositions: string[]): Record<NeedPosition, number> {
  const out: Record<NeedPosition, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const slot of rosterPositions) {
    if ((NEED_POSITIONS as readonly string[]).includes(slot)) out[slot as NeedPosition]++;
    else if (slot === 'SUPER_FLEX') out.QB++;
  }
  return out;
}

/**
 * Each position's replacement level: the measure of the (teams x required)-th best rostered player
 * there. Positions nobody must start get none (null).
 */
export function replacementLevels(
  rosters: string[][],
  measure: (id: string) => number,
  position: (id: string) => string | undefined,
  required: Record<NeedPosition, number>
): Record<NeedPosition, number | null> {
  const teams = rosters.length;
  const out = { QB: null, RB: null, WR: null, TE: null } as Record<NeedPosition, number | null>;
  for (const pos of NEED_POSITIONS) {
    const n = teams * required[pos];
    if (!n) continue;
    const all = rosters
      .flat()
      .filter((id) => position(id) === pos)
      .map(measure)
      .sort((a, b) => b - a);
    out[pos] = all.length ? all[Math.min(n, all.length) - 1] : null;
  }
  return out;
}

export interface PositionNeed {
  position: NeedPosition;
  required: number;
  /** Starter-caliber players on the roster, best first */
  starters: string[];
}

/** A roster's starter-caliber players at each position it must start */
export function positionNeeds(
  roster: string[],
  measure: (id: string) => number,
  position: (id: string) => string | undefined,
  required: Record<NeedPosition, number>,
  levels: Record<NeedPosition, number | null>
): PositionNeed[] {
  return NEED_POSITIONS.filter((pos) => required[pos] > 0).map((pos) => {
    const level = levels[pos];
    const starters = roster
      .filter((id) => position(id) === pos && level !== null && measure(id) >= level && measure(id) > 0)
      .sort((a, b) => measure(b) - measure(a));
    return { position: pos, required: required[pos], starters };
  });
}

/** Positions short of starters after a move that weren't as short before it */
export function newHoles(before: PositionNeed[], after: PositionNeed[]): NeedPosition[] {
  return after
    .filter((a) => {
      const b = before.find((x) => x.position === a.position);
      return a.starters.length < a.required && (!b || a.starters.length < b.starters.length);
    })
    .map((a) => a.position);
}

/**
 * Needs for every roster in a league, on one horizon: the replacement levels once, then each roster's
 * needs (and any other roster's, e.g. after a trade)
 */
export function leagueNeeds(args: {
  rosters: Record<number, string[]>;
  rosterPositions: string[];
  measure: (id: string) => number;
  position: (id: string) => string | undefined;
}) {
  const required = requiredStarters(args.rosterPositions);
  const levels = replacementLevels(Object.values(args.rosters), args.measure, args.position, required);
  const of = (roster: string[]) => positionNeeds(roster, args.measure, args.position, required, levels);
  return { required, levels, of };
}
