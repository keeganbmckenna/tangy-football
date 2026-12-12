/**
 * Trade finder: given one team, search its trades with every other manager
 * for ones that help it without hurting the trade partner.
 *
 * Sizes: 1-for-1, 1-for-2 and 2-for-1, 2-for-2, 3-for-1 and 1-for-3, 3-for-2
 * and 2-for-3, 3-for-3, from each roster's most valuable players, or every player in a
 * deep search (kickers, defenses and players in IR slots aren't traded here; a deep search also
 * keeps at every stage the trades the quick one would, so it finds at least as much). Three
 * stages, each narrowing the field:
 *
 *  1. Screen every trade with each player's average expected points: both
 *     teams' best lineups before and after (microseconds per trade).
 *  2. Re-score the best few hundred week by week (byes count), with the
 *     roster moves the trade forces (drops, free-agent pickups), and the
 *     expected wins the playoff model gives each team over its real schedule.
 *  3. Simulate the finalists' seasons (the playoff model, same random draws as
 *     without the trade) and keep trades where the partner's playoff and title
 *     odds don't drop and its odds of losing the toilet bowl don't rise (or,
 *     with minPartnerGain, where its playoff or title odds rise that much; a
 *     negative minPartnerGain lets them fall, and the toilet bowl odds rise, by
 *     less than that).
 *
 * Optional market filter (FantasyCalc redraft values): skip trades the market
 * sees as clearly lopsided against the partner. Values aren't additive:
 * managers pay a premium for the best player in a deal (a 2-for-1 has cost
 * about 1.36x the star's value in real trades), so packages are compared on a
 * 1.75-norm of their values, which reproduces that premium.
 */

import { bestLineup, simulatePlayoffOdds, type OddsResult } from './playoffOdds';
import {
  expectedWins as expectedWinsFor,
  playoffWeekEdge,
  meansAfterTrade,
  type TradeModel,
  rosterAfterTrade,
  type TradeDataResponse,
} from './trade';

export const TRADE_SIZES: Array<[number, number]> = [
  [1, 1], [1, 2], [2, 1], [2, 2], [3, 1], [1, 3], [3, 2], [2, 3], [3, 3],
];
/** Players per roster the finder trades from */
export const POOL_SIZE = 10;
const SHORTLIST = 200;
const FINALISTS = 20;
/** Trades per page of results */
export const SHOWN = 8;
/** Most finalists / shown trades with any one manager, so the list covers several partners */
const FINALISTS_PER_PARTNER = 4;
const SHOWN_PER_PARTNER = 2;
/** A partner may lose this much projected lineup (pts/wk) in the screen; the odds decide in the end */
const PARTNER_LINEUP_SLACK = 0.5;
/**
 * When the partner may lose odds: how much more projected lineup (pts/wk) and expected wins the
 * earlier stages let it lose per point of odds, generously (a trade costing a team 6.7 pts/wk cost
 * it 4.5 playoff points), so the simulation, not the screen, decides
 */
const LINEUP_PER_POINT = 2.5;
const WINS_PER_POINT = 0.1;
/** Changes smaller than this (in probability) count as no change for the partner */
const ODDS_TOLERANCE = 0.005;
const MARKET_NORM = 1.75;
/** The partner must get back at least this share of the market value it gives */
export const MARKET_FAIR_SHARE = 0.85;
const NOT_TRADED = new Set(['K', 'DEF']);

export interface FinderOptions {
  marketFilter: boolean;
  /** Search every player on both rosters instead of each roster's POOL_SIZE most valuable (slower) */
  deep?: boolean;
  /** Only trades with this manager */
  partner?: number | null;
  /** Only trades that bring back at least one player at these positions (any when empty or missing) */
  getPositions?: string[];
  /** My players that aren't traded or dropped */
  keep?: string[];
  /** Most players on either side (1 to 3) */
  maxPlayers?: number;
  /** Least my playoff or title odds must rise (probability; any rise when missing) */
  minGain?: number;
  /**
   * Least the partner's playoff or title odds must rise (probability); when missing, they only
   * mustn't fall; negative, they may fall (and its toilet-bowl odds rise) by less than that
   */
  minPartnerGain?: number;
  /** Trades to show (SHOWN when missing); a bigger limit searches proportionally deeper */
  limit?: number;
  sims?: number;
  finalSims?: number;
  seed?: number;
}

