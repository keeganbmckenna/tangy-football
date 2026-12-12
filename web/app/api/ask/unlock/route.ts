import { NextResponse } from 'next/server';
import { localConfigured, passcodeLocked, passcodeMissed, passcodeOk } from '@/lib/chat/local';
import { sameOrigin, visitorOf } from '@/lib/requestGuard';

/**
 * Unlocking Unhinged mode on a device: checks the passcode (the browser keeps it and sends it with
 * each Unhinged question, which checks it again). Ten wrong tries an hour per visitor, then it waits.
 */
export async function POST(request: Request) {
  if (!localConfigured()) return NextResponse.json({ ok: false, error: "Unhinged mode isn't set up." }, { status: 404 });
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 403 });
  const visitor = visitorOf(request);
  if (passcodeLocked(visitor)) return NextResponse.json({ ok: false, error: 'Too many wrong passcodes. Try again in an hour.' }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
  if (!passcodeOk(body?.passcode)) {
    passcodeMissed(visitor);
    return NextResponse.json({ ok: false, error: 'That passcode is wrong.' }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
