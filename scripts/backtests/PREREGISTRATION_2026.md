# 2026 out-of-sample evaluation: preregistration

Written on 2026-10-20, before week 7 kicks off. Every parameter in the model was set using
2022-2025 (and weeks 1-6 of 2026 for nothing but bug fixes), so weeks 7-14 of 2026 are the
first data no tuning has touched. This fixes, in advance, what will be scored and how the
results will be used. Changes after the first snapshot are limited to bug fixes, each logged
at the bottom with its date.

## Model under test

The deployed site as of main commit `3b4da99` (the commit hash identifies it; a tag such as `model-2026-w7` can be added on GitHub): the playoff model with
player values half projection, half season points per game (padded with 3 games of
projection), a team's expected score at the league average plus 0.75 of its best lineup's
distance from the league's, single-game spreads of 0.8x the weekly spread next week and 2x
later, the Live tab's whole-game spread of 0.7x, injured players discounted by their measured
return rates (including, new this week, players ruled out after playing their last game, and
this week's game for anyone ruled out), and no streaming from waivers (`streaming.py` found it
no better).

## Data

- **As deployed:** `.github/workflows/prediction-log.yml` saves the site's playoff odds, trade
  data (expected scores per week, spread, every rostered player's injury status and values) and
  Live inputs on Wednesdays after scoring and before the Thursday, Sunday and Monday kickoffs,
  to the `prediction-log` branch. Missed or failed runs are reported as missing, not
  backfilled.
- **Archive replay:** at season end, `fetch_history.py` caches 2026, and the existing backtests
  run on it unchanged except for including 2026 (`live_pregame.py` skips 2026 today; that line
  is removed). Sleeper's archived projections are pre-game, but its injury statuses are as of
  when they're fetched, so injury questions use the as-deployed data only.

## Questions and analyses (`eval_2026.py` unless noted)

Primary:

1. **P1, playoff odds.** Brier score (and log loss) of each Wednesday snapshot's playoff odds,
   weeks 7-14, all 12 teams, against who made the playoffs. Compared with (a) the same
   simulator with every remaining game a coin flip and (b) the 2022-2025 out-of-sample range
   (Brier 0.078-0.148 by season, 0.1177 overall). Calibration table and slope.
   *Expected:* better than coin-flip-the-rest and inside the 2022-2025 range.

Secondary:

2. **P2, single games.** Log loss of next week's game win odds from the Wednesday snapshots
   (about 48 games). *Expected:* about 0.66 (2022-2025), below 0.693 (coin flip).
3. **P3, Live odds at kickoff.** `live_pregame.py` on 2026 at the fixed 0.7 scale (archive
   replay). *Expected:* about 0.59 (2022-2025).
4. **H1, the injury fix.** For players ruled out in a Wednesday snapshot whose team plays
   that week: did he play? Brier of the model's play rates (76% for one hurt in his last game
   or out one game; 40%, 38%, 48% after more; none from IR before 4 games) against the old
   behavior (full value this week whenever Sleeper still projected him), pooled over all
   groups, with a 95% interval resampling players. About 30 such players a week, so roughly
   240 player-weeks; the hurt-in-his-last-game group alone (about 1 a week) is too small to
   judge by itself and is reported descriptively.

## Decision rules

- **Model as is:** kept if P1 beats coin-flip-the-rest and falls inside the 2022-2025 range.
  If it's worse than the worst 2022-2025 season (0.148), look for a cause before changing
  anything; one season is weak evidence.
- **Injury fix:** kept unless the pooled Brier difference is positive with its 95% interval
  above zero.
- **Any change for 2027:** must pass leave-one-season-out on 2022-2026 (five seasons): better
  on a proper scoring rule held out, 95% interval (clustered by team-season) excluding zero,
  and better in at least 3 of 5 held-out seasons. Otherwise the simpler model stays.
- **Not allowed:** re-tuning on 2026 before this analysis is run, adding analyses after seeing
  results without labeling them exploratory, or dropping weeks.

## Known limitations

- One season, 12 teams: P1 rests on 12 playoff outcomes seen from 8 weeks, so its interval
  will be wide. It can flag a broken model, not fine-tune a working one.
- Wednesday snapshots come after waivers but before late-week injury news; Live odds at
  kickoff (P3) cover that.
- GitHub can start scheduled runs late; a Sunday snapshot that lands after 1 PM ET kickoff is
  excluded from anything about kickoff.

## Addendum (2026-10-21): rules for a better simulator, set before its every-week results

