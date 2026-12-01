import { NextResponse } from 'next/server';
import { getPlayoffOdds } from '@/lib/playoffOddsServer';

export const dynamic = 'force-dynamic';

/** The Playoffs tab's data (lib/playoffOddsServer.ts) */
export async function GET() {
  try {
    return NextResponse.json(await getPlayoffOdds());
  } catch (error) {
    console.error('Error building playoff odds:', error);
    return NextResponse.json({ error: 'Failed to build playoff odds' }, { status: 500 });
  }
}
