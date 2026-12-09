import { NextResponse } from 'next/server';
import { searchIndex } from '@/lib/searchIndex';

/** What the site's search looks through (lib/searchIndex.ts): fetched once when search opens */
export async function GET() {
  try {
    const data = await searchIndex();
    // Rosters change with every move: a few minutes at the CDN, served stale while it refreshes
    return NextResponse.json(data, { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Search unavailable' }, { status: 502 });
  }
}
