'use client';

import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import LazyMount from '@/components/ui/LazyMount';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import SectionCard from '@/components/ui/SectionCard';
import { forgetShared, useSharedFetch } from '@/hooks/useSharedFetch';
import { useChartHover } from '@/hooks/useChartHover';
import { useMyTeam } from '@/hooks/useMyTeam';
import { useTapTooltip } from '@/hooks/useTapTooltip';
import { useTeamColors } from '@/hooks/useTeamColors';
import { useTiebreak } from '@/hooks/useTiebreak';
import { CHART_CONFIG, CHART_THEME, TEAM_COLORS } from '@/lib/constants';
import type { PlayoffFlow } from '@/lib/playoffFlow';
import type { TeamStats } from '@/lib/types';
import CustomTooltip from './CustomTooltip';

const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/New_York' });
const TIME = new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const HEIGHT = 340;
/** While the week is played, the chart reloads this often */
const LIVE_REFRESH_MS = 30_000;

/** The route's answer: the chart, or nothing to draw (204) */
async function loadFlow(url: string): Promise<{ flow: PlayoffFlow | null }> {
  const res = await fetch(url);
  if (res.status === 204) return { flow: null };
  if (!res.ok) throw new Error('Failed to load the final week’s odds');
  return { flow: (await res.json()) as PlayoffFlow };
}

/**
 * The final regular-season week's playoff odds as its games are played: one line per team whose
 * chance was ever in doubt that week (lib/playoffFlow.ts). Only game time is drawn, as in Game flow,
 * so the gaps between Thursday, Sunday and Monday are closed up and marked by day.
 */
