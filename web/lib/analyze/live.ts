/**
 * Live (in-progress week) views: play-all at the current scores and standings
 * as if the week ended now.
 */

import type { DivisionStanding, LeagueData, SleeperMatchup, TeamStats, WeeklyPlayAllRecord, WildCardStanding } from '../types';
import { calculateTeamStats, rankTeams } from './teamStats';
import { calculateDivisionStandings, calculateWildCardStandings } from './playoffs';
import { calculateWeeklyPlayAll } from './playEveryone';
import type { StatLine } from './statLine';
import { normalCdf, weeklyWinProbability } from './trade';
import remainingPointsTables from './remainingPoints.json';

/** Response of /api/live */
export interface LiveWeekData {
  season: string;
  /** Sleeper's current week */
  week: number;
  lastScoredWeek: number;
  playoffWeekStart: number;
  matchups: SleeperMatchup[];
  /** This week's projection and NFL team for each player in the matchups (missing if projections are unavailable) */
  projections?: Record<string, LiveProjection>;
  /** Each NFL team's game this week, by Sleeper team code (missing if the scoreboard is unavailable) */
  games?: Record<string, LiveGame>;
  /** Points each defense has allowed so far, for those whose games have started */
  allowed?: Record<string, number>;
  /** Each rostered player's box score so far */
  stats?: Record<string, StatLine>;
  /** The league's points-allowed brackets (pts_allow_0, pts_allow_1_6, ...) and their points */
  allowedScoring?: Record<string, number>;
  fetchedAt: string;
}

/** Response of /api/live/scores: the fast-changing part, polled during games */
export interface LiveScoresData {
  week: number;
  matchups: SleeperMatchup[];
  games?: Record<string, LiveGame>;
  allowed?: Record<string, number>;
  stats?: Record<string, StatLine>;
  fetchedAt: string;
}

export interface LiveProjection {
  /** Projected half-PPR points, already zero for players ruled out and cut for doubtful ones */
  points: number;
  /** Sleeper's projection as it is, for showing: a player ruled out during his game keeps it */
  original?: number;
  /** Spread of the player's weekly scores, as a share of his projection (see playerSpreadRatio) */
  spreadRatio: number;
  team: string | null;
  name: string;
  position: string;
  injury: string | null;
  /**
   * Defenses: the projection split in two, since points allowed are scored in brackets
   * (see defenseExpected): the points it's projected to allow, and its projected points
   * from everything else (sacks, takeaways, touchdowns)
   */
  defense?: { allowed: number; other: number };
}

export interface LiveGame {
  state: 'pre' | 'in' | 'post';
  /** ESPN's game ID, for its play-by-play (the live replay's play text) */
  espnId?: string;
  /** Share of a regulation game still to play, 0-1, plus the expected overtime */
  remaining: number;
  /** How the game stands, e.g. "Q3 5:21", "Final", "Sun 1:00 PM" */
  label: string;
  /** Kickoff (ms since epoch) */
  kickoff?: number;
  /** This team's opponent and whether it's at home */
  opponent?: string;
  home?: boolean;
  /** This team's score and its opponent's (once the game starts) */
  score?: number;
  opponentScore?: number;
  /** While the game is on and a team has the ball: the drive, from this team's side */
  drive?: Drive;
}

/** Where the ball is, from one team's side */
export interface Drive {
  /** This team has the ball */
  offense: boolean;
  /** Down and distance, e.g. "2nd & 1" or "1st & Goal"; null between plays (kickoffs, timeouts) */
  downDistance: string | null;
  /** The spot, e.g. "IND 42" or "50" */
  spot: string;
  /** Yards from this team's own goal line to the ball, 0-100 (for a field bar) */
  fromOwnGoal: number;
}

const ORDINAL = ['', '1st', '2nd', '3rd', '4th'];

/**
 * The drive from one team's side, from ESPN's game situation: yardLine counts from the home
 * team's goal line, possession is the team ID with the ball. Null without a team on offense.
 */
export function driveFor(
  situation: { down?: number; distance?: number; yardLine?: number; possession?: string | null } | undefined,
  team: { id: string; code: string; home: boolean },
  opponent: { id: string; code: string }
): Drive | null {
  if (!situation?.possession || situation.yardLine === undefined || situation.yardLine < 0 || situation.yardLine > 100) return null;
  if (situation.possession !== team.id && situation.possession !== opponent.id) return null;
  const y = situation.yardLine;
  const [homeCode, awayCode] = team.home ? [team.code, opponent.code] : [opponent.code, team.code];
  const spot = y === 50 ? '50' : y < 50 ? `${homeCode} ${y}` : `${awayCode} ${100 - y}`;
  const fromOwnGoal = team.home ? y : 100 - y;
  const offense = situation.possession === team.id;
  // Yards the offense has to the goal line: "& Goal" when the line to gain is the goal line
  const offenseHome = offense ? team.home : !team.home;
  const toGoal = 100 - (offenseHome ? y : 100 - y);
  const down = situation.down ?? -1;
  const downDistance = down >= 1 && down <= 4
    ? `${ORDINAL[down]} & ${(situation.distance ?? 0) >= toGoal ? 'Goal' : situation.distance ?? 0}`
    : null;
  return { offense, downDistance, spot, fromOwnGoal };
}

/** The game's score and opponent from this team's side, like Sleeper: "10-17" and "vs NO" (no score before kickoff) */
export function gameMatchup(g: LiveGame): { score?: string; opponent: string } | null {
  if (!g.opponent) return null;
  const opponent = `${g.home ? 'vs' : '@'} ${g.opponent}`;
  return g.state === 'pre' || g.score === undefined ? { opponent } : { score: `${g.score}-${g.opponentScore ?? 0}`, opponent };
}

