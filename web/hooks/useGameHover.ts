'use client';

import { useState } from 'react';
import type { WeekMatchup } from '@/lib/types';

/**
 * A week-by-team table's hovered game: the cell under the pointer (or keyboard focus) and its
 * opponent's cell that week, so both sides of the game light up in the same column
 */
export function useGameHover(matchups: Record<number, WeekMatchup[]> | undefined) {
  const [hover, setHover] = useState<{ week: number; ids: number[] } | null>(null);
  const opponent = (week: number, rosterId: number) => {
    const m = matchups?.[week]?.find((x) => x.team1.rosterId === rosterId || x.team2.rosterId === rosterId);
    return m ? (m.team1.rosterId === rosterId ? m.team2.rosterId : m.team1.rosterId) : undefined;
  };
  const on = (week: number, rosterId: number) => {
    const other = opponent(week, rosterId);
    setHover({ week, ids: other === undefined ? [rosterId] : [rosterId, other] });
  };
  const off = () => setHover(null);
  return {
    /** Pointer and focus handlers for a cell's button */
    handlers: (week: number, rosterId: number) => ({
      onMouseEnter: () => on(week, rosterId),
      onMouseLeave: off,
      onFocus: () => on(week, rosterId),
      onBlur: off,
    }),
    /** Whether a cell is one side of the hovered game */
    lit: (week: number, rosterId: number) => !!hover && hover.week === week && hover.ids.includes(rosterId),
  };
}

/** The ring on both cells of the hovered game */
export const LIT_CELL = 'outline outline-2 -outline-offset-2 outline-[var(--foreground)]';
