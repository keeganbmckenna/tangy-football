'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { useBackToClose } from '@/hooks/useBackToClose';
import { search, type SearchFilter, type SearchResult, type SitePage } from '@/lib/search';
import type { SearchIndex, SearchPlayer } from '@/lib/searchIndex';

/** What a chosen result does (the app's own navigation) */
export interface SearchActions {
  onPlayer: (id: string) => void;
  onManager: (userId: string) => void;
  onPage: (page: SitePage) => void;
  onSeason: (season: string) => void;
  /** Ask the league chat (Tangy's Ask tab), when it's on */
  onAsk?: (question: string) => void;
}

// The index, fetched once per visit (and again after a failure)
let indexPromise: Promise<SearchIndex> | null = null;
function loadIndex(url: string): Promise<SearchIndex> {
  indexPromise ??= fetch(url)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .catch((e) => {
      indexPromise = null;
      throw e;
    });
  return indexPromise;
}

const RECENT_KEY = 'search-recent';
const MAX_RECENT = 6;
function readRecent(): SearchResult[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}
function saveRecent(r: SearchResult) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([r, ...readRecent().filter((x) => x.key !== r.key)].slice(0, MAX_RECENT)));
  } catch {
    // Private browsing: no recent searches
  }
}

/**
 * Run fn once the closed dialog's history entry is gone (hooks/useBackToClose.ts takes it off with
 * an asynchronous back): navigating before then would have that back undo the navigation
 */
function afterClose(fn: () => void) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', run);
    fn();
  };
  window.addEventListener('popstate', run);
  window.setTimeout(run, 400);
}

const FILTERS: Array<{ id: SearchFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'player', label: 'Players' },
  { id: 'manager', label: 'Managers' },
  { id: 'page', label: 'Pages' },
];

function initials(name: string) {
  return name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

function Thumb({ src, name, round = true, contain = false }: { src: string | null; name: string; round?: boolean; contain?: boolean }) {
  const [failed, setFailed] = useState(false);
  const shape = round ? 'rounded-full' : 'rounded-md';
  if (!src || failed) {
    return <div className={`flex h-9 w-9 shrink-0 items-center justify-center ${shape} bg-[var(--neutral-bg)] text-xs font-semibold text-[var(--muted)]`}>{initials(name)}</div>;
  }
  return (
    <Image
      src={src}
      alt=""
      width={36}
      height={36}
      unoptimized
      loading="lazy"
      onError={() => setFailed(true)}
      className={`h-9 w-9 shrink-0 ${shape} bg-[var(--neutral-bg)] ${contain ? 'object-contain p-1' : 'object-cover'}`}
    />
  );
}

function playerPhoto(p: SearchPlayer) {
  return p.p === 'DEF' ? `https://sleepercdn.com/images/team_logos/nfl/${p.i.toLowerCase()}.png` : `https://sleepercdn.com/content/nfl/players/thumb/${p.i}.jpg`;
}

function playerSub(p: SearchPlayer) {
  if (p.x) return `${p.p} · retired`;
  if (!p.t) return [p.p, 'no NFL team', p.o ? `on ${p.o}` : ''].filter(Boolean).join(' · ');
  const parts = [p.p, p.t, p.o ? `on ${p.o}` : 'free agent'];
  if (p.s) parts.push(`${p.s.toLocaleString(undefined, { maximumFractionDigits: 1 })} pts`);
  return parts.join(' · ');
}

/** A result's picture, title and line under it */
function Row({ r }: { r: SearchResult }) {
  let thumb, title: string, sub: string;
  switch (r.kind) {
    case 'player':
      thumb = <Thumb src={playerPhoto(r.player)} name={r.player.n} contain={r.player.p === 'DEF'} />;
      title = r.player.n;
      sub = playerSub(r.player);
      break;
    case 'manager': {
      const m = r.manager;
      thumb = <Thumb src={m.avatarUrl} name={m.firstName ?? m.name} />;
      title = m.firstName ? `${m.firstName}` : m.name;
      const years = m.from && m.to ? (m.from === m.to ? m.from : `${m.from}–${m.to}`) : '';
      sub = [r.via && r.via !== m.teams[0] ? `was “${r.via}”` : m.teams[0], years, m.titles ? `${m.titles} title${m.titles > 1 ? 's' : ''} 🏆` : ''].filter(Boolean).join(' · ');
      break;
    }
    case 'page':
      thumb = <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--neutral-bg)] text-lg" aria-hidden>{r.page.icon}</div>;
      title = r.page.name;
      sub = r.page.sub;
      break;
    case 'season':
      thumb = <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--neutral-bg)] text-lg" aria-hidden>📅</div>;
      title = `${r.season} season`;
      sub = 'Switch every tab to this season';
      break;
  }
  return (
    <>
      {thumb}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-[var(--foreground)]">{title}</span>
        <span className="block truncate text-xs text-[var(--muted)]">{sub}</span>
      </span>
    </>
  );
}

export function SearchIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

/**
 * The site's search: players, managers, tabs and cards, and seasons, as you type (lib/search.ts
 * ranks them). Full screen on phones, a box near the top on wider screens.
 */
