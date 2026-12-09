'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import ChatMarkdown from '@/components/ui/ChatMarkdown';
import Football from '@/components/ui/Football';
import { useMyTeam } from '@/hooks/useMyTeam';
import { usePlayoffOdds } from '@/hooks/useOddsData';
import type { AskEvent } from '@/lib/chat/ask';
import { activityFor } from '@/lib/chat/activity';
import { chatForDebugging } from '@/lib/chat/debugCopy';
import { ASK_DRAFT_EVENT, takeAskDraft } from '@/lib/chat/draft';
import { fitHistory, historyFor, type HistoryMessage } from '@/lib/chat/history';
import { limitsFor } from '@/lib/chat/limits';
import {
  deleteChat,
  getChat,
  newChatId,
  putChat,
  updateChat,
  questionTitle,
  renameChat,
  restoreChat,
  titleChat,
  useChats,
  type Chat,
  type StoredMessage,
  type ChatMode,
  type StoredQuery,
} from '@/lib/chat/chatStore';

type Phase = 'race' | 'season' | 'playoffs' | 'offseason';

/**
 * Starting points, by what people ask about, fitted to the moment: the playoff race in its last
 * weeks, the brackets while they're played, history and the draft in the offseason; about your
 * team when you've picked it
 */
function suggestions(phase: Phase, mine: boolean): Array<{ topic: string; questions: string[] }> {
  const now: Record<Phase, { topic: string; questions: string[] }> = {
    race: { topic: 'The playoff race', questions: mine ? ['How do I make the playoffs?', 'Who should I root for this week?'] : ['Who controls their own fate?', 'Who needs the most help to get in?'] },
    season: { topic: 'This season', questions: mine ? ['How is my team doing compared with its luck?', 'Who has my team traded with?'] : ['Who has been the unluckiest this season?', 'Best waiver pickup so far?'] },
    playoffs: { topic: 'The playoffs', questions: mine ? ['What are my title odds?', 'Am I in the toilet bowl?'] : ['Who is favored to win it all?', 'Who is most likely to finish last?'] },
    offseason: { topic: 'Looking back', questions: ['Every champion, year by year', 'Best draft pick of last season?'] },
  };
  return [
    now[phase],
    { topic: 'Records', questions: ['Highest-scoring defense in a season?', 'Biggest comeback ever?'] },
    { topic: 'Moves', questions: ['Best waiver pickup of all time?', 'Who won the most lopsided trade?'] },
    { topic: 'All-time', questions: ['All-time records, best to worst', 'Who has been the luckiest manager?'] },
  ];
}

/** Where the season is, from the playoff odds the site already loads */
function usePhase(): Phase {
  const { data } = usePlayoffOdds();
  if (!data) return 'offseason';
  if (data.status === 'in_progress') return data.remainingWeeks <= 3 ? 'race' : 'season';
  if (data.status === 'complete' && data.run && (data.run.champion === null || data.run.lastPlace === null)) return 'playoffs';
  return 'offseason';
}

