/**
 * What Ask is doing while an answer is on its way, in words (the waiting line in components/ask/AskTab.tsx):
 * read from the tables its latest search touched, so "Going over the trades" rather than "Searching (3)".
 */

const TOPICS: [RegExp, string][] = [
  [/^Team outlook/, "Working out the team's outlook"],
  [/^Read the docs/, "Reading how the site works"],
  [/^Why the odds/, 'Breaking down the odds'],
  [/^Trade check/, 'Running the trade through the model'],
  [/^Lineups/, 'Pulling up the lineups'],
  [/\b(odds_now|scenarios_now|help_now|paths_now|seeds_now|rooting_now|brackets_now|games_left|strength_now)\b/, 'Running the playoff math'],
  [/\b(odds_by_week|game_win_odds|odds_accuracy_\w+)\b/, 'Going back through the odds'],
  [/\b(live_now)\b/, "Checking this week's games"],
  [/\b(trade_sides|trade_players|transactions|transaction_\w+)\b/, 'Going over the trades'],
  [/\b(waiver_pickups|faab_spent)\b/, 'Checking the waiver wire'],
  [/\b(draft_picks|draft_results)\b/, 'Looking back at the drafts'],
  [/\b(luck|all_play)\b/, 'Measuring the luck'],
  [/\b(lineups|starters|player_weeks|players|players_now|rosters_now)\b/, 'Checking player scores'],
  [/\b(legacy_champions|legacy_teams|manager_careers)\b/, 'Opening the record books'],
  [/\b(games|team_weeks|team_seasons)\b/, 'Digging through the scores'],
];

/** The latest search, in words; before any search, thinking */
export function activityFor(sql: string | undefined): string {
  if (!sql) return 'Thinking';
  for (const [re, words] of TOPICS) if (re.test(sql)) return words;
  return 'Looking through the records';
}
