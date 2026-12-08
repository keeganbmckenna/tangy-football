import { NextRequest, NextResponse } from 'next/server';
import { replayHistory } from '@/lib/winReplay';

export const dynamic = 'force-dynamic';

/**
 * A week's win odds through the games (the Game flow chart), replayed from the shared log of the
 * NFL week (lib/winReplay.ts): the week in progress, and finished weeks until the play-by-play
 * replay is built
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const season = params.get('season') ?? '';
  const week = Number(params.get('week'));
  if (!/^\d{4}$/.test(season) || !Number.isInteger(week) || week < 1 || week > 18) {
    return NextResponse.json({ error: 'season and week are required' }, { status: 400 });
  }
  try {
    const history = await replayHistory(season, week);
    if (!history) return NextResponse.json({ error: 'No logged games for this week' }, { status: 404, headers: { 'Cache-Control': 'public, s-maxage=60' } });
    return NextResponse.json(history, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=60' } });
  } catch (error) {
    // Sleeper or the scoreboard didn't answer: not cached, so the next poll tries again
    console.error('Game flow replay failed:', error);
    return NextResponse.json({ error: 'Game flow unavailable' }, { status: 500 });
  }
}
