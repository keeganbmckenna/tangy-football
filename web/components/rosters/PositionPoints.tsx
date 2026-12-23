'use client';

import { Fragment, useMemo, useState } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import Segmented from '@/components/ui/Segmented';
import { getHeatmapColorByRatio } from '@/lib/constants';
import { ordinal } from '@/lib/format';
import { useMyTeam } from '@/hooks/useMyTeam';
import { POSITION_ORDER, positionPoints } from '@/lib/analyze/rosters';
import { PlayerBreakdown, playerName, POSITION_COLORS, signed, teamNames, type RostersCardProps } from './shared';

type View = 'totals' | 'ranks';
// The view for this visit, so leaving the tab and coming back keeps it
let rememberedView: View = 'totals';

/** What the ranks go by: season points, or points per start (so starting more players at a position in the flex doesn't count for it) */
type Measure = 'total' | 'start';
let rememberedMeasure: Measure = 'total';

/**
 * Where each team's points come from: its starters' points by position against the league
 * average and how much it leans on its top scorer, or where each position ranks in the league.
 * A team (or, in the ranks, one of its positions) opens the players behind it.
 */
export default function PositionPoints({ insights, teamStats }: RostersCardProps) {
  const me = useMyTeam();
  const [view, setView] = useState<View>(rememberedView);
  const pick = (v: View) => {
    rememberedView = v;
    setView(v);
  };
  const [measure, setMeasure] = useState<Measure>(rememberedMeasure);
  const perStart = view === 'ranks' && measure === 'start';
  // The open team, and in the ranks the open position
  const [open, setOpen] = useState<{ rosterId: number; pos: string | null } | null>(null);
  // The ranks sorted by one position, or by total points
  const [sortPos, setSortPos] = useState<string | null>(null);
  const data = useMemo(() => positionPoints(insights), [insights]);
  const name = teamNames(teamStats);
  const positions = POSITION_ORDER.filter((p) => data.some((t) => (t.byPosition[p] ?? 0) > 0));
  const sumOf = (p: string, of: 'byPosition' | 'startsByPosition') => data.reduce((s, t) => s + (t[of][p] ?? 0), 0);
  const league = Object.fromEntries(positions.map((p) => [p, sumOf(p, 'byPosition') / ((perStart ? sumOf(p, 'startsByPosition') : data.length) || 1)]));
  const leagueTotal = Object.values(league).reduce((s, v) => s + v, 0);
  // A team's points at a position, or its points per start there
  const pts = (t: (typeof data)[number], p: string) => (t.byPosition[p] ?? 0) / (perStart ? t.startsByPosition[p] || 1 : 1);
  const rows = [...data].sort((a, b) => (sortPos ? pts(b, sortPos) - pts(a, sortPos) : b.total - a.total));
  const max = Math.max(...rows.map((t) => t.total), leagueTotal);
  // Each position's league rank (1 = best) and its range, for the colors
  const rank = Object.fromEntries(
    positions.map((p) => {
      const sorted = [...data].sort((a, b) => pts(b, p) - pts(a, p));
      return [p, new Map(sorted.map((t, i) => [t.rosterId, i + 1]))];
    })
  );
  const range = Object.fromEntries(positions.map((p) => [p, { lo: Math.min(...data.map((t) => pts(t, p))), hi: Math.max(...data.map((t) => pts(t, p))) }]));
  const toggle = (rosterId: number, pos: string | null) =>
    setOpen((o) => (o && o.rosterId === rosterId && o.pos === pos ? null : { rosterId, pos }));

  const controls = (
    <Segmented
      label="Show"
      value={view}
      onChange={(v) => {
        pick(v);
        setOpen(null);
      }}
      options={[
        { id: 'totals' as const, label: 'Totals' },
        { id: 'ranks' as const, label: 'Ranks' },
      ]}
    />
  );

  const bar = (byPosition: Record<string, number>, total: number) => (
    <div className="flex h-4 overflow-hidden rounded" style={{ width: `${(total / max) * 100}%` }}>
      {positions.map((p) => {
        const v = byPosition[p] ?? 0;
        return v > 0 ? (
          <div key={p} style={{ width: `${(v / total) * 100}%`, backgroundColor: POSITION_COLORS[p] }} title={`${p}: ${v.toFixed(1)} (${((v / total) * 100).toFixed(0)}%)`} />
        ) : null;
      })}
    </div>
  );

  // A team's positions against the league, then its players (all, or one position's)
  const detail = (t: (typeof data)[number], pos: string | null) => {
    const players = t.players.filter((p) => !pos || (insights.players[p.playerId]?.position ?? 'Other') === pos);
    return (
      <div className="space-y-2 pt-2">
        {pos ? (
          <div className="text-xs text-[var(--muted)] sm:text-sm">
            {pos}: <span className="font-semibold text-[var(--foreground)]">{pts(t, pos).toFixed(1)}</span>{perStart && ` a start (${t.startsByPosition[pos] ?? 0} starts)`}, {ordinal(rank[pos].get(t.rosterId)!)} of {data.length},{' '}
            {signed(pts(t, pos) - league[pos], 1)} vs the league average
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1 text-xs sm:grid-cols-6 sm:text-sm">
            {positions.map((p) => {
              const diff = pts(t, p) - league[p];
              return (
                <div key={p} className="rounded border border-[var(--border)] px-2 py-1 text-center tabular-nums">
                  <div className="font-semibold" style={{ color: POSITION_COLORS[p] }}>
                    {p} · {ordinal(rank[p].get(t.rosterId)!)}
                  </div>
                  <div className="text-[var(--foreground)]">{pts(t, p).toFixed(0)}</div>
                  <div style={{ color: diff >= 0 ? 'var(--success-text)' : 'var(--danger-text)' }}>{signed(diff, 0)}</div>
                </div>
              );
            })}
          </div>
        )}
        <PlayerBreakdown insights={insights} players={players} total={t.total} perStart={perStart} />
      </div>
    );
  };

  return (
    <SectionCard
      title="Points by Position"
      subtitle={view === 'ranks' ? `Where each team's starters rank at each position (1 = ${perStart ? 'most points per start' : 'most points'})` : "Where each team's starting-lineup points come from"}
      gradientType="success"
      footer={
        view === 'ranks' ? (
          <span>
            Each cell is the team&apos;s league rank at that position, with the number behind it underneath: its starters&apos;
            points over the season, or points per start. A flex counts at his own position, so a team that often starts a
            third running back there has more points at RB; per start evens that out.
            Colors follow the points, from the position&apos;s lowest team to its highest, so a close second looks nearly as
            good as first. Tap a cell for the players behind it, or a position to sort by it.
          </span>
        ) : (
          <span>
            Bars are season totals of each team&apos;s starters, split by position. The share is how much of the team&apos;s
            points came from its top scorer. Tap a team for its positions against the league and every player it started.
          </span>
        )
      }
    >
      {view === 'ranks' ? (
        <div className="p-4 sm:p-6">
          <div className="mb-4 flex flex-wrap gap-2">
            {controls}
            <Segmented
              label="Rank by"
              value={measure}
              onChange={(v) => {
                rememberedMeasure = v;
                setMeasure(v);
              }}
              options={[
                { id: 'total' as const, label: 'Total' },
                { id: 'start' as const, label: 'Per start' },
              ]}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-1 text-xs sm:w-auto sm:text-sm">
              <thead>
                <tr>
                  <th className="text-left font-medium">
                    <button
                      type="button"
                      onClick={() => setSortPos(null)}
                      className={sortPos === null ? 'text-[var(--foreground)]' : 'text-[var(--muted)] hover:text-[var(--foreground)]'}
                    >
                      Team
                    </button>
                  </th>
                  {positions.map((p) => (
                    <th key={p} className="w-12 text-center font-medium sm:w-20">
                      <button
                        type="button"
                        onClick={() => setSortPos(sortPos === p ? null : p)}
                        aria-pressed={sortPos === p}
                        className={`w-full rounded py-0.5 ${sortPos === p ? 'bg-[var(--info-bg)] text-[var(--info-text)]' : 'text-[var(--muted)] hover:text-[var(--foreground)]'}`}
                      >
                        {p}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const mine = t.rosterId === me.rosterId;
                  const isOpen = open?.rosterId === t.rosterId;
                  return (
                    <Fragment key={t.rosterId}>
                      <tr>
                        <td className={`max-w-[7rem] truncate pr-1 text-[var(--foreground)] sm:min-w-[14rem] sm:max-w-none sm:pr-6 ${mine ? 'font-semibold' : ''}`} title={name(t.rosterId)}>
                          {name(t.rosterId)}
                        </td>
                        {positions.map((p) => {
                          const r = rank[p].get(t.rosterId)!;
                          const v = pts(t, p);
                          const { lo, hi } = range[p];
                          const { backgroundColor, textColor } = getHeatmapColorByRatio(hi > lo ? (v - lo) / (hi - lo) : 1);
                          const selected = isOpen && open?.pos === p;
                          return (
                            <td key={p} className="p-0">
                              <button
                                type="button"
                                onClick={() => toggle(t.rosterId, p)}
                                aria-expanded={selected}
                                className={`w-full rounded py-1 text-center tabular-nums ${selected ? 'ring-2 ring-[var(--foreground)]' : ''}`}
                                style={{ backgroundColor, color: textColor }}
                                title={`${name(t.rosterId)}, ${p}: ${v.toFixed(1)} points${perStart ? ' a start' : ''}, ranked ${r} of ${data.length}`}
                              >
                                <div className="font-semibold">{r}</div>
                                <div className="text-[10px] opacity-80 sm:text-xs">{v.toFixed(perStart ? 1 : 0)}</div>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                      {isOpen && open?.pos && (
                        <tr>
                          <td colSpan={positions.length + 1} className="pb-2">
                            {detail(t, open.pos)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-3 p-4 sm:p-6">
          {controls}
          <div className="flex flex-wrap gap-3 text-xs text-[var(--muted)]">
            {positions.map((p) => (
              <span key={p} className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: POSITION_COLORS[p] }} />
                {p}
              </span>
            ))}
          </div>
          {rows.map((t) => {
            const isOpen = open?.rosterId === t.rosterId && open.pos === null;
            return (
              <div key={t.rosterId}>
                <button type="button" onClick={() => toggle(t.rosterId, null)} aria-expanded={isOpen} className="block w-full text-left">
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-xs sm:text-sm">
                    <span className={`truncate text-[var(--foreground)] ${t.rosterId === me.rosterId ? 'font-semibold' : ''}`}>
                      {name(t.rosterId)} <span className="tabular-nums text-[var(--muted)]">{t.total.toFixed(0)}</span>
                    </span>
                    {t.top && (
                      <span className="shrink-0 text-[var(--muted)]">
                        {playerName(insights, t.top.playerId).replace(/^(\S)\S*\s+(?=\S)/, '$1. ')} {(t.top.share * 100).toFixed(0)}%
                      </span>
                    )}
                  </div>
                  {bar(t.byPosition, t.total)}
                </button>
                {isOpen && detail(t, null)}
              </div>
            );
          })}
          <div className="border-t border-[var(--border)] pt-3">
            <div className="mb-1 text-xs text-[var(--muted)] sm:text-sm">
              League average <span className="tabular-nums">{leagueTotal.toFixed(0)}</span>
            </div>
            {bar(league, leagueTotal)}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

