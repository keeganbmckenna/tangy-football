# Tangy Football - Web App

The Next.js app behind https://tangy-football.vercel.app. The [main README](../README.md) covers every feature, the project layout, caching and deployment; [FEATURES.md](../FEATURES.md) is a plain-language tour, [docs/odds-models.md](../docs/odds-models.md) explains the odds models in `lib/analyze/`, and [docs/ask.md](../docs/ask.md) the Ask chat in `lib/chat/`.

## Running it

Requires Node.js 24 (`package.json` engines): the Ask chat's database uses its built-in `node:sqlite`.

```bash
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000).

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm test` | Vitest in watch mode (`npx vitest run` runs once) |
| `npx tsc --noEmit` | Type check |
| `npm run test:coverage` | Tests with a coverage report |
| `npm run lint` | ESLint |
| `npm run build` | Production build (first bundles the docs Ask can read and builds its database of finished seasons, `.ask/history.db`) |
| `npm start` | Serve the production build |

## Redis

The live win-history chart saves odds to Upstash Redis. Put `KV_REST_API_URL` and `KV_REST_API_TOKEN` (from the Vercel project's Upstash integration) in `.env.local` to use it locally; without them everything else works.

## Ask

The Ask tab needs `OPENROUTER_API_KEY` in `.env.local` (an [OpenRouter](https://openrouter.ai) key); without it the tab is hidden. Its other settings, the test set (`scripts/chat-eval.ts`) and how it works: [docs/ask.md](../docs/ask.md).

## League

The app reads the `NEXT_PUBLIC_LEAGUE_ID` environment variable, falling back to the ID in `lib/config.ts`. Any season of the league will do: the app follows Sleeper's renewals to the newest season on its own (`lib/currentLeague.ts`), once a renewed league's draft starts. To point it at another league, put this in `.env.local`:

```env
NEXT_PUBLIC_LEAGUE_ID=your_league_id_here
```

The ID is in the league's Sleeper URL: `https://sleeper.com/leagues/YOUR_LEAGUE_ID/...`. Use the current season's league; earlier seasons are found by following Sleeper's `previous_league_id` chain.

## Layout

- `app/` - the page (`page.tsx`, all tabs, with the tab and season in the address bar), API routes under `app/api/` (league, live, playoff-odds, trade-data, trades, history, draft, season-insights, odds-history, matchup-players, refresh, ask), link-preview images under `app/preview/`, the manifest and icons
- `components/` - each tab's sections; `components/ui/` holds shared pieces
- `hooks/` - theme, your team, table sorting, chart hover and taps, team colors
- `lib/analyze/` - all the analytics (standings, play-all, brackets, playoff odds, live, draft, trades, trade and waiver finders, history), tested in `lib/__tests__/`
- `lib/chat/` - the Ask chat: its database, prompt, tools, limits, links and saved chats
- `lib/` - Sleeper fetching, config and cache durations, league settings, the data builders the routes share, shared types
- `lib/analyze/strengthModel.json` - the fitted odds-model weights, exported by `scripts/backtests/export_model.py`
- `public/data/` - pre-built draft data, trade history, odds history, season insights and win history for completed seasons
- `scripts/` - `build-win-history.ts` (each matchup's win odds through the week), `build-ask-db.ts` and `build-chat-docs.mjs` (run before every build), `chat-eval.ts` (Ask's test set)

## Stack

Next.js 16 (App Router) on Node.js 24, React 19, TypeScript, Tailwind CSS 4, Recharts 3 and Vitest, with data from the Sleeper API and the Ask chat's model through OpenRouter.
