/**
 * Playoff picture for the regular season in progress:
 * - seeding "if the season ended now"
 * - simulated odds over the remaining schedule
 * - exact clinch / elimination logic and what each team needs
 *
 * Seeding: division winners take the top seeds (ordered by record), then wild
 * cards. Ties on record are broken by points for, which matches every past
 * Sleeper bracket in this league.
 *
 * Simulation model (fittedStrength; scripts/backtests/export_model.py, adopted under
 * scripts/backtests/PREREGISTRATION_2026.md): each player is worth a blend of his
 * projection for the week and his own season points per game (see playerValue). A
 * team's expected score is the league average so far, plus a weight on how far its
 * best lineup of those values (averaged over the remaining regular-season weeks)
 * sits from the league's, plus a weight on how far its points per game so far sit
 * from the league's; both weights were fitted for each week of the season on
 * thousands of other 12-team leagues. Each simulated season also gives each team one
 * random offset (the uncertainty that fit leaves, measured the same way), and each
 * week normal noise with the league's pooled week-to-week spread. Out of sample this
 * beat the earlier model (75% of the lineup gap, teamStrength) in 8 of 8 seasons.
 * teamStrength stays for the trade tools and as the fallback without projections.
 */
import strengthModel from './strengthModel.json';

export interface OddsTeam {
  rosterId: number;
  teamName: string;
  username: string;
  /** 0 when the league has no divisions */
  division: number;
  divisionName?: string;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  /** Record against its own division (format.divisionRecordTiebreak) */
  divWins?: number;
  divLosses?: number;
  divTies?: number;
}

export interface RemainingGame {
  week: number;
  a: number;
  b: number;
}

export interface PlayoffFormat {
  playoffTeams: number;
  hasDivisions: boolean;
  /** Seeds that skip the first round */
  byes: number;
  /**
   * A tie on record for a division goes to division record before points for (the league's own
   * rule, lib/config.ts LEAGUE_RULES); wild cards and seeding still go to points for
   */
  divisionRecordTiebreak?: boolean;
}

// ---------------------------------------------------------------------------
// Display

/**
 * A simulated probability as a percentage. One decimal under 10% and over 90%,
 * where 20,000 runs measure it precisely and the difference matters (1.4% vs
 * 1.9%, 98.4% vs 99.6%); whole numbers in between, where a decimal would be
 * false precision. "0%"/"100%" only when it never/always happened.
 */
export function formatOdds(p: number): string {
  if (p <= 0) return '0%';
  if (p >= 1) return '100%';
  if (p < 0.001) return '<0.1%';
  if (p > 0.999) return '>99.9%';
  const v = p * 100;
  if (v < 10 || v > 90) {
    const r = Math.round(v * 10) / 10;
    // e.g. 9.96 rounds to 10.0: show it like the whole-number band
    if (r >= 10 && r <= 90) return `${Math.round(v)}%`;
    return `${r.toFixed(1)}%`;
  }
  return `${Math.round(v)}%`;
}

// ---------------------------------------------------------------------------
// Seeding

/** Record as a single number: ties count as half a win */
const recordValue = (t: { wins: number; ties: number }) => t.wins + t.ties / 2;

/** Winning share against its own division, ties half a win (0 before any division game) */
export const divisionPct = (t: { divWins?: number; divLosses?: number; divTies?: number }) => {
  const g = (t.divWins ?? 0) + (t.divLosses ?? 0) + (t.divTies ?? 0);
  return g ? ((t.divWins ?? 0) + (t.divTies ?? 0) / 2) / g : 0;
};

/** Adds a game's result to both teams' division records, when they're in the same division */
export function addDivisionResult(a: OddsTeam, b: OddsTeam, aWon: boolean | null) {
  if (!a.division || a.division !== b.division) return;
  if (aWon === null) {
    a.divTies = (a.divTies ?? 0) + 1;
    b.divTies = (b.divTies ?? 0) + 1;
    return;
  }
  const [w, l] = aWon ? [a, b] : [b, a];
  w.divWins = (w.divWins ?? 0) + 1;
  l.divLosses = (l.divLosses ?? 0) + 1;
}

/**
 * Playoff seeds (roster IDs in seed order) and division winners for a set of
 * final records. Ties on record go to points for, except for a division with
 * format.divisionRecordTiebreak, where division record comes first.
 */
export function seedTeams(teams: OddsTeam[], format: PlayoffFormat): { seeds: number[]; divisionWinners: Set<number> } {
  const ranked = [...teams].sort((a, b) => recordValue(b) - recordValue(a) || b.pointsFor - a.pointsFor);
  const divisionWinners = new Set<number>();
  if (format.hasDivisions) {
    const forDivision = format.divisionRecordTiebreak
      ? [...ranked].sort((a, b) => recordValue(b) - recordValue(a) || divisionPct(b) - divisionPct(a) || b.pointsFor - a.pointsFor)
      : ranked;
    const seen = new Set<number>();
    for (const t of forDivision) {
      if (!seen.has(t.division)) {
        seen.add(t.division);
        divisionWinners.add(t.rosterId);
      }
    }
  }
  const winners = ranked.filter((t) => divisionWinners.has(t.rosterId));
  const rest = ranked.filter((t) => !divisionWinners.has(t.rosterId));
  const seeds = [...winners, ...rest].slice(0, format.playoffTeams).map((t) => t.rosterId);
  return { seeds, divisionWinners };
}

export interface ProjectedBracketGame {
  label: string;
  week: number;
  /** Seeds playing; null where it's the winner of an earlier game */
  top: { seed: number; rosterId: number } | { from: string };
  bottom: { seed: number; rosterId: number } | { from: string };
}

/**
 * This league's bracket: seeds 1-2 get byes, round 1 is 4 v 5 and 3 v 6, seed
 * 1 plays the 4/5 winner and seed 2 the 3/6 winner (no reseeding).
 */
export function projectedBracket(seeds: number[], playoffWeekStart: number): ProjectedBracketGame[] {
  if (seeds.length < 6) return [];
  const s = (n: number) => ({ seed: n, rosterId: seeds[n - 1] });
  return [
    { label: 'Round 1', week: playoffWeekStart, top: s(4), bottom: s(5) },
    { label: 'Round 1', week: playoffWeekStart, top: s(3), bottom: s(6) },
    { label: 'Semifinal', week: playoffWeekStart + 1, top: s(1), bottom: { from: 'Winner of 4 v 5' } },
    { label: 'Semifinal', week: playoffWeekStart + 1, top: s(2), bottom: { from: 'Winner of 3 v 6' } },
    { label: 'Final', week: playoffWeekStart + 2, top: { from: 'Winner of 1 v 4/5' }, bottom: { from: 'Winner of 2 v 3/6' } },
  ];
}

// ---------------------------------------------------------------------------
// Toilet bowl

/**
 * Toilet bowl seeds (roster IDs, seed 1 first) for the teams that missed the
 * playoffs: worst record first, ties on record going to the team with fewer
 * points for. Matches every past Sleeper losers bracket in this league.
 */
export function toiletSeeds(teams: OddsTeam[], playoffSeeds: number[]): number[] {
  const inPlayoffs = new Set(playoffSeeds);
  return teams
    .filter((t) => !inPlayoffs.has(t.rosterId))
    .sort((a, b) => recordValue(a) - recordValue(b) || a.pointsFor - b.pointsFor)
    .map((t) => t.rosterId);
}

/**
 * This league's toilet bowl: the lower score advances. Seeds 1-2 (the worst
 * two teams) get byes, round 1 is 4 v 5 and 3 v 6, seed 1 plays the 4/5 game's
 * lower scorer and seed 2 the 3/6 game's; the final's lower scorer is last.
 */
export function projectedToiletBracket(seeds: number[], playoffWeekStart: number): ProjectedBracketGame[] {
  if (seeds.length !== 6) return [];
  const s = (n: number) => ({ seed: n, rosterId: seeds[n - 1] });
  return [
    { label: 'Round 1', week: playoffWeekStart, top: s(4), bottom: s(5) },
    { label: 'Round 1', week: playoffWeekStart, top: s(3), bottom: s(6) },
    { label: 'Semifinal', week: playoffWeekStart + 1, top: s(1), bottom: { from: 'Lower score of 4 v 5' } },
    { label: 'Semifinal', week: playoffWeekStart + 1, top: s(2), bottom: { from: 'Lower score of 3 v 6' } },
    { label: 'Last-place game', week: playoffWeekStart + 2, top: { from: 'Lower score of 1 v 4/5' }, bottom: { from: 'Lower score of 2 v 3/6' } },
  ];
}

// ---------------------------------------------------------------------------
// Team strength

