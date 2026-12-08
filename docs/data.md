# Data

Where the site's data comes from, what is stored in the repo, and what isn't.

## Live sources

| Source | Used for |
|---|---|
| Sleeper API (`api.sleeper.app/v1`) | Leagues, users, rosters, matchups, transactions, brackets, drafts, weekly player stats |
| Sleeper projections and schedule (`api.sleeper.com`, undocumented) | Weekly player projections and the NFL schedule for the odds, trade tools and Live tab |
| ESPN scoreboard (`site.api.espn.com`, undocumented) | NFL game clocks for the Live tab's win odds (hidden without it) |
| FantasyCalc (`api.fantasycalc.com`, undocumented) | Redraft trade values in the trade tools (optional), also shown in Ask's answers; see [fantasycalc-api.md](fantasycalc-api.md) |
| OpenRouter (`openrouter.ai`) | The Ask chat's language model ([ask.md](ask.md)): it's sent the question, the chat so far and its own query results, never anything else |

The app's server routes fetch and cache all of it; durations are in `CACHE_CONFIG` in
`web/lib/config.ts` and listed in the [README](../README.md#caching).

## In the repo

| Path | Contents | Updated by |
|---|---|---|
| `data/sleeper/{season}/` | Completed seasons: league, users, rosters, brackets, draft, matchups, transactions, every player's weekly projections and stats, the NFL schedule. 2018-2021 hold NFL projections, stats and schedules only (Sleeper's projections start in 2018) | `scripts/archive_season.py`, run by the `Archive seasons` workflow every March 15 |
| `web/public/data/drafts/{season}.json` | Pre-built draft boards for completed seasons | `scripts/build_draft_data.py` |
| `web/public/data/trades/{season}.json` | Pre-built trade grades for completed seasons | `scripts/build_trade_history.py` |
| `web/public/data/odds-history/{season}.json` | Pre-built week-by-week odds (and each team's model strength) for completed seasons | `scripts/build_odds_history.py` |
| `web/public/data/season-insights/{season}.json` | Pre-built lineups (with the best possible lineup and the projections' best lineup, its projected and actual points), every rostered player's projection (starters and bench, and which players Sleeper didn't project), the league's lineup slots and waiver moves for completed seasons | `scripts/build_season_insights.py` |
| `web/public/data/win-history/{season}/{week}.json` | Each matchup's win odds every 3 minutes of game time, replayed from nflverse play-by-play | `scripts/build_play_timelines.py`, then `web/scripts/build-win-history.ts`; the `Win history` workflow adds new weeks |
| `web/lib/analyze/strengthModel.json` | The fitted odds-model weights | `scripts/backtests/export_model.py` |
| `prediction-log` branch | The site's odds and every player's injury status before kickoffs and on Wednesdays, for the 2026 evaluation (Sleeper overwrites injury statuses, so they can't be recovered later) | The `Prediction log` workflow (`scripts/snapshot_predictions.py`) |

The win history's play-by-play comes from [nflverse](https://github.com/nflverse/nflverse-data) (`play_by_play_{season}.parquet`, injury reports), matched to Sleeper players through DynastyProcess's ID table, and by full name and position against nflverse's player list for players the table doesn't have yet (rookies); downloads and the intermediate timelines stay in the git-ignored `scripts/cache/`. Each starter's replayed points end at his official Sleeper total.

During games, the week in progress's Game flow chart is worked out on read from a shared log of the NFL week in Upstash Redis (`KV_REST_API_URL` and `KV_REST_API_TOKEN`, from Vercel's Upstash integration; `web/.env.local` locally). ffbrains, the sister site for any Sleeper league, writes it: an Upstash QStash schedule there queues a ping every 2 minutes while games can be on, and each ping logs Sleeper's live player stats (only the lines that changed) and ESPN's game states every 30 seconds, Sleeper's own refresh interval. This site never writes; `/api/live/history` replays the log through this league's scoring and lineups with the Live tab's model (`web/lib/statsLog.ts`, `web/lib/winReplay.ts`), checkpointed by the hour so a request during games only replays the hour in progress. Big plays come from each starter's points moving, matched to his play in his game's ESPN play-by-play; a moment is kept when it's big (4+ points to a side or the odds moving 10%+), and a score taken back cancels out. If the pings miss a stretch, the chart has a gap until the play-by-play replay is built on Tuesday. Keys: `nfl:v1:{season}:{week}` with `:h:{hour}` (an hour's entries), `:hours`, `:games`, `:last`, `:lock`; the version changes with what's stored.

## The Ask chat's database

Ask answers from an SQLite database of everything above ([ask.md](ask.md#the-data)). Its finished
seasons are built before every deploy into `web/.ask/history.db` (git-ignored) from `data/sleeper/`
and `web/public/data/`; the current season is added on the server from Sleeper and refreshed as it's
played. Nothing from the league's private chat exports is in it. Chats are stored only in each
visitor's browser.

A finished season is static: Sleeper's stat corrections run through the Thursday after each
week's games.

## Not in the repo

The model research uses thousands of other public Sleeper leagues. They are other people's
leagues and the repo is public, so they stay in the git-ignored `scripts/backtests/cache/` and
are never committed:

| Path | Contents |
|---|---|
| `cache/leagues/{season}/` | 7,383 redraft league-seasons like ours, 2018-2025 |
| `cache/leagues_div/{season}/` | 599 leagues in this league's exact format (12 teams, 3 divisions), 2025 |
| `cache/transactions/{season}/` | Waivers, trades and FAAB for every crawled league |
| `cache/history/{season}/` | Earlier seasons of the crawled leagues, to link managers across years |
| `cache/player_weeks.parquet` | Every rostered player-week of the crawled leagues (22 million rows) |
| `cache/nflverse/` | Official NFL injury reports, 2022-2025 |

They are rebuilt with `crawl_leagues.py`, `player_weeks.py` and `injuries.py`; see the
[research README](../scripts/backtests/README.md#setup). This league's own seasons are always
excluded from them.
