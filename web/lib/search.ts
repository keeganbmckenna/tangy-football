/**
 * The site's search (components/SearchDialog.tsx): matching and ranking, run in the browser on
 * every keystroke over the index from /api/search (lib/searchIndex.ts) plus the site's own tabs
 * and sections.
 *
 * Order: how well the name matches (the whole name, then the start of a name, then anywhere in it,
 * then a near miss for a typo), and among equal matches, players by points this season (then
 * Sleeper's popularity rank). Retired players, and players with no NFL team, come after everyone
 * playing.
 */

import type { SearchIndex, SearchManager, SearchPlayer } from '@/lib/searchIndex';

export type SearchKind = 'player' | 'manager' | 'page';

/** A tab, or a card on one (its title as the card shows it: search scrolls to the card with that title) */
export interface SitePage {
  tab: string;
  /** The card's title; none for the tab itself */
  section?: string;
  name: string;
  /** Other words people might search for it by */
  aliases?: string[];
  /** Where it is, or what it is */
  sub: string;
  icon: string;
}

export type SearchResult =
  | { kind: 'player'; key: string; tier: number; player: SearchPlayer }
  | { kind: 'manager'; key: string; tier: number; manager: SearchManager; via?: string }
  | { kind: 'page'; key: string; tier: number; page: SitePage }
  | { kind: 'season'; key: string; tier: number; season: string };

/** The site's cards, by tab (titles as the cards show them, or how they end: "Week 14 Matchups" is Matchups) */
export const SITE_SECTIONS: Array<Omit<SitePage, 'sub'>> = [
  { tab: 'overview', section: 'Season in Review', name: 'Season in Review', icon: '📖', aliases: ['recap', 'review'] },
  { tab: 'overview', section: 'Division Standings', name: 'Division Standings', icon: '🏆', aliases: ['standings', 'divisions', 'table'] },
  { tab: 'overview', section: 'Wild Card Race', name: 'Wild Card Race', icon: '🎯', aliases: ['wildcard', 'standings'] },
  { tab: 'overview', section: 'Weekly Matchups', name: 'Weekly Matchups', icon: '🏈', aliases: ['matchups', 'games', 'scores', 'lineups', 'week'] },
  { tab: 'overview', section: 'Power Rankings', name: 'Power Rankings', icon: '📊', aliases: ['rankings', 'power'] },
  { tab: 'live', section: 'Matchups', name: 'Live Matchups', icon: '🔴', aliases: ['live scores', 'win odds', 'now'] },
  { tab: 'live', section: 'Live Standings', name: 'Live Standings', icon: '📊', aliases: ['standings'] },
  { tab: 'live', section: 'Live Play-All', name: 'Live Play-All', icon: '🔴', aliases: ['play all', 'all play'] },
  { tab: 'postseason', section: 'If the Season Ended Now', name: 'If the Season Ended Now', icon: '🏆', aliases: ['projected bracket', 'seeds', 'seeding'] },
  { tab: 'postseason', section: 'Playoff Odds', name: 'Playoff Odds', icon: '🎲', aliases: ['odds', 'chances', 'simulation', 'title odds'] },
  { tab: 'postseason', section: 'Games Ahead', name: 'Games Ahead', icon: '📅', aliases: ['schedule', 'remaining games', 'strength of schedule'] },
  { tab: 'postseason', section: 'What Each Team Needs', name: 'What Each Team Needs', icon: '🧮', aliases: ['clinch', 'eliminated', 'scenarios', 'magic number'] },
  { tab: 'postseason', section: 'What If', name: 'What If', icon: '🔮', aliases: ['scenarios', 'pick winners'] },
  { tab: 'postseason', section: 'Odds Week by Week', name: 'Odds Week by Week', icon: '📈', aliases: ['odds history', 'odds chart'] },
  { tab: 'postseason', section: 'How Accurate Are the Odds?', name: 'How Accurate Are the Odds?', icon: '🎯', aliases: ['accuracy', 'calibration', 'odds accuracy'] },
  { tab: 'postseason', section: 'Who Wins It All', name: 'Who Wins It All', icon: '🏆', aliases: ['title odds', 'championship odds'] },
  { tab: 'postseason', section: 'Playoff Bracket', name: 'Playoff Bracket', icon: '🏆', aliases: ['bracket', 'championship'] },
  { tab: 'postseason', section: 'Toilet Bowl', name: 'Toilet Bowl', icon: '🚽', aliases: ['last place', 'loser bracket', 'consolation'] },
  { tab: 'stats', section: 'Weekly Scores', name: 'Weekly Scores', icon: '📈', aliases: ['scores', 'points'] },
  { tab: 'stats', section: 'Weekly Ranks', name: 'Weekly Ranks', icon: '🔥', aliases: ['heatmap', 'play all', 'all play', 'ranks'] },
  { tab: 'stats', section: 'Score Distribution', name: 'Score Distribution', icon: '📊', aliases: ['boom', 'bust', 'consistency', 'spread'] },
  { tab: 'stats', section: 'Standings Over Time', name: 'Standings Over Time', icon: '📉', aliases: ['rank over time', 'bump chart'] },
  { tab: 'stats', section: 'Cumulative Scores', name: 'Cumulative Scores', icon: '📈', aliases: ['total points', 'points for'] },
  { tab: 'stats', section: 'Luck', name: 'Luck', icon: '🍀', aliases: ['lucky', 'unlucky', 'expected wins', 'play all'] },
  { tab: 'stats', section: 'Schedule Luck Distribution', name: 'Schedule Luck', icon: '🎯', aliases: ['schedule luck', 'random schedules'] },
  { tab: 'rosters', section: 'Trade Analyzer', name: 'Trade Analyzer', icon: '🔄', aliases: ['trade', 'trade calculator', 'trade values'] },
  { tab: 'rosters', section: 'Trade Finder', name: 'Trade Finder', icon: '🔎', aliases: ['trade ideas', 'trade'] },
  { tab: 'rosters', section: 'Waiver Finder', name: 'Waiver Finder', icon: '🧲', aliases: ['waivers', 'free agents', 'pickups', 'faab', 'adds'] },
  { tab: 'rosters', section: 'Waiver Analyzer', name: 'Waiver Analyzer', icon: '🧲', aliases: ['add drop', 'faab', 'pickups'] },
  { tab: 'rosters', section: 'Lineup Assistant', name: 'Lineup Assistant', icon: '🧑‍🏫', aliases: ['start sit', 'lineup', 'who to start'] },
  { tab: 'rosters', section: 'Lineup Efficiency', name: 'Lineup Efficiency', icon: '📐', aliases: ['bench points', 'optimal lineup', 'start sit'] },
  { tab: 'rosters', section: 'Player Leaders', name: 'Player Leaders', icon: '⭐', aliases: ['top players', 'best players'] },
  { tab: 'rosters', section: 'Points by Position', name: 'Points by Position', icon: '🧩', aliases: ['positions'] },
  { tab: 'rosters', section: 'Versus Projections', name: 'Versus Projections', icon: '🎯', aliases: ['projections', 'over under'] },
  { tab: 'rosters', section: 'Waivers', name: 'Waiver Report', icon: '🧲', aliases: ['waivers', 'faab', 'pickups', 'waiver wire'] },
    { tab: 'draft', section: 'Draft', name: 'Draft Board', icon: '📋', aliases: ['draft', 'picks', 'auction'] },
  { tab: 'draft', section: 'Draft Core', name: 'Draft Core', icon: '🎯', aliases: ['draft grades'] },
  { tab: 'draft', section: 'Draft Results', name: 'Draft Results', icon: '📊', aliases: ['draft grades', 'best pick'] },
  { tab: 'history', section: 'Champions', name: 'Champions', icon: '🏆', aliases: ['winners', 'titles', 'trophy', 'past champions'] },
  { tab: 'history', section: 'All-Time Standings', name: 'All-Time Standings', icon: '📋', aliases: ['all time', 'career', 'records'] },
  { tab: 'history', section: 'Head to Head', name: 'Head to Head', icon: '⚔️', aliases: ['h2h', 'versus', 'vs'] },
  { tab: 'history', section: 'Rivalries', name: 'Rivalries', icon: '🔥', aliases: ['rivals', 'rivalry'] },
  { tab: 'history', section: 'Trades', name: 'Trade History', icon: '🔁', aliases: ['trades', 'trade grades', 'past trades'] },
  { tab: 'history', section: 'Record Book', name: 'Record Book', icon: '📖', aliases: ['records', 'highest score', 'blowouts', 'lowest score'] },
  { tab: 'history', section: 'Lifetime Luck', name: 'Lifetime Luck', icon: '🍀', aliases: ['luck', 'career luck'] },
];