/**
 * Injury statuses that mean a player won't play (or play on), and how much of his projection a
 * listed player is expected to score before kickoff. NFL injury reports 2022-2025
 * (scripts/backtests/injuries.py): no player listed Doubtful played (0 of 134); Questionable
 * players Sleeper still projected scored 0.89 of it (95% 0.84-0.94; 0.83-0.95 by season), against
 * 0.98 for players not on the report.
 */
const RULED_OUT = new Set(['Out', 'IR', 'PUP', 'Sus', 'NA', 'DNR', 'COV']);
const DOUBTFUL_SHARE = 0;
const QUESTIONABLE_SHARE = 0.9;

/** Whether a status means he won't play (or play on, once his game has started) */
export const isRuledOut = (status: string | null | undefined) => !!status && RULED_OUT.has(status);

/** A starter's expected points for the week given his injury status (doubtful and questionable only matter before kickoff) */
/**
 * Game designations (Out, Doubtful, Questionable) come on the final injury report, two days before a
 * Sunday game; until then the status Sleeper shows is the one from the player's last game. So they
 * count only within REPORT_DAYS of kickoff (or once the game has started); IR, PUP, suspensions and
 * the like hold until they change.
 */
const GAME_DESIGNATIONS = new Set(['Out', 'Doubtful', 'Questionable']);
export const REPORT_DAYS = 3;
export function currentStatus(status: string | null | undefined, game: LiveGame | undefined, now = Date.now()): string | null {
  if (!status) return null;
  if (!GAME_DESIGNATIONS.has(status)) return status;
  if (game && game.state === 'pre' && game.kickoff !== undefined && game.kickoff - now > REPORT_DAYS * 86_400_000) return null;
  return status;
}

export function injuryAdjusted(points: number, status: string | null, gameStarted: boolean): number {
  if (status && RULED_OUT.has(status)) return 0;
  if (status === 'Doubtful' && !gameStarted) return points * DOUBTFUL_SHARE;
  if (status === 'Questionable' && !gameStarted) return points * QUESTIONABLE_SHARE;
  return points;
}

// Overtime: about 1 regular-season game in 18 reaches it. The period is up to 10 minutes but
// most end sooner: in 2022-2025's 63 overtime games (ESPN play-by-play), the average minutes
// still to come after each full minute played, from kickoff to 9 minutes in. Few end in the
// first minutes (the first drive takes time) and only 3 ran the full 10.
const FULL_GAME_MARGIN_SD = 13.5;
const TIE_BAND = 1.9;
const OT_MINUTES_LEFT = [6.46, 5.55, 4.72, 3.96, 3.22, 2.55, 1.97, 1.61, 1.39, 0.93, 0];

/** Expected share of a game still to come in an overtime with this many seconds on its clock */
function overtimeRemaining(clock: number): number {
  const played = Math.min(10, Math.max(0, (600 - clock) / 60));
  const i = Math.min(9, Math.floor(played));
  const left = OT_MINUTES_LEFT[i] + (OT_MINUTES_LEFT[i + 1] - OT_MINUTES_LEFT[i]) * (played - i);
  // Never more than the clock allows
  return Math.min(left, clock / 60) / 60;
}

/**
 * Share of an NFL game still to play from its quarter, clock (seconds left in the period) and
 * score margin, counting the chance of overtime: likelier the closer the game and the less
 * time is left, so a tie late in the 4th quarter adds real time while a blowout adds none.
 */
export function gameRemaining(state: LiveGame['state'], period: number, clock: number, margin: number): number {
  if (state === 'post') return 0;
  if (period > 4) return overtimeRemaining(Math.max(0, clock));
  const regulation = state === 'pre' ? 1 : Math.min(1, Math.max(0, ((4 - period) * 900 + clock) / 3600));
  // The final margin spreads out with the time left; overtime happens when it lands on a tie
  const sd = FULL_GAME_MARGIN_SD * Math.sqrt(regulation);
  const tie = sd > 0.5 ? Math.min(0.9, (TIE_BAND * Math.exp(-0.5 * (margin / sd) ** 2)) / (sd * Math.sqrt(2 * Math.PI))) : margin === 0 ? 1 : 0;
  return regulation + tie * overtimeRemaining(600);
}

/**
 * Weekly half-PPR scores' spread as a share of the mean, by position, for a player with little
 * history: the median among 2025's regular contributors (8+ games), defenses rounded up since
 * theirs ranged widely
 */
export const POSITION_SPREAD_RATIO: Record<string, number> = { QB: 0.45, RB: 0.6, WR: 0.6, TE: 0.65, K: 0.55, DEF: 0.6 };
const SPREAD_PRIOR_GAMES = 4;

/**
 * How boom-or-bust a player is: his weekly scores' spread over their mean this season,
 * blended with his position's typical ratio (weighted as SPREAD_PRIOR_GAMES games) since a
 * handful of games says little on its own.
 */
export function playerSpreadRatio(position: string, scores: number[]): number {
  const prior = POSITION_SPREAD_RATIO[position] ?? 0.75;
  const n = scores.length;
  if (n < 2) return prior;
  const mean = scores.reduce((a, b) => a + b, 0) / n;
  if (mean <= 1) return prior;
  const sd = Math.sqrt(scores.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1));
  return (n * Math.min(sd / mean, 2) + SPREAD_PRIOR_GAMES * prior) / (n + SPREAD_PRIOR_GAMES);
}

// How far a defense's points allowed lands from Sleeper's projection: in 2,048 defense-games
// in 2022-2025 the projection was unbiased (-0.3 points) with this spread
export const POINTS_ALLOWED_SD = 8.9;

