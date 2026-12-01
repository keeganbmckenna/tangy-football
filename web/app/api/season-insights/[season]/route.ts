import { NextRequest, NextResponse } from 'next/server';
import { leagueForSeason, seasonInsightsFor } from '@/lib/seasonData';

export const dynamic = 'force-dynamic';

/**
 * A season's lineups, projections and waiver moves (lib/seasonInsights.ts), for the Rosters
 * tab, the weekly awards and Season in Review. Rebuilt as soon as a new week is scored.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ season: string }> }) {
  try {
    const { season } = await params;
    const league = await leagueForSeason(season);
    if (!league) return NextResponse.json({ error: `No league found for season ${season}` }, { status: 404 });
    return NextResponse.json(await seasonInsightsFor(league));
  } catch (error) {
    console.error('Error building season insights:', error);
    return NextResponse.json({ error: 'Failed to build season insights' }, { status: 500 });
  }
}
