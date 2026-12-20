'use client';

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Area, AreaChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchFirst, forgetShared, useSharedFetch } from '@/hooks/useSharedFetch';
import { playedSamples } from '@/lib/flowTrim';
import { biggestPlays, cleanPlay, type WinHistory } from '@/lib/winHistory';
import { percent } from '@/lib/format';

interface WinSwingProps {
  season: string;
  week: number;
  /** The dialog's left team (odds are shown from its side) and right team */
  a: { rosterId: number; name: string };
  b: { rosterId: number; name: string };
  /** The week in progress: the odds saved so far (/api/live/history), reloaded when refreshKey changes */
  live?: boolean;
  refreshKey?: string;
  /** The week in progress: a's odds, both scores and projected finals right now (the Live tab's), drawn as the last point */
  now?: { odds: number; sa: number; sb: number; pa?: number; pb?: number };
  /** Full screen: a tall chart and every saved big play, listed; onClose leaves it */
  full?: boolean;
  onClose?: () => void;
}

/** The first season with charts, pre-built (public/data/win-history): earlier ones get no placeholder */
const FIRST_SEASON = 2022;

/** The chart's space while it loads: its header, a pulsing chart and its legend line, the same heights */
function Loading() {
  return (
    <div className="px-2 pt-3 sm:px-3" aria-busy="true" aria-label="Loading the game flow chart">
      <div className="mb-1 text-[11px] text-[var(--muted)] sm:text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold uppercase tracking-wider">Game flow</span>
          <span className="invisible flex gap-0.5 rounded-full border p-0.5" aria-hidden>
            <span className="px-2 py-0.5 font-semibold">Odds</span>
          </span>
        </div>
        <div className="mt-0.5 w-40 max-w-full animate-pulse rounded bg-[var(--surface)]">&nbsp;</div>
      </div>
      <div className="h-20 w-full animate-pulse rounded bg-[var(--surface)]" />
      <div className="text-[11px]">&nbsp;</div>
    </div>
  );
}

/** Plays closer than this share of the chart's width share one tap area (each keeps its line) */
const GROUP_SHARE = 0.03;

/** Each team's line in the score view */
const A_COLOR = '#3b82f6';
const B_COLOR = '#f59e0b';
/** A group's count when its plays went both teams' ways */
const MIXED_COLOR = '#6b7280';

// The view picked, for every matchup this visit
let rememberedView: 'odds' | 'score' = 'odds';
/** Whether the big plays' lines show on the chart (a toggle, remembered the same way) */
let rememberedLines = true;

const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/New_York' });
const TIME = new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

/**
 * Game flow: the left team's live win odds through the week, or both teams' scores (a toggle),
 * replayed from the play-by-play with the Live tab's model (lib/winHistory.ts), or from the shared
 * live log for the week in progress (lib/winReplay.ts). Only game time is drawn, so the gaps between Thursday, Sunday and Monday are
 * closed up and marked by day, and only while the matchup's starters played (lib/flowTrim.ts).
 */
