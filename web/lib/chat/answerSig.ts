import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The server's mark on an answer's queries. A chat's history comes back from the browser, so an
 * answer that claims to rest on queries could be made up: a follow-up only gets the longer answer
 * limit (and the queries go to the model) when the server signed those queries when it ran them.
 */
function key(): Buffer | null {
  const secret = process.env.ASK_SIGNING_KEY || process.env.OPENROUTER_API_KEY;
  return secret ? createHash('sha256').update(`ask-answer-queries:${secret}`).digest() : null;
}

export function signQueries(queries: string[]): string | null {
  const k = key();
  return k ? createHmac('sha256', k).update(JSON.stringify(queries)).digest('hex') : null;
}

export function queriesSigned(queries: string[], sig: unknown): boolean {
  if (typeof sig !== 'string' || !queries.length) return false;
  const want = signQueries(queries);
  if (!want || sig.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
