'use client';

import { useMemo, useState } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import Segmented from '@/components/ui/Segmented';
import { getRankingColor } from '@/lib/constants';
import { useMyTeam } from '@/hooks/useMyTeam';
import { POSITION_ORDER, positionPoints } from '@/lib/analyze/rosters';
import { PlayerLabel, POSITION_COLORS, teamNames, type RostersCardProps } from './shared';

type View = 'totals' | 'ranks';
// The view for this visit, so leaving the tab and coming back keeps it
let rememberedView: View = 'totals';

/**
 * Where each team's points come from: its starters' points by position against the league
 * average and how much it leans on its top scorer, or where each position ranks in the league
 */
export default function PositionPoints({ insights, teamStats }: RostersCardProps) {
  const me = useMyTeam();
  const [view, setView] = useState<View>(rememberedView);
  const pick = (v: View) => {
    rememberedView = v;
    setView(v);
  };
  const data = useMemo(() => positionPoints(insights), [insights]);
  const name = teamNames(teamStats);
  const positions = POSITION_ORDER.filter((p) => data.some((t) => (t.byPosition[p] ?? 0) > 0));
  const league = Object.fromEntries(positions.map((p) => [p, data.reduce((s, t) => s + (t.byPosition[p] ?? 0), 0) / data.length]));
  const leagueTotal = Object.values(league).reduce((s, v) => s + v, 0);
  const rows = [...data].sort((a, b) => b.total - a.total);
  const max = Math.max(...rows.map((t) => t.total), leagueTotal);
  // Each position's league rank (1 = most points)
  const rank = Object.fromEntries(
    positions.map((p) => {
      const sorted = [...data].sort((a, b) => (b.byPosition[p] ?? 0) - (a.byPosition[p] ?? 0));
      return [p, new Map(sorted.map((t, i) => [t.rosterId, i + 1]))];
    })
  );
  const controls = (
    <Segmented
      label="Show"
      value={view}
      onChange={pick}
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

  return (
    <SectionCard
      title="Points by Position"
      subtitle={view === 'ranks' ? `Where each team's starters rank at each position (1 = most points)` : "Where each team's starting-lineup points come from"}
      gradientType="success"
      footer={
        view === 'ranks' ? (
          <span>Each cell is the team&apos;s league rank in points from its starters at that position, with the points under it.</span>
        ) : (
          <span>
            Bars are season totals of each team&apos;s starters, split by position (hover a segment for its points). The
            share is how much of the team&apos;s points came from its top scorer: high means a lot rides on one player.
          </span>
        )
      }
    >
      {view === 'ranks' ? (
        <div className="p-4 sm:p-6">
          <div className="mb-4">{controls}</div>
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-1 text-xs sm:w-auto sm:text-sm">
              <thead>
                <tr>
                  <th className="text-left font-medium text-[var(--muted)]">Team</th>
                  {positions.map((p) => (
                    <th key={p} className="w-12 text-center font-medium text-[var(--muted)] sm:w-20">
                      {p}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const mine = t.rosterId === me.rosterId;
                  return (
                    <tr key={t.rosterId}>
                      <td className={`max-w-[7rem] truncate pr-1 text-[var(--foreground)] sm:min-w-[14rem] sm:max-w-none sm:pr-6 ${mine ? 'font-semibold' : ''}`} title={name(t.rosterId)}>
                        {name(t.rosterId)}
                      </td>
                      {positions.map((p) => {
                        const r = rank[p].get(t.rosterId)!;
                        const v = t.byPosition[p] ?? 0;
                        const { backgroundColor, textColor } = getRankingColor(r, data.length);
                        return (
                          <td
                            key={p}
                            className="rounded py-1 text-center tabular-nums"
                            style={{ backgroundColor, color: textColor }}
                            title={`${name(t.rosterId)}, ${p}: ${v.toFixed(1)} points, ranked ${r} of ${data.length}`}
                          >
                            <div className="font-semibold">{r}</div>
                            <div className="text-[10px] opacity-80 sm:text-xs">{v.toFixed(0)}</div>
                          </td>
                        );
                      })}
                    </tr>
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
        {rows.map((t) => (
          <div key={t.rosterId}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-xs sm:text-sm">
              <span className={`truncate ${t.rosterId === me.rosterId ? 'font-semibold text-[var(--foreground)]' : 'text-[var(--foreground)]'}`}>
                {name(t.rosterId)} <span className="tabular-nums text-[var(--muted)]">{t.total.toFixed(0)}</span>
              </span>
              {t.top && (
                <span className="shrink-0 text-[var(--muted)]">
                  <PlayerLabel insights={insights} id={t.top.playerId} /> {(t.top.share * 100).toFixed(0)}%
                </span>
              )}
            </div>
            {bar(t.byPosition, t.total)}
          </div>
        ))}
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
