'use client';

import type { ReactNode } from 'react';
import type { TradePlayerInfo } from '@/lib/analyze/trade';
import { ageOn, type Fit, type Role } from '@/lib/analyze/tradeFit';

const POSITION_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];

/** Which number columns show: dynasty (this season, NOW and DYN values, age), one value, or points only */
export type RosterColumns = 'dynasty' | 'value' | 'points';

/** Ages where each position starts to fade, then falls off (dynasty), for the age column's color */
const AGE_CURVE: Record<string, [number, number]> = { QB: [32, 35], RB: [26.5, 28.5], WR: [28.5, 30.5], TE: [29, 31] };

const ROLE: Record<Role, { title: string; mark: ReactNode }> = {
  starter: { title: 'Starter', mark: <span className="block h-2 w-2 rounded-full bg-[var(--accent)]" /> },
  weak: { title: "Starter, but under the league's starter level", mark: <span className="block h-2 w-2 rounded-full bg-[var(--warning-text)]" /> },
  'bench-starter': { title: 'Starter-caliber, on the bench', mark: <span className="block h-2 w-2 rounded-full border border-[var(--accent)]" /> },
  bench: { title: 'Bench', mark: null },
};

const num = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString());

/** A column the rosters can be ordered by */
export type RosterSort = 'wk' | 'now' | 'dyn' | 'value' | 'age';

/**
 * The default order: by trade value when there is one, so a player out this week (fewer expected
 * points left) doesn't sink below his backups; by expected points per week otherwise
 */
export const defaultRosterSort = (columns: RosterColumns): RosterSort => (columns === 'dynasty' ? 'dyn' : columns === 'value' ? 'value' : 'wk');

/** Sort key, higher first (age: youngest first); unknown values last */
function sortValue(p: TradePlayerInfo, key: RosterSort, now: Date): number {
  const v =
    key === 'wk' ? p.expectedPerWeek
    : key === 'now' ? p.nowValue
    : key === 'age' ? (() => { const a = ageOn(p.birthDate, now); return a === null ? null : -a; })()
    : p.value;
  return v ?? -Infinity;
}

/**
 * One manager's roster in the Trade Analyzer: grouped by position with column headers, each
 * player's role on his team (a mark), and, once the other team is picked, how he'd fit them (a
 * tag; players they'd have no use for fade). Tap a player to put him in the trade.
 */
