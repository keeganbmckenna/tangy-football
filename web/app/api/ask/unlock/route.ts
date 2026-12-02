import { NextResponse } from 'next/server';
import { localConfigured, passcodeLocked, passcodeMissed, passcodeOk } from '@/lib/chat/local';

/**
 * Unlocking Unhinged mode on a device: checks the passcode (the browser keeps it and sends it with
 * each Unhinged question, which checks it again). Ten wrong tries an hour per visitor, then it waits.
 */
export async function POST(request: Request) {
  if (!localConfigured()) return NextResponse.json({ ok: false, error: "Unhinged mode isn't set up." }, { status: 404 });
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !host || new URL(origin).host !== host) return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 403 });
  const visitor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
  if (passcodeLocked(visitor)) return NextResponse.json({ ok: false, error: 'Too many wrong passcodes. Try again in an hour.' }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
  if (!passcodeOk(body?.passcode)) {
    passcodeMissed(visitor);
    return NextResponse.json({ ok: false, error: 'That passcode is wrong.' }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