The model research (`README.md`, `HANDOFF.md`) moves to building the most accurate simulator
for every odds the site shows. The owner chose to ship each improvement as soon as it is
proven, logged below with its date; the questions above (P1-P3, H1) are still scored on the
deployed model as of each Wednesday snapshot, and `eval_2026.py` scores old against new.

- **Primary score** (weeks 4, 7 and 10 had already been studied; every other week had not):
  playoff Brier on the crawled leagues with 12 teams, under our rules (3 divisions of 4,
  assigned at random in the crawled leagues; head-to-head wins, then points for; the
  division winners and 3 wildcards make the playoffs, division winners seeded 1-3, top 2
  get byes), on real schedules (`rank_odds.py --weekly --rules ours`), from a snapshot every week from week 3 to the end of the regular season (week
  3 is the first with a weekly spread to measure), leave one season out on 2018-2025.
- **Secondary:** bye Brier, final rank (ranked probability score), wins (CRPS), playoff
  Brier pooled over all league sizes and with each league's own playoff size, title and
  toilet bowl, single games and Live at kickoff (log loss), calibration slope.
- **A change is adopted only if** it beats the model it would replace on the primary score
  held out, with a 95% interval resampling leagues (checked again resampling groups of
  leagues that share managers) excluding zero, in at least 5 of 8 seasons, **and by at
  least 0.0005 Brier**. Otherwise the simpler model stays. Development may use the
  schedule-averaged targets (`rank_odds.py`); the decision uses real schedules.
- **One-shot confirmation:** after the 2026 season, 2026 leagues are crawled with the same
  rules (`crawl_leagues.py --seasons 2026`) and the adopted model, frozen, is scored on them
  once. Nothing is tuned on 2026 before that.
- **Own league:** each candidate is also scored on our 2022-2025 seasons, which are not in
  the crawl (fitted on crawled leagues only); reported with intervals, never tuned on.
- Every variant tried goes in `LOG.md`, failures included.
- Drafted the same day without divisions; corrected on finding that our league has used 3
  divisions since 2024 (2026 too). Both versions are run and reported; they agree.

## Addendum (2026-10-26): rules for improving the live win odds, set before any results

The Live tab's win odds (`liveWinOdds`, web/lib/analyze/live.ts) are replayed through every
finished week from nflverse play-by-play (scripts/build_play_timelines.py,
web/scripts/build-win-history.ts). These rules are fixed before any variant is fitted.

- **Data.** Exploratory diagnostics on this league's 2022-2026 replays (about 440 matchups):
  used to choose what to test, never to fit or to decide. Fitting and evaluation on crawled
  12-team leagues 2018-2025, replayed the same way, this league excluded. Crawled 2026
  leagues are a one-shot confirmation after the season.
- **Primary score.** Log loss of the live odds, averaged over each matchup's game time (a
  sample every 3 minutes while games are on), each matchup weighted equally; decided
  matchups only. Secondary: the same by stage of the week (kickoff, then quarters of the
  week's game time), Brier, and the calibration slope (logistic regression of the outcome on
  the odds' log-odds).
- **Adoption.** A variant replaces the current model only if, predicting each season from a
  fit on the other seasons, it lowers the primary score by at least 0.002, with a 95%
  interval resampling leagues that excludes zero, in at least 6 of 8 seasons. Ties go to the
  simpler model. Variants are tried in order of complexity: recalibrating the spread by time
  left, correcting the projections' skew, a game-clock production curve, game state
  (score, possession, field position), correlated players, and player-level simulation.
- **No tuning on 2026 data** before the season's confirmation.

## Log of changes after the first snapshot

- 2026-10-20: snapshots before kickoffs also save Sleeper's full projection file (every player's
  injury status at the time), for future injury backtests. Data collection only; no analysis
  above changes.
- 2026-10-22, before any week-7 game: **the fitted model ships and becomes the model under
  test.** The site's playoff odds now use `fittedStrength` (web/lib/analyze/playoffOdds.ts:
  lineup and points-per-game weights and a persistent team spread per snapshot week, fitted
  on 2018-2025 crawled 12-team leagues by scripts/backtests/export_model.py; no 2026 data
  used), adopted under the addendum's rule (rank_odds.py --weekly --rules ours: -0.0062 vs the
  earlier model, 8 of 8 seasons). Frozen as of the commit that adds this entry.
  - **P1 becomes a head-to-head.** Every playoff-odds snapshot from deploy on logs both
    models: `odds` (fitted) and `previousModel` (the earlier model above, unchanged). Scored
    on weeks 7-14: playoff Brier of each and the difference, with an interval resampling
    teams. Snapshots before deploy have the earlier model only and are scored as before.
    Twelve teams over eight weeks is weak evidence; no decision rests on it alone.
  - **The confirmatory test** is the addendum's one-shot crawl of 2026 leagues after the
    season, on this frozen model.
  - P2 (single games), P3 (Live) and H1 (injury fix) are unchanged: the trade tools, single
    games and Live still use the earlier model.