export default function WinSwing(props: WinSwingProps) {
  const { season, week, a, b, live = false, refreshKey = '', now, full = false, onClose } = props;
  const [expanded, setExpanded] = useState(false);
  const [view, setViewState] = useState(rememberedView);
  const [showLines, setShowLinesState] = useState(rememberedLines);
  const setShowLines = (on: boolean) => {
    rememberedLines = on;
    setShowLinesState(on);
  };
  // Full screen: each play's row in the list, to scroll to when its line is picked on the chart
  const rowRefs = useRef(new Map<number, HTMLButtonElement>());
  // The big play whose details show (clicked or tapped: hovering is for reading the odds)
  const [picked, setPicked] = useState<number | null>(null);
  // Over a big play's tap area (for the pointer): the chart keeps the mouse, so its odds still show
  const [overPlay, setOverPlay] = useState(false);
  // Full screen: the window's size, kept current as a phone turns
  const [viewport, setViewport] = useState(() => (typeof window === 'undefined' ? { w: 1024, h: 768 } : { w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    if (!full) return;
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [full]);
  // Full screen: Escape leaves it (and not the dialog under it)
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full, onClose]);
  const setView = (v: typeof view) => {
    rememberedView = v;
    setViewState(v);
  };
  // A finished week: the play-by-play replay, or the live log's replay until it's built
  const saved = `/api/live/history?season=${season}&week=${week}`;
  // A live refresh keeps the last chart up until the new one arrives, so the dialog doesn't jump
  const historyKey = `win-history:${season}:${week}:${live ? refreshKey : ''}`;
  const { data, error } = useSharedFetch<WinHistory>(
    historyKey,
    () => fetchFirst(live ? [saved] : [`/data/win-history/${season}/${week}.json`, saved], 'the win history'),
    `win-history:${season}:${week}:`
  );
  // A live week reloads every few seconds: once the new one is in, the earlier copies aren't needed
  useEffect(() => {
    if (data) forgetShared(`win-history:${season}:${week}:`, historyKey);
  }, [data, season, week, historyKey]);
  const m = data?.matchups.find((x) => (x.a === a.rosterId && x.b === b.rosterId) || (x.a === b.rosterId && x.b === a.rosterId));
  // While a finished week's chart loads, its space is held so the lineups under it don't jump
  if (!data) return error || live || full || Number(season) < FIRST_SEASON ? null : <Loading />;
  if (!m || data.times.length < 2) return null;

  const flip = m.a !== a.rosterId;
  // Only while this matchup's starters played: not the days (or the hours before and after) its odds sat still
  const kept = playedSamples(data.times, m.odds, m.scores);
  const times = kept.map((k) => data.times[k]);
  const points = kept.map((k, i) => {
    const t = data.times[k];
    const p = flip ? 1 - m.odds[k] : m.odds[k];
    const [sa, sb] = flip ? [m.scores[k][1], m.scores[k][0]] : m.scores[k];
    const proj = m.projected?.[k];
    const [pa, pb] = proj ? (flip ? [proj[1], proj[0]] : proj) : [null, null];
    // In percent, unrounded: it's rounded once where it's shown
    return { i, t, p: p * 100, sa, sb, pa: pa as number | null, pb: pb as number | null };
  });
  // Live, the chart ends at the odds the card shows now: the log moves every 30 seconds at most
  if (live && now) {
    const t = Math.max(Math.floor(Date.now() / 1000), data.times[data.times.length - 1]);
    // Its projected finals only after saved ones, so a week saved without them draws no stub
    const withProjected = now.pa !== undefined && now.pb !== undefined && (points.length === 0 || points[points.length - 1].pa !== null);
    points.push({ i: points.length, t, p: now.odds * 100, sa: now.sa, sb: now.sb, pa: withProjected ? now.pa! : null, pb: withProjected ? now.pb! : null });
  }
  // Where each game day starts, for its label
  const days = points.filter((pt, i) => i === 0 || DAY.format(pt.t * 1000) !== DAY.format(points[i - 1].t * 1000));
  // Lead changes: the favorite flipping, counted only once the odds get past 55% the other way
  let swings = 0;
  let side = 0;
  for (const pt of points) {
    const now = pt.p > 55 ? 1 : pt.p < 45 ? -1 : 0;
    if (now && side && now !== side) swings++;
    if (now) side = now;
  }
  // Projected finals (score plus what's still expected), dashed on the score view, where saved
  const hasProjected = points.some((pt) => pt.pa !== null);
  const low = Math.min(...points.map((pt) => pt.p));
  const high = Math.max(...points.map((pt) => pt.p));
  const won = points[points.length - 1].p > 50;
  // Share of game time the left team was ahead on the scoreboard
  const scored = points.filter((pt) => pt.sa > 0 || pt.sb > 0);
  const ledShare = scored.length ? Math.round((100 * scored.filter((pt) => pt.sa > pt.sb).length) / scored.length) : 0;
  const dayLines: ReactNode = days.map((d) => (
    <ReferenceLine
      key={d.i}
      x={d.i}
      stroke="var(--border)"
      label={{ value: DAY.format(d.t * 1000), position: 'insideTopLeft', fill: 'var(--muted)', fontSize: 9 }}
    />
  ));
  // The favorite and its chance (always 50% or more), from the left team's odds in percent
  const favored = (p: number) => (p >= 50 ? `${a.name} ${percent(p / 100)}` : `${b.name} ${percent(1 - p / 100)}`);
  const tooltip = ({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }> }) => {
    const pt = active ? (payload?.[0]?.payload as (typeof points)[number] | undefined) : undefined;
    if (!pt) return null;
    return (
      <div className="rounded-md border border-[var(--chart-tooltip-border)] bg-[var(--chart-tooltip-bg)] px-2 py-1 text-xs shadow">
        <div className="text-[var(--chart-tooltip-muted)]">{TIME.format(pt.t * 1000)} ET</div>
        <div className="font-semibold text-[var(--chart-tooltip-text)]">
          {pt.sa.toFixed(1)}–{pt.sb.toFixed(1)} · {favored(pt.p)}
        </div>
        {view === 'score' && pt.pa !== null && pt.pb !== null && (
          <div className="text-[var(--chart-tooltip-muted)]">
            Projected {pt.pa.toFixed(1)}–{pt.pb.toFixed(1)}
          </div>
        )}
      </div>
    );
  };
  // Big plays, from the left team's side, placed between the samples around them
  // The chart shows the biggest few; full screen every one saved
  const plays = (full ? (m.events ?? []) : biggestPlays(m.events ?? [])).map((e) => {
    const before = flip ? 1 - e.before : e.before;
    const after = flip ? 1 - e.after : e.after;
    const players = e.players.map((pl) => ({ ...pl, left: flip ? pl.side === 'b' : pl.side === 'a' }));
    const j = times.findIndex((t) => t > e.t);
    const x = j === -1 ? times.length - 1 : j === 0 ? 0 : j - 1 + (e.t - times[j - 1]) / (times[j] - times[j - 1]);
    const net = players.reduce((s, pl) => s + (pl.left ? pl.pts : -pl.pts), 0);
    return { t: e.t, desc: e.desc, before, after, players, x, helpsLeft: after !== before ? after > before : net >= 0 };
  });
  // Plays within GROUP_SHARE of the chart's width of each other share one tap area and card
  const groups: number[][] = [];
  plays.forEach((pl, i) => {
    const last = groups[groups.length - 1];
    if (last && (pl.x - plays[last[0]].x) / Math.max(points.length - 1, 1) < GROUP_SHARE) last.push(i);
    else groups.push([i]);
  });
  const shown = picked !== null && groups[picked] ? groups[picked].map((i) => plays[i]) : null;
  // A group helps whichever side its plays moved the odds toward
  const groupHelpsLeft = (g: number[]) => {
    const first = plays[g[0]];
    const last = plays[g[g.length - 1]];
    return last.after !== first.before ? last.after > first.before : first.helpsLeft;
  };
  // Each team's color in both views: a play for the left team is blue, for the right amber
  const markerColor = (helpsLeft: boolean) => (helpsLeft ? A_COLOR : B_COLOR);
  // The big-play group under the pointer: its lines plus 8px either side, the closest if two overlap
  const groupAt = (e: MouseEvent<HTMLDivElement>): number | null => {
    if (!showLines) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const span = Math.max(points.length - 1, 1);
    let best: { gi: number; d: number } | null = null;
    groups.forEach((g, gi) => {
      const xs = g.map((i) => (plays[i].x / span) * rect.width);
      const [from, to] = [Math.min(...xs), Math.max(...xs)];
      if (x < from - 8 || x > to + 8) return;
      const d = x < from ? from - x : x > to ? x - to : 0;
      if (!best || d < best.d) best = { gi, d };
    });
    return (best as { gi: number } | null)?.gi ?? null;
  };
  // Above 50% in the left team's color, below in the right's: the gradient splits at the 50% line
  const id = `swing-${season}-${week}-${m.matchupId}${full ? '-full' : ''}`;
  // In pixels, for the gradient's 50% split. Full screen: wide rather than tall (about 0.55 of the
  // width, so a phone held upright gets a short, wide chart), within 60% of the window's height
  // in 45% of the window's height, so the play list below keeps room to scroll
  const chartHeight = full ? Math.round(Math.max(160, Math.min(viewport.w * 0.55, viewport.h * 0.45, 520))) : 80;
  // A line picked on the chart; full screen, the list scrolls to its first play (only the list moves)
  const pickFromChart = (gi: number) => {
    const next = picked === gi ? null : gi;
    setPicked(next);
    if (full && next !== null) rowRefs.current.get(groups[next][0])?.scrollIntoView({ block: 'nearest' });
  };
  const playRow = (pl: (typeof plays)[number]) => (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <span className="shrink-0 text-[var(--muted)]">{TIME.format(pl.t * 1000)} ET</span>
        <span className="truncate font-semibold tabular-nums" style={{ color: markerColor(pl.helpsLeft) }}>
          {/* From the side of the team the play helped */}
          {pl.helpsLeft ? a.name : b.name} {percent(pl.helpsLeft ? pl.before : 1 - pl.before)} → {percent(pl.helpsLeft ? pl.after : 1 - pl.after)}
        </span>
      </div>
      <div className="mt-0.5 text-[var(--foreground)]">{pl.desc && cleanPlay(pl.desc)}</div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[var(--muted)]">
        {pl.players.map((p) => (
          <span key={`${p.side}-${p.name}`}>
            <span style={{ color: p.left ? A_COLOR : B_COLOR }}>●</span> {p.name} {p.pts > 0 ? '+' : '−'}
            {Math.abs(p.pts).toFixed(1)}
          </span>
        ))}
      </div>
    </>
  );

  return (
    // Full screen: a column the height of the window, the chart fixed at the top and the plays scrolling under it
    <div className={full ? 'flex h-full min-h-0 flex-col' : 'px-2 pt-3 sm:px-3'}>
      <div className={`mb-1 text-[var(--muted)] ${full ? 'text-xs sm:text-sm' : 'text-[11px] sm:text-xs'}`}>
        {full && (
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="truncate text-base font-semibold text-[var(--foreground)] sm:text-lg">
              {a.name} vs {b.name}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Exit full screen"
              className="shrink-0 rounded-md p-1.5 text-lg leading-none text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
            >
              ✕
            </button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="font-semibold uppercase tracking-wider">Game flow</span>
          <span className="flex gap-0.5 rounded-full border border-[var(--border)] p-0.5" role="group" aria-label="Show">
            {(['odds', 'score'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                aria-pressed={view === v}
                className={`rounded-full px-2 py-0.5 font-semibold ${view === v ? 'bg-[var(--info-bg)] text-[var(--info-text)]' : 'hover:text-[var(--foreground)]'}`}
              >
                {v === 'odds' ? 'Odds' : 'Score'}
              </button>
            ))}
          </span>
          {plays.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowLines(!showLines);
                if (showLines && !full) setPicked(null);
              }}
              aria-pressed={showLines}
              title={showLines ? "Hide the big plays' lines" : "Show the big plays' lines"}
              className={`rounded-full border border-[var(--border)] px-2 py-0.5 font-semibold ${showLines ? 'bg-[var(--info-bg)] text-[var(--info-text)]' : 'hover:text-[var(--foreground)]'}`}
            >
              Lines
            </button>
          )}
          {!full && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              aria-label="Full screen"
              title="Full screen"
              className="ml-auto rounded p-1 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
              </svg>
            </button>
          )}
        </div>
        <div className="mt-0.5 truncate">
          {view === 'score'
            ? `${a.name} led ${ledShare}% of the time`
            : live
              ? `${favored(points[points.length - 1].p)} now`
              : won
                ? `${a.name} won from ${percent(low / 100)}`
                : `${a.name} peaked at ${percent(high / 100)}`}
          {view === 'odds' && swings > 0 && ` · ${swings} lead change${swings === 1 ? '' : 's'}`}
        </div>
      </div>
      <div
        className="relative w-full"
        style={{ height: chartHeight, cursor: overPlay ? 'pointer' : undefined }}
        onClick={(e) => {
          const gi = groupAt(e);
          if (gi !== null) pickFromChart(gi);
        }}
        onMouseMove={(e) => setOverPlay(groupAt(e) !== null)}
        onMouseLeave={() => setOverPlay(false)}
      >
        <ResponsiveContainer width="100%" height="100%">
          {view === 'score' ? (
            <LineChart data={points} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
              <XAxis dataKey="i" type="number" domain={[0, points.length - 1]} hide />
              <YAxis domain={[0, 'dataMax']} hide />
              {dayLines}
              <Tooltip isAnimationActive={false} cursor={{ stroke: 'var(--muted)', strokeWidth: 1 }} content={tooltip} />
              <Line type="stepAfter" dataKey="sa" stroke={A_COLOR} strokeWidth={1.75} dot={false} isAnimationActive={false} />
              <Line type="stepAfter" dataKey="sb" stroke={B_COLOR} strokeWidth={1.75} dot={false} isAnimationActive={false} />
              {hasProjected && (
                <Line type="stepAfter" dataKey="pa" stroke={A_COLOR} strokeOpacity={0.6} strokeWidth={1.25} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
              )}
              {hasProjected && (
                <Line type="stepAfter" dataKey="pb" stroke={B_COLOR} strokeOpacity={0.6} strokeWidth={1.25} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
              )}
            </LineChart>
          ) : (
            <AreaChart data={points} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
              <defs>
                {/* In the chart's own pixels (2 of top margin), so the split sits on the 50% line: the
                    left team's color while it's favored, the right team's while it is */}
                <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2={chartHeight}>
                  <stop offset="0%" stopColor={A_COLOR} stopOpacity={0.4} />
                  <stop offset="50%" stopColor={A_COLOR} stopOpacity={0.06} />
                  <stop offset="50%" stopColor={B_COLOR} stopOpacity={0.06} />
                  <stop offset="100%" stopColor={B_COLOR} stopOpacity={0.4} />
                </linearGradient>
                <linearGradient id={`${id}-line`} gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2={chartHeight}>
                  <stop offset="50%" stopColor={A_COLOR} />
                  <stop offset="50%" stopColor={B_COLOR} />
                </linearGradient>
              </defs>
              <XAxis dataKey="i" type="number" domain={[0, points.length - 1]} hide />
              <YAxis domain={[0, 100]} hide />
              <ReferenceLine y={50} stroke="var(--border)" strokeDasharray="3 3" />
              {dayLines}
              <Tooltip isAnimationActive={false} cursor={{ stroke: 'var(--muted)', strokeWidth: 1 }} content={tooltip} />
              <Area type="monotone" dataKey="p" stroke={`url(#${id}-line)`} strokeWidth={1.75} fill={`url(#${id})`} baseValue={50} isAnimationActive={false} />
            </AreaChart>
          )}
        </ResponsiveContainer>
        {/* Big plays: a thin line each; close ones share one tap area, with their count centered above */}
        {showLines && groups.map((g, gi) => {
          const span = Math.max(points.length - 1, 1);
          const xs = g.map((i) => (plays[i].x / span) * 100);
          const from = Math.min(...xs);
          const to = Math.max(...xs);
          const on = picked === gi;
          // Plays for both teams: a neutral count, so it doesn't read as one side's run
          const mixed = new Set(g.map((i) => plays[i].helpsLeft)).size > 1;
          const color = mixed ? MIXED_COLOR : markerColor(groupHelpsLeft(g));
          return (
            <button
              key={`${plays[g[0]].t}-${gi}`}
              type="button"
              aria-label={`${g.length > 1 ? `${g.length} big plays` : 'Big play'} at ${TIME.format(plays[g[0]].t * 1000)}`}
              // Keyboard only: the chart under it takes the mouse (its click picks the play) so hovering shows the odds
              onClick={(e) => e.detail === 0 && pickFromChart(gi)}
              // From the first line to the last, with 8px either side to tap
              className="pointer-events-none absolute inset-y-0"
              style={{ left: `calc(${from}% - 8px)`, width: `calc(${to - from}% + 16px)` }}
            >
              {g.map((i, k) => (
                <span
                  key={i}
                  className="absolute inset-y-0 -translate-x-1/2"
                  style={{
                    left: to > from ? `calc(8px + (100% - 16px) * ${(xs[k] - from) / (to - from)})` : '50%',
                    width: on ? 2 : 1,
                    backgroundColor: markerColor(plays[i].helpsLeft),
                    opacity: picked === null || on ? 0.9 : 0.35,
                  }}
                />
              ))}
              {g.length > 1 && (
                <span
                  className="absolute -top-1 left-1/2 -translate-x-1/2 rounded-full px-1 text-[8px] font-bold leading-3 text-white"
                  style={{ backgroundColor: color }}
                >
                  {g.length}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="flex justify-between gap-2 text-[11px] text-[var(--muted)]">
        {view === 'score' ? (
          <>
            <span className="flex min-w-0 items-center gap-1">
              <span className="h-0.5 w-3 shrink-0" style={{ backgroundColor: A_COLOR }} />
              <span className="truncate">{a.name}</span>
            </span>
            {hasProjected && (
              <span className="flex shrink-0 items-center gap-1">
                <span className="w-3 border-t border-dashed border-[var(--muted)]" />
                projected
              </span>
            )}
            <span className="flex min-w-0 items-center gap-1">
              <span className="h-0.5 w-3 shrink-0" style={{ backgroundColor: B_COLOR }} />
              <span className="truncate">{b.name}</span>
            </span>
          </>
        ) : (
          <>
            <span className="truncate" style={{ color: A_COLOR }}>↑ {a.name}</span>
            <span className="truncate" style={{ color: B_COLOR }}>↓ {b.name}</span>
          </>
        )}
      </div>
      {!full && shown && picked !== null && (
        <div className="mt-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs">
          {/* Step through the matchup's big plays in time order */}
          <div className="mb-1 flex items-center justify-between gap-2 text-[var(--muted)]">
            <button
              type="button"
              onClick={() => setPicked(Math.max(0, picked - 1))}
              disabled={picked === 0}
              aria-label="Previous big play"
              className="rounded px-2 py-0.5 text-sm leading-none hover:text-[var(--foreground)] disabled:opacity-30"
            >
              ‹
            </button>
            <span>
              {groups[picked].length > 1
                ? `Plays ${groups[picked][0] + 1}–${groups[picked][groups[picked].length - 1] + 1} of ${plays.length}`
                : `Play ${groups[picked][0] + 1} of ${plays.length}`}
            </span>
            <button
              type="button"
              onClick={() => setPicked(Math.min(groups.length - 1, picked + 1))}
              disabled={picked === groups.length - 1}
              aria-label="Next big play"
              className="rounded px-2 py-0.5 text-sm leading-none hover:text-[var(--foreground)] disabled:opacity-30"
            >
              ›
            </button>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {shown.map((pl) => (
              <div key={pl.t} className="py-1.5 first:pt-0 last:pb-0">
                {playRow(pl)}
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Full screen: every saved big play, in time order; a play's row and its line pick each other */}
      {full && plays.length > 0 && (
        <div className="mt-3 flex min-h-0 flex-1 flex-col">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            {plays.length} big play{plays.length === 1 ? '' : 's'}
          </div>
          <div className="min-h-0 flex-1 divide-y divide-[var(--border)] overflow-y-auto overscroll-contain rounded-md border border-[var(--border)] bg-[var(--surface)] text-xs sm:text-sm">
            {plays.map((pl, i) => {
              const gi = groups.findIndex((g) => g.includes(i));
              return (
                <button
                  key={pl.t}
                  ref={(el) => {
                    if (el) rowRefs.current.set(i, el);
                    else rowRefs.current.delete(i);
                  }}
                  type="button"
                  onClick={() => setPicked(picked === gi ? null : gi)}
                  className={`block w-full px-3 py-2 text-left ${picked === gi ? 'bg-[var(--info-bg)]' : 'hover:bg-[var(--solid-elevated)]'}`}
                >
                  {playRow(pl)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {expanded &&
        createPortal(
          <div className="fixed inset-0 z-[60] bg-[var(--solid-elevated)]" role="dialog" aria-modal="true" aria-label={`${a.name} vs ${b.name}: game flow`}>
            <div className="mx-auto flex h-full max-w-6xl flex-col p-4 sm:p-6">
              <WinSwing {...props} full onClose={() => setExpanded(false)} />
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
