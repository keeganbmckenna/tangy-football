import type { TeamStats, WeekMatchup } from '../types';
import type { ScheduleLuckTeam } from './scheduleLuck';

/** One week of a made-up schedule: who the team plays (null on a bye week) and how it went */
export interface ScheduleGame {
  week: number;
  opponent: string | null;
  points: number;
  against: number | null;
  result: 'W' | 'L' | 'T' | null;
}

export interface ExtremeSchedule {
  wins: number;
  losses: number;
  ties: number;
  games: ScheduleGame[];
  /** The team's division mates in this schedule, for a league scheduled division-first (scheduleDivisionSize) */
  division: string[] | null;
}

/**
 * Minimum-cost assignment of rows to columns of a square matrix (the Hungarian algorithm):
 * assignment[row] is the column. O(n^3), exact.
 */
export function assign(cost: number[][]): number[] {
  const n = cost.length;
  const u = new Array(n + 1).fill(0);
  const v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0);
  const way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const out = new Array(n).fill(0);
  for (let j = 1; j <= n; j++) if (p[j]) out[p[j] - 1] = j - 1;
  return out;
}

const resultOf = (points: number, against: number): 'W' | 'L' | 'T' => (points > against ? 'W' : points < against ? 'L' : 'T');

/**
 * The best and worst schedules a team could have drawn with its real weekly scores, among the ones the
 * schedule-luck simulation draws (Sleeper's own way, ffbrains research/sleeper/RULES.md): a round robin where week
 * w is against the opponent of week w - (teams - 1), so the first weeks repeat at the end, plus a bye
 * week each round with an odd number of teams. A team's schedule is any order of its opponents over those
 * slots, so the extremes are an assignment of opponents to slots, solved exactly.
 *
 * divisionSize: in a league scheduled division-first, the team's division mates are the opponents of its
 * first divisionSize - 1 slots (any opponents can be, so the division doesn't change the extremes).
 */
export function extremeSchedules(
  teams: ScheduleLuckTeam[],
  username: string,
  maxWeek?: number,
  divisionSize: number | null = null
): { best: ExtremeSchedule; worst: ExtremeSchedule } | null {
  const me = teams.find((t) => t.username === username);
  if (!me || teams.length < 2) return null;
  const totalWeeks = teams[0]?.weeklyScores.length ?? 0;
  const weeks = maxWeek !== undefined ? Math.min(maxWeek, totalWeeks) : totalWeeks;
  if (weeks === 0) return null;
  const others: (ScheduleLuckTeam | null)[] = teams.filter((t) => t !== me);
  // An odd number of teams: a bye stands in as one more opponent
  if (teams.length % 2) others.push(null);
  const slots = others.length;
  const slotWeeks = Array.from({ length: slots }, (_, s) => Array.from({ length: weeks }, (_, i) => i + 1).filter((w) => (w - 1) % slots === s));
  const score = (t: ScheduleLuckTeam, w: number) => t.weeklyScores[w - 1] ?? 0;
  const winsIn = (s: number, o: ScheduleLuckTeam | null) =>
    o ? slotWeeks[s].reduce((sum, w) => sum + (score(me, w) > score(o, w) ? 1 : score(me, w) === score(o, w) ? 0.5 : 0), 0) : 0;
  const wins = slotWeeks.map((_, s) => others.map((o) => winsIn(s, o)));

  const build = (order: number[]): ExtremeSchedule => {
    const games: ScheduleGame[] = [];
    for (let w = 1; w <= weeks; w++) {
      const o = others[order[(w - 1) % slots]];
      const points = score(me, w);
      games.push(o ? { week: w, opponent: o.username, points, against: score(o, w), result: resultOf(points, score(o, w)) } : { week: w, opponent: null, points, against: null, result: null });
    }
    const count = (r: ScheduleGame['result']) => games.filter((g) => g.result === r).length;
    const division =
      divisionSize && divisionSize > 1
        ? order.slice(0, divisionSize - 1).map((i) => others[i]?.username).filter((u): u is string => !!u)
        : null;
    return { wins: count('W') + count('T') / 2, losses: count('L'), ties: count('T'), games, division };
  };
  return {
    best: build(assign(wins.map((row) => row.map((x) => -x)))),
    worst: build(assign(wins)),
  };
}

/**
 * The division size when the league's real schedule is division-first, as Sleeper makes it (12-team,
 * 3-division leagues of 2025: 539 of 599): equal divisions, and every team's first (size - 1) games
 * against its own division. Null otherwise (no divisions, or a schedule set some other way).
 */
export function scheduleDivisionSize(teams: TeamStats[], matchups: Record<number, WeekMatchup[]>): number | null {
  const division = new Map(teams.map((t) => [t.rosterId, t.division ?? 0]));
  const sizes = new Map<number, number>();
  for (const d of division.values()) sizes.set(d, (sizes.get(d) ?? 0) + 1);
  if (sizes.size < 2 || sizes.has(0)) return null;
  const size = [...sizes.values()][0];
  if (size < 2 || [...sizes.values()].some((s) => s !== size)) return null;
  for (let w = 1; w < size; w++) {
    const week = matchups[w];
    if (!week?.length) return null;
    const played = new Set<number>();
    for (const m of week) {
      if (!m.team2) continue;
      if (division.get(m.team1.rosterId) !== division.get(m.team2.rosterId)) return null;
      played.add(m.team1.rosterId).add(m.team2.rosterId);
    }
    if (played.size !== teams.length) return null;
  }
  return size;
}