- 2026-10-22, before any week-7 game: **the trade tools and the Live tab's injury handling ship.**
  - Trade tools: single-game win odds from a model fitted for one week's score
    (`singleGameModel`; single_games.py: next week -0.00071 Brier, 6 of 8 seasons; 2-4 weeks
    -0.00344, 8 of 8), and a trade's lineup change weighted by the fitted lineup weight
    instead of 0.75 (trades.py: a trade's projected change showed up at 0.43, 95% 0.40-0.46).
    The trade data keeps logging the earlier model's `meanByWeek` and `spread`, so **P2 is
    scored on both**: the earlier model as specified above, and the shipped single-game model
    (`model.games`) on the same games.
  - Live tab: Doubtful players count 0 and Questionable 0.9 of their projection before
    kickoff (injuries.py). **P3** (archive replay at kickoff) is unaffected: the archive's
    injury statuses are from after the season.
  - Past seasons' trade grades regenerated on the fitted models.

- 2026-10-26: **the Live tab's spread scale changes from 0.7 to 1.0** under the live addendum's
  rule. Rung 1 (one multiplier on the spread) lowered the primary score in all 8 held-out
  seasons of the crawled replay (-0.004 to -0.146; live_eval.py, LOG.md); the value shipped is
  the fit on 2022-2025 (x1.43; projections like Sleeper's now). Rungs 2-3 and two added variants
  (logged as deviations before their runs) failed. No 2026 data used. The win history is
  rebuilt with the new scale. **P3** (the archive replay at kickoff) is scored on both scales.
  The one-shot crawled-2026 confirmation covers this model.
- 2026-10-26: **the playoff and trade tools' injury return rates change** (RETURN_RATE, web/lib/
  analyze/availability.ts: 0.76, 0.40, 0.38, 0.48 -> 0.66, 0.44, 0.43, 0.43), rebuilt reproducibly
  by scripts/backtests/returns.py and better leaving each season out (5 of 8 seasons on absences
  that ended, 8 of 8 on all; the earlier rates came from an unkept scratch run). They only scale
  injured players' later weeks, so the fitted strength model under test is otherwise unchanged;
  `previousModel` keeps logging for P1. No 2026 data used. The Power Rankings' rank ranges now use
  a strength uncertainty measured including the playoff weeks (descriptive; the odds' tau is
  unchanged, tau_playoffs.py fell under the bar).
- 2026-10-29: **the trade tools' season odds move a traded team's playoff weeks by the trade's
  lineup change over the playoff weeks** (meansAfterTrade, web/lib/analyze/trade.ts) instead of
  its regular-season average: on 28,913 teams in real trades (trade_waivers.py, rule set before
  the run) it predicted playoff-week scores better (-0.40, 95% -0.69 to -0.12, 6 of 8 seasons).
  Trade tools and stored trade grades only (rebuilt 2022-2025); the playoff odds under test (P1)
  don't use it. The same run rejected measuring trades against each roster's best waiver moves.
  No 2026 data used.
- 2026-11-15: **once a week's first NFL game kicks off, the odds shown use that week's live
  odds for its games** (the Live tab's model, unchanged): the playoff odds, What If, Games Ahead
  and the trade tools. Conditioning on results already in, not a model change: nothing fitted or
  tuned. The logged predictions are untouched: `/api/playoff-odds` keeps `odds`, `previousModel`
  and `gameOdds` as the before-kickoff models (P1, P2 score them as before) and adds the live
  version as a separate `live` field; `/api/trade-data` keeps `model.games` and `meanByWeek` (P2)
  and adds `model.live`. No 2026 data used.
- 2026-11-15: **a player ruled out after playing in the week being played** (Brock Bowers, hurt
  in week 10's game) is discounted from his team's next game on, as having missed none yet, using
  the measured return rates unchanged. Before, the discount treated the game he'd played as one in
  doubt, so next week counted as his second game out (back by then 81% instead of 66%). A bug fix
  in applying the injury rule, not a model change: nothing fitted or tuned. Past odds history and
  trade grades don't use injury statuses, so nothing is rebuilt. No 2026 data used.
- 2026-11-20: **the fitted model is refitted with a bug fixed in its player values**
  (`leagues_fit.table`): a player whose team was on bye in the snapshot week (projected 0 then)
  was valued at 0 for the rest of the season; he now goes by the following week's projection, as
  the site's own odds history and trade grades do. It changed the lineup feature in 62% of the
  crawled snapshots. Same model, features and fitting procedure, refitted on the same 2018-2025
  league-seasons (`byefix_check.py`, `export_model.py`): playoff Brier -0.00030 [-0.00035,
  -0.00024] on all 12-team leagues (7 of 8 seasons), -0.00042 [-0.00051, -0.00033] on active
  leagues (8 of 8); this league's 2022-2025 odds history 0.1394 -> 0.1389, better in all four.
  The single-game model is refitted on the fixed values too. A bug fix, not a tuning: nothing
  chosen on 2026 data. The 2026 evaluation scores the logged predictions as preregistered, which
  were made by the model before the fix up to this date.
- 2026-11-22: **nothing scored here changed.** The trade grades and the odds chart now build player
  values with the live odds' own code (`web/lib/oddsData.ts`), fixing a player out hurt in the
  carried-forward week being valued at 0 all season; the live playoff odds and trade-data inputs
  were checked identical before and after. The same rule in `leagues_fit.table` was measured
  (`injury_return_check.py`: playoff Brier -0.00016 [-0.00032, -0.00001] on active leagues, 4 of 8)
  but the fitted model is **not** refitted with it during the evaluation (LOG.md).
- 2026-12-15, during the 2026 playoffs (week 15, before kickoff), owner's decision after tests
  11-12: (1) the week being played uses the Live tab's odds before kickoff too, everywhere (cards,
  Who Wins It All, the season odds' `live` run, the trade tools); the single-game model's odds
  stay in `gameOdds` and `odds`, which the 2026 evaluation logs and scores, so its analysis is
  unchanged. Evidence: exploratory, at kickoff the Live model beat the single-game odds in every
  season 2020-2025 (LOG.md). (2) Who Wins It All and the odds history's playoff weeks draw one
  strength offset per team per run, sd `rankTau` (test 11's S+tau: better on every score, under
  the bar). Earlier the same day, playoff games had been given the single-game odds before
  kickoff; (1) replaces that.

## Addendum (2026-10-26): further live-odds tests, set before their data is examined

Five more tests, on the live addendum's primary score and adoption rule (>= 0.002 lower
time-averaged log loss, 95% interval resampling leagues excluding 0, >= 6 of 8 held-out
seasons) unless stated, each logged in LOG.md before it runs:

1. **In-game injuries.** Plays the play-by-play marks "was injured during the play": the injured
   starter's remaining expected points scaled by the chance he returns given the minutes since
   with no further involvement (fitted on the training seasons). First its ceiling (an oracle
   that knows whether he returns); the model only if the ceiling reaches the bar.
2. **Vegas lines.** First a diagnostic on the player-week table: does a player's miss on his
   Sleeper projection track his team's implied points (nflverse closing spread and total)? A
   model only if it does (partial correlation with an interval excluding 0).
3. **Team strength as a state-space model** (season odds): reported against the shipped fitted
   model under the season addendum's rule, and the Power Rankings' ranges checked for coverage.
4. **Late-game accuracy.** A secondary target, set now: log loss over samples where under 5% of
   a matchup's kickoff variance is left. Tested: each player's remaining points drawn from their
   empirical distribution (by position and share of game left, training seasons) instead of a
   normal. Adoption on the primary score as usual; the late-game score is reported, and a
   variant that improves only it (>= 0.01, 6 of 8) is reported as a candidate, not adopted.
5. **Kalshi player props.** 2026 weeks 1-7 are exploration (kalshi_live.py). Fitted on 2025's
   per-stat props (anytime TD from week 1; yards ladders from week 5; receptions and passing TDs
   later), converted to expected half-PPR points; scored on 2025 crawled leagues' replays,
   leaving each 2025 week out, on the weeks the props cover. The confirmatory test is one-shot
   on 2026 weeks 8 through 18 of crawled leagues, after the season, with the blend frozen before
   week 8's data is examined.

## Addendum (2026-10-26, later): test 6, end-game drives, set before it runs

The averaged scores hide the moments where a fantasy matchup hinges on one last NFL drive.
- **Target.** High-leverage end-game moments: samples where the shipped model's odds are between
  10% and 90% and at least one modelled starter of the matchup is in an NFL game in its last 5
  minutes (4th quarter 5:00 or less, or overtime). Log loss over those samples, each matchup's
  averaged, over the matchups that reach one. Crawled 12-team leagues 2018-2025, as before.
- **Variant 6a.** For each team in such a game: nflfastR's next-score probabilities at the latest
  play (td_prob and fg_prob for the team with the ball; opp_td_prob and opp_fg_prob for the
  other) as one discrete outcome: no score, a field goal (its kicker: 3 points in the league's
  scoring, approximately; not a field goal of a given length), or a touchdown, given to its
  players by their share of the team's projected rushing and receiving touchdowns (a receiving
  touchdown also gives the team's QB a passing touchdown; the kicker an extra point). Those
  players' smooth remaining expectation keeps only its non-touchdown part. Defenses keep the
  current model. Nothing is fitted (the multiplier is L1a's, fitted leaving the season out).
- **Variant 6b.** 6a, but a team trailing by 4 to 8 with 2:00 or less left gets no field-goal
  chance (it needs a touchdown).
- **Adoption** (set now): the high-leverage score improves by >= 0.01 with a 95% interval
  resampling leagues excluding 0, in >= 6 of 8 seasons, and the primary score doesn't get worse
  by more than 0.0005 in any season.
- **Test 6 confirmation (2026-10-26, after seeing only 2022-2025 on this target).** Variant 6a/6b
  missed its preregistered bar (high-leverage score -0.0005 to -0.0007, 0 of 8 at 0.01). An
  exploratory look at 2022-2025 restricted to pivotal end-game moments (a matchup starter in a
  game's last 5 minutes and the drive model moving the odds 5+ points; chosen on the two models'
  predictions only, not outcomes) found -0.055 to -0.066 log loss (6b). Confirmation, set now, on
  the untouched 2018-2021: 6b's log loss on those pivotal moments improves by >= 0.01 with a 95%
  interval resampling leagues excluding 0, in >= 3 of the 4 seasons. If it confirms, 6b ships for
  the Live tab's last minutes only, and the win-history charts are rebuilt.
  Result: 2 of 4 seasons (all four better: -0.009 to -0.052); not confirmed, not shipped. 6b is
  carried into the season-end 2026 confirmation as a named candidate, on the same pivotal-moment
  target and bar (>= 0.01, interval excluding 0).

## Addendum (2026-10-26, later): test 7, player-level distributions, set before it runs

Prompted by a live case: one team done, the other ahead by under a point with one receiver
playing, shown at 92%. A player's remaining points aren't a symmetric curve: often a lot, often
nothing, rarely negative (a lost fumble). This replaces the normal approximation with each
player's real distribution.
- **Model (L6).** Each modelled starter's remaining points = r x (his projection x share of
  game left, in the league's scoring), r drawn from the empirical distribution of (points he
  actually scored from then on) / (half-PPR projection x share left) among the training seasons'
  player-moments (live_state.py), by position (QB, RB, WR, TE, K), half-PPR projection (under 8,
  8-14, 14+) and share of game left (6 bins; before kickoff uses the first), as 64 quantiles.
  Defenses keep the current model's normal (with L1a's multiplier). The margin's distribution is
  the players' convolved on a half-point grid (FFT, on the GPU); a's odds = P(current margin +
  remaining margin > 0). Nothing else is fitted; the tables are fitted leaving the season out.
- **Targets.** Primary as always. Secondary, set now: one-sided close moments, where one side's
  remaining variance is under 2% of the matchup's, the other side still has players, and the
  score margin is under 10 points; log loss over those samples per matchup, averaged.
- **Adoption.** Everywhere, if the primary rule passes (>= 0.002, interval excluding 0, 6 of 8).
  Otherwise for the one-sided moments only, if that target improves >= 0.01 with an interval
  excluding 0 in 6 of 8 seasons and the primary score gets no worse than +0.0005 in any season.
  Test 7 result: not adopted (the one-sided target passed 6 of 8, but the primary score got worse
  in 2018 and 2019, everywhere and as a hybrid used only in one-sided moments). The hybrid is
  carried into the season-end 2026 confirmation as a named candidate: one-sided close moments
  >= 0.01 better with an interval excluding 0, and the primary score no worse than +0.0005.
- 2026-10-26, **owner's decision after test 7's results: the hybrid ships**, judged on 2020-2025,
  the seasons whose projections are like Sleeper's now (2018 lacks retired players' projections;
  2019's were the weakest: points per projected point 0.65 vs 0.84-0.90 from 2022), the same
  reasoning that set the live spread scale on 2022-2025. On 2020-2025: one-sided close moments
  -0.016 to -0.032 (6 of 6 meet 0.01) and the primary score -0.0003 to -0.0010 (6 of 6 better).
  This is a deviation from the rule as written (which required no season worse), chosen after
  seeing 2018-2019 fail; the season-end 2026 confirmation stays one-shot, and the hybrid comes out
  if it fails there. Production tables are fitted on 2020-2025.

## Addendum (2026-10-26, final): the live model's 2026 confirmation, frozen before any 2026 crawl

One candidate, to keep the one-shot test clean: **the shipped Live model** as of commit
`41aedc4` (spread scale 1.0; the player-based blend from 5% to 1% of the remaining variance, tables
fitted on 2020-2025). Dropped before the crawl: the end-game drive model (on top of the blend it
made pivotal end-game moments worse in 4 of 6 seasons, 2020-2025).
- **Data.** 12-team crawled leagues' 2026 regular seasons, crawled once after the season (same
  filters as 2018-2025: played, no IDP, this league left out), replayed with live_replay.py.