/** Positions each lineup slot accepts; anything else (K, DEF) accepts itself */
export const SLOT_POSITIONS: Record<string, string[]> = {
  FLEX: ['RB', 'WR', 'TE'],
  WRRB_FLEX: ['RB', 'WR'],
  REC_FLEX: ['WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
};
const NON_STARTING = new Set(['BN', 'IR', 'TAXI']);

export interface LineupSlot {
  slot: string;
  playerId: string;
  points: number;
}

/**
 * Whether no two starting slots overlap without one containing the other (QB, RB, FLEX, SUPER_FLEX:
 * yes; WRRB_FLEX with REC_FLEX: no). Then filling the most restrictive slots first, each with its
 * best eligible player, is the best lineup; otherwise bestLineup solves it exactly.
 */
const nestedCache = new Map<string, boolean>();
function slotsNested(eligible: string[][]): boolean {
  const key = eligible.map((e) => e.join('|')).join(',');
  let nested = nestedCache.get(key);
  if (nested === undefined) {
    nested = eligible.every((a) => eligible.every((b) => a.every((x) => b.includes(x)) || b.every((x) => a.includes(x)) || !a.some((x) => b.includes(x))));
    nestedCache.set(key, nested);
  }
  return nested;
}

/** The best lineup a roster can start: each starting slot's player, most restrictive slots first */
export function bestLineup(
  players: string[],
  projections: Record<string, { position: string; points: number }>,
  rosterPositions: string[]
): { total: number; starters: LineupSlot[] } {
  const pool = players
    .filter((p) => projections[p])
    .map((p) => ({ id: p, ...projections[p] }))
    .sort((a, b) => b.points - a.points);
  const slots = rosterPositions
    .filter((s) => !NON_STARTING.has(s))
    .map((s) => ({ slot: s, eligible: SLOT_POSITIONS[s] ?? [s] }))
    .sort((a, b) => a.eligible.length - b.eligible.length);
  if (!slotsNested(slots.map((s) => s.eligible))) return exactLineup(pool, slots);
  const used = new Set<string>();
  const starters: LineupSlot[] = [];
  let total = 0;
  for (const { slot, eligible } of slots) {
    const pick = pool.find((p) => !used.has(p.id) && eligible.includes(p.position));
    if (pick) {
      used.add(pick.id);
      total += pick.points;
      starters.push({ slot, playerId: pick.id, points: pick.points });
    }
  }
  return { total, starters };
}

/**
 * The best lineup when flex slots overlap (WRRB_FLEX and REC_FLEX): a maximum-points assignment of
 * players to slots, by augmenting paths (each path the best gain, Bellman-Ford on the few players
 * who can matter: each position's best as many as the slots that take it). Slots left over get
 * the best remaining eligible player, as the greedy picker does.
 */
function exactLineup(
  pool: Array<{ id: string; position: string; points: number }>,
  slots: Array<{ slot: string; eligible: string[] }>
): { total: number; starters: LineupSlot[] } {
  const room = new Map<string, number>();
  for (const s of slots) for (const pos of s.eligible) room.set(pos, (room.get(pos) ?? 0) + 1);
  const taken = new Map<string, number>();
  const cands = pool.filter((p) => {
    const n = taken.get(p.position) ?? 0;
    if (n >= (room.get(p.position) ?? 0)) return false;
    taken.set(p.position, n + 1);
    return true;
  });
  const slotOf = new Array<number>(cands.length).fill(-1);
  const playerIn = new Array<number>(slots.length).fill(-1);
  const can = (i: number, j: number) => slots[j].eligible.includes(cands[i].position);
  // Each round: the path from a free player to a free slot (through filled slots, moving their
  // players) that adds the most points; stop when none adds any
  for (;;) {
    // dist[j]: best gain reaching slot j; via[j]: the player placed there on that path
    const dist = new Array<number>(slots.length).fill(-Infinity);
    const via = new Array<number>(slots.length).fill(-1);
    for (let i = 0; i < cands.length; i++) {
      if (slotOf[i] !== -1) continue;
      for (let j = 0; j < slots.length; j++) if (can(i, j) && cands[i].points > dist[j]) { dist[j] = cands[i].points; via[j] = i; }
    }
    for (let round = 0; round < slots.length; round++) {
      let changed = false;
      for (let j = 0; j < slots.length; j++) {
        const i = playerIn[j];
        if (i === -1 || dist[j] === -Infinity) continue;
        // Slot j's player moves to slot k: the gain carries over
        for (let k = 0; k < slots.length; k++) {
          if (k === j || !can(i, k) || dist[j] <= dist[k] + 1e-12) continue;
          if (via[j] === i) continue;
          dist[k] = dist[j];
          via[k] = i;
          changed = true;
        }
      }
      if (!changed) break;
    }
    let best = -1;
    for (let j = 0; j < slots.length; j++) if (playerIn[j] === -1 && dist[j] > 1e-12 && (best === -1 || dist[j] > dist[best])) best = j;
    if (best === -1) break;
    // Walk the path back from the free slot, moving each player along it
    let j = best;
    const seen = new Set<number>();
    while (j !== -1 && !seen.has(j)) {
      seen.add(j);
      const i = via[j];
      const from = slotOf[i];
      playerIn[j] = i;
      slotOf[i] = j;
      if (from === -1) break;
      playerIn[from] = -1;
      j = from;
    }
  }
  const used = new Set<string>();
  const starters: LineupSlot[] = [];
  let total = 0;
  slots.forEach((s, j) => {
    const p = playerIn[j] === -1 ? undefined : cands[playerIn[j]];
    if (p) used.add(p.id);
    starters.push({ slot: s.slot, playerId: p?.id ?? '', points: p?.points ?? 0 });
  });
  // Empty slots: the best remaining eligible player (zero-point players fill them, as in the greedy picker)
  starters.forEach((st, j) => {
    if (st.playerId) return;
    const p = pool.find((x) => !used.has(x.id) && slots[j].eligible.includes(x.position));
    if (p) {
      used.add(p.id);
      st.playerId = p.id;
      st.points = p.points;
    }
  });
  const filled = starters.filter((st) => st.playerId);
  for (const st of filled) total += st.points;
  return { total, starters: filled };
}

/** Projected points of the best lineup a roster can start */
export function bestLineupPoints(
  players: string[],
  projections: Record<string, { position: string; points: number }>,
  rosterPositions: string[]
): number {
  return bestLineup(players, projections, rosterPositions).total;
}

export const PROJECTION_WEIGHT = 0.75;
const FORM_SHRINK_WEEKS = 2;
const MIN_SPREAD = 15;
const DEFAULT_SPREAD = 25;

/** Share of a player's value that comes from his season points per game */
export const SEASON_SHARE = 0.5;
/** Games of projection his season points per game are padded with, so a game or two can't swing it */
export const PLAYER_SHRINK_GAMES = 3;

/**
 * A player's expected points for a week: half his projection, half his season
 * points per game (padded toward the projection). A player projected for
 * nothing (bye, out) is worth nothing that week.
 */
export function playerValue(projection: number, seasonPoints: number, gamesPlayed: number): number {
  if (projection <= 0) return 0;
  const perGame = (seasonPoints + PLAYER_SHRINK_GAMES * projection) / (gamesPlayed + PLAYER_SHRINK_GAMES);
  return (1 - SEASON_SHARE) * projection + SEASON_SHARE * perGame;
}

/**
 * Expected score per team for each remaining week, and the week-to-week spread.
 * weeklyScores holds each team's completed-week scores; lineups (optional)
 * holds each team's best lineup of player values (playerValue) per remaining
 * week. Weeks without lineups fall back to the team's season scoring.
 */
/** League scoring so far and the pooled week-to-week spread */
function leagueLevel(weeklyScores: Record<number, number[]>): { league: number; spread: number } {
  const ids = Object.keys(weeklyScores).map(Number);
  const all = ids.flatMap((id) => weeklyScores[id]);
  const league = all.length ? all.reduce((s, v) => s + v, 0) / all.length : 100;
  let sq = 0;
  let n = 0;
  for (const id of ids) {
    const s = weeklyScores[id];
    if (!s.length) continue;
    const m = s.reduce((a, b) => a + b, 0) / s.length;
    s.forEach((v) => (sq += (v - m) ** 2));
    n += s.length - 1;
  }
  return { league, spread: n > 0 ? Math.max(Math.sqrt(sq / n), MIN_SPREAD) : DEFAULT_SPREAD };
}

/** The fitted weights for a snapshot week (the first week not yet played), clamped to the weeks fitted */
export function fittedWeights(snapshotWeek: number): { lineup: number; ppg: number; tau: number } {
  const fitted = Object.keys(strengthModel.weeks).map(Number);
  const week = Math.min(Math.max(snapshotWeek, Math.min(...fitted)), Math.max(...fitted));
  return (strengthModel.weeks as Record<string, { lineup: number; ppg: number; tau: number }>)[String(week)];
}

/**
 * The fitted model: expected score per team (the same every remaining week, playoffs
 * included), the week-to-week spread and the persistent team spread (teamSpread, one draw
 * per team per simulated season). regularWeeks are the remaining regular-season weeks the
 * lineup is averaged over. Null without a lineup for every team in some regular week.
 */
export function fittedStrength(
  weeklyScores: Record<number, number[]>,
  weeks: number[],
  regularWeeks: number[],
  lineups: Record<number, Record<number, number>>,
  snapshotWeek: number
): { meanByWeek: Record<number, Record<number, number>>; spread: number; teamSpread: number; lineupWeight: number } | null {
  const ids = Object.keys(weeklyScores).map(Number);
  const full = regularWeeks.filter((w) => lineups[w] && ids.every((id) => lineups[w][id] !== undefined));
  if (!ids.length || !full.length) return null;
  const { league, spread } = leagueLevel(weeklyScores);
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const lineup = new Map(ids.map((id) => [id, avg(full.map((w) => lineups[w][id]))]));
  const ppg = new Map(ids.map((id) => [id, weeklyScores[id].length ? avg(weeklyScores[id]) : league]));
  const lineupMean = avg([...lineup.values()]);
  const ppgMean = avg([...ppg.values()]);
  const c = fittedWeights(snapshotWeek);
  const meanByWeek: Record<number, Record<number, number>> = {};
  for (const week of weeks) {
    meanByWeek[week] = Object.fromEntries(
      ids.map((id) => [id, league + c.lineup * (lineup.get(id)! - lineupMean) + c.ppg * (ppg.get(id)! - ppgMean)])
    );
  }
  return { meanByWeek, spread, teamSpread: c.tau, lineupWeight: c.lineup };
}

/**
 * Strength uncertainty for the power rankings' ranges at a snapshot week: measured over every
 * remaining week including the playoffs (scripts/backtests/tau_playoffs.py), about 9 points all
 * season. The odds use fittedWeights' tau, measured over the regular season only, which falls to
 * 0 by week 14 because one game left can't separate strength from noise; for the odds the
 * difference stayed under the adoption bar (title Brier -0.0003 in weeks 12-14), but a range
 * that collapses to one rank would claim a certainty the model doesn't have.
 */
export function rankTau(snapshotWeek: number): number {
  const { a, b } = strengthModel.rankTau;
  return Math.sqrt(a / (Math.max(snapshotWeek, 1) + b));
}

type SingleGameWeights = { lineup: number; ppg: number; sd: number };

/**
 * Single-game weights for a snapshot week and a game weeksAhead away (1 = next week),
 * clamped to the weeks and horizons fitted (scripts/backtests/single_games.py, model E)
 */
export function singleGameWeights(snapshotWeek: number, weeksAhead: number): SingleGameWeights {
  const fitted = strengthModel.singleGame.weeks as Record<string, Record<string, SingleGameWeights>>;
  const weeks = Object.keys(fitted).map(Number);
  const byAhead = fitted[String(Math.min(Math.max(snapshotWeek, Math.min(...weeks)), Math.max(...weeks)))];
  const horizons = Object.keys(byAhead).map(Number);
  return byAhead[String(Math.min(Math.max(weeksAhead, 1), Math.max(...horizons)))];
}

/** Single-game model: each team's expected margin per week (relative to the league), the spread, and the weight on that week's lineup */
export interface GameModel {
  meanByWeek: Record<number, Record<number, number>>;
  spreadByWeek: Record<number, number>;
  lineupWeightByWeek: Record<number, number>;
}

/**
 * Single games, fitted for a single week's score rather than the rest of the season: a team's
 * score in a week is the league's plus the week's lineup weight times its lineup gap that week
 * plus a weight on its points-per-game gap, with that week's spread. Next week's lineup counts
 * heavily (about 0.8: byes, injuries and pickups are already in it); further out, points per
 * game takes over. Out of sample it beat the earlier model's single-game odds next week and 2-4
 * weeks ahead (single_games.py). Null without a lineup for every team in some remaining week.
 */
export function singleGameModel(
  weeklyScores: Record<number, number[]>,
  regularWeeks: number[],
  lineups: Record<number, Record<number, number>>,
  lastScoredWeek: number
): GameModel | null {
  const ids = Object.keys(weeklyScores).map(Number);
  const weeks = regularWeeks.filter((w) => lineups[w] && ids.every((id) => lineups[w][id] !== undefined));
  if (!ids.length || !weeks.length) return null;
  const { league } = leagueLevel(weeklyScores);
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const ppg = new Map(ids.map((id) => [id, weeklyScores[id].length ? avg(weeklyScores[id]) : league]));
  const ppgMean = avg([...ppg.values()]);
  const model: GameModel = { meanByWeek: {}, spreadByWeek: {}, lineupWeightByWeek: {} };
  for (const w of weeks) {
    const c = singleGameWeights(lastScoredWeek + 1, w - lastScoredWeek);
    const lineupMean = avg(ids.map((id) => lineups[w][id]));
    model.meanByWeek[w] = Object.fromEntries(ids.map((id) => [id, c.lineup * (lineups[w][id] - lineupMean) + c.ppg * (ppg.get(id)! - ppgMean)]));
    model.spreadByWeek[w] = c.sd;
    model.lineupWeightByWeek[w] = c.lineup;
  }
  return model;
}

export function teamStrength(
  weeklyScores: Record<number, number[]>,
  weeks: number[],
  lineups: Record<number, Record<number, number>> | null
): { meanByWeek: Record<number, Record<number, number>>; spread: number } {
  const ids = Object.keys(weeklyScores).map(Number);
  const { league, spread } = leagueLevel(weeklyScores);

  const form: Record<number, number> = {};
  for (const id of ids) {
    const s = weeklyScores[id];
    form[id] = (s.reduce((a, b) => a + b, 0) + FORM_SHRINK_WEEKS * league) / (s.length + FORM_SHRINK_WEEKS);
  }

  const meanByWeek: Record<number, Record<number, number>> = {};
  for (const week of weeks) {
    const lineup = lineups?.[week];
    const useLineups = !!lineup && ids.length > 0 && ids.every((id) => lineup[id] !== undefined);
    const lineupMean = useLineups ? ids.reduce((s, id) => s + lineup![id], 0) / ids.length : 0;
    meanByWeek[week] = {};
    for (const id of ids) {
      // Centered on the league's scoring level, so only relative strength counts
      meanByWeek[week][id] = useLineups ? league + PROJECTION_WEIGHT * (lineup![id] - lineupMean) : form[id];
    }
  }
  return { meanByWeek, spread };
}

// ---------------------------------------------------------------------------
// Simulation

/** Small seeded RNG (mulberry32) so odds don't jitter between renders */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    while (u === 0) u = next();
    const v = next();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, error < 1.5e-7) */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** The z with normalCdf(z) = p (bisection, clamped to ±6) */
