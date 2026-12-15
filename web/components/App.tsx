'use client';

import PlayoffFlowChart from '@/components/PlayoffFlowChart';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ChangeEvent } from 'react';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import PlayoffRace from '@/components/PlayoffRace';
import { AskButton } from '@/components/ask/AskButton';
import { useClinches } from '@/hooks/useClinches';
import { usePlayoffOdds } from '@/hooks/useOddsData';

import WeeklyMatchups from '@/components/WeeklyMatchups';







import SectionCard from '@/components/ui/SectionCard';
import { bracketSeeds, leaguePlayoffWeek } from '@/lib/analyze/playoffGames';



import { MANAGER_FIRST_NAMES, PRE_SLEEPER_SEASONS, isPreSleeper } from '@/lib/data/legacyHistory';
import { readChat, readLinkTarget, readManager, readSection, readUrlState, urlSearchFor } from '@/lib/urlState';
import { OPEN_ACCURACY_EVENT } from '@/components/ui/AccuracyLink';
import { OPEN_DECISIONS_EVENT } from '@/lib/decisionsLink';
import { resetTableSorts } from '@/hooks/useTableSort';
import { MyTeamContext, readMyTeam, saveMyTeam } from '@/hooks/useMyTeam';
import { usePageTitleBase } from '@/hooks/usePageTitle';
import { backToCloseActive } from '@/hooks/useBackToClose';
import { restoreScroll, savedScroll, useScrollMemory } from '@/hooks/useScrollMemory';
import { ManagerLinkContext } from '@/hooks/useManagerLink';
import { PlayerLinkContext } from '@/hooks/usePlayerLink';
import { GameLinkContext, type GameRef } from '@/hooks/useGameLink';
import { useMatchupLineups } from '@/components/useMatchupLineups';
import { useLiveTeamOdds } from '@/hooks/useLiveTeamOdds';
import { lineupGame } from '@/lib/gameRef';

import PowerRankings from '@/components/PowerRankings';


import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { FootballSpinner } from '@/components/ui/Football';
import Chalkboard from '@/components/ui/Chalkboard';
import HomeLink from '@/components/ui/HomeLink';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import SettingsMenu from '@/components/ui/SettingsMenu';
import { useDivisionRecordTiebreak } from '@/hooks/useTiebreak';
import RefreshButton from '@/components/ui/RefreshButton';
import JumpBar from '@/components/ui/JumpBar';
import { broadcastRefresh, LEAGUE_MOVED_EVENT } from '@/hooks/useRefresh';
import { LeagueData, TeamStats, WeekMatchup, PlayEveryoneStats, DivisionStanding, WildCardStanding, ScheduleLuckSimulation } from '@/lib/types';
import type { PostseasonBrackets } from '@/lib/analyze/brackets';
import {
  calculateTeamStats,
  getWeeklyMatchups,
  calculateStandingsOverTime,
  calculateCumulativeScores,
  calculateDifferenceFromMedian,
  calculateWeeklyRankings,
  calculatePlayEveryoneStats,
  calculateDivisionStandings,
  calculateWildCardStandings,
  simulateScheduleLuck,
  buildPostseasonBrackets,
} from '@/lib/analyze';
import { getLeagueSettings } from '@/lib/leagueSettings';
import { getTeamName } from '@/lib/analyze/teamIdentity';
import SearchDialog, { SearchIcon } from '@/components/SearchDialog';
import { SITE_SECTIONS, type SitePage } from '@/lib/search';
import { ASK_DRAFT_EVENT, ASK_DRAFT_KEY } from '@/lib/chat/draft';
import { currentWeek, liveWeekNumber } from '@/lib/analyze/live';

// Everything not on Overview's first screen loads when it's first needed, so the first visit
// downloads only Overview's code
const AskTab = dynamic(() => import('@/components/ask/AskTab'));
const LiveMatchupDialog = dynamic(() => import('@/components/LiveMatchupDialog'));
const WeeklyScores = dynamic(() => import('@/components/WeeklyScores'));
const ScoreDistribution = dynamic(() => import('@/components/ScoreDistribution'));
const PlayoffBracket = dynamic(() => import('@/components/PlayoffBracket'));
const ToiletBowlBracket = dynamic(() => import('@/components/ToiletBowlBracket'));
const WeeklyRankingsHeatmap = dynamic(() => import('@/components/WeeklyRankingsHeatmap'));
const LuckCard = dynamic(() => import('@/components/LuckCard'));
const ScheduleLuckDistribution = dynamic(() => import('@/components/ScheduleLuckDistribution'));
const DraftBoard = dynamic(() => import('@/components/DraftBoard'));
const LiveTab = dynamic(() => import('@/components/LiveTab'));
const TradesTab = dynamic(() => import('@/components/TradesTab'));
const HistoryTab = dynamic(() => import('@/components/HistoryTab'));
const RostersTab = dynamic(() => import('@/components/RostersTab'));
const LegacySeasonOverview = dynamic(() => import('@/components/LegacySeasonOverview'));
const OddsAccuracy = dynamic(() => import('@/components/OddsAccuracy'));
const PlayerSheet = dynamic(() => import('@/components/PlayerSheet'));
const PlayoffPicture = dynamic(() => import('@/components/PlayoffPicture'));
const SeasonReview = dynamic(() => import('@/components/SeasonReview'));
const OddsHistoryChart = dynamic(() => import('@/components/OddsHistoryChart'));
const TrendsOverTime = dynamic(() => import('@/components/StatsCharts').then((m) => m.TrendsOverTime));
const ChampionBanner = dynamic(() => import('@/components/PlayoffsNow').then((m) => m.ChampionBanner));
const PlayoffOddsCard = dynamic(() => import('@/components/PlayoffsNow').then((m) => m.PlayoffOddsCard));

/** View Transitions, except in Safari (and so every iPhone browser), where they flicker */
function canViewTransition() {
  const ua = navigator.userAgent;
  const safari = /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg/.test(ua);
  return 'startViewTransition' in document && !safari;
}

/** Which weeks the season's numbers cover */
function DataThrough({ leagueData, regularSeasonEnd }: { leagueData: LeagueData; regularSeasonEnd: number }) {
  const week = leagueData.lastScoredWeek;
  const text =
    leagueData.league.status === 'complete'
      ? 'Final: the season is complete'
      : week === 0
        ? 'No games played yet'
        : week >= regularSeasonEnd
          ? `Regular season complete (${regularSeasonEnd} weeks); playoffs in progress`
          : `Stats through week ${week} of ${regularSeasonEnd}`;
  return <p className="text-sm text-[var(--muted)]">{text}</p>;
}

/**
 * The Overview's standings, with each team's playoff odds (as on the Playoffs tab) while the
 * season is in progress
 */
/**
 * The odds week by week after the regular season. In the playoffs of the season being played it
 * ends on Who Wins It All's title and last-place odds (its 'Now' point), so the two agree.
 */
