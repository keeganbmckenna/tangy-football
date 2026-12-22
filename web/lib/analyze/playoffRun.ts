/**
 * The playoffs as they're played: Sleeper's own brackets (winners and losers), with each game
 * decided by what's happened. A game Sleeper has settled stands; a round's weeks already scored
 * count their points; the week being played counts its live odds (the Live tab's); weeks not
 * played yet are drawn from the model (a team's expected score that week and the spread).
 * Simulated to each team's chance of winning the title, of reaching the final, and in a toilet
 * bowl of finishing last.
 *
 * Sleeper's w on a bracket game is the team that advances: the higher score in the winners
 * bracket or a consolation bracket, the lower score in a toilet bowl (research/sleeper/RULES.md).
 * A tie goes to the better seed. A slot with no team and no link (a reseeded round not set yet)
 * is filled best seed against worst among the teams still alive.
 */

import type { SleeperBracketMatchup, SleeperMatchup } from '@/lib/types';
import { liveGameFor, normalQuantile, type LiveGameOdds } from './playoffOdds';

export type BracketKind = 'winners' | 'losers';

/**
 * The weeks a playoff round is played over (research/sleeper/RULES.md): playoff_round_type 0, one
 * week a round; 1, one week a round except a two-week final; 2, two weeks every round. finalRound
 * is the bracket's own last round.
 */
export function playoffRoundWeeks(start: number, roundType: number, round: number, finalRound: number): number[] {
  if (roundType === 2) return [start + 2 * (round - 1), start + 2 * (round - 1) + 1];
  const week = start + round - 1;
  return roundType === 1 && round === finalRound ? [week, week + 1] : [week];
}

/** The last week of the playoffs: as many rounds as it takes to get playoffTeams down to one */
export function lastPlayoffWeek(start: number, roundType: number, playoffTeams: number): number {
  const rounds = Math.max(1, Math.ceil(Math.log2(Math.max(2, playoffTeams))));
  const weeks = playoffRoundWeeks(start, roundType, rounds, rounds);
  return weeks[weeks.length - 1];
}

/**
 * A playoff week's games paired by the brackets. Until Sleeper builds the brackets into the league
 * (2026: its bracket ids still unset going into week 15) a playoff week's matchups are just the
 * schedule's next week; once it does, the bracket games are the week's matchups and everyone else
 * has none (2025). Unchanged when Sleeper's own pairs already match the brackets.
 */
export function pairByBrackets(
  matchups: SleeperMatchup[],
  week: number,
  playoffWeekStart: number,
  roundType: number,
  brackets: (SleeperBracketMatchup[] | null | undefined)[]
): SleeperMatchup[] {
  if (week < playoffWeekStart) return matchups;
  const games: [number, number][] = [];
  for (const bracket of brackets) {
    if (!bracket?.length) continue;
    const finalRound = Math.max(...bracket.map((g) => g.r));
    for (const g of bracket) {
      if (typeof g.t1 === 'number' && typeof g.t2 === 'number' && playoffRoundWeeks(playoffWeekStart, roundType, g.r, finalRound).includes(week)) games.push([g.t1, g.t2]);
    }
  }
  if (!games.length) return matchups;
  const current = new Map(matchups.map((m) => [m.roster_id, m.matchup_id]));
  if (games.every(([a, b]) => current.get(a) != null && current.get(a) === current.get(b))) return matchups;
  const paired = new Map<number, number>();
  games.forEach(([a, b], i) => {
    paired.set(a, i + 1);
    paired.set(b, i + 1);
  });
  return matchups.map((m) => ({ ...m, matchup_id: (paired.get(m.roster_id) ?? null) as number }));
}

/**
 * The brackets with each slot a played game feeds filled in: a game Sleeper hasn't settled yet
 * takes its winner and loser from its weeks' points, once every week of it is scored (2026-12-22:
 * two days after week 15, Sleeper's brackets still had no results and round 2's second teams
 * unset). The team that advances is the higher score, in a toilet bowl the lower; a tie is left
 * open. points: each scored week's points by roster.
 */
