/**
 * A playoff week's games as people talk about them: which bracket game each matchup is ("Semifinal",
 * "Toilet bowl final", "5th place"), and what's at stake in plain words: what winning and losing
 * mean ("Winner: the final vs Cam or Nick", "Loser: the toilet bowl final"). Win and lose always
 * mean the higher and lower score, so in a toilet bowl losing is what moves a team on.
 *
 * Read from Sleeper's brackets: w is the team that advanced (the lower score in a toilet bowl),
 * links say where each game's winner and loser go next, p is the place a game decides within
 * its bracket (research/sleeper/RULES.md).
 */

import type { SleeperBracketMatchup, SleeperLeague } from '@/lib/types';
import { playoffRoundWeeks, type BracketKind } from './playoffRun';

export interface PlayoffGameInfo {
  bracket: BracketKind;
  m: number;
  r: number;
  p: number | null;
  /** "Semifinal", "Final", "3rd place", "Toilet bowl semifinal", "Last-place game"… */
  label: string;
  /** The game decides the title or last place (the brackets' first-place games) */
  isFinal: boolean;
  /** Counts toward the title or last place: the main path of either bracket (placement games don't) */
  main: boolean;
  t1: number;
  t2: number;
  /** Each team's seed in its bracket */
  seeds: Record<number, number>;
  /** What the higher score gets, and the lower */
  winner: string;
  loser: string;
}

export interface PlayoffWeek {
  week: number;
  games: PlayoffGameInfo[];
  /** Teams waiting this week for a game to come (byes) */
  byes: Array<{ rosterId: number; bracket: BracketKind }>;
  /** The round being played in each bracket ("Semifinals"), null if none this week */
  roundName: Record<BracketKind, string | null>;
}

export const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
};

const linkOf = (slot: SleeperBracketMatchup['t1'], link: SleeperBracketMatchup['t1_from']) => link ?? (slot && typeof slot === 'object' ? slot : null);
const teamOf = (slot: SleeperBracketMatchup['t1']) => (typeof slot === 'number' ? slot : null);

/**
 * The week's bracket games. kind: a toilet bowl's lower score advances and its first-place game
 * decides last place; a consolation bracket plays for the places after the playoffs.
 */