function SeasonOddsChart({ season, teamStats, current }: { season: string; teamStats: TeamStats[]; current: boolean }) {
  const { data } = usePlayoffOdds(current);
  const run = current && data?.run && data.run.champion === null ? data.run : null;
  const now = run
    ? {
        teams: Object.fromEntries(
          teamStats.map((t) => {
            const r = run.teams.find((x) => x.rosterId === t.rosterId);
            return [t.rosterId, { champion: r?.bracket === 'winners' ? r.first : 0, lastPlace: r?.bracket === 'losers' ? r.first : 0 }];
          })
        ),
      }
    : null;
  return <OddsHistoryChart season={season} teamStats={teamStats} complete liveOdds={now} liveWeek={run?.week} />;
}

function OverviewPlayoffRace({ withOdds, leagueData, ...props }: React.ComponentProps<typeof PlayoffRace> & { withOdds: boolean; leagueData: LeagueData | null }) {
  const { data, error } = usePlayoffOdds(withOdds);
  const clinches = useClinches(leagueData, props.standings, withOdds);
  let odds: Record<number, number> | null | undefined;
  if (!withOdds || error || (data && data.status !== 'in_progress')) odds = undefined;
  else {
    const shown = data?.live?.odds ?? data?.odds;
    odds = shown ? Object.fromEntries(Object.values(shown.teams).map((t) => [t.rosterId, t.playoffs])) : data ? undefined : null;
  }
  return <PlayoffRace {...props} playoffOdds={odds} clinches={clinches} />;
}

/**
 * Scroll to the address's #section once it's on the page (a tab, or another season, may still be
 * loading it), and again over the next moments if cards loading above push it away, until the
 * reader scrolls themselves
 */
/** How much of the top of the screen is covered: the site header where it's pinned (wider screens), and the tab's jump bar */
function pinnedHeight(): number {
  const header = document.querySelector<HTMLElement>('header.site-header');
  const headerHeight = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
  const bar = document.querySelector<HTMLElement>('nav[aria-label="Sections"]');
  return headerHeight + (bar?.getBoundingClientRect().height ?? 0);
}

/** A section to just below what's pinned at the top, so its title shows (as the jump bar's own links land) */
function scrollBelowPinned(el: HTMLElement) {
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - pinnedHeight() - 12 });
}

function scrollToHash() {
  const id = window.location.hash.slice(1);
  if (!/^[a-z][a-z0-9-]*$/.test(id)) return;
  let tries = 0;
  let touched = false;
  const stop = () => (touched = true);
  for (const ev of ['wheel', 'touchmove', 'keydown'] as const) window.addEventListener(ev, stop, { once: true, passive: true });
  // At once: the tab has just appeared, so there's nothing to glide past
  const settle = (el: HTMLElement, left: number) => {
    if (touched) return;
    const top = el.getBoundingClientRect().top - pinnedHeight();
    if (top < -4 || top > 200) scrollBelowPinned(el);
    if (left > 0) setTimeout(() => settle(el, left - 1), 500);
  };
  const tick = () => {
    const el = document.getElementById(id);
    if (el) {
      scrollBelowPinned(el);
      setTimeout(() => settle(el, 6), 500);
    } else if (tries++ < 50) setTimeout(tick, 100);
  };
  setTimeout(tick, 50);
}

