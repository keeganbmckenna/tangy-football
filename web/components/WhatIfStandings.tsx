'use client';

import { formatRecord } from '@/lib/analyze/playEveryone';
import type { ScenarioRow, ScenarioStandings } from '@/lib/analyze/scenarioStandings';
import { mineRow } from '@/hooks/useMyTeam';

/**
 * The What-If's standings: division leaders, wild cards and the rest after the picks, with each
 * team's games still to play and the ties points would decide. On phones the points and games left
 * sit under the record instead of in columns of their own.
 */
export default function WhatIfStandings({
  standings,
  hasDivisions,
  name,
  me,
  picks,
}: {
  standings: ScenarioStandings;
  hasDivisions: boolean;
  name: (id: number) => string;
  me: number | null;
  /** Games picked or finished: none, and these are the standings with every game still to play */
  picks: number;
}) {
  const groups: Array<[string, ScenarioRow[]]> = hasDivisions
    ? [
        ['Division leaders', standings.leaders],
        ['Wild cards', standings.wildCards],
        ['Out', standings.out],
      ]
    : [
        ['In the playoffs', standings.leaders],
        ['Out', standings.out],
      ];
  const tieNote = (r: ScenarioRow) =>
    r.tiedFor === 'division' ? 'Tied for the division: points decide' : r.tiedFor === 'spot' ? 'Tied for the last spot: points decide' : null;
  const points = (r: ScenarioRow) => Math.round(r.points).toLocaleString();

  return (
    <div>
      <h3 className="text-sm font-semibold text-[var(--foreground)]">Standings with your picks</h3>
      <p className="mt-0.5 text-xs text-[var(--muted)]">
        {picks ? 'Records count your picks and finished games; ' : 'Pick winners above to see where everyone lands; '}
        games not picked are still to play. Ties on record go to points for: points so far plus each team&apos;s projected
        points for the rest of the season.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-xs uppercase tracking-wider text-[var(--muted)]">
              <th className="w-8 py-2 pl-2.5 text-left font-medium">#</th>
              <th className="py-2 pr-2 text-left font-medium">Team</th>
              <th className="px-1.5 py-2 text-right font-medium sm:px-2">Record</th>
              <th className="hidden px-2 py-2 text-right font-medium sm:table-cell">To play</th>
              <th className="hidden py-2 pl-2 pr-2.5 text-right font-medium sm:table-cell" title="Points so far plus projected points for the rest of the season">
                Points
              </th>
            </tr>
          </thead>
          {groups
            .filter(([, rows]) => rows.length)
            .map(([label, rows]) => (
              <tbody key={label} className="divide-y divide-[var(--border)]">
                <tr>
                  <th colSpan={5} className="bg-[var(--neutral-bg)] px-2.5 py-1 text-left text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                    {label}
                  </th>
                </tr>
                {rows.map((r) => {
                  const note = tieNote(r);
                  return (
                    <tr key={r.rosterId} className={mineRow(r.rosterId === me)}>
                      <td className="py-2 pl-2.5 align-top tabular-nums text-[var(--muted)]">{r.seed ?? '—'}</td>
                      <td className="max-w-[9rem] py-2 pr-2 align-top sm:max-w-none">
                        <div className="truncate text-[var(--foreground)]" title={name(r.rosterId)}>
                          {name(r.rosterId)}
                        </div>
                        {hasDivisions && r.divisionWinner && r.divisionName && <div className="truncate text-xs text-[var(--muted)]">{r.divisionName}</div>}
                        {note && <div className="text-xs font-medium text-[var(--warning-text)]">{note}</div>}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-2 text-right align-top sm:px-2">
                        <div className="font-semibold tabular-nums text-[var(--foreground)]">{formatRecord(r.wins, r.losses, r.ties)}</div>
                        {/* Phones: games left and points under the record */}
                        <div className="text-xs tabular-nums text-[var(--muted)] sm:hidden">
                          {r.toPlay > 0 && `${r.toPlay} to play · `}
                          {points(r)} pts
                        </div>
                      </td>
                      <td className="hidden whitespace-nowrap px-2 py-2 text-right align-top tabular-nums text-[var(--muted)] sm:table-cell">{r.toPlay || '—'}</td>
                      <td className="hidden whitespace-nowrap py-2 pl-2 pr-2.5 text-right align-top tabular-nums text-[var(--muted)] sm:table-cell">{points(r)}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
        </table>
      </div>
    </div>
  );
}
