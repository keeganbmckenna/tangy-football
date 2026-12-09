# Tangy Football - Feature Tour

Everything the site does, tab by tab, in plain language. [README.md](README.md) has the technical details (what each number means, caching, and how to run it), and [docs/odds-models.md](docs/odds-models.md) explains how the odds are computed.

The **Season** picker in the header switches every tab between seasons:
- **2022 onward:** everything comes from Sleeper.
- **2017-2021:** before Sleeper, so Overview shows the final standings and playoff bracket, and the History tab counts them.
- **2014-2016:** only the finals are known, so Overview shows the champion, the runner-up where known, the league's size and (2015) the semifinals.

The **You** picker highlights your team everywhere and puts your matchup first, with you on the left, in Overview and Live (✕ clears it).

The **↻ refresh** button (top left of the header) gets the latest from Sleeper without reloading the page: the tab, scroll position and open cards stay. It clears the site's cached league, rosters and brackets (and the playoff odds and trade data built from them), then reloads this season, the Live tab, the playoff odds and the trade and waiver tools in place. It spins while loading, shows a check when done, and says so if Sleeper can't be reached. It's mainly for the home-screen web app on phones, which has no reload button. A second tap within 30 seconds reuses the first one's data.

---

## 📊 Overview
- **Season in Review** (finished seasons): one manager at a time, defaulting to you. Finish, record and points rank, best and worst week, MVP, best pickup, best trade by net points, lineup efficiency, where its points came from (starting-lineup points from drafted players, pickups and trades against the average team, what they were worth in wins, and luck, adding up to its record), luck and close games, and a sparkline of their playoff odds from the draft on.
- **Data through:** a line saying which weeks the stats cover ("Stats through week 5 of 14").
- **Division standings:** one card per division with record, points, games back (GB) and points back (PB). Marks show who's clinched a playoff spot 🎟️, the division 👑 or a first-round bye ⏭️ (once the season's over: made, won, got), and ❌ who's been eliminated from the playoffs; a key under the standings explains them.
- **Wild Card Race:** the non-division leaders ranked for the remaining playoff spots, with the playoff cutoff line and each team's division.
- **Weekly Matchups** comes first while the season is being played (before the standings), and after them for a finished season. During a week that's being played, it opens on that week (marked with a red dot): the Live tab's matchups with live scores and win odds, each opening the same live lineups.
- **Power Rankings** (during the regular season): teams ranked by the playoff-odds model's expected weekly score, each with the range its rank lands in 80% of the time and its move since last week.
- **Weekly Matchups:** every result for any completed week. Tap one to see both lineups and benches (the winner marked; the bench folds into one line with each side's total, noting any bench player who outscored a starter), with each player's points, box score line (like 26/34, 374 yd, 4 TD) and his projection from before the game.
  - **Awards:** a strip of the week's awards above the results: high and low score, biggest blowout, closest game, unluckiest loss, luckiest win, most left on the bench, biggest upset (by projections) and who beat their projections most.
  - **Game flow:** each matchup's win odds through the week, replayed play by play on each NFL game's real clock with the Live tab's model, with the lead changes counted; or switch to both teams' scores through the week, with how long each led (every week since 2022). Lines mark each matchup's 8 biggest plays (4+ points to one side's starters, or a 10%+ swing in the odds; a defense's automatic 10 points at kickoff doesn't count); tap one for the play, who it helped and how the odds moved, and use the card's arrows to step through them. The button at the chart's top right opens it full screen: a taller chart with up to 20 big plays, all listed below it. Plays close together keep their own lines and share one tap area, with their count above. A play by starters on both sides shows once, with each side's points, and a play only counts the players in it. The play text is trimmed to the play itself (no tacklers, QB hits or penalties; replay reviews become "Upheld on review"). During the week the lines come from a replay of Sleeper's live stats, logged every 30 seconds (shared with ffbrains, which writes the log), each with its play's text from ESPN's play-by-play and only the players in it (with any score that's taken back, like a touchdown called back by a flag, dropped), until the play-by-play replay replaces them.

For a season before Sleeper, Overview shows that season's final standings and top three, with the playoff field marked (the top 4 through 2018, the top 6 from 2019), and the playoff bracket round by round (2017 and 2018 semifinal pairings from the seeds), with the 3rd-place, 5th-place, last-place and toilet bowl games (who beat whom; no scores were kept).

## 🔴 Live (current season, while a week is being played)
Updates every 10 seconds while NFL games are on; scores flash green (or red) with the change when they move.
- **Matchups:** every real matchup's live score, projected final and win odds (before anyone has played, the projections are the big numbers, in the cards and their lineups), which update as the games play out. They count injuries, overtime, and how boom-or-bust each starter is; as one team runs out of players, they blend into each remaining player's real chances (often a lot, often nothing, rarely negative) rather than a bell curve. Tap one for both lineups and benches, player by player, with each player's box score so far and a "Game flow" chart of the win odds so far; players in a game are tinted green and those still to play show a dash. While a player's game is on, his row also shows the down and distance and where the ball is on the field, and whether his team is on offense or defense. A defense shows the down and distance while it's defending (the marker turns red inside its own 20) or "On the sideline" while its offense has the ball, and its points allowed say what they're worth and where the next bracket starts ("17 PA: 1 pt, 0 at 21").
- **What each team needs:** each card says what the team behind needs ("needs 18.3 from 2 players", or "about 24 to be favored" while both teams still have players). Tap a matchup and open **What each team needs** (collapsed until you open it; remembered) for each team's target, its odds on a bad, typical or great rest of the week, the players who swing it most (with their usual range), lineup swaps still open for players whose games haven't started, and a note when a receiver's game is lopsided late. All from the same model as the win odds.
- **Live Standings:** the standings if the week ended now, each record shown before → now, with teams moving into or dropping out of a playoff spot flagged.
- **Live Play-All:** each team's record against every other team at the current scores, its real matchup and margin, and its season play-all record if the week ended now.

## 🏆 Playoffs
While the regular season is in progress:
- **Order:** Playoff Odds first, then What Each Team Needs, Games Ahead and What If, then the brackets if the season ended now and the odds week by week.
- **If the Season Ended Now:** the projected playoff bracket and the first teams out.
- **Playoff Odds:** 20,000 simulations of the real remaining schedule. Shows each team's chances of:
  - the playoffs, the division and a bye;
  - the title;
  - losing the toilet bowl.

  Also shows how this week's win or loss changes them.
- **Toilet Bowl If the Season Ended Now:** the projected toilet bowl bracket.
- **Games Ahead:** a team's chance of winning each remaining game, with its expected wins (One team), or every team's as a grid, easiest remaining schedule first (All teams).
- **What Each Team Needs:** each team's odds now, with a win and with a loss. Also clinched and eliminated, and in the last weeks the likeliest way in spelled out: the fewest wins that get the team in and only the other results that matter ("Win out, and the Gibbys lose once"). Every team still alive gets a way in, however unlikely, and where a tie would go to points for it says how far behind the team is. Plus the team's biggest rooting interest this week. While the week is being played it follows the games, and a finished game shows what happened. The odds never read 0% while a team still has a way in, or 100% before it clinches. Your team (or the top team) shows in full; every other team is one line (record, playoff odds and its most important scenario) that opens to the same.
- **Odds Week by Week:** a chart of how every team's odds moved from the draft to now. Pick what to follow: making the playoffs, a bye, the division, the title, a toilet bowl bye or losing the toilet bowl. Each point is what the model would have said at the time. Finished seasons show it too.
- **What If:** pick winners of any remaining games and see everyone's playoff, bye and division odds with those results fixed, against the same simulation without the picks, and each picked team's record with them ("2-4 → 5-4").
- **How Accurate Are the Odds?** (last on the tab): how often favorites have won against what the odds said, in one line; open it for each band of odds against how often it happened (with the range the true rate likely falls in), for single games (2022 on, updated every week) and for the playoff odds (every week of each finished season). **How accurate are these odds?** under Playoff Odds and the Live tab's matchups opens it, and that link can be shared.
- **During a week's games:** once the week's first NFL game kicks off, its games count at the Live tab's odds in the playoff odds, Games Ahead and What If (finished games can't be picked the other way), and in the trade and waiver tools.

