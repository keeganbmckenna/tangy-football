import { createHash } from 'node:crypto';
import { DAILY, admit, recordSpend } from '@/lib/chat/limits';
import { redis, redisEnabled } from '@/lib/redis';

/**
 * Ask's daily caps kept in Redis, so they hold across every server instance (each Vercel instance
 * has its own memory, and a new one starts at zero). Without Redis, or if a call fails, the
 * in-memory caps in limits.ts stand in. Visitors are stored as a hash, never their address.
 */

const today = () => new Date().toISOString().slice(0, 10);
const key = (...parts: string[]) => `ask:${today()}:${parts.join(':')}`;
const visitorKey = (visitor: string) => createHash('sha256').update(`ask-visitor:${visitor}`).digest('hex').slice(0, 24);
/** Kept two days, so a count can't outlive its day by much */
const TTL = 2 * 86400;

/** Take one question from today's allowance (shared across instances), or say why not */
export async function admitShared(visitor: string, tone: 'normal' | 'unhinged' = 'normal'): Promise<string | null> {
  if (!redisEnabled()) return admit(visitor, tone);
  const v = visitorKey(visitor);
  if (tone === 'unhinged') {
    const r = await redis([['INCR', key('u', v)], ['EXPIRE', key('u', v), TTL]]);
    if (!r) return admit(visitor, tone);
    return Number(r[0]) > DAILY.unhingedPerVisitor ? `That's ${DAILY.unhingedPerVisitor} unhinged questions today. Back tomorrow.` : null;
  }
  const now = await redis([['GET', key('spent')], ['GET', key('q')], ['GET', key('v', v)]]);
  if (!now) return admit(visitor, tone);
  const [spent, questions, mine] = now.map((x) => Number(x ?? 0));
  if (spent >= DAILY.budget) return "The Ask bot has used today's budget. It's back tomorrow.";
  if (questions >= DAILY.site) return "The Ask bot has answered all it can today. It's back tomorrow.";
  if (mine >= DAILY.perVisitor) return `That's ${DAILY.perVisitor} questions today, the most for one person. Back tomorrow.`;
  await redis([['INCR', key('q')], ['EXPIRE', key('q'), TTL], ['INCR', key('v', v)], ['EXPIRE', key('v', v), TTL]]);
  return null;
}

/** Count a model call's cost toward today's budget, here and in Redis */
export function recordSpendShared(cost: number) {
  recordSpend(cost);
  if (redisEnabled() && cost > 0) void redis([['INCRBYFLOAT', key('spent'), cost], ['EXPIRE', key('spent'), TTL]]);
}