export default function PlayoffFlowChart({
  season,
  teamStats,
  live = false,
  now,
  expectedWeek,
}: {
  season: string;
  teamStats: TeamStats[];
  live?: boolean;
  /** While live: each team's playoff chance right now (the odds table's) and when, drawn as the last point */
  now?: { t: number; playoffs: Record<number, number> } | null;
  /** The final week, when the chart is likely to show: its space is held while it loads (it often has nothing to draw otherwise) */
  expectedWeek?: number;
}) {
  const points = useTiebreak() === 'points';
  const url = `/api/playoff-flow?season=${season}${points ? '&tiebreak=points' : ''}`;
  // While live, a new key every minute the page is in view; the last chart stays up until the next arrives
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const bump = () => document.visibilityState === 'visible' && setTick((n) => n + 1);
    const id = window.setInterval(bump, LIVE_REFRESH_MS);
    document.addEventListener('visibilitychange', bump);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', bump);
    };
  }, [live]);
  const prefix = `playoff-flow:${url}:`;
  const key = `${prefix}${live ? tick : ''}`;
  const { data, error } = useSharedFetch(key, () => loadFlow(url), prefix);
  useEffect(() => {
    if (data) forgetShared(prefix, key);
  }, [data, prefix, key]);

  const { hoveredItem, setHoveredItem, clearHovered, isHovered, isOtherHovered } = useChartHover<string>();
  const me = useMyTeam();
  const tap = useTapTooltip()();
  const allColors = useTeamColors(teamStats);
  const flow = data?.flow ?? null;
  const usernameOf = useMemo(() => new Map(teamStats.map((t) => [t.rosterId, t.username])), [teamStats]);
  const lines = useMemo(
    // A handful of lines: the palette's first colors, which are far apart (two teams' own colors can be close)
    () =>
      flow
        ? allColors.filter((c) => flow.teams.some((t) => usernameOf.get(t.rosterId) === c.username)).map((c, k) => ({ ...c, color: TEAM_COLORS[k % TEAM_COLORS.length] }))
        : [],
    [flow, allColors, usernameOf]
  );
  const rows = useMemo(() => {
    if (!flow) return [];
    const out = flow.times.map((t, i) => {
      const row: Record<string, number> = { i, t };
      for (const team of flow.teams) {
        const username = usernameOf.get(team.rosterId);
        if (username) row[username] = Math.round(team.playoffs[i] * 1000) / 10;
      }
      return row;
    });
    // Live, the chart ends where the odds table is now (the replay runs a little behind)
    if (live && now && now.t > flow.times[flow.times.length - 1]) {
      const row: Record<string, number> = { i: out.length, t: now.t };
      for (const team of flow.teams) {
        const username = usernameOf.get(team.rosterId);
        const p = now.playoffs[team.rosterId];
        if (username && p !== undefined) row[username] = Math.round(p * 1000) / 10;
      }
      out.push(row);
    }
    return out;
  }, [flow, usernameOf, live, now]);

  const footer = (week: number) => (
    <span>
      The playoff odds run again every few minutes of game time, from the standings before week {week} and each week {week}{' '}
      game&apos;s live odds then (the Live tab&apos;s, replayed). Teams that were in or out all week aren&apos;t drawn. Only game
      time is shown, so the gaps between game days are closed up.
    </span>
  );
  const subtitle = live ? 'Each bubble team’s chance to make the playoffs as the games are played' : 'Each bubble team’s chance to make the playoffs as the games were played';
  // While it loads, where it's expected: its space (the chart body's measured height), so nothing below moves
  if (!data && !error && expectedWeek !== undefined) {
    return (
      <SectionCard id="final-week-odds" jumpLabel="Final week" title={`Week ${expectedWeek} Playoff Odds`} subtitle={subtitle} gradientType="info" footer={footer(expectedWeek)}>
        <LoadingSpinner height={{ phone: 372, wide: 388, from: 'sm' }} message="Replaying the week's odds..." />
      </SectionCard>
    );
  }
  // Nothing in doubt, no log, or not the final week yet: no card (a failed load too, it's an extra)
  if (!flow || rows.length < 2) return null;
  const days = rows.filter((r, i) => i === 0 || DAY.format(r.t * 1000) !== DAY.format(rows[i - 1].t * 1000));
  const lineOpacity = (username: string) =>
    isOtherHovered(username) ? CHART_CONFIG.opacity.dimmed : hoveredItem === null && me.username !== null && username !== me.username && lines.some((l) => l.username === me.username) ? 0.4 : CHART_CONFIG.opacity.default;

  return (
    <SectionCard
      id="final-week-odds"
      jumpLabel="Final week"
      title={`Week ${flow.week} Playoff Odds`}
      subtitle={subtitle}
      gradientType="info"
      footer={footer(flow.week)}
    >
      <div className="p-4 sm:p-6">
        <LazyMount height={HEIGHT}>
          <ResponsiveContainer width="100%" height={HEIGHT}>
            <LineChart data={rows} margin={{ top: 22, right: 8, bottom: 0, left: -12 }} {...tap.chartProps}>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART_THEME.grid} vertical={false} />
              <XAxis dataKey="i" type="number" domain={[0, rows.length - 1]} hide />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v: number) => `${v}%`}
                tick={{ fill: CHART_THEME.tick, fontSize: 12 }}
                axisLine={{ stroke: CHART_THEME.axis }}
                tickLine={{ stroke: CHART_THEME.axis }}
              />
              {days.map((d) => (
                <ReferenceLine
                  key={d.i}
                  x={d.i}
                  stroke="var(--border)"
                  label={{ value: DAY.format(d.t * 1000), position: 'top', fill: 'var(--muted)', fontSize: 11 }}
                />
              ))}
              <Tooltip
                isAnimationActive={false}
                active={tap.active}
                cursor={{ stroke: CHART_THEME.axis, strokeWidth: 1 }}
                content={(props) => (
                  <CustomTooltip
                    active={props.active}
                    payload={props.payload as never}
                    label={props.payload?.[0] ? TIME.format((props.payload[0].payload as { t: number }).t * 1000) : ''}
                    teams={lines}
                    valueFormatter={(v) => `${v.toFixed(1)}%`}
                  />
                )}
                wrapperStyle={{ zIndex: 9999 }}
              />
              <Legend onMouseEnter={(e) => setHoveredItem(e.dataKey as string)} onMouseLeave={clearHovered} wrapperStyle={{ color: CHART_THEME.legend, fontSize: 13, paddingTop: 12 }} />
              {lines.map(({ username, teamName, color }) => (
                <Line
                  isAnimationActive={false}
                  key={username}
                  type="linear"
                  dataKey={username}
                  name={teamName || username}
                  stroke={color}
                  dot={false}
                  activeDot={{ r: CHART_CONFIG.dotRadius.active }}
                  strokeWidth={isHovered(username) || username === me.username ? CHART_CONFIG.strokeWidth.hovered : CHART_CONFIG.strokeWidth.default}
                  strokeOpacity={lineOpacity(username)}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </LazyMount>
      </div>
    </SectionCard>
  );
}