- **Comparison.** The shipped model vs the earlier one (scale 0.7, no blend), and vs scale 1.0
  without the blend (the blend's own contribution).
- **Targets and rules.** Primary score (time-averaged log loss): the shipped model must beat the
  earlier one by >= 0.002 with a 95% interval resampling leagues excluding 0. One-sided close
  moments (one side under 2% of the remaining variance, the other still playing, margin under
  10): the blend must improve on scale 1.0 alone by >= 0.01 with an interval excluding 0, and not
  worsen the primary score by more than 0.0005. Any part that fails is removed for 2027.
- Reported whatever the result, in LOG.md and FINDINGS.md.

## Addendum (2026-11-01): test 8, game state in a player's remaining-points range, set before it runs

For the Live tab's "What it takes" panel, which shows each remaining player's range of points
still to come (the 25th-75th percentile of the shipped player tables, remainingPoints.json). The
exploration (live_state.py) found receivers' remaining points move strongly with the score (a WR
up 17+ in the 3rd quarter scores 0.57 of his remaining projection, down 9-16 1.32). Game state
failed for the matchup odds (rung 4, 0 of 8); this asks only whether it sharpens one player's
range. It does not touch the 2026 odds, which stay frozen for the season-end confirmation.
- **Baseline (shipped L6 tables).** 64 quantiles of r = points from then on / (half-PPR projection
  x share left), by position (QB, RB, WR, TE, K), projection bin (under 8, 8-14, 14+) and share-left
  bin (the shipped 6), as live_sim.py builds them.
