'use client';

import { useEffect, useRef, useState } from 'react';
import ChatMarkdown from '@/components/ui/ChatMarkdown';
import { useMyTeam } from '@/hooks/useMyTeam';
import type { AskEvent } from '@/lib/chat/ask';
import { fitHistory, type HistoryMessage } from '@/lib/chat/history';
import {
  deleteChat,
  getChat,
  newChatId,
  putChat,
  questionTitle,
  renameChat,
  restoreChat,
  titleChat,
  useChats,
  type Chat,
  type StoredMessage,
  type StoredQuery,
} from '@/lib/chat/chatStore';

/** Starting points, by what people ask about */
const SUGGESTIONS: Array<{ topic: string; questions: string[] }> = [
  { topic: 'Records', questions: ['Highest-scoring defense in a season?', 'Biggest blowout ever?'] },
  { topic: 'Players', questions: ['Best single week by a quarterback?', 'Best free agent nobody picked up?'] },
  { topic: 'Moves', questions: ['Highest winning FAAB bid?', 'Who has made the most trades?'] },
  { topic: 'Seasons', questions: ['Every champion, year by year', 'All-time records, best to worst'] },
];

/** A chat's messages as they go to the model: answers with their queries (failed ones and errors left out) */
function asHistory(messages: StoredMessage[]): { history: HistoryMessage[]; from: number } {
  const eligible = messages.map((m, i) => ({ m, i })).filter(({ m }) => !m.error && m.content);
  const history = eligible.map(({ m }) => ({
    role: m.role,
    content: m.content,
    ...(m.role === 'assistant' ? { queries: (m.queries ?? []).filter((q) => !q.error).map((q) => q.sql) } : {}),
  }));
  // Where what the model still sees begins, in the chat's own messages
  const { kept } = fitHistory(history);
  const first = eligible[eligible.length - kept.length];
  return { history, from: kept.length ? first.i : messages.length };
}

