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

During games, the live routes (`/api/live/scores`, which every open Live tab polls every 10 seconds, and `/api/live`) save each matchup's win odds at most every 30 seconds, Sleeper's own stat refresh interval: a Redis lock picks one request per interval, which only then works out the odds, after it has answered (`web/lib/liveSave.ts`) to Upstash Redis over its HTTP API (`KV_REST_API_URL` and `KV_REST_API_TOKEN`, from Vercel's Upstash integration; `web/.env.local` locally), and so the curve doesn't depend on anyone having the site open, an Upstash QStash schedule calls `/api/live/plan` once a day, which reads the day's kickoffs from ESPN and queues a ping of `/api/live` every 3 minutes from each kickoff to 4.5 hours after it (`web/lib/livePing.ts`, `scripts/live_ping_schedule.sh`; the `Live ping` workflow is a backup, since GitHub runs its schedules late or skips them). Each save also records the big moments since the previous one, one per play (`liveMoments` in `web/lib/winHistory.ts`): every starter whose points moved is matched to his play in his game's ESPN play-by-play, fetched fresh (`matchPlay`: plays naming him from 10 minutes before the previous save on, after his last play already given to a moment; the latest touchdown for a touchdown-sized move, otherwise the longest play). Starters named in the same play share its moment, a defense joins a play in its game (or the game's latest scoring play), and each moment's odds swing is worked out with its points and every later moment's taken away from the current scores. A gain whose play isn't in ESPN's feed yet is held and looked for again on later saves for 5 minutes; a moment is kept when it's big (4+ points to a side or the odds moving 10%+). Nothing is shown without its play: a big loss with no play is stored only so a score taken back within 20 minutes cancels out. That's the week-in-progress curve and its big plays, read back by `/api/live/history` until the play-by-play replay is built. Keys: `win:{season}:{week}` (snapshots), `:events`, `:state`, `:lock`; all expire after 45 days.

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