export function settledSlots(
  bracket: SleeperBracketMatchup[],
  playoffWeekStart: number,
  roundType: number,
  points: Record<number, Map<number, number>>,
  toilet: boolean
): SleeperBracketMatchup[] {
  if (!bracket.length) return bracket;
  const finalRound = Math.max(...bracket.map((g) => g.r));
  const done = new Map<number, SleeperBracketMatchup>();
  const fill = (team: SleeperBracketMatchup['t1'], from: SleeperBracketMatchup['t1_from']) => {
    if (typeof team === 'number') return team;
    const source = from?.w != null ? done.get(from.w)?.w : from?.l != null ? done.get(from.l)?.l : null;
    return typeof source === 'number' ? source : (team ?? null);
  };
  for (const g of [...bracket].sort((a, b) => a.r - b.r || a.m - b.m)) {
    const t1 = fill(g.t1, g.t1_from);
    const t2 = fill(g.t2, g.t2_from);
    let { w, l } = g;
    const weeks = playoffRoundWeeks(playoffWeekStart, roundType, g.r, finalRound);
    if ((typeof w !== 'number' || typeof l !== 'number') && typeof t1 === 'number' && typeof t2 === 'number' && weeks.every((wk) => points[wk]?.has(t1) && points[wk]?.has(t2))) {
      const total = (t: number) => weeks.reduce((sum, wk) => sum + (points[wk].get(t) ?? 0), 0);
      const [a, b] = [total(t1), total(t2)];
      if (a !== b) {
        const higher = a > b ? t1 : t2;
        const lower = a > b ? t2 : t1;
        [w, l] = toilet ? [lower, higher] : [higher, lower];
      }
    }
    done.set(g.m, { ...g, t1, t2, w, l });
  }
  return bracket.map((g) => done.get(g.m) ?? g);
}

export interface RunGame {
  bracket: BracketKind;
  /** Sleeper's game number within its bracket */
  m: number;
  r: number;
  /** The place the game decides within its bracket (1 = its final), null for a game that only advances */
  p: number | null;
  /** The NFL weeks the game is played over */
  weeks: number[];
  /** The teams, once known (settled games' teams, or placed by Sleeper) */
  t1: number | null;
  t2: number | null;
  /** Where an unknown slot's team comes from */
  t1From: { w: number } | { l: number } | null;
  t2From: { w: number } | { l: number } | null;
  /** Sleeper's result: the team that advanced (null until it's settled) */
  advanced: number | null;
  /** Chance t1 advances (null while either team is unknown); 1 or 0 once settled */
  t1Advances: number | null;
  /** Each side's points in the game so far (weeks scored plus the live week), when known */
  t1Points: number | null;
  t2Points: number | null;
}

export interface RunTeamOdds {
  rosterId: number;
  bracket: BracketKind;
  /** Still able to win its bracket's first place (the title; in a toilet bowl, last place) */
  alive: boolean;
  /** Chance of finishing first in its bracket: the title, or in a toilet bowl, last place overall */
  first: number;
  /** Chance of playing in its bracket's first-place game (the final, or the last-place game) */
  final: number;
  /**
   * Its chance of finishing first if it advances from the game it's playing in the week being played
   * (wins it; in a toilet bowl, loses it). Undefined when it has no undecided game that week (a bye).
   */
  ifAdvances?: number;
}

export interface PlayoffRun {
  /** The week being played, or next to be played */
  week: number;
  /** Each bracket's round being played (or next), null when it's finished */
  currentRound: Record<BracketKind, number | null>;
  games: RunGame[];
  teams: RunTeamOdds[];
  /** The champion and last place, once decided */
  champion: number | null;
  lastPlace: number | null;
}

export interface WeekModel {
  /** A team's expected score that week */
  mean: (rosterId: number) => number;
  /** One team's spread around it */
  sd: number;
}

