# League Settings

How the site reads the league's structure (season length, playoff size, divisions, toilet bowl) from Sleeper instead of hard-coding it, so a change in the Sleeper league settings shows up on the site without a code change.

## Where it's computed

`web/lib/leagueSettings.ts` → `getLeagueSettings(league)` turns the Sleeper league object (`/v1/league/{id}`) into a `LeagueSettings` object (`web/lib/types.ts`):

| Field | From Sleeper | Default if missing |
|---|---|---|
| `regularSeasonStart` | `settings.start_week` | 1 |
| `regularSeasonEnd` | `settings.playoff_week_start - 1` | 14 |
| `playoffStart` | `settings.playoff_week_start` | 15 |
| `lastPlayoffWeek` | `playoff_week_start`, `playoff_round_type` (one week a round, a two-week final, or two weeks a round) and `playoff_teams` (`lastPlayoffWeek` in `web/lib/analyze/playoffRun.ts`) | 17 |
| `totalTeams` | `settings.num_teams` | 12 |
| `playoffTeams` | `settings.playoff_teams` | 6 |
| `divisions` | `settings.divisions` | 0 |
| `hasToiletBowl` | `loser_bracket_id` is set | false |

The current league has 12 teams in 3 divisions, a 14-week regular season, a 6-team playoff starting in week 15, and a 6-team toilet bowl.

## Where it's used

`web/components/App.tsx` computes it for the selected season and uses:

- **`regularSeasonEnd`**
  - caps the weekly analytics (the Stats tab) at completed regular-season weeks;
  - decides whether the regular season is in progress, which switches the Playoffs tab between the playoff picture and the brackets and shows or hides the trade and waiver tools at the top of Rosters;
  - sets the Live tab's last week (with `lastPlayoffWeek`, which also ends the playoff weeks' live views);
  - drives Overview's "Stats through week X of 14" line.
- **`playoffTeams`** and **`divisions`**: division standings, the wild card race and its cutoff line, and the overall standings when there are no divisions.
- **`hasToiletBowl`**: whether the Playoffs tab shows the toilet bowl bracket for a finished season.
- **`regularSeasonEnd`, `playoffStart` and `playoffTeams`**: `web/lib/analyze/brackets.ts` (`buildPostseasonBrackets`) places each playoff round in its weeks and numbers the placement games.

The playoff odds, trade analyzer, waiver finder and history don't use `getLeagueSettings`. They run on the server and read the same Sleeper fields directly:
- `web/lib/oddsData.ts` (`playoffFormat`, `loadOddsInputs`) reads `playoff_week_start`, `playoff_teams` and `divisions`, and counts the toilet bowl as on if this season or last season had one, since Sleeper only creates the bracket once the playoffs start.
- `web/lib/historyData.ts` reads `playoff_week_start` and each season's brackets.

## Assumptions

- **Seeding:** division winners are seeded first, then wild cards. Ties on record go to points for, which is how Sleeper seeds its bracket.
- **Division tiebreak (the league's own rule, from 2026):** a tie on record for a division goes to division record, then points for. Wild cards still go to points for, and division winners are still seeded among themselves by record, then points for. Sleeper doesn't have this rule, so the commissioner sets the bracket by it. The switch is `LEAGUE_RULES.divisionRecordTiebreakFrom` in `web/lib/config.ts` (`null` turns it off). It reaches everything that ranks teams through `PlayoffFormat.divisionRecordTiebreak` (set by `playoffFormat`) and `calculateDivisionStandings`. Each team's division record goes along as `divWins`, `divLosses` and `divTies`, and the remaining division games count in the simulation, the exact scenarios and What If. With the rule on, the division cards show the Div column on phones from the start. The header's settings menu (the gear) lets a viewer pick Sleeper's tiebreaks instead (saved on their device; the Playoffs tab then loads `/api/playoff-odds?tiebreak=points`). The odds history, trade tools and Ask chat always use the league's rule.
- **Byes:** the top 2 seeds get first-round byes. This is the bracket shape this league uses, and it's assumed rather than read from Sleeper (`playoffFormat` sets `byes: 2`).
- **Commissioner edits:** Sleeper's bracket is the bracket shown, with each team at the seed Sleeper placed it (`bracketSeeds`). A team the commissioner seeded differently from the rules above gets a ✎ on its seed, with its seed by the rules on hover or tap (`buildSeedMap` in `web/lib/analyze/brackets.ts`). A score set by hand (`custom_points`) replaces the computed one everywhere (`web/lib/scoreEdits.ts`), as it does in Sleeper's records and points for; the Ask database keeps the difference as `games.commissioner_adjustment`.
- **Toilet bowl:** the lower score advances, so the final's "winner" in Sleeper's losers bracket is the team that loses the toilet bowl.
