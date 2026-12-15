# Ask: the league chat

The Ask tab answers questions about the league in plain words: records, rivalries, trades,
waivers, drafts, the playoff race. A language model (through [OpenRouter](https://openrouter.ai))
writes SQL against a database of everything the site knows, reads the results, and answers with
tables and links into the site. It never answers from memory: every fact comes from a query.

## How a question is answered

1. The page sends the question, with the chat so far, to `POST /api/ask` (`web/app/api/ask/route.ts`).
2. The route checks the request came from the site's own pages and is within the daily limits, then
   opens the league database (`web/lib/chat/server.ts`).
3. `answer()` (`web/lib/chat/ask.ts`) calls the model with the system prompt (`web/lib/chat/prompt.ts`:
   the database schema, how the league works, how to link) and six tools (`web/lib/chat/tools.ts`, `web/lib/chat/modelTools.ts`):
   - `run_sql`: one read-only SELECT on the database (`web/lib/chat/queryWorker.ts`: a worker
     thread with a time limit; at most 100 rows and 16,000 characters back);
   - `team_outlook`: a team's playoff picture as the Playoffs tab shows it;
   - `read_doc`: a section of the site's docs (the README's Features, [odds-models.md](odds-models.md),
     [data.md](data.md), [league-settings.md](league-settings.md)), bundled at build time into
     `web/lib/chat/docs.generated.ts` by `web/scripts/build-chat-docs.mjs`.
   - `explain_odds`, `evaluate_trade`, `matchup_lineups`: the same as the MCP endpoint's tools of
     those names ([mcp.md](mcp.md)): why a team's chances are what they are, from the odds model's
     own parts; a trade run through the trade model; a game's lineups player by player, live in the
     week being played.
4. The model searches as many times as it needs (within the limits below), then writes its answer,
   which streams to the page as it's written. The page shows what it's doing meanwhile ("Going over
   the trades", from the tables its latest search used: `web/lib/chat/activity.ts`).
5. The route checks every link in the answer against the database (the game, manager and season
   exist) and only those become clickable. A new chat's first answer also gets a short title from
   the model.

Events stream back as JSON lines (`AskEvent` in `web/lib/chat/ask.ts`): start (the question's id in
the server log and the model), query, text, reset, status, links, title, done (with the cost) and error.

## The data

`web/lib/chat/leagueDb.ts` builds an SQLite database (Node's built-in `node:sqlite`, so Node 24):

| What | Tables |
|---|---|
| Every Sleeper season, week by week | `seasons`, `managers`, `teams`, `team_seasons`, `games`, `lineups`, `starters`, `players`, `player_weeks` (every NFL player under the league's scoring, with Sleeper's projection from before the games), `missed_games` (games rostered players missed while their NFL team played) |
| Moves | `transactions` and their players and picks, `trade_sides` and `trade_players` (the site's trade grades), `waiver_pickups`, `faab_spent` |
| Drafts | `draft_picks`, `draft_results` |
| Analyses the site shows | `luck`, `all_play` (views), `team_weeks`, `odds_by_week`, `game_win_odds` (each game's win odds through the week), `odds_accuracy_games`, `odds_accuracy_playoffs`, `league_settings` |
| Before Sleeper (2014-2021) | `legacy_teams`, `legacy_champions`, `manager_careers` |
| The season being played (`web/lib/chat/currentSeason.ts`) | `odds_now`, `scenarios_now`, `help_now`, `paths_now`, `seeds_now`, `games_left`, `rooting_now`, `brackets_now`, `strength_now`, `rosters_now`, `players_now` (with Sleeper's injury status, body part, notes and start date, and FantasyCalc market values, for display only, as on the trade tools), `live_now` |

The finished seasons are built ahead of time: `web/scripts/build-ask-db.ts` runs before every build
(`npm run build`'s prebuild) and writes `web/.ask/history.db` (git-ignored) from the repo's archive
(`data/sleeper/`) and the pre-built files in `web/public/data/`. It ships with the route
(`outputFileTracingIncludes` in `web/next.config.ts`). A fresh server copies it and adds only the
current season, which it rebuilds every 30 minutes or as soon as a week is scored; the season's
live tables refresh every minute while a week is being played (every 5 otherwise). Without the
file, the server builds everything itself on the first question (slower). The league's private
chat exports are never in it.

## Staying on the league

- The prompt keeps the model to this league and has it refuse anything else.
- The server enforces it too: an answer that runs past 400 characters with no successful search
  behind it is cut off and replaced with the refusal, so essays, code or general chat can't get
  through even if the model goes along.
- A tool call some models write out as text (instead of calling it) is thrown away, and the model
  is asked to call it properly.

## Limits and cost

Per question (`LIMITS` in `web/lib/chat/limits.ts`):

| Limit | Value |
|---|---|
| Model calls | 20; the last must answer with what it has |
| Searches per call | 15 |
| Tokens per call (its thinking counts) | 8,000 |
| Question length | 2,000 characters |
| Earlier chat sent with a follow-up | 15,000 characters, oldest dropped first with each answer's searches kept (`web/lib/chat/history.ts`); the chat marks where it starts forgetting |
| A model call | stopped only after 30 seconds with nothing arriving (an Unhinged question's first call: 2 minutes, while the PC may be loading the model) |
| The whole question | after 200 seconds the next call must answer; stopped at 280 (the route allows 300) |
| One query | 10 seconds |

A call that runs out of tokens while thinking, with nothing written, gets one more go with thinking
off, told to answer from what it found.

Per day (`DAILY`, each set by an environment variable): 200 questions a visitor (by IP), 3,000 for
the site, and $5 of model spend (OpenRouter reports each call's cost). They're counted in Upstash
Redis (`lib/chat/sharedLimits.ts`, visitors stored as a hash), so they hold across every server
instance; without Redis, or if a call to it fails, each instance keeps its own count in memory. The
OpenRouter key's own credit limit is the hard cap.

A typical question costs $0.0001 to $0.001 with the default model. The prompt's unchanging part
comes first so providers can cache it, and the default model is sent to providers that do
(`PROVIDERS` in `web/lib/chat/ask.ts`), which made each call about 7 times cheaper.

## Stopping

While an answer comes, the Ask button becomes Stop (Escape too). The page drops the request, the
server stops calling the model, and the log records it as stopped:
- stopped before any of the answer is written: the question goes back in the box, and a new chat it
  started is removed;
- stopped partway: what was written stays, marked Stopped, with its links as plain text;
- deleting a chat mid-answer stops its answer.

An answer that ends in an error shows Try again: the failed question and its error are removed
and the same question is asked again.

## Links

Answers link to one game (`/?season=2024&week=5&matchup=3`, opening its lineups and game flow chart), a
manager's page (`/?tab=history&manager=…`), or a tab in a season, scrolled to a section
(`/?tab=draft&season=2023#draft-results`). `web/lib/chat/links.ts` lists the sections an answer
can point to (`LINK_SECTIONS`, each a section card's id from its title), reads links, and checks
them. Links open in place, switching the tab and scrolling to the section.

## Chats

Chats are kept in the browser's local storage (`web/lib/chat/chatStore.ts`, up to 50), on that
device only: rename, delete (with undo) and copy an answer as plain text for a group chat. Each
answer shows what it cost and how long it took, and the line under the question box the chat's
total. **Copy for debugging** in a chat's ⋯ menu copies the whole chat as Markdown
(`web/lib/chat/debugCopy.ts`): every question and answer, each answer's searches with their rows or
errors, its links, model, cost, time and log id (to find it in the server log), plus the site
version, your team and the device. The
address bar keeps the open chat (`?tab=ask&chat=…`, `chat=new`, or `chat=list` for the list on
phones). Coming back to Ask (the tab or the 💬 button) reopens the chat you were in if it was open
in the last hour; a new chat you started stays new.

## The model

`deepseek/deepseek-v4.1-flash-1017` by default (`CHAT_MODEL` overrides), chosen after running the
test set below on ten models: it answered all of them, and was among the cheapest.

## Unhinged mode

A second kind of chat, for the league's adults: the same data and tools, with the filter off on
tone (savage roasts, swearing, crude adult humor; still only about the league, with a few lines it
won't cross, set in `TONE_RULES` in `web/lib/chat/prompt.ts`). The tone itself is private: the
repo's prompt holds a `[[UNHINGED_TONE]]` marker, and the gatekeeper puts the owner's own text in its
place on every request, from `~/.config/llama.cpp/unhinged-prompt.txt` on the PC (`GATE_PROMPT_FILE`),
so editing that file changes the next answer with no restart or deploy. Without the file it uses a
plain stand-in. Everything Unhinged-specific in the prompt lives in that file, the lines it won't
cross included.
An Unhinged answer comes in two steps: searching, with the model's thinking on (for good SQL) and a
tool it must call each round (a search, or `ready_to_write` once it has what it needs); then
writing, with thinking off, after a `[[UNHINGED_REMINDER]]` message that the gatekeeper fills from
`~/.config/llama.cpp/unhinged-reminder.txt` (`GATE_REMINDER_FILE`), so the style is the last thing
it reads after all the data. Text from searching rounds is held back.

Stopping an Unhinged answer: Vercel keeps an answer's request running after the page lets go, so
the page's Stop also calls `/api/ask/stop` (with the passcode), which tells the gatekeeper
(`POST /cancel`) to end what's running for that answer, by the id each call carries (`X-Ask-Id`),
and to turn away its later calls. Unhinged calls are capped at 8,000 tokens, so a model stuck in a
loop can't hold the GPU for long. A loop is also cut as it starts (`repeatStart`): a long paragraph
written again, or a run of short ones repeating (6 copies among 10 paragraphs: "Go.", "**DONE.**").
The writing step is told the searching is over, so it doesn't offer or pretend to run more queries. It runs on a model on the owner's
own PC (llama.cpp, `Qwen4-35B-A3B-Uncensored-GGUF` by default, set by the gatekeeper's `GATE_MODEL`),
never on OpenRouter.

- **Picking it:** a new chat shows Normal | 🌶️ Unhinged, only while the PC is online. The first time
  on a device it asks for the league's passcode (`/api/ask/unlock`; 10 wrong tries an hour per
  visitor, then it waits). The device keeps it and sends it with each Unhinged question, where it's
  checked again.
- **A chat keeps its mode:** Unhinged chats only ever go to the PC and normal ones only to
  OpenRouter, so nothing Unhinged reaches OpenRouter. They're marked 🌶️ in the list and the header,
  and their answers show "local" instead of a cost.
- **When the PC can't answer:** offline, the switch disappears and an Unhinged chat stays readable
  with its question box replaced by a note; busy (anything running on the GPU, the owner's own use
  included), the question goes straight back in the box with a note. The site asks the PC's status
  at most every 15 seconds per server, and the page every minute.
- **Looser limits** (`UNHINGED_LIMITS` in `web/lib/chat/limits.ts`, `UNHINGED_HISTORY` in
  `history.ts`): it's free and the model has about 200,000 tokens of room, so questions up to 10,000
  characters, 30 model calls and 16,000 tokens per call, 60,000 characters of the chat remembered,
  no cut-off for an answer with no query behind it (the prompt still keeps it to the league), and
  1,000 questions a visitor a day, outside the site's question and dollar caps. Time is still
  bounded by the route's 300 seconds.
- **Only when free:** the gatekeeper turns a question away while any slot of the loaded model is
  working. A different model that's loaded but idle is swapped out for the Unhinged one (llama.cpp's
  router loads it on demand, about 8 seconds).

On the test set it scored 52 of 53 (it read one "best ever" question as one season) and 22 of 22
on the hard set, at about 8 seconds a question.

### The gatekeeper and how it's reached

The site (Vercel) reaches the PC through [Tailscale Funnel](https://tailscale.com/kb/1223/funnel),
which gives one local port a public HTTPS address without opening the router. What it exposes is
`scripts/local-llm-gateway.mjs`, never llama-server:

- every request needs the gatekeeper's own key (`LOCAL_LLM_KEY` on Vercel), compared in constant
  time; without it, 401;
- only `GET /status` and `POST /v1/chat/completions` get through, for one fixed model with an
  allowed list of fields and a 2 MB cap; llama-server's other models, web UI, MCP tools and
  endpoints aren't reachable;
- it listens on 127.0.0.1 only, and reads llama-server's own key from its file;
- it logs each request with the sender's address (the last entry of `X-Forwarded-For`, which Funnel
  writes; anything before it the sender could forge): `journalctl --user -u tangy-gateway`;
- an address that fails the key 10 times in 10 minutes is refused outright for an hour (scanners
  hunting for `/.env` and the like find the address within a day; none get past the key);
- no request generates more than 8,000 tokens, whatever it asks for;
- the service is sandboxed by systemd: the home folder hidden except the script's folder and
  `~/.config/llama.cpp` (both read-only), a read-only system, no new privileges, a memory cap.

Browsers never see the address or the key: they talk to the site, and the site's server calls the
PC. Anyone can reach the Funnel address (it appears in public certificate logs), but nothing gets
past it without the key. To shut it off: `tailscale funnel --https=443 off`, or stop the gatekeeper.

### Setting it up (on the PC)

```bash
# 1. A key for the gatekeeper (keep it out of the repo)
openssl rand -base64 32 | tr -d '/+=\n' > ~/.config/llama.cpp/gate-key

# 2. The gatekeeper, as a user service that starts with the PC
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/tangy-gateway.service <<'UNIT'
[Unit]
Description=Tangy Football Ask gatekeeper (Unhinged mode)
After=network-online.target

[Service]
Environment=GATE_KEY_FILE=%h/.config/llama.cpp/gate-key
ExecStart=/usr/bin/node %h/projects/fantasy-football/tangy-football/scripts/local-llm-gateway.mjs
Restart=on-failure
NoNewPrivileges=yes
PrivateUsers=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=tmpfs
BindReadOnlyPaths=%h/projects/fantasy-football/tangy-football/scripts %h/.config/llama.cpp
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictSUIDSGID=yes
RestrictRealtime=yes
RestrictNamespaces=yes
LockPersonality=yes
SystemCallArchitectures=native
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
MemoryMax=512M

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload && systemctl --user enable --now tangy-gateway

# 3. Funnel it (Funnel must be allowed for the device in the Tailscale admin console)
tailscale funnel --bg 9932
tailscale funnel status   # shows the https://<machine>.<tailnet>.ts.net address
```

Then on Vercel (Production and Preview), set `LOCAL_LLM_URL` to that address, `LOCAL_LLM_KEY` to
the contents of `gate-key`, and `UNHINGED_PASSCODE` to the passcode for the league, and redeploy.

## Configuration

| Variable | What it does |
|---|---|
| `OPENROUTER_API_KEY` | Required; without it Ask is hidden (`GET /api/ask` reports `enabled: false`) |
| `CHAT_ENABLED` | `false` switches Ask off |
| `CHAT_MODEL`, `CHAT_TITLE_MODEL` | The model for answers, and for chat titles (defaults to the same) |
| `CHAT_PROVIDERS` | Comma-separated OpenRouter providers to use, in order |
| `CHAT_VISITOR_DAILY_LIMIT`, `CHAT_SITE_DAILY_LIMIT`, `CHAT_DAILY_BUDGET_USD` | The daily limits |
| `LOCAL_LLM_URL`, `LOCAL_LLM_KEY`, `UNHINGED_PASSCODE` | Unhinged mode: the gatekeeper's address, its key, and the passcode; without all three the mode doesn't exist |
| `CHAT_API_URL` | Another endpoint in place of OpenRouter's (for testing) |
| `ASK_DEBUG` | Logs each model call's finish reason and thinking tokens (always on in development) |

Locally they go in `web/.env.local`; on Vercel, in the project's environment variables.

## Testing

`web/scripts/chat-eval.ts` is the test set: questions with the SQL that answers them, checked by
name or number, including multi-step questions and follow-ups.

```bash
cd web
npx tsx scripts/chat-eval.ts --truth                      # the answers only, no model
npx tsx scripts/chat-eval.ts --model <model> [--hard] [--only 3,7] [--repeat N] [--rpm 18]
npx tsx scripts/chat-eval.ts --site http://localhost:3000 # the current season, through a running site
```

Unit tests: `web/lib/__tests__/` (`ask.test.ts`, `leagueDb.test.ts`, `siteTables.test.ts`,
`links.test.ts`, `chatMarkdown.test.tsx`) and `web/lib/chat/activity.test.ts`.
The route logs one JSON line per question (outcome, model, time, searches, cost; the question only
when something failed).