export interface RunInput {
  winners: SleeperBracketMatchup[];
  losers: SleeperBracketMatchup[] | null;
  /** The losers bracket is a toilet bowl (lower score advances, its final's advancer finishes last) */
  toiletBowl: boolean;
  /** Seed by roster ID in each bracket (tiebreaks and reseeding) */
  seeds: Record<BracketKind, Record<number, number>>;
  /** The weeks a bracket's round is played over */
  roundWeeks: (bracket: BracketKind, round: number) => number[];
  /** Points scored by week (weeks fully scored only): week -> rosterId -> points */
  points: Record<number, Record<number, number>>;
  lastScoredWeek: number;
  /** The week being played, or next up */
  week: number;
  /** The week being played's games, at their live odds (from the Live tab) */
  live?: LiveGameOdds[] | null;
  /** The model for a week not played yet (null: no model, every unsettled game a coin flip) */
  model: (week: number) => WeekModel | null;
  /**
   * Strength uncertainty in the weeks the model plays: one offset per team per simulated run, this
   * sd (rankTau, measured over the playoff weeks; test 11, scripts/backtests/playoff_horizon.py)
   */
  tau?: number;
  sims?: number;
  seed?: number;
}

type From = { w: number } | { l: number };
const fromOf = (slot: SleeperBracketMatchup['t1'], link: SleeperBracketMatchup['t1_from']): From | null => {
  const f = link ?? (slot && typeof slot === 'object' ? slot : null);
  if (!f) return null;
  if (f.w != null) return { w: f.w };
  if (f.l != null) return { l: f.l };
  return null;
};
const teamOf = (slot: SleeperBracketMatchup['t1']) => (typeof slot === 'number' ? slot : null);

/** A small seeded generator of standard normals (Box-Muller) */
function normals(seed: number) {
  let s = seed >>> 0 || 1;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    const u = Math.max(uniform(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uniform());
  };
}

