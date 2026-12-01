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

/** One result: "beat Perceive Me (48%)" or "The Gibbys beat Casa A-Moore (55%)" */
function resultText(r: PlayoffPath['results'][number], id: number, name: (id: number) => string, week: boolean): string {
  const when = `${week ? `week ${r.week}, ` : ''}${formatOdds(r.chance)}`;
  return r.winner === id ? `beat ${name(r.loser)} (${when})` : `${name(r.winner)} beat${name(r.winner).endsWith('s') ? '' : 's'} ${name(r.loser)} (${when})`;
}

/** Up to this many results read as one sentence; more as a list by week */
const INLINE_RESULTS = 3;

/** A path line: a sentence, or a lead-in with the results listed by week and what comes after */
export interface PathLine {
  text: string;
  steps?: { week: number; results: string[] }[];
  after?: string;
  /** Under it all: the teams it might end level with, listed when there are too many for a sentence */
  rivals?: string[];
}

/** A chance that's only roughly known: "about 34%", "under 0.1%" */
const about = (p: number) => (p < 0.001 ? 'under 0.1%' : `about ${formatOdds(p)}`);

/**
 * "What each team needs": the likeliest way in, spelled out (likeliestPaths), for a team that
 * doesn't control its own fate or whose likeliest way runs through other games, long shots
 * included. The points version first when it's likelier (or the only way), then the sure one.
 * pointsFor: each team's points for now.
 */
export function pathLines(
  paths: TeamPaths | undefined,
  id: number,
  name: (id: number) => string,
  pointsFor: (id: number) => number,
  winOutAndIn: boolean
): PathLine[] {
  if (!paths) return [];
  const lines: PathLine[] = [];
  const { certain, onPoints } = paths;
  // A path's results: in the sentence, or as a list by week (its own game first each week)
  const line = (lead: string, path: PlayoffPath, then: string | null, rivals?: string[]): PathLine => {
    const weeks = [...new Set(path.results.map((r) => r.week))].sort((a, b) => a - b);
    // A list of rivals follows a colon; a sentence ends
    const end = rivals ? ':' : '.';
    if (path.results.length <= INLINE_RESULTS) {
      const results = spoken(path.results.map((r) => resultText(r, id, name, weeks.length > 1)));
      return { text: `${lead}: ${results ? `${results}${then ? `, then ${then}` : ''}` : (then ?? '')}${end}`, rivals };
    }
    const steps = weeks.map((week) => ({ week, results: path.results.filter((r) => r.week === week).map((r) => resultText(r, id, name, false)) }));
    return { text: `${lead}, all of:`, steps, after: then ? `Then ${then}${end}` : undefined, rivals };
  };
  // Its own wins alone, when winning out already gets it in: the clinch line says that
  const ownOnly = (p: PlayoffPath) => p.results.every((r) => r.winner === id);
  if (onPoints) {
    const gap = (j: number) => pointsFor(id) - pointsFor(j);
    const level = onPoints.pointsRivals;
    const behind = level.filter((j) => gap(j) < 0).length;
    const gapText = (j: number) => `${gap(j) >= 0 ? 'up' : 'down'} ${Math.abs(gap(j)).toFixed(1)} now`;
    // Who it ends level with depends on the other games: a tie it might get, not one it will
    const then =
      level.length === 1
        ? `beat ${name(level[0])} on points if they end level (${gapText(level[0])})`
        : level.length <= 3
          ? `beat whichever of ${spoken(level.map((j) => `${name(j)} (${gapText(j)})`))} they end level with on points`
          : `beat whichever of these they end level with on points (${behind === 0 ? 'ahead of all of them now' : behind === level.length ? 'behind all of them now' : `behind ${behind} of the ${level.length} now`})`;
    // Too many for the sentence: listed, closest on points first
    const rivals = level.length > 3 ? [...level].sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b))).map((j) => `${name(j)} (${gapText(j)})`) : undefined;
    const lead = `${certain ? 'Likeliest way in' : 'Only ways in go through points; the likeliest'}, ${about(onPoints.chance * onPoints.pointsChance)}`;
    lines.push(line(lead, onPoints, then, rivals));
  }
  if (certain && !(winOutAndIn && ownOnly(certain))) {
    lines.push(line(`${onPoints ? 'Without needing points' : 'Likeliest way in'}, ${formatOdds(certain.chance)}`, certain, null));
  }
  return lines;
}
