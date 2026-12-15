'use client';

import { useMemo, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceArea } from 'recharts';
import LazyMount from '@/components/ui/LazyMount';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RetryButton from '@/components/ui/RetryButton';
import SectionCard from '@/components/ui/SectionCard';
import { CHART_CONFIG, CHART_THEME } from '@/lib/constants';
import { useChartHover } from '@/hooks/useChartHover';
import { useMyTeam } from '@/hooks/useMyTeam';
import { useOddsHistory } from '@/hooks/useOddsData';
import { useTapTooltip } from '@/hooks/useTapTooltip';
import { useTeamColors } from '@/hooks/useTeamColors';
import type { OddsResult } from '@/lib/analyze/playoffOdds';
import type { OddsSnapshot } from '@/lib/oddsHistory';
import type { TeamStats } from '@/lib/types';
import CustomTooltip from './CustomTooltip';

interface OddsHistoryChartProps {
  season: string;
  /** The season's team stats, for names, colors and divisions */
  teamStats: TeamStats[];
  /** The Playoffs tab's odds before this week's games: they stand for the last scored week's point */
  latestOdds?: OddsResult | null;
  /** Weeks scored, to know which checkpoint the latest odds replace */
  lastScoredWeek?: number;
  /**
   * The odds now, when they're past the last checkpoint: the table's live odds once this week has
   * kicked off, or in the playoffs the title and last-place odds of Who Wins It All. They get a point
   * of their own ('Now'), so the chart ends where those do
   */
  liveOdds?: NowOdds | null;
  liveWeek?: number;
  /** A finished season: load the pre-built file (web/public/data/odds-history/) first */
  complete?: boolean;
}

type Outcome = keyof OddsSnapshot;

/** Each team's odds now, by outcome (the Playoffs tab's OddsResult fits) */
export type NowOdds = { teams: Record<number, Partial<Record<Outcome, number | null>>> };

/**
 * Week-by-week odds: each team's chance of the chosen outcome as of the draft and after every
 * completed week, the playoff-odds model re-run with only what was known then
 * (/api/odds-history/{season}, lib/oddsHistory.ts).
 */
