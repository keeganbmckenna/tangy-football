'use client';

import type { SeasonInsights } from '@/lib/analyze/insights';
import { PlayerLink } from '@/hooks/usePlayerLink';
import type { TeamStats } from '@/lib/types';

/** What every Rosters card gets */
export interface RostersCardProps {
  insights: SeasonInsights;
  teamStats: TeamStats[];
}

/** Position colors for the Rosters charts */
export const POSITION_COLORS: Record<string, string> = {
  QB: '#ef4444',
  RB: '#22c55e',
  WR: '#3b82f6',
  TE: '#f59e0b',
  K: '#a855f7',
  DEF: '#64748b',
  Other: '#94a3b8',
};

export const teamNames = (teamStats: TeamStats[]) => {
  const names = new Map(teamStats.map((t) => [t.rosterId, t.teamName]));
  return (id: number) => names.get(id) ?? `Team ${id}`;
};

export const playerName = (insights: SeasonInsights, id: string) => insights.players[id]?.name ?? id;

/** "J. Jefferson" on phones, the full name on wider screens */
export function PlayerLabel({ insights, id }: { insights: SeasonInsights; id: string }) {
  const p = insights.players[id];
  const full = p?.name ?? id;
  const short = p?.position === 'DEF' ? full : full.replace(/^(\S)\S*\s+(?=\S)/, '$1. ');
  return (
    <PlayerLink id={id} className="text-left">
      <span title={full}>
        <span className="sm:hidden">{short}</span>
        <span className="hidden sm:inline">{full}</span>
      </span>
    </PlayerLink>
  );
}

export { signed } from '@/lib/format';

export const TH = 'px-3 py-3 text-center text-xs font-medium uppercase tracking-wider text-[var(--muted)] sm:px-4';
export const TD = 'px-3 py-3 whitespace-nowrap text-center text-sm tabular-nums text-[var(--foreground)] sm:px-4';

/**
 * The players behind a team's points, opened from a chart: points while started, starts, points
 * per start and share of the team's starting-lineup points
 */
export function PlayerBreakdown({
  insights,
  players,
  total,
  rest,
  perStart = false,
}: {
  insights: SeasonInsights;
  players: Array<{ playerId: string; points: number; starts: number }>;
  /** The team's starting-lineup points, for each player's share */
  total: number;
  /** A last line for everyone not listed */
  rest?: { count: number; points: number };
  /** Lead with points per start, best first, with the total last in place of the share */
  perStart?: boolean;
}) {
  const pct = (v: number) => `${Math.round((v / (total || 1)) * 100)}%`;
  const avg = (p: { points: number; starts: number }) => p.points / (p.starts || 1);
  const shown = perStart ? [...players].sort((a, b) => avg(b) - avg(a)) : players;
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs sm:text-sm">
      <div className="flex gap-2 border-b border-[var(--border)] py-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
        <span className="min-w-0 flex-1">Player</span>
        <span className="w-12 text-right">{perStart ? 'Pts/GS' : 'Pts'}</span>
        <span className="w-10 text-right">GS</span>
        {!perStart && <span className="hidden w-14 text-right sm:block">Pts/GS</span>}
        <span className={`text-right ${perStart ? 'w-12' : 'w-10'}`}>{perStart ? 'Pts' : 'Share'}</span>
      </div>
      <ol>
        {shown.map((p) => {
          const pos = insights.players[p.playerId]?.position ?? '';
          return (
            <li key={p.playerId} className="flex items-center gap-2 py-1.5 tabular-nums">
              <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[var(--foreground)]">
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: POSITION_COLORS[pos] ?? POSITION_COLORS.Other }} />
                <span className="truncate">
                  <PlayerLabel insights={insights} id={p.playerId} /> <span className="text-[var(--muted)]">{pos}</span>
                </span>
              </span>
              <span className="w-12 text-right font-semibold text-[var(--foreground)]">{(perStart ? avg(p) : p.points).toFixed(1)}</span>
              <span className="w-10 text-right text-[var(--muted)]">{p.starts}</span>
              {!perStart && <span className="hidden w-14 text-right text-[var(--muted)] sm:block">{avg(p).toFixed(1)}</span>}
              <span className={`text-right text-[var(--muted)] ${perStart ? 'w-12' : 'w-10'}`}>{perStart ? p.points.toFixed(1) : pct(p.points)}</span>
            </li>
          );
        })}
        {rest && rest.count > 0 && (
          <li className="flex items-center gap-2 border-t border-[var(--border)] py-1.5 tabular-nums text-[var(--muted)]">
            <span className="min-w-0 flex-1 truncate">
              Everyone else ({rest.count} player{rest.count === 1 ? '' : 's'})
            </span>
            <span className="w-12 text-right">{rest.points.toFixed(1)}</span>
            <span className="w-10" />
            <span className="hidden w-14 sm:block" />
            <span className="w-10 text-right">{pct(rest.points)}</span>
          </li>
        )}
      </ol>
    </div>
  );
}
