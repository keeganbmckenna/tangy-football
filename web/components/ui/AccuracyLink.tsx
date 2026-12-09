'use client';

import type { MouseEvent } from 'react';

// Apart from the Odds Accuracy card itself, so the tabs that link to it (and the app, which
// listens for the event) don't load the card's code

/** The address of this card: shareable, and what the links to it use */
export const ACCURACY_LINK = '?tab=postseason&section=accuracy';
/** Asks the app to switch to the Playoffs tab and open this card (components/App.tsx listens) */
export const OPEN_ACCURACY_EVENT = 'tangy:open-accuracy';

/** "How accurate?": opens this card in place (a real link, so it can be shared or opened in a new tab) */
export function AccuracyLink({ className = '' }: { className?: string }) {
  const open = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    window.dispatchEvent(new Event(OPEN_ACCURACY_EVENT));
  };
  return (
    <a href={ACCURACY_LINK} onClick={open} className={`text-[var(--accent)] hover:underline ${className}`}>
      How accurate are these odds?
    </a>
  );
}
