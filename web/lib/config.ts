/**
 * Application configuration with environment variable support
 */

/**
 * Sleeper API configuration
 */
export const SLEEPER_CONFIG = {
  /**
   * Any season of the league (NEXT_PUBLIC_LEAGUE_ID overrides it): the site follows Sleeper's
   * renewals from here to the newest season on its own (lib/currentLeague.ts), so a new season needs
   * no change. Server code asks currentLeagueId(), not this.
   */
  leagueId: process.env.NEXT_PUBLIC_LEAGUE_ID || '1323741311471194112',

  /**
   * Base URL for Sleeper API
   */
  baseUrl: 'https://api.sleeper.app/v1',

  /**
   * Maximum number of weeks to fetch (regular season)
   */
  maxWeeks: 18,
} as const;

/**
 * The league's own rules that Sleeper doesn't have (the commissioner sets the bracket by them)
 */
export const LEAGUE_RULES = {
  /**
   * From this season on, a tie on record for a division goes to division record, then points for
   * (Sleeper goes straight to points for). Wild cards still go to points for. null turns it off.
   */
  divisionRecordTiebreakFrom: 2026 as number | null,
};

/** How ties on record are broken: the league's own rules, or Sleeper's (points for for every tie) */
export type Tiebreak = 'league' | 'points';

/** Whether a season breaks division ties by division record (LEAGUE_RULES) */
export const divisionRecordTiebreak = (season: string | number | undefined): boolean =>
  LEAGUE_RULES.divisionRecordTiebreakFrom !== null && Number(season) >= LEAGUE_RULES.divisionRecordTiebreakFrom;

/**
 * Application metadata
 */
export const APP_CONFIG = {
  name: 'Tangy Football',
  description: 'Advanced fantasy football analytics and insights powered by Sleeper',
  author: 'Fantasy Football Analytics',
} as const;

/**
 * Cache tag on everything in the 5-minute tier (CACHE_CONFIG.leagueData: the league, users,
 * rosters, brackets) and on the builds made from it (playoff odds, trade data). The header's
 * refresh button (POST /api/refresh) expires it, so the next requests go to Sleeper.
 */
export const FRESH_TAG = 'sleeper-fresh';

/** fetch options for a revalidate time: the 5-minute tier also carries FRESH_TAG */
export const cacheFor = (revalidate: number) => ({
  next: revalidate === CACHE_CONFIG.leagueData ? { revalidate, tags: [FRESH_TAG] } : { revalidate },
});

/**
 * Cache configuration (in seconds — Next.js `revalidate` durations)
 */
export const CACHE_CONFIG = {
  /**
   * Default cache duration for player data (24 hours)
   */
  playerData: 24 * 60 * 60,

  /**
   * League data revalidation (5 minutes)
   */
  leagueData: 300,

  /**
   * Completed week matchups (1 day)
   */
  completedWeek: 86400,

  /**
   * Current week matchups (no cache - real-time)
   */
  currentWeek: 0,

  /**
   * Live draft data for an in-progress season (1 hour). The cache key also
   * includes the last scored week, so a newly scored week shows up right away;
   * this only bounds how long mid-week stat corrections take to appear.
   */
  draftData: 3600,

  /**
   * Live tab: current-week league and matchup data (30 seconds). Shared by
   * everyone viewing, so polling clients don't multiply Sleeper requests.
   */
  liveData: 30,

  /**
   * Playoff odds (30 minutes). Also keyed on the last scored week, so a newly
   * scored week shows up right away; this bounds how long roster moves take to
   * reach the projections.
   */
  playoffOdds: 1800,

  /**
   * Trade analyzer inputs (10 minutes, and rebuilt as soon as a new week is
   * scored): rosters and projections, so completed trades and pickups show up.
   */
  tradeData: 600,

  /**
   * FantasyCalc redraft values (6 hours); they move with the trade market daily.
   */
  marketValues: 6 * 60 * 60,

  /**
   * Trade history for the season in progress (1 hour, and rebuilt as soon as a
   * new week is scored or a trade completes).
   */
  tradeHistory: 3600,

  /**
   * Week-by-week odds history (1 hour; rebuilt as soon as a new week is scored)
   */
  oddsHistory: 3600,

  /**
   * Season insights: lineups, projections and waiver moves (1 hour; rebuilt as soon as a
   * new week is scored)
   */
  seasonInsights: 3600,
} as const;