/** Lowercase, without accents or punctuation (so "ja'marr" finds Ja'Marr and "dk" finds D.K.) */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Whether a and b are at most one typo apart: a letter wrong, missing, extra, or two swapped */
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length || i === b.length) return true;
  const [x, y] = [a.slice(i + 1), b.slice(i + 1)];
  const swapped = a.length === b.length && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  return swapped || x === y || a.slice(i) === y || x === b.slice(i);
}

/**
 * How well a name matches the query (normalized): 0 the whole name, 1 the start of the name or of
 * one of its words (every query word found that way), 2 anywhere in it, 3 a near miss (a typo in
 * one word), or null for no match
 */
export function matchTier(name: string, query: string): number | null {
  if (!query) return null;
  const n = normalize(name);
  if (!n) return null;
  if (n === query) return 0;
  const words = n.split(' ');
  const parts = query.split(' ');
  if (n.startsWith(query) || parts.every((p) => words.some((w) => w.startsWith(p)))) return 1;
  // "ja marr" for "jamarr", "mccaffrey" inside the joined name
  if (n.includes(query) || n.replace(/ /g, '').includes(query.replace(/ /g, ''))) return 2;
  // A typo in a word of four letters or more (each other word still matching)
  const typo = parts.every((p) => words.some((w) => w.startsWith(p) || (p.length >= 4 && (oneEdit(p, w) || oneEdit(p, w.slice(0, p.length))))));
  return typo ? 3 : null;
}

