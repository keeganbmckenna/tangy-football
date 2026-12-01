import { NextRequest, NextResponse } from 'next/server';
import { leagueForSeason, tradeHistoryFor } from '@/lib/seasonData';

export const dynamic = 'force-dynamic';

/**
 * A season's completed trades, graded at the time (playoff-odds model re-run
 * the week of the trade) and in hindsight (starting-lineup points). Completed
 * seasons are also pre-built as /data/trades/{season}.json
 * (scripts/build_trade_history.py), which the Trades tab tries first.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ season: string }> }) {
  try {
    const { season } = await params;
    const league = await leagueForSeason(season);
    if (!league) return NextResponse.json({ error: `No league found for season ${season}` }, { status: 404 });
    return NextResponse.json(await tradeHistoryFor(league));
  } catch (error) {
    console.error('Error building trade history:', error);
    return NextResponse.json({ error: 'Failed to build trade history' }, { status: 500 });
  }
}
