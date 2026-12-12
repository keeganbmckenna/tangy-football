import { unstable_cache } from 'next/cache';
import { FRESH_TAG, SLEEPER_CONFIG } from '@/lib/config';
import { newestLeagueId, plainNewestLeagueIo } from '@/lib/newestLeague';

/** Looked up again every few hours (and by the refresh button): a renewal shows up within a day */
const LOOKUP_SECONDS = 6 * 3600;

/**
 * The league's newest season's ID (lib/newestLeague.ts), from the configured one: a renewed league
 * is picked up on its own once its draft starts. A failed lookup throws inside the cache (so it isn't
 * kept as the answer) and falls back to the configured ID.
 */
export async function currentLeagueId(): Promise<string> {
  const { baseUrl, leagueId } = SLEEPER_CONFIG;
  try {
    return await unstable_cache(() => newestLeagueId(plainNewestLeagueIo(baseUrl), leagueId), ['newest-league', leagueId], {
      revalidate: LOOKUP_SECONDS,
      tags: [FRESH_TAG],
    })();
  } catch {
    return leagueId;
  }
}
