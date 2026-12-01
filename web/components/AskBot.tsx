'use client';

import { useEffect, useRef, useState } from 'react';
import ChatMarkdown from '@/components/ui/ChatMarkdown';
import { useBackToClose } from '@/hooks/useBackToClose';
import { useMyTeam } from '@/hooks/useMyTeam';
import type { AskEvent } from '@/lib/chat/ask';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  /** The queries behind an answer, for "How I found this" */
  queries?: Array<{ sql: string; rows: number; error?: string }>;
  error?: string;
  pending?: boolean;
}

const SUGGESTIONS = [
  'Highest-scoring defense in a season?',
  'Who left the most points on the bench this year?',
  'Best waiver pickup of all time?',
  'All-time records, best to worst',
];

/** The chat itself, in a sheet: a bottom sheet on a phone, a panel on wider screens */
function AskSheet({ onClose }: { onClose: () => void }) {
  useBackToClose(onClose);
  const me = useMyTeam();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    inputRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [turns]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    setDraft('');
    setBusy(true);
    const history = turns.filter((t) => !t.error && t.content).map(({ role, content }) => ({ role, content }));
    setTurns((t) => [...t, { role: 'user', content: q }, { role: 'assistant', content: '', queries: [], pending: true }]);
    const update = (f: (t: Turn) => Turn) => setTurns((all) => [...all.slice(0, -1), f(all[all.length - 1])]);
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [...history, { role: 'user', content: q }], myUserId: me.userId }),
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        update((t) => ({ ...t, pending: false, error: body?.error ?? 'Something went wrong.' }));
        return;
      }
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
          if (e.type === 'text') update((t) => ({ ...t, content: t.content + e.delta }));
          // Text written before a query was the model thinking aloud: the answer starts after it
          else if (e.type === 'query') update((t) => ({ ...t, content: '', queries: [...(t.queries ?? []), { sql: e.sql, rows: e.rows, error: e.error }] }));
          else if (e.type === 'error') update((t) => ({ ...t, pending: false, error: e.message }));
          else if (e.type === 'done') update((t) => ({ ...t, pending: false }));
        }
      }
      update((t) => ({ ...t, pending: false }));
    } catch {
      update((t) => ({ ...t, pending: false, error: "Couldn't reach the Ask bot." }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ask about the league"
        className="flex h-[88dvh] w-full max-w-xl flex-col rounded-t-xl border border-[var(--border)] bg-[var(--solid-elevated)] shadow-2xl sm:h-[80vh] sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-[var(--foreground)]">Ask about the league</h2>
            <p className="text-xs text-[var(--muted)]">Every season since 2022, week by week, plus the years before</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 rounded-md p-2 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)]">
            ✕
          </button>
        </div>

        <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
          {turns.length === 0 && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--muted)]">
                Records, players, trades, waivers, drafts, playoffs: ask anything the league&apos;s history can answer.
              </p>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => ask(s)}
                    className="rounded-full border border-[var(--border)] px-3 py-1.5 text-left text-sm text-[var(--foreground)] hover:bg-[var(--hover)]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map((t, i) =>
            t.role === 'user' ? (
              <div key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-[var(--info-bg)] px-3 py-2 text-sm text-[var(--foreground)]">
                {t.content}
              </div>
            ) : (
              <div key={i} className="text-sm leading-relaxed text-[var(--foreground)]">
                {t.content ? <ChatMarkdown text={t.content} /> : null}
                {t.pending && !t.content && (
                  <p className="text-[var(--muted)]">
                    {t.queries?.length ? `Looking through the records (${t.queries.length} ${t.queries.length === 1 ? 'search' : 'searches'})…` : 'Thinking…'}
                  </p>
                )}
                {t.error && <p className="text-[var(--danger-text,#dc2626)]">{t.error}</p>}
                {!t.pending && !!t.queries?.length && (
                  <details className="mt-2 text-xs text-[var(--muted)]">
                    <summary className="cursor-pointer select-none">How I found this</summary>
                    <ol className="mt-1 space-y-2">
                      {t.queries.map((q, k) => (
                        <li key={k}>
                          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-[var(--surface)] p-2 font-mono text-[11px]">{q.sql}</pre>
                          <span>{q.error ? `Error: ${q.error}` : `${q.rows} ${q.rows === 1 ? 'row' : 'rows'}`}</span>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </div>
            )
          )}
        </div>

        <form
          className="flex items-end gap-2 border-t border-[var(--border)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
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
            placeholder="Ask about the league…"
            aria-label="Your question"
            className="max-h-32 min-h-[2.5rem] flex-1 resize-none rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] sm:text-sm"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="h-10 shrink-0 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-40"
          >
            Ask
          </button>
        </form>
        <p className="px-4 pb-2 text-[10px] text-[var(--muted)]">Answers come from an AI reading the league&apos;s data and can be wrong. Check the queries under each answer.</p>
      </div>
    </div>
  );
}

/** The Ask button, bottom right on every page, shown only once Ask is switched on (an OpenRouter key is set) */
export default function AskBot() {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    fetch('/api/ask')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { enabled?: boolean } | null) => setEnabled(!!d?.enabled))
      .catch(() => setEnabled(false));
  }, []);
  if (!enabled) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-blue-700"
        aria-label="Ask about the league"
      >
        <span aria-hidden>💬</span> Ask
      </button>
      {open && <AskSheet onClose={() => setOpen(false)} />}
    </>
  );
}
