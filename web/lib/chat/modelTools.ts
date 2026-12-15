/**
 * Ask's tools that go past the database, shared with the MCP endpoint (lib/mcp/tools.ts) so both
 * give the same numbers: explain_odds (why a team's chances are what they are, from the model's own
 * parts), evaluate_trade (a trade run through the trade model) and matchup_lineups (a game's two
 * lineups player by player, live during the week being played).
 */

import { evaluateTrade, explainOdds, matchup } from '@/lib/mcp/tools';

export const MODEL_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'explain_odds',
      description:
        "Why a team's current chances are what they are: its rating (expected points a week) and what it's built from (the league's average, its projected lineup, its points per game, at the model's weights), every team's rating, the week-to-week spread and strength uncertainty, each game on its playoff or toilet-bowl path with its chance to advance, head-to-head chances against the teams it could meet, and its regular-season games left. Use it whenever a question asks why odds are high or low, or compares two teams' odds.",
      parameters: { type: 'object', properties: { roster_id: { type: 'integer', description: "The team's roster_id this season" } }, required: ['roster_id'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'evaluate_trade',
      description:
        "Run a proposed trade between two teams this season through the site's trade model: each side's forced drops and free-agent pickups, the change in its best projected lineup by week, and its playoff, title and last-place chances without and with the trade. Players by player_id (players_now).",
      parameters: {
        type: 'object',
        properties: {
          team_a: { type: 'integer', description: 'roster_id of one team' },
          a_sends: { type: 'array', items: { type: 'string' }, description: 'player_ids team_a gives up' },
          team_b: { type: 'integer', description: 'roster_id of the other team' },
          b_sends: { type: 'array', items: { type: 'string' }, description: 'player_ids team_b gives up' },
        },
        required: ['team_a', 'a_sends', 'team_b', 'b_sends'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'matchup_lineups',
      description:
        "One game's two lineups player by player. For the week being played: live points, each player's NFL game, projected finals and the Live tab's win chances. For a finished week (from 2022): who started where and what each scored. Leave week out for the week being played.",
      parameters: {
        type: 'object',
        properties: {
          roster_id: { type: 'integer', description: "One of the two teams' roster_id in that season" },
          week: { type: 'integer', description: 'The week (optional)' },
          season: { type: 'string', description: "The season, e.g. '2025' (optional: the current one)" },
        },
        required: ['roster_id'],
      },
    },
  },
];

export const MODEL_TOOL_NAMES = MODEL_TOOLS.map((t) => t.function.name);

// The answer's links come from the link guide, checked against the database: drop the tools' own
// full-address links so none reach an answer unchecked
function withoutLinks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutLinks);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'link').map(([k, v]) => [k, withoutLinks(v)]));
  return value;
}

const ids = (v: unknown) => (Array.isArray(v) ? v.map(String).slice(0, 10) : []);

/** One of these tools' calls: what it found (or why it couldn't), and a label for what Ask was doing */
export async function runModelTool(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; label: string; result: unknown }> {
  const rid = Number(args.roster_id);
  try {
    if (name === 'explain_odds') {
      const label = `Why the odds: roster ${Number.isFinite(rid) ? rid : '?'}`;
      if (!Number.isFinite(rid)) return { ok: false, label, result: { error: 'Give a roster_id.' } };
      const r = (await explainOdds(rid)) as Record<string, unknown>;
      return { ok: !('error' in r), label, result: withoutLinks(r) };
    }
    if (name === 'evaluate_trade') {
      const a = Number(args.team_a);
      const b = Number(args.team_b);
      const label = `Trade check: roster ${Number.isFinite(a) ? a : '?'} with roster ${Number.isFinite(b) ? b : '?'}`;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return { ok: false, label, result: { error: 'Give both roster_ids.' } };
      const r = (await evaluateTrade(a, ids(args.a_sends), b, ids(args.b_sends))) as Record<string, unknown>;
      return { ok: !('error' in r), label, result: withoutLinks(r) };
    }
    const week = args.week == null ? undefined : Number(args.week);
    const season = typeof args.season === 'string' && args.season ? args.season : undefined;
    const label = `Lineups: roster ${Number.isFinite(rid) ? rid : '?'}${week ? `, week ${week}` : ''}${season ? `, ${season}` : ''}`;
    if (!Number.isFinite(rid)) return { ok: false, label, result: { error: 'Give a roster_id.' } };
    const r = (await matchup(rid, Number.isFinite(week) ? week : undefined, season)) as Record<string, unknown>;
    return { ok: !('error' in r), label, result: withoutLinks(r) };
  } catch (e) {
    return { ok: false, label: name, result: { error: e instanceof Error ? e.message : 'That tool failed.' } };
  }
}
