'use client';

import { createContext, useContext } from 'react';

/** A game to open: a season's week and one of its teams (a manager's user ID, or a roster in the season shown) */
export interface GameRef {
  /** Default: the season being shown */
  season?: string;
  week: number;
  userId?: string;
  rosterId?: number;
  /** The other manager, for postseason games (Sleeper gives them no matchup ID) */
  opponent?: string;
  /** In the dialog's title, e.g. "Final" */
  label?: string;
}

/**
 * Opens a game's lineups from anywhere (a score in a table, a record, a final), in place: another
 * season's games load that season quietly first. The app provides it; without it (or for a game
 * it can't open), nothing.
 */
export const GameLinkContext = createContext<((game: GameRef) => void) | null>(null);

export const useGameLink = () => useContext(GameLinkContext);