export interface OddsLine {
  playoffs: number;
  champion: number | null;
  lastPlace: number | null;
  expectedWins: number;
}

export interface FoundTrade {
  partner: number;
  /** Your players going to the partner */
  gives: string[];
  /** The partner's players coming to you */
  gets: string[];
  size: string;
  /** Expected lineup points per remaining week (playoffs included), before -> after */
  lineup: { me: [number, number]; partner: [number, number] };
  odds: { me: [OddsLine, OddsLine]; partner: [OddsLine, OddsLine] };
  /**
   * FantasyCalc value sums: what you give and what you get; fair: whether the partner gets
   * enough back (the filter), mine: whether you do (a warning, since the model may see a
   * reason to pay more)
   */
  market: { give: number; get: number; fair: boolean | null; mine: boolean | null };
  /** Forced roster moves */
  moves: { meDrops: string[]; meAdds: string[]; partnerDrops: string[]; partnerAdds: string[] };
}

export interface FinderProgress {
  stage: 'screening' | 'rescoring' | 'simulating' | 'done';
  done: number;
  total: number;
}

const combos = <T,>(items: T[], k: number): T[][] => {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]) => {
    if (acc.length === k) {
      out.push(acc);
      return;
    }
    for (let i = start; i < items.length; i++) pick(i + 1, [...acc, items[i]]);
  };
  pick(0, []);
  return out;
};

/** Market value of a package: a 1.75-norm, so one star outweighs the same total spread over pieces */
export function packageValue(values: number[]): number {
  return Math.pow(values.reduce((s, v) => s + Math.pow(Math.max(v, 0), MARKET_NORM), 0), 1 / MARKET_NORM);
}

/** Whether the partner gets back enough market value for what it gives (null if neither side is valued) */
export function marketFair(partnerGives: number[], partnerGets: number[]): boolean | null {
  const give = packageValue(partnerGives);
  if (give === 0) return null;
  return packageValue(partnerGets) >= MARKET_FAIR_SHARE * give;
}

const oddsLine = (o: OddsResult, id: number): OddsLine => ({
  playoffs: o.teams[id].playoffs,
  champion: o.teams[id].champion,
  lastPlace: o.teams[id].lastPlace,
  expectedWins: o.teams[id].expectedWins,
});

/**
 * Trades for `me` that help it without hurting the partner, best first.
 * onProgress is called as each stage advances.
 */