During the playoffs:
- **This week:** the playoff week's games with live scores and win odds, and what each game decides. Tap one for its lineups.
- **Who Wins It All:** every team still alive ranked by its title odds, and in the toilet bowl by its odds of finishing last, with this week's games at their live odds, so they move with the scores. Teams already out are listed underneath.
- The brackets fill in as the games are played.

Once the final is settled, a **champion banner** tops Overview and the Playoffs tab with the final's score and who lost the toilet bowl.

After the regular season, and for past seasons: the **Playoff Bracket** (with placement games) and the **Toilet Bowl** bracket. Tap a game that's been played to see both lineups.

## 📈 Stats
Weekly scores and ranks, how the season moved, and luck. Charts: hover (or tap) a week for every team's value, or a team in the legend to highlight its line; your team's line is drawn thicker.
- **Weekly Scores:** every score, colored by win or loss, with the margin, season average, and average score and margin in wins and in losses. The last two rows are the league's median winning and losing score each week and for the season.
- **Weekly Ranks:** each team's scoring rank each week, with that week's play-all record (its record had it played every other team) and a dot for its real result; average and median rank, and its season play-all record.
- **Score Distribution:** every team's weekly scores as dots on one line, with its middle half shaded and its median marked, then spread, floor, ceiling, and boom and bust weeks.
- **Rank over time:** the standings week by week, or (toggle) the power rankings by the playoff-odds model from the draft on.
- **Points over time:** cumulative scores, or (toggle) points above or below the weekly median, added up.
- **Luck:** real record, play-all record and the wins each team's scoring deserved; luck is the difference. Plus its record in close games.
- **Schedule Luck Distribution:** 20,000 random schedules per team: one row each with the middle 80% of its possible records, its real one, and how lucky that was; tap a team (yours starts open) for the whole distribution.