/** A chat's messages as they go to the model: answers with their queries (failed ones and errors left out) */
function asHistory(messages: StoredMessage[], tone: ChatMode = 'normal'): { history: HistoryMessage[]; from: number } {
  const eligible = messages.map((m, i) => ({ m, i })).filter(({ m }) => !m.error && m.content);
  const history = eligible.map(({ m }) => ({
    role: m.role,
    content: m.content,
    ...(m.role === 'assistant' ? { queries: (m.queries ?? []).filter((q) => !q.error).map((q) => q.sql) } : {}),
  }));
  // Where what the model still sees begins, in the chat's own messages
  const { kept } = fitHistory(history, historyFor(tone));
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
function ChatMenu({ onRename, onDelete, onCopyDebug, label, className = '' }: { onRename: () => void; onDelete: () => void; onCopyDebug?: () => void; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    // It stays where it opened, so scrolling or resizing closes it
    const shut = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', shut, true);
    window.addEventListener('resize', shut);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('scroll', shut, true);
      window.removeEventListener('resize', shut);
    };
  }, [open]);
  const item = 'block w-full px-3 py-2.5 text-left text-sm hover:bg-[var(--hover)] md:py-2';
  // Placed on the screen (not inside the list, which scrolls and would clip it): below the button,
  // or above it near the bottom of the screen
  const [at, setAt] = useState<{ right: number; top?: number; bottom?: number }>({ right: 0 });
  const toggle = (button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    const right = window.innerWidth - r.right;
    setAt(window.innerHeight - r.bottom < 110 ? { right, bottom: window.innerHeight - r.top + 4 } : { right, top: r.bottom + 4 });
    setOpen((o) => !o);
  };
  return (
    <div ref={ref} className={`relative shrink-0 ${className}`}>
      <button
        type="button"
        aria-label={`Options for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          toggle(e.currentTarget);
        }}
        className="flex h-10 w-10 items-center justify-center rounded-md text-lg leading-none text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)] md:h-8 md:w-8"
      >
        ⋯
      </button>
      {open && (
        <div role="menu" style={at} className="fixed z-50 w-48 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--solid-elevated)] py-1 shadow-lg">
          <button type="button" role="menuitem" className={`${item} text-[var(--foreground)]`} onClick={(e) => { e.stopPropagation(); setOpen(false); onRename(); }}>
            Rename
          </button>
          {onCopyDebug && (
            <button type="button" role="menuitem" className={`${item} text-[var(--foreground)]`} onClick={(e) => { e.stopPropagation(); setOpen(false); onCopyDebug(); }}>
              Copy for debugging
            </button>
          )}
          <button type="button" role="menuitem" className={`${item} text-[var(--danger-text)]`} onClick={(e) => { e.stopPropagation(); setOpen(false); onDelete(); }}>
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

/** New chat: a pencil on a square */
function NewChatIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" />
      <path d="M17.5 3.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" />
    </svg>
  );
}

/** Your chats: a list of lines */
function ChatsIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden>
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  );
}

function ChatList({ chats, current, onOpen, onNew, onDelete }: { chats: Chat[]; current: string | null; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const busyIds = useAnsweringIds();
  return (
    <nav aria-label="Your chats" className="flex flex-col gap-2">
      <button type="button" onClick={onNew} className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--solid-elevated)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] shadow-sm hover:bg-[var(--hover)]">
        <NewChatIcon /> New chat
      </button>
      {chats.length > 0 && (
        <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--solid-elevated)]">
          {chats.map((c) => (
            // The open chat: tinted, with a bar down its edge; wider, a chat's ⋯ shows on hover
            <li key={c.id} className={`group flex items-center gap-1 pr-1 ${c.id === current ? 'bg-[var(--info-bg)] shadow-[inset_3px_0_0_var(--primary)]' : ''}`}>
              {renaming === c.id ? (
                <div className="flex flex-1 px-2 py-2">
                  <RenameField chat={c} onDone={() => setRenaming(null)} />
                </div>
              ) : (
                <button type="button" onClick={() => onOpen(c.id)} aria-current={c.id === current ? 'page' : undefined} className="min-w-0 flex-1 rounded-lg px-3 py-2.5 text-left hover:bg-[var(--hover)]">
                  <span className={`line-clamp-2 break-words text-sm leading-snug text-[var(--foreground)] ${c.id === current ? 'font-semibold' : 'font-medium'}`}>{c.mode === 'unhinged' && <span aria-label="Unhinged">🌶️ </span>}{c.title}</span>
                  <span className="block text-xs text-[var(--muted)]">
                    {busyIds.has(c.id) ? <span className="ask-shimmer">Answering…</span> : `${when(c.updatedAt)} · ${c.messages.length ? `${Math.ceil(c.messages.length / 2)} ${c.messages.length > 2 ? 'questions' : 'question'}` : 'not answered'}`}
                  </span>
                </button>
              )}
              <ChatMenu
                label={c.title}
                onRename={() => setRenaming(c.id)}
                onDelete={() => onDelete(c.id)}
                className={c.id === current ? '' : 'md:opacity-0 md:focus-within:opacity-100 md:group-hover:opacity-100'}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="px-1 text-xs text-[var(--muted)]">Chats are saved on this device only.</p>
    </nav>
  );
}

/** Unhinged mode's openers: the same data, aimed at people */
const UNHINGED_SUGGESTIONS: Array<{ topic: string; questions: string[] }> = [
  { topic: 'Roasts', questions: ['Roast the worst manager in league history', 'Who is the biggest fraud this season?'] },
  { topic: 'Receipts', questions: ['Which trade was outright robbery?', 'Whose draft was the biggest disaster?'] },
  { topic: 'Shame', questions: ['Who left the most points on the bench, ever?', 'Who chokes hardest in the playoffs?'] },
  { topic: 'Luck', questions: ['Who has been carried by luck the hardest?', 'Who got screwed by the schedule the worst?'] },
];

function Suggestions({ onAsk, mode, modeSwitch }: { onAsk: (q: string) => void; mode: ChatMode; modeSwitch?: React.ReactNode }) {
  const phase = usePhase();
  const me = useMyTeam();
  const groups = mode === 'unhinged' ? UNHINGED_SUGGESTIONS : suggestions(phase, me.rosterId !== null);
  return (
    <div className="space-y-4">
      {modeSwitch}
      {mode === 'unhinged' ? (
        <div>
          <h2 className="text-lg font-semibold text-[var(--foreground)]">Unhinged mode 🌶️</h2>
          <p className="text-sm text-[var(--muted)]">The same league data with the filter off: savage roasts and real adult humor. Runs on our own GPU, not the usual model.</p>
        </div>
      ) : (
        <div>
          <h2 className="text-lg font-semibold text-[var(--foreground)]">Ask about the league</h2>
          <p className="text-sm text-[var(--muted)]">Every Sleeper season week by week (2022 on), every NFL player under our scoring, trades, waivers, drafts, and the years before.</p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {groups.map((g, gi) => (
          <div key={g.topic}>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{g.topic}</h3>
            <div className="flex flex-col gap-1.5">
              {g.questions.map((q, qi) => (
                // On a phone: both of the first group's, one of each other's (they fit above the question box)
                <button key={q} type="button" onClick={() => onAsk(q)} className={`${gi > 0 && qi > 0 ? 'hidden md:block' : ''} rounded-lg border border-[var(--border)] px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--hover)]`}>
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

/** A dollar cost: fractions of a cent to four places ($0.0004), more to three */
function formatCost(c: number): string {
  return `$${c.toFixed(c < 0.01 ? 4 : 3)}`;
}

/** Text onto the clipboard (older browsers: a hidden text area) */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** Copy a question and its answer, ready to paste into the group chat */
function CopyButton({ question, answer }: { question: string; answer: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    // Plain text for a group chat: links as full addresses, no bold markers
    const plain = answer.replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (_, label, href) => `${label} (${window.location.origin}${href})`).replace(/\*\*([^*]+)\*\*/g, '$1');
    const text = `${question}\n\n${plain}\n\n(From Ask on ${window.location.origin})`;
    await copyText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button type="button" onClick={copy} className="min-h-10 rounded-md px-3 text-xs font-medium text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)] md:min-h-8 md:px-2" aria-live="polite">
      {copied ? '✓ Copied' : 'Copy'}
    </button>
  );
}

/**
 * Waiting for an answer: a football tumbling beside what Ask is doing (from its latest search), the
 * words shimmering, each new step sliding in, and the searches so far as dots.
 */
function Working({ queries, status }: { queries: StoredQuery[]; status: string | null }) {
  const doing = queries.length ? activityFor(queries[queries.length - 1].sql) : (status ?? 'Thinking');
  return (
    <div className="flex items-center gap-2.5 py-1" role="status">
      <span className="football-hop-small shrink-0">
        <Football className="football-tumble h-5 w-5" />
      </span>
      <span key={doing} className="ask-step min-w-0">
        <span className="ask-shimmer font-medium">{doing.replace(/…$/, '')}</span>
      </span>
      {queries.length > 0 && (
        <span className="flex shrink-0 gap-1" aria-label={`${queries.length} ${queries.length === 1 ? 'search' : 'searches'}`}>
          {queries.map((q, i) => (
            <span key={i} className={`ask-pip h-1.5 w-1.5 rounded-full ${q.error ? 'bg-amber-500' : 'bg-[var(--accent)]'}`} />
          ))}
        </span>
      )}
    </div>
  );
}

const PASS_KEY = 'tangy-ask-unhinged-pass';

/** The Unhinged passcode this device was unlocked with (null: locked) */
function readPass(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(PASS_KEY);
  } catch {
    return null;
  }
}

function writePass(pass: string | null) {
  try {
    if (pass) window.localStorage.setItem(PASS_KEY, pass);
    else window.localStorage.removeItem(PASS_KEY);
  } catch {
    // Storage blocked: asked again next visit
  }
}

/**
 * Normal or Unhinged, for a new chat (only while the owner's PC is online): picking Unhinged on a
 * locked device opens a passcode field in place
 */
function ModeSwitch({ mode, onMode, pass, onPass }: { mode: ChatMode; onMode: (m: ChatMode) => void; pass: string | null; onPass: (p: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const pick = (m: ChatMode) => {
    if (m === 'unhinged' && !pass) setAsking(true);
    else {
      setAsking(false);
      onMode(m);
    }
  };
  const unlock = async () => {
    setChecking(true);
    setError(null);
    try {
      const res = await fetch('/api/ask/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: code }) });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (body?.ok) {
        writePass(code.trim());
        onPass(code.trim());
        setAsking(false);
        onMode('unhinged');
      } else setError(body?.error ?? "Couldn't check that. Try again.");
    } catch {
      setError("Couldn't check that. Try again.");
    }
    setChecking(false);
  };
  const tab = (m: ChatMode, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === m}
      onClick={() => pick(m)}
      className={`min-h-9 rounded-full px-4 text-sm font-semibold transition-colors ${
        mode === m ? (m === 'unhinged' ? 'bg-orange-600 text-white' : 'bg-[var(--solid-elevated)] text-[var(--foreground)] shadow-sm') : 'text-[var(--muted)] hover:text-[var(--foreground)]'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="Chat mode" className="inline-flex gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
        {tab('normal', 'Normal')}
        {tab('unhinged', '🌶️ Unhinged')}
      </div>
      {asking && (
        <form
          className="flex max-w-sm flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) unlock();
          }}
        >
          <input
            autoFocus
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="League passcode"
            aria-label="Unhinged mode passcode"
            className="min-h-10 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] sm:text-sm"
          />
          <button type="submit" disabled={!code.trim() || checking} className="min-h-10 rounded-lg bg-orange-600 px-4 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50">
            {checking ? 'Checking…' : 'Unlock'}
          </button>
          <button type="button" onClick={() => setAsking(false)} className="min-h-10 rounded-lg px-2 text-sm text-[var(--muted)] hover:text-[var(--foreground)]">
            Cancel
          </button>
          {error && <p className="w-full text-xs text-[var(--danger-text)]">{error}</p>}
        </form>
      )}
    </div>
  );
}

