import { NextResponse, type NextRequest } from 'next/server';
import { getPlayoffOdds } from '@/lib/playoffOddsServer';

export const dynamic = 'force-dynamic';

/** The Playoffs tab's data (lib/playoffOddsServer.ts); ?tiebreak=points for Sleeper's tiebreaks instead of the league's */
export async function GET(request: NextRequest) {
  try {
    const tiebreak = request.nextUrl.searchParams.get('tiebreak') === 'points' ? 'points' : 'league';
    return NextResponse.json(await getPlayoffOdds(tiebreak));
  } catch (error) {
    console.error('Error building playoff odds:', error);
    return NextResponse.json({ error: 'Failed to build playoff odds' }, { status: 500 });
  }
}
