/**
 * Checks shared by the POST routes (Ask, Stop, Unlock, Refresh).
 *
 * Same origin: a browser always sends Origin on a POST, so a cross-site page can't post here. It
 * stops browsers only (a script can send any headers), so it isn't an abuse limit by itself.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    // Origin: null (sandboxed frames, file pages) and anything else that isn't a URL
    return false;
  }
}

/** Who is asking, for the per-visitor limits: Vercel's own header first, which a visitor can't set */
export function visitorOf(request: Request): string {
  const h = request.headers;
  const first = (v: string | null) => v?.split(',')[0]?.trim() || null;
  return first(h.get('x-vercel-forwarded-for')) ?? first(h.get('x-real-ip')) ?? first(h.get('x-forwarded-for')) ?? 'unknown';
}