/** A points-allowed bracket from its scoring key: pts_allow_0, pts_allow_7_13, pts_allow_35p */
function bracket(key: string): [number, number] | null {
  const m = key.match(/^pts_allow_(\d+)(?:_(\d+)|(p))?$/);
  if (!m) return null;
  const lo = Number(m[1]);
  return [lo, m[3] ? Infinity : m[2] !== undefined ? Number(m[2]) : lo];
}

/** The league's points for a defense that allowed this many */
export function allowedPoints(allowed: number, scoring: Record<string, number>): number {
  for (const [k, v] of Object.entries(scoring)) {
    const b = bracket(k);
    if (b && allowed >= b[0] && allowed <= b[1]) return v;
  }
  return 0;
}

/**
 * The next points-allowed bracket that changes a defense's points: how many allowed it starts
 * at and what it scores (null when no later bracket scores differently)
 */
export function nextAllowedBracket(allowed: number, scoring: Record<string, number>): { at: number; points: number } | null {
  const now = allowedPoints(allowed, scoring);
  const starts = Object.keys(scoring)
    .map(bracket)
    .filter((b): b is [number, number] => !!b && b[0] > allowed)
    .map((b) => b[0])
    .sort((x, y) => x - y);
  for (const at of starts) {
    const points = allowedPoints(at, scoring);
    if (points !== now) return { at, points };
  }
  return null;
}

/**
 * A defense's expected final points. Points allowed are scored in brackets (a shutout is
 * worth 10 here, 35+ costs 4), and every defense starts its game in the shutout bracket, so
 * its live points jump at kickoff and fall as the other team scores. Instead of adding its
 * projection on top, this projects where its points allowed will end up (allowed so far
 * plus the projected rate for the time left, spread by POINTS_ALLOWED_SD) and weighs each
 * bracket's points by its chance, which can be negative. Its other points (sacks, takeaways,
 * touchdowns) add their projection for the time left.
 */
export function defenseExpected(
  points: number,
  started: boolean,
  allowedNow: number,
  projection: { allowed: number; other: number },
  remaining: number,
  scoring: Record<string, number>
): number {
  const current = started ? allowedPoints(allowedNow, scoring) : 0;
  const otherSoFar = points - current;
  const mu = projection.allowed * remaining;
  const sd = POINTS_ALLOWED_SD * Math.sqrt(remaining);
  // Chance the final total is at most t: points can only be added from here
  const atMost = (t: number) => (t < allowedNow ? 0 : sd < 0.01 ? (allowedNow + mu <= t ? 1 : 0) : normalCdf((t + 0.5 - allowedNow - mu) / sd));
  let brackets = 0;
  for (const [k, v] of Object.entries(scoring)) {
    const b = bracket(k);
    if (!b) continue;
    const p = (b[1] === Infinity ? 1 : atMost(b[1])) - (b[0] === 0 ? 0 : atMost(b[0] - 1));
    brackets += p * v;
  }
  return otherSoFar + projection.other * remaining + brackets;
}

/**
 * A whole game's spread for one team, as a share of the league's week-to-week spread: about
 * all of it, since a team's miss on its starters' projections is about as big as its week-to-week
 * swings. Fitted on the live odds replayed every 3 minutes through 364,672 crawled matchups
 * (scripts/backtests/live_eval.py): 0.7 x 1.43 (2022-2025's projections; 1.53-1.65 with
 * 2018-2021's weaker ones). The earlier 0.7, picked on our ~260 kickoff matchups, left the odds
 * overconfident at every stage of a week; this lowered log loss in all 8 held-out seasons.
 */
export const LIVE_SPREAD_SCALE = 1.0;

/** What a defense has allowed so far, and the league's points-allowed scoring */
export interface DefenseContext {
  allowed?: Record<string, number>;
  allowedScoring?: Record<string, number>;
}

/** Points a player is still expected to add (negative for a defense likely to give some back) */
function expectedAdd(id: string, p: LiveProjection, points: number, g: LiveGame | undefined | null, d: DefenseContext): number {
  // No game this week (a bye or a free agent): nothing more to come
  const remaining = g ? g.remaining : 0;
  if (p.defense && d.allowedScoring && g) {
    return defenseExpected(points, g.state !== 'pre', d.allowed?.[id] ?? 0, p.defense, remaining, d.allowedScoring) - points;
  }
  return p.points * remaining;
}

export interface LiveSide {
  rosterId: number;
  score: number;
  /** Current score plus what the starters still to play are projected to add */
  projected: number;
  /** Starters whose games haven't started */
  toPlay: number;
  /** Starters whose games are in progress */
  playing: number;
  /** Starters whose games have kicked off (in progress or over): none, and the score shows as a dash, as Sleeper does */
  started: number;
}

export interface LiveMatchupOdds {
  matchupId: number;
  a: LiveSide;
  b: LiveSide;
  /** Chance a wins (ties split evenly) */
  aWinOdds: number;
  /** Spread (sd) of the final margin the odds come from */
  sd: number;
}

export interface LiveStarter {
  playerId: string;
  name: string;
  position: string;
  team: string | null;
  injury: string | null;
  /** Points so far this week */
  points: number;
  /** Points so far plus what's still expected */
  projected: number;
  /** His projection for the whole game, from before it */
  original: number | null;
  game: LiveGame | null;
}

