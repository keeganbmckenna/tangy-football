'use client';

import { createContext, useContext, type ReactNode } from 'react';

/**
 * A player's name anywhere in the site opens his page (components/PlayerSheet.tsx). The app
 * provides the opener; without it (or for a player with no ID), plain text.
 */
export const PlayerLinkContext = createContext<((playerId: string) => void) | null>(null);

export function PlayerLink({ id, children, className = '' }: { id: string | null | undefined; children: ReactNode; className?: string }) {
  const open = useContext(PlayerLinkContext);
  if (!open || !id) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        open(id);
      }}
      className={`max-w-full hover:underline ${className}`}
    >
      {children}
    </button>
  );
}
