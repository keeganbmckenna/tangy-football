/**
 * What the Ask chat may spend: per question (model calls, queries, answer length) and per day (for
 * the site, each visitor, and dollars). The daily caps are kept in memory, so they hold per server
 * instance; the OpenRouter key's own credit limit holds everywhere.
 */

/** Per question */
export const LIMITS = {
  /** Characters in a question */
  questionChars: 500,
  // The conversation so far: lib/chat/history.ts (a size budget, with each answer's queries)
  /** Model calls: each one may run queries; the last must answer (room for questions that take several steps) */
  rounds: 8,
  /** Queries the model may run in one call */
  queriesPerRound: 4,
  /** Tokens the model may write per call (its thinking counts toward it) */
  maxTokens: 1600,
  /**
   * Characters an answer may run without a successful query behind it: enough for a greeting or a
   * follow-up about the last answer, not for an essay or code (the harness cuts it off: REFUSAL)
   */
  ungroundedChars: 400,
};

/** Per day, unless set in the environment */
export const DAILY = {
  perVisitor: Number(process.env.CHAT_VISITOR_DAILY_LIMIT ?? 40),
  site: Number(process.env.CHAT_SITE_DAILY_LIMIT ?? 600),
  /** Dollars the site may spend a day (OpenRouter reports each call's cost): a runaway stop, well inside a $20 month */
  budget: Number(process.env.CHAT_DAILY_BUDGET_USD ?? 2),
};

// ---------------------------------------------------------------------------
// Daily caps (in memory)

interface Day {
  date: string;
  visitors: Map<string, number>;
  questions: number;
  spent: number;
}
let day: Day = { date: '', visitors: new Map(), questions: 0, spent: 0 };
const today = () => new Date().toISOString().slice(0, 10);
const current = (): Day => (day.date === today() ? day : (day = { date: today(), visitors: new Map(), questions: 0, spent: 0 }));

/** Take one question from today's allowance, or say why not */
export function admit(visitor: string): string | null {
  const d = current();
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
  day = { date: '', visitors: new Map(), questions: 0, spent: 0 };
}
