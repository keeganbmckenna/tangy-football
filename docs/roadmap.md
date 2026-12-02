# Future Features

Ideas not built yet, grouped by theme. What's already built is described in [FEATURES.md](../FEATURES.md) and [README.md](../README.md).

## Teams and matchups

- **Projected final standings** - Each team's expected final record from the same simulations as the playoff odds.
- **Record vs. good and bad teams** - Record against playoff and non-playoff teams (close games are in the Luck Breakdown).
- **Hot and cold streaks** - Current win/loss streaks and recent scoring form. Sleeper includes each team's streak.
- **Alternative standings** - Standings if everyone also played the weekly median, or if they were ranked on points alone.

## Fun

- **Championship belt** - The belt passes to whoever beats the holder; track its history across the season.
- **Milestones** - Career and season marks as they happen: wins, points, titles.

## Bigger projects

- **Team pages** - One page per team with its season, roster, schedule, trades and history.
- **Team comparison** - Two teams side by side, and their head-to-head history.

## Ask

- **Charts in answers** - A chart drawn from an answer's query (a team's season, a race over time) alongside its table.
- **Share an answer as an image** - A card with the question and answer for the group chat, like the link previews.
- **Feedback** - A thumbs up or down on an answer, logged with its queries, to find what it gets wrong.
- **Suggestions worth asking** - Opening questions found in the data: a weekly scan for real outliers (records, streaks, extremes, especially involving your team), turned into questions and checked that Ask answers them well.
- **Hard daily limits** - The daily question and dollar caps kept in Redis, so they hold across every server instance (they're per instance now; the OpenRouter key's credit limit is the hard cap).
