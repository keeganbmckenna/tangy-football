'use client';

import { useMemo, useState, type ReactNode } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import { useMyTeam } from '@/hooks/useMyTeam';
import { useOddsHistory } from '@/hooks/useOddsData';
import { useSeasonInsights } from '@/hooks/useSeasonInsights';
import { fetchFirst, useSharedFetch } from '@/hooks/useSharedFetch';
import { bracketResults } from '@/lib/analyze/history';
import { luckBreakdown } from '@/lib/analyze/luck';
import { formatRecord } from '@/lib/analyze/playEveryone';
import { lineupEfficiency, playerLeaders, teamMvps } from '@/lib/analyze/rosters';
import type { TradeHistoryResponse } from '@/lib/analyze/trade';
import type { LeagueData, PlayEveryoneStats, TeamStats, WeekMatchup } from '@/lib/types';
import { signed } from '@/lib/format';
import { hasOverWaiver, netHindsight } from '@/lib/analyze/tradeLeaders';
import type { DraftData } from '@/lib/analyze/draft';
import { POINT_SOURCES, averageTeam, pointSources, slope, type PointSource } from '@/lib/analyze/pointSources';
import Term from '@/components/ui/Term';
import { teamSeasonDecisions } from '@/lib/analyze/decisions';
import { OPEN_DECISIONS_EVENT, decisionsLink } from '@/lib/decisionsLink';

interface SeasonReviewProps {
  season: string;
  leagueData: LeagueData;
  teamStats: TeamStats[];
  playEveryone: PlayEveryoneStats[];
  matchups: Record<number, WeekMatchup[]>;
  regularSeasonEnd: number;
}

const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 >= 11 && n % 100 <= 13 ? 0 : n % 10] ?? 'th'}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
/** "Z. Charbonnet", so a trade's players fit in a tile */
const shortName = (name: string) => name.replace(/^(\S)\S*\s+(?=\S)/, '$1. ');

/** One stat; a wide tile spans the row and wraps freely (a trade can name several players) */
function Tile({ label, children, sub, wide = false }: { label: string; children: ReactNode; sub?: ReactNode; wide?: boolean }) {
  const clamp = wide ? '' : 'line-clamp-2';
  return (
    <div className={`min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 ${wide ? 'col-span-2' : ''}`}>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">{label}</div>
      <div className={`${clamp} text-base font-semibold leading-snug text-[var(--foreground)] sm:text-lg`}>{children}</div>
      {/* Up to two lines, so longer notes (a trade partner, an odds range) aren't cut off */}
      {sub && <div className={`${clamp} text-xs text-[var(--muted)]`}>{sub}</div>}
    </div>
  );
}