## 🧩 Rosters (2022 onward)
During the current regular season, the trade and waiver tools come first. In the deadline week the Trade Analyzer says it's the last week for trades; after the deadline the waiver tools lead and a one-line note says trades are closed.
- **Trade Analyzer:** pick two managers and the players moving. Shows:
  - each team's win odds for every remaining week, with and without the trade;
  - season odds before → after;
  - lineup changes (tap for each remaining week without and with the trade) and forced roster moves;
  - both teams' full lineups and benches before and after, for any remaining week;
  - each player's FantasyCalc market value;
  - **Other teams affected** (collapsed, right under the season odds): how many other teams' odds move half a point or more and what it does to yours, with a tap for each team's playoff, title and toilet bowl odds before → after;
  - during a week's games, which players have already played: Sleeper keeps them (and their points) on the old team until next week, while players still to play move right away;
  - **Compare with waiver pickups** (a switch): judges the trade against the free agents each team could add instead. "Before" becomes each team's best pickups (up to two, each adding 0.01+ expected wins), "after" the trade plus the best pickups after it, and a Trade vs waivers card shows each team's expected wins and playoff odds three ways (no moves, best pickups, trade + pickups) with a verdict.
  - On phones, a bar at the bottom of the screen shows the playoff-odds change while you pick players, with a jump to the results.