export function playoffWeek(args: {
  winners: SleeperBracketMatchup[] | null | undefined;
  losers: SleeperBracketMatchup[] | null | undefined;
  toiletBowl: boolean;
  totalTeams: number;
  roundWeeks: (bracket: BracketKind, round: number) => number[];
  week: number;
  name: (rosterId: number) => string;
  /** This week's games already over (every starter done): the higher scorer, else null */
  overWinner?: (a: number, b: number) => number | null;
}): PlayoffWeek {
  const { toiletBowl, totalTeams, roundWeeks, week, name, overWinner } = args;
  const lists: Array<[BracketKind, SleeperBracketMatchup[]]> = [];
  if (args.winners?.length) lists.push(['winners', args.winners]);
  if (args.losers?.length) lists.push(['losers', args.losers]);
  const winnersSize = new Set((args.winners ?? []).flatMap((g) => [teamOf(g.t1), teamOf(g.t2)]).filter((t) => t !== null)).size;

  const games: PlayoffGameInfo[] = [];
  const byes: PlayoffWeek['byes'] = [];
  const roundName: PlayoffWeek['roundName'] = { winners: null, losers: null };

  for (const [bracket, list] of lists) {
    const toilet = bracket === 'losers' && toiletBowl;
    const consolation = bracket === 'losers' && !toiletBowl;
    const finalRound = Math.max(...list.map((g) => g.r));
    const byM = new Map(list.map((g) => [g.m, g]));
    // Seeds: the teams Sleeper placed straight into the bracket, by round then game (its layout puts better seeds first in later rounds)
    const seeds = bracketSeeds(list);

    // The place a team gets from a placement game, over the whole league
    const overall = (p: number, advanced: boolean) => {
      if (bracket === 'winners') return advanced ? p : p + 1;
      if (toilet) return advanced ? totalTeams + 1 - p : totalTeams - p;
      return winnersSize + (advanced ? p : p + 1);
    };
    const placeName = (p: number) => {
      const best = Math.min(overall(p, true), overall(p, false));
      return `${ordinal(best)} place`;
    };
    const roundTitle = (r: number) => {
      const left = finalRound - r;
      const base = left === 0 ? 'Final' : left === 1 ? 'Semifinal' : left === 2 && list.filter((g) => g.r === r && g.p == null).length >= 4 ? 'Quarterfinal' : `Round ${r}`;
      if (toilet) return left === 0 ? 'Toilet bowl final' : `Toilet bowl ${base.toLowerCase()}`;
      if (consolation) return `Consolation ${base.toLowerCase()}`;
      return base;
    };
    const labelOf = (g: SleeperBracketMatchup) => (g.p != null && g.p !== 1 ? placeName(g.p) : roundTitle(g.r));

    // Who's in a game, or who could be: "Keegan", "Cam or Nick", "TBD"
    const who = (g: SleeperBracketMatchup, side: 't1' | 't2'): string => {
      const t = teamOf(g[side]);
      if (t !== null) return name(t);
      const link = linkOf(g[side], g[`${side}_from`]);
      const src = link && byM.get((link.w ?? link.l)!);
      if (!src) return 'TBD';
      const done = link.w != null ? src.w : src.l;
      if (done != null) return name(done);
      const a = teamOf(src.t1);
      const b = teamOf(src.t2);
      // Over this week but not settled by Sleeper yet: its result as it stands
      const higher = a !== null && b !== null && roundWeeks(bracket, src.r).includes(week) ? overWinner?.(a, b) ?? null : null;
      if (higher !== null) {
        const advanced = toilet ? (higher === a ? b! : a!) : higher;
        return name(link.w != null ? advanced : advanced === a ? b! : a!);
      }
      return a !== null && b !== null ? `${name(a)} or ${name(b)}` : 'TBD';
    };
    // Where a game's advancing team (w) or other team (l) goes next, in words
    const next = (g: SleeperBracketMatchup, kind: 'w' | 'l'): string | null => {
      for (const n of list) {
        for (const side of ['t1', 't2'] as const) {
          const link = linkOf(n[side], n[`${side}_from`]);
          if (link?.[kind] !== g.m) continue;
          const other = who(n, side === 't1' ? 't2' : 't1');
          const label = labelOf(n);
          if (n.p != null && n.p !== 1) return `${label} game`;
          const theLabel = n.p === 1 ? (toilet ? 'the toilet bowl final' : consolation ? 'the consolation final' : 'the final') : label.toLowerCase();
          return `${theLabel} vs ${other}`;
        }
      }
      return null;
    };

    const inWeek = list.filter((g) => roundWeeks(bracket, g.r).includes(week));
    if (inWeek.length) {
      const r = Math.min(...inWeek.map((g) => g.r));
      roundName[bracket] = r === finalRound && bracket === 'winners' ? 'Championship' : plural(roundTitle(r));
    }
    for (const g of inWeek) {
      const t1 = teamOf(g.t1);
      const t2 = teamOf(g.t2);
      if (t1 === null || t2 === null) continue;
      const advance = next(g, 'w');
      const other = next(g, 'l');
      let winner: string;
      let loser: string;
      if (g.p != null) {
        // A placement game: the places themselves (the title and last place said outright)
        const hi = overall(g.p, !toilet);
        const lo = overall(g.p, toilet);
        winner = bracket === 'winners' && g.p === 1 ? 'champion' : ordinal(hi);
        loser = toilet && g.p === 1 ? `last place` : bracket === 'winners' && g.p === 1 ? 'runner-up' : ordinal(lo);
      } else if (toilet) {
        winner = other ? `safe, ${other}` : 'safe';
        loser = advance ?? 'plays on';
      } else {
        winner = advance ?? 'advances';
        loser = other ?? 'out';
      }
      games.push({
        bracket,
        m: g.m,
        r: g.r,
        p: g.p ?? null,
        label: labelOf(g),
        isFinal: g.p === 1 && (bracket === 'winners' || toilet),
        main: g.p == null || g.p === 1,
        t1,
        t2,
        seeds,
        winner,
        loser,
      });
    }
    // Byes: in the bracket's first week, its seeded teams without a game
    const playing = new Set(inWeek.flatMap((g) => [teamOf(g.t1), teamOf(g.t2)]));
    const firstWeek = Math.min(...list.map((g) => roundWeeks(bracket, g.r)[0]));
    if (week === firstWeek) {
      for (const t of Object.keys(seeds).map(Number).sort((a, b) => seeds[a] - seeds[b])) if (!playing.has(t)) byes.push({ rosterId: t, bracket });
    }
  }
  // The championship bracket's games, then the toilet bowl's (each final first), then placement games
  const rank = (g: PlayoffGameInfo) => (g.main ? (g.bracket === 'winners' ? 0 : 2) + (g.isFinal ? 0 : 1) : g.bracket === 'winners' ? 4 : 5);
  games.sort((a, b) => rank(a) - rank(b) || (a.p ?? 0) - (b.p ?? 0) || a.m - b.m);
  return { week, games, byes, roundName };
}

