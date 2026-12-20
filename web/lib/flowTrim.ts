/**
 * The stretch of a week's Game flow chart where a matchup was being played. The chart's samples
 * cover every NFL game's time, but a matchup's odds and scores only move while one of its starters
 * plays: before its first game, after its last, and on days none of them played, they're a flat
 * line. Those are cut, so a matchup played only on Sunday shows just Sunday. Copied in ffbrains
 * (web/lib/flowTrim.ts); keep the two alike.
 */

const ET_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Which of the samples to draw (indexes, in order): from the one before the first move (in that
 * move's day) to the last move, without days nothing moved. Every sample when nothing moved yet.
 */
export function playedSamples(times: number[], odds: number[], scores: Array<[number, number]>): number[] {
  const moved = times.map((_, i) => i > 0 && (Math.abs(odds[i] - odds[i - 1]) > 1e-9 || scores[i][0] !== scores[i - 1][0] || scores[i][1] !== scores[i - 1][1]));
  const first = moved.indexOf(true);
  if (first === -1) return times.map((_, i) => i);
  const last = moved.lastIndexOf(true);
  const day = times.map((t) => ET_DAY.format(t * 1000));
  const activeDays = new Set(day.filter((_, i) => moved[i]));
  const start = day[first - 1] === day[first] ? first - 1 : first;
  const kept: number[] = [];
  for (let i = start; i <= last; i++) if (activeDays.has(day[i])) kept.push(i);
  return kept;
}