function Answer({ m, pending, question, status, local, onRetry }: { m: StoredMessage; pending?: boolean; question?: string; status?: string | null; local?: boolean; onRetry?: () => void }) {
  const queries = m.queries ?? [];
  return (
    <div className="text-sm leading-relaxed text-[var(--foreground)]">
      {/* Links are clickable once checked: none while the answer is still coming */}
      {m.content ? <ChatMarkdown text={m.content} links={pending ? [] : m.links} /> : null}
      {pending && !m.content && <Working queries={queries} status={status ?? null} />}
      {/* Still writing: a dot pulsing where the next words come */}
      {pending && m.content && <span className="ask-writing mt-1 inline-block h-2 w-2 rounded-full bg-[var(--foreground)]" aria-hidden />}
      {m.error && <p className="text-[var(--danger-text)]">{m.error}</p>}
      {m.error && onRetry && (
        <button type="button" onClick={onRetry} className="mt-2 flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--border)] px-3 text-sm text-[var(--foreground)] hover:bg-[var(--hover)] md:min-h-8">
          <span aria-hidden>↻</span> Try again
        </button>
      )}
      {m.stopped && <p className="mt-1 text-xs italic text-[var(--muted)]">Stopped</p>}
      {!pending && (queries.length > 0 || (m.content && question)) && (
        <div className="mt-1 flex items-start gap-2">
          {queries.length > 0 && (
        <details className="flex-1 text-xs text-[var(--muted)]">
          <summary className="flex min-h-10 cursor-pointer select-none items-center rounded-md hover:text-[var(--foreground)] md:min-h-8">How I found this</summary>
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
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {/* What this answer cost and how long it took (answers from before this was kept show nothing) */}
            {(m.debug?.cost != null || (local && m.debug?.ms != null)) && (
              <span className="text-xs tabular-nums text-[var(--muted)]" title={local ? 'Answered on our own GPU (free), and how long it took' : 'What this answer cost to work out, and how long it took'}>
                {local ? 'local' : formatCost(m.debug!.cost!)}
                {m.debug?.ms != null && ` · ${Math.round(m.debug.ms / 1000)} s`}
              </span>
            )}
            {m.content && question && <CopyButton question={question} answer={m.content} />}
          </span>
        </div>
      )}
    </div>
  );
}

/** Answers on their way, by chat: deleting a chat stops its answer */
const inFlight = new Map<string, AbortController>();

/**
 * Each chat's answer in progress (its question, the answer so far, what it's doing), kept outside
 * the chat's view: switching to another chat or tab and back finds it still coming, and the list
 * shows which chats are answering. It lasts as long as the page (a reload stops it).
 */
interface Answering {
  question: string;
  answer: StoredMessage;
  status: string | null;
}
const answering = new Map<string, Answering>();
const answeringListeners = new Set<() => void>();
let answeringVersion = 0;

function setAnswering(id: string, update: ((a: Answering) => Answering) | Answering | null) {
  const current = answering.get(id);
  if (update === null) answering.delete(id);
  else if (typeof update === 'function') {
    if (!current) return;
    answering.set(id, update(current));
  } else answering.set(id, update);
  answeringVersion++;
  answeringListeners.forEach((l) => l());
}

const subscribeAnswering = (l: () => void) => {
  answeringListeners.add(l);
  return () => answeringListeners.delete(l);
};

/** The answer coming for this chat, if any */
function useAnswering(id: string | null): Answering | null {
  return useSyncExternalStore(
    subscribeAnswering,
    () => (id ? (answering.get(id) ?? null) : null),
    () => null
  );
}

/** Which chats are answering (for the list) */
function useAnsweringIds(): Set<string> {
  useSyncExternalStore(subscribeAnswering, () => answeringVersion, () => 0);
  return new Set(answering.keys());
}

/** Stop: a square */
function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden>
      <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
    </svg>
  );
}