export default function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [leagueData, setLeagueData] = useState<LeagueData | null>(null);
  const [teamStats, setTeamStats] = useState<TeamStats[]>([]);
  const [matchups, setMatchups] = useState<Record<number, WeekMatchup[]>>({});
  const [activeTab, setActiveTab] = useState('overview');
  // A bracket's tapped game in the week being played: a team in it, its live matchup open
  const [bracketTeam, setBracketTeam] = useState<number | null>(null);
  const closeBracketGame = useCallback(() => setBracketTeam(null), []);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState('');
  // A share link's week and matchup (?week=8&matchup=2), opened once in Weekly Matchups
  const [linkTarget, setLinkTarget] = useState<ReturnType<typeof readLinkTarget>>(null);
  // Bumped when a link asks for the odds accuracy card: it opens and scrolls into view
  const [accuracyFocus, setAccuracyFocus] = useState(0);
  // The same for a manager page's Decisions section
  const [decisionsFocus, setDecisionsFocus] = useState(0);
  // The History tab's open manager page, if any (?manager=)
  const [historyManager, setHistoryManager] = useState<string | null>(null);
  // An open player's page (a tapped player name anywhere)
  const [openPlayer, setOpenPlayer] = useState<string | null>(null);
  const closePlayer = useCallback(() => setOpenPlayer(null), []);
  // A game's lineups, opened from a table, a record or a final (GameLinkContext): the season's
  // data it needs (another season's is fetched once, without changing the season shown)
  const [gameRequest, setGameRequest] = useState<{ ref: GameRef; data: LeagueData } | null>(null);
  const gameLineups = useMatchupLineups(gameRequest?.data ?? leagueData);
  const seasonData = useRef(new Map<string, Promise<LeagueData | null>>());
  const openedRequest = useRef<typeof gameRequest>(null);
  useEffect(() => {
    // After the render that hands the hook this season's data, so it opens with it
    if (!gameRequest || openedRequest.current === gameRequest) return;
    openedRequest.current = gameRequest;
    const game = lineupGame(gameRequest.data, gameRequest.ref);
    if (game && gameLineups.canOpen(game.week)) gameLineups.openLineups(game);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRequest]);
  const openGame = useCallback(
    async (ref: GameRef) => {
      if (!leagueData) return;
      const shown = leagueData.league.season;
      if (ref.season === undefined || ref.season === shown) {
        setGameRequest({ ref, data: leagueData });
        return;
      }
      const season = ref.season;
      if (isPreSleeper(season)) return;
      if (!seasonData.current.has(season)) {
        seasonData.current.set(
          season,
          fetch(`/api/league?season=${season}`)
            .then((r) => (r.ok ? (r.json() as Promise<LeagueData>) : null))
            .catch(() => null)
        );
      }
      const data = await seasonData.current.get(season)!;
      if (data) setGameRequest({ ref, data });
      else seasonData.current.delete(season);
    },
    [leagueData]
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  // "/" or ⌘K (Ctrl+K) opens search, unless you're typing somewhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // The Ask tab's open chat ('new' for a new one), and whether Ask is switched on (an OpenRouter key is set)
  const [askChat, setAskChat] = useState<string | null>(null);
  // null until the site has checked
  const [askEnabled, setAskEnabled] = useState<boolean | null>(null);
  const replaceChatUrl = useRef(false);
  useEffect(() => {
    // Also starts the league's database building on the server, so it's ready by the time anyone asks
    fetch('/api/ask?warm=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { enabled?: boolean } | null) => setAskEnabled(!!d?.enabled))
      .catch(() => setAskEnabled(false));
  }, []);
  useScrollMemory();
  const [availableSeasons, setAvailableSeasons] = useState<string[]>([]);
  // Where View Transitions aren't used, the new tab fades in instead (set after mount)
  const [fadeTabs, setFadeTabs] = useState(false);

  // Calculated data
  const [standingsOverTime, setStandingsOverTime] = useState<Record<string, number[]>>({});
  const [cumulativeScores, setCumulativeScores] = useState<Record<string, number[]>>({});
  const [differenceFromMedian, setDifferenceFromMedian] = useState<Record<string, number[]>>({});
  const [weeklyRankings, setWeeklyRankings] = useState<Record<string, number[]>>({});
  const [playEveryoneData, setPlayEveryoneData] = useState<PlayEveryoneStats[]>([]);
  const [scheduleLuckSimulation, setScheduleLuckSimulation] = useState<ScheduleLuckSimulation | null>(null);
  const [postseasonBrackets, setPostseasonBrackets] = useState<PostseasonBrackets | null>(null);

  const leagueSettings = leagueData ? getLeagueSettings(leagueData.league) : null;

  // Division standings and the wild card race, by the tiebreaks this viewer has picked (the settings menu)
  const divisionTiebreak = useDivisionRecordTiebreak(leagueData?.league.season);
  const { divisions, wildCard } = useMemo((): { divisions: DivisionStanding[]; wildCard: WildCardStanding[] } => {
    if (!leagueData || !teamStats.length) return { divisions: [], wildCard: [] };
    const settings = getLeagueSettings(leagueData.league);
    const hasDivisions = settings.divisions > 0;
    const divisionStandings = hasDivisions ? calculateDivisionStandings(teamStats, divisionTiebreak) : [];
    const wildCardSpots = hasDivisions ? Math.max(settings.playoffTeams - settings.divisions, 0) : 0;
    return { divisions: divisionStandings, wildCard: wildCardSpots > 0 ? calculateWildCardStandings(teamStats, settings.playoffTeams) : [] };
  }, [leagueData, teamStats, divisionTiebreak]);
  // The regular season over and the brackets made: every team in seed order (the playoff teams by
  // their bracket seed, then the rest by record and points) for the final standings
  const finalSeeds = useMemo((): TeamStats[] | null => {
    if (!leagueData?.winnersBracket?.length || !teamStats.length) return null;
    const settings = getLeagueSettings(leagueData.league);
    if (leagueData.lastScoredWeek < settings.regularSeasonEnd) return null;
    const bySeed = Object.entries(bracketSeeds(leagueData.winnersBracket)).sort((x, y) => x[1] - y[1]).map(([id]) => Number(id));
    const playoff = bySeed.map((id) => teamStats.find((t) => t.rosterId === id)).filter((t): t is TeamStats => !!t);
    if (playoff.length !== settings.playoffTeams) return null;
    const rest = teamStats.filter((t) => !bySeed.includes(t.rosterId)).sort((x, y) => x.standing - y.standing);
    return [...playoff, ...rest];
  }, [leagueData, teamStats]);
  // Seasons before Sleeper: final standings, brackets or just the final (lib/data/legacyHistory.ts)
  const legacySeasons = PRE_SLEEPER_SEASONS;
  const isLegacySeason = legacySeasons.includes(selectedSeason);
  // Current season's regular season still being played: the Playoffs tab
  // shows the playoff picture instead of empty brackets
  // The newest season is the current one; Live only applies to it
  const isCurrentSeason = availableSeasons.length === 0
    || (selectedSeason || leagueData?.league.season) === availableSeasons[0];
  const regularSeasonInProgress = !!leagueData && !!leagueSettings
    && leagueData.league.season === availableSeasons[0]
    && leagueData.league.status !== 'complete'
    && leagueData.lastScoredWeek < leagueSettings.regularSeasonEnd;
  // Trade and waiver tools only apply once the current season's rosters are
  // set and until its regular season ends; past trades are under History
  // The trade and waiver tools (at the top of Rosters): this season, while the regular season is on
  const showTradeTools = regularSeasonInProgress && leagueData?.league.status === 'in_season';
  // The week being played or up next, regular season or playoffs (shown live on the Overview)
  const liveWeek = leagueData && leagueSettings
    ? liveWeekNumber(currentWeek(leagueData.league.settings?.leg ?? 0, leagueData.league.settings?.last_scored_leg ?? 0), leagueData.lastScoredWeek, leagueSettings.lastPlayoffWeek)
    : null;
  // The week being played's live scores and odds, for its bracket games (after the regular season)
  const bracketWeekLive = isCurrentSeason && liveWeek !== null && !!leagueSettings && liveWeek >= leagueSettings.playoffStart && liveWeek > (leagueData?.lastScoredWeek ?? 0);
  const liveTeamOdds = useLiveTeamOdds(leagueData, leagueSettings?.lastPlayoffWeek ?? 17, bracketWeekLive);
  // A playoff week being played or up next, with its bracket games
  const playoffWeekNow = isCurrentSeason && leagueData && leagueSettings && liveWeek !== null && liveWeek >= leagueSettings.playoffStart
    ? leaguePlayoffWeek(leagueData, liveWeek, (id) => getTeamName(id, leagueData).name)
    : null;
  const regularSeasonWeekCap = leagueData && leagueSettings
    ? Math.min(leagueData.lastScoredWeek, leagueSettings.regularSeasonEnd)
    : undefined;

  // `show` is the season to display, when it isn't the one fetched (seasons before Sleeper)
  // silent: a refresh, keeping the page as it is until the new data arrives (and if it fails)
  const fetchData = useCallback(async (season?: string, show?: string, silent = false): Promise<boolean> => {
    try {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      const query = season ? `?season=${season}` : '';
      const response = await fetch(`/api/league${query}`);
      if (!response.ok) {
        throw new Error('Failed to fetch league data');
      }
      const data: LeagueData = await response.json();
      setLeagueData(data);
      setAvailableSeasons(data.availableSeasons || []);
      setSelectedSeason(show ?? data.league.season);

      // Calculate stats (pass lastScoredWeek to limit performance metrics to completed weeks)
      const stats = calculateTeamStats(data, data.lastScoredWeek);
      setTeamStats(stats);

      const leagueSettings = getLeagueSettings(data.league);
      const regularSeasonWeekCap = Math.min(
        data.lastScoredWeek,
        leagueSettings.regularSeasonEnd
      );

      // Get matchups
      const weeklyMatchups = getWeeklyMatchups(data);
      setMatchups(weeklyMatchups);

      const postseason = buildPostseasonBrackets(data, leagueSettings);
      setPostseasonBrackets(postseason);

      // Calculate additional analytics
      // Only count completed regular-season weeks for weekly analytics
      setStandingsOverTime(calculateStandingsOverTime(stats, regularSeasonWeekCap));
      setCumulativeScores(calculateCumulativeScores(stats, regularSeasonWeekCap));
      setDifferenceFromMedian(calculateDifferenceFromMedian(stats, regularSeasonWeekCap));
      setWeeklyRankings(calculateWeeklyRankings(stats, regularSeasonWeekCap));
      setPlayEveryoneData(calculatePlayEveryoneStats(stats, regularSeasonWeekCap));
      setScheduleLuckSimulation(simulateScheduleLuck(stats, 20000, regularSeasonWeekCap));

      setLoading(false);
      return true;
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'An error occurred');
        setLoading(false);
      }
      return false;
    }
  }, []);

  // The header's refresh button: clear the server's cached Sleeper data, then reload this season
  // and everything else on the page that loads its own (hooks/useRefresh.ts), in place
  const refreshAll = useCallback(async (): Promise<boolean> => {
    const cleared = await fetch('/api/refresh', { method: 'POST' }).then((r) => r.ok, () => false);
    if (!cleared) return false;
    const season = selectedSeason || leagueData?.league.season;
    const legacy = isPreSleeper(season);
    const [ok] = await Promise.all([legacy ? fetchData(undefined, season, true) : fetchData(season, undefined, true), broadcastRefresh()]);
    return ok;
  }, [selectedSeason, leagueData, fetchData]);
  // The live feed saw Sleeper score a week this page hasn't loaded: reload in place, once per week
  const movedFor = useRef<number | null>(null);
  useEffect(() => {
    const onMoved = () => {
      const scored = leagueData?.lastScoredWeek ?? null;
      if (scored === null || movedFor.current === scored) return;
      movedFor.current = scored;
      void refreshAll();
    };
    window.addEventListener(LEAGUE_MOVED_EVENT, onMoved);
    return () => window.removeEventListener(LEAGUE_MOVED_EVENT, onMoved);
  }, [leagueData, refreshAll]);

  const changeSeason = useCallback(
    (season: string) => {
      if (season === (selectedSeason || leagueData?.league.season)) return;
      // A new season starts every table in its own order
      resetTableSorts();
      setSelectedSeason(season);
      // Seasons before Sleeper have nothing to fetch (tabs that don't apply fall back to Overview below)
      if (isPreSleeper(season)) return;
      fetchData(season);
    },
    [selectedSeason, leagueData, fetchData]
  );

  const handleSeasonChange = (event: ChangeEvent<HTMLSelectElement>) => changeSeason(event.target.value);

  // First load: the view in the address bar, if any (an unknown season falls back to the current one)
  useEffect(() => {
    const { tab, season } = readUrlState(window.location.search);
    if (tab) setActiveTab(tab);
    setLinkTarget(readLinkTarget(window.location.search));
    const section = readSection(window.location.search);
    if (section === 'accuracy') setAccuracyFocus(1);
    if (section === 'decisions') setDecisionsFocus(1);
    setHistoryManager(readManager(window.location.search));
    setAskChat(readChat(window.location.search));
    setMyUserId(readMyTeam());
    setFadeTabs(!canViewTransition());
    (async () => {
      if (season && isPreSleeper(season)) await fetchData(undefined, season);
      else if (!season || !(await fetchData(season))) await fetchData();
    })();
  }, [fetchData]);

  // Keep the address bar in step: a new history entry per change, so back/forward work
  // Tabs crossfade with View Transitions where they work well (and motion is welcome)
  const switchTab = (id: string) => {
    // A tab button always opens the tab itself (History: the league's history, not a manager page; Ask: the chat list)
    setHistoryManager(null);
    setAskChat(null);
    const doc = document as Document & { startViewTransition?: (update: () => void) => unknown };
    if (id === activeTab || !doc.startViewTransition || !canViewTransition() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setActiveTab(id);
      return;
    }
    doc.startViewTransition(() => flushSync(() => setActiveTab(id)));
  };

  // The week being played's bracket games open their live matchup, where they are
  const bracketLive = isCurrentSeason && liveWeek !== null && liveWeek > (leagueData?.lastScoredWeek ?? 0)
    ? {
        week: liveWeek,
        teams: liveTeamOdds?.week === liveWeek ? liveTeamOdds.teams : null,
        open: setBracketTeam,
      }
    : null;

  const bracketGame = bracketTeam !== null && liveTeamOdds ? liveTeamOdds.odds.find((o) => o.a.rosterId === bracketTeam || o.b.rosterId === bracketTeam) : undefined;
  const bracketGameDialog = bracketGame && leagueData && liveTeamOdds ? (
    <LiveMatchupDialog leagueData={leagueData} live={liveTeamOdds.live} m={bracketGame} model={liveTeamOdds.models.get(bracketGame.matchupId)} names={liveTeamOdds.names} onClose={closeBracketGame} />
  ) : null;

  // "How accurate are these odds?" links (components/OddsAccuracy.tsx): to the Playoffs tab, that card open
  const switchTabRef = useRef(switchTab);
  useEffect(() => {
    switchTabRef.current = switchTab;
  });
  useEffect(() => {
    const open = () => {
      switchTabRef.current('postseason');
      setAccuracyFocus((f) => f + 1);
    };
    // Season in Review's link to a manager's Decisions (detail: their user ID)
    const openDecisions = (e: Event) => {
      const userId = (e as CustomEvent<string>).detail;
      if (!userId) return;
      switchTabRef.current('history');
      setHistoryManager(userId);
      setDecisionsFocus((f) => f + 1);
    };
    window.addEventListener(OPEN_ACCURACY_EVENT, open);
    window.addEventListener(OPEN_DECISIONS_EVENT, openDecisions);
    return () => {
      window.removeEventListener(OPEN_ACCURACY_EVENT, open);
      window.removeEventListener(OPEN_DECISIONS_EVENT, openDecisions);
    };
  }, []);

  // The logo and name: back to Overview for the current season, at the top
  const goHome = () => {
    switchTab('overview');
    const current = availableSeasons[0];
    if (current) changeSeason(current);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navRef = useRef<HTMLElement | null>(null);
  // On phones the tab row scrolls sideways: a soft fade on each side that has more tabs
  const [tabFade, setTabFade] = useState({ left: false, right: false });
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const read = () => {
      const left = nav.scrollLeft > 2;
      const right = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2;
      setTabFade((f) => (f.left === left && f.right === right ? f : { left, right }));
    };
    read();
    nav.addEventListener('scroll', read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(nav);
    return () => {
      nav.removeEventListener('scroll', read);
      ro.disconnect();
    };
  }, []);
  const tabsScrolled = useRef<string | null>(null);
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !active) return;
    // Only the tab row scrolls, never the page: the active tab to the middle
    const left = nav.scrollLeft + active.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - active.offsetWidth) / 2;
    // Straight there when the page opens; gliding when you switch tabs
    nav.scrollTo({ left, behavior: tabsScrolled.current === activeTab ? 'auto' : tabsScrolled.current ? 'smooth' : 'auto' });
    tabsScrolled.current = activeTab;
    // Again once the tabs first draw, and once Ask joins them
  }, [activeTab, loading, askEnabled]);

  const fromHistory = useRef(false);
  const urlSynced = useRef(false);
  useEffect(() => {
    if (!leagueData || loading) return;
    const current = availableSeasons[0] ?? leagueData.league.season;
    const search = urlSearchFor(activeTab, selectedSeason || leagueData.league.season, current, historyManager, askChat);
    if (search !== window.location.search) {
      const url = `${window.location.pathname}${search}${window.location.hash}`;
      // Keeping the entry's state: an open dialog's marker lives there (hooks/useBackToClose.ts). A new
      // chat getting its id replaces its "new" entry, so back goes to the list, not an empty chat
      if (fromHistory.current || !urlSynced.current || replaceChatUrl.current) window.history.replaceState(window.history.state, '', url);
      else window.history.pushState(null, '', url);
    }
    fromHistory.current = false;
    replaceChatUrl.current = false;
    urlSynced.current = true;
  }, [activeTab, selectedSeason, leagueData, availableSeasons, loading, historyManager, askChat]);

  useEffect(() => {
    const onPop = () => {
      // A back press that closes a matchup's lineups, not a change of view
      if (backToCloseActive()) return;
      // Where this view was scrolled, once it's back
      restoreScroll(savedScroll());
      const { tab, season } = readUrlState(window.location.search);
      fromHistory.current = true;
      setActiveTab(tab ?? 'overview');
      setHistoryManager(readManager(window.location.search));
      setAskChat(readChat(window.location.search));
      // A link to one game (an Ask answer's): Weekly Matchups opens it, as a shared link does
      const game = readLinkTarget(window.location.search);
      if (game) setLinkTarget(game);
      // A manager's Decisions mounts only when scrolled to: a link to it opens it, as Season in Review's does
      if (window.location.hash === '#decisions' && readManager(window.location.search)) setDecisionsFocus((f) => f + 1);
      // A link to a section (an Ask answer's "What each team needs"): there once the tab has drawn it
      scrollToHash();
      const target = season ?? availableSeasons[0];
      if (target) changeSeason(target);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [availableSeasons, changeSeason]);

  const tabs = [
    // Most-checked in season first; the draft is reference material, so last
    { id: 'overview', name: 'Overview', icon: '📊' },
    { id: 'live', name: 'Live', icon: '🔴' },
    { id: 'postseason', name: 'Playoffs', icon: '🏆' },
    { id: 'stats', name: 'Stats', icon: '📈' },
    { id: 'rosters', name: 'Rosters', icon: '🧩' },
    { id: 'draft', name: 'Draft', icon: '📋' },
    { id: 'history', name: 'History', icon: '🏛️' },
    // Questions about any season: last, apart from the stats tabs
    ...(askEnabled ? [{ id: 'ask', name: 'Ask', icon: '💬' }] : []),
  ]
    .filter((tab) => tab.id !== 'live' || isCurrentSeason)
    .filter((tab) => !isLegacySeason || tab.id === 'overview' || tab.id === 'history' || tab.id === 'ask');
  const tabIds = tabs.map((t) => t.id).join();

  // What search finds besides players and managers: the tabs this season has, and their cards
  const searchPages = useMemo<SitePage[]>(() => {
    const names = new Map(tabs.map((t) => [t.id, t.name]));
    const tabAliases: Record<string, string[]> = {
      overview: ['home', 'standings', 'matchups'],
      live: ['scores', 'now', 'this week'],
      postseason: ['postseason', 'bracket', 'odds'],
      stats: ['charts', 'numbers'],
      rosters: ['teams', 'trades', 'waivers'],
      draft: ['picks', 'auction'],
      history: ['all time', 'records', 'past seasons'],
      ask: ['chat', 'question', 'ai'],
    };
    return [
      ...tabs.map((t) => ({ tab: t.id, name: t.name, icon: t.icon, aliases: tabAliases[t.id], sub: 'Tab' })),
      ...SITE_SECTIONS.filter((s) => names.has(s.tab)).map((s) => ({ ...s, sub: `${names.get(s.tab)} tab` })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabIds]);
  // A tab or card from search: the tab, then the card once it's on the page (it may still be loading)
  const openPage = (page: SitePage) => {
    if (page.tab !== activeTab || historyManager || askChat) switchTab(page.tab);
    if (!page.section) {
      window.scrollTo({ top: 0 });
      return;
    }
    const want = page.section.toLowerCase();
    // Its title, or a title that ends with it (live cards lead with the week: "Week 14 Matchups")
    const fits = (title: string | null | undefined) => {
      const t = title?.trim().toLowerCase();
      return !!t && (t === want || t.endsWith(` ${want}`));
    };
    let tries = 0;
    const find = () => {
      const card = [...document.querySelectorAll<HTMLElement>('main h2, main [data-search]')]
        .filter((el) => !el.closest('[role="dialog"]'))
        .map((el) => (el.matches('h2') ? { box: el.closest<HTMLElement>('.section-card') ?? el, title: el.textContent } : { box: el, title: el.dataset.search }))
        .find(({ box, title }) => fits(title) || fits(box.dataset.jump))?.box;
      if (card) {
        scrollBelowPinned(card);
        // Again once cards above it have loaded and pushed it down
        window.setTimeout(() => scrollBelowPinned(card), 700);
      } else if (tries++ < 40) window.setTimeout(find, 125);
      // Not this season (or not yet): the tab's top
      else window.scrollTo({ top: 0 });
    };
    window.setTimeout(find, 50);
  };
  const popularPages = useMemo(
    () => ['Playoff Odds', 'Weekly Matchups', 'Trade Analyzer', 'Waiver Finder', 'Champions', 'Record Book', 'Live Matchups'].map((n) => searchPages.find((p) => p.name === n)).filter((p): p is SitePage => !!p),
    [searchPages]
  );
  // A manager's "@username" anywhere opens their page in History (false if they're not in this season)
  const openManager = useCallback(
    (username: string) => {
      const user = leagueData?.users.find((u) => u.username === username || u.display_name === username);
      if (!user) return false;
      switchTab('history');
      setHistoryManager(user.user_id);
      window.scrollTo({ top: 0 });
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [leagueData, activeTab]
  );

  // The browser tab: "Stats · Tangy Football", with the season when it isn't the current one
  const shownSeason = selectedSeason || leagueData?.league.season || '';
  usePageTitleBase([tabs.find((t) => t.id === activeTab)?.name, shownSeason && shownSeason !== availableSeasons[0] ? shownSeason : null]);

  // A tab that doesn't apply to this season (a link, or a season switch) falls back to Overview
  useEffect(() => {
    // An Ask link waits until the site knows whether Ask is on
    if (activeTab === 'ask' && askEnabled === null) return;
    if (leagueData && !loading && !tabIds.split(',').includes(activeTab)) setActiveTab('overview');
  }, [leagueData, loading, tabIds, activeTab, askEnabled]);

  // "You": the manager picked once on this device, and their roster in the season shown
  const managerOptions = useMemo(() => {
    if (!leagueData) return [];
    const firstNames = new Map(Object.entries(MANAGER_FIRST_NAMES).map(([k, v]) => [k.toLowerCase(), v]));
    return leagueData.rosters
      .filter((r) => r.owner_id)
      .map((r) => {
        const u = leagueData.userMap[r.owner_id];
        const name = u?.display_name || u?.username || 'Unknown';
        return { userId: r.owner_id, label: firstNames.get(name.toLowerCase()) ?? name };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [leagueData]);
  const myTeam = useMemo(() => {
    // Seasons before Sleeper have no rosters
    const rosterId = isLegacySeason ? null : leagueData?.rosters.find((r) => r.owner_id === myUserId)?.roster_id ?? null;
    return {
      userId: myUserId,
      rosterId,
      username: rosterId !== null && leagueData ? getTeamName(rosterId, leagueData).username : null,
      setUserId: (id: string | null) => {
        saveMyTeam(id);
        setMyUserId(id);
      },
    };
  }, [myUserId, leagueData, isLegacySeason]);

  if (loading && !leagueData) {
    return <LoadingSpinner fullScreen message="Loading league data..." />;
  }

  if (error && !leagueData) {
    return (
      <div className="min-h-screen bg-[var(--background)] flex items-center justify-center">
        <div className="bg-[var(--surface-elevated)] border border-[var(--danger-text)]/40 rounded-lg p-8 max-w-md">
          <h2 className="text-[var(--danger-text)] text-xl font-bold mb-2">Error</h2>
          <p className="text-[var(--muted)]">{error}</p>
          <button
            type="button"
            onClick={() => fetchData()}
            className="mt-4 rounded-md border border-[var(--border)] px-3 py-1.5 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--hover)]"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const sleeperSeasons = availableSeasons.length
    ? availableSeasons
    : leagueData?.league?.season
      ? [leagueData.league.season]
      : [];
  const seasonOptions = [...sleeperSeasons, ...legacySeasons.filter((s) => !sleeperSeasons.includes(s))];

  // Overview's standings and the week's matchups (their order depends on the season: see below)
  const overviewStandings = (
    <ErrorBoundary>
      <section>
        <OverviewPlayoffRace
          withOdds={isCurrentSeason}
          leagueData={leagueData}
          divisions={divisions}
          wildCard={wildCard}
          standings={teamStats}
          playoffTeams={leagueSettings?.playoffTeams ?? teamStats.length}
          divisionAvatars={leagueData?.divisionAvatars}
          divisionTiebreak={divisionTiebreak}
          final={!regularSeasonInProgress}
          seeded={regularSeasonInProgress ? null : finalSeeds}
        />
      </section>
    </ErrorBoundary>
  );
  const overviewMatchups = (
    <ErrorBoundary>
      <section>
        <WeeklyMatchups
          linkTarget={linkTarget}
          matchups={matchups}
          lastScoredWeek={leagueData?.lastScoredWeek}
          leagueData={leagueData}
          live={
            isCurrentSeason && leagueData && leagueSettings && liveWeek !== null
              ? { week: liveWeek, regularSeasonEnd: leagueSettings.regularSeasonEnd, lastWeek: leagueSettings.lastPlayoffWeek, playoffTeams: leagueSettings.playoffTeams, hasDivisions: leagueSettings.divisions > 0 }
              : null
          }
        />
      </section>
    </ErrorBoundary>
  );

  return (
    <div className={`${activeTab === 'ask' ? '' : 'min-h-screen'} bg-[var(--background)] text-[var(--foreground)]`}>
      <Chalkboard />
      {/* Header */}
      <header className="site-header relative bg-[var(--surface-elevated)] shadow-md border-b border-[var(--border)] md:sticky md:top-0 z-40">
        {/* On Ask, phones get a slimmer header (no team picker), so the chat has the room */}
        <div className={`relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 ${activeTab === 'ask' ? 'pt-2 pb-0 md:pt-4 md:pb-2' : 'pt-4 pb-2'}`}>
          {/* Refresh and settings on the left, search on the right: the title stays centered between them */}
          <div className={`absolute left-4 flex items-center gap-1 sm:left-6 sm:gap-2 lg:left-8 ${activeTab === 'ask' ? 'top-2 md:top-4' : 'top-4'}`}>
            <RefreshButton onRefresh={refreshAll} />
            <SettingsMenu />
          </div>
          <div className={`absolute right-4 sm:right-6 lg:right-8 ${activeTab === 'ask' ? 'top-2 md:top-4' : 'top-4'}`}>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground)] shadow-sm transition hover:bg-[var(--hover)]"
              aria-label="Search"
              aria-haspopup="dialog"
              title="Search (/ or ⌘K)"
            >
              <SearchIcon />
            </button>
          </div>
          {/* Room for the buttons on either side, so the title stays centered (phones leave out the league's photo to fit it).
              On phones the title is as tall as the buttons, so the pickers below start under them instead of beside them */}
          <div className="text-center">
            <div className="flex min-h-10 items-center justify-center px-[5.5rem] sm:block sm:min-h-0 sm:px-0">
              <HomeLink onHome={goHome}>
              {leagueData?.league?.avatar && (
                <Image
                  src={`https://sleepercdn.com/avatars/${leagueData.league.avatar}`}
                  alt=""
                  width={44}
                  height={44}
                  className="rounded-full max-sm:hidden"
                />
              )}
              <h1 className={`font-bold tracking-tight text-[var(--foreground)] text-xl sm:text-3xl`}>
                {leagueData?.league?.name || 'Fantasy Football'}
              </h1>
              </HomeLink>
            </div>
            {/* On phones one row: the year speaks for itself, so its label is for screen readers only there */}
            <div className={`mt-2 sm:mt-1 items-center justify-center gap-x-2 gap-y-2 text-sm text-[var(--muted)] sm:flex-wrap sm:gap-x-4 sm:text-base ${activeTab === 'ask' ? 'hidden md:flex' : 'flex'}`}>
              {/* Ask covers every season: no season to pick there */}
              {activeTab !== 'ask' && (
                <>
                  <span className="sr-only sm:not-sr-only">Season</span>
                  <select
                    aria-label="Season"
                    value={selectedSeason || leagueData?.league?.season || ''}
                    onChange={handleSeasonChange}
                    className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-sm text-[var(--foreground)] shadow-sm focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                  >
                    {seasonOptions.map((season) => (
                      <option key={season} value={season}>
                        {season}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <label className="flex items-center gap-2">
                <span>You</span>
                <select
                  value={myUserId ?? ''}
                  onChange={(e) => myTeam.setUserId(e.target.value || null)}
                  title="Highlights your team everywhere and starts the trade and waiver tools on it. Saved on this device."
                  className="max-w-[10rem] rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--foreground)] shadow-sm focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                >
                  <option value="">Pick your team</option>
                  {managerOptions.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {/* Always takes its space, so picking a team doesn't shift the row */}
                <button
                  type="button"
                  onClick={() => myTeam.setUserId(null)}
                  aria-label="Clear your team"
                  title="Clear your team (stop highlighting it on this device)"
                  aria-hidden={!myUserId}
                  tabIndex={myUserId ? 0 : -1}
                  className={`-ml-1 flex h-7 w-7 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)] ${myUserId ? '' : 'invisible'}`}
                >
                  ✕
                </button>
              </label>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="border-b border-[var(--border)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            {/* Tabs: pills, centered; a row that scrolls sideways on phones */}
            <nav
              ref={navRef}
              className={`flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${activeTab === 'ask' ? 'py-2 md:py-3' : 'py-3'}`}
              style={
                tabFade.left || tabFade.right
                  ? { maskImage: `linear-gradient(to right, ${tabFade.left ? 'transparent, #000 2rem' : '#000'}, ${tabFade.right ? '#000 calc(100% - 2rem), transparent' : '#000'})` }
                  : undefined
              }
              aria-label="Tabs"
            >
              <div className="tab-pills mx-auto flex gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => switchTab(tab.id)}
                    aria-current={activeTab === tab.id ? 'page' : undefined}
                    className={`${
                      activeTab === tab.id
                        ? 'bg-[var(--info-bg)] text-[var(--info-text)] shadow-sm'
                        : 'text-[var(--muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]'
                    } whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium transition-colors lg:px-3.5`}
                  >
                    <span className="mr-1.5 sm:hidden lg:inline">{tab.icon}</span>
                    {tab.name}
                  </button>
                ))}
              </div>
            </nav>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <MyTeamContext.Provider value={myTeam}>
      <ManagerLinkContext.Provider value={openManager}>
      <PlayerLinkContext.Provider value={setOpenPlayer}>
      <GameLinkContext.Provider value={openGame}>
      <main className={`relative z-[1] max-w-7xl mx-auto px-2 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8 ${activeTab === 'ask' ? 'pb-0 sm:pb-0' : askEnabled ? 'pb-20 sm:pb-20' : ''}`}>
        {loading ? (
          <div className="flex flex-col items-center py-24 text-[var(--muted)]">
            <FootballSpinner size="sm" />
            <p className="mt-4">Loading the {selectedSeason} season...</p>
          </div>
        ) : error ? (
          <div className="mx-auto max-w-md rounded-lg border border-[var(--danger-text)]/40 bg-[var(--surface-elevated)] p-6">
            <p className="text-[var(--muted)]">Couldn&apos;t load the {selectedSeason} season: {error}</p>
            <button
              type="button"
              onClick={() => fetchData(selectedSeason || undefined)}
              className="mt-4 rounded-md border border-[var(--border)] px-3 py-1.5 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--hover)]"
            >
              Try again
            </button>
          </div>
        ) : (
        <div key={activeTab} className={fadeTabs ? 'tab-fade space-y-8' : 'space-y-8'}>
        {/* Links to the tab's sections (it finds them itself, and shows on tabs with three or more) */}
        {activeTab !== 'ask' && <JumpBar />}
        {/* Overview Tab */}
        {activeTab === 'overview' && isLegacySeason && (
          <ErrorBoundary>
            <section>
              <LegacySeasonOverview season={selectedSeason} />
            </section>
          </ErrorBoundary>
        )}
        {activeTab === 'overview' && !isLegacySeason && (
          <>
            {leagueData && (
              <ErrorBoundary>
                <ChampionBanner leagueData={leagueData} />
              </ErrorBoundary>
            )}
            {/* The season over: each manager's season in a page (not while the playoffs decide the finish) */}
            {!regularSeasonInProgress && leagueData && leagueSettings && (leagueData.league.status === 'complete' || !isCurrentSeason) && leagueData.lastScoredWeek >= leagueSettings.regularSeasonEnd && (
              <ErrorBoundary>
                <section>
                  <SeasonReview
                    season={selectedSeason || leagueData.league.season}
                    leagueData={leagueData}
                    teamStats={teamStats}
                    playEveryone={playEveryoneData}
                    matchups={matchups}
                    regularSeasonEnd={leagueSettings.regularSeasonEnd}
                  />
                </section>
              </ErrorBoundary>
            )}
            {leagueData && leagueSettings && <DataThrough leagueData={leagueData} regularSeasonEnd={leagueSettings.regularSeasonEnd} />}
            {/* In season the week's matchups come first (your matchup leads them); after it the brackets, then the final standings */}
            {regularSeasonInProgress ? (
              <>
                {overviewMatchups}
                {overviewStandings}
              </>
            ) : (
              <>
                <ErrorBoundary>
                  <section>
                    <PlayoffBracket brackets={postseasonBrackets} leagueData={leagueData} live={bracketLive} />
                  </section>
                </ErrorBoundary>
                {leagueSettings?.hasToiletBowl && (
                  <ErrorBoundary>
                    <section>
                      <ToiletBowlBracket brackets={postseasonBrackets} leagueData={leagueData} live={bracketLive} />
                    </section>
                  </ErrorBoundary>
                )}
                {overviewStandings}
                {overviewMatchups}
              </>
            )}
            {regularSeasonInProgress && leagueData && (
              <ErrorBoundary>
                <section>
                  <PowerRankings season={leagueData.league.season} teamStats={teamStats} />
                </section>
              </ErrorBoundary>
            )}
          </>
        )}

        {/* Live Tab */}
        {activeTab === 'live' && isCurrentSeason && leagueData && leagueSettings && (
          <ErrorBoundary>
            <section>
              <LiveTab
                leagueData={leagueData}
                regularSeasonEnd={leagueSettings.regularSeasonEnd}
                lastWeek={leagueSettings.lastPlayoffWeek}
                playoffTeams={leagueSettings.playoffTeams}
                hasDivisions={leagueSettings.divisions > 0}
              />
            </section>
          </ErrorBoundary>
        )}

        {/* Draft Tab */}
        {activeTab === 'draft' && (selectedSeason || leagueData?.league?.season) && (
          <ErrorBoundary>
            <section>
              <DraftBoard
                season={selectedSeason || leagueData!.league.season}
                leagueData={leagueData}
              />
            </section>
          </ErrorBoundary>
        )}

        {/* Postseason Tab */}
        {activeTab === 'postseason' && (
          <>
            {regularSeasonInProgress ? (
              <ErrorBoundary>
                <section>
                  <PlayoffPicture teamStats={teamStats} />
                </section>
              </ErrorBoundary>
            ) : (
              <>
                {leagueData && (
                  <ErrorBoundary>
                    <ChampionBanner leagueData={leagueData} />
                  </ErrorBoundary>
                )}
                {/* The playoffs being played: this week's games live, then who wins it all */}
                {playoffWeekNow && leagueData && leagueSettings && (
                  <ErrorBoundary>
                    <section>
                      <SectionCard
                        id="this-week"
                        title={`Week ${playoffWeekNow.week}: ${playoffWeekNow.roundName.winners ?? 'Playoffs'}`}
                        subtitle="Live scores and win odds, and what each game decides. Tap a game for its lineups."
                        gradientType="info"
                        jumpLabel="This week"
                      >
                        <LiveTab
                          compact
                          leagueData={leagueData}
                          regularSeasonEnd={leagueSettings.regularSeasonEnd}
                          lastWeek={leagueSettings.lastPlayoffWeek}
                          playoffTeams={leagueSettings.playoffTeams}
                          hasDivisions={leagueSettings.divisions > 0}
                        />
                      </SectionCard>
                    </section>
                  </ErrorBoundary>
                )}
                {isCurrentSeason && leagueData && (
                  <ErrorBoundary>
                    <section>
                      <PlayoffOddsCard leagueData={leagueData} />
                    </section>
                  </ErrorBoundary>
                )}
                <ErrorBoundary>
                  <section>
                    <PlayoffBracket brackets={postseasonBrackets} leagueData={leagueData} live={bracketLive} />
                  </section>
                </ErrorBoundary>
              </>
            )}
            {!regularSeasonInProgress && leagueSettings?.hasToiletBowl && (
              <ErrorBoundary>
                <section>
                  <ToiletBowlBracket brackets={postseasonBrackets} leagueData={leagueData} live={bracketLive} />
                </section>
              </ErrorBoundary>
            )}
            {!regularSeasonInProgress && leagueData && !isLegacySeason && (
              <ErrorBoundary>
                <section>
                  <SeasonOddsChart season={selectedSeason || leagueData.league.season} teamStats={teamStats} current={isCurrentSeason} />
                </section>
              </ErrorBoundary>
            )}
            {/* The final regular-season week as it was played, while this season's playoffs are on */}
            {!regularSeasonInProgress && isCurrentSeason && leagueData && !isLegacySeason && (
              <ErrorBoundary>
                <section>
                  <PlayoffFlowChart
                    season={leagueData.league.season}
                    teamStats={teamStats}
                    expectedWeek={leagueData.league.status !== 'complete' && leagueSettings ? leagueSettings.regularSeasonEnd : undefined}
                  />
                </section>
              </ErrorBoundary>
            )}
            {leagueData && !isLegacySeason && (
              <ErrorBoundary>
                <section>
                  <OddsAccuracy focus={accuracyFocus} />
                </section>
              </ErrorBoundary>
            )}
          </>
        )}

        {/* Stats Tab: weekly scores and ranks, trends through the season, and luck */}
        {activeTab === 'stats' && (
          <>
            <ErrorBoundary>
              <section>
                <WeeklyScores teams={teamStats} maxWeek={regularSeasonWeekCap} matchups={matchups} />
              </section>
            </ErrorBoundary>
            <ErrorBoundary>
              <section>
                <WeeklyRankingsHeatmap rankingsData={weeklyRankings} teams={teamStats} maxWeek={regularSeasonWeekCap} matchups={matchups} />
              </section>
            </ErrorBoundary>
            {regularSeasonWeekCap !== undefined && (
              <ErrorBoundary>
                <section>
                  <ScoreDistribution teams={teamStats} maxWeek={regularSeasonWeekCap} />
                </section>
              </ErrorBoundary>
            )}
            <ErrorBoundary>
              <section>
                <TrendsOverTime
                  standingsData={standingsOverTime}
                  cumulativeData={cumulativeScores}
                  differenceData={differenceFromMedian}
                  teams={teamStats}
                  maxWeek={regularSeasonWeekCap}
                  season={leagueData && !isLegacySeason ? selectedSeason || leagueData.league.season : undefined}
                  complete={!regularSeasonInProgress}
                />
              </section>
            </ErrorBoundary>
            {regularSeasonWeekCap !== undefined ? (
              <ErrorBoundary>
                <section>
                  <LuckCard teams={teamStats} playEveryone={playEveryoneData} matchups={matchups} maxWeek={regularSeasonWeekCap} schedules={scheduleLuckSimulation} />
                </section>
              </ErrorBoundary>
            ) : (
              <ErrorBoundary>
                <section>
                  <ScheduleLuckDistribution data={scheduleLuckSimulation} />
                </section>
              </ErrorBoundary>
            )}
          </>
        )}

        {/* Rosters Tab: lineups, players and pickups (Sleeper seasons) */}
        {activeTab === 'rosters' && leagueData && (
          <RostersTab
            season={selectedSeason || leagueData.league.season}
            teamStats={teamStats}
            rosterPositions={leagueData.league.roster_positions ?? []}
            complete={leagueData.league.status === 'complete'}
            tools={showTradeTools ? <TradesTab teamStats={teamStats} /> : null}
          />
        )}

        {/* History Tab: every season, whichever one is selected */}
        {activeTab === 'ask' && askEnabled && (
          <ErrorBoundary>
            <section>
              <AskTab
                chatId={askChat}
                onChat={(id, replace) => {
                  replaceChatUrl.current = !!replace;
                  setAskChat(id);
                  if (!replace) window.scrollTo({ top: 0 });
                }}
              />
            </section>
          </ErrorBoundary>
        )}
        {activeTab === 'history' && (
          <ErrorBoundary>
            <section>
              <HistoryTab manager={historyManager} onManager={setHistoryManager} decisionsFocus={decisionsFocus} />
            </section>
          </ErrorBoundary>
        )}

        </div>
        )}
      </main>
      {askEnabled && activeTab !== 'ask' && (
        <AskButton
          onOpen={() => {
            switchTab('ask');
            // The Ask tab reopens a chat you were in lately, or starts a new one
            setAskChat(null);
            window.scrollTo({ top: 0 });
          }}
        />
      )}
      {openPlayer && <PlayerSheet key={openPlayer} playerId={openPlayer} onClose={closePlayer} />}
      {gameLineups.dialog}
      {bracketGameDialog}
      {searchOpen && (
        <SearchDialog
          onClose={closeSearch}
          indexUrl="/api/search"
          pages={searchPages}
          popular={popularPages}
          seasons={seasonOptions}
          onPlayer={setOpenPlayer}
          onManager={(userId) => {
            switchTab('history');
            setHistoryManager(userId);
            window.scrollTo({ top: 0 });
          }}
          onPage={openPage}
          onSeason={changeSeason}
          onAsk={
            askEnabled
              ? (question) => {
                  try {
                    sessionStorage.setItem(ASK_DRAFT_KEY, question);
                  } catch {
                    // Private browsing: the chat opens empty
                  }
                  switchTab('ask');
                  setAskChat('new');
                  window.dispatchEvent(new CustomEvent(ASK_DRAFT_EVENT, { detail: question }));
                  window.scrollTo({ top: 0 });
                }
              : undefined
          }
        />
      )}
      </GameLinkContext.Provider>
      </PlayerLinkContext.Provider>
      </ManagerLinkContext.Provider>
      </MyTeamContext.Provider>

      {/* Footer (not on Ask, which fills the screen) */}
      <footer className={`relative z-[1] bg-[var(--surface-elevated)] border-t border-[var(--border)] mt-12 ${activeTab === 'ask' ? 'hidden' : ''}`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 text-center text-[var(--muted)] text-sm">
          <p>
            Data from{' '}
            <a
              href="https://sleeper.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--accent)] hover:opacity-80 underline"
            >
              Sleeper
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