/** A matchup side's starters in lineup order (or, with bench, its bench players), each with points so far and projected final */
export function liveLineup(
  m: SleeperMatchup,
  projections: Record<string, LiveProjection>,
  games: Record<string, LiveGame>,
  bench = false,
  context: DefenseContext = {}
): Array<LiveStarter | null> {
  const ids = bench ? (m.players ?? []).filter((id) => !(m.starters ?? []).includes(id)) : m.starters ?? [];
  return ids.map((id) => {
    // An empty slot
    if (!id || id === '0') return null;
    const p = projections[id];
    const game = p?.team ? games[p.team] ?? null : null;
    const points = m.players_points?.[id] ?? 0;
    // Defenses' IDs are their team codes (one on bye has no projection to name it)
    const defense = !p && /^[A-Z]{2,3}$/.test(id);
    return {
      playerId: id,
      name: p?.name ?? (defense ? `${id} Defense` : id),
      position: p?.position ?? (defense ? 'DEF' : ''),
      team: p?.team ?? (defense ? id : null),
      injury: p?.injury ?? null,
      points,
      projected: points + (p ? expectedAdd(id, p, points, game, context) : 0),
      original: p ? p.original ?? p.points : null,
      game,
    };
  });
}

/**
 * A player's fantasy points from his raw stats and the league's scoring settings: each
 * stat times its setting (Sleeper's own formula; it matched every rostered player's
 * official points in a checked week).
 */
export function leaguePoints(stats: Record<string, number>, scoring: Record<string, number>): number {
  let total = 0;
  for (const [k, v] of Object.entries(stats)) if (scoring[k] !== undefined && typeof v === 'number') total += v * scoring[k];
  return Math.round(total * 100) / 100;
}

/**
 * Matchups with every player's points recomputed from fresher live stats (Sleeper refreshes
 * stats twice as often as matchup scores), and each team's score as its starters' total.
 * Players without stats yet keep Sleeper's points.
 */
export function withLivePoints(
  matchups: SleeperMatchup[],
  stats: Record<string, Record<string, number>>,
  scoring: Record<string, number>
): SleeperMatchup[] {
  return matchups.map((m) => {
    const players_points = { ...(m.players_points ?? {}) };
    for (const id of m.players ?? []) if (stats[id]) players_points[id] = leaguePoints(stats[id], scoring);
    const starters = (m.starters ?? []).filter((id) => id && id !== '0');
    const lineup = Math.round(starters.reduce((t, id) => t + (players_points[id] ?? 0), 0) * 100) / 100;
    // A commissioner's edit (scoreEdits.ts) is the score: it stands, and the lineup's total goes with it as before
    if (m.points_original !== undefined) return { ...m, players_points, points_original: lineup };
    return { ...m, players_points, points: lineup };
  });
}

/** Pooled week-to-week spread of team scores over completed weeks (the playoff odds model's spread) */
export function scoreSpread(teams: TeamStats[], throughWeek: number): number {
  let sq = 0;
  let n = 0;
  for (const t of teams) {
    const s = t.weeklyScores.slice(0, throughWeek).filter((v) => v > 0);
    if (s.length < 2) continue;
    const m = s.reduce((a, b) => a + b, 0) / s.length;
    s.forEach((v) => (sq += (v - m) ** 2));
    n += s.length - 1;
  }
  return n > 0 ? Math.max(Math.sqrt(sq / n), 15) : 25;
}

/**
 * Live win odds for each real matchup. Each starter still to play adds his projection times
 * the share of his NFL game left (overtime included), and his own boom-or-bust spread over
 * that share. Player spreads are scaled so an average lineup before kickoff has the model's
 * single-week spread, so steadier lineups get tighter odds and volatile ones wider, and the
 * odds settle as games finish.
 */
export function liveWinOdds(
  matchups: SleeperMatchup[],
  projections: Record<string, LiveProjection>,
  games: Record<string, LiveGame>,
  spread: number,
  defense: DefenseContext = {}
): LiveMatchupOdds[] {
  return matchupModels(matchups, projections, games, spread, defense).map(({ matchupId, a, b, aWinOdds, sd }) => ({ matchupId, a: a.s, b: b.s, aWinOdds, sd }));
}

/** A starter still to play, as the live model counts him */
export interface PlayerTerm {
  id: string;
  /** Points he's still expected to add (a defense's can be negative) */
  add: number;
  /** His share of the margin's variance */
  variance: number;
  /** Share of his game left */
  remaining: number;
  /** His entry in the one-sided distributions: a player's or a defense's */
  player?: RemainingPlayer;
  defense?: RemainingDefense;
}

/** One side of a matchup as the live model sees it */
export interface SideModel {
  s: LiveSide;
  /** Variance of its points still to come */
  variance: number;
  players: RemainingPlayer[];
  defenses: RemainingDefense[];
  terms: PlayerTerm[];
}

/** A matchup as the live model sees it: both sides, the weight on the one-sided distributions and a's odds */
export interface MatchupModel {
  matchupId: number;
  a: SideModel;
  b: SideModel;
  /** Weight on remainingPointsOdds (simulationWeight) */
  weight: number;
  aWinOdds: number;
  sd: number;
  /** The variance scale shared by every lineup this week (for trying other lineups) */
  scale: number;
}

type Starter = { id: string; p: LiveProjection; g: LiveGame | undefined };

const startersOf = (m: SleeperMatchup, projections: Record<string, LiveProjection>, games: Record<string, LiveGame>): Starter[] =>
  (m.starters ?? [])
    .filter((id) => id !== '0' && projections[id])
    .map((id) => ({ id, p: projections[id], g: projections[id].team ? games[projections[id].team!] : undefined }));