/** One chat: its messages, the answer being written, and the question box (kept at the bottom of the screen) */
function Conversation({ chat, chatCount, pcOnline, onCreated, onWithdrawn, onChats, onNew, onDelete }: { chat: Chat | undefined; chatCount: number; pcOnline: boolean; onCreated: (id: string) => void; onWithdrawn: () => void; onChats: () => void; onNew: () => void; onDelete: (id: string) => void }) {
  const me = useMyTeam();
  // A new chat's mode (Unhinged only while the PC is online); a chat keeps the mode it started in
  const [newMode, setNewMode] = useState<ChatMode>('normal');
  const [pass, setPass] = useState<string | null>(readPass);
  const mode: ChatMode = chat ? (chat.mode ?? 'normal') : pcOnline && pass ? newMode : 'normal';
  const unhinged = mode === 'unhinged';
  // A question from the site's search starts the box filled in
  const [draft, setDraft] = useState(() => (chat ? '' : takeAskDraft()));
  useEffect(() => {
    const onDraft = (e: Event) => {
      const q = (e as CustomEvent<string>).detail;
      if (!q) return;
      takeAskDraft();
      setDraft(q);
      inputRef.current?.focus();
    };
    window.addEventListener(ASK_DRAFT_EVENT, onDraft);
    return () => window.removeEventListener(ASK_DRAFT_EVENT, onDraft);
  }, []);
  // A new chat gets its id when its first question goes; until the view catches up, it's this
  const [ownId, setOwnId] = useState<string | null>(null);
  const viewId = chat?.id ?? ownId;
  const live = useAnswering(viewId);
  const pending = live ? { question: live.question, answer: live.answer } : null;
  const status = live?.status ?? null;
  const [renaming, setRenaming] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The question box grows with its text (a long question, or Shift+Enter for a new line), up to
  // about six lines, then scrolls
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    // Empty: one line (measuring before the layout settles could make it tall)
    if (!draft) {
      el.style.height = '';
      el.style.overflowY = 'hidden';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 160)}px`;
    el.style.overflowY = el.scrollHeight + 2 > 160 ? 'auto' : 'hidden';
  }, [draft]);
  const busy = pending !== null;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stop = () => {
    if (!viewId) return;
    inFlight.get(viewId)?.abort();
    // Unhinged: the server doesn't always notice the page letting go, so tell it, and through it the
    // owner's PC, to stop working on this answer
    const id = answering.get(viewId)?.answer.debug?.id;
    if (unhinged && id && pass) {
      fetch('/api/ask/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, passcode: pass }) }).catch(() => {});
    }
  };
  // The whole chat as text for debugging (the chat's ⋯ menu), with a moment's confirmation
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), note.ok ? 2500 : 5000);
    return () => clearTimeout(t);
  }, [note]);
  const copyForDebugging = async () => {
    if (!chat) return;
    await copyText(
      chatForDebugging(chat, {
        url: window.location.href,
        version: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
        myUserId: me.userId,
        userAgent: navigator.userAgent,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        remembersFrom: asHistory(chat.messages, chat.mode).from,
      })
    );
    setNote({ text: 'Copied the whole chat for debugging', ok: true });
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [chat?.messages.length, pending?.answer.content, pending?.answer.queries?.length]);

  const ask = async (question: string, opts: { retry?: boolean } = {}) => {
    const q = question.trim();
    if (!q || busy) return;
    if (!opts.retry) setDraft('');
    // Asked again after an error: the failed question and its error go, and it's asked as new
    const before = opts.retry ? (chat?.messages ?? []).slice(0, -2) : (chat?.messages ?? []);
    if (opts.retry && chat) updateChat(chat.id, (c) => ({ ...c, messages: c.messages.slice(0, -2) }));
    // Only what the model will see (the server keeps to the same budget whatever it's sent)
    const history = fitHistory(asHistory(before, mode).history, historyFor(mode)).kept;
    // A new chat is saved with its first question, named after it until the model's title comes
    let id = chat?.id;
    const startsChat = !id;
    if (!id) {
      id = newChatId();
      const now = Date.now();
      putChat(id, () => ({ id: id!, title: questionTitle(q), titleFrom: 'question', createdAt: now, updatedAt: now, messages: [], mode }));
      setOwnId(id);
      onCreated(id);
    }
    const chatId = id;
    const control = new AbortController();
    inFlight.set(chatId, control);
    const started = Date.now();
    const answer: StoredMessage = { role: 'assistant', content: '', queries: [], debug: {} };
    setAnswering(chatId, { question: q, answer, status: null });
    const show = (f: (a: StoredMessage) => StoredMessage) => setAnswering(chatId, (p) => ({ ...p, answer: f(p.answer) }));
    let final: StoredMessage = answer;
    let withdrawn = false;
    const track = (f: (a: StoredMessage) => StoredMessage) => {
      final = f(final);
      show(() => final);
    };
    // The screen stays on while an answer comes (a phone that locks drops the connection, and with it
    // the answer); taken again if the page comes back while it's still coming
    const wake: { lock: WakeLockSentinel | null } = { lock: null };
    const keepAwake = async () => {
      try {
        if (!document.hidden && (!wake.lock || wake.lock.released)) wake.lock = (await navigator.wakeLock?.request('screen')) ?? null;
      } catch {
        // Not supported, or refused (low battery mode): the answer just goes on without it
      }
    };
    // Whether the page went to the background during this try (a locked phone, another app)
    let wentAway = document.hidden;
    const onVisibility = () => {
      if (document.hidden) wentAway = true;
      else keepAwake();
    };
    document.addEventListener('visibilitychange', onVisibility);
    keepAwake();
    for (let attempt = 0; ; attempt++) {
      let dropped = false;
      try {
        const res = await fetch('/api/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages: [...history, { role: 'user', content: q }], myUserId: me.userId, ...(unhinged ? { mode: 'unhinged', passcode: pass } : {}) }),
          signal: control.signal,
        });
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
          // The PC busy or off, or the passcode no longer right: nothing was asked, so the question
          // goes back in the box (as a Stop before any answer does)
          if (body?.code === 'busy' || body?.code === 'offline' || body?.code === 'passcode') {
            if (body.code === 'passcode') {
              writePass(null);
              setPass(null);
            }
            setNote({ text: body.error ?? 'The unhinged bot is offline right now.', ok: false });
            withdrawn = true;
            control.abort();
          } else track((a) => ({ ...a, error: body?.error ?? 'Something went wrong.' }));
        } else {
          let finished = false;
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
              else if (e.type === 'error') {
                finished = true;
                track((a) => ({ ...a, error: e.message }));
              } else if (e.type === 'done') {
                finished = true;
                track((a) => ({ ...a, debug: { ...a.debug, cost: e.cost } }));
              } else if (e.type === 'start') track((a) => ({ ...a, debug: { ...a.debug, id: e.id, model: e.model } }));
              else if (e.type === 'status') {
                setAnswering(chatId, (p) => ({ ...p, status: e.text }));
                track((a) => ({ ...a, debug: { ...a.debug, status: e.text } }));
              }
              else if (e.type === 'links') track((a) => ({ ...a, links: e.ok }));
              else if (e.type === 'title') titleChat(chatId, e.title);
            }
          }
          // Cut off: by the page going to the background (asked again below), or by the server running
          // out of time (say so, rather than wait forever)
          if (!finished && !control.signal.aborted) {
            if (wentAway && attempt === 0) dropped = true;
            else track((a) => ({ ...a, error: 'That took too long and was cut off. Try again: the next one is faster.' }));
          }
        }
      } catch {
        if (!control.signal.aborted) {
          if (wentAway && attempt === 0) dropped = true;
          else track((a) => ({ ...a, error: "Couldn't reach the Ask bot." }));
        }
      }
      if (!dropped) break;
      // The phone locked or the app was left mid-answer, which dropped it: once the page is back,
      // the same question goes again (Stop meanwhile ends it)
      final = { ...answer, debug: {} };
      show(() => final);
      setAnswering(chatId, (p) => ({ ...p, status: 'Your phone went to sleep and dropped the answer. Asking again…' }));
      await new Promise<void>((resolve) => {
        const back = () => {
          if (document.hidden && !control.signal.aborted) return;
          document.removeEventListener('visibilitychange', back);
          resolve();
        };
        document.addEventListener('visibilitychange', back);
        control.signal.addEventListener('abort', back);
        back();
      });
      if (control.signal.aborted) break;
      wentAway = false;
      keepAwake();
    }
    document.removeEventListener('visibilitychange', onVisibility);
    wake.lock?.release().catch(() => {});
    inFlight.delete(chatId);
    final = { ...final, debug: { ...final.debug, ms: Date.now() - started, at: started } };
    const stopped = control.signal.aborted;
    if (withdrawn || (stopped && !final.content.trim())) {
      // Stopped before a word of the answer: the question is taken back, into the box to change or
      // send again, and a chat it started goes with it (unless it was deleted, which stopped it)
      const deleted = !getChat(chatId);
      if (startsChat && !deleted) {
        deleteChat(chatId);
        if (mounted.current) onWithdrawn();
      }
      setAnswering(chatId, null);
      // Back in the box, if this chat is still the one on screen
      if (!deleted && mounted.current) setDraft(q);
      inputRef.current?.focus();
      return;
    }
    // Stopped partway: what was written stays, marked, its links left as plain text (not checked)
    const saved: StoredMessage = stopped ? { ...final, stopped: true, links: [], error: undefined } : final;
    updateChat(chatId, (c) => ({ ...c, updatedAt: Date.now(), messages: [...c.messages, { role: 'user', content: q }, saved] }));
    setAnswering(chatId, null);
    inputRef.current?.focus();
  };

  const messages = chat?.messages ?? [];
  const empty = !messages.length && !pending;
  // The chat's cost so far, from the answers that kept theirs
  const costs = messages.map((m) => m.debug?.cost).filter((c): c is number => typeof c === 'number');
  const chatCost = costs.length ? costs.reduce((a, b) => a + b, 0) : null;
  // Messages before this one aren't sent with the next question any more
  const remembersFrom = asHistory(messages, mode).from;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* On a phone: your chats and a new one either side of the chat's name (wider, the list is beside it) */}
      <div className={`mb-3 flex shrink-0 items-center gap-1 border-b border-[var(--border)] pb-2 ${chat || pending ? '' : 'md:hidden'}`}>
        <button type="button" onClick={onChats} className="relative -ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--foreground)] hover:bg-[var(--hover)] md:hidden" aria-label={`Your chats (${chatCount})`}>
          <ChatsIcon />
          {chatCount > 0 && (
            <span className="absolute right-0.5 top-0.5 min-w-[1.125rem] rounded-full bg-[var(--neutral-bg)] px-1 text-center text-[10px] font-semibold leading-[1.125rem] text-[var(--neutral-text)]" aria-hidden>
              {chatCount}
            </span>
          )}
        </button>
        {chat && renaming ? (
          <RenameField chat={chat} onDone={() => setRenaming(false)} />
        ) : (
          <h2 className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold text-[var(--foreground)]">
            <span className="truncate">{chat?.title ?? ''}</span>
            {unhinged && (chat || pending) && <span className="shrink-0 rounded-full bg-[var(--warning-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--warning-text)]">🌶️ Unhinged</span>}
          </h2>
        )}
        {chat && !renaming && <ChatMenu label={chat.title} onRename={() => setRenaming(true)} onDelete={() => onDelete(chat.id)} onCopyDebug={copyForDebugging} />}
        {(chat || pending) && (
          <button type="button" onClick={onNew} className="-mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--foreground)] hover:bg-[var(--hover)] md:hidden" aria-label="New chat">
            <NewChatIcon className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Only the messages scroll; the chat's name and the question box stay put */}
      <div className="ask-scroll -mx-2 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-2" aria-live="polite">
        {/* A new chat: on a phone its suggestions sit just above the question box (in thumb's reach);
            wider, at the top, where the eye starts */}
        {empty && (
          <div className="mt-auto md:mt-2">
            <Suggestions
              onAsk={ask}
              mode={mode}
              modeSwitch={pcOnline ? <ModeSwitch mode={mode} onMode={setNewMode} pass={pass} onPass={setPass} /> : undefined}
            />
          </div>
        )}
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
              <div className={`ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm px-3 py-2 text-sm text-[var(--foreground)] ${unhinged ? 'bg-orange-500/15' : 'bg-[var(--info-bg)]'}`}>{m.content}</div>
            ) : (
              <Answer
                m={m}
                local={unhinged}
                question={messages[i - 1]?.role === 'user' ? messages[i - 1].content : undefined}
                // A failed last answer can be asked again, as is
                onRetry={m.error && i === messages.length - 1 && messages[i - 1]?.role === 'user' && !busy ? () => ask(messages[i - 1].content, { retry: true }) : undefined}
              />
            )}
          </div>
        ))}
        {pending && (
          <>
            <div className={`ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm px-3 py-2 text-sm text-[var(--foreground)] ${unhinged ? 'bg-orange-500/15' : 'bg-[var(--info-bg)]'}`}>{pending.question}</div>
            <Answer m={pending.answer} local={unhinged} pending status={status} />
          </>
        )}
        <div ref={endRef} />
      </div>

      {unhinged && chat && !pcOnline && !busy ? (
        // An unhinged chat with the PC off: readable, not answerable (it never falls back to OpenRouter)
        <p role="note" className="-mx-2 mt-3 shrink-0 border-t border-[var(--border)] px-2 pt-3 text-center text-sm text-[var(--muted)] sm:mx-0 sm:px-0">
          🌶️ The unhinged bot is offline right now. This chat picks up again when it&apos;s back.
        </p>
      ) : (
      <form
        className="-mx-2 mt-3 flex shrink-0 items-end gap-2 border-t border-[var(--border)] px-2 pt-3 sm:mx-0 sm:px-0"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, limitsFor(mode).questionChars))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              ask(draft);
            } else if (e.key === 'Escape' && busy) stop();
          }}
          rows={1}
          placeholder={unhinged ? (messages.length ? 'Keep it coming…' : 'Talk your trash…') : messages.length ? 'Ask a follow-up…' : 'Ask about the league…'}
          aria-label="Your question"
          className="min-h-[2.5rem] flex-1 resize-none rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] sm:text-sm"
        />
        {/* While an answer comes, the button stops it (Escape does too) */}
        {busy ? (
          <button type="button" onClick={stop} aria-label="Stop the answer" title="Stop (Esc)" className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--solid-elevated)] px-3.5 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--hover)]">
            <StopIcon /> Stop
          </button>
        ) : (
          <button type="submit" disabled={!draft.trim()} className={`h-10 shrink-0 rounded-lg px-4 text-sm font-semibold text-white disabled:bg-[var(--neutral-bg)] disabled:text-[var(--muted)] ${unhinged ? 'bg-orange-600 hover:bg-orange-700' : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)]'}`}>
            Ask
          </button>
        )}
      </form>
      )}
      <p className="mt-1.5 shrink-0 text-center text-[11px] text-[var(--muted)]">
        {unhinged ? 'Unhinged · adult humor · runs on our own GPU. Check the searches under each answer.' : 'Ask can be wrong. Check the searches under each answer.'}
        {chatCost !== null && !unhinged && <span className="tabular-nums"> · This chat: {formatCost(chatCost)}</span>}
      </p>
      {note && (
        <div role="status" className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-40 max-w-[90vw] -translate-x-1/2 rounded-full bg-[var(--foreground)] px-4 py-2 text-center text-sm text-[var(--background)] shadow-lg">
          {note.ok ? '✓ ' : ''}
          {note.text}
        </div>
      )}
    </div>
  );
}

