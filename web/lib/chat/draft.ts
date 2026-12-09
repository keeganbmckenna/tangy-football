/**
 * A question handed to the Ask tab from elsewhere (the site's search): kept for the new chat to
 * pick up as it opens, and announced for a chat that's already open.
 */
export const ASK_DRAFT_KEY = 'ask-draft';
export const ASK_DRAFT_EVENT = 'tangy:ask-draft';

/** The handed-over question, once (it's taken off as it's read) */
export function takeAskDraft(): string {
  try {
    const q = sessionStorage.getItem(ASK_DRAFT_KEY) ?? '';
    sessionStorage.removeItem(ASK_DRAFT_KEY);
    return q;
  } catch {
    return '';
  }
}