/** One side: what its starters still to play are expected to add and how much it could swing */
export function sideModel(
  m: SleeperMatchup,
  sign: 1 | -1,
  projections: Record<string, LiveProjection>,
  games: Record<string, LiveGame>,
  scale: number,
  defense: DefenseContext
): SideModel {
  let left = 0;
  let variance = 0;
  let toPlay = 0;
  let playing = 0;
  let started = 0;
  // Its starters still to play, for the one-sided case (remainingPointsOdds)
  const players: RemainingPlayer[] = [];
  const defenses: RemainingDefense[] = [];
  const terms: PlayerTerm[] = [];
  for (const { id, p, g } of startersOf(m, projections, games)) {
    const remaining = g ? g.remaining : 0;
    const add = expectedAdd(id, p, m.players_points?.[id] ?? 0, g, defense);
    const v = scale * (p.spreadRatio * p.points) ** 2 * remaining;
    left += add;
    variance += v;
    // A starter ruled out (Out, IR) with nothing scored won't play: he doesn't keep the matchup open
    const wontPlay = isRuledOut(p.injury) && (m.players_points?.[id] ?? 0) === 0;
    if (g?.state === 'pre' && !wontPlay) toPlay++;
    else if (g?.state === 'in' && !wontPlay) playing++;
    if (g?.state === 'in' || g?.state === 'post') started++;
    if (remaining <= 0) continue;
    const term: PlayerTerm = { id, add, variance: v, remaining };
    if (p.defense && defense.allowedScoring) defenses.push((term.defense = { mean: add, sd: Math.sqrt(v), sign }));
    else players.push((term.player = { position: p.position, projection: p.original ?? p.points, expected: p.points * remaining, remaining, sign }));
    terms.push(term);
  }
  const score = m.points ?? 0;
  return { s: { rosterId: m.roster_id, score, projected: score + left, toPlay, playing, started }, variance, players, defenses, terms };
}

/** a's chance of winning from both sides' models (the normal margin, blended into the one-sided distributions) */
export function modelOdds(a: SideModel, b: SideModel): { aWinOdds: number; sd: number; weight: number } {
  const diff = a.s.projected - b.s.projected;
  const sd = Math.sqrt(a.variance + b.variance);
  let aWinOdds = sd > 0.01 ? normalCdf(diff / sd) : diff > 0 ? 1 : diff < 0 ? 0 : 0.5;
  // As one team runs out of players to play, a normal curve puts real odds on the other's
  // players losing points, which almost never happens: blend into their real distributions
  // (remainingPointsOdds) as the smaller side's share of the remaining variance falls from 5% to
  // 1%, gradually, so the odds don't jump when it takes over
  const weight = simulationWeight(Math.min(a.variance, b.variance) / Math.max(a.variance + b.variance, 1e-9));
  if (weight > 0) {
    const lead = a.s.score - b.s.score;
    aWinOdds = weight * remainingPointsOdds(lead, [...a.players, ...b.players], [...a.defenses, ...b.defenses]) + (1 - weight) * aWinOdds;
  }
  // Certain only once nobody is left to play: a huge lead with players still to go is >99%, not 100%
  const left = a.s.toPlay + a.s.playing + b.s.toPlay + b.s.playing;
  if (left > 0) aWinOdds = Math.min(1 - 1e-6, Math.max(1e-6, aWinOdds));
  // Nobody left on either side: the score decides it (the one-sided odds' half-point smoothing
  // would otherwise leave a lead under a point short of certain)
  else if (a.variance + b.variance === 0) {
    const lead = a.s.score - b.s.score;
    aWinOdds = lead > 0 ? 1 : lead < 0 ? 0 : 0.5;
  }
  return { aWinOdds, sd, weight };
}

/**
 * Each real matchup as the live model sees it (liveWinOdds' odds, with the parts behind them).
 * Each starter still to play adds his projection times the share of his NFL game left (overtime
 * included), and his own boom-or-bust spread over that share. Player spreads are scaled so an
 * average lineup before kickoff has the model's single-week spread.
 */
export function matchupModels(
  matchups: SleeperMatchup[],
  projections: Record<string, LiveProjection>,
  games: Record<string, LiveGame>,
  spread: number,
  defense: DefenseContext = {}
): MatchupModel[] {
  // Calibrate: the average lineup's whole-game variance should match the model's spread
  const fullVariance = (spread * LIVE_SPREAD_SCALE) ** 2;
  const lineupVariance = matchups
    .map((m) => startersOf(m, projections, games).reduce((v, { p }) => v + (p.spreadRatio * p.points) ** 2, 0))
    .filter((v) => v > 0);
  const scale = lineupVariance.length ? fullVariance / (lineupVariance.reduce((a, b) => a + b, 0) / lineupVariance.length) : 1;

  const byId = new Map<number, SleeperMatchup[]>();
  for (const m of matchups) {
    if (m.matchup_id == null) continue;
    byId.set(m.matchup_id, [...(byId.get(m.matchup_id) ?? []), m]);
  }
  const out: MatchupModel[] = [];
  for (const [matchupId, pair] of byId) {
    if (pair.length !== 2) continue;
    const a = sideModel(pair[0], 1, projections, games, scale, defense);
    const b = sideModel(pair[1], -1, projections, games, scale, defense);
    out.push({ matchupId, a, b, scale, ...modelOdds(a, b) });
  }
  return out.sort((x, y) => x.matchupId - y.matchupId);
}

/** The smaller side's share of the remaining variance where remainingPointsOdds starts to count, and where it's all of it */
const SIM_FROM = 0.05;
const SIM_FULL = 0.01;

/** Weight on remainingPointsOdds: 0 above SIM_FROM, rising evenly to 1 at SIM_FULL and below */
export const simulationWeight = (share: number) => Math.min(1, Math.max(0, (SIM_FROM - share) / (SIM_FROM - SIM_FULL)));