const when = (t: number) => {
  const mins = (Date.now() - t) / 60000;
  if (mins < 1) return 'just now';
  if (mins < 60) return `${Math.floor(mins)}m ago`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)}h ago`;
  if (mins < 60 * 24 * 7) return `${Math.floor(mins / 1440)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** A chat's ⋯ menu: Rename, Delete */
function ChatMenu({ onRename, onDelete, label }: { onRename: () => void; onDelete: () => void; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const item = 'block w-full px-3 py-2 text-left text-sm hover:bg-[var(--hover)]';
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-label={`Options for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="rounded-md px-2 py-1 text-lg leading-none text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)]"
      >
        ⋯
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-36 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--solid-elevated)] py-1 shadow-lg">
          <button type="button" role="menuitem" className={`${item} text-[var(--foreground)]`} onClick={(e) => { e.stopPropagation(); setOpen(false); onRename(); }}>
            Rename
          </button>
          <button type="button" role="menuitem" className={`${item} text-red-500`} onClick={(e) => { e.stopPropagation(); setOpen(false); onDelete(); }}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

/** A title being renamed in place: Enter saves, Escape or leaving it cancels */
function RenameField({ chat, onDone }: { chat: Chat; onDone: () => void }) {
  const [value, setValue] = useState(chat.title);
  return (
    <input
      autoFocus
      value={value}
      maxLength={80}
      aria-label="Chat name"
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          renameChat(chat.id, value);
          onDone();
        } else if (e.key === 'Escape') onDone();
      }}
      onBlur={() => {
        renameChat(chat.id, value);
        onDone();
      }}
      className="min-w-0 flex-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-base text-[var(--foreground)] sm:text-sm"
    />
  );
}

function ChatList({ chats, current, onOpen, onNew, onDelete }: { chats: Chat[]; current: string | null; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <nav aria-label="Your chats" className="flex flex-col gap-2">
      <button type="button" onClick={onNew} className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">
        <span aria-hidden>＋</span> New chat
      </button>
      {chats.length > 0 && (
        <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)]">
          {chats.map((c) => (
            <li key={c.id} className={`flex items-center gap-1 pr-1 ${c.id === current ? 'bg-[var(--info-bg)]' : ''}`}>
              {renaming === c.id ? (
                <div className="flex flex-1 px-2 py-2">
                  <RenameField chat={c} onDone={() => setRenaming(null)} />
                </div>
              ) : (
                <button type="button" onClick={() => onOpen(c.id)} aria-current={c.id === current ? 'page' : undefined} className="min-w-0 flex-1 px-3 py-2.5 text-left hover:bg-[var(--hover)]">
                  <span className="block truncate text-sm font-medium text-[var(--foreground)]">{c.title}</span>
                  <span className="block text-xs text-[var(--muted)]">
                    {when(c.updatedAt)} · {Math.ceil(c.messages.length / 2)} {c.messages.length > 2 ? 'questions' : 'question'}
                  </span>
                </button>
              )}
              <ChatMenu label={c.title} onRename={() => setRenaming(c.id)} onDelete={() => onDelete(c.id)} />
            </li>
          ))}
        </ul>
      )}
      <p className="px-1 text-xs text-[var(--muted)]">Chats are saved on this device only.</p>
    </nav>
  );
}

function Suggestions({ onAsk }: { onAsk: (q: string) => void }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-[var(--foreground)]">Ask about the league</h2>
        <p className="text-sm text-[var(--muted)]">Every Sleeper season week by week (2022 on), every NFL player under our scoring, trades, waivers, drafts, and the years before.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {SUGGESTIONS.map((g) => (
          <div key={g.topic}>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{g.topic}</h3>
            <div className="flex flex-col gap-1.5">
              {g.questions.map((q) => (
                <button key={q} type="button" onClick={() => onAsk(q)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--hover)]">
                  {q}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Answer({ m, pending }: { m: StoredMessage; pending?: boolean }) {
  const queries = m.queries ?? [];
  return (
    <div className="text-sm leading-relaxed text-[var(--foreground)]">
      {m.content ? <ChatMarkdown text={m.content} /> : null}
      {pending && !m.content && (
        <p className="text-[var(--muted)]">{queries.length ? `Looking through the records (${queries.length} ${queries.length === 1 ? 'search' : 'searches'})…` : 'Thinking…'}</p>
      )}
      {m.error && <p className="text-red-500">{m.error}</p>}
      {!pending && queries.length > 0 && (
        <details className="mt-2 text-xs text-[var(--muted)]">
          <summary className="cursor-pointer select-none">How I found this</summary>
          <ol className="mt-1 space-y-2">
            {queries.map((q, k) => (
              <li key={k}>
                <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-[var(--surface)] p-2 font-mono text-[11px]">{q.sql}</pre>
                <span>{q.error ? `Error: ${q.error}` : `${q.rows} ${q.rows === 1 ? 'row' : 'rows'}`}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

/** One chat: its messages, the answer being written, and the question box (kept at the bottom of the screen) */
function Conversation({ chat, onCreated, onBack, onDelete }: { chat: Chat | undefined; onCreated: (id: string) => void; onBack: () => void; onDelete: (id: string) => void }) {
  const me = useMyTeam();
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<{ question: string; answer: StoredMessage } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = pending !== null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [chat?.messages.length, pending?.answer.content, pending?.answer.queries?.length]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    setDraft('');
    // Only what the model will see (the server keeps to the same budget whatever it's sent)
    const history = fitHistory(asHistory(chat?.messages ?? []).history).kept;
    // A new chat is saved with its first question, named after it until the model's title comes
    let id = chat?.id;
    if (!id) {
      id = newChatId();
      const now = Date.now();
      putChat(id, () => ({ id: id!, title: questionTitle(q), titleFrom: 'question', createdAt: now, updatedAt: now, messages: [] }));
      onCreated(id);
    }
    const chatId = id;
    const answer: StoredMessage = { role: 'assistant', content: '', queries: [] };
    setPending({ question: q, answer });
    const show = (f: (a: StoredMessage) => StoredMessage) => setPending((p) => (p ? { ...p, answer: f(p.answer) } : p));
    let final: StoredMessage = answer;
    const track = (f: (a: StoredMessage) => StoredMessage) => {
      final = f(final);
      show(() => final);
    };
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [...history, { role: 'user', content: q }], myUserId: me.userId }),
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        track((a) => ({ ...a, error: body?.error ?? 'Something went wrong.' }));
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl);
            buffer = buffer.slice(nl + 1);
            if (!line.trim()) continue;
            const e = JSON.parse(line) as AskEvent;
            if (e.type === 'text') track((a) => ({ ...a, content: a.content + e.delta }));
            // Text before a query was the model thinking aloud; a reset is the harness stopping an answer
            else if (e.type === 'query') track((a) => ({ ...a, content: '', queries: [...(a.queries ?? []), { sql: e.sql, rows: e.rows, error: e.error } as StoredQuery] }));
            else if (e.type === 'reset') track((a) => ({ ...a, content: '' }));
            else if (e.type === 'error') track((a) => ({ ...a, error: e.message }));
            else if (e.type === 'title') titleChat(chatId, e.title);
          }
        }
      }
    } catch {
      track((a) => ({ ...a, error: "Couldn't reach the Ask bot." }));
    }
    putChat(chatId, (c) => ({ ...c!, updatedAt: Date.now(), messages: [...(c?.messages ?? []), { role: 'user', content: q }, final] }));
    setPending(null);
    inputRef.current?.focus();
  };

  const messages = chat?.messages ?? [];
  const empty = !messages.length && !pending;
  // Messages before this one aren't sent with the next question any more
  const remembersFrom = asHistory(messages).from;
  return (
    <div className="flex min-h-[60dvh] flex-col">
      {/* The chat's name, with the way back on a phone */}
      <div className="mb-3 flex items-center gap-2 border-b border-[var(--border)] pb-2">
        <button type="button" onClick={onBack} className="-ml-1 rounded-md px-2 py-1 text-sm text-[var(--muted)] hover:bg-[var(--hover)] md:hidden" aria-label="Back to chats">
          ‹ Chats
        </button>
        {chat && renaming ? (
          <RenameField chat={chat} onDone={() => setRenaming(false)} />
        ) : (
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[var(--foreground)]">{chat?.title ?? 'New chat'}</h2>
        )}
        {chat && !renaming && <ChatMenu label={chat.title} onRename={() => setRenaming(true)} onDelete={() => onDelete(chat.id)} />}
      </div>

      <div className="flex-1 space-y-4" aria-live="polite">
        {empty && <Suggestions onAsk={ask} />}
        {messages.map((m, i) => (
          <div key={i} className="space-y-4">
            {i === remembersFrom && i > 0 && (
              <p role="note" className="flex items-center gap-2 text-xs text-[var(--muted)]">
                <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
                <span className="max-w-[18rem] text-center">Ask only remembers your questions from here on. For something new, start a new chat.</span>
                <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
              </p>
            )}
            {m.role === 'user' ? (
              <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-[var(--info-bg)] px-3 py-2 text-sm text-[var(--foreground)]">{m.content}</div>
            ) : (
              <Answer m={m} />
            )}
          </div>
        ))}
        {pending && (
          <>
            <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-[var(--info-bg)] px-3 py-2 text-sm text-[var(--foreground)]">{pending.question}</div>
            <Answer m={pending.answer} pending />
          </>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="sticky bottom-0 -mx-2 mt-4 flex items-end gap-2 border-t border-[var(--border)] bg-[var(--background)] px-2 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:mx-0 sm:px-0"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, 500))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              ask(draft);
            }
          }}
          rows={1}
          placeholder={messages.length ? 'Ask a follow-up…' : 'Ask about the league…'}
          aria-label="Your question"
          className="max-h-32 min-h-[2.5rem] flex-1 resize-none rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] sm:text-sm"
        />
        <button type="submit" disabled={busy || !draft.trim()} className="h-10 shrink-0 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-40">
          Ask
        </button>
      </form>
      <p className="mt-1 text-[10px] text-[var(--muted)]">Answers come from an AI reading the league&apos;s data and can be wrong. Check the searches under each answer.</p>
    </div>
  );
}

/**
 * The Ask tab: your chats about the league, saved on this device. On a phone the list or one chat
 * at a time (chat 'new' for a new one); wider, the list beside the open chat.
 */
export default function AskTab({ chatId, onChat }: { chatId: string | null; onChat: (id: string | null, replace?: boolean) => void }) {
  const chats = useChats();
  const [undo, setUndo] = useState<Chat | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(t);
  }, [undo]);
  const open = chatId && chatId !== 'new' ? getChat(chatId) : undefined;
  // A link to a chat this device doesn't have: start a new one
  const showing = chatId === 'new' || !!open;
  const remove = (id: string) => {
    const gone = deleteChat(id);
    if (gone) setUndo(gone);
    if (id === chatId) onChat(null);
  };
  return (
    <div className="relative grid gap-6 md:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className={`${showing ? 'hidden md:block' : ''} md:sticky md:top-4 md:self-start`}>
        <ChatList chats={chats} current={open?.id ?? null} onOpen={(id) => onChat(id)} onNew={() => onChat('new')} onDelete={remove} />
      </aside>
      <section className={`${showing ? '' : 'hidden md:block'} min-w-0`}>
        <Conversation key={open?.id ?? 'new'} chat={open} onCreated={(id) => onChat(id, true)} onBack={() => onChat(null)} onDelete={remove} />
      </section>
      {undo && (
        <div role="status" className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full bg-[var(--foreground)] px-4 py-2 text-sm text-[var(--background)] shadow-lg">
          <span className="max-w-[12rem] truncate">Deleted “{undo.title}”</span>
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              restoreChat(undo);
              setUndo(null);
            }}
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}

/** The Ask shortcut, bottom right on every other tab: opens a new chat */
export function AskButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-blue-700"
      aria-label="Ask about the league"
    >
      <span aria-hidden>💬</span> Ask
    </button>
  );
}
