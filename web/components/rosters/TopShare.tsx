'use client';

import { useMemo, useState } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import Segmented from '@/components/ui/Segmented';
import { useMyTeam } from '@/hooks/useMyTeam';
import { POSITION_ORDER, positionPoints } from '@/lib/analyze/rosters';
import { PlayerBreakdown, playerName, POSITION_COLORS, teamNames, type RostersCardProps } from './shared';

const COUNTS = ['1', '3', '5', '10'] as const;
type Count = (typeof COUNTS)[number];
// The choice for this visit, so leaving the tab and coming back keeps it
let remembered: Count = '5';

/**
 * How much each team leaned on its best players: the share of its starters' points that came from
 * its top N scorers, each one a segment in its position's color
 */
export default function TopShare({ insights, teamStats }: RostersCardProps) {
  const me = useMyTeam();
  const [count, setCount] = useState<Count>(remembered);
  const [open, setOpen] = useState<number | null>(null);
  const pick = (c: Count) => {
    remembered = c;
    setCount(c);
  };
  const data = useMemo(() => positionPoints(insights), [insights]);
  const name = teamNames(teamStats);
  const n = Number(count);
  const rows = data
    .filter((t) => t.total > 0)
    .map((t) => {
      const top = t.players.slice(0, n);
      return { ...t, top, share: top.reduce((s, p) => s + p.points, 0) / t.total };
    })
    .sort((a, b) => b.share - a.share);
  if (!rows.length) return null;
  const average = rows.reduce((s, t) => s + t.share, 0) / rows.length;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const positions = POSITION_ORDER.filter((p) => rows.some((t) => t.top.some((x) => insights.players[x.playerId]?.position === p)));

  return (
    <SectionCard
      title="Top-Heavy Teams"
      subtitle={`Share of each team's starting-lineup points from its top ${n === 1 ? 'scorer' : `${n} scorers`}`}
      gradientType="info"
      footer={<span>Each segment is one player, in his position&apos;s color. Tap a team for its top players&apos; points, starts and shares.</span>}
    >
      <div className="space-y-3 p-4 sm:p-6">
        <Segmented label="Top players" value={count} onChange={pick} options={COUNTS.map((c) => ({ id: c, label: `Top ${c}` }))} />
        <div className="flex flex-wrap gap-3 text-xs text-[var(--muted)]">
          {positions.map((p) => (
            <span key={p} className="flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: POSITION_COLORS[p] }} />
              {p}
            </span>
          ))}
        </div>
        {rows.map((t) => {
          const mine = t.rosterId === me.rosterId;
          const isOpen = open === t.rosterId;
          const rest = t.players.slice(n);
          return (
            <div key={t.rosterId}>
              <button type="button" onClick={() => setOpen(isOpen ? null : t.rosterId)} aria-expanded={isOpen} className="block w-full text-left">
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs sm:text-sm">
                <span className={`truncate text-[var(--foreground)] ${mine ? 'font-semibold' : ''}`}>{name(t.rosterId)}</span>
                <span className={`shrink-0 tabular-nums ${mine ? 'font-semibold text-[var(--foreground)]' : 'text-[var(--muted)]'}`}>{pct(t.share)}</span>
              </div>
              <div className="flex h-4 gap-px overflow-hidden rounded bg-[var(--border)]">
                {t.top.map((p) => {
                  const pos = insights.players[p.playerId]?.position ?? 'Other';
                  return (
                    <div
                      key={p.playerId}
                      style={{ width: `${(p.points / t.total) * 100}%`, backgroundColor: POSITION_COLORS[pos] ?? POSITION_COLORS.Other }}
                      title={`${playerName(insights, p.playerId)} (${pos}): ${p.points.toFixed(1)}, ${pct(p.points / t.total)}`}
                    />
                  );
                })}
              </div>
              </button>
              {isOpen && (
                <div className="pt-2">
                  <PlayerBreakdown
                    insights={insights}
                    players={t.top}
                    total={t.total}
                    rest={{ count: rest.length, points: rest.reduce((s, p) => s + p.points, 0) }}
                  />
                </div>
              )}
            </div>
          );
        })}
        <div className="flex items-baseline justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)] sm:text-sm">
          <span>League average</span>
          <span className="tabular-nums">{pct(average)}</span>
        </div>
      </div>
    </SectionCard>
  );
}
