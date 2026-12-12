'use client';

import { managerName } from '@/lib/managerName';
import { useEffect, useMemo, useState } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import Capped from '@/components/ui/Capped';
import HowItWorks from '@/components/ui/HowItWorks';
import RetryButton from '@/components/ui/RetryButton';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import SortableTh, { SortStatus } from '@/components/ui/SortableTh';
import { PIN_TD, PIN_TH } from '@/components/ui/TeamName';
import { useTableSort } from '@/hooks/useTableSort';
import { useColumnPicker, type PickableColumn } from '@/hooks/useColumnPicker';
import ColumnChips from '@/components/ui/ColumnChips';
import { restoreScroll } from '@/hooks/useScrollMemory';
import { recordValue, sortKeys, sortRows } from '@/lib/tableSort';
import { mineRow, useMyTeam } from '@/hooks/useMyTeam';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import TradeHistory from '@/components/TradeHistory';
import ManagerPage from '@/components/ManagerPage';
import LifetimeLuck from '@/components/LifetimeLuck';
import HistoryFilters from '@/components/HistoryFilters';
import { lifetimeLuck } from '@/lib/analyze/lifetimeLuck';
import { getHeatmapColorByRatio } from '@/lib/constants';
import { signed } from '@/lib/format';
import { useGameLink, type GameRef } from '@/hooks/useGameLink';
import { AvatarImage } from '@/components/ui/TeamAvatar';
import {
  allTimeStandings,
  DEFAULT_ERA,
  HISTORY_ERAS,
  headToHead,
  historySince,
  recordBook,
  rivalries,
  type GameRecord,
  type HistoryData,
  type HistoryEra,
  type HistoryGame,
  type HistoryManager,
  type SeasonRecord,
} from '@/lib/analyze/history';

const MIN_SERIES = 4;
/** Record Book entries listed before "Show all" */
const RECORDS_SHOWN = 5;

// Where the league's history was scrolled when a manager's page was opened from it
let listScroll = 0;

// The filters, for this visit: regular season only, since 2017, current managers only by default
let rememberedPostseason = false;
let rememberedEra: HistoryEra['key'] = DEFAULT_ERA;
let rememberedShowFormer = false;

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};
const record = (w: number, l: number, t: number) => `${w}-${l}${t ? `-${t}` : ''}`;
const KIND_LABEL: Record<HistoryGame['kind'], string> = {
  regular: '',
  playoff: 'Playoffs',
  placement: 'Placement game',
  consolation: 'Consolation',
  toilet: 'Toilet bowl',
};

function Avatar({ m, size = 8 }: { m?: HistoryManager; size?: number }) {
  const [failed, setFailed] = useState(false);
  const cls = size === 8 ? 'h-8 w-8' : 'h-6 w-6';
  if (m?.avatarUrl && !failed) {
    return <AvatarImage url={m.avatarUrl} onError={() => setFailed(true)} className={`${cls} shrink-0 rounded-full object-cover`} />;
  }
  return (
    <div className={`${cls} flex shrink-0 items-center justify-center rounded-full bg-[var(--neutral-bg)] text-xs font-semibold text-[var(--neutral-text)]`}>
      {(m?.name ?? '?').charAt(0)}
    </div>
  );
}

interface HistoryTabProps {
  /** A manager whose page is open (?manager=), and how to open or close one */
  manager?: string | null;
  onManager?: (userId: string | null) => void;
  /** Bumped when a link asks for the open manager's Decisions section */
  decisionsFocus?: number;
}

/** The All-Time Standings columns a phone can show (desktop shows them all) */
const STANDINGS_COLUMNS: PickableColumn[] = [
  { key: 'seasons', label: 'Seasons' },
  { key: 'record', label: 'Record', phoneDefault: true },
  { key: 'winPct', label: 'Win %' },
  { key: 'ppg', label: 'Pts/game' },
  { key: 'median', label: 'Median pts' },
  { key: 'playoffs', label: 'Playoffs', phoneDefault: true },
  { key: 'finals', label: 'Finals' },
  { key: 'titles', label: '🏆 Titles', phoneDefault: true },
  { key: 'toilet', label: '💩 Toilet bowl', phoneDefault: true },
  { key: 'best', label: 'Best finish' },
];