export function normalQuantile(p: number): number {
  let lo = -6;
  let hi = 6;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (normalCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * A game in the week being played, as the Live tab sees it: each side's projected final (points
 * so far plus what its starters still to play are expected to add), the spread of the final
 * margin, and a's chance (the Live tab's odds, which near the end lean on each side's real
 * distribution rather than the normal margin). Once a week's games have started, the odds tools
 * use these for its games instead of the before-kickoff models.
 */
export interface LiveGameOdds {
  week: number;
  a: number;
  b: number;
  aMean: number;
  bMean: number;
  sd: number;
  aWins: number;
}

/**
 * A live game with each side's projected final moved (a trade or pickup changing who can still
 * play this week): a's chance moves as the normal margin says, from where the Live tab has it
 */
export function shiftedLiveGame(g: LiveGameOdds, aShift: number, bShift: number): LiveGameOdds {
  if (!aShift && !bShift) return g;
  const aWins = g.sd > 0.01 ? normalCdf(normalQuantile(g.aWins) + (aShift - bShift) / g.sd) : g.aWins;
  return { ...g, aMean: g.aMean + aShift, bMean: g.bMean + bShift, aWins };
}

/** The live game between two teams in a week, oriented so `a` is the first team (null if none) */
export function liveGameFor(live: LiveGameOdds[] | undefined, week: number, a: number, b: number): LiveGameOdds | null {
  const g = live?.find((x) => x.week === week && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
  if (!g) return null;
  return g.a === a ? g : { ...g, a: g.b, b: g.a, aMean: g.bMean, bMean: g.aMean, aWins: 1 - g.aWins };
}

/** Redraws for a picked result before falling back to swapping the scores (pickedScores) */
const FORCED_REDRAWS = 50;

/**
 * Both teams' scores in a game whose result is picked (the what-if picker): redrawn until the
 * picked side wins, so they come from the model given that result. Swapping the draws instead
 * would hand an underdog the favorite's score (a 100-point team picked over a 130-point one
 * would average 134 instead of 125), skewing points-for tiebreaks. Only a near-certain upset
 * runs out of tries, and then falls back to the swap.
 */
export function pickedScores(draw: () => [number, number], aWins: boolean): [number, number] {
  let [a, b] = draw();
  for (let tries = 0; (aWins ? a < b : b < a) && tries < FORCED_REDRAWS; tries++) [a, b] = draw();
  return (aWins ? a < b : b < a) ? [b, a] : [a, b];
}

/** A team's power ranking: the model's expected weekly score and how sure its rank is */
export interface TeamStrength {
  /** Expected weekly score (the fitted model's, before the persistent team uncertainty) */
  mean: number;
  /** Rank by mean (1 = strongest) */
  rank: number;
  /** 80% interval of its rank, with each team's strength drawn mean + tau * z */
  rankLow: number;
  rankHigh: number;
}

/**
 * Power rankings from the model: teams ranked by expected weekly score, with an 80% interval
 * on each rank from the model's uncertainty in true strength (rankTau): in each draw every
 * team's strength is mean + tau * z, and the teams are re-ranked.
 */
export function strengthRanks(means: Record<number, number>, tau: number, sims = 4000, seed = 2026): Record<number, TeamStrength> {
  const ids = Object.keys(means).map(Number);
  const order = [...ids].sort((a, b) => means[b] - means[a]);
  const ranks = new Map(ids.map((id) => [id, [] as number[]]));
  const normal = rng(seed);
  for (let s = 0; s < (tau > 0 ? sims : 1); s++) {
    const drawn = ids.map((id) => ({ id, v: means[id] + tau * normal() })).sort((a, b) => b.v - a.v);
    drawn.forEach((d, i) => ranks.get(d.id)!.push(i + 1));
  }
  const quantile = (v: number[], q: number) => {
    const sorted = [...v].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  };
  return Object.fromEntries(
    order.map((id, i) => [id, { mean: means[id], rank: i + 1, rankLow: quantile(ranks.get(id)!, 0.1), rankHigh: quantile(ranks.get(id)!, 0.9) }])
  );
}

/** Fewest simulated seasons with a team winning out for its win-out odds to be shown */
export const MIN_WIN_OUT_SIMS = 200;

/** Odds of each outcome, given some condition (e.g. winning this week) */
export interface OutcomeOdds {
  playoffs: number;
  division: number;
  bye: number;
  /** null if the playoffs aren't simulated */
  champion: number | null;
  /** Losing the toilet bowl; null if the toilet bowl isn't simulated */
  lastPlace: number | null;
  /** Toilet bowl seed 1 or 2 (one of the two worst teams); null if no toilet bowl */
  toiletBye: number | null;
}

export interface TeamOdds {
  rosterId: number;
  playoffs: number;
  division: number;
  bye: number;
  /** seedOdds[i] = chance of finishing as seed i + 1 */
  seedOdds: number[];
  /** Every outcome's odds after a win / loss in the next remaining week (null if no game) */
  ifWin: OutcomeOdds | null;
  ifLoss: OutcomeOdds | null;
  /** Chance of losing the toilet bowl final (null if the toilet bowl isn't simulated) */
  lastPlace: number | null;
  /** Chance of winning the championship (null if the playoffs aren't simulated) */
  champion: number | null;
  /** Chance of a toilet bowl bye: seed 1 or 2, the two worst teams (null if no toilet bowl) */
  toiletBye: number | null;
  /** Playoff odds in the simulated seasons where it wins every remaining regular-season game (null without
   * a game left, or when too few simulated seasons have it winning out to measure) */
  ifWinOut: number | null;
  /** Average wins over the remaining regular-season games */
  expectedWins: number;
}

export interface GameImpact {
  week: number;
  a: number;
  b: number;
  /** For each roster: playoff odds if a wins, if b wins */
  ifAWins: Record<number, number>;
  ifBWins: Record<number, number>;
  /**
   * One result came up in too few runs to say what it does (MIN_BRANCH_SHARE): a game all but
   * decided, live, or a huge mismatch. Its ifAWins / ifBWins aren't meaningful.
   */
  settled: boolean;
}

/** A next-week result needs this share of the runs before the odds given it are reported */
const MIN_BRANCH_SHARE = 0.005;

export interface OddsResult {
  teams: Record<number, TeamOdds>;
  nextWeekGames: GameImpact[];
  sims: number;
}

export function simulatePlayoffOdds(
  teams: OddsTeam[],
  remaining: RemainingGame[],
  format: PlayoffFormat,
  meanByWeek: Record<number, Record<number, number>>,
  spread: number,
  sims = 20000,
  seed = 2026,
  /**
   * First playoff week. When set, the 6-team playoff bracket is played out for
   * championship odds, and (if toiletBowl) the 6-team toilet bowl for last place.
   */
  playoffWeekStart?: number,
  toiletBowl = true,
  /** Persistent team uncertainty: one normal offset per team per simulated season (fittedStrength) */
  teamSpread = 0,
  /**
   * Results to hold fixed (the what-if picker): remaining-game index -> the roster that wins it.
   * Both teams still score from the model, given the picked result (pickedScores).
   */
  forced?: Record<number, number>,
  /**
   * Games in the week being played (LiveGameOdds): drawn from the live odds instead of the model,
   * so a's share of the runs is its live chance, and each side's points are around its projected
   * final (the margin and the total each with the live spread)
   */
  live?: LiveGameOdds[]
): OddsResult {
  const normal = rng(seed);
  const ids = teams.map((t) => t.rosterId);
  const simulateChampion = playoffWeekStart !== undefined && format.playoffTeams === 6 && format.byes === 2;
  const simulateToilet = playoffWeekStart !== undefined && toiletBowl && ids.length - format.playoffTeams === 6;
  // A team's expected score in a week, falling back to its average strength
  const avgMean = new Map(
    ids.map((id) => {
      const vals = Object.values(meanByWeek).map((m) => m[id]).filter((v) => v !== undefined);
      return [id, vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0];
    })
  );
  const meanFor = (week: number, id: number) => meanByWeek[week]?.[id] ?? avgMean.get(id)!;
  let offset: Map<number, number> | null = null;
  const score = (week: number, id: number, noise = normal) => meanFor(week, id) + (offset?.get(id) ?? 0) + spread * noise();
  // A picked result's redraws come from their own stream, so every other draw lines up with the
  // same run without picks (the what-if picker compares the two)
  const redrawNoise = rng(seed + 1);
  // Each live game by its index in remaining, with its chance as a shift on the margin's z
  const liveAt = remaining.map((g) => {
    const l = liveGameFor(live, g.week, g.a, g.b);
    return l && { ...l, z: normalQuantile(l.aWins) };
  });
  const liveScores = (l: NonNullable<(typeof liveAt)[number]>, noise: () => number): [number, number] => {
    // The same two draws as a modelled game, so every other game's draws line up across runs
    const zMargin = noise();
    const zTotal = noise();
    if (l.sd <= 0.01) return l.aWins >= 0.5 ? [Math.max(l.aMean, l.bMean + 0.01), l.bMean] : [l.aMean, Math.max(l.bMean, l.aMean + 0.01)];
    const margin = l.sd * (l.z + zMargin);
    const total = l.aMean + l.bMean + l.sd * zTotal;
    return [(total + margin) / 2, (total - margin) / 2];
  };
  const lastPlace = new Map(ids.map((id) => [id, 0]));
  const champion = new Map(ids.map((id) => [id, 0]));
  const toiletBye = new Map(ids.map((id) => [id, 0]));
  const nextWeek = remaining.length ? Math.min(...remaining.map((g) => g.week)) : null;
  const nextGames = remaining.filter((g) => g.week === nextWeek);

  const playoffs = new Map(ids.map((id) => [id, 0]));
  const division = new Map(ids.map((id) => [id, 0]));
  const bye = new Map(ids.map((id) => [id, 0]));
  const seedCounts = new Map(ids.map((id) => [id, new Array(format.playoffTeams).fill(0)]));
  // Next-week conditionals: [game][a won? 0 : 1] -> per-outcome counts per roster, plus sims per branch
  type Counts = Record<keyof OutcomeOdds, Map<number, number>>;
  const newCounts = (): Counts => ({
    playoffs: new Map(ids.map((id) => [id, 0])),
    division: new Map(ids.map((id) => [id, 0])),
    bye: new Map(ids.map((id) => [id, 0])),
    champion: new Map(ids.map((id) => [id, 0])),
    lastPlace: new Map(ids.map((id) => [id, 0])),
    toiletBye: new Map(ids.map((id) => [id, 0])),
  });
  const branch = nextGames.map(() => [newCounts(), newCounts()]);
  const branchN = nextGames.map(() => [0, 0]);
  const bump = (m: Map<number, number>, id: number) => m.set(id, m.get(id)! + 1);

  const winTotals = new Map(ids.map((id) => [id, 0]));
  const divTiebreak = format.hasDivisions && !!format.divisionRecordTiebreak;
  // Win out: seasons where a team won every remaining regular-season game, and made the playoffs in them
  const hasGame = new Set(remaining.flatMap((g) => [g.a, g.b]));
  const winOutN = new Map(ids.map((id) => [id, 0]));
  const winOutIn = new Map(ids.map((id) => [id, 0]));
  for (let s = 0; s < sims; s++) {
    const lost = new Set<number>();
    if (teamSpread > 0) offset = new Map(ids.map((id) => [id, teamSpread * normal()]));
    const sim = teams.map((t) => ({ ...t }));
    const byId = new Map(sim.map((t) => [t.rosterId, t]));
    const nextWinners: boolean[] = [];
    for (let gi = 0; gi < remaining.length; gi++) {
      const g = remaining[gi];
      const a = byId.get(g.a);
      const b = byId.get(g.b);
      if (!a || !b) continue;
      const winner = forced?.[gi];
      const l = liveAt[gi];
      const first: [number, number] = l ? liveScores(l, normal) : [score(g.week, g.a), score(g.week, g.b)];
      let draws = 0;
      const draw = (): [number, number] =>
        draws++ === 0 ? first : l ? liveScores(l, redrawNoise) : [score(g.week, g.a, redrawNoise), score(g.week, g.b, redrawNoise)];
      const [drawnA, sb] = winner === undefined ? first : pickedScores(draw, winner === g.a);
      // A tie goes to b below: a picked winner wins it
      const sa = winner === g.a && drawnA === sb ? drawnA + 0.01 : drawnA;
      a.pointsFor += sa;
      b.pointsFor += sb;
      if (divTiebreak) addDivisionResult(a, b, sa > sb);
      if (sa > sb) {
        a.wins++;
        b.losses++;
        lost.add(g.b);
        winTotals.set(g.a, winTotals.get(g.a)! + 1);
      } else {
        b.wins++;
        a.losses++;
        lost.add(g.a);
        winTotals.set(g.b, winTotals.get(g.b)! + 1);
      }
      if (g.week === nextWeek) nextWinners.push(sa > sb);
    }
    const { seeds, divisionWinners } = seedTeams(sim, format);
    seeds.forEach((id, i) => {
      playoffs.set(id, playoffs.get(id)! + 1);
      seedCounts.get(id)![i]++;
      if (i < format.byes) bye.set(id, bye.get(id)! + 1);
    });
    divisionWinners.forEach((id) => division.set(id, division.get(id)! + 1));
    const inSeeds = new Set(seeds);
    for (const id of hasGame) {
      if (lost.has(id) || !winOutN.has(id)) continue;
      bump(winOutN, id);
      if (inSeeds.has(id)) bump(winOutIn, id);
    }
    let champ: number | null = null;
    let last: number | null = null;
    let toiletByes: number[] = [];
    if (simulateChampion) {
      // Higher score advances: 4 v 5 and 3 v 6, then 1 and 2 host, then the final
      const w = playoffWeekStart!;
      const higher = (week: number, a: number, b: number) => (score(week, a) > score(week, b) ? a : b);
      const r1a = higher(w, seeds[3], seeds[4]);
      const r1b = higher(w, seeds[2], seeds[5]);
      champ = higher(w + 2, higher(w + 1, seeds[0], r1a), higher(w + 1, seeds[1], r1b));
      bump(champion, champ);
    }
    if (simulateToilet) {
      // Lower score advances; the final's lower scorer finishes last
      const t = toiletSeeds(sim, seeds);
      toiletByes = [t[0], t[1]];
      toiletByes.forEach((id) => bump(toiletBye, id));
      const w = playoffWeekStart!;
      const lower = (week: number, a: number, b: number) => (score(week, a) < score(week, b) ? a : b);
      const r1a = lower(w, t[3], t[4]);
      const r1b = lower(w, t[2], t[5]);
      last = lower(w + 2, lower(w + 1, t[0], r1a), lower(w + 1, t[1], r1b));
      bump(lastPlace, last);
    }
    nextWinners.forEach((aWon, gi) => {
      const side = aWon ? 0 : 1;
      branchN[gi][side]++;
      const c = branch[gi][side];
      seeds.forEach((id, i) => {
        bump(c.playoffs, id);
        if (i < format.byes) bump(c.bye, id);
      });
      divisionWinners.forEach((id) => bump(c.division, id));
      if (champ !== null) bump(c.champion, champ);
      if (last !== null) bump(c.lastPlace, last);
      toiletByes.forEach((id) => bump(c.toiletBye, id));
    });
  }

  const nextWeekGames: GameImpact[] = nextGames.map((g, gi) => {
    const ifAWins: Record<number, number> = {};
    const ifBWins: Record<number, number> = {};
    ids.forEach((id) => {
      ifAWins[id] = branchN[gi][0] ? branch[gi][0].playoffs.get(id)! / branchN[gi][0] : 0;
      ifBWins[id] = branchN[gi][1] ? branch[gi][1].playoffs.get(id)! / branchN[gi][1] : 0;
    });
    return { week: g.week, a: g.a, b: g.b, ifAWins, ifBWins, settled: Math.min(...branchN[gi]) < MIN_BRANCH_SHARE * sims };
  });

  // Every outcome's odds for a roster in one branch of a next-week game
  const branchOdds = (gi: number, side: number, id: number): OutcomeOdds => {
    const n = branchN[gi][side] || 1;
    const c = branch[gi][side];
    return {
      playoffs: c.playoffs.get(id)! / n,
      division: format.hasDivisions ? c.division.get(id)! / n : 0,
      bye: c.bye.get(id)! / n,
      champion: simulateChampion ? c.champion.get(id)! / n : null,
      lastPlace: simulateToilet ? c.lastPlace.get(id)! / n : null,
      toiletBye: simulateToilet ? c.toiletBye.get(id)! / n : null,
    };
  };

  const result: Record<number, TeamOdds> = {};
  for (const id of ids) {
    const gi = nextGames.findIndex((g) => g.a === id || g.b === id);
    // A result too rare to measure leaves no win/loss split
    const own = gi >= 0 && Math.min(...branchN[gi]) >= MIN_BRANCH_SHARE * sims ? nextGames[gi] : null;
    result[id] = {
      rosterId: id,
      playoffs: playoffs.get(id)! / sims,
      division: format.hasDivisions ? division.get(id)! / sims : 0,
      bye: bye.get(id)! / sims,
      seedOdds: seedCounts.get(id)!.map((c) => c / sims),
      // Branch 0 is "a won"
      ifWin: own ? branchOdds(gi, own.a === id ? 0 : 1, id) : null,
      ifLoss: own ? branchOdds(gi, own.a === id ? 1 : 0, id) : null,
      lastPlace: simulateToilet ? lastPlace.get(id)! / sims : null,
      champion: simulateChampion ? champion.get(id)! / sims : null,
      toiletBye: simulateToilet ? toiletBye.get(id)! / sims : null,
      ifWinOut: winOutN.get(id)! >= MIN_WIN_OUT_SIMS ? winOutIn.get(id)! / winOutN.get(id)! : null,
      expectedWins: winTotals.get(id)! / sims,
    };
  }
  return { teams: result, nextWeekGames, sims };
}

// ---------------------------------------------------------------------------
// Exact scenarios: clinched, eliminated, what each team needs

type Status = 'in' | 'out' | 'points';

/**
 * Whether team x makes the playoffs / wins its division given final wins
 * (record values), when points-for tiebreaks can go either way. 'points' means
 * it depends on the tiebreaker.
 */
export function statusFor(
  x: number,
  record: Map<number, number>,
  division: Map<number, number>,
  format: PlayoffFormat
): { playoffs: Status; division: Status } {
  const xr = record.get(x)!;
  const evaluate = (worst: boolean) => {
    const ahead = (r: number) => (worst ? r >= xr : r > xr);
    // Division title
    let wonDivision = false;
    if (format.hasDivisions) {
      wonDivision = true;
      record.forEach((r, id) => {
        if (id !== x && division.get(id) === division.get(x) && ahead(r)) wonDivision = false;
      });
    }
    if (wonDivision) return { inPlayoffs: true, wonDivision };
    // Non-division-winners finishing ahead of x: in each division, every team
    // ahead of x except that division's winner (always among them if any are)
    const aheadByDiv = new Map<number, number>();
    record.forEach((r, id) => {
      if (id !== x && ahead(r)) {
        const d = format.hasDivisions ? division.get(id)! : 0;
        aheadByDiv.set(d, (aheadByDiv.get(d) ?? 0) + 1);
      }
    });
    let aheadNonWinners = 0;
    aheadByDiv.forEach((count) => (aheadNonWinners += format.hasDivisions ? count - 1 : count));
    const divisions = format.hasDivisions ? new Set(division.values()).size : 0;
    const wildCards = format.playoffTeams - divisions;
    return { inPlayoffs: aheadNonWinners < wildCards, wonDivision };
  };
  const worst = evaluate(true);
  const best = evaluate(false);
  const combine = (w: boolean, b: boolean): Status => (w ? 'in' : b ? 'points' : 'out');
  return {
    playoffs: combine(worst.inPlayoffs, best.inPlayoffs),
    division: format.hasDivisions ? combine(worst.wonDivision, best.wonDivision) : 'out',
  };
}

/** Exact enumeration only while this many games remain (2^18 = 262,144 outcomes) */
export const MAX_ENUMERATED_GAMES = 18;

export interface TeamScenarios {
  rosterId: number;
  /** Exact: every remaining result was checked */
  exact: boolean;
  clinchedPlayoffs: boolean;
  eliminated: boolean;
  clinchedDivision: boolean;
  eliminatedFromDivision: boolean;
  /** A first-round bye whatever else happens (a top seed: format.byes); false when not checked exactly */
  clinchedBye?: boolean;
  /** Winning every remaining game guarantees a spot (exact mode only) */
  winOutAndIn: boolean | null;
  /** Winning out leaves it to points for at worst (exact mode only) */
  winOutPointsAtWorst: boolean | null;
  winOutAndDivision: boolean | null;
  /** If winning out isn't enough: single other results that would make it enough */
  helpNeeded: { winner: number; loser: number; week: number }[];
  /** Teams it could finish level with on record after winning out, where points for then decides (exact mode only) */
  winOutTies: number[];
  /** Its games left, and the fewest of them it must win to be in whatever else happens (null: none
   * is enough, or not exact); winning its next game alone is enough: that game's week */
  gamesLeft?: number;
  clinchWins?: number | null;
  nextGameClinches?: number | null;
}

/**
 * The standings and remaining schedule with the week being played's finished games counted (a live
 * game whose odds are exactly 0 or 1 is over; its projected finals are the final scores), so the
 * exact scenarios can follow the week as it's played. Games still going stay to play.
 */
export function withFinishedLive(teams: OddsTeam[], remaining: RemainingGame[], live: LiveGameOdds[], week: number): { teams: OddsTeam[]; remaining: RemainingGame[] } {
  const after = new Map(teams.map((t) => [t.rosterId, { ...t }]));
  const left: RemainingGame[] = [];
  for (const g of remaining) {
    const l = g.week === week ? liveGameFor(live, g.week, g.a, g.b) : null;
    const a = after.get(g.a);
    const b = after.get(g.b);
    if (!l || !a || !b || (l.aWins !== 0 && l.aWins !== 1)) {
      left.push(g);
      continue;
    }
    const [w, lo] = l.aWins === 1 ? [a, b] : [b, a];
    w.wins++;
    lo.losses++;
    addDivisionResult(a, b, l.aWins === 1);
    a.pointsFor += l.aMean;
    b.pointsFor += l.bMean;
  }
  return { teams: teams.map((t) => after.get(t.rosterId)!), remaining: left };
}

/** The smallest share odds are shown at while a team still has a way in (or out): reads "<0.1%" */
export const STILL_POSSIBLE = 0.0001;

/**
 * Simulated odds kept within what the exact scenarios allow: a team that isn't eliminated never
 * shows 0% (the simulation can miss a path that needs a long shot, while the page lists that path),
 * and one that hasn't clinched never shows 100%; the same for the division
 */
export function withinScenarios(odds: OddsResult, scenarios: Record<number, TeamScenarios>): OddsResult {
  const bound = (p: number, out: boolean, sure: boolean) =>
    out ? 0 : sure ? 1 : Math.min(1 - STILL_POSSIBLE, Math.max(STILL_POSSIBLE, p));
  const teams = Object.fromEntries(
    Object.entries(odds.teams).map(([id, o]) => {
      const sc = scenarios[Number(id)];
      if (!sc?.exact) return [id, o];
      return [id, { ...o, playoffs: bound(o.playoffs, sc.eliminated, sc.clinchedPlayoffs), division: bound(o.division, sc.eliminatedFromDivision, sc.clinchedDivision) }];
    })
  );
  return { ...odds, teams };
}

/**
 * The win / loss splits kept within the exact scenarios the same way (withinScenarios): a team
 * that a result wouldn't eliminate never shows 0% after it, and one it wouldn't clinch never
 * 100%. Only the games where a split reads 0% or 100% are checked, each with its result fixed.
 */
export function withinBranchScenarios(odds: OddsResult, teams: OddsTeam[], remaining: RemainingGame[], format: PlayoffFormat): OddsResult {
  const nextWeek = remaining.length ? Math.min(...remaining.map((g) => g.week)) : null;
  const edge = (v: number) => v <= 0 || v >= 1;
  const needsCheck = (id: number) => {
    const o = odds.teams[id];
    return !!o?.ifWin && !!o.ifLoss && [o.ifWin, o.ifLoss].some((b) => edge(b.playoffs) || (format.hasDivisions && edge(b.division)));
  };
  const out: OddsResult['teams'] = { ...odds.teams };
  remaining.forEach((g, gi) => {
    if (g.week !== nextWeek || !(needsCheck(g.a) || needsCheck(g.b))) return;
    const rest = remaining.filter((_, i) => i !== gi);
    for (const winner of [g.a, g.b]) {
      const after = teams.map((t) =>
        t.rosterId === g.a || t.rosterId === g.b ? { ...t, wins: t.wins + (t.rosterId === winner ? 1 : 0), losses: t.losses + (t.rosterId === winner ? 0 : 1) } : t
      );
      const sc = playoffScenarios(after, rest, format);
      for (const id of [g.a, g.b]) {
        const o = out[id];
        const s = sc[id];
        if (!o?.ifWin || !o.ifLoss || !s?.exact) continue;
        const side = id === winner ? 'ifWin' : 'ifLoss';
        const bound = (p: number, gone: boolean, sure: boolean) => (gone ? 0 : sure ? 1 : Math.min(1 - STILL_POSSIBLE, Math.max(STILL_POSSIBLE, p)));
        out[id] = {
          ...o,
          [side]: {
            ...o[side]!,
            playoffs: bound(o[side]!.playoffs, s.eliminated, s.clinchedPlayoffs),
            division: format.hasDivisions ? bound(o[side]!.division, s.eliminatedFromDivision, s.clinchedDivision) : o[side]!.division,
          },
        };
      }
    }
  });
  return { ...odds, teams: out };
}

export function playoffScenarios(teams: OddsTeam[], remaining: RemainingGame[], format: PlayoffFormat): Record<number, TeamScenarios> {
  const ids = teams.map((t) => t.rosterId);
  const base = new Map(teams.map((t) => [t.rosterId, recordValue(t)]));
  const division = new Map(teams.map((t) => [t.rosterId, t.division]));
  const games = remaining.filter((g) => base.has(g.a) && base.has(g.b));
  const result: Record<number, TeamScenarios> = {};

  if (games.length <= MAX_ENUMERATED_GAMES) {
    // Index-based for speed: up to 2^18 outcomes x 12 teams
    const T = ids.length;
    const idx = new Map(ids.map((id, i) => [id, i]));
    const baseArr = ids.map((id) => base.get(id)!);
    const divArr = ids.map((id) => division.get(id)!);
    const divisions = format.hasDivisions ? new Set(divArr).size : 0;
    const wildCards = format.playoffTeams - divisions;
    const ga = games.map((g) => idx.get(g.a)!);
    const gb = games.map((g) => idx.get(g.b)!);
    const G = games.length;
    const rec = new Float64Array(T);
    // Division ties by division record (format.divisionRecordTiebreak): each team's division
    // wins (ties half) and games, as the remaining games between division rivals go
    const divTb = format.hasDivisions && !!format.divisionRecordTiebreak;
    const sameDiv = games.map((_, i) => divTb && divArr[ga[i]] !== 0 && divArr[ga[i]] === divArr[gb[i]]);
    const dwBase = teams.map((t) => (t.divWins ?? 0) + (t.divTies ?? 0) / 2);
    const dgBase = teams.map((t) => (t.divWins ?? 0) + (t.divLosses ?? 0) + (t.divTies ?? 0));
    const dw = new Float64Array(T), dg = new Float64Array(T);
    const setDivision = (mask: number) => {
      if (!divTb) return;
      for (let j = 0; j < T; j++) { dw[j] = dwBase[j]; dg[j] = dgBase[j]; }
      for (let i = 0; i < G; i++) {
        if (!sameDiv[i]) continue;
        dw[mask & (1 << i) ? ga[i] : gb[i]]++;
        dg[ga[i]]++; dg[gb[i]]++;
      }
    };
    const dpct = (j: number) => (dg[j] ? dw[j] / dg[j] : 0);
    /** Division rival j finishes ahead of x for the division: on record, then (divTb) division record; a tie after those goes against x at worst */
    const beatsInDivision = (j: number, x: number, worst: boolean) =>
      rec[j] > rec[x] || (rec[j] === rec[x] && (divTb ? dpct(j) > dpct(x) || (worst && dpct(j) === dpct(x)) : worst));
    // Status bit flags: 1 = in, 2 = out, 4 = depends on points
    const IN = 1, OUT = 2, PTS = 4;
    const pFlags = new Uint8Array(T), dFlags = new Uint8Array(T);
    // Out of a bye in some outcome (ties on record going against it)
    const byeMissed = new Uint8Array(T);
    const winOutP = new Uint8Array(T), winOutD = new Uint8Array(T);
    const help = new Uint8Array(T * G * 2); // [x][game][a won? 0 : 1]
    const ties = new Uint8Array(T * T); // [x][j]: level on record in a win-out outcome decided by points
    // [x][k]: status over the outcomes where x wins exactly k of its games; and where it wins its next one
    const MAXK = 8;
    const byWins = new Uint8Array(T * (MAXK + 1));
    const nextWonP = new Uint8Array(T);
    // Games each team plays, as bit masks over game index, and which side it's on
    const playsMask = new Array(T).fill(0), sideAMask = new Array(T).fill(0);
    games.forEach((_, i) => {
      playsMask[ga[i]] |= 1 << i; sideAMask[ga[i]] |= 1 << i;
      playsMask[gb[i]] |= 1 << i;
    });
    // Each team's games (indices), and its next one (earliest week)
    const gamesOf: number[][] = ids.map(() => []);
    games.forEach((_, i) => {
      gamesOf[ga[i]].push(i);
      gamesOf[gb[i]].push(i);
    });
    const nextOf = gamesOf.map((gs) => (gs.length ? gs.reduce((b, i) => (games[i].week < games[b].week ? i : b), gs[0]) : -1));
    const aheadCount = new Int32Array(64);
    const status = (x: number, worst: boolean): [boolean, boolean] => {
      const xr = rec[x];
      let wonDiv = format.hasDivisions;
      for (let j = 0; j < T; j++) {
        if (j !== x && divArr[j] === divArr[x] && beatsInDivision(j, x, worst)) { wonDiv = false; break; }
      }
      if (wonDiv) return [true, true];
      aheadCount.fill(0);
      let ahead = 0;
      for (let j = 0; j < T; j++) {
        if (j !== x && (worst ? rec[j] >= xr : rec[j] > xr)) {
          ahead++;
          if (format.hasDivisions) aheadCount[divArr[j]]++;
        }
      }
      let nonWinners = ahead;
      if (format.hasDivisions) for (let d = 0; d < 64; d++) if (aheadCount[d] > 0) nonWinners--;
      return [nonWinners < wildCards, false];
    };
    /**
     * Its seed with every tie on record going against it: division winners are seeded first
     * (by record), the wild cards after them
     */
    const worstSeed = (x: number): number => {
      const xr = rec[x];
      aheadCount.fill(0);
      let ahead = 0;
      let wonDiv = format.hasDivisions;
      for (let j = 0; j < T; j++) {
        if (j === x || rec[j] < xr) continue;
        ahead++;
        if (format.hasDivisions) {
          aheadCount[divArr[j]]++;
          if (divArr[j] === divArr[x] && beatsInDivision(j, x, true)) wonDiv = false;
        }
      }
      if (!format.hasDivisions) return 1 + ahead;
      let winnersAhead = 0;
      for (let d = 0; d < 64; d++) if (d !== divArr[x] && aheadCount[d] > 0) winnersAhead++;
      return wonDiv ? 1 + winnersAhead : divisions + 1 + ahead - winnersAhead - 1;
    };
    const total = 1 << G;
    for (let mask = 0; mask < total; mask++) {
      for (let j = 0; j < T; j++) rec[j] = baseArr[j];
      for (let i = 0; i < G; i++) rec[mask & (1 << i) ? ga[i] : gb[i]]++;
      setDivision(mask);
      for (let x = 0; x < T; x++) {
        const [wIn, wDiv] = status(x, true);
        const [bIn, bDiv] = status(x, false);
        const p = wIn ? IN : bIn ? PTS : OUT;
        const d = !format.hasDivisions ? OUT : wDiv ? IN : bDiv ? PTS : OUT;
        pFlags[x] |= p; dFlags[x] |= d;
        if (format.byes > 0 && !byeMissed[x] && worstSeed(x) > format.byes) byeMissed[x] = 1;
        // How many of its games x won (its side's bit), and whether it won its next one
        let k = 0;
        for (const i of gamesOf[x]) if (!!(mask & (1 << i)) === !!(sideAMask[x] & (1 << i))) k++;
        byWins[x * (MAXK + 1) + Math.min(k, MAXK)] |= p;
        const nx = nextOf[x];
        if (nx >= 0 && !!(mask & (1 << nx)) === !!(sideAMask[x] & (1 << nx))) nextWonP[x] |= p;
        // x won all its games: its side bit set where it's team a, clear where team b
        const won = (mask & playsMask[x]) === sideAMask[x];
        if (won) {
          winOutP[x] |= p; winOutD[x] |= d;
          if (p === PTS) for (let j = 0; j < T; j++) if (j !== x && rec[j] === rec[x]) ties[x * T + j] = 1;
          for (let i = 0; i < G; i++) {
            if (playsMask[x] & (1 << i)) continue;
            help[(x * G + i) * 2 + (mask & (1 << i) ? 0 : 1)] |= p;
          }
        }
      }
    }
    for (let x = 0; x < T; x++) {
      const helpNeeded: TeamScenarios['helpNeeded'] = [];
      const winOutAndIn = winOutP[x] === IN;
      if (!winOutAndIn && pFlags[x] !== OUT) {
        for (let i = 0; i < G; i++) {
          for (let side = 0; side < 2; side++) {
            if (help[(x * G + i) * 2 + side] === IN) {
              const winner = side === 0 ? games[i].a : games[i].b;
              helpNeeded.push({ winner, loser: side === 0 ? games[i].b : games[i].a, week: games[i].week });
            }
          }
        }
      }
      result[ids[x]] = {
        rosterId: ids[x],
        exact: true,
        clinchedPlayoffs: pFlags[x] === IN,
        eliminated: pFlags[x] === OUT,
        clinchedDivision: format.hasDivisions && dFlags[x] === IN,
        eliminatedFromDivision: format.hasDivisions && dFlags[x] === OUT,
        clinchedBye: format.byes > 0 && !byeMissed[x],
        winOutAndIn,
        winOutPointsAtWorst: !winOutAndIn && (winOutP[x] & OUT) === 0,
        winOutAndDivision: format.hasDivisions ? winOutD[x] === IN : null,
        helpNeeded: helpNeeded.sort((p, q) => p.week - q.week),
        winOutTies: ids.filter((_, j) => ties[x * T + j]),
        ...(() => {
          // The fewest wins that put it in whatever else happens: every outcome with that many or more is in
          const n = Math.min(gamesOf[x].length, MAXK);
          let clinchWins: number | null = null;
          let atLeast = 0;
          for (let k = n; k >= 1; k--) {
            atLeast |= byWins[x * (MAXK + 1) + k];
            if (atLeast === IN) clinchWins = k;
            else break;
          }
          return {
            gamesLeft: gamesOf[x].length,
            clinchWins,
            nextGameClinches: nextOf[x] >= 0 && nextWonP[x] === IN ? games[nextOf[x]].week : null,
          };
        })(),
      };
    }
    return result;
  }

  // Too many games to enumerate: safe bounds that ignore who plays whom.
  // Clinched: in even if x loses out and everyone else wins out.
  // Eliminated: out even if x wins out and everyone else loses out.
  const gamesLeft = new Map(ids.map((id) => [id, games.filter((g) => g.a === id || g.b === id).length]));
  for (const x of ids) {
    const worst = new Map(ids.map((id) => [id, base.get(id)! + (id === x ? 0 : gamesLeft.get(id)!)]));
    const best = new Map(ids.map((id) => [id, base.get(id)! + (id === x ? gamesLeft.get(id)! : 0)]));
    const w = statusFor(x, worst, division, format);
    const b = statusFor(x, best, division, format);
    result[x] = {
      rosterId: x,
      exact: false,
      clinchedPlayoffs: w.playoffs === 'in',
      eliminated: b.playoffs === 'out',
      clinchedDivision: format.hasDivisions && w.division === 'in',
      eliminatedFromDivision: format.hasDivisions && b.division === 'out',
      winOutAndIn: null,
      winOutPointsAtWorst: null,
      winOutAndDivision: null,
      helpNeeded: [],
      winOutTies: [],
    };
  }
  return result;
}

// ---------------------------------------------------------------------------
// The likeliest way in

export interface PathResult {
  week: number;
  winner: number;
  loser: number;
  /** The chance of this result (the winner's chance in the game) */
  chance: number;
}

export interface PlayoffPath {
  /** The results that get it in, its own games first, then by week */
  results: PathResult[];
  /** The chance of all of them together (the games are independent) */
  chance: number;
  /** Teams it could finish level with on record along this path (depending on the other games), where points for decides; empty for a sure path */
  pointsRivals: number[];
  /** About how likely it is to win whichever of those ties it ends up in (1 for a sure path) */
  pointsChance: number;
}

export interface TeamPaths {
  /** The likeliest set of results that puts it in whatever else happens, points included */
  certain: PlayoffPath | null;
  /** The likeliest set that puts it in if it wins its ties on points for (when that's likelier all told, or the only way) */
  onPoints: PlayoffPath | null;
}

/** Candidate outcomes per team that the path search starts from (the likeliest ones it gets in with) */
const PATH_CANDIDATES = 6;

/**
 * For each team not yet clinched or eliminated: the likeliest set of results that gets it in.
 * Every outcome of the remaining games (up to MAX_ENUMERATED_GAMES) is checked; the likeliest few
 * it gets in with are each cut down to the results that matter (freeing the least likely result
 * first, kept free only if it gets in however that game goes) and the likeliest of those kept.
 * Not proven the likeliest of all such sets, but always a sure one (checked against a brute force).
 * The points version counts ties on record as won, weighing each by how likely it is: from each
 * team's expected points for the weeks left and the spread of a week's margin (independent of
 * the results, so it's rough). It's given when it's likelier all told than the sure one, or when
 * there is no sure one (the long shots: every way in runs through points). aWins[i] is a's chance
 * in remaining[i].
 */
export function likeliestPaths(
  teams: OddsTeam[],
  remaining: RemainingGame[],
  format: PlayoffFormat,
  aWins: number[],
  points: { expected: (rosterId: number, week: number) => number; marginSd: (week: number) => number },
  only?: number[]
): Record<number, TeamPaths> {
  const out: Record<number, TeamPaths> = {};
  const ids = teams.map((t) => t.rosterId);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const keep = remaining.map((g, i) => [g, i] as const).filter(([g]) => idx.has(g.a) && idx.has(g.b));
  const games = keep.map(([g]) => g);
  const pA = keep.map(([, i]) => Math.min(1, Math.max(0, aWins[i] ?? 0.5)));
  const G = games.length;
  const T = ids.length;
  // Teams are bits in a 32-bit mask below
  if (G === 0 || G > MAX_ENUMERATED_GAMES || T > 30) return out;
  const baseArr = teams.map((t) => t.wins + t.ties / 2);
  const divArr = teams.map((t) => (format.hasDivisions ? t.division : 0));
  const divisions = format.hasDivisions ? new Set(divArr).size : 0;
  const wildCards = format.playoffTeams - divisions;
  const ga = games.map((g) => idx.get(g.a)!);
  const gb = games.map((g) => idx.get(g.b)!);
  const total = 1 << G;
  const rec = new Float64Array(T);
  // Division ties by division record (format.divisionRecordTiebreak): each team's division
  // wins (ties half) and games, as the remaining games between division rivals go
  const divTb = format.hasDivisions && !!format.divisionRecordTiebreak;
  const sameDiv = games.map((_, i) => divTb && divArr[ga[i]] !== 0 && divArr[ga[i]] === divArr[gb[i]]);
  const dwBase = teams.map((t) => (t.divWins ?? 0) + (t.divTies ?? 0) / 2);
  const dgBase = teams.map((t) => (t.divWins ?? 0) + (t.divLosses ?? 0) + (t.divTies ?? 0));
  const dw = new Float64Array(T), dg = new Float64Array(T);
  const setDivision = (mask: number) => {
    if (!divTb) return;
    for (let j = 0; j < T; j++) { dw[j] = dwBase[j]; dg[j] = dgBase[j]; }
    for (let i = 0; i < G; i++) {
      if (!sameDiv[i]) continue;
      dw[mask & (1 << i) ? ga[i] : gb[i]]++;
      dg[ga[i]]++; dg[gb[i]]++;
    }
  };
  const dpct = (j: number) => (dg[j] ? dw[j] / dg[j] : 0);
  /** Division rival j finishes ahead of x for the division: on record, then (divTb) division record; a tie after those goes against x at worst */
  const beatsInDivision = (j: number, x: number, worst: boolean) =>
    rec[j] > rec[x] || (rec[j] === rec[x] && (divTb ? dpct(j) > dpct(x) || (worst && dpct(j) === dpct(x)) : worst));

  // Each outcome's chance (bit i set: a won game i), built one game at a time
  const prob = new Float64Array(total);
  prob[0] = 1;
  for (let i = 0; i < G; i++) {
    const bit = 1 << i;
    for (let m = 0; m < bit; m++) {
      prob[m | bit] = prob[m] * pA[i];
      prob[m] *= 1 - pA[i];
    }
  }
  const aheadCount = new Int32Array(64);
  const setRecords = (mask: number) => {
    for (let j = 0; j < T; j++) rec[j] = baseArr[j];
    for (let i = 0; i < G; i++) rec[mask & (1 << i) ? ga[i] : gb[i]]++;
    setDivision(mask);
  };
  /** In the playoffs at these records, with ties on record going against it (worst) or its way */
  const isIn = (x: number, worst: boolean): boolean => {
    const xr = rec[x];
    if (format.hasDivisions) {
      let wonDiv = true;
      for (let j = 0; j < T; j++) if (j !== x && divArr[j] === divArr[x] && beatsInDivision(j, x, worst)) { wonDiv = false; break; }
      if (wonDiv) return true;
    }
    aheadCount.fill(0);
    let ahead = 0;
    for (let j = 0; j < T; j++) {
      if (j !== x && (worst ? rec[j] >= xr : rec[j] > xr)) {
        ahead++;
        if (format.hasDivisions) aheadCount[divArr[j]]++;
      }
    }
    let nonWinners = ahead;
    if (format.hasDivisions) for (let d = 0; d < 64; d++) if (aheadCount[d] > 0) nonWinners--;
    return nonWinners < wildCards;
  };
  const weeksOf = [...new Set(games.map((g) => g.week))];
  const sdAll = Math.sqrt(weeksOf.reduce((t, w) => t + points.marginSd(w) ** 2, 0));
  const expectedTotal = (id: number) => weeksOf.reduce((t, w) => t + points.expected(id, w), 0);
  const finalPoints = ids.map((id, j) => teams[j].pointsFor + expectedTotal(id));

  /**
   * Find the likeliest set of results that keeps ok over every way the other games go: a result
   * stays in the set only if some way the other games go would leave it out without it. With
   * ties (the points version), a set is worth the chance of each way the other games go times
   * the chance of coming out ahead on points of whoever it ends level with then (ties[mask]:
   * those teams as bits), so it's ranked by that.
   */
  const search = (ok: Uint8Array, ties: Uint32Array | null, beatOnPoints: Float64Array | null) => {
    const pc = (bits: number) => {
      if (!beatOnPoints || !bits) return 1;
      let p = 1;
      for (let j = 0; j < T; j++) if (bits & (1 << j)) p *= beatOnPoints[j];
      return p;
    };
    const worth = (mask: number) => prob[mask] * (ties ? pc(ties[mask]) : 1);
    // The likeliest outcomes it gets in with
    const top: number[] = [];
    for (let mask = 0; mask < total; mask++) {
      if (!ok[mask] || prob[mask] <= 0) continue;
      if (top.length < PATH_CANDIDATES) top.push(mask);
      else if (worth(mask) > worth(top[top.length - 1])) top[top.length - 1] = mask;
      else continue;
      top.sort((p, q) => worth(q) - worth(p));
    }
    let best: { fixed: number; values: number; score: number } | null = null;
    for (const cand of top) {
      const chanceOf = (i: number) => (cand & (1 << i) ? pA[i] : 1 - pA[i]);
      const order = [...Array(G).keys()].sort((i, j) => chanceOf(i) - chanceOf(j));
      let free = 0;
      let score = worth(cand);
      for (const i of order) {
        const tryFree = free | (1 << i);
        const fixedPart = cand & ~tryFree;
        let all = true;
        let tryScore = 0;
        // Every way the free games can go
        for (let sub = tryFree; ; sub = (sub - 1) & tryFree) {
          if (!ok[fixedPart | sub]) { all = false; break; }
          tryScore += worth(fixedPart | sub);
          if (sub === 0) break;
        }
        if (!all) continue;
        free = tryFree;
        score = tryScore;
      }
      const fixed = (total - 1) & ~free;
      if (!best || score > best.score) best = { fixed, values: cand & fixed, score };
    }
    return best;
  };

  const toPath = (x: number, found: { fixed: number; values: number }, ties: Uint32Array | null, beatOnPoints: Float64Array | null): PlayoffPath => {
    const results: PathResult[] = [];
    let chance = 1;
    for (let i = 0; i < G; i++) {
      if (!(found.fixed & (1 << i))) continue;
      const aWon = !!(found.values & (1 << i));
      const c = aWon ? pA[i] : 1 - pA[i];
      chance *= c;
      results.push({ week: games[i].week, winner: aWon ? games[i].a : games[i].b, loser: aWon ? games[i].b : games[i].a, chance: c });
    }
    const own = (r: PathResult) => (r.winner === ids[x] || r.loser === ids[x] ? 0 : 1);
    results.sort((p, q) => own(p) - own(q) || p.week - q.week);
    // Who it could end level with where it's in only on points, over every way the free games
    // go, and its chance of winning whichever ties it gets (weighted by how likely each way is)
    let bits = 0;
    let won = 0;
    let all = 0;
    if (ties) {
      const free = (total - 1) & ~found.fixed;
      for (let sub = free; ; sub = (sub - 1) & free) {
        const m = found.values | sub;
        bits |= ties[m];
        let p = prob[m];
        all += p;
        for (let j = 0; j < T; j++) if (ties[m] & (1 << j)) p *= beatOnPoints![j];
        won += p;
        if (sub === 0) break;
      }
    }
    const rivalIdx = [...Array(T).keys()].filter((j) => bits & (1 << j));
    const pointsChance = ties && all > 0 ? won / all : 1;
    return { results, chance, pointsRivals: rivalIdx.map((j) => ids[j]), pointsChance };
  };

  const want = new Set(only ?? ids);
  for (let x = 0; x < T; x++) {
    if (!want.has(ids[x])) continue;
    const okW = new Uint8Array(total), okB = new Uint8Array(total);
    // Where it's in only by winning ties on points: the teams level with it on record, as bits
    const ties = new Uint32Array(total);
    let anyIn = false, allIn = true;
    for (let mask = 0; mask < total; mask++) {
      setRecords(mask);
      okW[mask] = isIn(x, true) ? 1 : 0;
      okB[mask] = okW[mask] || isIn(x, false) ? 1 : 0;
      if (okB[mask] && !okW[mask]) {
        let bits = 0;
        for (let j = 0; j < T; j++) if (j !== x && rec[j] === rec[x]) bits |= 1 << j;
        ties[mask] = bits;
      }
      if (okB[mask]) anyIn = true;
      if (!okW[mask]) allIn = false;
    }
    // Clinched or eliminated: nothing to say
    if (allIn || !anyIn) continue;
    // Its chance of finishing ahead of each team on points
    const beatOnPoints = new Float64Array(T);
    for (let j = 0; j < T; j++) {
      const gap = finalPoints[x] - finalPoints[j];
      beatOnPoints[j] = sdAll > 0.01 ? normalCdf(gap / sdAll) : gap > 0 ? 1 : 0;
    }
    const sure = search(okW, null, null);
    const certain = sure ? toPath(x, sure, null, null) : null;
    const tie = search(okB, ties, beatOnPoints);
    let onPoints = tie ? toPath(x, tie, ties, beatOnPoints) : null;
    // Kept when it's likelier all told, or the only way in
    if (onPoints && (!onPoints.pointsRivals.length || (certain && onPoints.chance * onPoints.pointsChance <= certain.chance))) onPoints = null;
    out[ids[x]] = { certain, onPoints };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Points-for races at the playoff line

export interface PointsRace {
  /** The team on the other side of the line with the same record */
  rival: number;
  /** Positive: x is ahead on points */
  margin: number;
  /** 'cutoff' = last spot in vs first out; 'division' = division lead */
  kind: 'cutoff' | 'division';
}

/**
 * Teams level on record across the playoff line or a division lead, where
 * points for currently decides who's in.
 */
export function pointsRaces(teams: OddsTeam[], format: PlayoffFormat): Record<number, PointsRace[]> {
  const { seeds, divisionWinners } = seedTeams(teams, format);
  const byId = new Map(teams.map((t) => [t.rosterId, t]));
  const out: Record<number, PointsRace[]> = {};
  const add = (x: number, race: PointsRace) => (out[x] ??= []).push(race);

  // Division leads decided on points
  if (format.hasDivisions) {
    divisionWinners.forEach((leaderId) => {
      const leader = byId.get(leaderId)!;
      teams
        .filter(
          (t) =>
            t.rosterId !== leaderId &&
            t.division === leader.division &&
            recordValue(t) === recordValue(leader) &&
            (!format.divisionRecordTiebreak || divisionPct(t) === divisionPct(leader))
        )
        .forEach((t) => {
          add(leaderId, { rival: t.rosterId, margin: leader.pointsFor - t.pointsFor, kind: 'division' });
          add(t.rosterId, { rival: leaderId, margin: t.pointsFor - leader.pointsFor, kind: 'division' });
        });
    });
  }

  // Last team in vs teams out with the same record
  const lastIn = byId.get(seeds[seeds.length - 1]);
  if (lastIn && !divisionWinners.has(lastIn.rosterId)) {
    teams
      .filter((t) => !seeds.includes(t.rosterId) && recordValue(t) === recordValue(lastIn))
      .forEach((t) => {
        add(lastIn.rosterId, { rival: t.rosterId, margin: lastIn.pointsFor - t.pointsFor, kind: 'cutoff' });
        add(t.rosterId, { rival: lastIn.rosterId, margin: t.pointsFor - lastIn.pointsFor, kind: 'cutoff' });
      });
  }
  return out;
}

// ---------------------------------------------------------------------------
// API response

export interface PlayoffOddsResponse {
  status: 'in_progress' | 'complete' | 'not_started';
  season: string;
  lastScoredWeek: number;
  regularSeasonEnd: number;
  playoffWeekStart: number;
  format: PlayoffFormat;
  teams: OddsTeam[];
  /** Roster IDs in seed order if the season ended now */
  seeds: number[];
  /** Toilet bowl seeds if the season ended now (worst team first) */
  toiletSeeds: number[];
  toiletBracket: ProjectedBracketGame[];
  divisionWinners: number[];
  bracket: ProjectedBracketGame[];
  odds: OddsResult | null;
  /**
   * The earlier model's odds (teamStrength, lineup weight 0.75), logged next to the fitted
   * model's for the 2026 head-to-head (scripts/backtests/PREREGISTRATION_2026.md); not shown
   */
  previousModel: Record<number, { playoffs: number; bye: number; champion: number | null }> | null;
  scenarios: Record<number, TeamScenarios>;
  pointsRaces: Record<number, PointsRace[]>;
  /**
   * Each remaining regular-season game's odds under the single-game model (singleGameModel, as
   * the trade tools' weekly odds): aWins is a's chance. Null without projections.
   */
  gameOdds: Array<{ week: number; a: number; b: number; aWins: number }> | null;
  /**
   * The single-game model's expected score for each team in each remaining regular-season week (the
   * league's average so far plus its margin): the future weeks' matchup cards. Display only; gameOdds
   * is what's logged and scored.
   */
  gamePoints?: Record<number, Record<number, number>> | null;
  /** The spread of a week's margin between two teams, by week (the single-game model's) */
  spreadByWeek?: Record<number, number> | null;
  /** The likeliest way in for each team still in the race (likeliestPaths); null when not checked */
  paths?: Record<number, TeamPaths> | null;
  /**
   * Once a game of the week being played has kicked off: its games' live odds (the Live tab's), the
   * season odds and every remaining game's odds with them, as shown. `odds` and `gameOdds` stay
   * the before-kickoff models' (what the 2026 evaluation logs and scores).
   */
  live?: {
    week: number;
    games: LiveGameOdds[];
    odds: OddsResult;
    gameOdds: NonNullable<PlayoffOddsResponse['gameOdds']> | null;
    /** The exact scenarios and points races with the week's finished games counted (withFinishedLive) */
    scenarios?: Record<number, TeamScenarios>;
    pointsRaces?: Record<number, PointsRace[]>;
    paths?: Record<number, TeamPaths> | null;
    /** Each team's points so far in the week being played */
    points?: Record<number, number>;
    fetchedAt: string;
  } | null;
  /** Power rankings from the fitted model (strengthRanks); null without projections */
  strength: Record<number, TeamStrength> | null;
  /**
   * What the playoff simulation runs on, for the what-if picker to re-run it in the browser
   * with some results fixed (remaining is in the same order as gameOdds)
   */
  model: {
    remaining: RemainingGame[];
    meanByWeek: Record<number, Record<number, number>>;
    spread: number;
    teamSpread: number;
  } | null;
  remainingWeeks: number;
  /** Remaining weeks that had projections; empty if season form only */
  projectionWeeks: number[];
  /** Once the regular season is over: the brackets as they're played, with title and last-place odds */
  run?: import('./playoffRun').PlayoffRun | null;
  generatedAt: string;
}