export default function OddsHistoryChart({ season, teamStats, latestOdds, lastScoredWeek, liveOdds, liveWeek, complete = false }: OddsHistoryChartProps) {
  // Until one is picked: the title once the regular season is over (the playoff odds are settled), else the playoffs
  const [picked, setOutcome] = useState<Outcome | null>(null);
  const { hoveredItem, setHoveredItem, clearHovered, isHovered, isOtherHovered } = useChartHover<string>();
  const me = useMyTeam();
  // Your line stands out and the rest step back, until one is hovered or tapped
  const lineOpacity = (username: string) =>
    isOtherHovered(username) ? CHART_CONFIG.opacity.dimmed : hoveredItem === null && me.username !== null && username !== me.username ? 0.4 : CHART_CONFIG.opacity.default;
  const tap = useTapTooltip()();

  // Refetched when a week is scored with the page open, so the chart gains that week's point
  const { data, error, retry } = useOddsHistory(season, complete, lastScoredWeek);

  const usernames = useMemo(() => teamStats.map((t) => t.username), [teamStats]);
  const teamColors = useTeamColors(teamStats, usernames);

  const options = useMemo(() => {
    const hasTitle = !!data?.checkpoints.some((c) => Object.values(c.odds).some((o) => o.champion !== null));
    const hasToilet = !!data?.hasToiletBowl && !!data?.checkpoints.some((c) => Object.values(c.odds).some((o) => o.lastPlace !== null));
    return [
      { key: 'playoffs' as const, label: 'Make the playoffs' },
      { key: 'bye' as const, label: 'Playoff bye' },
      ...(data?.hasDivisions ? [{ key: 'division' as const, label: 'Win the division' }] : []),
      ...(hasTitle ? [{ key: 'champion' as const, label: 'Win the league' }] : []),
      ...(hasToilet ? [{ key: 'toiletBye' as const, label: 'Toilet bowl bye' }] : []),
      ...(hasToilet ? [{ key: 'lastPlace' as const, label: 'Lose the toilet bowl' }] : []),
    ];
  }, [data]);
  const outcome: Outcome = picked ?? (data?.complete && options.some((o) => o.key === 'champion') ? 'champion' : 'playoffs');

  const chartData = useMemo(() => {
    if (!data) return [];
    const byRoster = new Map(teamStats.map((t) => [t.rosterId, t.username]));
    // Past the regular season only the title and last place still move: the other outcomes stop there
    const throughPlayoffs = outcome === 'champion' || outcome === 'lastPlace';
    const pct = (value: number | null | undefined) => (value === null || value === undefined ? null : Math.round(value * 1000) / 10);
    const rows = data.checkpoints.filter((c) => throughPlayoffs || c.week <= data.regularSeasonEnd).map((c) => {
      // The last scored week's point is the Playoffs tab's own odds before this week's games (they also count this week's injuries)
      const latest = latestOdds && c.week === lastScoredWeek ? latestOdds.teams : null;
      const row: Record<string, string | number> = { week: c.week === 0 ? 'Draft' : `W${c.week}` };
      for (const [rid, o] of Object.entries(c.odds)) {
        const username = byRoster.get(Number(rid));
        const value = pct(latest?.[Number(rid)]?.[outcome] ?? o[outcome]);
        if (username && value !== null) row[username] = value;
      }
      return row;
    });
    // While this week is played, one more point: the live odds, the same numbers as the table above
    const lastWeek = data.checkpoints[data.checkpoints.length - 1]?.week ?? -1;
    if (liveOdds && liveWeek !== undefined && liveWeek > lastWeek && (throughPlayoffs || liveWeek <= data.regularSeasonEnd)) {
      const row: Record<string, string | number> = { week: 'Now' };
      for (const [rid, o] of Object.entries(liveOdds.teams)) {
        const username = byRoster.get(Number(rid));
        const value = pct(o[outcome]);
        if (username && value !== null) row[username] = value;
      }
      if (Object.keys(row).length > 1) rows.push(row);
    }
    return rows;
  }, [data, teamStats, outcome, latestOdds, lastScoredWeek, liveOdds, liveWeek]);

  const title = 'Odds Week by Week';
  if (error) {
    return (
      <SectionCard id="odds-week-by-week" jumpLabel="Week by week" title={title} gradientType="info">
        <div className="px-6 py-8">
          <p className="text-[var(--muted)]">Couldn&apos;t load the odds history: {error}</p>
          <RetryButton onClick={retry} />
        </div>
      </SectionCard>
    );
  }
  // The playoff weeks on the chart, shaded
  // The live point ('Now') is shaded when the week being played is a playoff week
  const playoffLabels = chartData
    .map((r) => r.week as string)
    .filter((w) => (w === 'Now' ? (liveWeek ?? 0) : w.startsWith('W') ? Number(w.slice(1)) : 0) > (data?.regularSeasonEnd ?? 99));
  if (!data) return <LoadingSpinner title={title} gradientType="info" height={636} message="Replaying the season's odds..." />;
  if (data.checkpoints.length < 2) return null;
  const selected = options.some((o) => o.key === outcome) ? outcome : 'playoffs';

  return (
    <SectionCard
      id="odds-week-by-week"
      jumpLabel="Week by week" title={title}
      subtitle={data.complete ? 'How each team’s odds moved through the season' : 'How each team’s odds have moved so far'}
      gradientType="info"
      footer={
        <span>
          Each point is the playoff-odds model re-run with only what was known then: rosters (the drafted ones, then each
          week&apos;s), records and points so far, and the projections published that week, carried forward with bye weeks (a player on bye that week goes by the next week&apos;s).
          The Draft point has no games played, and the model&apos;s weights were fitted from week 3 on, so the first points
          are rougher. Earlier points don&apos;t discount injured players, since past injury reports aren&apos;t kept
          {liveOdds ? '; the live point is this week as it is being played, the same odds as above' : ''}. Through the playoffs (shaded), the title and
          last-place odds go on after each playoff week: the brackets as they stood then, played out with the model as the regular
          season ended.
        </span>
      }
    >
      <label className="flex flex-wrap items-center gap-2 px-6 pt-4 text-sm text-[var(--foreground)]">
        Chance to
        <select
          value={selected}
          onChange={(e) => setOutcome(e.target.value as Outcome)}
          className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
        >
          {options.map((opt) => (
            <option key={opt.key} value={opt.key}>{opt.label.toLowerCase()}</option>
          ))}
        </select>
      </label>
      <div className="p-6">
        <LazyMount height={CHART_CONFIG.defaultHeight}>
          <ResponsiveContainer width="100%" height={CHART_CONFIG.defaultHeight}>
            <LineChart data={chartData} {...tap.chartProps}>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART_THEME.grid} />
              <XAxis dataKey="week" tick={{ fill: CHART_THEME.tick }} axisLine={{ stroke: CHART_THEME.axis }} tickLine={{ stroke: CHART_THEME.axis }} />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v: number) => `${v}%`}
                tick={{ fill: CHART_THEME.tick }}
                axisLine={{ stroke: CHART_THEME.axis }}
                tickLine={{ stroke: CHART_THEME.axis }}
              />
              {playoffLabels.length > 0 && (
                <ReferenceArea
                  x1={`W${data.regularSeasonEnd}`}
                  x2={playoffLabels[playoffLabels.length - 1]}
                  fill={CHART_THEME.grid}
                  fillOpacity={0.35}
                  label={{ value: 'Playoffs', position: 'insideTop', fill: CHART_THEME.tick, fontSize: 12 }}
                />
              )}
              <Tooltip isAnimationActive={false}
                active={tap.active}
                cursor={{ stroke: CHART_THEME.axis, strokeWidth: 1 }}
                content={<CustomTooltip teams={teamColors} valueFormatter={(value) => `${value.toFixed(1)}%`} />}
                wrapperStyle={{ zIndex: 9999 }}
              />
              <Legend onMouseEnter={(e) => setHoveredItem(e.dataKey as string)} onMouseLeave={clearHovered} wrapperStyle={{ color: CHART_THEME.legend }} />
              {teamColors.map(({ username, teamName, color }) => (
                <Line
                  isAnimationActive={false}
                  key={username}
                  type="monotone"
                  dataKey={username}
                  name={teamName || username}
                  stroke={color}
                  connectNulls
                  strokeWidth={isHovered(username) || username === me.username ? CHART_CONFIG.strokeWidth.hovered : CHART_CONFIG.strokeWidth.default}
                  strokeOpacity={lineOpacity(username)}
                  dot={{ r: isHovered(username) ? CHART_CONFIG.dotRadius.hovered : CHART_CONFIG.dotRadius.default, opacity: lineOpacity(username) }}
                  activeDot={{ r: CHART_CONFIG.dotRadius.active }}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </LazyMount>
      </div>
    </SectionCard>
  );
}
