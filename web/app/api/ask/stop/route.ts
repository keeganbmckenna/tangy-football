import { NextResponse } from 'next/server';
import { cancelLocal, localConfigured, passcodeOk } from '@/lib/chat/local';

/**
 * Stop an Unhinged answer: Vercel keeps an answer's request running after the page lets go, so
 * Stop says so here, and the owner's PC ends what it's working on for that answer (its id, from
 * the answer's first event) and turns away its later calls. Needs the passcode, like asking does.
 */
export async function POST(request: Request) {
  if (!localConfigured()) return NextResponse.json({ ok: false }, { status: 404 });
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !host || new URL(origin).host !== host) return NextResponse.json({ ok: false }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { id?: unknown; passcode?: unknown } | null;
  if (!passcodeOk(body?.passcode)) return NextResponse.json({ ok: false }, { status: 403 });
  const id = typeof body?.id === 'string' && /^[0-9a-f-]{8,36}$/.test(body.id) ? body.id : null;
  if (!id) return NextResponse.json({ ok: false }, { status: 400 });
  return NextResponse.json({ ok: await cancelLocal(id) });
}
