/**
 * Player pages in the browser: one request per player per few minutes, shared by everyone who asks
 * (a press on a player's name starts it, his page then picks it up, and reopening him is instant).
 */

import type { PlayerPageData, PlayerSeason } from '@/lib/playerPage';

const KEEP_MS = 5 * 60_000;
const cache = new Map<string, { at: number; promise: Promise<PlayerPageData> }>();

/** Where a player's page comes from */
export const playerUrl = (id: string, before?: string) => `/api/player?id=${encodeURIComponent(id)}${before ? `&before=${before}` : ''}`;

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.error ?? 'Couldn’t load the player');
  return body as T;
}

/** His page: the one already on its way or loaded (in the last few minutes), else a new request */
export function loadPlayer(id: string): Promise<PlayerPageData> {
  // By address, which names the league where the site has several
  const url = playerUrl(id);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.promise;
  const promise = getJson<PlayerPageData>(url);
  cache.set(url, { at: Date.now(), promise });
  // A failure isn't kept: the next try asks again
  promise.catch(() => cache.get(url)?.promise === promise && cache.delete(url));
  return promise;
}

/** Start loading his page before it opens (a press on his name) */
export function prefetchPlayer(id: string) {
  loadPlayer(id).catch(() => {});
}

/** His seasons before `before` (the page's "earlier seasons") */
export const loadEarlierSeasons = (id: string, before: string) => getJson<{ seasons: PlayerSeason[]; moreSeasons: boolean }>(playerUrl(id, before));
