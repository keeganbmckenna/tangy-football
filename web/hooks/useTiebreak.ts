'use client';

import { useSyncExternalStore } from 'react';
import { divisionRecordTiebreak, type Tiebreak } from '@/lib/config';

/**
 * How this viewer has ties on record broken (the settings menu): the league's own rules (the
 * default), or Sleeper's, where every tie goes to points for, as Sleeper seeds its bracket.
 * Saved on this device only; it never changes what anyone else sees.
 */
export const TIEBREAK_STORAGE_KEY = 'tangy-tiebreak';

const listeners = new Set<() => void>();

function read(): Tiebreak {
  try {
    return window.localStorage.getItem(TIEBREAK_STORAGE_KEY) === 'points' ? 'points' : 'league';
  } catch {
    return 'league';
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changing it
  const onStorage = (e: StorageEvent) => e.key === TIEBREAK_STORAGE_KEY && listener();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function setTiebreak(tiebreak: Tiebreak) {
  try {
    if (tiebreak === 'points') window.localStorage.setItem(TIEBREAK_STORAGE_KEY, 'points');
    else window.localStorage.removeItem(TIEBREAK_STORAGE_KEY);
  } catch {
    // Storage blocked (private mode): the choice lasts this visit only
    memory = tiebreak;
  }
  listeners.forEach((l) => l());
}

let memory: Tiebreak | null = null;

export const useTiebreak = (): Tiebreak => useSyncExternalStore(subscribe, () => memory ?? read(), () => 'league');

/** Whether a season's division ties go to division record: the league's rule for that season, unless this viewer picked Sleeper's */
export const useDivisionRecordTiebreak = (season: string | number | undefined): boolean => {
  const tiebreak = useTiebreak();
  return tiebreak === 'league' && divisionRecordTiebreak(season);
};