- **Candidate (G).** The same with a fifth dimension while the game is on (share left under 0.95):
  his team's score margin, in 5 buckets (-17 or worse, -16 to -9, -8 to +8, +9 to +16, +17 or
  better). A cell with under 200 moments falls back to the baseline's cell. Share left already
  stands for the quarter. Nothing else changes.
- **Fit and data.** live_state.parquet, the same filters as live_sim.py. Tables fitted on 2020-2025
  leaving the scored season out (2018 and 2019 are scored with tables from all of 2020-2025), as the
  site's tables are.
- **Score.** Quantile (pinball) loss averaged over the 64 levels with live_sim.py's weights (a CRPS),
  in points: each quantile x projection x share left against the points actually scored from then
  on, over in-game moments (share left 0.02-0.95), averaged per player-game, then over player-games.
  95% interval by resampling player-games (1,000 draws).
- **Rule.** G is better if the pooled 2020-2025 loss falls by at least 1% with an interval
  excluding 0, and it is lower in at least 6 of the 8 seasons. Also reported: coverage of the 25-75
  range (target 50%) and the 10-90 range (target 80%), overall and for receivers with the score
  9+ either way, for both.
- **If G passes**, it becomes a candidate for the 2027 live model (the odds and the panel together,
  so they never disagree), tested then on the matchup odds; in 2026 the panel shows the shipped
  model's ranges with a game-script note. If it fails, the note stays and G is dropped.
  Test 8 result (2026-11-01): **G fails, narrowly.** Lower loss in 8 of 8 seasons (2018 -0.43%,
  2019 -0.71%, 2020-2025 -0.80% to -1.17%), but pooled 2020-2025 -0.98% [-1.09%, -0.88%], short of
  the 1% bar. Dropped as written; the panel keeps the shipped ranges and a game-script note. The
  same margin buckets can be proposed again for 2027's live ladder, scored on the matchup odds.

