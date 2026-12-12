import { NextResponse } from 'next/server';
import { cancelLocal, localConfigured, passcodeLocked, passcodeMissed, passcodeOk } from '@/lib/chat/local';
import { sameOrigin, visitorOf } from '@/lib/requestGuard';

/**
 * Stop an Unhinged answer: Vercel keeps an answer's request running after the page lets go, so
 * Stop says so here, and the owner's PC ends what it's working on for that answer (its id, from
 * the answer's first event) and turns away its later calls. Needs the passcode, like asking does.
 */
export async function POST(request: Request) {
  if (!localConfigured()) return NextResponse.json({ ok: false }, { status: 404 });
  if (!sameOrigin(request)) return NextResponse.json({ ok: false }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { id?: unknown; passcode?: unknown } | null;
  const id = typeof body?.id === 'string' && /^[0-9a-f-]{8,36}$/.test(body.id) ? body.id : null;
  if (!id) return NextResponse.json({ ok: false }, { status: 400 });
  // The same wrong-passcode limit as Unlock and Ask, so Stop can't be used to guess it
  const visitor = visitorOf(request);
  if (passcodeLocked(visitor)) return NextResponse.json({ ok: false }, { status: 429 });
  if (!passcodeOk(body?.passcode)) {
    passcodeMissed(visitor);
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  return NextResponse.json({ ok: await cancelLocal(id) });
}