- **Trade Finder:** pick your team and it searches 1-for-1 up to 3-for-2 trades with every manager. It keeps the ones that help you without hurting the other manager, optionally only market-fair ones, each with an "Open in analyzer" button. Filters: one manager, trade size (1-for-1, up to 2 or 3 a side), how much it must help you and how it must affect them (playoff or title odds up 0.5 to 5 points, for trades that help both sides, or allowed to fall by under 1, 2 or 3 points, since most real trades cost one side a little), positions to get back, and players you won't trade (or drop). Load more searches deeper for the next 8.
- **Waiver Analyzer:** the Trade Analyzer's views for your own pickups. Tap any free agents to add (search, position chips) and, if you like, the players to drop; a full roster otherwise drops whoever your lineup misses least. Shows your win odds every remaining week, season odds, the lineup change, your lineup and bench before and after for any week, and other teams whose odds move. The same bar at the bottom on phones.
- **Waiver Finder:** the free agents who would help you most, for the rest of the season or for one specific week (to cover a bye), each with the players it would drop and an "Open in analyzer" button. One pickup, or 2 or 3 together (sets where every pickup adds something over the set without it). Filters: positions, hide injured (out, doubtful, IR, suspended), and players you won't drop.

Then, for any season:
- **Lineup Efficiency:** points scored against the best lineup each team could have started, start/sit calls (points scored minus what the lineup its projections recommended would have scored: the decisions a manager could actually have made), points left on the bench, perfect weeks, and losses the best lineup would have won. Tap a team for its costliest week and the start/sit calls behind it.
- **Versus Projections:** each team's starters against Sleeper's pregame projections as a running total, and its players who beat or missed them most.
- **Points by Position:** where each team's starting-lineup points come from, against the league average, and how much it leans on its top scorer.
- **Player Leaders:** top players and single games by points in fantasy starting lineups, by position, and each team's MVP.
- **Waivers:** each team's pickups and what they scored in its lineup while it kept them (a player dropped and picked up again counts once per stint, never twice), and the best pickups. In FAAB seasons (2024 on), FAAB spent, points per dollar, the costliest misses and the closest bids.

## 📋 Draft
- **Draft Results** come first: grades by points per available week, spending, $ per point and best pick.
- **Draft Core:** each team's intended starters.
- **Draft Board:** by round for snake drafts; for auctions each team's picks by price, folded to one line per team (Open all opens them).

## 🏛️ History (every season, whichever one is selected)
- **Manager pages:** tap any manager (the row of photos at the top, or a name in Champions or All-Time Standings) for their page: career record, points per game, titles, finals, playoffs and toilet bowl losses with where each ranks in the league; every season's team name, record, rank and finish; their record against every other manager (tap one for every meeting), their favorite opponent and nemesis; their best and worst games, biggest win and toughest loss; and their trades, best and worst in hindsight. The address bar keeps the page, so links and the back button work.
  - **Decisions:** what the manager controlled, against what their own roster offered, for their career or any season, in a sentence and three panels, each against a typical season in this league (shaded). **Start/sit:** projected points given up against the best lineup their projections recommended (judged before kickoff), weeks they started that lineup, starting someone who couldn't play (on bye or out), and their overrides (a lineup projected at least a point lower): what they actually did and the games they won or lost. **Waivers:** proactive pickups (added with the lineup already full) and pickups to fill a hole, with what pickups scored. **Trades:** net lineup points. Start/sit and waivers are marked as carrying over from season to season and trades as swinging with luck, as found on thousands of other leagues (`scripts/backtests/manager_causes.py`). Tap Details for every override, start of a player who couldn't play, and proactive pickup. Season in Review's Lineups tile links to it, and a link can open it (`&section=decisions`).
- **Champions:** one table: every season's champion, runner-up and toilet bowl loser (from 2021, when the toilet bowl began; third place in earlier seasons). 2014–2016 show only their finals (2014's runner-up isn't known): Lucas, then Shiv over Ian, then Cam over Lucas; they count toward titles and finals.
- **All-Time Standings:** per manager:
  - seasons, record and win %;
  - points per game, playoff appearances and finals;
  - titles 🏆, toilet bowl losses 💩 and best finish.
