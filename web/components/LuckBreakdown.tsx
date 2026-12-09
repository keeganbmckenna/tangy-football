'use client';

import { useMemo, type ReactNode } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import SortableTh, { SortStatus } from '@/components/ui/SortableTh';
import TeamName, { PIN_TD, PIN_TH } from '@/components/ui/TeamName';
import { useTableSort } from '@/hooks/useTableSort';
import { useColumnPicker, type PickableColumn } from '@/hooks/useColumnPicker';
import ColumnChips from '@/components/ui/ColumnChips';
import { mineRow, useMyTeam } from '@/hooks/useMyTeam';
import { RESULT_DOT_COLORS } from '@/lib/constants';
import { recordValue, sortKeys, sortRows } from '@/lib/tableSort';
import { formatRecord } from '@/lib/analyze/playEveryone';
import { CLOSE_GAME_MARGIN, luckBreakdown } from '@/lib/analyze/luck';
import type { PlayEveryoneStats, TeamStats, WeekMatchup } from '@/lib/types';
import { asShown, signed } from '@/lib/format';

interface LuckBreakdownProps {
  teams: TeamStats[];
  playEveryone: PlayEveryoneStats[];
  matchups: Record<number, WeekMatchup[]>;
  maxWeek: number;
  /** A toggle shown above the chart (LuckCard's) */
  controls?: ReactNode;
}

/** Columns a phone can add */
const LUCK_TABLE_COLUMNS: PickableColumn[] = [{ key: 'playAll', label: 'Play-all' }];

/**
 * Luck: each team's real wins against the wins its scoring deserved (from play-all), and its
 * record in close games (lib/analyze/luck.ts)
 */
export default function LuckBreakdown({ teams, playEveryone, matchups, maxWeek, controls }: LuckBreakdownProps) {
  const sort = useTableSort('luckBreakdown');
  const cols = useColumnPicker('luck-breakdown', LUCK_TABLE_COLUMNS, sortKeys(sort.state));
  const me = useMyTeam();
  const data = useMemo(() => luckBreakdown(teams, playEveryone, matchups, maxWeek), [teams, playEveryone, matchups, maxWeek]);
  const byTotal = [...data].sort((a, b) => b.total - a.total);
  const rows = sortRows(byTotal, sort.state, (t, key) =>
    ({
      record: recordValue(t.wins, t.losses, t.ties),
      playAll: recordValue(t.playAll.wins, t.playAll.losses, t.playAll.ties),
      expected: t.expectedWins,
      total: t.total,
      close: recordValue(t.close.wins, t.close.losses, t.close.ties),
    })[key]
  );
  // The Luck column's bars share one scale: the luckiest or unluckiest team fills half a bar
  const most = Math.max(1, ...data.map((t) => Math.abs(t.total)));
  const th = 'px-3 py-3 text-center text-xs font-medium uppercase tracking-wider text-[var(--muted)] sm:px-4';
  const td = 'px-3 py-3 whitespace-nowrap text-center text-sm tabular-nums sm:px-4';
  // Colored by the number shown, so "+0.5" is always green
  const tone = (v: number) => {
    const shown = asShown(v);
    return shown >= 0.5 ? 'text-[var(--success-text)]' : shown <= -0.5 ? 'text-[var(--danger-text)]' : 'text-[var(--foreground)]';
  };

  return (
    <SectionCard
      title="Luck"
      subtitle="Real wins against the wins each team's scoring deserved"
      gradientType="warning"
      footer={
        <span>
          <strong>Expected</strong> is the wins a team&apos;s scoring deserved: its play-all record (as if it played every team
          every week) turned into a win rate over its real games. <strong>Luck</strong> is real wins minus expected: plus means
          it won more than its scoring deserved, minus fewer. Over a 14-week season about 90% of teams land within 2.3 wins
          either way. <strong>Close</strong> is its record in games decided by under {CLOSE_GAME_MARGIN} points. Both are luck:
          across thousands of other leagues, neither carries over from one half of a season to the other.
        </span>
      }
    >
      {controls && <div className="border-b border-[var(--border)] p-4 sm:px-6">{controls}</div>}
      <ColumnChips picker={cols} />
      <SortStatus sort={sort} />
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-[var(--border)]">
          <thead className="bg-[var(--surface)]">
            <tr>
              <th className={`${PIN_TH} py-3 text-left text-xs font-medium uppercase tracking-wider text-[var(--muted)] bg-[var(--surface)]`}>Team</th>
              <SortableTh sort={sort} col="record" className={th}>Record</SortableTh>
              <SortableTh sort={sort} col="playAll" tip="Its record had it played every other team every week" className={`${th} ${cols.col('playAll')}`}>Play-all</SortableTh>
              <SortableTh sort={sort} col="expected" tip="Wins the team's scoring deserved: its play-all win rate times games played" className={th}>Expected</SortableTh>
              <SortableTh sort={sort} col="total" tip="Real wins minus expected wins" className={th}>Luck</SortableTh>
              <SortableTh sort={sort} col="close" tip={`Record in games decided by under ${CLOSE_GAME_MARGIN} points: luck, not clutch`} tipAlign="right" className={th}>Close</SortableTh>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((t) => (
              <tr key={t.rosterId} className={mineRow(t.rosterId === me.rosterId)}>
                <td className={`${PIN_TD} py-3 whitespace-nowrap bg-[var(--surface-elevated)]`}>
                  <TeamName name={t.teamName} sub={`@${t.username}`} />
                </td>
                <td className={`${td} text-[var(--foreground)]`}>{formatRecord(t.wins, t.losses, t.ties)}</td>
                <td className={`${td} ${cols.col('playAll')} text-[var(--muted)]`}>{formatRecord(t.playAll.wins, t.playAll.losses, t.playAll.ties)}</td>
                <td className={`${td} text-[var(--muted)]`}>{t.expectedWins.toFixed(1)}</td>
                <td className={`${td} font-semibold ${tone(t.total)}`}>
                  {signed(t.total)}
                  {/* Lucky to the right of the middle, unlucky to the left */}
                  <span aria-hidden className="relative mx-auto mt-1 block h-1 w-8 rounded-full bg-[var(--border)]">
                    <span
                      className="absolute inset-y-0 rounded-full"
                      style={{
                        backgroundColor: t.total >= 0 ? RESULT_DOT_COLORS.W : RESULT_DOT_COLORS.L,
                        width: `${(Math.abs(t.total) / most) * 50}%`,
                        ...(t.total >= 0 ? { left: '50%' } : { right: '50%' }),
                      }}
                    />
                  </span>
                </td>
                <td className={`${td} text-[var(--foreground)]`}>{formatRecord(t.close.wins, t.close.losses, t.close.ties)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
