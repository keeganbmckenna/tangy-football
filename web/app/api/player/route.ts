import { NextResponse } from 'next/server';
import { playerEarlierSeasons, playerPage, validPlayerId } from '@/lib/playerPage';

/** A player's page: his seasons under the league's scoring and his time in the league (lib/playerPage.ts) */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!validPlayerId(id)) return NextResponse.json({ error: 'A player id is required' }, { status: 400 });
  // ?before=2016: his seasons before 2016 (the page's "earlier seasons")
  const before = new URL(request.url).searchParams.get('before');
  if (before !== null && !/^\d{4}$/.test(before)) return NextResponse.json({ error: 'Not a season' }, { status: 400 });
  try {
    const data = before ? await playerEarlierSeasons(id, Number(before)) : await playerPage(id);
    if (!data) return NextResponse.json({ error: 'No such player' }, { status: 404 });
    // The week being played changes as he scores: half a minute at the CDN, as the Live tab
    return NextResponse.json(data, { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=300' } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed to load the player' }, { status: 502 });
  }
}
