/**
 * What Each Team Needs, during the week being played: a sentence on the team's own game this week
 * for its win-out lines (they need this one too), from its live win chance. Null when its game this
 * week isn't being played or is already decided (the exact scenarios count finished games).
 */
import { formatOdds, type PlayoffPath, type TeamPaths } from './playoffOdds';

/** Under this live win chance a team is "losing", over 1 - this "on track" */
export const LOSING = 0.15;

export function thisWeekLine(p: number | null): { tone: 'good' | 'neutral' | 'bad'; text: string } | null {
  if (p === null || p <= 0 || p >= 1) return null;
  if (p < LOSING) return { tone: 'bad', text: `But they’re losing this week’s game, only ${formatOdds(p)} to win it, so it’s slipping away.` };
  if (p > 1 - LOSING) return { tone: 'good', text: `They’re on track this week: ${formatOdds(p)} to win.` };
  return { tone: 'neutral', text: `This week’s game could go either way: ${formatOdds(p)} to win.` };
}

/**
 * The fewest wins that put a team in, in words: "Win this week" when its next game alone does it,
 * "Win 2 of their last 3" when any two do, "Win out" only when it takes them all. currentWeek: the
 * week being played (or next to be), for "this week"
 */
export function clinchText(sc: { gamesLeft?: number; clinchWins?: number | null; nextGameClinches?: number | null }, currentWeek: number): string {
  const n = sc.gamesLeft ?? 0;
  if (sc.nextGameClinches != null) {
    return sc.nextGameClinches === currentWeek ? 'Win this week and they’re in.' : `Win in week ${sc.nextGameClinches} and they’re in.`;
  }
  if (sc.clinchWins != null && sc.clinchWins < n) {
    return `Win ${sc.clinchWins === 1 ? 'any 1' : sc.clinchWins} of their last ${n} and they’re in.`;
  }
  return 'Win out and they’re in.';
}

/** A list read out: "a", "a and b", "a, b and c" */
function spoken(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A path's results read out: "beat Perceive Me (48%) and The Gibbys beat Casa A-Moore (55%)" */
function pathResults(path: PlayoffPath, id: number, name: (id: number) => string): string {
  const weeks = new Set(path.results.map((r) => r.week)).size > 1;
  return spoken(
    path.results.map((r) => {
      const when = `${weeks ? `week ${r.week}, ` : ''}${formatOdds(r.chance)}`;
      return r.winner === id ? `beat ${name(r.loser)} (${when})` : `${name(r.winner)} beat${name(r.winner).endsWith('s') ? '' : 's'} ${name(r.loser)} (${when})`;
    })
  );
}

/**
 * "What each team needs": the likeliest way in, spelled out (likeliestPaths), for a team that
 * doesn't control its own fate or whose likeliest way runs through other games. The points
 * version first when it's likelier, then the sure one. pointsFor: each team's points for now.
 */
export function pathLines(
  paths: TeamPaths | undefined,
  id: number,
  name: (id: number) => string,
  pointsFor: (id: number) => number,
  winOutAndIn: boolean
): string[] {
  if (!paths) return [];
  const lines: string[] = [];
  const { certain, onPoints } = paths;
  // Its own wins alone, when winning out already gets it in: the clinch line says that
  const ownOnly = (p: PlayoffPath) => p.results.every((r) => r.winner === id);
  const worthIt = (chance: number) => chance >= 0.005;
  if (onPoints && onPoints.pointsRivals.length <= 2 && worthIt(onPoints.chance * onPoints.pointsChance)) {
    const rivals = onPoints.pointsRivals.map((j) => {
      const gap = pointsFor(id) - pointsFor(j);
      return `${name(j)} (${gap >= 0 ? 'up' : 'down'} ${Math.abs(gap).toFixed(1)} now)`;
    });
    lines.push(
      `Likeliest way in, about ${formatOdds(onPoints.chance * onPoints.pointsChance)}: ${pathResults(onPoints, id, name)}, then finish ahead of ${spoken(rivals)} on points.`
    );
  }
  if (certain && worthIt(certain.chance) && !(winOutAndIn && ownOnly(certain))) {
    lines.push(`${lines.length ? 'Without needing points' : 'Likeliest way in'}, ${formatOdds(certain.chance)}: ${pathResults(certain, id, name)}.`);
  }
  return lines;
}
