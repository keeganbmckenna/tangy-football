/**
 * What Each Team Needs, during the week being played: a sentence on the team's own game this week
 * for its win-out lines (they need this one too), from its live win chance. Null when its game this
 * week isn't being played or is already decided (the exact scenarios count finished games).
 */
import { formatOdds } from './playoffOdds';

/** Under this live win chance a team is "losing", over 1 - this "on track" */
export const LOSING = 0.15;

export function thisWeekLine(p: number | null): { tone: 'good' | 'neutral' | 'bad'; text: string } | null {
  if (p === null || p <= 0 || p >= 1) return null;
  if (p < LOSING) return { tone: 'bad', text: `But they’re losing this week’s game, only ${formatOdds(p)} to win it, so it’s slipping away.` };
  if (p > 1 - LOSING) return { tone: 'good', text: `They’re on track this week: ${formatOdds(p)} to win.` };
  return { tone: 'neutral', text: `This week’s game could go either way: ${formatOdds(p)} to win.` };
}