## Addendum (2026-11-01, later): test 9, finer projection bins in the player tables, set before it runs

Found while building the panel: the shipped tables' lowest projection bin (under 8 half-PPR)
mixes players projected 1 point with ones projected 7.5. Before kickoff, 2020-2025, a WR projected
6.5-8 scored half a point or less 7% of the time; the table gives 33% (TE 7% vs 31%, RB 5% vs
22%), and its median is 0.57 of the projection against 0.79 actual. Overall calibration (the
randomized PIT above) hid it, because the bins' errors cancel.
- **Candidate (F).** The same tables with projection bins at 2, 4, 6, 8, 11, 14 and 18 half-PPR
  points (8 bins) instead of 8 and 14; a cell with under 200 moments falls back to the shipped
  cell. Nothing else changes.
- **Score and data.** As test 8 (pinball loss over the 64 quantiles per player-game, tables fitted
  on 2020-2025 leaving the scored season out, 1,000 player-game resamples), over every moment with
  share left 0.02 or more (before kickoff included, since that is where the bins matter most). Also
  reported: P(half a point or less) by projection band, table against actual.
- **Rule for the panel.** F replaces the panel's player ranges if pooled 2020-2025 loss falls by
  at least 1% with an interval excluding 0 and it is lower in at least 6 of 8 seasons.
