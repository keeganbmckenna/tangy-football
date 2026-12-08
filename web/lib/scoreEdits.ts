/**
 * Commissioner score edits. A commissioner can set a matchup's score by hand; Sleeper then sends
 * it as custom_points next to the computed points, and its records and points for count the edited
 * score (ffbrains research/sleeper/RULES.md). Every matchup this site reads goes through
 * withScoreEdits, so results, standings and odds use the edited score, while the lineup's own
 * points stay in points_original for the views that show the difference.
 */

import type { SleeperMatchup } from '@/lib/types';

/** A matchup with its edit applied: custom_points replaces points, which is kept as points_original */
export function withScoreEdit<T extends Pick<SleeperMatchup, 'points'> & { custom_points?: number | null }>(m: T): T {
  if (!m || typeof m.custom_points !== 'number') return m;
  // Sleeper sends it as a 32-bit float (108.0800018), and sometimes equal to the lineup's score
  const edited = Math.round(m.custom_points * 100) / 100;
  return edited === Math.round((m.points ?? 0) * 100) / 100 ? m : { ...m, points: edited, points_original: m.points ?? 0 };
}

/** A week's matchups with commissioner edits applied (anything else passes through) */
export function withScoreEdits<T>(matchups: T): T {
  return (Array.isArray(matchups) ? matchups.map(withScoreEdit) : matchups) as T;
}

/** The same, for a fetched URL's JSON: only a week's matchups are touched */
export const scoreEditsFor = <T,>(url: string, data: T): T => (/\/matchups\/\d+(\?|$)/.test(url) ? withScoreEdits(data) : data);

/** How much the commissioner's edit moved a team's score (0 without one) */
export const scoreEdit = (m: Pick<SleeperMatchup, 'points' | 'points_original'> | undefined): number =>
  m?.points_original === undefined ? 0 : Math.round(((m.points ?? 0) - m.points_original) * 100) / 100;
