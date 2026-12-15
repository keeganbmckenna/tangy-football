# MCP server

`/api/mcp` serves the league to AI agents over the [Model Context Protocol](https://modelcontextprotocol.io):
read-only tools on the site's own data and models. No AI model of ours runs behind it (unlike Ask,
which stays off), so it costs nothing per question; the agent brings its own model.

Endpoint: `https://tangy-football.vercel.app/api/mcp` (Streamable HTTP, stateless; serves MCP 2025-06-18
and 2026-07-28 clients). Discovery: [`/llms.txt`](../web/public/llms.txt).

```bash
claude mcp add --transport http tangy-football https://tangy-football.vercel.app/api/mcp
```

## Tools

| Tool | What it gives |
|---|---|
| `league_overview` | The season now: standings, seeds, playoff/title/last-place chances, power ranks, the week being played, brackets, links |
| `search` | Ids from names: managers, teams in every season, NFL players |
| `team` | One team in a season: record, games with links; this season also its roster with projections and its outlook |
| `matchup` | One game, both lineups player by player: from the history, or live for the week being played |
| `explain_odds` | Why a team's chances are what they are: its rating split into league average, projected lineup and scoring so far (with the model's weights), every team's rating, the weekly swing and strength uncertainty, each game left on its path with its chance |
| `free_agents` | The best players on no roster by the site's projection |
| `evaluate_trade` | A trade through the site's trade model: forced moves, lineup change by week, chances before and after |
| `describe_database` | The league database's tables, columns and the rules that keep answers right |
| `run_sql` | One read-only SELECT on that database (the Ask database: `lib/chat/leagueDb.ts`) |
| `read_doc` | A section of the site's docs (how the numbers are made) |

Every number is the site's own (the Playoffs tab's odds, the Live tab's live odds, the trade tools' model).
FantasyCalc's market values are left out: a third party's data, shown on the site but not handed on.

## Guards

- **Rate limits** (`lib/mcp/limits.ts`), per caller (a hash of the address Vercel reports): 60 requests a
  minute, 600 an hour, 3,000 a day; heavy tools (`run_sql`, `evaluate_trade`, `matchup`) 12 a minute; 50,000
  requests a day across everyone. Counted in Redis (the Upstash integration's `KV_REST_API_*`) so they hold
  across server instances; without Redis each instance counts on its own. Every reply carries
  `RateLimit-Limit/Remaining/Reset`; past a limit, HTTP 429 with `Retry-After` and a JSON-RPC error.
- **Work per request**: bodies up to 64 KB; one heavy job at a time per server instance with a queue of 4
  (past it: "busy, try again"); queries stopped after 20 seconds, at most 100 rows and 16,000 characters,
  checked to be a single read-only SELECT, on a read-only copy in a worker thread.
- **Switch**: `MCP_ENABLED=false` turns the endpoint off (503).
- No sign-in, no cookies, CORS open (`*`): the same data anyone can see on the site.