export default function SearchDialog({ onClose, pages, seasons, indexUrl, popular, ...actions }: SearchActions & {
  onClose: () => void;
  pages: SitePage[];
  seasons: string[];
  /** Where the index comes from (/api/search) */
  indexUrl: string;
  /** Shown before anything is typed */
  popular: SitePage[];
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [index, setIndex] = useState<SearchIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [recent] = useState(readRecent);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const isTop = useBackToClose(onClose);

  useEffect(() => {
    let live = true;
    loadIndex(indexUrl)
      .then((d) => live && setIndex(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [indexUrl]);

  // The page behind doesn't scroll while search is open
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    inputRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const typed = query.trim();
  const groups = useMemo(() => {
    if (!typed) {
      const pageKeys = new Set(recent.map((r) => r.key));
      const pop: SearchResult[] = popular.map((page): SearchResult => ({ kind: 'page', key: `s:${page.tab}:${page.section ?? ''}`, tier: 0, page })).filter((r) => !pageKeys.has(r.key));
      return [
        ...(recent.length ? [{ kind: 'recent', label: 'Recent', results: recent }] : []),
        { kind: 'page', label: 'Popular', results: pop.slice(0, 6) },
      ];
    }
    return search(index, pages, seasons, typed, filter);
  }, [typed, index, pages, seasons, filter, recent, popular]);
  const flat = useMemo(() => groups.flatMap((g) => g.results), [groups]);
  const askRow = typed.length >= 3 && actions.onAsk && filter === 'all';
  const count = flat.length + (askRow ? 1 : 0);

  const choose = (r: SearchResult) => {
    saveRecent(r);
    onClose();
    afterClose(() => {
      if (r.kind === 'player') actions.onPlayer(r.player.i);
      else if (r.kind === 'manager') actions.onManager(r.manager.userId);
      else if (r.kind === 'page') actions.onPage(r.page);
      else actions.onSeason(r.season);
    });
  };
  const ask = () => {
    onClose();
    afterClose(() => actions.onAsk?.(typed));
  };

  // The highlighted row stays in view as the arrow keys move it
  useEffect(() => {
    listRef.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (isTop()) onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(count - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active < flat.length) {
        if (flat[active]) choose(flat[active]);
      } else if (askRow) ask();
    }
  };

  let row = 0;
  const rowClass = (i: number) =>
    `flex w-full items-center gap-3 rounded-md px-3 py-2 text-left ${i === active ? 'bg-[var(--hover)]' : 'hover:bg-[var(--hover)]'}`;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex justify-center bg-black/60 sm:items-start sm:p-6 sm:pt-[10vh]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="flex h-full w-full flex-col bg-[var(--background)] sm:h-auto sm:max-h-[75vh] sm:max-w-xl sm:rounded-xl sm:border sm:border-[var(--border)] sm:shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          <SearchIcon className="h-5 w-5 shrink-0 text-[var(--muted)]" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Players, managers, pages…"
            aria-label="Search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            className="min-w-0 flex-1 bg-transparent py-2 text-base text-[var(--foreground)] outline-none placeholder:text-[var(--muted)]"
          />
          <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-sm font-medium text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)]">
            <span className="sm:hidden">Cancel</span>
            <span className="hidden sm:inline">Esc</span>
          </button>
        </div>
        <div className="flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2" role="radiogroup" aria-label="Search for">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={filter === f.id}
              onClick={() => {
                setFilter(f.id);
                setActive(0);
                inputRef.current?.focus();
              }}
              className={`shrink-0 rounded-full border px-3 py-1 text-sm font-medium transition ${
                filter === f.id ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--hover)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
          {groups.map((g) => (
            <div key={g.label} className="mt-1">
              <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{g.label}</div>
              {g.results.map((r) => {
                const i = row++;
                return (
                  <button key={r.key} type="button" data-row={i} onClick={() => choose(r)} onMouseMove={() => setActive(i)} className={rowClass(i)}>
                    <Row r={r} />
                  </button>
                );
              })}
            </div>
          ))}
          {typed && !index && !failed && (filter === 'all' || filter === 'player' || filter === 'manager') && (
            <p className="px-3 py-2 text-sm text-[var(--muted)]">Loading players and managers…</p>
          )}
          {typed && failed && <p className="px-3 py-2 text-sm text-[var(--muted)]">Couldn&apos;t load players and managers; pages still search.</p>}
          {typed && index && flat.length === 0 && <p className="px-3 py-4 text-center text-sm text-[var(--muted)]">Nothing matches “{typed}”.</p>}
          {askRow && (
            <div className="mt-1 border-t border-[var(--border)] pt-1">
              <button type="button" data-row={flat.length} onClick={ask} onMouseMove={() => setActive(flat.length)} className={rowClass(flat.length)}>
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--neutral-bg)] text-lg" aria-hidden>💬</div>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-[var(--foreground)]">Ask about “{typed}”</span>
                  <span className="block truncate text-xs text-[var(--muted)]">Ask the league chat</span>
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
