/**
 * The standings a What-If scenario gives: records after the picked (and finished) games, the rest
 * still to play, seeded as the league seeds them (as seedTeams: division winners first, then the best
 * records; ties on record go to points for, or for a division with format.divisionRecordTiebreak to
 * division record first). Records are compared by winning percentage, since with
 * only some games picked teams have played different numbers; once all are, that's the same as wins. Points for is the points so far plus each team's
 * projected points for every week left (the playoff odds' expected points), so a tie on record
 * goes the way the model expects the points to.
 */

import { divisionPct, type OddsTeam, type PlayoffFormat, type RemainingGame } from './playoffOdds';

export interface ScenarioRow {
  rosterId: number;
  wins: number;
  losses: number;
  ties: number;
  /** Points so far plus projected points for the weeks left */
  points: number;
  /** Games not picked or finished yet (and median games still to play) */
  toPlay: number;
  seed: number | null;
  divisionWinner: boolean;
  division: number;
  divisionName?: string;
  /** Record against its own division, picked games included */
  divWins: number;
  divLosses: number;
  divTies: number;
  /** Level on record with a team across a line that points then decide: the last playoff spot or the division */
  tiedFor: 'spot' | 'division' | null;
}

export interface ScenarioStandings {
  /** Division leaders (with divisions), else the playoff teams, in seed order */
  leaders: ScenarioRow[];
  /** Wild cards (with divisions), in seed order */
  wildCards: ScenarioRow[];
  /** The rest, best record first */
  out: ScenarioRow[];
}

/** Winning percentage, ties half a win */
const recordValue = (r: { wins: number; losses: number; ties: number }) => {
  const g = r.wins + r.losses + r.ties;
  return g ? (r.wins + r.ties / 2) / g : 0;
};

export function scenarioStandings(args: {
  teams: OddsTeam[];
  format: PlayoffFormat;
  remaining: RemainingGame[];
  /** Remaining-game index -> its winner: the picks and the finished games */
  decided: Record<number, number>;
  /** Each team's projected points by week (absolute), for the weeks left */
  gamePoints?: Record<number, Record<number, number>> | null;
}): ScenarioStandings {
  const { teams, format, remaining, decided, gamePoints } = args;
  const weeks = [...new Set(remaining.map((g) => g.week))];
  const rows = new Map<number, ScenarioRow>(
    teams.map((t) => [
      t.rosterId,
      {
        rosterId: t.rosterId,
        wins: t.wins,
        losses: t.losses,
        ties: t.ties,
        points: t.pointsFor + weeks.reduce((s, w) => s + (gamePoints?.[w]?.[t.rosterId] ?? 0), 0),
        // A median league plays the median every week too, never picked
        toPlay: (format as PlayoffFormat & { median?: boolean }).median ? weeks.length : 0,
        seed: null,
        divisionWinner: false,
        division: t.division,
        divisionName: t.divisionName,
        divWins: t.divWins ?? 0,
        divLosses: t.divLosses ?? 0,
        divTies: t.divTies ?? 0,
        tiedFor: null,
      },
    ])
  );
  remaining.forEach((g, i) => {
    const winner = decided[i];
    const [ra, rb] = [rows.get(g.a), rows.get(g.b)];
    if (winner !== undefined && ra && rb && ra.division && ra.division === rb.division) {
      const [w, l] = winner === g.a ? [ra, rb] : [rb, ra];
      w.divWins++;
      l.divLosses++;
    }
    for (const id of [g.a, g.b]) {
      const r = rows.get(id);
      if (!r) continue;
      if (winner === undefined) r.toPlay++;
      else if (winner === id) r.wins++;
      else r.losses++;
    }
  });
  const all = [...rows.values()];
  const byRecord = (a: ScenarioRow, b: ScenarioRow) => recordValue(b) - recordValue(a) || b.points - a.points || a.rosterId - b.rosterId;
  // Seeding as seedTeams: each division's best record wins it and is seeded first, then the best of the rest
  const ranked = [...all].sort(byRecord);
  const divTb = format.hasDivisions && !!format.divisionRecordTiebreak;
  // A division: best record, then (divTb) division record, then points
  const byDivision = (a: ScenarioRow, b: ScenarioRow) =>
    recordValue(b) - recordValue(a) || (divTb ? divisionPct(b) - divisionPct(a) : 0) || b.points - a.points || a.rosterId - b.rosterId;
  if (format.hasDivisions) {
    const seen = new Set<number>();
    for (const r of [...all].sort(byDivision)) {
      if (seen.has(r.division)) continue;
      seen.add(r.division);
      r.divisionWinner = true;
    }
  }
  [...ranked.filter((r) => r.divisionWinner), ...ranked.filter((r) => !r.divisionWinner)]
    .slice(0, format.playoffTeams)
    .forEach((r, i) => (r.seed = i + 1));
  // Points decide the last spot: the last team in and the best team out level on record
  const inTeams = all.filter((r) => r.seed !== null);
  const outTeams = all.filter((r) => r.seed === null).sort(byRecord);
  if (outTeams.length) {
    // Everyone level with the best team out, in or out (division winners are in on their own)
    const contenders = inTeams.filter((r) => !(format.hasDivisions && r.divisionWinner));
    const level = [...contenders, ...outTeams].filter((r) => recordValue(r) === recordValue(outTeams[0]));
    if (level.some((r) => r.seed !== null)) for (const r of level) r.tiedFor = 'spot';
  }
  // And a division: its leader and a team level with it
  if (format.hasDivisions) {
    for (const lead of all.filter((r) => r.divisionWinner)) {
      const level = all.filter(
        (r) => r.division === lead.division && r !== lead && recordValue(r) === recordValue(lead) && (!divTb || divisionPct(r) === divisionPct(lead))
      );
      if (level.length) {
        lead.tiedFor = 'division';
        for (const r of level) r.tiedFor ??= 'division';
      }
    }
  }
  const bySeed = (a: ScenarioRow, b: ScenarioRow) => (a.seed ?? 99) - (b.seed ?? 99);
  if (!format.hasDivisions) return { leaders: inTeams.sort(bySeed), wildCards: [], out: outTeams };
  return {
    leaders: inTeams.filter((r) => r.divisionWinner).sort(bySeed),
    wildCards: inTeams.filter((r) => !r.divisionWinner).sort(bySeed),
    out: outTeams,
  };
}