const plural = (title: string) => (title.endsWith('Final') || title.endsWith('final') ? (title.includes('Semifinal') || title.includes('semifinal') || title.includes('Quarterfinal') || title.includes('quarterfinal') ? `${title}s` : title) : title);

/** Seeds in a Sleeper bracket: its directly placed teams, in the layout Sleeper uses for its size */
export function bracketSeeds(list: SleeperBracketMatchup[]): Record<number, number> {
  const LAYOUT: Record<number, Record<string, number>> = {
    2: { '1:t1': 1, '1:t2': 2 },
    4: { '1:t1': 1, '1:t2': 4, '2:t1': 2, '2:t2': 3 },
    5: { '1:t1': 4, '1:t2': 5, '2:t1': 1, '3:t1': 2, '3:t2': 3 },
    6: { '1:t1': 4, '1:t2': 5, '2:t1': 6, '2:t2': 3, '3:t1': 1, '4:t1': 2 },
    7: { '1:t1': 4, '1:t2': 5, '2:t1': 2, '2:t2': 7, '3:t1': 3, '3:t2': 6, '4:t1': 1 },
    8: { '1:t1': 1, '1:t2': 8, '2:t1': 4, '2:t2': 5, '3:t1': 3, '3:t2': 6, '4:t1': 2, '4:t2': 7 },
  };
  const direct = list.flatMap((g) =>
    (['t1', 't2'] as const)
      .filter((side) => typeof g[side] === 'number' && !g[`${side}_from`])
      .map((side) => [`${g.m}:${side}`, g[side] as number] as const)
  );
  const layout = LAYOUT[direct.length];
  if (!layout) return {};
  return Object.fromEntries(direct.filter(([key]) => key in layout).map(([key, id]) => [id, layout[key]]));
}

/** A league's playoff week from its Sleeper data (null before the playoffs or without a bracket) */
export function leaguePlayoffWeek(
  data: { league: SleeperLeague; winnersBracket?: SleeperBracketMatchup[] | null; losersBracket?: SleeperBracketMatchup[] | null; rosters: unknown[] },
  week: number,
  name: (rosterId: number) => string,
  overWinner?: (a: number, b: number) => number | null
): PlayoffWeek | null {
  const settings = data.league.settings ?? {};
  const start = settings.playoff_week_start ?? 15;
  if (week < start || !data.winnersBracket?.length) return null;
  const finalRound = (list: SleeperBracketMatchup[] | null | undefined) => Math.max(0, ...(list ?? []).map((g) => g.r));
  const finals = { winners: finalRound(data.winnersBracket), losers: finalRound(data.losersBracket) };
  return playoffWeek({
    winners: data.winnersBracket,
    losers: data.losersBracket,
    toiletBowl: (settings.playoff_type ?? 0) === 0,
    totalTeams: data.rosters.length,
    roundWeeks: (b, r) => playoffRoundWeeks(start, settings.playoff_round_type ?? 0, r, finals[b]),
    week,
    name,
    overWinner,
  });
}

/**
 * A bracket's teams before the odds load: those still on its path to first (its final and the
 * games leading to it: in a toilet bowl, the team that scored less moves on) and those out of it
 */
export function pathTeams(bracket: SleeperBracketMatchup[] | null | undefined): { alive: number; out: number } {
  const games = bracket ?? [];
  const all = new Set(games.flatMap((g) => [g.t1, g.t2]).filter((t): t is number => typeof t === 'number'));
  const path = games.filter((g) => g.p == null || g.p === 1);
  const lost = new Set(path.map((g) => g.l).filter((t): t is number => typeof t === 'number'));
  const onPath = new Set(path.flatMap((g) => [g.t1, g.t2]).filter((t): t is number => typeof t === 'number' && !lost.has(t)));
  return { alive: onPath.size, out: all.size - onPath.size };
}
