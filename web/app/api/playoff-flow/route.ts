import { NextResponse, type NextRequest } from 'next/server';
import { playoffFlowFor } from '@/lib/playoffFlow';

export const dynamic = 'force-dynamic';

/**
 * The final regular-season week's playoff odds as its games were played (lib/playoffFlow.ts);
 * ?tiebreak=points for Sleeper's tiebreaks instead of the league's. 204 when there's nothing to draw.
 * Shared through the CDN briefly, with a short stale window: a long one kept serving copies minutes old.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const season = params.get('season') ?? '';
  if (!/^\d{4}$/.test(season)) return NextResponse.json({ error: 'season is required' }, { status: 400 });
  const tiebreak = params.get('tiebreak') === 'points' ? 'points' : 'league';
  try {
    const flow = await playoffFlowFor(season, tiebreak);
    const headers = { 'Cache-Control': 'public, max-age=0, s-maxage=20, stale-while-revalidate=10' };
    return flow ? NextResponse.json(flow, { headers }) : new NextResponse(null, { status: 204, headers });
  } catch (error) {
    // Sleeper or the scoreboard didn't answer: not cached, so the next load tries again
    console.error('Playoff flow failed:', error);
    return NextResponse.json({ error: 'Playoff flow unavailable' }, { status: 500 });
  }
}
