'use client';

/**
 * The Ask tab's chats, kept in this browser only (localStorage): the site has no sign-in, so
 * chats saved on the server would be anyone's to read. Newest first, at most MAX_CHATS. Every
 * read and write survives storage being blocked or full (a private window): chats then last
 * until the page is closed.
 */

import { useSyncExternalStore } from 'react';

export interface StoredQuery {
  sql: string;
  rows: number;
  error?: string;
}

export interface StoredMessage {
  role: 'user' | 'assistant';
  content: string;
  queries?: StoredQuery[];
  /** The server's mark on the answer's queries, sent back so a follow-up can build on them */
  sig?: string;
  error?: string;
  /** The answer's links the server found point somewhere real (absent in chats saved before: then any well-formed one) */
  links?: string[];
  /** Stopped by the asker partway: the answer is what was written by then */
  stopped?: boolean;
  /** For a chat copied for debugging: the question's id in the server log, the model, cost, time taken, when */
  debug?: { id?: string; model?: string; cost?: number | null; ms?: number; at?: number; status?: string };
}

/** Normal (OpenRouter) or Unhinged (the owner's own model): set when a chat starts, never changed */
export type ChatMode = 'normal' | 'unhinged';

export interface Chat {
  id: string;
  title: string;
  /** 'question': the first question, until the model's title arrives; 'model'; 'user': renamed, never replaced */
  titleFrom: 'question' | 'model' | 'user';
  createdAt: number;
  updatedAt: number;
  messages: StoredMessage[];
  /** Absent in chats from before the modes: normal */
  mode?: ChatMode;
}

const KEY = 'tangy-ask-chats-v1';
export const MAX_CHATS = 50;

let chats: Chat[] | null = null;
const listeners = new Set<() => void>();

function load(): Chat[] {
  if (chats) return chats;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Chat[]) : [];
    // Drops any chat saved without an id or title (an earlier bug could leave such ghosts), and a
    // new chat left empty (the page closed before its first answer came: nothing was asked)
    const stale = Date.now() - 10 * 60_000;
    chats = Array.isArray(parsed)
      ? parsed.filter((c) => c && typeof c.id === 'string' && typeof c.title === 'string' && Array.isArray(c.messages) && (c.messages.length > 0 || c.updatedAt > stale))
      : [];
  } catch {
    chats = [];
  }
  return chats;
}

function save(next: Chat[]) {
  chats = [...next].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CHATS);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(chats));
  } catch {
    // Storage blocked or full: kept in memory for this visit
  }
  listeners.forEach((l) => l());
}

const EMPTY: Chat[] = [];
const subscribe = (l: () => void) => {
  listeners.add(l);
  // Another tab's changes
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      chats = null;
      l();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
};

export function useChats(): Chat[] {
  return useSyncExternalStore(subscribe, load, () => EMPTY);
}

export const newChatId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** A placeholder title from the first question, until the model's arrives */
export function questionTitle(q: string): string {
  const t = q.trim().replace(/\s+/g, ' ');
  return t.length > 48 ? `${t.slice(0, 45).replace(/\s+\S*$/, '')}…` : t;
}

export function getChat(id: string): Chat | undefined {
  return load().find((c) => c.id === id);
}

/** Add to a chat, unless it's been deleted since (an answer finishing after its chat was deleted brings nothing back) */
export function updateChat(id: string, update: (c: Chat) => Chat) {
  if (getChat(id)) putChat(id, (c) => update(c!));
}

/** Create or change a chat */
export function putChat(id: string, update: (c: Chat | undefined) => Chat) {
  const all = load();
  const current = all.find((c) => c.id === id);
  save([...all.filter((c) => c.id !== id), update(current)]);
}

export function renameChat(id: string, title: string) {
  const t = title.trim().slice(0, 80);
  if (!t) return;
  putChat(id, (c) => ({ ...c!, title: t, titleFrom: 'user' }));
}

/** The model's title, unless the chat was renamed */
export function titleChat(id: string, title: string) {
  const c = getChat(id);
  if (!c || c.titleFrom === 'user') return;
  putChat(id, (x) => ({ ...x!, title, titleFrom: 'model', updatedAt: x!.updatedAt }));
}

/** Delete a chat, returning it so the deletion can be undone */
export function deleteChat(id: string): Chat | undefined {
  const all = load();
  const gone = all.find((c) => c.id === id);
  save(all.filter((c) => c.id !== id));
  return gone;
}

export function restoreChat(chat: Chat) {
  save([...load().filter((c) => c.id !== chat.id), chat]);
}

/** For tests */
export function resetChatStore() {
  chats = null;
}
