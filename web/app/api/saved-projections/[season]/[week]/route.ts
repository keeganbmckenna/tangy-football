import { NextRequest, NextResponse } from 'next/server';
import { savedProjections } from '@/lib/savedProjections';
import { redisEnabled } from '@/lib/redis';

/**
 * A week's projections as saved at kickoff (lib/savedProjections.ts): player -> saved line. Only
 * Sleeper's public NFL projections, for the GitHub workflows that rebuild Game flow and the season
 * archive, which have no Redis access (they set SAVED_PROJECTIONS_FROM to this site).
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ season: string; week: string }> }) {
  const { season, week } = await params;
  const w = Number(week);
  if (!/^\d{4}$/.test(season) || !Number.isInteger(w) || w < 1 || w > 18) return NextResponse.json({ error: 'No such week' }, { status: 404 });
  if (!redisEnabled()) return NextResponse.json({ error: 'Saved projections unavailable' }, { status: 503 });
  const saved = await savedProjections(season, w);
  return NextResponse.json(saved, { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600' } });
}