- **Head to Head:** every manager's record against every other; tap a cell for every meeting.
- **Rivalries:** most played, most lopsided and closest series.
- **Lifetime Luck:** every manager's regular-season wins since 2022 against what their scoring would have won on other schedules. Each season reshuffles who played whom 20,000 times (as the season's Schedule Luck chart does), and a manager's seasons add up exactly. The table shows wins over expected with a bar for the middle 80% of schedules, how many schedules would have given fewer wins, record, expected wins, close games, and the luckiest and unluckiest season; tap a row for the whole distribution and each season's line. Manager pages show the same total and a luck column by season.

**Filters** at the top of the tab apply to everything below them (manager pages always cover the whole career):
- **Seasons:** Since 2017 (the default: 10 teams, then 12), All time (from 2014, adding the 2014–2016 champions) or Since 2022 (12 teams, on Sleeper).
- **Games counted:** the regular season only (the default) or with playoff and toilet bowl games. Placement games (3rd, 5th place and the like) never count.
- **Show former managers:** off by default, so the manager row, standings, head to head, rivalries, Lifetime Luck and the Record Book list only managers in this season's league. Their games still count in everyone's records, and Champions always lists every season's winners.
- **Reset** appears once anything is changed. The filters hold for the visit.
- **Trades:** every trade since the league moved to Sleeper, filterable by season.
  - **Graded two ways:** what it did to each team's odds at the time (with its projected lineup change, tap for each remaining week), and how the players it brought in actually scored.
  - **Everyone else:** under each trade, a collapsed row with how many teams outside it saw their playoff odds move half a point or more, and your own change; tap for every other team's playoff and title odds before → after. Playoff spots are fixed, so what the two sides gain comes out of the others' odds, usually spread thin: a few tenths of a point each.
  - **Trade stats:** per-manager stats (including **playoff odds from others' trades**: what the trades they weren't in did to their odds, added up), biggest swings for traders and for teams not in the trade, and the best trades in hindsight (what the players received did in the starting lineup, minus what the players sent did for their new teams, both over a waiver pickup).
  - **Hindsight over waiver:** each side's starter points also less what a waiver pickup at the same position would have scored in those starts (the three free agents with the best projections that week, by what they actually scored), so a player who started a lot counts for his edge over the waiver wire. The Traders table's points column and the best-trades lists use it.
  - **Trade partners:** how many times each pair of managers traded; tap a cell for their trades.
  - **List:** the latest 5 trades, then **Show all**.
- **Record Book:** highest and lowest scores, blowouts, closest games, best and worst seasons, and more. Each list shows its top 5, with Show all for the rest.