- **The odds.** The one-sided odds use the same tables, and they are frozen for the season-end
  confirmation. A pass is reported to the owner, who decides whether the odds take F now (a logged
  deviation, as for the hybrid) or in 2027; until then the panel's ranges and the odds would use
  different tables, and the panel says so.
  Test 9 result (2026-11-01): **F fails the bar, narrowly, while fixing what prompted it.** Lower
  loss in 8 of 8 seasons (2018 -0.20%, 2019 -0.37%, 2020-2025 -0.46% to -0.95%); pooled 2020-2025
  -0.79% [-0.86%, -0.71%], short of 1%. WRs projected 6-8 before kickoff scoring half a point or
  less: actual 7-12% (2020-2025), shipped tables 31-33%, F 10.9%. Not adopted as written; the
  panel and the odds keep the shipped tables, and the choice of a logged deviation is the owner's.
- 2026-11-01, **owner's decision after test 9's results: F ships**, for the panel's ranges and the
  odds' player tables alike, so they never disagree. A logged deviation, judged as the hybrid was:
  test 9 targeted the lowest bin's miscalibration, which F fixes (7-12% actual vs 31-33% shipped
  vs 10.9%), and was better in 8 of 8 seasons on its own score. Its effect on the win odds, the
  shipped hybrid replayed with each set of tables on the same code (live_replay.py LIVE_USE=sim,
  fold tables from live_sim.py; the Oct 26 sim cache is not comparable, built before later model
  changes): primary 2020-2025 -0.00020 to -0.00032 in 5 seasons, +0.00013 in 2021 (2018 +0.0013,
  2019 +0.0004); one-sided close moments 2020-2025 -0.0005 to -0.0020 in 5, +0.0011 in 2021 (2018
  +0.013, 2019 +0.006). Small and below the usual bars; worse in the weak-projection seasons, as
  the hybrid was. **The season-end 2026 confirmation's candidate is now the shipped model with
  these tables** (commit after e631b3e); its rules are unchanged, and F comes out if it fails.

## Addendum (2026-11-02): test 10, each player's own boom-or-bust in his range, set before it runs

Asked by the owner: should a player's range use his own volatility? The tables (since test 9)
know position, projection and time left, not the player; the normal model uses each player's
spread ratio (playerSpreadRatio: his weekly scores' spread over their mean this season, shrunk to
his position's typical ratio with 4 games' weight).
- **Candidate (I).** Test 9's tables with a fourth dimension: the player's spread ratio from his
  earlier weeks of the same season (half-PPR totals from live_state.parquet, the site's formula
  and position priors), in three bands cut at the training seasons' terciles within his position.
  A cell with under 200 moments falls back to the shipped cell.