/** Best tier over several names (a manager's name and each team name) */
function bestTier(names: Array<string | null | undefined>, query: string): { tier: number; at: number } | null {
  let best: { tier: number; at: number } | null = null;
  names.forEach((n, at) => {
    if (!n) return;
    const tier = matchTier(n, query);
    if (tier !== null && (!best || tier < best.tier)) best = { tier, at };
  });
  return best;
}

/** Retired, or with no NFL team (Sleeper leaves many retired players marked active): after everyone playing */
const out = (p: SearchPlayer) => (p.x || !p.t ? 1 : 0);

/** Players for a query, best first */
export function searchPlayers(players: SearchPlayer[], query: string, limit: number): SearchResult[] {
  const q = normalize(query);
  if (!q) return [];
  const found: Array<{ p: SearchPlayer; tier: number }> = [];
  for (const p of players) {
    const tier = matchTier(p.n, q) ?? (p.p === 'DEF' && p.i.toLowerCase() === q ? 0 : null);
    if (tier !== null) found.push({ p, tier });
  }
  found.sort(
    (a, b) =>
      // Near misses after every real match, retired players after active ones
      Number(a.tier === 3) - Number(b.tier === 3) ||
      out(a.p) - out(b.p) ||
      a.tier - b.tier ||
      (b.p.s ?? 0) - (a.p.s ?? 0) ||
      (a.p.r ?? Infinity) - (b.p.r ?? Infinity) ||
      a.p.n.localeCompare(b.p.n)
  );
  return found.slice(0, limit).map(({ p, tier }) => ({ kind: 'player', key: `p:${p.i}`, tier: tier + 2 * out(p), player: p }));
}

/** Managers for a query (by name, first name or any team name they've used) */
export function searchManagers(managers: SearchManager[], query: string, limit: number): SearchResult[] {
  const q = normalize(query);
  if (!q) return [];
  const found: Array<{ m: SearchManager; tier: number; via?: string }> = [];
  for (const m of managers) {
    const best = bestTier([m.firstName, m.name, ...m.teams], q);
    if (!best) continue;
    found.push({ m, tier: best.tier, via: best.at >= 2 ? m.teams[best.at - 2] : undefined });
  }
  found.sort((a, b) => a.tier - b.tier || b.m.to.localeCompare(a.m.to) || a.m.name.localeCompare(b.m.name));
  return found.slice(0, limit).map(({ m, tier, via }) => ({ kind: 'manager', key: `m:${m.userId}`, tier, manager: m, via }));
}

/** Tabs and cards for a query (by name, or a word people use for it) */
export function searchPages(pages: SitePage[], query: string, limit: number): SearchResult[] {
  const q = normalize(query);
  if (!q) return [];
  const found: Array<{ page: SitePage; tier: number }> = [];
  for (const page of pages) {
    const name = matchTier(page.name, q);
    const alias = bestTier(page.aliases ?? [], q);
    // A word people use for it counts a step below its own name
    const tier = Math.min(name ?? Infinity, alias ? Math.min(alias.tier + 1, 3) : Infinity);
    if (tier !== Infinity) found.push({ page, tier });
  }
  // Tabs before their cards at the same match
  found.sort((a, b) => a.tier - b.tier || Number(!!a.page.section) - Number(!!b.page.section));
  return found.slice(0, limit).map(({ page, tier }) => ({ kind: 'page', key: `s:${page.tab}:${page.section ?? ''}`, tier, page }));
}

export function searchSeasons(seasons: string[], query: string): SearchResult[] {
  const q = query.trim();
  if (!/^\d{2,4}$/.test(q)) return [];
  return seasons.filter((s) => s.startsWith(q) || s.endsWith(q)).slice(0, 3).map((season) => ({ kind: 'season', key: `y:${season}`, tier: season === q ? 0 : 1, season }));
}

export type SearchFilter = 'all' | SearchKind;

export interface SearchGroup {
  kind: SearchKind | 'season';
  label: string;
  results: SearchResult[];
}

/**
 * Everything for a query, in groups: with no filter a few of each kind, the group with the best
 * match first; with a filter, many of that kind
 */
export function search(index: SearchIndex | null, pages: SitePage[], seasons: string[], query: string, filter: SearchFilter): SearchGroup[] {
  const all = filter === 'all';
  const groups: SearchGroup[] = [];
  if (all || filter === 'page') {
    groups.push({ kind: 'season', label: 'Seasons', results: searchSeasons(seasons, query) });
    groups.push({ kind: 'page', label: 'Pages', results: searchPages(pages, query, all ? 4 : 30) });
  }
  if (index && (all || filter === 'manager')) groups.push({ kind: 'manager', label: 'Managers', results: searchManagers(index.managers, query, all ? 4 : 30) });
  if (index && (all || filter === 'player')) groups.push({ kind: 'player', label: 'Players', results: searchPlayers(index.players, query, all ? 8 : 50) });
  const best = (g: SearchGroup) => Math.min(...g.results.map((r) => r.tier));
  // Stable: at the same best match, seasons, pages, managers, then players
  return groups.filter((g) => g.results.length).sort((a, b) => best(a) - best(b));
}
