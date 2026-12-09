'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * A dialog that the back button (or a phone's back gesture) closes, instead of leaving the page:
 * opening it adds a history entry, and closing it any other way (✕, Escape, the backdrop) takes
 * that entry off again. The app's own back/forward handling skips these (backToCloseActive).
 */

let open = 0;
let skip = 0;
/** The open dialogs' markers, oldest first: a dialog opened over another is on top */
const stack: string[] = [];

/** Whether a back press is a dialog's (the app's popstate handler leaves it alone) */
export function backToCloseActive(): boolean {
  if (skip > 0) {
    skip--;
    return true;
  }
  return open > 0;
}

/**
 * Returns whether this dialog is the top one (only it should answer Escape). A dialog opened over
 * another (a player's page over a matchup's lineups) closes on its own: back, ✕ or Escape close
 * the top one, and the one under it stays open.
 */
export function useBackToClose(onClose: () => void): () => boolean {
  const close = useRef(onClose);
  const mine = useRef('');
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const marker = Math.random().toString(36).slice(2);
    mine.current = marker;
    stack.push(marker);
    open++;
    window.history.pushState({ ...(window.history.state ?? {}), dialog: marker }, '');
    let closedByBack = false;
    const onPop = () => {
      // Back to this dialog's own entry: the one over it closed, this one stays
      if (window.history.state?.dialog === marker) return;
      closedByBack = true;
      close.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      stack.splice(stack.indexOf(marker), 1);
      open--;
      // Closed some other way: take its entry off (that back press isn't the app's to handle)
      if (!closedByBack && window.history.state?.dialog === marker) {
        skip++;
        window.history.back();
      }
    };
  }, []);
  return useCallback(() => stack[stack.length - 1] === mine.current, []);
}