/** A starter still to play, for remainingPointsOdds: sign +1 for team a's, -1 for b's */
export interface RemainingPlayer {
  position: string;
  /** His half-PPR projection for the whole game (for the table's projection bin) */
  projection: number;
  /** Points still expected: projection x share of game left */
  expected: number;
  /** Share of his game left */
  remaining: number;
  sign: 1 | -1;
}

/** A defense still to play: its expected remaining points and spread (the model's normal) */
export interface RemainingDefense {
  mean: number;
  sd: number;
  sign: 1 | -1;
}

export const RP_STEP = 0.5;
const RP = remainingPointsTables as { positions: string[]; projEdges: number[]; remEdges: number[]; weights: number[]; quantiles: number[][][][] };
/** Edges at or below v (numpy's searchsorted, side right) */
const binOf = (edges: number[], v: number) => edges.filter((e) => e <= v).length;

/** The probability each table quantile stands for: the middle of its weight */
const RP_LEVELS = RP.weights.map((w, i) => RP.weights.slice(0, i).reduce((t, x) => t + x, 0) + w / 2);

/**
 * A player's points still to come at this probability (0.25: a bad game, 0.75: a good one) from
 * the same tables (remainingPoints.json), interpolated between quantiles; null for a position
 * the tables don't cover. Held out by season, half of players land between the 0.25 and 0.75
 * points and 80% between 0.1 and 0.9 (LOG.md, 2026-11-01).
 */
export function playerRemainingQuantile(pl: RemainingPlayer, prob: number): number | null {
  const pi = RP.positions.indexOf(pl.position);
  if (pi < 0) return null;
  if (pl.expected <= 0 || pl.remaining <= 0) return 0;
  const q = RP.quantiles[pi][binOf(RP.projEdges, pl.projection)][binOf(RP.remEdges, pl.remaining)];
  const k = RP_LEVELS.findIndex((l) => l >= prob);
  const r = k <= 0 ? q[k < 0 ? q.length - 1 : 0] : q[k - 1] + ((q[k] - q[k - 1]) * (prob - RP_LEVELS[k - 1])) / (RP_LEVELS[k] - RP_LEVELS[k - 1]);
  return r * pl.expected;
}

/**
 * Team a's chance of winning from each starter's real distribution of points still to come,
 * instead of one normal curve for the margin: from 2020-2025's play-by-play, by position,
 * projection and share of game left, as quantiles relative to his remaining projection
 * (remainingPoints.json, scripts/backtests/live_sim.py). A player often adds a lot, often nothing,
 * and almost never loses points: a top receiver with half his game left ended 0.61+ points down
 * in none of 14,283 cases. Defenses keep the model's normal. The margin's distribution is built on
 * a half-point grid; a's odds are the chance the current margin plus it ends above 0. Blended in as
 * one team runs out of players (simulationWeight): in 2020-2025 more accurate overall in every
 * season, and 7-14% more accurate in one-sided close moments (live addendum test 7).
 */
export function remainingPointsOdds(current: number, players: RemainingPlayer[], defenses: RemainingDefense[]): number {
  let odds = 0;
  for (const [b, p] of remainingDistribution(players, defenses)) odds += p * normalCdf((current + b * RP_STEP) / (RP_STEP / 2));
  return odds;
}

/** The remaining margin's distribution (remainingPointsOdds): probability by half-point step from 0 */
export function remainingDistribution(players: RemainingPlayer[], defenses: RemainingDefense[]): Map<number, number> {
  let dist = new Map<number, number>([[0, 1]]);
  const combine = (values: number[], weights: number[]) => {
    const out = new Map<number, number>();
    for (const [b, p] of dist) {
      values.forEach((v, i) => {
        const x = v / RP_STEP;
        const lo = Math.floor(x);
        const f = x - lo;
        out.set(b + lo, (out.get(b + lo) ?? 0) + p * weights[i] * (1 - f));
        if (f) out.set(b + lo + 1, (out.get(b + lo + 1) ?? 0) + p * weights[i] * f);
      });
    }
    dist = out;
  };
  for (const pl of players) {
    const pi = RP.positions.indexOf(pl.position);
    if (pl.expected <= 0 || pl.remaining <= 0 || pi < 0) continue;
    const q = RP.quantiles[pi][binOf(RP.projEdges, pl.projection)][binOf(RP.remEdges, pl.remaining)];
    combine(q.map((v) => pl.sign * v * pl.expected), RP.weights);
  }
  for (const d of defenses) {
    if (d.sd <= 0) {
      combine([d.sign * d.mean], [1]);
      continue;
    }
    const lo = Math.floor((d.mean - 6 * d.sd) / RP_STEP);
    const hi = Math.ceil((d.mean + 6 * d.sd) / RP_STEP);
    const values: number[] = [];
    const weights: number[] = [];
    for (let k = lo; k <= hi; k++) {
      const v = k * RP_STEP;
      values.push(d.sign * v);
      weights.push(normalCdf((v + RP_STEP / 2 - d.mean) / d.sd) - normalCdf((v - RP_STEP / 2 - d.mean) / d.sd));
    }
    const total = weights.reduce((a, w) => a + w, 0);
    combine(values, weights.map((w) => w / total));
  }
  return dist;
}

/**
 * The week in progress, or null when none is: Sleeper's current week once it's
 * past the last scored week, during the regular season.
 */
/**
 * The week being played or up next. Sleeper's leg stays on a week until the next one's waivers
 * run (Wednesday), but once that week is scored the next one's matchups are already set.
 */
export function currentWeek(leg: number, lastScoredWeek: number): number {
  return leg > 0 ? Math.max(leg, lastScoredWeek + 1) : leg;
}

