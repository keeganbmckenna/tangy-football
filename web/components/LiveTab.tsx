'use client';

import { useLiveFeed } from '@/hooks/useLiveFeed';
import { usePlayoffOdds } from '@/hooks/useOddsData';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import SectionCard from '@/components/ui/SectionCard';
import PlayoffRace, { type StandingAnnotation } from '@/components/PlayoffRace';
import { useClinches } from '@/hooks/useClinches';
import ResultDot from '@/components/ui/ResultDot';
import LiveScore from '@/components/ui/LiveScore';
import { OddsBar, SideName, SideScore } from '@/components/ui/MatchupSides';
import Segmented from '@/components/ui/Segmented';
import { getTeamName, teamAvatarUrl } from '@/lib/analyze/teamIdentity';
import { formatStatLine } from '@/lib/analyze/statLine';
import dynamic from 'next/dynamic';

// The game-flow chart (and its charting library) loads when a game's lineups first open
const WinSwing = dynamic(() => import('@/components/WinSwing'));
import WhatItTakes from '@/components/WhatItTakes';
import MatchupDetail, { type MatchupPlayer, type MatchupSide } from '@/components/MatchupDetail';
import SortableTh, { SortStatus } from '@/components/ui/SortableTh';
import { AccuracyLink } from '@/components/ui/AccuracyLink';
import TeamName, { PIN_TD, PIN_TH } from '@/components/ui/TeamName';
import { useTableSort } from '@/hooks/useTableSort';
import { useColumnPicker, type PickableColumn } from '@/hooks/useColumnPicker';
import ColumnChips from '@/components/ui/ColumnChips';
import { sortKeys, sortRows } from '@/lib/tableSort';
import { mineRow, useMyTeam } from '@/hooks/useMyTeam';
import { myLiveMatchupFirst } from '@/lib/analyze/myMatchup';
import { getHeatmapColorByRatio, RESULT_DOT_COLORS, RESULT_TEXT_COLORS } from '@/lib/constants';
import { formatRecord } from '@/lib/analyze/playEveryone';
import {
  liveMatchupStatus,
  livePlayAll,
  liveResult,
  liveLineup,
  matchupModels,
  withPregameOdds,
  gameMatchup,
  isRuledOut,
  scoreSpread,
  liveStandings,
  liveTeamStats,
  type LiveMatchupOdds,
  type LiveSide,
  type PlayoffStatus,
} from '@/lib/analyze/live';
import type { LeagueData, TeamStats } from '@/lib/types';
import { percent } from '@/lib/format';
import { useDivisionRecordTiebreak } from '@/hooks/useTiebreak';
import { MatchupPlaceholders } from '@/components/ui/LoadingSpinner';
import { leaguePlayoffWeek, type PlayoffGameInfo, type PlayoffWeek } from '@/lib/analyze/playoffGames';
import { LEAGUE_MOVED_EVENT } from '@/hooks/useRefresh';

interface LiveTabProps {
  leagueData: LeagueData;
  regularSeasonEnd: number;
  /** The playoffs' last week: the live view follows the playoffs too */
  lastWeek: number;
  playoffTeams: number;
  hasDivisions: boolean;
  /** Just the week's matchups (and their lineups), for the Overview */
  compact?: boolean;
  /** A matchup to open (a share link's) */
  initialMatchup?: number | null;
  /** A team whose matchup to open once the week's games are in (a bracket's tapped game) */
  openTeam?: { rosterId: number; at: number } | null;
}

/** Columns a phone can add to the play-all table */
const PLAY_ALL_COLUMNS: PickableColumn[] = [{ key: 'margin', label: 'Real matchup' }];

function isIn(status: PlayoffStatus) {
  return status !== 'out';
}

function TeamCell({ team }: { team: TeamStats }) {
  return <TeamName name={team.teamName} sub={`@${team.username}`} />;
}

const oddsText = (p: number) => percent(p);

/** Live Standings' view: as projected (the default) or at the current scores. Remembered per viewer. */
type StandingsView = 'projected' | 'current';
const STANDINGS_VIEW_KEY = 'tangy-football:live-standings-view';
/** The Live Play-All's own choice of the same two views */
const PLAY_ALL_VIEW_KEY = 'tangy-football:live-play-all-view';
const readView = (key: string): StandingsView => {
  try {
    return window.localStorage.getItem(key) === 'current' ? 'current' : 'projected';
  } catch {
    return 'projected';
  }
};
const VIEW_OPTIONS: { id: StandingsView; label: string }[] = [{ id: 'projected', label: 'Projected' }, { id: 'current', label: 'Current score' }];
/** A game this close to even is flagged in the projected standings */
const TOSS_UP = 0.6;

