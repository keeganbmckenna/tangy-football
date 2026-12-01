/**
 * The Ask chat's tools: run_sql (the league database, read-only), team_outlook (a team's playoff
 * picture in one call), read_doc (how the site works); and the guard for a tool call a model writes
 * out as text instead of making.
 */

import type { DatabaseSync } from 'node:sqlite';
import { runQuery } from '@/lib/chat/leagueDb';
import { CHAT_DOCS } from '@/lib/chat/docs.generated';

/** A tool call written out in a model's own markup instead of made (DeepSeek's DSML, MiniMax's, generic XML) */
export const TOOL_MARKUP = /<｜DSML｜|<\|DSML\||<tool_call>|<invoke name=|\]<\]minimax\[>\[|<function_calls>/;

export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'run_sql',
      description: 'Run one read-only SQLite SELECT on the league database. Returns columns and up to 100 rows.',
      parameters: { type: 'object', properties: { sql: { type: 'string', description: 'A single SELECT statement, with a LIMIT' } }, required: ['sql'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'team_outlook',
      description:
        "One team's current-season playoff picture in a single call: chances (and after a win or loss), what's clinched, the likeliest way in, results that would help, games to root for, games left. Use it for any question about a team's playoff chances or what it needs.",
      parameters: { type: 'object', properties: { roster_id: { type: 'integer', description: "The team's roster_id this season" } }, required: ['roster_id'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_doc',
      description: "Read a section of the site's docs (how the site and its numbers work). Give the doc id and the section heading.",
      parameters: {
        type: 'object',
        properties: { doc: { type: 'string', description: 'Doc id' }, section: { type: 'string', description: 'Section heading' } },
        required: ['doc', 'section'],
      },
    },
  },
];

/**
 * One team's playoff picture right now, in a single call (team_outlook): its chances and what a win
 * or loss does, what's certain, the likeliest way in as the Playoffs tab words it, the results that
 * would help, the games to root for and its games left. Names filled in.
 */
export function teamOutlook(db: DatabaseSync, rosterId: number): { ok: true; outlook: Record<string, unknown> } | { ok: false; error: string } {
  const one = (sql: string) => {
    const r = runQuery(db, sql);
    return r.ok ? r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))) : [];
  };
  const info = one('SELECT season, phase, last_scored_week, week_being_played, regular_season_end FROM now_info LIMIT 1')[0];
  if (!info) return { ok: false, error: 'No current-season data right now.' };
  const id = Math.trunc(rosterId);
  const season = String(info.season).replace(/'/g, '');
  const name = (col: string) => `(SELECT team_name FROM teams WHERE season = '${season}' AND roster_id = ${col})`;
  const team = one(`SELECT roster_id, team_name, wins, losses, ties, points_for FROM teams WHERE season = '${season}' AND roster_id = ${id}`)[0];
  if (!team) return { ok: false, error: `No team with roster_id ${id} in ${season}.` };
  return {
    ok: true,
    outlook: {
      season: info,
      team,
      seed_if_it_ended_now: one(`SELECT seed, division_leader FROM seeds_now WHERE roster_id = ${id}`)[0] ?? null,
      chances: one(`SELECT playoffs, division, bye, title, last_place, if_win_playoffs, if_loss_playoffs, if_win_out_playoffs FROM odds_now WHERE roster_id = ${id}`)[0] ?? null,
      certain: one(`SELECT clinched_playoffs, eliminated, clinched_division, clinched_bye, win_out_and_in, win_out_points_at_worst, games_left, wins_to_clinch FROM scenarios_now WHERE roster_id = ${id}`)[0] ?? null,
      likeliest_way_in: one(`SELECT kind, chance, text FROM paths_now WHERE roster_id = ${id}`),
      help_with_winning_out: one(`SELECT week, ${name('winner_roster_id')} AS winner, ${name('loser_roster_id')} AS loser FROM help_now WHERE roster_id = ${id} LIMIT 6`),
      root_for: one(`SELECT week, ${name('a_roster_id')} AS a, ${name('b_roster_id')} AS b, playoffs_if_a_wins, playoffs_if_b_wins FROM rooting_now WHERE roster_id = ${id} AND a_roster_id <> ${id} AND b_roster_id <> ${id} ORDER BY ABS(playoffs_if_a_wins - playoffs_if_b_wins) DESC LIMIT 3`),
      games_left: one(`SELECT week, ${name('opponent_roster_id')} AS opponent, win_chance, live FROM games_left WHERE roster_id = ${id} ORDER BY week`),
      live: one(`SELECT week, points, projected_final, win_chance FROM live_now WHERE roster_id = ${id}`)[0] ?? null,
      bracket: one(`SELECT bracket, alive, first_chance, final_chance FROM brackets_now WHERE roster_id = ${id}`)[0] ?? null,
    },
  };
}

/** A doc section for read_doc (its text, trimmed), or what's there to ask for */
export function readDoc(doc: string, section: string): { ok: true; text: string } | { ok: false; error: string } {
  const d = CHAT_DOCS.find((x) => x.id === doc);
  if (!d) return { ok: false, error: `No doc "${doc}". Docs: ${CHAT_DOCS.map((x) => x.id).join(', ')}` };
  const want = section.trim().toLowerCase();
  const sec = d.sections.find((x) => x.heading.toLowerCase() === want) ?? d.sections.find((x) => x.heading.toLowerCase().includes(want));
  if (!sec) return { ok: false, error: `No section "${section}" in ${doc}. Sections: ${d.sections.map((x) => x.heading).join('; ')}` };
  return { ok: true, text: sec.text.slice(0, 6000) };
}