- **Score, data and rule.** As test 9: pinball loss over the 64 quantiles per player-game, every
  moment with 2%+ of the game left, tables fitted on 2020-2025 leaving the scored season out,
  1,000 player-game resamples. I replaces the tables if pooled 2020-2025 loss falls by at least 1%
  with an interval excluding 0 and it is lower in at least 6 of 8 seasons. Also reported: for WRs
  projected 14+ before kickoff, P(scoring 1.6x the projection or more) by band, actual vs I.
- If I passes, it goes to the owner as test 9 did (the odds are frozen; a change is a logged
  deviation, judged on the one-sided replay as well).
  Test 10 result (2026-11-02): **I fails.** Higher loss in 8 of 8 seasons (2018-2025 +0.09% to
  +0.20%; pooled 2020-2025 +0.16% [+0.10%, +0.21%]): a player's own spread ratio from earlier weeks
  adds noise, not information, beyond position, projection and time left. WRs projected 14+ before
  kickoff reaching 1.6x their projection: 9-15% actual by season (2020-2025), tables 13-15%, with
  no consistent difference between bands. The ranges stay as they are.

## Addendum (2026-12-15): tests 11-12, the playoffs' odds, set before either runs

Prompted by the 2026 week-15 odds (the owner's question): once the regular season is over, the
title and last-place odds use the week-14 strength weights (`fittedWeights` clamps: lineup 0.84,
ppg 0.28, tau 0), fitted to predict one game, for playoff games up to three weeks out; and at the
first kickoff the Live tab's odds jump from the single-game model's to Sleeper's raw projections.
Fitting and scoring on crawled active 12-team leagues 2018-2025 (`cache/active_leagues.npz`), this
league excluded, leave one season out; nothing from 2026.

**Bar for title and last-place odds (owner's direction, set before these runs).** The 0.0005 bar
was set on playoff Brier (about 0.142 for the shipped model). Title and last-place Brier are about
half that, so an equal bar is twice as strict for them. For tests on title or last-place odds the
bar is the same share of the score: an improvement of at least 0.35% of the shipped model's Brier
on the same snapshots, the 95% interval resampling league-seasons excluding zero, and better in at
least 5 of 8 held-out seasons. Ties go to the simpler model.

**Test 11, the playoff-horizon strength model** (`playoff_horizon.py`). Snapshots at the start of
each playoff week (e = end + 1, end + 2, end + 3: nothing, round 1, rounds 1-2 played), seeds from
the final regular-season standings under our rules (divisions from the schedule where it implies
them; 3 v 6 and 4 v 5, then 1 and 2 host, then the final; the other six in the
lower-score-advances toilet bowl), the champion and last place rebuilt from the real playoff-week
points (as `title_odds.py`). Features as the site computes them at e: projected best lineup from
the week-e values (`table(season, e)`), averaged over the playoff weeks left, and regular-season
points per game, both centered in the league. Each team-week's score in a playoff week is drawn as
league mean + model mean + tau x (one draw per team) + sd x (one per week), sd the league's
regular-season spread. Models, in order of complexity:
- S: shipped (lineup 0.8389, ppg 0.2786, tau 0, every playoff week).
- S+tau: shipped means with tau = `rankTau(e)` (already on the site, measured over the playoff
  weeks by `tau_playoffs.py`); no new fitting.
- F1: weights fitted at each e on the playoff weeks' scores (team-weeks scoring 0 left out),
  one set per e; tau the residual excess over weekly noise at e (as `tau_for`).
- F2: F1 with its own weights per e and weeks ahead (1-3).
Primary: title Brier pooled over the three snapshots. Secondary: last-place Brier, title log loss,
each snapshot alone. Adopted: the simplest model meeting the bar above against S.

**Test 12, anchoring the Live tab at kickoff** (`live_replay.py` / `live_eval.py`, the live
harness). Before kickoff the site shows the single-game model's odds; from the first kickoff, the
Live model's (Sleeper's projections, unshrunk). Candidates, compared with the shipped Live model:
- K1: each team's projected final moved by its kickoff gap d = (single-game expected score) -
  (Sleeper-projected total), scaled by the share of that team's kickoff variance still to play.
- K2: K1 with d multiplied by a weight fitted on the training seasons (0 = shipped, 1 = K1).
Score and bar: the live addendum's (log loss averaged over each matchup's game time; at least
0.002 better, interval excluding zero, at least 6 of 8 seasons); kickoff log loss secondary.
If the single-game model's expected scores can't be rebuilt for the replayed weeks from what the
crawl holds, test 12 is reported as not run, with the reason.
