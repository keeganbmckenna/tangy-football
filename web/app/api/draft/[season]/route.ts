import { NextRequest, NextResponse } from 'next/server';
import { draftDataFor, leagueForSeason } from '@/lib/seasonData';

/**
 * Live draft board data for a season, built from Sleeper on demand so the
 * in-progress season always reflects the latest scored week. Completed seasons
 * are served as pre-built JSON from /data/drafts (scripts/build_draft_data.py).
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ season: string }> }) {
  try {
    const { season } = await params;
    const league = await leagueForSeason(season);
    const data = league ? await draftDataFor(league) : null;
    if (!data) return NextResponse.json({ error: `No draft found for season ${season}` }, { status: 404 });
    return NextResponse.json(data);
  } catch (error) {
    console.error('Error building draft data:', error);
    return NextResponse.json({ error: 'Failed to fetch draft data from Sleeper API' }, { status: 500 });
  }
}
