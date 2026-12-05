/**
 * What the Ask chat may spend: per question (model calls, queries, answer length) and per day (for
 * the site, each visitor, and dollars). The daily caps are kept in memory, so they hold per server
 * instance; the OpenRouter key's own credit limit holds everywhere.
 */

/** Per question */
export const LIMITS = {
  /** Characters in a question */
  questionChars: 2000,
  // The conversation so far: lib/chat/history.ts (a size budget, with each answer's queries)
  /** Model calls: each one may run queries; the last must answer (room for questions that take several steps) */
  rounds: 20,
  /** Queries the model may run in one call */
  queriesPerRound: 15,
  /** Tokens the model may write per call (its thinking counts toward it) */
  maxTokens: 8000,
  /**
   * Characters an answer may run without a successful query behind it: enough for a greeting or a
   * follow-up about the last answer, not for an essay or code (the harness cuts it off: REFUSAL)
   */
  ungroundedChars: 400,
  /**
   * The same in a chat whose earlier answers came from queries: a follow-up that reworks the last
   * answer ("make the poem longer", "now as a table") needs no new query, and runs longer
   */
  followUpChars: 3000,
  /** A model call is stopped only once it goes this long with nothing coming (still working: it carries on) */
  idleMs: 30_000,
  /** The same for a question's first call: it may have to wait for the model to load */
  firstWaitMs: 30_000,
  /** After this long on one question, the next call must answer with what it has */
  wrapUpMs: 200_000,
  /** And at this, it stops for good (the route's own limit is 300 s) */
  totalMs: 280_000,
};

/**
 * Unhinged chats run on the owner's own GPU (free, a big context), so their limits are far looser:
 * longer questions and answers, more searching, more of the chat remembered, and no cut-off for an
 * answer with no query behind it (the prompt still keeps it to the league). Time stays bounded by
 * the route's 300 s.
 */
export const UNHINGED_LIMITS: typeof LIMITS = {
  ...LIMITS,
  questionChars: 10_000,
  rounds: 30,
  // Enough for long answers; a model stuck in a loop stops within two minutes
  maxTokens: 8_000,
  ungroundedChars: 50_000,
  followUpChars: 50_000,
  // The owner's GPU thinks before every search (20-40 s each) and takes about a minute to write, so it
  // must start writing well before the route's limit
  wrapUpMs: 150_000,
  // Its first call may wait while the PC loads the model from disk (about a minute when the files
  // aren't cached)
  firstWaitMs: 120_000,
};

export function limitsFor(tone: 'normal' | 'unhinged' = 'normal'): typeof LIMITS {
  return tone === 'unhinged' ? UNHINGED_LIMITS : LIMITS;
}

/** Per day, unless set in the environment */
export const DAILY = {
  perVisitor: Number(process.env.CHAT_VISITOR_DAILY_LIMIT ?? 200),
  site: Number(process.env.CHAT_SITE_DAILY_LIMIT ?? 3000),
  /** Dollars the site may spend a day (OpenRouter reports each call's cost): a runaway stop, well inside a $20 month */
  budget: Number(process.env.CHAT_DAILY_BUDGET_USD ?? 5),
  /** Unhinged questions a visitor may ask a day: free, so far more, and outside the site's caps */
  unhingedPerVisitor: Number(process.env.CHAT_UNHINGED_DAILY_LIMIT ?? 1000),
};

// ---------------------------------------------------------------------------
// Daily caps (in memory)

interface Day {
  date: string;
  visitors: Map<string, number>;
  unhinged: Map<string, number>;
  questions: number;
  spent: number;
}
let day: Day = { date: '', visitors: new Map(), unhinged: new Map(), questions: 0, spent: 0 };
const today = () => new Date().toISOString().slice(0, 10);
const current = (): Day => (day.date === today() ? day : (day = { date: today(), visitors: new Map(), unhinged: new Map(), questions: 0, spent: 0 }));

/** Take one question from today's allowance, or say why not */
export function admit(visitor: string, tone: 'normal' | 'unhinged' = 'normal'): string | null {
  const d = current();
  // Unhinged: free, so only its own (high) per-visitor cap; the site's questions and dollars aren't touched
  if (tone === 'unhinged') {
    const u = d.unhinged.get(visitor) ?? 0;
    if (u >= DAILY.unhingedPerVisitor) return `That's ${DAILY.unhingedPerVisitor} unhinged questions today. Back tomorrow.`;
    d.unhinged.set(visitor, u + 1);
    return null;
  }
  if (d.spent >= DAILY.budget) return "The Ask bot has used today's budget. It's back tomorrow.";
  if (d.questions >= DAILY.site) return "The Ask bot has answered all it can today. It's back tomorrow.";
  const n = d.visitors.get(visitor) ?? 0;
  if (n >= DAILY.perVisitor) return `That's ${DAILY.perVisitor} questions today, the most for one person. Back tomorrow.`;
  d.visitors.set(visitor, n + 1);
  d.questions++;
  return null;
}

export function recordSpend(cost: number) {
  current().spent += cost;
}

/** For tests */
export function resetDaily() {
  day = { date: '', visitors: new Map(), unhinged: new Map(), questions: 0, spent: 0 };
}