export function findTrades(
  data: TradeDataResponse,
  me: number,
  options: FinderOptions,
  onProgress: (p: FinderProgress) => void = () => {}
): FoundTrade[] {
  const { inputs } = data;
  const sims = options.sims ?? 3000;
  const finalSims = options.finalSims ?? 10000;
  const seed = options.seed ?? 2026;
  // Every week left, the fantasy playoffs included: a player who helps most in the playoff weeks counts
  const weeks = inputs.weeks;
  const value = (p: string) => data.players[p]?.value ?? 0;
  const keep = options.keep ?? [];
  // One manager picked: the caps that spread the list across managers don't apply
  const onePartner = options.partner != null;
  const getPositions = options.getPositions?.length ? new Set(options.getPositions) : null;
  const sizes = TRADE_SIZES.filter(([g, r]) => Math.max(g, r) <= (options.maxPlayers ?? 3));
  const limit = Math.max(options.limit ?? SHOWN, 1);
  // Each page of results (load more) widens every stage by as much again; a minimum gain
  // turns away more finalists, so those searches simulate twice as many
  const pages = Math.ceil(limit / SHOWN);
  const mutual = (options.minPartnerGain ?? 0) > 0;
  /** How much the partner's odds may fall (probability) */
  const partnerLoss = Math.max(0, -(options.minPartnerGain ?? 0));
  const lineupSlack = PARTNER_LINEUP_SLACK + LINEUP_PER_POINT * partnerLoss * 100;
  const finalistCount = FINALISTS * pages * (mutual || partnerLoss > 0 || (options.minGain ?? 0) > 0 ? 2 : 1);

  // Stage 1: screen with season-average expected points
  const avg: Record<string, { position: string; points: number }> = {};
  for (const [p, position] of Object.entries(inputs.positions)) {
    avg[p] = { position, points: weeks.reduce((s, w) => s + (inputs.projections[p]?.[w] ?? 0), 0) / Math.max(weeks.length, 1) };
  }
  const lineup = (players: string[]) => bestLineup(players, avg, inputs.rosterPositions).total;
  const fullPool = (id: number) =>
    (inputs.rosters[id] ?? [])
      .filter((p) => avg[p] && !NOT_TRADED.has(avg[p].position) && !(inputs.reserve?.[id] ?? []).includes(p) && !(id === me && keep.includes(p)))
      .sort((a, b) => avg[b].points - avg[a].points);
  const pool = (id: number) => fullPool(id).slice(0, options.deep ? undefined : POOL_SIZE);
  // The quick search's players: a deep search keeps every trade the quick one would consider at
  // each stage, so it finds at least what the quick one does (more trades that only screen well
  // could otherwise crowd them out of the shortlist and the finalists)
  const quickPool = new Map([me, ...data.teams.map((t) => t.rosterId)].map((id) => [id, new Set(fullPool(id).slice(0, POOL_SIZE))]));
  const isQuick = (c: { partner: number; gives: string[]; gets: string[] }) =>
    c.gives.every((p) => quickPool.get(me)!.has(p)) && c.gets.every((p) => quickPool.get(c.partner)!.has(p));
  /** The deep search's picks plus the quick search's own (in rank order, no repeats) */
  // When the partner may lose odds, trades that cost it too much can fill every shortlist and all
  // fail the simulation: each stage also keeps what it would pick among trades that don't hurt it
  const withStrict = <T extends { partner: number; gives: string[]; gets: string[]; strict: boolean }>(pick: (list: T[]) => T[], list: T[]): T[] => {
    if (partnerLoss <= 0) return pick(list);
    const key = (c: T) => `${c.partner}|${c.gives.join(',')}|${c.gets.join(',')}`;
    const chosen = new Set([...pick(list), ...pick(list.filter((c) => c.strict))].map(key));
    return list.filter((c) => chosen.has(key(c)));
  };
  const withQuick = <T extends { partner: number; gives: string[]; gets: string[]; strict: boolean }>(pick0: (list: T[]) => T[], list: T[]): T[] => {
    const pick = (l: T[]) => withStrict(pick0, l);
    const key = (c: T) => `${c.partner}|${c.gives.join(',')}|${c.gets.join(',')}`;
    // 3-for-3 trades screen well on lineup gain but rarely survive the odds: each stage also keeps
    // what it would pick without them, so adding the size never crowds out a smaller trade
    const smaller = (c: T) => !(c.gives.length === 3 && c.gets.length === 3);
    const lists = [list, list.filter(smaller)];
    if (options.deep) lists.push(list.filter(isQuick), list.filter((c) => isQuick(c) && smaller(c)));
    const chosen = new Set(lists.flatMap((l) => pick(l)).map(key));
    return list.filter((c) => chosen.has(key(c)));
  };
  const packages = (players: string[]) => Object.fromEntries([1, 2, 3].map((k) => [k, combos(players, k)])) as Record<number, string[][]>;

  const partners = data.teams.map((t) => t.rosterId).filter((id) => id !== me && (options.partner == null || id === options.partner));
  const myRoster = inputs.rosters[me] ?? [];
  const myPackages = packages(pool(me));
  const myBefore = lineup(myRoster);
  const total = partners.reduce((s, id) => {
    const theirs = packages(pool(id));
    return s + sizes.reduce((n, [g, r]) => n + myPackages[g].length * theirs[r].length, 0);
  }, 0);

  // rank: my lineup gain, or when both must gain, the smaller of the two gains
  /** strict: passes the screen without the partner's allowed loss */
  type Screened = { partner: number; gives: string[]; gets: string[]; gain: number; rank: number; strict: boolean };
  const screened: Screened[] = [];
  let checked = 0;
  for (const partner of partners) {
    const theirRoster = inputs.rosters[partner] ?? [];
    const theirPackages = packages(pool(partner));
    const theirBefore = lineup(theirRoster);
    for (const [g, r] of sizes) {
      for (const gives of myPackages[g]) {
        const myKept = myRoster.filter((p) => !gives.includes(p));
        for (const gets of theirPackages[r]) {
          checked++;
          if (getPositions && !gets.some((p) => getPositions.has(avg[p].position))) continue;
          if (options.marketFilter && marketFair(gets.map(value), gives.map(value)) === false) continue;
          const gain = lineup([...myKept, ...gets]) - myBefore;
          if (gain <= 0) continue;
          const theirGain = lineup([...theirRoster.filter((p) => !gets.includes(p)), ...gives]) - theirBefore;
          if (theirGain < (mutual ? 1e-9 : -lineupSlack)) continue;
          screened.push({ partner, gives, gets, gain, rank: mutual ? Math.min(gain, theirGain) : gain, strict: mutual || theirGain >= -PARTNER_LINEUP_SLACK });
        }
      }
      onProgress({ stage: 'screening', done: checked, total });
    }
  }

  // Stage 2: week by week, with forced roster moves and expected wins
  // Best screened trades, at most a fifth of the shortlist from any one partner
  const shortlistOf = (list: Screened[]) => {
    const perPartner = new Map<number, number>();
    return list
      .filter((c) => {
        const n = perPartner.get(c.partner) ?? 0;
        if (!onePartner && n >= (SHORTLIST * pages) / 5) return false;
        perPartner.set(c.partner, n + 1);
        return true;
      })
      .slice(0, SHORTLIST * pages);
  };
  const shortlist = withQuick(shortlistOf, screened.sort((a, b) => b.rank - a.rank));
  // The regular season's games left and the playoff weeks (trade.ts playoffWeekEdge)
  const expectedWins = (id: number, m: TradeModel) =>
    expectedWinsFor(id, data.remaining, m) + playoffWeekEdge(id, inputs.weeks, data.regularSeasonEnd, m, data.model);
  const avgLineup = (players: string[]) => {
    const byWeek = weeks.map((w) => {
      const week = Object.fromEntries(
        players.filter((p) => inputs.positions[p]).map((p) => [p, { position: inputs.positions[p], points: inputs.projections[p]?.[w] ?? 0 }])
      );
      return bestLineup(players, week, inputs.rosterPositions).total;
    });
    return byWeek.reduce((s, v) => s + v, 0) / Math.max(byWeek.length, 1);
  };
  const baseWins = Object.fromEntries(data.teams.map((t) => [t.rosterId, expectedWins(t.rosterId, data.model)]));

  type Rescored = Screened & {
    means: TradeModel;
    winGain: number;
    lineup: FoundTrade['lineup'];
    moves: FoundTrade['moves'];
  };
  const rescored: Rescored[] = [];
  shortlist.forEach((c, i) => {
    const mine = rosterAfterTrade(inputs, { rosterId: me, sends: c.gives, receives: c.gets, keep });
    const theirs = rosterAfterTrade(inputs, { rosterId: c.partner, sends: c.gets, receives: c.gives }, mine.added);
    const { model } = meansAfterTrade(data.model, inputs, [mine, theirs]);
    const winGain = expectedWins(me, model) - baseWins[me];
    const partnerWinGain = expectedWins(c.partner, model) - baseWins[c.partner];
    const lineupMine: [number, number] = [avgLineup(mine.before), avgLineup(mine.after)];
    const lineupTheirs: [number, number] = [avgLineup(theirs.before), avgLineup(theirs.after)];
    const partnerOk = mutual
      ? partnerWinGain > 0
      : lineupTheirs[1] - lineupTheirs[0] >= -lineupSlack && partnerWinGain > -(0.1 + WINS_PER_POINT * partnerLoss * 100);
    if (winGain > 0 && partnerOk) {
      rescored.push({
        ...c,
        strict: mutual || (lineupTheirs[1] - lineupTheirs[0] >= -PARTNER_LINEUP_SLACK && partnerWinGain > -0.1),
        means: model,
        winGain,
        lineup: { me: lineupMine, partner: lineupTheirs },
        moves: { meDrops: mine.dropped, meAdds: mine.added, partnerDrops: theirs.dropped, partnerAdds: theirs.added },
      });
    }
    if (i % 20 === 19) onProgress({ stage: 'rescoring', done: i + 1, total: shortlist.length });
  });

  // One trade per pairing of key players (drop near-duplicates that only differ
  // by throw-ins), and a few per manager
  const distinctOf = (list: Rescored[]) => {
    const seen = new Set<string>();
    const finalistsPer = new Map<number, number>();
    return list
      .filter((c) => {
        const key = `${c.partner}:${c.gives[0]}:${c.gets[0]}`;
        const n = finalistsPer.get(c.partner) ?? 0;
        if (seen.has(key) || (!onePartner && n >= (finalistCount / FINALISTS) * FINALISTS_PER_PARTNER)) return false;
        seen.add(key);
        finalistsPer.set(c.partner, n + 1);
        return true;
      })
      .slice(0, finalistCount);
  };
  const distinct = withQuick(distinctOf, rescored.sort((a, b) => b.winGain - a.winGain));

  // Stage 3: simulate the finalists on the same draws as the baseline
  const simulate = (m: TradeModel, n: number) =>
    simulatePlayoffOdds(data.teams, data.remaining, data.format, m.season.meanByWeek, m.season.spread, n, seed, data.playoffWeekStart, data.hasToiletBowl, m.season.teamSpread, undefined, m.live?.games);
  const base = simulate(data.model, sims);
  const tolerance = Math.max(ODDS_TOLERANCE, partnerLoss);
  const notHurt = (b: OddsLine, a: OddsLine) =>
    a.playoffs >= b.playoffs - tolerance &&
    (a.champion ?? 0) >= (b.champion ?? 0) - tolerance &&
    (a.lastPlace ?? 0) <= (b.lastPlace ?? 0) + tolerance;
  /** The largest gain of the three: playoff odds, title odds, or (with a toilet bowl) staying out of last place */
  const gain = (b: OddsLine, a: OddsLine) =>
    Math.max(a.playoffs - b.playoffs, (a.champion ?? 0) - (b.champion ?? 0), (b.lastPlace ?? 0) - (a.lastPlace ?? 0));
  /** Everything a team plays for: in the playoffs, the title, and out of last place */
  const aimedFor = (o: OddsLine) => o.playoffs + (o.champion ?? 0) - (o.lastPlace ?? 0);
  const partnerPasses = (b: OddsLine, a: OddsLine) => notHurt(b, a) && (!mutual || gain(b, a) >= options.minPartnerGain!);
  const minePasses = (b: OddsLine, a: OddsLine) =>
    aimedFor(a) > aimedFor(b) && gain(b, a) >= (options.minGain ?? 0);
  const finalists: Array<Rescored & { score: number }> = [];
  distinct.forEach((c, i) => {
    const after = simulate(c.means, sims);
    const meB = oddsLine(base, me);
    const meA = oddsLine(after, me);
    if (partnerPasses(oddsLine(base, c.partner), oddsLine(after, c.partner)) && minePasses(meB, meA)) {
      finalists.push({ ...c, score: aimedFor(meA) - aimedFor(meB) });
    }
    onProgress({ stage: 'simulating', done: i + 1, total: distinct.length + limit });
  });

  // The ones shown get a bigger simulation (the analyzer runs 20,000)
  const shownPer = new Map<number, number>();
  const shown = finalists
    .sort((a, b) => b.score - a.score)
    .filter((c) => {
      const n = shownPer.get(c.partner) ?? 0;
      shownPer.set(c.partner, n + 1);
      return onePartner || n < SHOWN_PER_PARTNER * pages;
    })
    .slice(0, limit);
  const fullBase = simulate(data.model, finalSims);
  const results: FoundTrade[] = [];
  shown.forEach((c, i) => {
    const after = simulate(c.means, finalSims);
    const partnerB = oddsLine(fullBase, c.partner);
    const partnerA = oddsLine(after, c.partner);
    onProgress({ stage: 'simulating', done: distinct.length + i + 1, total: distinct.length + limit });
    const mine: [OddsLine, OddsLine] = [oddsLine(fullBase, me), oddsLine(after, me)];
    if (!partnerPasses(partnerB, partnerA) || !minePasses(...mine)) return;
    results.push({
      partner: c.partner,
      gives: c.gives,
      gets: c.gets,
      size: `${c.gives.length}-for-${c.gets.length}`,
      lineup: c.lineup,
      odds: { me: mine, partner: [partnerB, partnerA] },
      market: {
        give: c.gives.reduce((s, p) => s + value(p), 0),
        get: c.gets.reduce((s, p) => s + value(p), 0),
        fair: marketFair(c.gets.map(value), c.gives.map(value)),
        mine: marketFair(c.gives.map(value), c.gets.map(value)),
      },
      moves: c.moves,
    });
  });
  onProgress({ stage: 'done', done: 1, total: 1 });
  return results;
}
