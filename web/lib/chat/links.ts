/**
 * Where an Ask answer may link, and the anchors the site's sections carry. A link points at the
 * specific thing an answer is about: one game (its lineups and game flow chart), a manager's page, or
 * a section of a tab, in the season the answer is about, scrolled to. Shared by the prompt (which
 * lists the destinations), the server (which checks a link's game, manager and season are real
 * before it's clickable) and the answers' links (components/ui/ChatMarkdown.tsx), which render only
 * these: an answer drawn from data managers can edit (team names) never links away.
 */

/** A section's anchor from its title: "Lifetime Luck" -> lifetime-luck (SectionCard's default id) */
export function sectionAnchor(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export type LinkTab = 'overview' | 'live' | 'postseason' | 'stats' | 'rosters' | 'draft' | 'history';

/** Each tab's sections an answer can scroll to, and what's there (for the prompt) */
export const LINK_SECTIONS: Record<LinkTab | 'manager', Record<string, string>> = {
  overview: {
    standings: 'division standings (or overall)',
    'wild-card-race': 'the wild card race',
    'weekly-matchups': "a week's games (a game link opens one)",
    'power-rankings': "power rankings (the season being played)",
    'season-in-review': "each manager's season in a page (finished seasons)",
    'who-wins-it-all': 'title and last-place odds (during the playoffs)',
    'this-week': "the playoff week's games (during the playoffs)",
  },
  live: {},
  postseason: {
    'playoffs-odds': 'playoff odds now',
    'playoffs-needs': 'what each team needs',
    'playoffs-games': 'games ahead and their odds',
    'playoffs-whatif': 'what if: pick results, see the odds',
    'playoffs-bracket': 'the bracket if the season ended now',
    'odds-week-by-week': "each team's odds week by week",
    'how-accurate-are-the-odds': "how the site's odds have done",
  },
  stats: {
    'weekly-scores': 'every team\'s score each week',
    'cumulative-scores': "points piling up through the season (a toggle shows each week against the median)",
    'standings-over-time': 'standings week by week (a toggle shows power rank)',
    'weekly-ranks': "each team's rank each week",
    'score-distribution': 'how scores spread',
    luck: 'luck: record against what the scoring deserved, close games',
    'schedule-luck-distribution': 'records under every possible schedule',
  },
  rosters: {
    waivers: "the season's waiver and free-agent moves",
    'player-leaders': 'top players by position',
    'points-by-position': "each team's points by position",
    'lineup-efficiency': 'how close each team got to its best lineup',
    'versus-projections': 'scores against projections',
    'waiver-finder': 'the waiver finder (during the regular season)',
  },
  draft: {
    'draft-board': 'the draft board',
    'draft-results': 'how each pick turned out',
    'draft-core': "each team's core from the draft",
  },
  history: {
    champions: 'every champion',
    'all-time-standings': 'all-time standings',
    'head-to-head': 'head-to-head records between managers',
    rivalries: 'the closest rivalries',
    'record-book': 'the record book',
    trades: 'every trade, every season, judged at the time and since',
    'lifetime-luck': "each manager's luck over every season",
  },
  manager: {
    'season-by-season': "the manager's seasons",
    'head-to-head': 'their record against each manager',
    highlights: 'their best and worst',
    decisions: 'their lineup and roster decisions',
  },
};

export type ParsedLink =
  | { kind: 'game'; season: string; week: number; matchup: number }
  | { kind: 'page'; tab: LinkTab; season: string | null; manager: string | null; anchor: string | null };

/**
 * A link an answer may carry, read: one game (?season=&week=&matchup=), a manager's page
 * (?tab=history&manager=, maybe a season), or a tab, maybe in a season, maybe scrolled to one of
 * its sections (#anchor). Anything else (another site, another shape): null.
 */
export function parseLink(href: string): ParsedLink | null {
  if (!href.startsWith('/') || href.startsWith('//')) return null;
  const hashAt = href.indexOf('#');
  const anchor = hashAt >= 0 ? href.slice(hashAt + 1) : null;
  const pathQuery = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const qAt = pathQuery.indexOf('?');
  if ((qAt >= 0 ? pathQuery.slice(0, qAt) : pathQuery) !== '/') return null;
  const params = new URLSearchParams(qAt >= 0 ? pathQuery.slice(qAt + 1) : '');
  const keys = [...params.keys()];
  const season = params.get('season');
  if (season !== null && !/^\d{4}$/.test(season)) return null;
  // One game
  if (params.has('matchup') || params.has('week')) {
    const week = Number(params.get('week'));
    const matchup = Number(params.get('matchup'));
    const ok = keys.every((k) => ['season', 'week', 'matchup'].includes(k)) && season && Number.isInteger(week) && week >= 1 && week <= 18 && Number.isInteger(matchup) && matchup >= 1 && !anchor;
    return ok ? { kind: 'game', season: season!, week, matchup } : null;
  }
  if (!keys.every((k) => ['tab', 'season', 'manager'].includes(k))) return null;
  const tab = (params.get('tab') ?? 'overview') as LinkTab;
  if (!(tab in LINK_SECTIONS) || tab === ('manager' as LinkTab)) return null;
  const manager = params.get('manager');
  if (manager !== null && (tab !== 'history' || !/^\d{1,24}$/.test(manager))) return null;
  if (anchor !== null && !(anchor in LINK_SECTIONS[manager ? 'manager' : tab])) return null;
  return { kind: 'page', tab, season, manager, anchor };
}

export function allowedLink(href: string): boolean {
  return parseLink(href) !== null;
}

/** The links an answer's text holds ([label](href)), in order */
export function linksIn(text: string): string[] {
  return [...text.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)].map((m) => m[1]);
}

/** How to write each link, for the prompt */
export function linkGuide(): string {
  const tabs = Object.entries(LINK_SECTIONS)
    .filter(([tab]) => tab !== 'manager')
    .map(([tab, sections]) => {
      const base = tab === 'overview' ? '/' : `/?tab=${tab}`;
      const list = Object.entries(sections).map(([a, what]) => `#${a} (${what})`).join(', ');
      return `- ${base}${list ? `: ${list}` : ''}`;
    })
    .join('\n');
  const manager = Object.entries(LINK_SECTIONS.manager).map(([a, what]) => `#${a} (${what})`).join(', ');
  return `- One game (its lineups, box scores and how its win odds swung): /?season=<season>&week=<week>&matchup=<games.matchup_id>
- A manager's page: /?tab=history&manager=<manager_id>, with a section: ${manager}
- A tab, with &season=<season> for another season than the current one (e.g. /?tab=draft&season=2023#draft-results), and a section to scroll to:
${tabs}`;
}

/** Open a site link in place: the app's back/forward handling switches the tab and scrolls to the section */
export function navigateTo(href: string) {
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * Which of an answer's links point somewhere real: the game, manager and season exist (exists:
 * the database's check). The rest show as plain text, so a made-up matchup never opens a wrong game.
 */
export function checkLinks(
  text: string,
  exists: { game: (season: string, week: number, matchup: number) => boolean; manager: (id: string) => boolean; season: (season: string) => boolean }
): string[] {
  return [...new Set(linksIn(text))].filter((href) => {
    const link = parseLink(href);
    if (!link) return false;
    if (link.kind === 'game') return exists.game(link.season, link.week, link.matchup);
    if (link.season && !exists.season(link.season)) return false;
    if (link.manager && !exists.manager(link.manager)) return false;
    return true;
  });
}
