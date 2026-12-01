/**
 * Where an Ask answer may link: tabs and sections of the site, and managers' History pages. Shared
 * by the prompt (lib/chat/ask.ts) and the answers' links (components/ui/ChatMarkdown.tsx), which
 * render only these: an answer drawn from data managers can edit (team names) never links away.
 */

export const LINKS: Array<{ label: string; href: string }> = [
  { label: 'Overview', href: '/' },
  { label: 'Live', href: '/?tab=live' },
  { label: 'Playoffs', href: '/?tab=postseason' },
  { label: 'Playoff odds', href: '/?tab=postseason#playoffs-odds' },
  { label: 'What each team needs', href: '/?tab=postseason#playoffs-needs' },
  { label: 'Games ahead', href: '/?tab=postseason#playoffs-games' },
  { label: 'What if', href: '/?tab=postseason#playoffs-whatif' },
  { label: 'Brackets', href: '/?tab=postseason#playoffs-bracket' },
  { label: 'Stats', href: '/?tab=stats' },
  { label: 'Rosters and trades', href: '/?tab=rosters' },
  { label: 'Draft', href: '/?tab=draft' },
  { label: 'History', href: '/?tab=history' },
];

/** A link an answer may carry: one of LINKS, or a manager's History page */
export function allowedLink(href: string): boolean {
  return LINKS.some((l) => l.href === href) || /^\/\?tab=history&manager=\d{1,24}$/.test(href);
}


/** Open a site link in place: the app's back/forward handling switches the tab and scrolls to the section */
export function navigateTo(href: string) {
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
