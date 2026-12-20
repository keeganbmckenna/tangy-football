import { useEffect } from 'react';

let locks = 0;
let saved = '';

/**
 * The page behind a dialog doesn't scroll while it's open. Set on <html>, not <body>: body's
 * overflow only reaches the page while html's is visible, and globals.css clips html sideways, so
 * a lock on body did nothing (2026-12-20: scrolling past a matchup's end scrolled the Live tab).
 * Counted, so a dialog opened over another doesn't unlock the page when it closes.
 */
export function useScrollLock() {
  useEffect(() => {
    const html = document.documentElement;
    if (locks++ === 0) {
      saved = html.style.overflow;
      html.style.overflow = 'hidden';
    }
    return () => {
      if (--locks === 0) html.style.overflow = saved;
    };
  }, []);
}
