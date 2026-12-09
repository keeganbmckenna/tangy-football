'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import { mineRow, useMyTeam } from '@/hooks/useMyTeam';
import { formatRecord } from '@/lib/analyze/playEveryone';
import { formatOdds, liveGameFor, simulatePlayoffOdds, type LiveGameOdds, type PlayoffOddsResponse, type TeamOdds } from '@/lib/analyze/playoffOdds';
import { matchupModels, scoreSpread } from '@/lib/analyze/live';
import { useLiveFeed } from '@/hooks/useLiveFeed';
import { useOddsWorker } from '@/hooks/useOddsSimulator';
import type { TeamStats } from '@/lib/types';
import { pointsChange } from '@/lib/format';
import { scenarioStandings } from '@/lib/analyze/scenarioStandings';
import WhatIfStandings from '@/components/WhatIfStandings';

const SIMS = 10000;

/** The playoff simulation with some results fixed (the same seed every time, so runs compare cleanly) */
const simulate = (data: PlayoffOddsResponse, forced: Record<number, number>) =>
  data.model
    ? simulatePlayoffOdds(data.teams, data.model.remaining, data.format, data.model.meanByWeek, data.model.spread, SIMS, 2026, undefined, false, data.model.teamSpread, forced, data.live?.games).teams
    : {};

/**
 * Everyone's odds without and with the picks. The first run is straight away, so the card never
 * shows empty; later ones (the live week moves every few seconds while games are on) run in a
 * worker, the last odds staying up until the new ones are in, so scrolling never stalls.
 */
function useWhatIfOdds(data: PlayoffOddsResponse, picks: Record<number, number>) {
  const run = useOddsWorker();
  const [odds, setOdds] = useState(() => ({ data, picks, base: simulate(data, {}), picked: simulate(data, picks) }));
  const last = useRef(odds);
  useEffect(() => {
    last.current = odds;
  }, [odds]);
  useEffect(() => {
    const shown = last.current;
    const model = data.model;
    if (!model || (shown.data === data && shown.picks === picks)) return;
    const job = (forced: Record<number, number>) =>
      run({
        teams: data.teams,
        remaining: model.remaining,
        format: data.format,
        meanByWeek: model.meanByWeek,
        spread: model.spread,
        teamSpread: model.teamSpread,
        sims: SIMS,
        seed: 2026,
        toiletBowl: false,
        forced,
        live: data.live?.games,
      }).then((r) => r.teams);
    let cancelled = false;
    Promise.all([shown.data === data ? shown.base : job({}), job(picks)]).then(([base, picked]) => {
      if (!cancelled) setOdds({ data, picks, base, picked });
    });
    return () => {
      cancelled = true;
    };
  }, [data, picks, run]);
  return odds;
}

type Odds = Record<number, Pick<TeamOdds, 'playoffs' | 'bye' | 'division'>>;

/**
 * The official odds moved by the picks' effect on this card's simulation (picked − base, on the
 * same draws). A result the picks settle (0 or 100% in the simulation) stays settled, and nothing
 * else is pushed to 0 or 100% by the shift.
 */
export function anchorOdds(official: Odds, base: Odds, picked: Odds): Odds {
  const out: Odds = {};
  for (const [id, p] of Object.entries(picked)) {
    const o = official[Number(id)];
    const b = base[Number(id)];
    if (!o || !b) {
      out[Number(id)] = p;
      continue;
    }
    const move = (k: 'playoffs' | 'bye' | 'division') => {
      if (p[k] === 0 || p[k] === 1) return p[k];
      const x = o[k] + (p[k] - b[k]);
      return x <= 0 || x >= 1 ? p[k] : x;
    };
    out[Number(id)] = { playoffs: move('playoffs'), bye: move('bye'), division: move('division') };
  }
  return out;
}

interface WhatIfProps {
  data: PlayoffOddsResponse;
  teamStats: TeamStats[];
}

/**
 * Pick the winners of any remaining games and see everyone's playoff and bye odds with those
 * results fixed. The playoff simulation runs in the browser, with and without the picks on
 * the same random draws, so the change is the picks' effect rather than simulation noise.
 */