/** The week being played or up next, through lastWeek (the regular season's or the playoffs' last), null between seasons */
export function liveWeekNumber(week: number, lastScoredWeek: number, lastWeek: number): number | null {
  if (week <= 0 || week <= lastScoredWeek || week > lastWeek) return null;
  return week;
}

/**
 * Live result of a real matchup at the current scores. Equal scores,
 * including two teams both still at 0, are a tie.
 */
export function liveResult(score: number, opponentScore: number): 'W' | 'L' | 'T' {
  return score > opponentScore ? 'W' : score < opponentScore ? 'L' : 'T';
}

/** League data with the given week's matchups replaced by live ones */
export function withLiveMatchups(data: LeagueData, week: number, matchups: SleeperMatchup[]): LeagueData {
  return { ...data, matchups: { ...data.matchups, [week]: matchups } };
}

export interface LiveMatchupStatus {
  rosterId: number;
  score: number;
  opponentRosterId: number | null;
  opponentScore: number | null;
  /** Currently ahead, behind or level in the real matchup */
  result: 'W' | 'L' | 'T' | null;
}

/** Each roster's real matchup at the current scores */
export function liveMatchupStatus(matchups: SleeperMatchup[]): Map<number, LiveMatchupStatus> {
  const byId = new Map<number, SleeperMatchup[]>();
  for (const m of matchups) {
    if (m.matchup_id == null) continue;
    byId.set(m.matchup_id, [...(byId.get(m.matchup_id) ?? []), m]);
  }
  const status = new Map<number, LiveMatchupStatus>();
  for (const m of matchups) {
    const opp = m.matchup_id == null
      ? undefined
      : byId.get(m.matchup_id)?.find((o) => o.roster_id !== m.roster_id);
    const score = m.points ?? 0;
    const oppScore = opp ? opp.points ?? 0 : null;
    status.set(m.roster_id, {
      rosterId: m.roster_id,
      score,
      opponentRosterId: opp?.roster_id ?? null,
      opponentScore: oppScore,
      result: oppScore === null ? null : liveResult(score, oppScore),
    });
  }
  return status;
}

export interface LivePlayAllRow {
  team: TeamStats;
  score: number;
  /** This week's record against every other team at the current scores */
  week: WeeklyPlayAllRecord;
  /** Season play-all through this week, counting the live week as if final */
  seasonWins: number;
  seasonLosses: number;
  seasonTies: number;
  seasonWinPct: number;
}

/**
 * Play-all for the live week. teams must come from league data that includes
 * the live week's matchups (see withLiveMatchups). Sorted by current score.
 */
export function livePlayAll(
  teams: TeamStats[],
  week: number,
  /** Projected finals by roster (score, opponent's): this week's games decided by them instead of the current scores */
  projected?: Map<number, { score: number; opponent: number }>
): LivePlayAllRow[] {
  if (projected) {
    teams = teams.map((t) => {
      const p = projected.get(t.rosterId);
      if (!p) return t;
      const weeklyScores = [...t.weeklyScores];
      const weeklyOpponentScores = [...t.weeklyOpponentScores];
      weeklyScores[week - 1] = p.score;
      weeklyOpponentScores[week - 1] = p.opponent;
      return { ...t, weeklyScores, weeklyOpponentScores };
    });
  }
  return calculateWeeklyPlayAll(teams, week)
    .filter((row) => row.weeklyRecords[week - 1] !== undefined)
    .map((row) => {
      const team = teams.find((t) => t.username === row.username)!;
      const record = row.weeklyRecords[week - 1];
      const score = team.weeklyScores[week - 1] ?? 0;
      const opponent = team.weeklyOpponentScores[week - 1];
      return {
        team,
        score,
        week: { ...record, actualResult: opponent === undefined ? null : liveResult(score, opponent) },
        seasonWins: row.totalWins,
        seasonLosses: row.totalLosses,
        seasonTies: row.totalTies,
        seasonWinPct: row.overallWinPct,
      };
    })
    .sort((a, b) => b.score - a.score);
}

export type PlayoffStatus = 'division' | 'wildcard' | 'in' | 'out';

export interface LiveStandingRow {
  /** Team as it would stand if the week ended now */
  team: TeamStats;
  before: { rank: number; wins: number; losses: number; ties: number; status: PlayoffStatus };
  now: { rank: number; wins: number; losses: number; ties: number; status: PlayoffStatus };
  liveResult: 'W' | 'L' | 'T' | null;
}

export interface LiveStandings {
  rows: LiveStandingRow[];
  /** As if the week ended now, same shape as the Overview tab's standings */
  standings: TeamStats[];
  divisions: DivisionStanding[];
  wildCard: WildCardStanding[];
}

/**
 * Playoff picture for ranked teams, built the same way as the Overview tab:
 * division leaders, then the wild card race among everyone else.
 */
function playoffPicture(teams: TeamStats[], playoffTeams: number, hasDivisions: boolean, divisionRecordTiebreak: boolean) {
  const status = new Map<number, PlayoffStatus>();
  if (!hasDivisions) {
    teams.forEach((t) => status.set(t.rosterId, t.standing <= playoffTeams ? 'in' : 'out'));
    return { status, divisions: [] as DivisionStanding[], wildCard: [] as WildCardStanding[] };
  }
  const divisions = calculateDivisionStandings(teams, divisionRecordTiebreak);
  const wildCard = calculateWildCardStandings(teams, playoffTeams);
  teams.forEach((t) => status.set(t.rosterId, t.isDivisionLeader ? 'division' : 'out'));
  wildCard.forEach((w) => {
    if (w.isIn) status.set(w.team.rosterId, 'wildcard');
  });
  return { status, divisions, wildCard };
}