/** How lately a chat must have been open for the Ask tab to reopen it */
const RECENT_CHAT_MS = 60 * 60_000;
const LAST_CHAT_KEY = 'tangy-ask-last-chat';

function readLastChat(): { id: string; at: number } | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(LAST_CHAT_KEY) ?? 'null') as { id?: unknown; at?: unknown } | null;
    return v && typeof v.id === 'string' && typeof v.at === 'number' ? { id: v.id, at: v.at } : null;
  } catch {
    return null;
  }
}

/** The chat open now (null: a new chat), and when: kept fresh while it's open */
function writeLastChat(id: string | null) {
  try {
    if (id) window.localStorage.setItem(LAST_CHAT_KEY, JSON.stringify({ id, at: Date.now() }));
    else window.localStorage.removeItem(LAST_CHAT_KEY);
  } catch {
    // Storage blocked: Ask opens on a new chat each time
  }
}

/**
 * The Ask tab: your chats about the league, saved on this device. On a phone it opens on a new chat,
 * ready to type, with your chats behind a button (chat=list, so back returns to the chat); wider,
 * the list beside the open chat.
 */
export default function AskTab({ chatId, onChat }: { chatId: string | null; onChat: (id: string | null, replace?: boolean) => void }) {
  const chats = useChats();
  const [pcOnline, setPcOnline] = useState(false);
  // The tab fills the screen below the site's header and only the chat scrolls, not the page
  const rootRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    const fit = () => {
      const el = rootRef.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const top = box.top + window.scrollY;
      // Whatever sits below the tab (the credits line) stays on screen too
      const below = document.querySelector('body > footer')?.getBoundingClientRect().height ?? 0;
      setHeight(Math.max(360, Math.floor(window.innerHeight - top - below)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  // Start the league's database building now, so it's ready by the time a question is typed
  useEffect(() => {
    const check = (warm: boolean) =>
      fetch(warm ? '/api/ask?warm=1' : '/api/ask', { cache: 'no-store' })
        .then((r) => r.json())
        .then((b: { unhinged?: string | null }) => setPcOnline(b.unhinged === 'online'))
        .catch(() => setPcOnline(false));
    check(true);
    // Whether the owner's PC is online (Unhinged mode), again each minute while Ask is open
    const t = setInterval(() => check(false), 60_000);
    return () => clearInterval(t);
  }, []);
  const [undo, setUndo] = useState<Chat | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(t);
  }, [undo]);
  // chat=list: the chats, full screen on a phone (wider, they're always beside the chat)
  const listing = chatId === 'list';
  const open = chatId && chatId !== 'new' && !listing ? getChat(chatId) : undefined;
  // Coming back to Ask (no chat in the address): the chat you were in, if it was lately; a new
  // chat chosen on purpose is remembered too, so it isn't swapped for an older one
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (chatId !== null) return;
    const last = readLastChat();
    if (last && Date.now() - last.at < RECENT_CHAT_MS && getChat(last.id)) onChat(last.id, true);
  }, [chatId, onChat]);
  const openId = open?.id ?? null;
  useEffect(() => {
    if (openId) writeLastChat(openId);
    else if (chatId === 'new') writeLastChat(null);
    // Leaving it (for another chat or tab): it was open until now
    return () => {
      if (openId) writeLastChat(openId);
    };
  }, [openId, chatId]);
  // Which chat view is showing: each new chat gets a fresh one, and keeps it once its first question
  // saves it (a fresh view then would lose the answer streaming in)
  const [newView, setNewView] = useState(0);
  const [savedFromNew, setSavedFromNew] = useState<{ id: string; view: number } | null>(null);
  const viewKey = open ? (savedFromNew?.id === open.id ? `new-${savedFromNew.view}` : open.id) : `new-${newView}`;
  const startNew = () => {
    setNewView((v) => v + 1);
    onChat('new');
  };
  const remove = (id: string) => {
    // An answer still coming for it stops too
    inFlight.get(id)?.abort();
    const gone = deleteChat(id);
    if (gone) setUndo(gone);
    if (id === chatId) onChat(null);
  };
  return (
    <div ref={rootRef} className="relative grid gap-6 bg-[var(--background)] md:grid-cols-[17rem_minmax(0,1fr)]" style={height ? { height } : undefined}>
      <aside className={`${listing ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-col md:flex`}>
        {/* On a phone the list has its own screen: the way back to the chat */}
        <div className="mb-3 flex items-center gap-2 border-b border-[var(--border)] pb-2 md:hidden">
          <button type="button" onClick={() => window.history.back()} className="-ml-2 min-h-10 rounded-md px-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--hover)]" aria-label="Back to the chat">
            ‹ Back
          </button>
          <h2 className="text-base font-semibold text-[var(--foreground)]">Your chats</h2>
        </div>
        <div className="ask-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <ChatList chats={chats} current={open?.id ?? null} onOpen={(id) => onChat(id)} onNew={startNew} onDelete={remove} />
        </div>
      </aside>
      <section className={`${listing ? 'hidden md:block' : ''} min-h-0 min-w-0`}>
        <Conversation
          key={viewKey}
          chat={open}
          chatCount={chats.length}
          pcOnline={pcOnline}
          onCreated={(id) => {
            setSavedFromNew({ id, view: newView });
            onChat(id, true);
          }}
          onWithdrawn={() => {
            // Its first question taken back: the empty new chat again (same view, the question in its box)
            setSavedFromNew(null);
            onChat('new', true);
          }}
          onChats={() => onChat('list')}
          onNew={startNew}
          onDelete={remove}
        />
      </section>
      {undo && (
        // Above the question box, which sits at the bottom of the screen
        <div role="status" className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full bg-[var(--foreground)] px-4 py-2 text-sm text-[var(--background)] shadow-lg">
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
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 flex items-center gap-1.5 rounded-full bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-white shadow-lg ring-1 ring-black/10 hover:bg-[var(--primary-hover)]"
      aria-label="Ask about the league"
    >
      <span aria-hidden>💬</span> Ask
    </button>
  );
}

const INTRO_KEY = 'tangy-ask-intro-seen';

/** The once-only note on Overview when Ask arrives: dismissed for good on this device */
export function AskIntro({ onOpen }: { onOpen: () => void }) {
  // Read once when it first shows (the app draws Overview only in the browser, after the league loads)
  const [show, setShow] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(INTRO_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const dismiss = () => {
    setShow(false);
    try {
      window.localStorage.setItem(INTRO_KEY, '1');
    } catch {
      // Storage blocked: it shows again next visit
    }
  };
  if (!show) return null;
  return (
    <div role="note" className="flex items-start gap-3 rounded-lg border border-blue-500/40 bg-[var(--info-bg)] px-4 py-3">
      <span aria-hidden className="text-xl leading-none">💬</span>
      <div className="min-w-0 flex-1 text-sm text-[var(--foreground)]">
        <p className="font-semibold">New: ask anything about the league</p>
        <p className="text-[var(--muted)]">Records, rivalries, trades, waivers, the playoff race: every season since 2022, plus the years before.</p>
        <button
          type="button"
          onClick={() => {
            dismiss();
            onOpen();
          }}
          className="mt-2 rounded-md bg-[var(--primary)] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[var(--primary-hover)]"
        >
          Try it
        </button>
      </div>
      <button type="button" onClick={dismiss} aria-label="Dismiss" className="-mr-1 -mt-1 rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]">
        ✕
      </button>
    </div>
  );
}