export default function WhatIf({ data: loaded, teamStats }: WhatIfProps) {
  const me = useMyTeam();
  // Once the week has kicked off, its games follow the Live tab's feed (every 10 seconds while a
  // game is on) rather than the odds' once-a-minute reload, so the picks work from the same live
  // odds the Live tab shows
  const feed = useLiveFeed({ season: loaded.season, lastWeek: loaded.regularSeasonEnd, enabled: !!loaded.live }).live;
  const data = useMemo((): PlayoffOddsResponse => {
    const base = loaded.live;
    if (!base || !feed || feed.week !== base.week || !feed.projections || !feed.games) return loaded;
    const spread = scoreSpread(teamStats, feed.lastScoredWeek);
    const games: LiveGameOdds[] = matchupModels(feed.matchups, feed.projections, feed.games, spread, { allowed: feed.allowed, allowedScoring: feed.allowedScoring }).map(
      (m) => ({ week: feed.week, a: m.a.s.rosterId, b: m.b.s.rosterId, aMean: m.a.s.projected, bMean: m.b.s.projected, sd: m.sd, aWins: m.aWinOdds })
    );
    const gameOdds = base.gameOdds?.map((g) => {
      const l = g.week === base.week ? liveGameFor(games, g.week, g.a, g.b) : null;
      return l ? { ...g, aWins: l.aWins } : g;
    }) ?? null;
    return { ...loaded, live: { ...base, games, gameOdds, fetchedAt: feed.fetchedAt } };
  }, [loaded, feed, teamStats]);
  const model = data.model;
  const weeks = useMemo(() => [...new Set(model?.remaining.map((g) => g.week) ?? [])].sort((a, b) => a - b), [model]);
  const [week, setWeek] = useState<number | null>(null);
  const [picks, setPicks] = useState<Record<number, number>>({});
  // Below the picks: everyone's odds, or the standings the picks give (one at a time, to keep the card short)
  const [view, setView] = useState<'odds' | 'standings'>('odds');
  const stats = new Map(teamStats.map((t) => [t.rosterId, t]));
  const name = (id: number) => stats.get(id)?.teamName ?? `Team ${id}`;

  // Finished games this week (game index -> winner): the odds already count them, so they can't be picked
  const finals = useMemo(() => {
    const out: Record<number, number> = {};
    const live = data.live;
    if (!live || !model) return out;
    model.remaining.forEach((g, i) => {
      const odds = live.gameOdds?.[i]?.aWins;
      if (g.week === live.week && (odds === 0 || odds === 1)) out[i] = odds === 1 ? g.a : g.b;
    });
    return out;
  }, [data, model]);
  // A pick made before its game finished no longer counts
  const activePicks = useMemo(() => Object.fromEntries(Object.entries(picks).filter(([i]) => finals[Number(i)] === undefined)), [picks, finals]);
  const { base, picked: simulated } = useWhatIfOdds(data, activePicks);
  // Shown: the playoff odds card's own figures (its bigger server run), moved by what the picks
  // change on this card's runs. With no picks the two cards agree exactly; a pick moves a team only
  // by its effect, not by the gap between two simulations
  const official = (data.live?.odds ?? data.odds)?.teams;
  const picked = official ? anchorOdds(official, base, simulated) : simulated;
  if (!model || !weeks.length) return null;

  const shownWeek = week ?? weeks[0];
  // The week being played counts at its live odds once it has kicked off
  const gameOdds = data.live?.gameOdds ?? data.gameOdds ?? [];
  const liveWeek = data.live?.week ?? null;
  // Each team's wins and losses from the picks and this week's finished games
  const pickedRecord = new Map<number, { wins: number; losses: number }>();
  for (const [index, winner] of Object.entries({ ...activePicks, ...finals })) {
    const g = model.remaining[Number(index)];
    if (!g) continue;
    for (const id of [g.a, g.b]) {
      const r = pickedRecord.get(id) ?? { wins: 0, losses: 0 };
      if (id === winner) r.wins++;
      else r.losses++;
      pickedRecord.set(id, r);
    }
  }
  const pickCount = Object.keys(activePicks).length;
  // Where everyone lands with these picks (the rest still to play), seeded as the league seeds
  const decided = { ...activePicks, ...finals };
  const standings = scenarioStandings({ teams: data.teams, format: data.format, remaining: model.remaining, decided, gamePoints: data.gamePoints });
  const games = model.remaining.map((g, i) => ({ ...g, index: i })).filter((g) => g.week === shownWeek);
  // Ties in the odds as shown (100%, 0%, "<0.1%", the same rounded figure: the simulation's last
  // decimals aren't real) go by the standings: the record after the picked games, then points for
  const standing = (t: (typeof data.teams)[number]) => t.wins + (pickedRecord.get(t.rosterId)?.wins ?? 0) + t.ties / 2;
  const byShown = (x: number, y: number) => (formatOdds(x) === formatOdds(y) ? 0 : y - x);
  const rows = [...data.teams].sort(
    (a, b) =>
      byShown(picked[a.rosterId]?.playoffs ?? 0, picked[b.rosterId]?.playoffs ?? 0) ||
      byShown(picked[a.rosterId]?.bye ?? 0, picked[b.rosterId]?.bye ?? 0) ||
      standing(b) - standing(a) ||
      b.pointsFor - a.pointsFor
  );
  const toggle = (index: number, winner: number) =>
    setPicks((p) => {
      const next = { ...p };
      if (next[index] === winner) delete next[index];
      else next[index] = winner;
      return next;
    });
  const change = (now: number, then: number) => {
    const d = pointsChange(now, then);
    if (Math.abs(d) < 1) return null;
    return (
      <span className="ml-0.5 text-[10px] font-medium sm:ml-1 sm:text-xs" style={{ color: d > 0 ? 'var(--success-text)' : 'var(--danger-text)' }}>
        {d > 0 ? '+' : '−'}
        {Math.abs(d)}
      </span>
    );
  };

  return (
    <SectionCard
      jumpLabel="What if"
      title="What If"
      subtitle="Pick winners and see what it does to everyone's odds"
      gradientType="accent"
      footer={
        <span>
          Games you don&apos;t pick are simulated as in the playoff odds ({SIMS.toLocaleString()} runs here)
          {liveWeek !== null && <>, week {liveWeek}&apos;s at the Live tab&apos;s odds now that it has kicked off (a finished game shows its result, counted in the odds and the records below)</>}. A picked team still scores
          what the model expects, so points tiebreakers stay realistic. With nothing picked the odds are the Playoff Odds card&apos;s; a
          pick moves them by what it changes in this card&apos;s runs (with and without your picks on the same draws), in percentage points.
        </span>
      }
    >
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1" role="group" aria-label="Week">
            {weeks.map((w) => {
              // Games with a winner: picks and finished games, as highlighted below
              const n = model.remaining.filter((g, i) => g.week === w && (activePicks[i] !== undefined || finals[i] !== undefined)).length;
              return (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWeek(w)}
                  aria-pressed={shownWeek === w}
                  className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    shownWeek === w
                      ? 'border-transparent bg-[var(--info-bg)] text-[var(--info-text)]'
                      : 'border-[var(--border)] text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  W{w}
                  {w === liveWeek && <span className="ml-1 text-[var(--danger-text)]">Live</span>}
                  {n > 0 && <span className="ml-1 text-[var(--accent)]">•{n}</span>}
                </button>
              );
            })}
          </div>
          {pickCount > 0 && (
            <button type="button" onClick={() => setPicks({})} className="text-xs font-semibold text-[var(--muted)] underline hover:text-[var(--foreground)]">
              Clear {pickCount} pick{pickCount === 1 ? '' : 's'}
            </button>
          )}
        </div>

        <ul className="grid gap-2 sm:grid-cols-2">
          {games.map((g) => {
            const odds = gameOdds[g.index]?.aWins;
            const winner = finals[g.index] ?? null;
            const decided = winner !== null;
            return (
              <li key={g.index} className="flex gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1">
                {[g.a, g.b].map((id) => {
                  const on = decided ? winner === id : picks[g.index] === id;
                  const p = odds === undefined ? null : id === g.a ? odds : 1 - odds;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => toggle(g.index, id)}
                      disabled={decided}
                      aria-pressed={on}
                      title={decided ? 'Final: the odds already count this result' : undefined}
                      className={`min-w-0 flex-1 rounded-md px-2 py-1.5 text-left text-xs transition-colors sm:text-sm ${
                        on ? 'bg-[var(--success-bg)] text-[var(--success-text)]' : `text-[var(--foreground)] ${decided ? '' : 'hover:bg-[var(--neutral-bg)]'}`
                      } ${(decided || picks[g.index] !== undefined) && !on ? 'opacity-50' : ''} ${decided ? 'cursor-default' : ''}`}
                    >
                      <div className="truncate font-medium">{name(id)}</div>
                      {p !== null && (
                        <div className="text-[10px] text-[var(--muted)] sm:text-xs">
                          {decided ? (on ? 'Won · final' : 'Lost · final') : `${formatOdds(p)} to win`}
                        </div>
                      )}
                    </button>
                  );
                })}
              </li>
            );
          })}
        </ul>

        <span className="flex w-fit gap-0.5 rounded-full border border-[var(--border)] p-0.5 text-xs" role="group" aria-label="Show">
          {(['odds', 'standings'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={`rounded-full px-3 py-1 font-semibold ${view === v ? 'bg-[var(--info-bg)] text-[var(--info-text)]' : 'text-[var(--muted)] hover:text-[var(--foreground)]'}`}
            >
              {v === 'odds' ? 'Odds' : 'Standings'}
            </button>
          ))}
        </span>

        {view === 'odds' ? (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-[var(--muted)]">
                <th className="py-2 pl-2.5 pr-2 text-left font-medium">Team</th>
                <th className="px-1.5 py-2 text-right font-medium sm:px-2">Playoffs</th>
                <th className="px-1.5 py-2 text-right font-medium sm:px-2">Bye</th>
                {data.format.hasDivisions && <th className="py-2 pl-1.5 text-right font-medium sm:pl-2">Div</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((t) => {
                const now = official?.[t.rosterId] ?? base[t.rosterId];
                const then = picked[t.rosterId];
                if (!now || !then) return null;
                return (
                  <tr key={t.rosterId} className={mineRow(t.rosterId === me.rosterId)}>
                    <td className="max-w-[7rem] py-2 pl-2.5 pr-1.5 text-[var(--foreground)] sm:max-w-none">
                      <div className="truncate" title={name(t.rosterId)}>{name(t.rosterId)}</div>
                      {/* The real record, and with picks for this team, the record they'd give */}
                      <div className="whitespace-nowrap text-xs tabular-nums text-[var(--muted)]">
                        {formatRecord(t.wins, t.losses, t.ties)}
                        {pickedRecord.has(t.rosterId) && (
                          <>
                            {' → '}
                            <span className="font-semibold text-[var(--foreground)]">
                              {formatRecord(t.wins + pickedRecord.get(t.rosterId)!.wins, t.losses + pickedRecord.get(t.rosterId)!.losses, t.ties)}
                            </span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-2 text-right sm:px-2 font-semibold tabular-nums text-[var(--foreground)]">
                      {formatOdds(then.playoffs)}
                      {change(now.playoffs, then.playoffs)}
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-2 text-right sm:px-2 tabular-nums text-[var(--foreground)]">
                      {formatOdds(then.bye)}
                      {change(now.bye, then.bye)}
                    </td>
                    {data.format.hasDivisions && (
                      <td className="whitespace-nowrap py-2 pl-1.5 text-right sm:pl-2 tabular-nums text-[var(--foreground)]">
                        {formatOdds(then.division)}
                        {change(now.division, then.division)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        ) : (
          <WhatIfStandings
            standings={standings}
            hasDivisions={data.format.hasDivisions}
            name={name}
            me={me.rosterId}
            picks={Object.keys(decided).length}
          />
        )}
      </div>
    </SectionCard>
  );
}
