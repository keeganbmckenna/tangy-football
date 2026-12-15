# Tangy Football

[![CI](https://github.com/keeganbmckenna/tangy-football/actions/workflows/ci.yml/badge.svg)](https://github.com/keeganbmckenna/tangy-football/actions/workflows/ci.yml)

A Next.js web app for our Sleeper fantasy football league: standings, live scoring, playoff odds, weekly and season analytics, draft grades, trade and waiver tools, the league's full history, and Ask, a chat that answers questions about the league from its data. Live at https://tangy-football.vercel.app.

## Documentation

| Document | For |
|---|---|
| [FEATURES.md](FEATURES.md) | A plain-language tour of every tab |
| [docs/odds-models.md](docs/odds-models.md) | How the playoff, title, trade and live odds are computed, and the evidence for each |
| [docs/ask.md](docs/ask.md) | The Ask chat: how it answers, its data, limits, cost and configuration |
| [docs/mcp.md](docs/mcp.md) | The MCP server for AI agents: tools, limits and guards |
| [docs/data.md](docs/data.md) | Data sources, what's archived in the repo and what isn't |
| [docs/league-settings.md](docs/league-settings.md) | How the league's structure is read from Sleeper |
| [docs/roadmap.md](docs/roadmap.md) | Ideas not built yet |
| [web/README.md](web/README.md) | Running and developing the web app |
| [scripts/README.md](scripts/README.md) | The data maintenance scripts |
| [scripts/backtests/README.md](scripts/backtests/README.md) | The model research and backtests |

## Features

The season picker in the header switches every tab between seasons. Past Sleeper seasons are found by following each league's `previous_league_id`. Seasons before Sleeper have their final standings and playoff bracket (2017-2021) or just their final (2014-2016), and count in the History tab. Weekly analytics count completed regular-season weeks only, and ties count as half a win everywhere.

### Overview
- 📖 **Season in Review** (finished seasons) - One manager at a time: finish, record and points rank, best and worst week, MVP, best pickup, best trade by net points, lineup efficiency, luck and close games, and a sparkline of their playoff odds.
- 🏆 **Division Standings** - Each division's photo from Sleeper, and record, points, games back (GB) and points back (PB) per division, ranked by wins, then points for. Marks for a clinched playoff spot 🎟️, division 👑 and first-round bye ⏭️ (made, won and got once the season's over), and ❌ for teams eliminated from the playoffs (`useClinches`, from the playoff odds' exact scenarios over the weeks Sleeper has scored, so they agree with the records; the Live tab's "if the week ended now" standings count the week's finished games too).
- 🎯 **Wild Card Race** - The non-division leaders ranked for the remaining playoff spots, with the cutoff line.
- 🏈 **Weekly Matchups** - Results for any completed week. Tap one for both lineups slot by slot and the benches at the time, with photos, each player's final points, his box score line in short labels (passing, rushing and receiving for everyone who has any, plus every other stat the league scores: kickers' field goals by distance, defenses' takeaways, return yards and points allowed) and his Sleeper projection from before the games (`/api/matchup-players`). While a week is being played it opens on that week (a red-dot button): the Live tab's matchups and lineups, live. A score the commissioner set by hand in Sleeper counts as the result everywhere and has a ✎ by it (tap for the lineup's own score); the lineups add a "Commissioner adjustment" row so they sum to it (`web/lib/scoreEdits.ts`). Above the results, a strip of the week's awards (high and low score, blowout, closest game, unluckiest loss, luckiest win, most left on the bench, biggest upset, biggest overachiever).
  - **Game flow** - In every matchup's lineups: its win odds through the week, or both teams' scores (a toggle), replayed from nflverse play-by-play on each NFL game's real clock with the Live tab's model (`web/scripts/build-win-history.ts`, pre-built in `web/public/data/win-history/` for every week since 2022). Lines mark the 8 biggest plays (4+ points to one side's starters or a 10%+ odds swing; a defense's kickoff doesn't count); full screen (the chart's top-right button) shows up to 20, listed below a taller chart. A play credits only starters in its game whom it names. Close plays keep their own lines and share one tap area with their count above; tap for the play (without NFL notation like tacklers and penalties), who it helped and how the odds moved, and step through them with the card's arrows. The week in progress is replayed the same way from a log of Sleeper's live stats every 30 seconds, shared with ffbrains, which writes it (`web/lib/winReplay.ts`; pages only read), with only the players each play names and called-back scores dropped, until the Tuesday replay.
- 📊 **Power Rankings** (during the regular season) - Teams ranked by the playoff-odds model's expected weekly score, with an 80% range for each rank (`strengthRanks`) and the move since last week.

### Live (current season, during a game week)
While an NFL game is being played, scores and game clocks update every 10 seconds (once a minute otherwise), and a score that changes flashes green or red with the change beside it. Scores are computed from Sleeper's live player stats with the league's scoring settings, which Sleeper refreshes every 30 seconds against 60 for its matchup scores (the two agree exactly). Projections and injury statuses refresh every 2 minutes.
- 🎯 **Matchups** - Each real matchup's live score, projected final and win odds. Each starter still to play adds his Sleeper projection for the share of his NFL game left (game clocks from ESPN's public scoreboard, with a chance of overtime when a game is close late); players ruled out or doubtful add nothing and questionable ones 90% of their projection until their game starts. Defenses are projected in the league's scoring with points allowed handled by bracket: every defense starts a game in the shutout bracket (10 points here), so instead of adding its projection on top, the tab projects where its points allowed will end up and weighs each bracket by its chance, which can be negative (`scripts/backtests/live_defense.py`). The uncertainty shrinks with the time left and grows with how boom-or-bust each starter has been this season. The spread is set so a team's whole game matches the league's week-to-week spread, fitted on the odds replayed through 364,672 matchups of other leagues (`scripts/backtests/live_eval.py`). As one team runs out of players, the odds blend into each remaining player's real chances (often a lot, often nothing, rarely negative), so a narrow lead with a receiver left against a finished team reads above 99%, not a bell curve's 92% (`scripts/backtests/live_sim.py`). Tap a matchup for both lineups and benches: each player's points so far, box score line, projected final, injury status and NFL game (clock, score and opponent, like "Q3 8:12 10-17 vs NO"), with players in a game tinted green and those still to play showing a dash. While a player's game is on, his row also shows where the ball is, from ESPN's scoreboard: the down and distance with a green dot when his team has it ("2nd & 4 at TEN 26") or "On defense", and a field bar from his own goal line to the opponent's with the ball marked. A defense shows the down and distance while it's defending (red inside its own 20) or "On the sideline", and its points allowed say what they're worth and where the next bracket starts ("17 PA: 1 pt, 0 at 21"). The lineups also show the "Game flow" chart so far.
- 📊 **Live Standings** - The standings if the week ended now, with teams moving into or out of a playoff spot flagged.
- 🔴 **Live Play-All** - Each team's record against every other team at the current scores, its real matchup and margin, and its season play-all record if the week ended now.

### Playoffs
During the regular season:
- **If the Season Ended Now** - The projected bracket: division winners take the top seeds, then wild cards (ties go to points for); seeds 1-2 get byes.
- **Playoff Odds** - 20,000 simulations of the real remaining schedule, giving playoff, division, bye, title and toilet bowl odds, and how this week's win or loss changes them. Each team's expected score combines its best projected lineup (each player worth half his Sleeper projection and half his points per game this season) and its points per game so far, with weights fitted for each week of the season on thousands of other 12-team leagues, plus a per-team uncertainty held for the whole simulated season. Players who are out are discounted by their chance of being back. Details and evidence: [docs/odds-models.md](docs/odds-models.md).
- **Toilet Bowl If the Season Ended Now** - The six non-playoff teams in the toilet bowl, where the lower score advances.
- 📅 **Games Ahead** - A team's chance of winning each remaining game (the single-game model the trade tools use) with its expected wins, or every team's as a grid, easiest remaining schedule first.
- **What Each Team Needs** - Each team's odds now, with a win and with a loss; clinched and eliminated; in the last three weeks, the likeliest way in spelled out (the fewest wins that get it in, and only the other results that matter), a way in for every team still alive however unlikely, and points races where a tie would go to points for; and the team's biggest rooting interest this week. While a week is played it follows the games, and a finished game shows what happened. The odds never read 0% while a team has a way in, or 100% before it clinches.
- 🔮 **What If** - Pick winners of any remaining games and the playoff simulation re-runs in the browser with those results fixed, against the same draws without them.
- 📈 **Odds Week by Week** - A line per team showing how its chance to make the playoffs, get a bye, win the division, win the league, get a toilet bowl bye or lose the toilet bowl (picked from a dropdown) moved from the draft through each completed week. Each point re-runs the odds model with only what was known then: the drafted rosters, then each week's, records so far and that week's projections (`/api/odds-history/{season}`, `web/lib/oddsHistory.ts`). Completed seasons are pre-built JSON in `web/public/data/odds-history/`.

During the playoffs:
- **This week** - The playoff week's games with live scores and win odds, and what each decides.
- 🏆 **Who Wins It All** - Each team still alive ranked by its title odds, and in the toilet bowl by its odds of finishing last, from 20,000 runs of the games left, with the week being played at its live odds (`web/lib/analyze/playoffRun.ts`).
- The **Playoff Bracket** and **Toilet Bowl** fill in live as games are played.

Once the final is settled, a **champion banner** tops Overview and the Playoffs tab, with the final's score and who lost the toilet bowl. After the regular season, and for past seasons, the **Playoff Bracket** (with placement games), the **Toilet Bowl** and the **Odds Week by Week** chart for the whole season. Tap a game that's been played for both lineups and benches, as in Overview's matchups.

### Stats
- 📈 **Weekly Scores** - Every score, colored by win or loss, with season average, average score and margin in wins and losses, and the league's median winning and losing score each week.
- 🔥 **Weekly Ranks** - Each team's scoring rank each week, with that week's play-all record and real result, average and median rank, and its season play-all record.
- 📊 **Score Distribution** - Every team's weekly scores on one line, with spread, floor, ceiling, and boom and bust weeks.
- 📉 **Rank and points over time** - Standings or power rankings week by week, and cumulative points or points against the weekly median (each a toggle).
- 🍀 **Luck** - Real and play-all records against the wins each team's scoring deserved, and close-game records.
- 🎯 **Schedule Luck Distribution** - 20,000 random schedules per team, showing the range of records it could have had.

### Rosters (2022 onward)
During the current regular season, the trade and waiver tools come first:
- 🔄 **Trade Analyzer** (until the trade deadline) - Pick two managers and the players moving. Shows each team's win odds for every remaining week with and without the trade, season odds before → after (20,000 simulations each), lineup changes and forced roster moves, both teams' full lineups and benches before and after for any remaining week, each player's [FantasyCalc](https://fantasycalc.com) market value, and which other teams' odds move. Each side is marked "Overpays by market value" when it gets back less than 85% of the market value it gives (with a premium for the best player in a deal). A trade moves each team's odds by the model's weight on its lineup change, measured on thousands of real trades in other leagues ([docs/odds-models.md](docs/odds-models.md#trades)); weekly win odds come from a model fitted for single games.
- 🔎 **Trade Finder** (until the trade deadline) - Pick your team and it searches 1-for-1 up to 3-for-2 trades with every manager, keeping those that raise your playoff and title odds without hurting the other side. A market filter (on by default) hides trades where the other manager gets back much less FantasyCalc value, and a trade where you do is marked "You overpay by market value". Filters narrow the search to one manager, a trade size, how much it must help you and the other manager (for trades that help both), positions you want back, or players you won't trade; "Load more" searches deeper for more. Each result opens in the analyzer.
- 🧲 **Waiver Finder** - The free agents who'd help you most, for the rest of the season or one specific week (to cover a bye), each with the player it would drop, ranked by how much they raise your odds. Filter by position, hide injured players, or mark players you won't drop.

Then, for every season: lineup efficiency (points against the best possible lineup, losses the best lineup would have won), starters against Sleeper's projections, points by position, player leaders and team MVPs, and waiver pickups with FAAB spending in FAAB seasons. All from `/api/season-insights/{season}` (`web/lib/seasonInsights.ts`); completed seasons are pre-built JSON in `web/public/data/season-insights/`.

### Draft
- 📋 **Draft Board** - By round for snake drafts, by team and price for auctions. Each pick shows points per available week (`/wk`: half-PPR points divided by the weeks the player could have played, so missed games count as zeros).
- 🎯 **Draft Core** - Each team's intended starters (its most expensive or earliest QB, RBs, WRs, TE and flex), ranked by their combined `/wk`.
- 📊 **Draft Results** - Core/wk, all picks/wk, auction spend, $ per point and best pick.

Completed seasons' drafts are pre-built JSON in `web/public/data/drafts/`; the season in progress is built live.

### History
Every season the league has played. Managers are tracked by their Sleeper account and shown by first name. Seasons before Sleeper (`web/lib/data/legacyHistory.ts`) come from the old platform's final standings and top three, plus what the league's group chat settles: the playoff field (4 teams through 2018, 6 from 2019), each 2017-2021 bracket, and the 2014-2016 finals. They count toward records, titles and finishes; points, head to head and game records start in 2022.
- 🎛️ **Filters** - One bar above everything it affects: seasons (Since 2017, the default; All time, adding the 2014-2016 finals; or Since 2022), games counted (regular season only by default, or with playoff and toilet bowl games), and Show former managers (off by default; their games still count in everyone's records). Manager pages always cover the whole career.
- 🏆 **Champions** - Each season's champion, runner-up and toilet bowl loser (the toilet bowl began in 2021; third place before that). 2014-2016 show only their finals.
- 📋 **All-Time Standings** - Per manager: seasons, record, win %, points per game, playoff appearances, finals, titles, toilet bowl losses and best finish.
- ⚔️ **Head to Head** - Every manager's record against every other; tap a cell for every meeting.
- 🔥 **Rivalries** - Most-played, most lopsided and closest series.
- 🔁 **Trades** - Every Sleeper-era trade, graded at the time (the odds change it made, re-simulated with that week's rosters and projections) and in hindsight (the starting-lineup points the players brought in), with per-manager trade stats. Completed seasons are pre-built JSON in `web/public/data/trades/`.
- 📖 **Record Book** - Highest and lowest scores, blowouts, closest games, and best and worst seasons.

Placement games (3rd place, 5th place and so on) never count, since teams often don't set lineups for them.

### Ask
A chat about the league ([docs/ask.md](docs/ask.md)): ask anything about its history, records, trades, waivers, drafts or the playoff race, and a language model (DeepSeek through OpenRouter) searches a database of everything the site knows and answers with tables and links to the exact game, manager page or section. It answers only about this league. Chats are saved on the device; rename, delete or copy them. Suggestions fit the time of year. While it works it says what it's looking through; Stop (or Escape) abandons an answer. A 💬 Ask button sits at the bottom right of every other tab. Hidden when `OPENROUTER_API_KEY` isn't set.

### Across the site
- 🔍 **Search** - The magnifying glass at the top right (or `/` and ⌘K on a computer) searches as you type: players (photo, position, NFL team, who has him in the league and his points this season; ranked by how well the name matches, then points this season, then Sleeper's popularity rank, with retired players and players with no NFL team last; small typos still find him), managers (by first name, Sleeper name or any team name they've used), every tab and card (by its name or the words people use for it, so "faab" finds the waiver tools and "play all" the play-all cards) and seasons. Filter to players, managers or pages. A player opens his page, a manager theirs, a card its tab scrolled to it; with nothing typed it shows your recent picks (✕ removes one) and, for the filter chosen, popular cards, this season's top scorers or every manager, and the last row asks the Ask chat. The players and managers come once per visit from `/api/search` (`web/lib/searchIndex.ts`); matching runs in the browser (`web/lib/search.ts`).
- 👤 **Player pages** - Tap a player's name (in a matchup's lineups, the Rosters tab, the Draft board or trade history) for his page: position, NFL team, age, experience and who has him in the league; his recent NFL seasons (the last five, or back to the league's first Sleeper season; "Show earlier seasons" adds ten more at a time) with games, points, points per game and his rank at his position, all under the league's scoring for that season (its first season's before then); each season week by week as bars in the color of the league team that had him (faded on its bench, gray on no roster), with the current season's weeks still to come as dashed outlines at his expected points (the player value the playoff odds, trade tools and Lineup Assistant use, so the numbers match everywhere: half Sleeper's projection, half his points per game, injured players discounted by their chance of being back) and the week being played filled to his points so far; and his time in the league each season: each team's run with him (weeks, starts, points as a starter) and every move (drafted, traded, claimed with its FAAB bid, picked up, dropped). From Sleeper's undocumented player stats and projections and the league's own matchups, transactions and drafts (`/api/player`, `web/lib/playerPage.ts`).
- 🧭 **Jump bar** - Long tabs have a row of links to their sections, pinned as you scroll, highlighting the section you're reading.
- 🙋 **You** - Pick your team in the header (saved on this device; ✕ clears it) to highlight it in every table and chart, put its matchup first (with it on the left) in Overview and Live, and preselect it in the trade and waiver tools.
- 🔗 **Shareable links** - The tab and season are in the address bar (`?tab=history&season=2023`), so refresh, back and shared links land on the same view. Links can also open one game (`?season=2024&week=5&matchup=3`), a manager page (`?tab=history&manager=…`), a section (`#draft-results`) or an Ask chat (`?tab=ask&chat=…`).
- ↕️ **Sortable tables** - Tap a column header to sort best-first, again to reverse, and a third time (or ↺) for the default order.
- 💡 **Definitions** - Dotted-underlined terms (GB, PB, Core/wk, luck factor…) explain themselves on hover or tap.
- 📱 **Phones** - The tab row scrolls sideways, wide tables keep the team column pinned, chart popups open and close with a tap, and the site can be added to the home screen with a football icon.
- 🏈 **Chalkboard background** - Faint plays draw themselves behind the page, each at a new angle and slowly drifting (`web/components/ui/Chalkboard.tsx`); cards are slightly see-through so it shows faintly. It stays still when the device asks for reduced motion.
- ✨ **Smooth tab switches** - Tabs crossfade (a short fade-in in Safari, whose View Transitions flicker), and charts are built only as they come near the screen, so chart-heavy tabs appear straight away.
- 🏠 **Home and easter egg** - The league logo and name go back to the current season's Overview; mash them (5 quick taps) to kick a field goal (`web/components/ui/HomeLink.tsx`).
- 🎨 **Themes** - Light, dark (true black) or follow the device.

## Project Structure

```
.
├── web/                          # Next.js web app
│   ├── app/
│   │   ├── api/
│   │   │   ├── ask/              # The Ask chat: answers a question as a stream (docs/ask.md)
│   │   │   ├── league/           # League, users, rosters, matchups and brackets for a season
│   │   │   ├── live/             # Current week's matchups (Live tab); history/ reads the week's saved odds
│   │   │   ├── season-insights/[season]/ # Lineups, best lineups, projections and waiver moves (Rosters, awards, Season in Review)
│   │   │   ├── playoff-odds/     # Playoff picture, simulated odds and scenarios
│   │   │   ├── trade-data/       # Rosters, projections and market values for the trade analyzer
│   │   │   ├── trades/[season]/  # Graded trade history for a season
│   │   │   ├── odds-history/[season]/ # Each team's odds as of the draft and after every week
│   │   │   ├── history/          # Every season's games and postseason results (History tab)
│   │   │   ├── matchup-players/  # A matchup's players: names, projections and box scores
│   │   │   ├── refresh/          # The header's refresh button: expires the cached league data
│   │   │   └── draft/[season]/   # Draft data for the season in progress
│   │   ├── preview/              # Link-preview images (a matchup, a week, a manager, the league)
│   │   ├── page.tsx              # Main page and tabs (tab and season kept in the address bar)
│   │   ├── layout.tsx            # Layout, theme bootstrap and theme-colored browser bar
│   │   ├── manifest.ts           # Web app manifest (add to home screen)
│   │   ├── apple-icon.png        # iPhone home-screen icon
│   │   └── icon.tsx              # Favicon from the league avatar
│   ├── components/               # Tab sections (standings, charts, brackets, Live, playoff picture, draft, trades; ask/ for the Ask tab)
│   │   └── ui/                   # Shared pieces (cards, sortable headers, pinned team names, definitions, football spinner, chalkboard, home link and easter egg, lazy chart mounting, theme toggle, error boundary)
│   ├── hooks/                    # Theme, your team, table sorting, chart hover and taps, team colors, shared fetches (odds, odds history, season insights)
│   ├── scripts/
│   │   ├── build-win-history.ts  # Replays play-by-play timelines into each matchup's win odds and big plays
│   │   ├── build-ask-db.ts       # Builds the Ask chat's database of finished seasons (before every build)
│   │   ├── build-chat-docs.mjs   # Bundles the docs the Ask chat can read (before every build)
│   │   └── chat-eval.ts          # The Ask chat's test set
│   ├── lib/
│   │   ├── analyze/              # Analytics: stats, play-all, brackets, playoff odds, live, draft, trades, trade and waiver finders, history
│   │   ├── chat/                 # The Ask chat: its database, prompt, tools, limits, links and saved chats
│   │   ├── __tests__/            # Vitest tests
│   │   ├── config.ts             # League ID and cache durations
│   │   ├── sleeper.ts            # Shared Sleeper fetch helpers
│   │   ├── oddsData.ts           # Playoff-odds inputs shared by the odds and trade routes
│   │   ├── seasonInsights.ts     # Builds a season's lineups, projections and waiver moves
│   │   ├── liveProjections.ts    # Live projections and boom-or-bust spreads (Live tab, win history)
│   │   ├── statsLog.ts           # Reads the shared log of the NFL week (written by ffbrains)
│   │   ├── winReplay.ts          # The week in progress's Game flow, replayed from that log
│   │   ├── winHistory.ts         # Win-history types, big plays, play text cleanup
│   │   ├── tradeHistory.ts       # Builds a season's graded trade history
│   │   ├── historyData.ts        # Builds the all-seasons history
│   │   ├── data/legacyHistory.ts # Seasons before Sleeper (final standings, top three, first names)
│   │   ├── leagueSettings.ts     # League structure from Sleeper settings (see docs/league-settings.md)
│   │   ├── tableSort.ts          # Table sorting
│   │   ├── urlState.ts           # Tab, season, manager and chat in the address bar
│   │   ├── constants.ts
│   │   ├── theme.ts
│   │   └── types.ts
│   └── public/
│       ├── data/                 # Pre-built draft data, trade history, odds history, season insights and win history
│       └── icon-*.png            # Home-screen icons for Android
├── scripts/                      # Data maintenance scripts (see scripts/README.md)
│   └── backtests/                # Model research: backtests, simulators, model export
├── data/sleeper/                 # Archived Sleeper data for completed seasons
├── docs/                         # Odds models, the Ask chat, data, league settings, roadmap, API notes
├── .github/workflows/            # CI, prediction log, season archive, live ping, win history
├── FEATURES.md                   # Plain-language tour of every tab
└── pyproject.toml, uv.lock       # Python project (uv)
```

## Getting Started

### Web App

Requires Node.js 24 (the Ask chat uses its built-in SQLite).

```bash
cd web
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000).

Other commands (from `web/`):

| Command | What it does |
|---|---|
| `npm test` | Vitest in watch mode (`npx vitest run` runs once) |
| `npm run lint` | ESLint |
| `npm run build` | Production build |
| `npm start` | Serve the production build |

### Python (data scripts and model research)

Requires Python 3.13 and [uv](https://docs.astral.sh/uv/). From the repo root:

```bash
uv sync               # numpy, pandas, pyarrow, requests
uv sync --extra gpu   # also PyTorch, for the GPU simulators
```

The data maintenance scripts are described in [scripts/README.md](scripts/README.md) and the model research in [scripts/backtests/README.md](scripts/backtests/README.md).

## Configuration

### League

The web app uses the `NEXT_PUBLIC_LEAGUE_ID` environment variable, falling back to the ID in `web/lib/config.ts`. Any season's league ID works: earlier seasons are found through `previous_league_id`, and later ones by following Sleeper's renewals forward (`web/lib/newestLeague.ts`, `scripts/current_league.py`), so a new season needs no change. A renewed league is picked up once its draft starts.

```bash
NEXT_PUBLIC_LEAGUE_ID=YOUR_LEAGUE_ID
```

### Redis (live Game flow)

The week in progress's Game flow chart reads a log of the NFL week from Upstash Redis over its HTTP API, the same database ffbrains writes it to. Vercel's Upstash integration sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` on the project; for local runs put them in `web/.env.local` (git-ignored). Without them the app works the same, minus the live chart (`web/lib/statsLog.ts`).

### Ask (OpenRouter)

The Ask tab needs an [OpenRouter](https://openrouter.ai) key in `OPENROUTER_API_KEY` (Vercel's environment variables; `web/.env.local` locally); without it the tab is hidden. The model, providers and daily limits can be changed the same way: see [docs/ask.md](docs/ask.md#configuration). Set a credit limit on the key in OpenRouter: the app's own daily caps are kept per server instance.

### Caching

Sleeper data is fetched by the app's server routes and cached. Durations are set in `CACHE_CONFIG` in `web/lib/config.ts`:

| Data | Cached for |
|---|---|
| League, users and rosters | 5 minutes |
| Completed weeks' matchups | 1 day |
| Current week's matchups | Not cached |
| Live tab scores and game clocks (`/api/live/scores`) | Shared through the CDN for 8 seconds; Sleeper's stats 10 seconds, matchups 20, ESPN's scoreboard 5 |
| Live tab projections and injury statuses | 2 minutes |
| Playoff odds | 30 minutes, rebuilt as soon as a new week is scored |
| Draft data for the season in progress | 1 hour, rebuilt as soon as a new week is scored |
| Trade analyzer rosters and projections | 10 minutes, rebuilt as soon as a new week is scored |
| FantasyCalc values | 6 hours |
| Trade history for the season in progress | 1 hour, rebuilt as soon as a new week is scored |
| Odds week by week | 1 hour, rebuilt as soon as a new week is scored |
| Season insights (Rosters, awards, Season in Review) | 1 hour, rebuilt as soon as a new week is scored; completed seasons pre-built |
| The week in progress's saved odds (`/api/live/history`) | Shared through the CDN for 60 seconds |
| League history (all seasons) | 5 minutes, rebuilt as soon as a new week is scored; completed seasons' Sleeper data 1 day |
| League avatar favicon | 1 hour |
| Ask's database | Finished seasons built before each deploy; the current season rebuilt every 30 minutes or as soon as a week is scored, its live tables every minute during games (5 otherwise) |

## Testing and CI

From `web/`: `npx tsc --noEmit` type-checks, `npm run lint` lints, `npx vitest run` runs the tests and `npm run build` builds. The [CI workflow](.github/workflows/ci.yml) runs all four on every push to `main` and every pull request, and checks that the Python scripts compile. The odds simulator's tests include a parity check against the Python reference model (`web/lib/__tests__/fixtures/fittedOdds.json`).

## Automation

| Workflow | When | What it does |
|---|---|---|
| [CI](.github/workflows/ci.yml) | Every push to `main` and every pull request | Type check, lint, tests and build of the web app; Python compile check |
| [Prediction log](.github/workflows/prediction-log.yml) | Wednesdays, and before Thursday, Sunday and Monday kickoffs | Saves the site's odds and every player's injury status to the `prediction-log` branch for the 2026 evaluation |
| [Archive seasons](.github/workflows/archive-seasons.yml) | Every March 15 | Adds the newly completed season to `data/sleeper/` |
| [Game flow check](.github/workflows/game-flow-check.yml) | Every 15 minutes during NFL game windows, September to January | Fails (and emails the owner) when a game is on but the shared NFL week log behind the live Game flow chart hasn't been written for 10 minutes; writes nothing |
| [Win history](.github/workflows/win-history.yml) | Tuesdays, Wednesdays and Fridays, September to January | Replays the latest two scored weeks play by play into `web/public/data/win-history/` (each matchup's win odds through the week) |

## Deployment

The site is hosted on Vercel at https://tangy-football.vercel.app. There's no Vercel config file in the repo, so build settings live in the Vercel project settings. The app is in `web/`, so the project's root directory is set to `web`. Every push to `main` deploys to production.

## Data archive

Completed seasons' Sleeper data (league, users, rosters, brackets, draft, matchups,
transactions, every player's weekly projections and stats, the NFL schedule) is saved
gzipped in `data/sleeper/{season}/` by `scripts/archive_season.py`. A finished season is
static: Sleeper's stat corrections run through the Thursday after each week's games. The
`Archive seasons` workflow adds each newly completed season every March 15. During the
season, the `Prediction log` workflow saves the site's predictions and Sleeper's projections
with each player's injury status before kickoffs to the `prediction-log` branch (Sleeper
overwrites injury statuses, so they can't be recovered later).

## Technologies

- **Next.js 16** (App Router) and **React 19**, on **Node.js 24**
- **TypeScript 5**
- **Tailwind CSS 4**
- **Recharts 3** for charts
- **Vitest 4** with Testing Library for tests
- **Sleeper API** (`api.sleeper.app/v1`) for leagues, users, rosters, matchups, transactions, brackets, drafts and weekly player stats (draft grades and the odds model's player values), plus weekly player projections and the NFL schedule from `api.sleeper.com` for playoff odds and trades. The `api.sleeper.com` endpoints aren't part of Sleeper's documented API.
- **ESPN's scoreboard** (`site.api.espn.com`) for NFL game clocks in the Live tab's win odds. Also undocumented; without it the odds are hidden.
- **FantasyCalc** (`api.fantasycalc.com`) for redraft trade values in the trade analyzer (and shown in Ask's answers). Also undocumented; the analyzer works without it.
- **OpenRouter** for the Ask chat's model (DeepSeek V4.1 Flash by default), with Node's built-in SQLite (`node:sqlite`) for its database
- **Python 3.13** with numpy, pandas, pyarrow and requests for the data scripts, and PyTorch for the model research's GPU simulators
