import { NextResponse } from 'next/server';
import { getTradeData } from '@/lib/tradeDataServer';

export const dynamic = 'force-dynamic';

/** The trade and waiver tools' data (lib/tradeDataServer.ts) */
export async function GET() {
  try {
    return NextResponse.json(await getTradeData());
  } catch (error) {
    console.error('Error building trade data:', error);
    return NextResponse.json({ error: 'Failed to build trade data' }, { status: 500 });
  }
}