export function simulatePlayoffRun(input: RunInput): PlayoffRun {
  const { toiletBowl, seeds, roundWeeks, points, lastScoredWeek, week, live, model } = input;
  const sims = input.sims ?? 20000;
  const normal = normals(input.seed ?? 2026);
  const tau = input.tau ?? 0;
  // This run's strength offsets, drawn on first use
  const offsets = new Map<number, number>();
  const offset = (id: number) => {
    if (!tau) return 0;
    let o = offsets.get(id);
    if (o === undefined) offsets.set(id, (o = tau * normal()));
    return o;
  };

  const brackets: Array<[BracketKind, SleeperBracketMatchup[]]> = [['winners', input.winners]];
  if (input.losers?.length) brackets.push(['losers', input.losers]);

  const games: RunGame[] = brackets.flatMap(([bracket, list]) =>
    [...list]
      .sort((a, b) => a.r - b.r || a.m - b.m)
      .map((g) => ({
        bracket,
        m: g.m,
        r: g.r,
        p: g.p ?? null,
        weeks: roundWeeks(bracket, g.r),
        t1: teamOf(g.t1),
        t2: teamOf(g.t2),
        t1From: fromOf(g.t1, g.t1_from),
        t2From: fromOf(g.t2, g.t2_from),
        advanced: g.w ?? null,
        t1Advances: null,
        t1Points: null,
        t2Points: null,
      }))
  );

  const lowerAdvances = (b: BracketKind) => b === 'losers' && toiletBowl;
  const seedOf = (b: BracketKind, id: number) => seeds[b][id] ?? 99;
  const pointsSoFar = (g: RunGame, id: number) => {
    let total = 0;
    let any = false;
    for (const w of g.weeks) {
      if (w <= lastScoredWeek && points[w]?.[id] !== undefined) {
        total += points[w][id];
        any = true;
      }
    }
    return any ? total : null;
  };

  // One game's points over its weeks, a and b: scored weeks as they were, the live week from its
  // live odds, later weeks from the model
  const draw = (g: RunGame, a: number, b: number): [number, number] => {
    let sa = 0;
    let sb = 0;
    for (const w of g.weeks) {
      if (w <= lastScoredWeek) {
        sa += points[w]?.[a] ?? 0;
        sb += points[w]?.[b] ?? 0;
        continue;
      }
      const l = w === week ? liveGameFor(live ?? undefined, w, a, b) : null;
      if (l) {
        // As the season odds draw a live game: a's share of the runs is its live chance
        const z = normalQuantile(l.aWins);
        const zMargin = normal();
        const zTotal = normal();
        if (l.sd <= 0.01) {
          const aWon = l.aWins >= 0.5;
          sa += aWon ? Math.max(l.aMean, l.bMean + 0.01) : l.aMean;
          sb += aWon ? l.bMean : Math.max(l.bMean, l.aMean + 0.01);
        } else {
          const margin = l.sd * (z + zMargin);
          const total = l.aMean + l.bMean + l.sd * zTotal;
          sa += (total + margin) / 2;
          sb += (total - margin) / 2;
        }
        continue;
      }
      const m = model(w);
      if (m) {
        sa += m.mean(a) + offset(a) + m.sd * normal();
        sb += m.mean(b) + offset(b) + m.sd * normal();
      } else {
        sa += normal();
        sb += normal();
      }
    }
    return [sa, sb];
  };

  const decide = (g: RunGame, a: number, b: number, sa: number, sb: number) => {
    if (sa === sb) return seedOf(g.bracket, a) <= seedOf(g.bracket, b) ? a : b;
    return lowerAdvances(g.bracket) === sa < sb ? a : b;
  };

  // Rounds in order, both brackets (the losers bracket can take a winners bracket game's loser)
  const rounds = [...new Set(games.map((g) => g.r))].sort((x, y) => x - y);
  const byKey = new Map(games.map((g) => [`${g.bracket}:${g.m}`, g]));
  const firstGame = (b: BracketKind) => games.find((g) => g.bracket === b && g.p === 1) ?? null;

  const firstCount = new Map<number, number>();
  const finalCount = new Map<number, number>();
  // Teams playing an undecided game in the week being played: runs where they advance from it, and
  // where they advance and finish first
  const advNow = new Map<number, number>();
  const advNowFirst = new Map<number, number>();
  const playingNow = new Set<number>();
  const t1AdvCount = new Map<RunGame, number>();
  const playedCount = new Map<RunGame, number>();
  const bump = (m: Map<number, number>, id: number) => m.set(id, (m.get(id) ?? 0) + 1);

  for (let s = 0; s < sims; s++) {
    offsets.clear();
    const adv = new Map<RunGame, number>();
    const oth = new Map<RunGame, number>();
    const pair = new Map<RunGame, [number, number]>();
    const advancedNow: number[] = [];
    for (const r of rounds) {
      for (const [bracket] of brackets) {
        const roundGames = games.filter((g) => g.bracket === bracket && g.r === r);
        // Reseeded slots: the teams this round that aren't placed or linked, best seed against worst
        const resolve = (g: RunGame, team: number | null, from: From | null): number | null => {
          if (from) {
            const src = byKey.get(`${g.bracket}:${'w' in from ? from.w : from.l}`);
            return src ? ('w' in from ? adv.get(src) : oth.get(src)) ?? null : null;
          }
          return team;
        };
        const open = roundGames.filter((g) => (g.t1 === null && !g.t1From) || (g.t2 === null && !g.t2From));
        if (open.length) {
          const prev = games.filter((g) => g.bracket === bracket && g.r === r - 1 && g.p === null);
          const placed = new Set(roundGames.flatMap((g) => [resolve(g, g.t1, g.t1From), resolve(g, g.t2, g.t2From)]).filter((t): t is number => t !== null));
          const pool = [...prev.map((g) => adv.get(g)), ...placed]
            .filter((t): t is number => t !== undefined)
            .filter((t, i, all) => all.indexOf(t) === i)
            .sort((x, y) => seedOf(bracket, x) - seedOf(bracket, y));
          const pairs: Array<[number, number]> = [];
          while (pool.length >= 2) pairs.push([pool.shift()!, pool.pop()!]);
          for (const g of open) {
            const direct = resolve(g, g.t1, g.t1From) ?? resolve(g, g.t2, g.t2From);
            const i = direct !== null ? pairs.findIndex((p) => p.includes(direct)) : 0;
            if (i >= 0 && pairs[i]) pair.set(g, pairs.splice(i, 1)[0]);
          }
        }
        for (const g of roundGames) {
          const [a, b] = pair.get(g) ?? [resolve(g, g.t1, g.t1From), resolve(g, g.t2, g.t2From)];
          if (a === null || b === null) continue;
          let winner: number;
          if (g.advanced !== null && (g.advanced === a || g.advanced === b)) winner = g.advanced;
          else {
            const [sa, sb] = draw(g, a, b);
            winner = decide(g, a, b, sa, sb);
          }
          adv.set(g, winner);
          oth.set(g, winner === a ? b : a);
          if (g.advanced === null && g.weeks.includes(week)) {
            playingNow.add(a).add(b);
            advancedNow.push(winner);
          }
          playedCount.set(g, (playedCount.get(g) ?? 0) + 1);
          // Chance the game's first slot advances, for games with both teams set
          if (g.t1 !== null && g.t2 !== null && winner === g.t1) t1AdvCount.set(g, (t1AdvCount.get(g) ?? 0) + 1);
        }
      }
    }
    const firsts = new Set<number>();
    for (const [bracket] of brackets) {
      const f = firstGame(bracket);
      if (!f || !adv.has(f)) continue;
      firsts.add(adv.get(f)!);
      bump(firstCount, adv.get(f)!);
      bump(finalCount, adv.get(f)!);
      bump(finalCount, oth.get(f)!);
    }
    for (const id of advancedNow) {
      bump(advNow, id);
      if (firsts.has(id)) bump(advNowFirst, id);
    }
  }

  // Each game's odds and points, where its teams are known
  for (const g of games) {
    if (g.t1 === null || g.t2 === null) continue;
    if (g.advanced !== null) g.t1Advances = g.advanced === g.t1 ? 1 : 0;
    else {
      // The live chance itself when the game is one live week (no sampling noise)
      const l = g.weeks.length === 1 && g.weeks[0] === week ? liveGameFor(live ?? undefined, week, g.t1, g.t2) : null;
      const t1Wins = l ? (l.a === g.t1 ? l.aWins : 1 - l.aWins) : null;
      g.t1Advances = t1Wins !== null ? (lowerAdvances(g.bracket) ? 1 - t1Wins : t1Wins) : (t1AdvCount.get(g) ?? 0) / (playedCount.get(g) || 1);
    }
    g.t1Points = pointsSoFar(g, g.t1);
    g.t2Points = pointsSoFar(g, g.t2);
  }

  // A game of the week being played whose every starter is done: who advanced (null if any are left)
  const liveDone = (g: RunGame): number | null => {
    if (g.t1 === null || g.t2 === null || g.weeks.length !== 1 || g.weeks[0] !== week) return null;
    const l = liveGameFor(live ?? undefined, week, g.t1, g.t2);
    if (!l || (l.aWins !== 0 && l.aWins !== 1)) return null;
    const t1Won = (l.a === g.t1) === (l.aWins === 1);
    return lowerAdvances(g.bracket) === t1Won ? g.t2 : g.t1;
  };

  // Who can still finish first in each bracket, exactly: every unsettled game either way
  const canAdv = new Map<RunGame, Set<number>>();
  const canOth = new Map<RunGame, Set<number>>();
  for (const r of rounds) {
    for (const [bracket] of brackets) {
      const roundGames = games.filter((g) => g.bracket === bracket && g.r === r);
      // A reseeded slot could hold anyone still in this bracket's running
      const prevAlive = new Set(games.filter((g) => g.bracket === bracket && g.r === r - 1 && g.p === null).flatMap((g) => [...(canAdv.get(g) ?? [])]));
      const slot = (team: number | null, from: From | null): Set<number> => {
        if (from) {
          const src = byKey.get(`${bracket}:${'w' in from ? from.w : from.l}`);
          return new Set(src ? ('w' in from ? canAdv : canOth).get(src) : []);
        }
        return team !== null ? new Set([team]) : prevAlive;
      };
      for (const g of roundGames) {
        // Settled by Sleeper, or over this week (everyone done: live odds of exactly 0 or 1)
        const done = g.advanced ?? liveDone(g);
        if (done !== null) {
          const other = [g.t1, g.t2].find((t) => t !== null && t !== done);
          canAdv.set(g, new Set([done]));
          canOth.set(g, new Set(other != null ? [other] : []));
          continue;
        }
        const both = new Set([...slot(g.t1, g.t1From), ...slot(g.t2, g.t2From)]);
        canAdv.set(g, both);
        canOth.set(g, both);
      }
    }
  }
  const canFinishFirst = (b: BracketKind) => {
    const f = firstGame(b);
    return f ? canAdv.get(f) ?? new Set<number>() : new Set<number>();
  };

  // Teams in each bracket: those in its games (placed, or advancing from a settled game)
  const teams: RunTeamOdds[] = [];
  for (const [bracket] of brackets) {
    const ids = new Set(Object.keys(seeds[bracket]).map(Number));
    for (const g of games) if (g.bracket === bracket) [g.t1, g.t2].forEach((t) => t !== null && ids.add(t));
    for (const id of ids) {
      const first = (firstCount.get(id) ?? 0) / sims;
      const alive = canFinishFirst(bracket).has(id);
      const ifAdvances = alive && playingNow.has(id) && advNow.get(id) ? (advNowFirst.get(id) ?? 0) / advNow.get(id)! : undefined;
      teams.push({ rosterId: id, bracket, alive, first: alive ? first : 0, final: (finalCount.get(id) ?? 0) / sims, ...(ifAdvances !== undefined ? { ifAdvances } : {}) });
    }
  }
  teams.sort((a, b) => (a.bracket === b.bracket ? b.first - a.first || b.final - a.final : a.bracket === 'winners' ? -1 : 1));

  const currentRound = (b: BracketKind): number | null => {
    const left = games.filter((g) => g.bracket === b && g.advanced === null && g.weeks[g.weeks.length - 1] >= week);
    return left.length ? Math.min(...left.map((g) => g.r)) : null;
  };
  const settled = (b: BracketKind) => {
    const f = firstGame(b);
    return f?.advanced ?? null;
  };

  return {
    week,
    currentRound: { winners: currentRound('winners'), losers: brackets.length > 1 ? currentRound('losers') : null },
    games,
    teams,
    champion: settled('winners'),
    lastPlace: toiletBowl && brackets.length > 1 ? settled('losers') : null,
  };
}

/**
 * A finished bracket as it stood after week lastScored: results of rounds not over by then
 * cleared, and the teams they would have sent on taken out of later games.
 */
export function bracketAsOf(
  list: SleeperBracketMatchup[],
  lastScored: number,
  roundWeeks: (round: number) => number[]
): SleeperBracketMatchup[] {
  const cleared = new Set<number>();
  return [...list]
    .sort((a, b) => a.r - b.r || a.m - b.m)
    .map((g) => {
      const x = { ...g };
      const weeks = roundWeeks(g.r);
      if (weeks[weeks.length - 1] > lastScored) {
        x.w = null;
        x.l = null;
        cleared.add(g.m);
      }
      for (const side of ['t1', 't2'] as const) {
        const link = g[`${side}_from`];
        const src = link?.w ?? link?.l;
        if (src != null && cleared.has(src)) x[side] = null;
      }
      return x;
    });
}