/** A tile still loading: a pulsing box the tile's size (measured at phone and wider widths) */
function Pending({ wide = false, size = 'min-h-[81px] sm:min-h-[83px]' }: { wide?: boolean; size?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-lg border border-[var(--border)] bg-[var(--surface)] ${size} ${wide ? 'col-span-2' : ''}`} />;
}

const SOURCE_LABEL: Record<PointSource, string> = { drafted: 'Drafted', pickups: 'Pickups', trades: 'Trades', other: 'Other' };

/** One source's points against the average team, as a bar either side of the middle */
function SourceRow({ label, diff, scale }: { label: string; diff: number; scale: number }) {
  const width = `${(Math.min(Math.abs(diff), scale) / scale) * 50}%`;
  return (
    <li className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-2 text-sm">
      <span className="text-[var(--muted)]">{label}</span>
      <span className="relative h-3" aria-hidden>
        <span className="absolute inset-y-0 left-1/2 w-px bg-[var(--border)]" />
        <span
          className={`absolute inset-y-0.5 rounded-sm ${diff >= 0 ? 'left-1/2 bg-[var(--success-text)]' : 'right-1/2 bg-[var(--danger-text)]'} opacity-70`}
          style={{ width }}
        />
      </span>
      <span className="text-right font-semibold tabular-nums text-[var(--foreground)]">{signed(diff, 0)}</span>
    </li>
  );
}

/**
 * A finished season, one manager at a time: where they finished, their best and worst weeks,
 * MVP, best pickup and trade, lineup decisions, luck, and how their playoff odds moved
 */
export default function SeasonReview({ season, leagueData, teamStats, playEveryone, matchups, regularSeasonEnd }: SeasonReviewProps) {
  const me = useMyTeam();
  const [picked, setPicked] = useState<number | null>(null);
  const { data: insights, error: insightsError } = useSeasonInsights(season, true);
  const { data: history, error: historyError } = useOddsHistory(season, true);
  const { data: trades, error: tradesError } = useSharedFetch<TradeHistoryResponse>(`trades:${season}`, () =>
    fetchFirst([`/data/trades/${season}.json`, `/api/trades/${season}`], `${season} trades`)
  );
  const { data: draft, error: draftError } = useSharedFetch<DraftData>(`draft:${season}`, () => fetchFirst([`/data/drafts/${season}.json`, `/api/draft/${season}`], `the ${season} draft`));
  const results = useMemo(() => bracketResults(leagueData.winnersBracket ?? null, leagueData.losersBracket ?? null), [leagueData]);
  const luck = useMemo(() => luckBreakdown(teamStats, playEveryone, matchups, regularSeasonEnd), [teamStats, playEveryone, matchups, regularSeasonEnd]);
  const lineups = useMemo(() => (insights ? lineupEfficiency(insights, leagueData.league.roster_positions ?? []) : null), [insights, leagueData]);
  const mvps = useMemo(() => (insights ? teamMvps(playerLeaders(insights).seasons) : null), [insights]);
  // Where each team's lineup points came from, against the average team, and what a point is worth in wins
  const sources = useMemo(() => {
    if (!insights || !draft || !trades) return null;
    const teams = pointSources(insights, draft.picks, trades.trades);
    const avg = averageTeam(teams);
    const expected = new Map(luck.map((l) => [l.rosterId, l.expectedWins]));
    const scored = teams.filter((t) => expected.has(t.rosterId));
    const winsPerPoint = slope(scored.map((t) => t.total), scored.map((t) => expected.get(t.rosterId)!));
    // One scale for every team's bars, so they compare
    const scale = Math.max(1, ...teams.flatMap((t) => POINT_SOURCES.map((k) => Math.abs(t.points[k] - avg.points[k]))));
    return { teams, avg, winsPerPoint, scale };
  }, [insights, draft, trades, luck]);

  const options = [...teamStats].sort((a, b) => a.teamName.localeCompare(b.teamName));
  const rosterId = picked ?? (me.rosterId !== null && teamStats.some((t) => t.rosterId === me.rosterId) ? me.rosterId : options[0]?.rosterId);
  const team = teamStats.find((t) => t.rosterId === rosterId);
  if (!team) return null;

  const name = (id: number) => teamStats.find((t) => t.rosterId === id)?.teamName ?? `Team ${id}`;
  const player = (id: string) => insights?.players[id]?.name ?? trades?.players[id]?.name ?? id;
  const scores = team.weeklyScores.slice(0, regularSeasonEnd);
  const bestWeek = scores.indexOf(Math.max(...scores));
  const worstWeek = scores.indexOf(Math.min(...scores));
  const pointsRank = [...teamStats].sort((a, b) => b.totalPoints - a.totalPoints).findIndex((t) => t.rosterId === rosterId) + 1;
  const place = results.placements[rosterId];
  const finish =
    results.champion === rosterId ? '🏆 Champion'
      : place ? `${ordinal(place)} place`
      : results.toiletLoser === rosterId ? '🚽 Lost the toilet bowl'
      : results.playoffTeams.includes(rosterId) ? 'Made the playoffs'
      : 'Missed the playoffs';
  const myLuck = luck.find((l) => l.rosterId === rosterId);
  const myLineups = lineups?.find((l) => l.rosterId === rosterId);
  const efficiencyRank = lineups ? [...lineups].sort((a, b) => b.efficiency - a.efficiency).findIndex((l) => l.rosterId === rosterId) + 1 : null;
  const mvp = mvps?.get(rosterId);
  const pickup = insights?.waivers.filter((m) => m.rosterId === rosterId).sort((a, b) => b.startedPoints - a.startedPoints)[0];
  // Best trade by net points over the waiver wire: what it got (in its lineup) minus what the other side got (in theirs)
  const trade = trades?.trades
    .flatMap((t) =>
      t.sides
        .filter((s) => s.rosterId === rosterId)
        .map((s) => ({ t, s, net: netHindsight(t, s) }))
    )
    .sort((a, b) => b.net - a.net)[0];
  const mySources = sources?.teams.find((t) => t.rosterId === rosterId);
  // Its start/sit against its projections' lineup, and a way to the manager's Decisions
  const myDecisions = insights?.rosterPositions ? teamSeasonDecisions(insights).find((d) => d.rosterId === rosterId) : undefined;
  const ownerId = leagueData.rosters.find((r) => r.roster_id === rosterId)?.owner_id ?? null;
  const odds = (history?.checkpoints ?? []).map((c) => ({ week: c.week, p: c.odds[rosterId]?.playoffs ?? 0 }));
  const low = odds.length ? odds.reduce((m, o) => (o.p < m.p ? o : m)) : null;
  const high = odds.length ? odds.reduce((m, o) => (o.p > m.p ? o : m)) : null;
  const weekLabel = (w: number) => (w === 0 ? 'draft' : `wk ${w}`);
  // Still loading (a failed load just leaves its tiles out): their places are held, so the grid doesn't grow as they arrive
  const loadingInsights = !insights && !insightsError;
  const loadingTrades = !trades && !tradesError;
  const loadingSources = !sources && (loadingInsights || loadingTrades || (!draft && !draftError));
  const loadingHistory = !history && !historyError;

  return (
    <SectionCard id="season-in-review" title={`${season} in Review`} subtitle="Each manager's season in a page" gradientType="primary">
      <div className="space-y-4 p-4 sm:p-6">
        <label className="flex flex-wrap items-center gap-2 text-sm text-[var(--foreground)]">
          Team
          <select
            value={rosterId}
            onChange={(e) => setPicked(Number(e.target.value))}
            className="max-w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
          >
            {options.map((t) => (
              <option key={t.rosterId} value={t.rosterId}>
                {t.teamName}
                {t.rosterId === me.rosterId ? ' (you)' : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <Tile label="Finish" sub={`${ordinal(team.standing)} in the regular season`}>{finish}</Tile>
          <Tile label="Record" sub={`${team.totalPoints.toFixed(0)} pts, ${ordinal(pointsRank)} most`}>{formatRecord(team.wins, team.losses, team.ties)}</Tile>
          <Tile label="Best week" sub={`Week ${bestWeek + 1}`}>{scores[bestWeek]?.toFixed(2)}</Tile>
          <Tile label="Worst week" sub={`Week ${worstWeek + 1}`}>{scores[worstWeek]?.toFixed(2)}</Tile>
          {loadingInsights && (
            <>
              <Pending />
              <Pending />
            </>
          )}
          {mvp && (
            <Tile label="MVP" sub={`${mvp.points.toFixed(1)} pts in the lineup`}>
              {player(mvp.playerId)}
            </Tile>
          )}
          {pickup && pickup.startedPoints > 0 && (
            <Tile label="Best pickup" sub={`Week ${pickup.week}${pickup.bid ? `, $${pickup.bid}` : ''} · ${pickup.startedPoints.toFixed(1)} pts`}>
              {player(pickup.playerId)}
            </Tile>
          )}
          {loadingTrades && <Pending wide />}
          {trade && (
            <Tile
              wide
              label="Best trade"
              sub={`Week ${trade.t.week} with ${trade.t.sides.filter((s) => s.rosterId !== rosterId).map((s) => name(s.rosterId)).join(', ')} · ${signed(trade.net)} net pts${hasOverWaiver(trade.t) ? ' over waiver' : ''}`}
            >
              <span title={trade.s.receives.map(player).join(', ')}>
                {trade.s.receives.map((id) => shortName(player(id))).join(', ') || trade.s.picks.join(', ') || 'Picks and FAAB'}
              </span>
            </Tile>
          )}
          {loadingInsights && <Pending size="min-h-[97px] sm:min-h-[83px]" />}
          {myLineups && (
            <Tile
              label="Lineups"
              sub={
                <>
                  {myDecisions?.weeks
                    ? `Projections' lineup ${myDecisions.projectionLineupWeeks} of ${myDecisions.weeks} wks${myDecisions.noShows.length ? ` · started ${myDecisions.noShows.length} who couldn't play` : ''}`
                    : `${myLineups.leftOnBench.toFixed(0)} left on bench${myLineups.flippedLosses ? ` · ${myLineups.flippedLosses} loss${myLineups.flippedLosses === 1 ? '' : 'es'} it cost` : ''}`}
                  {ownerId && (
                    <>
                      {' '}
                      <a
                        href={decisionsLink(ownerId)}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          window.dispatchEvent(new CustomEvent(OPEN_DECISIONS_EVENT, { detail: ownerId }));
                        }}
                        className="text-[var(--accent)] hover:underline"
                      >
                        Decisions →
                      </a>
                    </>
                  )}
                </>
              }
            >
              {(myLineups.efficiency * 100).toFixed(1)}%{efficiencyRank && <span className="text-sm font-normal text-[var(--muted)]"> · {ordinal(efficiencyRank)}</span>}
            </Tile>
          )}
          {loadingSources && <Pending wide size="min-h-[161px]" />}
          {sources && mySources && (
            <div className="col-span-2 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                <Term
                  align="left"
                  tip={`Each start counts for how the team got that player: drafted, picked up, or traded for (the latest before that week), against the league's average team. It shows where the points came from, not a grade: a team that rarely trades gets more from its draft and less from trades. Wins are what its scoring would win on an average schedule, against an average team's${
                    sources.winsPerPoint > 0 ? ` (this season about ${Math.round(1 / sources.winsPerPoint)} points a win)` : ''
                  }; luck is the rest, to its real record.`}
                >
                  Where the points came from
                </Term>
              </div>
              <div className="mb-1.5 text-xs text-[var(--muted)]">Points by how players were acquired, vs. the average team</div>
              <ul className="space-y-1">
                {POINT_SOURCES.filter((k) => k !== 'other' || mySources.points.other > 0 || sources.avg.points.other > 0).map((k) => (
                  <SourceRow key={k} label={SOURCE_LABEL[k]} diff={mySources.points[k] - sources.avg.points[k]} scale={sources.scale} />
                ))}
              </ul>
              <div className="mt-2 text-sm text-[var(--foreground)]">
                <span className="font-semibold">{signed(mySources.total - sources.avg.total, 0)} pts</span>
                {myLuck && (
                  <>
                    {' '}
                    → <span className="font-semibold">{signed(myLuck.expectedWins - (myLuck.wins + myLuck.losses + myLuck.ties) / 2)} wins</span>
                    <span className="text-[var(--muted)]">
                      {' '}
                      · luck {signed(myLuck.total)} → {formatRecord(myLuck.wins, myLuck.losses, myLuck.ties)}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}
          {myLuck && (
            <Tile label="Luck" sub={`Close games ${formatRecord(myLuck.close.wins, myLuck.close.losses, myLuck.close.ties)}`}>
              {signed(myLuck.total)} wins
            </Tile>
          )}
          {loadingHistory && <Pending size="min-h-[107px] sm:min-h-[91px]" />}
          {low && high && (
            <Tile label="Playoff odds" sub={`Low ${pct(low.p)} (${weekLabel(low.week)}) · high ${pct(high.p)} (${weekLabel(high.week)})`}>
              <svg viewBox={`0 0 ${Math.max(odds.length - 1, 1)} 1`} preserveAspectRatio="none" className="mt-1 h-7 w-full" aria-hidden>
                <polyline
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                  points={odds.map((o, i) => `${i},${1 - o.p}`).join(' ')}
                />
              </svg>
            </Tile>
          )}
        </div>
      </div>
    </SectionCard>
  );
}