export default function HistoryTab({ manager = null, onManager, decisionsFocus = 0 }: HistoryTabProps) {
  const [data, setData] = useState<HistoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by "Try again" to re-run the fetch
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<[string, string] | null>(null);
  const openGame = useGameLink();
  const standingsSort = useTableSort('allTimeStandings');
  const standingsColumns = useColumnPicker('standings', STANDINGS_COLUMNS, sortKeys(standingsSort.state));
  const col = standingsColumns.col;
  const [postseason, setPostseasonState] = useState(() => rememberedPostseason);
  const setPostseason = (on: boolean) => {
    rememberedPostseason = on;
    setPostseasonState(on);
  };
  const [era, setEraState] = useState(() => rememberedEra);
  const setEra = (e: HistoryEra['key']) => {
    rememberedEra = e;
    setEraState(e);
  };
  const [showFormer, setShowFormerState] = useState(() => rememberedShowFormer);
  const setShowFormer = (on: boolean) => {
    rememberedShowFormer = on;
    setShowFormerState(on);
  };
  const me = useMyTeam();

  useEffect(() => {
    let cancelled = false;
    fetch('/api/history')
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load league history');
        return res.json() as Promise<HistoryData>;
      })
      .then((json) => !cancelled && setData(json))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'Failed to load league history'));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const from = (HISTORY_ERAS.find((e) => e.key === era) ?? HISTORY_ERAS[0]).from;
  const derived = useMemo(() => {
    if (!data) return null;
    const scoped = historySince(data, from);
    // Managers in this season's league; the others are listed only on request
    const current = new Set(data.seasons[0]?.teams.map((t) => t.userId) ?? []);
    const listed = (id: string) => showFormer || current.has(id);
    const opts = { postseason };
    const luck = lifetimeLuck(scoped);
    // One fixed order for the manager row and head to head, whatever the filters: current managers
    // first, each group by all-time standing (titles, then win %), so nobody moves when a filter changes
    const rank = new Map(allTimeStandings(data, { postseason: false }).map((r, i) => [r.userId, i]));
    const fixedOrder = (ids: string[]) =>
      [...ids].sort((a, b) => Number(current.has(b)) - Number(current.has(a)) || (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
    return {
      fixedOrder,
      scoped,
      current,
      listed,
      standings: allTimeStandings(scoped, opts),
      h2h: headToHead(scoped, opts),
      rivals: rivalries(scoped, opts).filter((x) => listed(x.a) && listed(x.b)),
      records: recordBook(scoped, 5, listed),
      // Regular season only, so the postseason switch doesn't change it
      luck: luck.rows.length ? { ...luck, rows: luck.rows.filter((x) => listed(x.userId)) } : luck,
    };
  }, [data, postseason, from, showFormer]);
  // A manager's page covers their whole career, whatever the filters
  const careerLuck = useMemo(() => (data ? lifetimeLuck(data) : null), [data]);

  if (error) {
    return (
      <SectionCard title="League History" gradientType="primary">
        <div className="px-6 py-8">
          <p className="text-[var(--muted)]">Couldn&apos;t load the league history: {error}</p>
          <RetryButton
            onClick={() => {
              setError(null);
              setAttempt((a) => a + 1);
            }}
          />
        </div>
      </SectionCard>
    );
  }
  if (!data || !derived) return <LoadingSpinner height={800} message="Loading every season..." />;

  // A manager's page in place of the league's history
  const openManager = (id: string | null) => {
    // Opening a page from the league's history remembers where it was; "← League history" goes back there
    if (id && !manager) listScroll = window.scrollY;
    onManager?.(id);
    if (id) window.scrollTo({ top: 0 });
    else restoreScroll(listScroll);
  };
  if (manager && data.managers.some((m) => m.userId === manager)) {
    return <ManagerPage data={data} userId={manager} postseason={postseason} luck={careerLuck} onBack={() => openManager(null)} onManager={openManager} decisionsFocus={decisionsFocus} />;
  }

  const managers = new Map(data.managers.map((m) => [m.userId, m]));
  const nameOf = (id: string | null) => (id ? managerName(managers.get(id)?.name ?? 'Unknown') : '—');
  const teamIn = (season: string, id: string | null) => data.seasons.find((s) => s.season === season)?.teams.find((t) => t.userId === id);
  const { scoped, current, listed, fixedOrder, standings: allStandings, h2h, rivals, records, luck } = derived;
  const standings = allStandings.filter((r) => listed(r.userId));
  const formerNames = data.managers
    .filter((m) => !current.has(m.userId) && allStandings.some((r) => r.userId === m.userId))
    .map((m) => managerName(m.name));
  const resetFilters = () => {
    setEra(DEFAULT_ERA);
    setPostseason(false);
    setShowFormer(false);
  };
  // The seasons the filters cover, for the section subtitles
  const range = scoped.seasons.length ? `${scoped.seasons[scoped.seasons.length - 1].season}–${scoped.seasons[0].season}` : '';
  // Matrix order: the fixed manager order (managers from before Sleeper only have no games to show)
  const order = fixedOrder(standings.filter((r) => h2h[r.userId]).map((r) => r.userId));

  const person = (id: string | null, season?: string, compact = false) => {
    const m = id ? managers.get(id) : undefined;
    const team = season ? teamIn(season, id) : undefined;
    return (
      <div className={`flex min-w-0 items-center ${compact ? 'gap-1.5' : 'gap-2'}`}>
        <Avatar m={team ? { ...m!, avatarUrl: team.avatarUrl ?? m?.avatarUrl ?? null } : m} size={compact ? 6 : 8} />
        <div className="min-w-0">
          {id && onManager ? (
            <button type="button" onClick={() => openManager(id)} className="block max-w-full truncate text-left text-sm font-semibold text-[var(--foreground)] hover:underline">
              {nameOf(id)}
            </button>
          ) : (
            <div className="truncate text-sm font-semibold text-[var(--foreground)]">{nameOf(id)}</div>
          )}
          {team && <div className="truncate text-xs text-[var(--muted)]">{team.teamName}</div>}
        </div>
      </div>
    );
  };

  // A game as the lineups dialog opens it (postseason games name both sides: Sleeper gives them no matchup ID)
  const gameRef = (g: HistoryGame, x: string, y: string): GameRef => ({
    season: g.season,
    week: g.week,
    userId: x,
    ...(g.kind === 'regular' ? {} : { opponent: y, label: KIND_LABEL[g.kind] }),
  });
  const gameLine = (g: HistoryGame, me?: string) => {
    const [x, y, px, py] = me === g.b ? [g.b, g.a, g.pb, g.pa] : [g.a, g.b, g.pa, g.pb];
    const text = (
      <>
        <span className="text-[var(--muted)]">{g.season} wk {g.week}{KIND_LABEL[g.kind] ? ` · ${KIND_LABEL[g.kind]}` : ''}:</span>{' '}
        <span className={px > py ? 'font-semibold text-[var(--foreground)]' : 'text-[var(--foreground)]'}>{nameOf(x)} {px.toFixed(2)}</span>
        <span className="text-[var(--muted)]"> – </span>
        <span className={py > px ? 'font-semibold text-[var(--foreground)]' : 'text-[var(--foreground)]'}>{py.toFixed(2)} {nameOf(y)}</span>
      </>
    );
    return openGame ? (
      <button type="button" onClick={() => openGame(gameRef(g, x, y))} className="-my-1 py-1 text-left decoration-dotted underline-offset-2 hover:underline">
        {text}
      </button>
    ) : (
      <span>{text}</span>
    );
  };
  // A season's final (the champion's last playoff game against the runner-up)
  const finalOf = (season: string, champion: string | null, runnerUp: string | null) =>
    champion && runnerUp && data
      ? data.games
          .filter((g) => g.season === season && g.kind === 'playoff' && ((g.a === champion && g.b === runnerUp) || (g.a === runnerUp && g.b === champion)))
          .sort((p, q) => q.week - p.week)[0]
      : undefined;
  const finalLine = (season: string, champion: string | null, runnerUp: string | null) => {
    const g = finalOf(season, champion, runnerUp);
    if (!g || !champion || !runnerUp) return null;
    const [pc, pr] = g.a === champion ? [g.pa, g.pb] : [g.pb, g.pa];
    const score = `${pc.toFixed(1)}–${pr.toFixed(1)}`;
    return openGame ? (
      <button
        type="button"
        onClick={() => openGame({ ...gameRef(g, champion, runnerUp), label: 'Final' })}
        aria-label={`${season} final, ${score}. Open the lineups`}
        className="-my-1 block whitespace-nowrap py-1 text-left text-[11px] tabular-nums sm:ml-[1.875rem] text-[var(--muted)] decoration-dotted underline-offset-2 hover:text-[var(--foreground)] hover:underline"
      >
        {score}
      </button>
    ) : (
      <div className="whitespace-nowrap text-[11px] tabular-nums text-[var(--muted)] sm:ml-[1.875rem]">{score}</div>
    );
  };

  const gameList = (title: string, items: GameRecord[]) => (
    <div className="rounded-lg border border-[var(--border)] p-4">
      <h3 className="mb-2 font-sans text-sm font-semibold text-[var(--foreground)]">{title}</h3>
      <Capped items={items} initial={RECORDS_SHOWN}>
        {(shown) => (
          <ol className="space-y-1.5 text-xs">
            {shown.map((r, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-14 shrink-0 font-semibold text-[var(--foreground)]">{r.value.toFixed(2)}</span>
                {gameLine(r.game, r.userId)}
              </li>
            ))}
          </ol>
        )}
      </Capped>
    </div>
  );

  const seasonList = (title: string, items: SeasonRecord[], show: 'record' | 'points') => (
    <div className="rounded-lg border border-[var(--border)] p-4">
      <h3 className="mb-2 font-sans text-sm font-semibold text-[var(--foreground)]">{title}</h3>
      <ol className="space-y-1.5 text-xs">
        {items.map((r, i) => (
          <li key={i} className="flex gap-2">
            <span className="w-14 shrink-0 font-semibold text-[var(--foreground)]">
              {show === 'record' ? record(r.wins, r.losses, r.ties) : (r.pointsPerGame ?? 0).toFixed(1)}
            </span>
            <span className="text-[var(--foreground)]">{nameOf(r.userId)}</span>
            <span className="text-[var(--muted)]">
              {r.season}
              {show === 'record'
                ? r.pointsPerGame !== null ? ` · ${r.pointsPerGame.toFixed(1)} ppg` : ''
                : ` ppg · ${record(r.wins, r.losses, r.ties)}`}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );

  const series = rivals.filter((r) => r.games >= MIN_SERIES);
  const mostPlayed = [...rivals].sort((a, b) => b.games - a.games || Math.abs(a.wins - a.losses) - Math.abs(b.wins - b.losses)).slice(0, 5);
  const lopsided = [...series].sort((a, b) => (b.wins - b.losses) / b.games - (a.wins - a.losses) / a.games || b.margin - a.margin).slice(0, 5);
  const closest = [...series].sort((a, b) => Math.abs(a.wins - a.losses) - Math.abs(b.wins - b.losses) || Math.abs(a.margin) - Math.abs(b.margin)).slice(0, 5);
  const rivalList = (title: string, items: typeof rivals) => (
    <div className="rounded-lg border border-[var(--border)] p-4">
      <h3 className="mb-2 font-sans text-sm font-semibold text-[var(--foreground)]">{title}</h3>
      <ol className="space-y-1.5 text-xs">
        {items.map((r) => (
          <li key={`${r.a}-${r.b}`}>
            <button type="button" onClick={() => setSelected([r.a, r.b])} className="text-left hover:underline">
              <span className="font-semibold text-[var(--foreground)]">{nameOf(r.a)}</span>
              <span className="text-[var(--muted)]"> leads </span>
              <span className="text-[var(--foreground)]">{nameOf(r.b)}</span>
              <span className="text-[var(--muted)]"> {record(r.wins, r.losses, r.ties)} ({r.games} games, {signed(r.margin)} per game)</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );

  const pair = selected ? h2h[selected[0]]?.[selected[1]] : null;
  const standingsRows = sortRows(standings, standingsSort.state, (r, key) =>
    ({
      seasons: r.seasons,
      record: recordValue(r.wins, r.losses, r.ties),
      winPct: r.winPct,
      ppg: r.scoredGames ? r.pointsPerGame : null,
      median: r.scoredGames ? r.medianPoints : null,
      playoffs: r.playoffs,
      finals: r.finals,
      titles: r.titles,
      toilet: r.toiletLosses,
      best: r.bestFinish,
    })[key]
  );

  // Every manager's page, current managers first (by all-time standing)
  const pickable = fixedOrder(standings.map((r) => r.userId));

  return (
    <div className="space-y-6">
      <nav aria-label="Manager pages" className="space-y-2">
        <h2 className="text-sm font-semibold text-[var(--muted)]">Managers</h2>
        <ul className="flex gap-3 overflow-x-auto pb-1">
          {pickable.map((id) => (
            <li key={id} className="shrink-0">
              <button type="button" onClick={() => openManager(id)} className="flex w-16 flex-col items-center gap-1 text-center" title={`${nameOf(id)}: see their page`}>
                <Avatar m={managers.get(id)} />
                <span className="w-full truncate text-[11px] text-[var(--foreground)]">{nameOf(id)}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <HistoryFilters
        era={era}
        onEra={setEra}
        postseason={postseason}
        onPostseason={setPostseason}
        showFormer={showFormer}
        onShowFormer={setShowFormer}
        former={formerNames}
        onReset={resetFilters}
      />
      <SectionCard
        title="Champions"
        subtitle="Every season's champion, runner-up and toilet bowl loser (third place 🥉 before 2021, when the toilet bowl began)"
        gradientType="warning"
      >
        {/* One row a season: champion, runner-up, and the toilet bowl loser (third place before 2021) */}
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-sm">
            <colgroup>
              <col className="w-11 sm:w-20" />
              <col />
              <col />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                <th className="px-2 py-2 sm:px-4">Year</th>
                <th className="px-1 py-2">🏆 Champion</th>
                <th className="px-1 py-2">🥈 Runner-up</th>
                <th className="px-1 py-2 sm:pr-4">💩 Toilet bowl</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {scoped.seasons.map((s) => (
                <tr key={s.season} className="align-middle">
                  <td className="px-2 py-2.5 font-bold text-[var(--foreground)] sm:px-4">
                    {s.season}
                    {s.legacy && <div className="text-[11px] font-normal text-[var(--muted)]">Pre-Sleeper</div>}
                  </td>
                  {s.complete ? (
                    <>
                      <td className="px-1 py-2.5">
                        {person(s.champion, s.season, true)}
                        {finalLine(s.season, s.champion, s.runnerUp)}
                      </td>
                      <td className="px-1 py-2.5">
                        {s.championOnly && !s.runnerUp ? <span className="text-xs text-[var(--muted)]">Not recorded</span> : person(s.runnerUp, s.season, true)}
                      </td>
                      <td className="px-1 py-2.5 sm:pr-4">
                        {s.toiletLoser ? (
                          person(s.toiletLoser, s.season, true)
                        ) : s.thirdPlace ? (
                          <div className="flex items-center gap-1">
                            <span title="Third place (the toilet bowl began in 2021)">🥉</span>
                            <div className="min-w-0 flex-1">{person(s.thirdPlace, s.season, true)}</div>
                          </div>
                        ) : (
                          <span className="text-[var(--muted)]">—</span>
                        )}
                      </td>
                    </>
                  ) : (
                    <td colSpan={3} className="px-1 py-2.5 text-[var(--muted)]">
                      In progress: champion to be decided.
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard
        title="All-Time Standings"
        subtitle={`${postseason ? 'Records with playoff and toilet bowl games' : 'Regular-season records'}, plus postseason results, by manager, ${range}`}
        gradientType="primary"
      >
        <ColumnChips picker={standingsColumns} />
        <SortStatus sort={standingsSort} />
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-wider text-[var(--muted)]">
                <th className={`${PIN_TH} py-3 font-medium bg-[var(--surface-elevated)]`}>Manager</th>
                <SortableTh sort={standingsSort} col="seasons" className={`${col('seasons')} px-3 py-3 text-center font-medium`}>Seasons</SortableTh>
                <SortableTh sort={standingsSort} col="record" className={`${col('record')} px-3 py-3 text-center font-medium`}>Record</SortableTh>
                <SortableTh sort={standingsSort} col="winPct" className={`${col('winPct')} px-3 py-3 text-center font-medium`}>Win %</SortableTh>
                <SortableTh sort={standingsSort} col="ppg" label="Points per game" className={`${col('ppg')} px-3 py-3 text-center font-medium`}>Pts/game</SortableTh>
                <SortableTh sort={standingsSort} col="median" label="Median points per game" tip="The middle of a manager's game scores: half their games were higher, half lower" className={`${col('median')} px-3 py-3 text-center font-medium`}>Median</SortableTh>
                <SortableTh sort={standingsSort} col="playoffs" label="Playoff appearances" className={`${col('playoffs')} px-3 py-3 text-center font-medium`}>Playoffs</SortableTh>
                <SortableTh sort={standingsSort} col="finals" className={`${col('finals')} px-3 py-3 text-center font-medium`}>Finals</SortableTh>
                <SortableTh sort={standingsSort} col="titles" label="Titles" className={`${col('titles')} px-3 py-3 text-center font-medium`}>
                  <span className="sm:hidden" aria-hidden>🏆</span>
                  <span className="sr-only sm:not-sr-only">Titles</span>
                </SortableTh>
                <SortableTh sort={standingsSort} col="toilet" best="asc" label="Toilet bowl losses" className={`${col('toilet')} px-3 py-3 text-center font-medium`}>
                  <span className="sm:hidden" aria-hidden>💩</span>
                  <span className="sr-only sm:not-sr-only">Toilet bowl losses</span>
                </SortableTh>
                <SortableTh sort={standingsSort} col="best" tip="Highest final place in any season (1st–6th from Sleeper brackets, 1st–3rd before)" tipAlign="right" best="asc" className={`${col('best')} px-3 py-3 text-center font-medium`}>Best finish</SortableTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {standingsRows.map((r) => (
                <tr key={r.userId} className={mineRow(r.userId === me.userId)}>
                  <td className={`${PIN_TD} py-2 bg-[var(--surface-elevated)]`}>
                    {/* On phones just the name, so the pinned column stays narrow */}
                    <div className="flex items-center gap-2">
                      <span className="hidden sm:block">
                        <Avatar m={managers.get(r.userId)} size={6} />
                      </span>
                      <button
                        type="button"
                        onClick={() => openManager(r.userId)}
                        className="max-w-[6.5rem] truncate text-left font-medium text-[var(--foreground)] hover:underline sm:max-w-none"
                        title={`${nameOf(r.userId)}: see their page`}
                      >
                        {nameOf(r.userId)}
                      </button>
                      {!current.has(r.userId) && <span className="hidden text-xs text-[var(--muted)] sm:inline">· former</span>}
                    </div>
                  </td>
                  <td className={`${col('seasons')} px-3 py-2 text-center text-[var(--foreground)]`}>{r.seasons}</td>
                  <td className={`${col('record')} px-3 py-2 text-center text-[var(--foreground)]`}>{record(r.wins, r.losses, r.ties)}</td>
                  <td className={`${col('winPct')} px-3 py-2 text-center text-[var(--foreground)]`}>{(r.winPct * 100).toFixed(1)}%</td>
                  <td className={`${col('ppg')} px-3 py-2 text-center text-[var(--foreground)]`}>{r.scoredGames ? r.pointsPerGame.toFixed(1) : '—'}</td>
                  <td className={`${col('median')} px-3 py-2 text-center text-[var(--foreground)]`}>{r.scoredGames ? r.medianPoints.toFixed(1) : '—'}</td>
                  <td className={`${col('playoffs')} px-3 py-2 text-center text-[var(--foreground)]`}>{r.playoffs}</td>
                  <td className={`${col('finals')} px-3 py-2 text-center text-[var(--foreground)]`}>{r.finals}</td>
                  <td className={`${col('titles')} whitespace-nowrap px-3 py-2 text-center font-semibold text-[var(--foreground)]`}>{r.titles ? `🏆 ${r.titles}` : '0'}</td>
                  <td className={`${col('toilet')} whitespace-nowrap px-3 py-2 text-center font-semibold text-[var(--foreground)]`}>{r.toiletLosses ? `💩 ${r.toiletLosses}` : '0'}</td>
                  <td className={`${col('best')} px-3 py-2 text-center text-[var(--foreground)]`}>{r.bestFinish ? ordinal(r.bestFinish) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <HowItWorks className="px-4 py-3">
          <p>
          Records count {postseason ? 'regular season, playoff and toilet bowl games' : 'regular-season games only'} and go back to 2017 (before 2022 only regular-season records were kept);
          ties count as half a win. Points per game and the median (the middle of a manager&apos;s scores, so one huge or tiny week moves it less) cover the same games and start in 2022 (earlier seasons only kept standings
          and the top three). Titles and finals include 2014–2016, earlier and smaller leagues where only the champion (and 2015&apos;s runner-up) is known. Toilet bowl losses start in 2021,
          when the toilet bowl began. Before 2022 playoff appearances are the top of the final standings: four teams through 2018, six from 2019. Best finish is the
          final place (1st–6th from Sleeper brackets, 1st–3rd before).
          </p>
        </HowItWorks>
      </SectionCard>

      <SectionCard
        title="Head to Head"
        subtitle={`Each row's all-time record against each column, ${postseason ? 'regular season, playoffs and toilet bowl' : 'regular season only'} (never placement games). Tap a cell for every meeting.`}
        gradientType="secondary"
      >
        {/* No left padding on the scroll box: the pinned names stick to its edge, so cells scrolled
            past would show in the gap; the names carry the padding instead */}
        <div className="overflow-x-auto py-4 pr-4 sm:py-6 sm:pr-6">
          <table className="text-xs">
            <thead>
              <tr>
                <th className="pin-col sticky left-0 z-10 bg-[var(--surface-elevated)] pl-4 sm:pl-6" />
                {order.map((id) => (
                  <th key={id} className="px-1 pb-2 font-medium text-[var(--muted)]">
                    <div className="mx-auto w-14 truncate" title={nameOf(id)}>{nameOf(id)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {order.map((row) => (
                <tr key={row}>
                  <th className="pin-col sticky left-0 z-10 bg-[var(--surface-elevated)] pl-4 pr-2 text-left font-medium text-[var(--foreground)] sm:pl-6">
                    <div className="w-24 truncate" title={nameOf(row)}>{nameOf(row)}</div>
                  </th>
                  {order.map((col) => {
                    if (row === col) return <td key={col} className="h-9 w-14 bg-[var(--neutral-bg)]" />;
                    const c = h2h[row]?.[col];
                    if (!c) return <td key={col} className="h-9 w-14 text-center text-[var(--muted)]">—</td>;
                    const n = c.wins + c.losses + c.ties;
                    const { backgroundColor, textColor } = getHeatmapColorByRatio((c.wins + c.ties / 2) / n);
                    const on = selected?.[0] === row && selected?.[1] === col;
                    return (
                      <td key={col} className="p-0.5">
                        <button
                          type="button"
                          onClick={() => setSelected([row, col])}
                          className={`heat-cell h-8 w-14 rounded text-center font-semibold ${on ? 'ring-2 ring-[var(--accent)]' : ''}`}
                          style={{ backgroundColor, color: textColor }}
                          title={`${nameOf(row)} vs ${nameOf(col)}: ${record(c.wins, c.losses, c.ties)}`}
                        >
                          {record(c.wins, c.losses, c.ties)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {selected && pair && (
            <div className="mt-5 ml-4 rounded-lg border border-[var(--border)] p-4 sm:ml-6">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-sans text-sm font-semibold text-[var(--foreground)]">
                  {nameOf(selected[0])} vs {nameOf(selected[1])}: {record(pair.wins, pair.losses, pair.ties)}
                </h3>
                <span className="text-xs text-[var(--muted)]">
                  Points {pair.pointsFor.toFixed(1)} – {pair.pointsAgainst.toFixed(1)} · avg margin{' '}
                  {signed((pair.pointsFor - pair.pointsAgainst) / pair.games.length)}
                </span>
              </div>
              <ul className="space-y-1 text-xs">
                {[...pair.games].reverse().map((g, i) => (
                  <li key={i}>{gameLine(g, selected[0])}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </SectionCard>

      <SectionCard
        title="Rivalries"
        subtitle={`${postseason ? 'Regular season, playoffs and toilet bowl' : 'Regular season only'}; series of ${MIN_SERIES}+ games for lopsided and closest`}
        gradientType="accent"
      >
        <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-3">
          {rivalList('Most played', mostPlayed)}
          {rivalList('Most lopsided', lopsided)}
          {rivalList('Closest', closest)}
        </div>
      </SectionCard>

      {luck && (
        <ErrorBoundary>
          <LifetimeLuck luck={luck} nameOf={nameOf} onManager={onManager ? openManager : undefined} />
        </ErrorBoundary>
      )}

      <ErrorBoundary>
        <TradeHistory history={data} />
      </ErrorBoundary>

      <SectionCard
        title="Record Book"
        subtitle="Regular season and playoff games (not placement, consolation or toilet bowl games); season records count completed regular seasons"
        gradientType="success"
      >
        <div className="grid gap-4 p-4 sm:p-6 md:grid-cols-2 xl:grid-cols-3">
          {gameList('Highest scores', records.highestScores)}
          {gameList('Lowest scores', records.lowestScores)}
          {gameList('Biggest blowouts', records.biggestBlowouts)}
          {gameList('Closest games', records.closestGames)}
          {gameList('Highest combined scores', records.highestCombined)}
          {gameList('Most points in a loss', records.mostPointsInLoss)}
          {gameList('Fewest points in a win', records.fewestPointsInWin)}
          {seasonList('Best seasons', records.bestSeasons, 'record')}
          {seasonList('Worst seasons', records.worstSeasons, 'record')}
          {seasonList('Most points per game, season', records.mostPointsSeasons, 'points')}
          {seasonList('Fewest points per game, season', records.fewestPointsSeasons, 'points')}
        </div>
      </SectionCard>
    </div>
  );
}