/**
 * Standings before the live week and as if it ended at the current scores, or with `projected`
 * (each team's projected final and its opponent's) as if every game ends as projected.
 * teams must come from league data that includes the live week's matchups;
 * their wins/losses/points (from Sleeper roster settings) don't include it yet.
 * `opponents` (each team's opponent this week) also counts the week's result in the division
 * record, for a game between two teams of a division; the streak takes it either way.
 */
export function liveStandings(
  teams: TeamStats[],
  week: number,
  playoffTeams: number,
  hasDivisions: boolean,
  projected?: Map<number, { score: number; opponent: number }>,
  opponents?: Map<number, number>,
  /** Division ties go to division record before points for (lib/config.ts LEAGUE_RULES) */
  divisionRecordTiebreak = false
): LiveStandings {
  // Before anyone has scored (the week is shown from when the last one is scored) there's no
  // result yet; once games are on, a matchup still at 0-0 is a tie as things stand. Projected
  // finals decide every matchup from the start.
  const started = !!projected || teams.some((t) => (t.weeklyScores[week - 1] ?? 0) > 0);
  const scoreOf = (t: TeamStats) => projected?.get(t.rosterId)?.score ?? t.weeklyScores[week - 1] ?? 0;
  const opponentOf = (t: TeamStats) => (projected ? projected.get(t.rosterId)?.opponent : t.weeklyOpponentScores[week - 1]);
  const matchupResult = (score: number, opponent: number | undefined) =>
    opponent === undefined || !started ? null : liveResult(score, opponent);
  // Copies, since ranking and playoff calculations mutate teams
  const before = rankTeams(teams.map((t) => ({ ...t })));
  const beforeStatus = playoffPicture(before, playoffTeams, hasDivisions, divisionRecordTiebreak).status;

  const divisionOf = new Map(teams.map((t) => [t.rosterId, t.division]));
  const now = rankTeams(
    teams.map((t) => {
      const score = scoreOf(t);
      const result = matchupResult(score, opponentOf(t));
      const opponent = opponents?.get(t.rosterId);
      const inDivision = hasDivisions && t.division !== undefined && opponent !== undefined && divisionOf.get(opponent) === t.division;
      const dr = t.divisionRecord;
      return {
        ...t,
        wins: t.wins + (result === 'W' ? 1 : 0),
        losses: t.losses + (result === 'L' ? 1 : 0),
        ties: t.ties + (result === 'T' ? 1 : 0),
        totalPoints: t.totalPoints + score,
        pointsAgainst: t.pointsAgainst + (started ? (opponentOf(t) ?? 0) : 0),
        divisionRecord:
          dr && result && inDivision
            ? { wins: dr.wins + (result === 'W' ? 1 : 0), losses: dr.losses + (result === 'L' ? 1 : 0), ties: dr.ties + (result === 'T' ? 1 : 0) }
            : dr,
        streak: result ? (t.streak?.result === result ? { result, count: t.streak.count + 1 } : { result, count: 1 }) : t.streak,
      };
    })
  );
  const picture = playoffPicture(now, playoffTeams, hasDivisions, divisionRecordTiebreak);
  const nowStatus = picture.status;

  const beforeById = new Map(before.map((t) => [t.rosterId, t]));
  const rows = now.map((t) => {
    const b = beforeById.get(t.rosterId)!;
    return {
      team: t,
      before: { rank: b.standing, wins: b.wins, losses: b.losses, ties: b.ties, status: beforeStatus.get(t.rosterId)! },
      now: { rank: t.standing, wins: t.wins, losses: t.losses, ties: t.ties, status: nowStatus.get(t.rosterId)! },
      liveResult: matchupResult(scoreOf(t), opponentOf(t)),
    };
  });
  return { rows, standings: now, divisions: picture.divisions, wildCard: picture.wildCard };
}

/** Team stats including the live week's scores (wins/losses still pre-week) */
export function liveTeamStats(data: LeagueData, live: LiveWeekData): TeamStats[] {
  return calculateTeamStats(withLiveMatchups(data, live.week, live.matchups), live.lastScoredWeek);
}

/**
 * Before the week's first kickoff, a game's win chance is the playoff model's (its single-game
 * odds: the validated before-kickoff forecast, the one the playoff odds and What If use), so every
 * card shows the same number for the same game. From the first kickoff, the live odds take over
 * everywhere. A game gameOdds doesn't list (the playoffs' bracket games) takes its single-game odds
 * from the week's expected scores (weekPoints: gamePoints and spreadByWeek), as the title odds do.
 */
export function withPregameOdds<M extends { a: { s: LiveSide }; b: { s: LiveSide }; aWinOdds: number }>(
  models: M[],
  games: Record<string, LiveGame> | undefined,
  gameOdds: Array<{ week: number; a: number; b: number; aWins: number }> | null | undefined,
  week: number,
  weekPoints?: { points: Record<number, number> | undefined; spread: number | undefined } | null
): M[] {
  const points = weekPoints?.points;
  const spread = weekPoints?.spread;
  if ((!gameOdds?.length && !points) || !games || Object.values(games).some((g) => g.state !== 'pre')) return models;
  return models.map((m) => {
    const a = m.a.s.rosterId;
    const b = m.b.s.rosterId;
    const g = gameOdds?.find((x) => x.week === week && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
    if (g) return { ...m, aWinOdds: g.a === a ? g.aWins : 1 - g.aWins };
    if (points && spread && points[a] !== undefined && points[b] !== undefined) return { ...m, aWinOdds: weeklyWinProbability(points[a], points[b], spread) };
    return m;
  });
}
