'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { prefetchPlayer } from '@/lib/playerClient';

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
      // His page starts loading as the press begins, ahead of the click
      onPointerDown={() => prefetchPlayer(id)}
      onClick={(e) => {
        e.stopPropagation();
        open(id);
      }}
      className={`-my-1 max-w-full py-1 hover:underline ${className}`}
    >
      {children}
    </button>
  );
}