/** Nobody in the matchup has played yet: the projections are the story, not 0.00 to 0.00 */
const isPregame = (m: { a: LiveSide; b: LiveSide }) => m.a.score === 0 && m.b.score === 0 && !m.a.playing && !m.b.playing && m.a.toPlay + m.b.toPlay > 0;

/** Whether a response was made before the one shown */


/** The props every matchup card shares */
interface CardCommon {
  names: Map<number, string>;
  username: (rosterId: number) => string;
  avatar: (rosterId: number) => string | null;
  myRosterId: number | null;
  onOpen: (matchupId: number) => void;
}

/** One matchup: live scores, projections and win odds; in the playoffs its game and what's at stake */
function MatchupCard({ m, info, hero, labelled = true, names, username, avatar, myRosterId, onOpen }: CardCommon & {
  m: LiveMatchupOdds;
  info?: PlayoffGameInfo;
  hero?: boolean;
  /** Show the game's name (off where its group's heading already says it) */
  labelled?: boolean;
}) {
  const mine = m.a.rosterId === myRosterId || m.b.rosterId === myRosterId;
  const nameA = names.get(m.a.rosterId) ?? `Team ${m.a.rosterId}`;
  const nameB = names.get(m.b.rosterId) ?? `Team ${m.b.rosterId}`;
  const seed = (id: number) => info?.seeds[id];
  const toilet = info?.bracket === 'losers';
  // Every starter done: say who got what instead of "win" and "lose"
  const over = m.aWinOdds === 0 || m.aWinOdds === 1;
  const [winnerName, loserName] = m.aWinOdds === 1 ? [nameA, nameB] : [nameB, nameA];
  return (
    <button
      type="button"
      onClick={() => onOpen(m.matchupId)}
      aria-label={`${info ? `${info.label}: ` : ''}${nameA} vs ${nameB}: see lineups`}
      className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-[var(--hover)] ${
        hero ? (toilet ? 'border-2 border-amber-800/70' : 'border-2 border-amber-400') : mine ? 'border-[var(--accent)]' : 'border-[var(--border)]'
      }`}
    >
      {info && (labelled || hero) && (
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
          <span className={hero ? 'text-sm normal-case tracking-normal text-[var(--foreground)]' : ''}>
            {hero ? (toilet ? '💩 Toilet bowl final' : '🏆 Championship') : info.label}
          </span>
          {seed(m.a.rosterId) && seed(m.b.rosterId) && (
            <span className="font-medium normal-case tracking-normal">
              seeds {seed(m.a.rosterId)} v {seed(m.b.rosterId)}
            </span>
          )}
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        <SideScore name={nameA} avatarUrl={avatar(m.a.rosterId)} align="left" score={m.a.started ? <LiveScore value={m.a.score} align={"right"} /> : <span className="text-[var(--muted)]" title="No starter has played yet">–</span>} sub={`proj ${m.a.projected.toFixed(1)}`} />
        <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">vs</span>
        <SideScore name={nameB} avatarUrl={avatar(m.b.rosterId)} align="right" score={m.b.started ? <LiveScore value={m.b.score} align={"left"} /> : <span className="text-[var(--muted)]" title="No starter has played yet">–</span>} sub={`proj ${m.b.projected.toFixed(1)}`} />
      </div>
      <OddsBar a={m.aWinOdds} />
      <div className="mt-1.5 flex gap-3">
        <SideName name={nameA} username={username(m.a.rosterId)} align="left" />
        <SideName name={nameB} username={username(m.b.rosterId)} align="right" />
      </div>
      {info && (
        // What's at stake: what the higher score gets, and the lower
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 border-t border-[var(--border)] pt-2 text-xs">
          <dt className="max-w-[10rem] truncate font-semibold text-[var(--foreground)]">{over ? winnerName : 'Win'}</dt>
          <dd className="text-[var(--muted)]">{info.winner}</dd>
          <dt className="max-w-[10rem] truncate font-semibold text-[var(--foreground)]">{over ? loserName : 'Lose'}</dt>
          <dd className={toilet && info.isFinal ? 'font-semibold text-[var(--danger-text)]' : 'text-[var(--muted)]'}>{info.loser}{toilet && info.isFinal ? ' 💩' : ''}</dd>
        </dl>
      )}
    </button>
  );
}

/** Each real matchup with its live win odds */
function LiveMatchups({ odds, ...common }: CardCommon & { odds: LiveMatchupOdds[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 p-4 sm:p-6 md:grid-cols-2">
      {odds.map((m) => (
        <MatchupCard key={m.matchupId} m={m} {...common} />
      ))}
    </div>
  );
}

/**
 * A playoff week's matchups by what's at stake: the title and last-place games first, as large
 * cards with their win-odds swing; then the rest of the championship bracket, then the toilet
 * bowl's, each card saying what winning and losing mean; placement games (and any game outside
 * the brackets) folded away at the end, opened when one is yours.
 */
function PlayoffMatchups({ odds, playoff, swing, ...common }: CardCommon & { odds: LiveMatchupOdds[]; playoff: PlayoffWeek; swing?: (m: LiveMatchupOdds) => ReactNode }) {
  const infoFor = (m: LiveMatchupOdds) =>
    playoff.games.find((g) => (g.t1 === m.a.rosterId && g.t2 === m.b.rosterId) || (g.t1 === m.b.rosterId && g.t2 === m.a.rosterId));
  const rows = odds
    .map((m) => ({ m, info: infoFor(m) }))
    .sort((x, y) => (x.info ? playoff.games.indexOf(x.info) : 99) - (y.info ? playoff.games.indexOf(y.info) : 99));
  const finals = rows.filter((r) => r.info?.isFinal);
  const group = (bracket: 'winners' | 'losers') => rows.filter((r) => r.info?.main && !r.info.isFinal && r.info.bracket === bracket);
  const folded = rows.filter((r) => !r.info || !r.info.main);
  const isMine = (m: LiveMatchupOdds) => m.a.rosterId === common.myRosterId || m.b.rosterId === common.myRosterId;
  const byes = (bracket: 'winners' | 'losers') => {
    const list = playoff.byes.filter((b) => b.bracket === bracket);
    if (!list.length) return null;
    const names = list.map((b) => common.names.get(b.rosterId) ?? `Team ${b.rosterId}`);
    return (
      <p className="text-xs text-[var(--muted)]">
        {names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} have` : `${names[0]} has`} a bye this week.
      </p>
    );
  };
  const section = (title: string, list: typeof rows, bracket: 'winners' | 'losers') =>
    (list.length > 0 || playoff.byes.some((b) => b.bracket === bracket)) && (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">{title}</h3>
        {list.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {list.map(({ m, info }) => (
              <MatchupCard key={m.matchupId} m={m} info={info} labelled={false} {...common} />
            ))}
          </div>
        )}
        {byes(bracket)}
      </div>
    );
  const toiletName = playoff.roundName.losers;
  return (
    <div className="space-y-6 p-4 sm:p-6">
      {finals.map(({ m, info }) => (
        <div key={m.matchupId} className="space-y-2">
          <MatchupCard m={m} info={info} hero {...common} />
          {swing?.(m)}
        </div>
      ))}
      {section(`🏆 ${playoff.roundName.winners ?? 'Playoffs'}`, group('winners'), 'winners')}
      {section(toiletName?.startsWith('Toilet') ? `💩 ${toiletName}` : toiletName ?? 'Toilet bowl', group('losers'), 'losers')}
      {folded.length > 0 && (
        <details open={folded.some((r) => isMine(r.m))} className="group">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--muted)] hover:text-[var(--foreground)]">
            {folded.every((r) => r.info) ? 'Placement games' : 'Other games'} ({folded.length})
          </summary>
          <div className="mt-2 grid grid-cols-1 gap-3 opacity-80 md:grid-cols-2">
            {folded.map(({ m, info }) => (
              <MatchupCard key={m.matchupId} m={m} info={info} {...common} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function secondsAgo(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`;
}

const NO_STANDINGS: TeamStats[] = [];

export default function LiveTab({ leagueData, regularSeasonEnd, lastWeek, playoffTeams, hasDivisions, compact = false, initialMatchup = null, openTeam = null }: LiveTabProps) {
  const { live, error, loading, refresh, week, gameOn, isCurrentSeason } = useLiveFeed({ season: leagueData.league.season, lastWeek });
  // Sleeper scored a week while the page was open: the page reloads its league data, so the
  // standings, the Overview and this tab all move to the new week together instead of mixing two
  const feedScored = live?.lastScoredWeek;
  useEffect(() => {
    if (feedScored !== undefined && feedScored > leagueData.lastScoredWeek) window.dispatchEvent(new Event(LEAGUE_MOVED_EVENT));
  }, [feedScored, leagueData.lastScoredWeek]);
  // Before the week's first kickoff, each game's win chance is the playoff model's (withPregameOdds)
  const { data: oddsData } = usePlayoffOdds(true);
  const [now, setNow] = useState(() => Date.now());
  // The matchup whose lineups are open (it stays live through refreshes)
  const [openMatchup, setOpenMatchup] = useState<number | null>(null);
  const closeMatchup = useCallback(() => setOpenMatchup(null), []);
  useEffect(() => {
    if (initialMatchup !== null) setOpenMatchup(initialMatchup);
  }, [initialMatchup]);
  // Kept across the minute-by-minute refreshes
  const sort = useTableSort('livePlayAll');
  const cols = useColumnPicker('live-play-all', PLAY_ALL_COLUMNS, sortKeys(sort.state));
  const me = useMyTeam();
  const divisionTiebreak = useDivisionRecordTiebreak(leagueData.league.season);
  // Clinches counting the week's finished games, like the "if the week ended now" standings they
  // sit in (shown in the regular season only)
  const clinches = useClinches(leagueData, NO_STANDINGS, isCurrentSeason, true);

  // Keeps the "updated Xs ago" label current
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  const [standingsView, setStandingsView] = useState<StandingsView>(() => readView(STANDINGS_VIEW_KEY));
  const [playAllView, setPlayAllView] = useState<StandingsView>(() => readView(PLAY_ALL_VIEW_KEY));
  const remember = (key: string, v: StandingsView) => {
    try {
      window.localStorage.setItem(key, v);
    } catch {
      // Not remembered (private browsing): it still switches
    }
  };
  const pickStandingsView = (v: StandingsView) => {
    setStandingsView(v);
    remember(STANDINGS_VIEW_KEY, v);
  };
  const pickPlayAllView = (v: StandingsView) => {
    setPlayAllView(v);
    remember(PLAY_ALL_VIEW_KEY, v);
  };
  const view = useMemo(() => {
    if (!live || week === null || !isCurrentSeason) return null;
    const teams = liveTeamStats(leagueData, live);
    const statuses = liveMatchupStatus(live.matchups);
    const names = new Map(teams.map((t) => [t.rosterId, t.teamName]));
    // My matchup first, with me on the left (in its lineups too)
    const models = live.projections && live.games
      ? withPregameOdds(
          matchupModels(live.matchups, live.projections, live.games, scoreSpread(teams, live.lastScoredWeek), { allowed: live.allowed, allowedScoring: live.allowedScoring }),
          live.games,
          oddsData?.gameOdds,
          live.week
        )
      : null;
    const odds = models ? myLiveMatchupFirst(models.map(({ matchupId, a, b, aWinOdds, sd }) => ({ matchupId, a: a.s, b: b.s, aWinOdds, sd })), me.rosterId) : null;
    // Every starter done: the projected finals are the scores, so there's only one view
    const final = !!models && models.every((m) => m.a.s.toPlay + m.a.s.playing + m.b.s.toPlay + m.b.s.playing === 0);
    const projectedFinals = models && !final
      ? new Map(models.flatMap((m) => [[m.a.s.rosterId, { score: m.a.s.projected, opponent: m.b.s.projected }], [m.b.s.rosterId, { score: m.b.s.projected, opponent: m.a.s.projected }]] as const))
      : undefined;
    const projectedView = standingsView === 'projected' && !!projectedFinals;
    const projected = projectedView ? projectedFinals : undefined;
    const playAllProjected = playAllView === 'projected' ? projectedFinals : undefined;
    // The play-all's dot and margin: the real matchup at the same scores as the table
    const playAllStatuses = playAllProjected
      ? new Map([...statuses].map(([id, st]) => {
          const p = playAllProjected.get(id);
          return [id, p && st.opponentRosterId !== null ? { ...st, score: p.score, opponentScore: p.opponent, result: liveResult(p.score, p.opponent) } : st] as const;
        }))
      : statuses;
    const tossUps = new Set(projectedView ? models!.filter((m) => Math.max(m.aWinOdds, 1 - m.aWinOdds) < TOSS_UP).flatMap((m) => [m.a.s.rosterId, m.b.s.rosterId]) : []);
    // Division records and streaks take the week's result too
    const opponents = new Map([...statuses].flatMap(([id, st]) => (st.opponentRosterId == null ? [] : [[id, st.opponentRosterId] as const])));
    const standings = liveStandings(teams, week, playoffTeams, hasDivisions, projected, opponents, divisionTiebreak);
    // Before anyone has scored there's no before → now to show
    const annotations = new Map<number, StandingAnnotation>(
      standings.rows.filter((row) => row.liveResult !== null).map((row) => [
        row.team.rosterId,
        {
          previousRecord: formatRecord(row.before.wins, row.before.losses, row.before.ties),
          liveResult: row.liveResult,
          playoffChange: isIn(row.before.status) === isIn(row.now.status) ? null : isIn(row.now.status) ? 'in' : 'out',
          tossUp: tossUps.has(row.team.rosterId),
        },
      ])
    );
    return {
      odds,
      // A playoff week: its bracket games and what's at stake in each
      playoff:
        week > regularSeasonEnd
          ? leaguePlayoffWeek(leagueData, week, (id) => names.get(id) ?? `Team ${id}`, (x, y) => {
              // A game over this week (live odds of exactly 0 or 1): the higher scorer
              const o = odds?.find((g) => (g.a.rosterId === x && g.b.rosterId === y) || (g.a.rosterId === y && g.b.rosterId === x));
              if (!o || (o.aWinOdds !== 0 && o.aWinOdds !== 1)) return null;
              return o.aWinOdds === 1 ? o.a.rosterId : o.b.rosterId;
            })
          : null,
      models: new Map((models ?? []).map((m) => [m.matchupId, m])),
      playAll: livePlayAll(teams, week, playAllProjected),
      playAllStatuses,
      playAllProjected: !!playAllProjected,
      standings,
      annotations,
      projectedView,
      final,
      statuses,
      names,
      started: live.matchups.some((m) => (m.points ?? 0) > 0),
    };
  }, [live, week, isCurrentSeason, leagueData, playoffTeams, hasDivisions, me.rosterId, standingsView, playAllView, regularSeasonEnd, divisionTiebreak, oddsData]);

  // A bracket's tapped game: its matchup, once (each tap is a new request)
  const openedTeam = useRef<LiveTabProps['openTeam']>(null);
  useEffect(() => {
    if (!openTeam || openedTeam.current === openTeam || !view?.odds) return;
    const m = view.odds.find((o) => o.a.rosterId === openTeam.rosterId || o.b.rosterId === openTeam.rosterId);
    if (!m) return;
    openedTeam.current = openTeam;
    // After the tab switch's navigation settles (a dialog opened in the same pass would lose its history entry)
    window.setTimeout(() => setOpenMatchup(m.matchupId), 300);
  }, [openTeam, view?.odds]);

  const statusBar = (
    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
      {/* Loading takes the same room, so the line wraps the same before and after */}
      <span>{live ? `Updated ${secondsAgo(live.fetchedAt, now)}` : 'Loading scores…'}</span>
      {week !== null && isCurrentSeason && <span>· {gameOn ? 'live: updates every 10 seconds' : 'updates every minute until games start'}</span>}
      {!live && <span>· checking whether games are on</span>}
      <button
        type="button"
        onClick={refresh}
        disabled={loading}
        className="px-2 py-1 rounded border border-[var(--border)] text-[var(--foreground)] hover:bg-[var(--hover)] disabled:opacity-50"
      >
        {loading ? 'Refreshing…' : 'Refresh'}
      </button>
      {error && <span className="text-[var(--danger-text)]">{error}</span>}
    </div>
  );

  // While the scores load: the week's matchup cards as placeholders, so nothing below them moves
  const matchupCount = Math.ceil(leagueData.rosters.length / 2);
  if (compact && (!live || !isCurrentSeason || !view || week === null)) {
    if (error && !live) return <p className="px-6 py-8 text-sm text-[var(--muted)]">Couldn’t load the live scores.</p>;
    return (
      <div>
        <div className="px-4 pt-4 sm:px-6">{statusBar}</div>
        <MatchupPlaceholders count={matchupCount} />
      </div>
    );
  }

  if (!live) {
    return (
      <SectionCard title="Live" subtitle="This week as it happens" gradientType="info">
        {error ? (
          <div className="px-6 py-8 space-y-3">
            <p className="text-[var(--muted)]">Couldn’t load live data.</p>
            {statusBar}
          </div>
        ) : (
          <>
            <div className="px-6 pt-4">{statusBar}</div>
            <MatchupPlaceholders count={matchupCount} />
          </>
        )}
      </SectionCard>
    );
  }

  if (!isCurrentSeason) {
    return (
      <SectionCard title="Live" subtitle="This week as it happens" gradientType="info">
        <p className="px-6 py-8 text-[var(--muted)]">
          The live view is for the current season ({live.season}). Switch seasons to see it.
        </p>
      </SectionCard>
    );
  }

  if (!view || week === null) {
    return (
      <SectionCard title="Live" subtitle="This week as it happens" gradientType="info">
        <div className="px-6 py-8 space-y-3">
          <p className="text-[var(--muted)]">
            No week is in progress. The live view turns on when the next week kicks off.
          </p>
          {statusBar}
        </div>
      </SectionCard>
    );
  }

  const playAllRows = sortRows(view.playAll, sort.state, (row, key) => {
    if (key === 'score') return row.score;
    if (key === 'week') return row.week.winPct;
    if (key === 'season') return row.seasonWinPct;
    const st = view.playAllStatuses.get(row.team.rosterId);
    return st && st.opponentScore !== null ? st.score - st.opponentScore : null;
  });

  // A matchup's lineups, live, in a dialog
  const dialog =
    openMatchup !== null && view.odds && live.projections && live.games && (() => {
      const m = view.odds.find((o) => o.matchupId === openMatchup);
      const { projections, games } = live;
      const defense = { allowed: live.allowed, allowedScoring: live.allowedScoring };
      // A finished game, or one he's been ruled out of: his projection from before it, to
      // compare with what he scored (his projected final is just his points by then). One
      // ruled out who never got on the field was projected for nothing.
      const shownProjection = (p: NonNullable<ReturnType<typeof liveLineup>[number]>) => {
        const over = p.game?.state === 'post' || (p.game?.state === 'in' && isRuledOut(p.injury));
        if (!over) return p.projected;
        const played = p.points !== 0 || !!live.stats?.[p.playerId];
        return isRuledOut(p.injury) && !played ? 0 : p.original;
      };
      const toPlayer = (p: ReturnType<typeof liveLineup>[number]): MatchupPlayer | null =>
        p && {
          ...p,
          projected: shownProjection(p),
          status: p.game ? p.game.label : 'No game',
          game: (p.game && gameMatchup(p.game)) || undefined,
          state: p.game?.state ?? 'none',
          // Where the ball is in his game (a defense's from its own side)
          drive: p.game?.state === 'in' ? p.game.drive : undefined,
          // A defense in a game: what its points allowed are worth and where the next bracket starts
          stats: formatStatLine(p.position, live.stats?.[p.playerId], p.game?.state === 'in' ? live.allowedScoring : undefined) || undefined,
        };
      const side = (s: LiveSide, odds: number): MatchupSide | null => {
        const sm = live.matchups.find((x) => x.roster_id === s.rosterId);
        if (!sm) return null;
        return {
          name: view.names.get(s.rosterId) ?? `Team ${s.rosterId}`,
          username: getTeamName(s.rosterId, leagueData).username,
          avatarUrl: teamAvatarUrl(leagueData, s.rosterId),
          score: s.score,
          started: s.started > 0,
          projected: s.projected,
          sub: (
            <>
              {`proj ${s.projected.toFixed(1)} · `}
              <span className="font-semibold" style={{ color: odds >= 0.5 ? RESULT_TEXT_COLORS.W : 'var(--muted)' }}>{oddsText(odds)}</span>
            </>
          ),
          starters: liveLineup(sm, projections, games, false, defense).map(toPlayer),
          bench: liveLineup(sm, projections, games, true, defense)
            .filter((p): p is NonNullable<typeof p> => !!p)
            .map((p) => toPlayer(p)!)
            .sort((x, y) => (y.projected ?? y.points) - (x.projected ?? x.points)),
        };
      };
      const a = m && side(m.a, m.aWinOdds);
      const b = m && side(m.b, 1 - m.aWinOdds);
      const model = view.models.get(openMatchup);
      const slots = (leagueData.league.roster_positions ?? []).filter((s) => s !== 'BN' && s !== 'IR');
      return a && b ? (
        <MatchupDetail
          title={`${a.name} vs ${b.name}`}
          a={a}
          b={b}
          slots={slots}
          status={isPregame(m) ? 'pregame' : 'live'}
          footnote="Projected finals are points so far plus each player's projection for the share of his game left; for a finished game, his projection from before it. Bench players don't count toward the score. Injury statuses from Sleeper."
          chart={
            <WinSwing
              live
              season={live.season}
              week={live.week}
              a={{ rosterId: m.a.rosterId, name: a.name }}
              b={{ rosterId: m.b.rosterId, name: b.name }}
              refreshKey={live.fetchedAt}
              now={{ odds: m.aWinOdds, sa: m.a.score, sb: m.b.score, pa: m.a.projected, pb: m.b.projected }}
            />
          }
          panel={
            model && (
              <WhatItTakes
                model={model}
                leftRosterId={m.a.rosterId}
                names={view.names}
                matchups={live.matchups}
                projections={projections}
                games={games}
                slots={slots}
                defense={defense}
              />
            )
          }
          sharePath={`/?season=${live.season}&week=${live.week}&matchup=${m.matchupId}${me.rosterId !== null && (m.a.rosterId === me.rosterId || m.b.rosterId === me.rosterId) ? `&me=${me.rosterId}` : ''}`}
          onClose={closeMatchup}
        />
      ) : null;
    })();

  const common: CardCommon = {
    names: view.names,
    username: (id) => getTeamName(id, leagueData).username,
    avatar: (id) => teamAvatarUrl(leagueData, id),
    myRosterId: me.rosterId,
    onOpen: setOpenMatchup,
  };
  // The final's win-odds swing, right under its card
  const swing = (m: LiveMatchupOdds) => (
    // Nothing until the week has saved odds to draw (WinSwing draws nothing without them)
    <div className="empty:hidden">
      <WinSwing
        live
        season={live.season}
        week={live.week}
        a={{ rosterId: m.a.rosterId, name: view.names.get(m.a.rosterId) ?? `Team ${m.a.rosterId}` }}
        b={{ rosterId: m.b.rosterId, name: view.names.get(m.b.rosterId) ?? `Team ${m.b.rosterId}` }}
        refreshKey={live.fetchedAt}
        now={{ odds: m.aWinOdds, sa: m.a.score, sb: m.b.score, pa: m.a.projected, pb: m.b.projected }}
      />
    </div>
  );
  const matchupCards = !view.odds ? (
    <p className="px-6 py-4 text-sm text-[var(--muted)]">Win odds are unavailable right now (projections or the NFL scoreboard didn&apos;t load).</p>
  ) : view.playoff ? (
    <PlayoffMatchups odds={view.odds} playoff={view.playoff} swing={swing} {...common} />
  ) : (
    <LiveMatchups odds={view.odds} {...common} />
  );

  // Compact (the Overview's current week): just the matchups, opening the same lineups
  if (compact) {
    return (
      <div>
        <div className="px-4 pt-4 sm:px-6">{statusBar}</div>
        {matchupCards}
        {dialog}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <SectionCard
        title={view.playoff ? `Week ${week}: ${view.playoff.roundName.winners ?? 'Playoffs'}` : `Week ${week} Matchups`}
        subtitle={view.playoff ? 'Live scores, win odds and what each game decides' : 'Live scores and win odds'}
        gradientType="info"
        footer={
          <span>
            Each starter still to play is expected to add his Sleeper projection for the share of his NFL game left, with a
            chance of overtime when a game is close late. Players ruled out or doubtful count for nothing, and questionable ones for 90% of their projection
            until their game starts.
            How much the score could still swing depends on the time left and how boom-or-bust each starter has been this
            season. Before kickoff these odds were well calibrated on the league&apos;s 2022-2025 matchups. Projected scores are the current score plus what&apos;s still expected.{' '}
            <AccuracyLink />
          </span>
        }
      >
        <div className="px-6 pt-4">{statusBar}</div>
        {matchupCards}
      </SectionCard>

      {!view.playoff && (<>
      <div className="space-y-3">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-2xl font-bold text-[var(--foreground)]">Live Standings</h2>
            {!view.final && view.odds && (
              <Segmented
                label="Decide this week's games by"
                options={VIEW_OPTIONS}
                value={standingsView}
                onChange={pickStandingsView}
              />
            )}
          </div>
          <p className="text-sm text-[var(--muted)]">
            {view.projectedView
              ? `If every week ${week} game goes as projected, with projected finals counted in points for. Toss-up: a game closer than 60/40.`
              : `If week ${week} ended now, at the current scores (level scores, 0-0 included, are ties).`}{' '}
            Records show before → now; teams moving into or out of a playoff spot are flagged.
          </p>
        </div>
        <PlayoffRace
          divisions={view.standings.divisions}
          wildCard={view.standings.wildCard}
          standings={view.standings.standings}
          playoffTeams={playoffTeams}
          annotations={view.annotations}
          divisionAvatars={leagueData.divisionAvatars}
          clinches={clinches}
          divisionTiebreak={divisionTiebreak}
        />
      </div>

      <SectionCard
        title={`Week ${week} Live Play-All`}
        subtitle={`Each team's record against every other team at ${view.playAllProjected ? 'the projected finals' : 'the current scores'}`}
        gradientType="info"
        footer={
          <span>
            The cell is this week&apos;s play-all record, at the projected finals or the current scores, colored by win rate. Equal scores are
            ties (including teams both still at 0) and count as half a win.
            The dot shows the real matchup at the same scores: <span style={{ color: RESULT_DOT_COLORS.W }}>●</span> winning,{' '}
            <span style={{ color: RESULT_DOT_COLORS.L }}>●</span> losing, <span style={{ color: RESULT_DOT_COLORS.T }}>●</span> tied.
            Season play-all counts this week the same way.
          </span>
        }
      >
        {!view.final && view.odds && (
          <div className="flex justify-end px-6 pt-4">
            <Segmented label="Decide this week's games by" options={VIEW_OPTIONS} value={playAllView} onChange={pickPlayAllView} />
          </div>
        )}
        {!view.started && !view.playAllProjected && (
          <p className="px-6 pt-3 text-sm text-[var(--muted)]">No points scored yet this week, so everyone is level.</p>
        )}
        <ColumnChips picker={cols} />
        <SortStatus sort={sort} />
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[var(--border)]">
            <thead className="bg-[var(--surface)]">
              <tr>
                <th className={`${PIN_TH} py-3 text-left text-xs font-medium text-[var(--muted)] uppercase tracking-wider bg-[var(--surface)]`}>Team</th>
                <SortableTh sort={sort} col="score" className="px-4 py-3 text-right text-xs font-medium text-[var(--muted)] uppercase tracking-wider">{view.playAllProjected ? 'Projected' : 'Score'}</SortableTh>
                <SortableTh sort={sort} col="week" tip={`This week’s record against every other team at ${view.playAllProjected ? 'the projected finals' : 'the current scores'}`} className="px-4 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider">This week vs all</SortableTh>
                <SortableTh sort={sort} col="margin" label="Real matchup margin" className={`${cols.col('margin')} px-4 py-3 text-left text-xs font-medium text-[var(--muted)] uppercase tracking-wider`}>Real matchup</SortableTh>
                <SortableTh sort={sort} col="season" tip={`Season play-all record, counting this week ${view.playAllProjected ? 'at the projected finals' : 'as if it ended now'}`} tipAlign="right" className="px-4 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider">Season play-all</SortableTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {playAllRows.map((row) => {
                const s = view.playAllStatuses.get(row.team.rosterId);
                const { backgroundColor, textColor } = getHeatmapColorByRatio(row.week.winPct);
                const margin = s && s.opponentScore !== null ? s.score - s.opponentScore : null;
                return (
                  <tr key={row.team.rosterId} className={mineRow(row.team.rosterId === me.rosterId)}>
                    <td className={`${PIN_TD} py-3 whitespace-nowrap bg-[var(--surface-elevated)]`}><TeamCell team={row.team} /></td>
                    <td className="px-4 py-3 whitespace-nowrap text-right text-sm font-semibold text-[var(--foreground)]">
                      {row.score.toFixed(2)}
                    </td>
                    <td
                      className="heat-cell px-4 py-3 whitespace-nowrap text-center text-sm font-semibold"
                      style={{ backgroundColor, color: textColor }}
                      title={`${(row.week.winPct * 100).toFixed(1)}% win rate`}
                    >
                      <div className="flex items-center justify-center gap-2">
                        <span>{formatRecord(row.week.wins, row.week.losses, row.week.ties)}</span>
                        <ResultDot result={s?.result ?? null} live />
                      </div>
                    </td>
                    <td className={`${cols.col('margin')} px-4 py-3 whitespace-nowrap text-sm text-[var(--muted)]`}>
                      {s && s.opponentRosterId !== null ? (
                        <>
                          vs {view.names.get(s.opponentRosterId) ?? `Team ${s.opponentRosterId}`}{' '}
                          {s.opponentScore?.toFixed(2)}
                          {margin !== null && (
                            <span className="ml-1 font-medium" style={{ color: RESULT_TEXT_COLORS[s.result ?? 'T'] }}>
                              ({margin > 0 ? '+' : ''}{margin.toFixed(2)})
                            </span>
                          )}
                        </>
                      ) : '—'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-center text-sm text-[var(--foreground)]">
                      {formatRecord(row.seasonWins, row.seasonLosses, row.seasonTies)}
                      <span className="block text-xs text-[var(--muted)] sm:ml-2 sm:inline">{(row.seasonWinPct * 100).toFixed(1)}%</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>
      </>)}
      {dialog}
    </div>
  );
}