export default function TradeRoster({
  header,
  summary,
  players,
  selected,
  onToggle,
  color,
  columns,
  roles,
  fits,
  otherNeeds,
  empty,
  footer,
  sortBy,
  onSort,
}: {
  header: ReactNode;
  /** Under the header: the team's lineup strength and needs */
  summary?: ReactNode;
  players: TradePlayerInfo[];
  selected: string[];
  onToggle: (id: string) => void;
  color: string;
  columns: RosterColumns;
  roles?: Record<string, Role>;
  /** How each player fits the other team (null until it's picked) */
  fits?: Record<string, Fit | null> | null;
  /** The other team's name and the positions it's short at, flagged on those groups */
  otherNeeds?: { name: string; positions: string[] } | null;
  empty?: string | null;
  footer?: ReactNode;
  /** The column the players are ordered by (tap a column header to change it); defaultRosterSort when not set */
  sortBy?: RosterSort | null;
  onSort?: (key: RosterSort) => void;
}) {
  const now = new Date();
  const sort = sortBy ?? defaultRosterSort(columns);
  const order = (x: TradePlayerInfo, y: TradePlayerInfo) =>
    sortValue(y, sort, now) - sortValue(x, sort, now) || (y.value ?? 0) - (x.value ?? 0) || y.expectedPerWeek - x.expectedPerWeek;
  const groups = POSITION_ORDER.map((pos) => ({
    pos,
    players: players.filter((p) => p.position === pos).sort(order),
  }));
  const others = players.filter((p) => !POSITION_ORDER.includes(p.position)).sort(order);
  if (others.length) groups.push({ pos: 'Other', players: others });
  // Phones drop NOW (this season's value) to keep room for names: /WK already says this season
  type Col = { key: RosterSort; label: string; title: string; width: string };
  const cols: Col[] = [
    { key: 'wk', label: '/WK', title: 'Expected points per remaining week', width: 'w-10' },
    ...(columns === 'dynasty'
      ? [
          { key: 'now', label: 'NOW', title: 'Trade value for this season alone (redraft values)', width: 'hidden w-12 sm:block' },
          { key: 'dyn', label: 'DYN', title: 'Dynasty trade value', width: 'w-12' },
          { key: 'age', label: 'AGE', title: 'Age', width: 'w-10' },
        ] satisfies Col[]
      : columns === 'value'
        ? ([{ key: 'value', label: 'VALUE', title: 'Trade value', width: 'w-12' }] satisfies Col[])
        : []),
  ];
  const cell = (p: TradePlayerInfo, key: string) => {
    if (key === 'wk') return p.expectedPerWeek.toFixed(1);
    if (key === 'now') return num(p.nowValue);
    if (key === 'dyn' || key === 'value') return num(p.value);
    const age = ageOn(p.birthDate, now);
    if (age === null) return '—';
    const [fade, fall] = AGE_CURVE[p.position] ?? [99, 99];
    return <span className={age >= fall ? 'text-[var(--danger-text)]' : age >= fade ? 'text-[var(--warning-text)]' : 'text-[var(--success-text)]'}>{age.toFixed(1)}</span>;
  };

  return (
    <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)]">
      <div className="border-b border-[var(--border)] p-3">
        {header}
        {summary && <div className="mt-2 text-xs text-[var(--muted)]">{summary}</div>}
      </div>
      {empty ? (
        <p className="p-4 text-sm text-[var(--muted)]">{empty}</p>
      ) : (
        groups
          .filter((g) => g.players.length)
          .map((g) => (
            <div key={g.pos}>
              <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--neutral-bg)] px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                <span>{g.pos}</span>
                {otherNeeds?.positions.includes(g.pos) && (
                  <span title={`${otherNeeds.name} is short of a starting ${g.pos}`} className="min-w-0 truncate rounded bg-[var(--danger-bg)] px-1.5 py-0.5 normal-case tracking-normal text-[var(--danger-text)]">
                    {otherNeeds.name} needs a {g.pos}
                  </span>
                )}
                <span className="ml-auto flex shrink-0">
                  {cols.map((c) =>
                    onSort ? (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => onSort(c.key)}
                        aria-pressed={sort === c.key}
                        className={`${c.width} text-right uppercase tracking-wider hover:text-[var(--foreground)] ${sort === c.key ? 'text-[var(--foreground)] underline underline-offset-2' : ''}`}
                        title={`${c.title}: order by it`}
                      >
                        {c.label}
                      </button>
                    ) : (
                      <span key={c.key} className={`${c.width} text-right`} title={c.title}>
                        {c.label}
                      </span>
                    )
                  )}
                </span>
              </div>
              <ul className="divide-y divide-[var(--border)]">
                {g.players.map((p) => {
                  const on = selected.includes(p.id);
                  const fit = fits?.[p.id] ?? null;
                  const role = roles?.[p.id];
                  const faded = !on && fit && !fit.useful;
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => onToggle(p.id)}
                        aria-pressed={on}
                        className={`grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-x-2 px-3 py-2 text-left text-sm hover:bg-[var(--neutral-bg)] ${faded ? 'opacity-55' : ''}`}
                        style={on ? { boxShadow: `inset 4px 0 0 ${color}`, backgroundColor: 'var(--neutral-bg)' } : undefined}
                      >
                        <span
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold text-white"
                          style={{ borderColor: on ? color : 'var(--chart-axis)', backgroundColor: on ? color : 'transparent' }}
                          aria-hidden
                        >
                          {on ? '✓' : ''}
                        </span>
                        <span className="flex w-2 shrink-0 justify-center" title={role ? ROLE[role].title : undefined}>
                          {role ? ROLE[role].mark : null}
                          {role && role !== 'bench' && <span className="sr-only">{ROLE[role].title}</span>}
                        </span>
                        <span className="min-w-0">
                          <span className="block break-words font-medium leading-snug text-[var(--foreground)]">{p.name}</span>
                          <span className="block text-xs leading-snug text-[var(--muted)]">
                            {p.team ?? 'FA'}
                            {p.seasonPerGame !== null ? ` · ${p.seasonPerGame.toFixed(1)} ppg` : ''}
                            {p.byeWeek ? ` · bye ${p.byeWeek}` : ''}
                            {p.taxi ? <span className="ml-1 rounded bg-[var(--neutral-bg)] px-1 font-semibold text-[var(--neutral-text)]" title="On the taxi squad: can't start until promoted">Taxi</span> : null}
                            {p.injury ? <span className="ml-1 font-semibold text-[var(--danger-text)]">{p.injury}</span> : null}
                          </span>
                        </span>
                        <span className="flex shrink-0 text-xs tabular-nums text-[var(--foreground)]">
                          {cols.map((c) => (
                            <span key={c.key} className={`${c.width} text-right ${c.key === 'wk' ? '' : 'text-[var(--muted)]'}`}>
                              {cell(p, c.key)}
                            </span>
                          ))}
                        </span>
                        {/* How he'd fit the other team, under his name and across the numbers */}
                        {fit && (
                          <span
                            className={`col-span-2 col-start-3 mt-0.5 text-[11px] font-medium leading-snug ${fit.useful ? 'text-[var(--success-text)]' : 'text-[var(--muted)]'}`}
                            title={fit.detail}
                          >
                            {fit.label}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
      )}
      {footer}
    </div>
  );
}
