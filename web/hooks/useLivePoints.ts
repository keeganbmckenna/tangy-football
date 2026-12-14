'use client';

import { useEffect, useState } from 'react';
import type { LiveScoresData } from '@/lib/analyze/live';

/** As often as the Live tab's scores while games are on (the route is shared through the CDN for a few seconds) */
const POLL_MS = 10_000;

/**
 * Each team's points so far in the week being played, from the Live tab's fast scores feed
 * (/api/live/scores): the playoff odds reload once a minute (they're a full simulation), but the
 * points gaps they're read with ("up 4.3 now") can keep up with the scores. Null until loaded or
 * when not enabled.
 */
export function useLivePoints(enabled: boolean): { week: number; points: Record<number, number> } | null {
  const [state, setState] = useState<{ week: number; points: Record<number, number>; fetchedAt: string } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/api/live/scores', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as LiveScoresData;
        if (cancelled || !data.matchups?.length) return;
        const points = Object.fromEntries(data.matchups.map((m) => [m.roster_id, m.points ?? 0]));
        // A cached answer older than the one shown is skipped
        setState((prev) => (prev && prev.week === data.week && Date.parse(data.fetchedAt) < Date.parse(prev.fetchedAt) ? prev : { week: data.week, points, fetchedAt: data.fetchedAt }));
      } catch {
        // The next poll tries again; the odds' own points show meanwhile
      }
    };
    load();
    const id = window.setInterval(load, POLL_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', load);
    };
  }, [enabled]);
  return enabled && state ? { week: state.week, points: state.points } : null;
}