## 💬 Ask
A chat about the league. Ask anything about its history, records, rivalries, trades, waivers, drafts or the playoff race ("Who's had the best waiver pickup ever?", "What does my team need to make the playoffs?", "Who gave up the most points to defenses in one regular season?") and it looks it up in everything the site knows and answers, usually with a table.
- **Links:** answers link to what they're about: the exact game (opening its lineups and game flow chart), a manager's page, or the section of a tab that shows it, in the right season.
- **Only this league:** it won't chat about anything else, write essays or code.
- **Follow-ups:** ask on from an answer ("I meant all time"). In a long chat it says where it stops remembering.
- **While it works:** a tumbling football and what it's doing ("Going over the trades"), a dot for each search. **Stop** (or Escape) abandons an answer: stopped before it starts writing, your question goes back in the box; stopped partway, what it wrote stays, marked Stopped.
- **How I found this** under an answer shows its searches; **Copy** copies the question and answer as plain text for the group chat. Each answer shows what it cost and how long it took, and the line under the question box the chat's total.
- **Copy for debugging** (a chat's ⋯ menu) copies the whole chat with every search, cost and timing, to send when something goes wrong.
- **Your chats** are saved on your device, named by the AI: rename or delete them (with undo). Coming back to Ask within an hour reopens the chat you were in; otherwise it opens on a new chat, ready to type. On a phone your chats are behind the ☰ button; wider, they're listed beside the chat.
- **Suggestions** for a new chat fit the time of year (the regular season, the playoff race, the playoffs, the offseason), with questions about your team once you've picked it.
- A 💬 **Ask** button at the bottom right of every other tab opens a new chat.
- **🌶️ Unhinged mode:** a second kind of chat for the league's adults, behind a passcode: the same data with the filter off on tone (savage roasts, real adult humor). It runs on our own GPU, so it's there only while that's on; a chat keeps the mode it started in.
- It can be wrong: every answer's searches are there to check. How it works: [docs/ask.md](docs/ask.md).

---

## Across the site
- **Search:** the magnifying glass at the top right (or `/` and ⌘K on a computer). Type part of a player's name, a manager's name or an old team name, a tab or card ("odds", "faab", "record book") or a season. Players come with who has them and their points this season, top scorers first and retired players last; chips narrow it to players, managers or pages, and the last row hands the question to Ask.
- **Player pages:** tap a player's name in a matchup's lineups, the Rosters tab, the Draft board or trade history. You get his bio and who has him now; his recent seasons ("Show earlier seasons" for the rest) with games, points, points per game and rank at his position, in the league's scoring; each season week by week as bars in the color of the league team that had him (faded on its bench, gray when nobody had him), with the rest of this season's weeks as dashed outlines at his expected points (the same numbers the odds and trade tools use) and the week being played filled to his points so far; and his history in the league: each team's run with him and every draft, trade, claim (with its FAAB bid), pick-up and drop.
- **Jump bar:** long tabs have a row of links to their sections, pinned as you scroll, with the section you're reading highlighted.
- **Managers everywhere:** tap a manager's @username in any standings or stats table to open their page in History.
- **Back closes:** with a matchup's lineups or a player's page open, the back button (or a phone's back swipe) closes them instead of leaving the page.
- **Sortable tables:** tap a column header to sort (best first, then reversed, then back to the default order, or use ↺ Default order).
- **Your team:** highlighted in every table and chart, and pre-selected in the trade and waiver tools.
- **Shareable links:** the address bar keeps the tab and season (and the manager page or Ask chat), so refresh, back and shared links land on the same view. Back, forward (or a swipe) and refresh also return to where each view was scrolled.
- **Link previews:** links to the site preview as a picture in group chats and on social sites: a matchup (its score, win-odds line and the play that swung it most), a week (its awards, or every matchup's score and odds while it's being played, and its biggest swing), a manager's page (record, titles, points per game, best finish), or the league itself (its photo and the standings' top six). Any address copied from the browser works; **Share** on a matchup's lineups, **Share week** on Weekly Matchups and the share icon on a manager page give the same links, from your phone's share sheet or copied. Sharing your own game puts your team on the left for everyone; otherwise a finished game's winner goes first. Opening a link goes straight to that view.
- **Definitions:** dotted-underlined terms (GB, PB, Core/wk, luck factor…) explain themselves on hover or tap.
- **How this works:** each card's explanation (how a number is worked out) is folded under How this works at its foot; tap to read it.
- **Phones:**
  - the tab row scrolls sideways;
  - team names stay pinned as wide tables scroll;
  - tap a chart point for its details and tap again to close.
- **Home screen app:** add it to your phone's home screen for a football icon and a full-screen view.
- **Chalkboard background:** faint plays draw themselves behind the page, each at a new angle and slowly drifting; cards are slightly see-through so it shows faintly behind them.
- **Smooth tab switches:** tabs crossfade instead of jumping (in Safari, the new tab fades in). Charts build as they come into view, so a tab shows up straight away.
- **Home:** the league logo and name take you back to the current season's Overview.
- **Easter egg:** mash the league logo. 🥅
- **Light and dark themes:** follows your device by default; dark mode is true black.
- **Loading and errors:** a tumbling football while things load, and a **Try again** button if something fails.
