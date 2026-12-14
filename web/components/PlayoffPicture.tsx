'use client';

import { useLivePoints } from '@/hooks/useLivePoints';
import PlayoffFlowChart from '@/components/PlayoffFlowChart';
import { managerLabel } from '@/lib/managerName';
import { useState, type CSSProperties } from 'react';
import { usePlayoffOdds } from '@/hooks/useOddsData';
import SectionCard from '@/components/ui/SectionCard';
import RetryButton from '@/components/ui/RetryButton';
import BracketBoard, { type BoardColumn, type BoardTeam } from '@/components/BracketBoard';
import OddsHistoryChart from '@/components/OddsHistoryChart';
import GamesAhead from '@/components/GamesAhead';
import WhatIf from '@/components/WhatIf';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import SortableTh, { SortStatus } from '@/components/ui/SortableTh';
import { AccuracyLink } from '@/components/ui/AccuracyLink';
import { clinchText, pathLines, thisWeekLine } from '@/lib/analyze/liveNeeds';
import TeamName, { PIN_TD, PIN_TH } from '@/components/ui/TeamName';
import { useTableSort } from '@/hooks/useTableSort';
import { useColumnPicker, type PickableColumn } from '@/hooks/useColumnPicker';
import ColumnChips from '@/components/ui/ColumnChips';
import { recordValue, sortKeys, sortRows } from '@/lib/tableSort';
import { mineRow, useMyTeam } from '@/hooks/useMyTeam';
import { getHeatmapColorByRatio, RESULT_TEXT_COLORS } from '@/lib/constants';
import { formatRecord } from '@/lib/analyze/playEveryone';
import {
  addDivisionResult,
  formatOdds,
  projectedBracket,
  projectedToiletBracket,
  seedTeams,
  toiletSeeds,
  type OutcomeOdds,
  type OddsTeam,
  type ProjectedBracketGame,
  type TeamScenarios,
} from '@/lib/analyze/playoffOdds';
import Segmented from '@/components/ui/Segmented';
import type { TeamStats } from '@/lib/types';

interface PlayoffPictureProps {
  /** Current season's team stats, for names and divisions */
  teamStats: TeamStats[];
}

const pct = formatOdds;

type Tone = 'good' | 'bad' | 'neutral';
interface Line {
  tone: Tone;
  text: string;
  /** A long path's results, listed by week under the text, and what comes after them */
  steps?: { week: number; results: string[] }[];
  after?: string;
  rivals?: string[];
}

const TONE_COLOR: Record<Tone, string> = {
  good: RESULT_TEXT_COLORS.W,
  bad: RESULT_TEXT_COLORS.L,
  neutral: 'var(--muted)',
};

/** Columns a phone can add to the odds table */
const ODDS_COLUMNS: PickableColumn[] = [
  { key: 'record', label: 'Record' },
  { key: 'seed', label: 'Current seed' },
  { key: 'toiletBye', label: 'Toilet bowl bye' },
];

/** This week's result moves a number by at least this much (a point) before its win / loss pair shows */
const SWING_SHOWN = 0.01;

/**
 * One of the odds, with its odds after a win and after a loss this week beside it, small, when the
 * result moves it by a point or more and the game isn't over (then the number already has the result
 * in it, and a split from before the week would read against it). Wider screens only: on a phone it
 * would widen every column, and the needs card has each team's win / loss table.
 */
/** The brackets while a week is played: its games decided by projected finals (the default) or the current scores. Remembered per viewer. */
type BracketScores = 'projected' | 'current';
const BRACKET_SCORES_KEY = 'tangy-football:bracket-scores';
const readBracketScores = (): BracketScores => {
  try {
    return window.localStorage.getItem(BRACKET_SCORES_KEY) === 'current' ? 'current' : 'projected';
  } catch {
    return 'projected';
  }
};
const BRACKET_SCORES_OPTIONS: { id: BracketScores; label: string }[] = [{ id: 'projected', label: 'Projected' }, { id: 'current', label: 'Current score' }];

/**
 * The standings with the week being played decided: each game by its projected finals or its
 * current scores (level scores are ties, 0-0 included, as in Live Standings), points for included
 */
function withWeekDecided(teams: OddsTeam[], games: Array<{ a: number; b: number; sa: number; sb: number }>): OddsTeam[] {
  const after = new Map(teams.map((t) => [t.rosterId, { ...t }]));
  for (const { a: ra, b: rb, sa, sb } of games) {
    const a = after.get(ra);
    const b = after.get(rb);
    if (!a || !b) continue;
    if (sa > sb) {
      a.wins++;
      b.losses++;
    } else if (sb > sa) {
      b.wins++;
      a.losses++;
    } else {
      a.ties++;
      b.ties++;
    }
    addDivisionResult(a, b, sa === sb ? null : sa > sb);
    a.pointsFor += sa;
    b.pointsFor += sb;
  }
  return teams.map((t) => after.get(t.rosterId)!);
}

function OddsCell({
  p,
  muted = false,
  className = '',
  split,
}: {
  p: number;
  muted?: boolean;
  className?: string;
  split?: { win: number | null | undefined; loss: number | null | undefined; happened: 'win' | 'loss' | null } | null;
}) {
  const { backgroundColor, textColor } = getHeatmapColorByRatio(p);
  const w = split?.win;
  const l = split?.loss;
  const shown = split && !split.happened && w != null && l != null && Math.abs(w - l) >= SWING_SHOWN;
  return (
    <td
      className={`heat-cell ${className} px-3 py-2 whitespace-nowrap text-center text-sm font-semibold ${muted ? 'opacity-80' : ''}`}
      style={{ backgroundColor, color: textColor }}
    >
      {shown ? (
        <span className="inline-flex items-center gap-2">
          {pct(p)}
          <span className="hidden flex-col text-left text-[11px] font-medium leading-tight tabular-nums opacity-80 md:flex">
            <span>W {pct(w)}</span>
            <span>L {pct(l)}</span>
          </span>
        </span>
      ) : (
        pct(p)
      )}
    </td>
  );
}

export default function PlayoffPicture({ teamStats }: PlayoffPictureProps) {
  // If the season ended now: the playoff bracket, or the toilet bowl (consolation) bracket
  const [bracketView, setBracketView] = useState<'playoffs' | 'toilet'>('playoffs');
  const [bracketScores, setBracketScores] = useState<BracketScores>(readBracketScores);
  const pickBracketScores = (v: BracketScores) => {
    setBracketScores(v);
    try {
      window.localStorage.setItem(BRACKET_SCORES_KEY, v);
    } catch {
      // Not remembered (private browsing): it still switches
    }
  };
  const sort = useTableSort('playoffOdds');
  const cols = useColumnPicker('playoff-odds', ODDS_COLUMNS, sortKeys(sort.state));
  const me = useMyTeam();

  const { data, error, retry } = usePlayoffOdds();
  // The week being played's points, every few seconds: the gaps below keep up with the scores
  const fastPoints = useLivePoints(!!data?.live);

  if (error) {
    return (
      <SectionCard title="Playoff Picture" gradientType="primary">
        <div className="px-6 py-8">
          <p className="text-[var(--muted)]">Couldn&apos;t load the playoff picture: {error}</p>
          <RetryButton onClick={retry} />
        </div>
      </SectionCard>
    );
  }
  if (!data) {
    // The odds card's placeholder, then the room the cards below it take (they come with the same
    // data), about a 12-team league's worth scaled by teams, so the cards after them don't jump
    return (
      <div className="space-y-8">
        <LoadingSpinner title="Playoff Odds" gradientType="info" height={{ phone: 970, wide: 885, from: 'sm' }} message="Simulating the rest of the season..." />
        <div
          aria-hidden="true"
          className="h-[var(--rest-h)] md:h-[var(--rest-wide-h)]"
          style={{ '--rest-h': `${teamStats.length * 487}px`, '--rest-wide-h': `${teamStats.length * 395}px` } as CSSProperties}
        />
      </div>
    );
  }
  if (data.status !== 'in_progress') return null;

  const stats = new Map(teamStats.map((t) => [t.rosterId, t]));
  const name = (id: number) => stats.get(id)?.teamName ?? `Team ${id}`;
  const user = (id: number) => stats.get(id)?.username ?? '';
  const record = (t: OddsTeam) => formatRecord(t.wins, t.losses, t.ties);
  const seedOf = new Map(data.seeds.map((id, i) => [id, i + 1]));
  const divisionWinners = new Set(data.divisionWinners);
  // Once the week being played has kicked off, its games count at their live odds (the Live tab's)
  const liveOdds = data.live ?? null;
  // Points so far this week: the fast feed's once it's on the same week, else the odds' own
  const livePoints = fastPoints && liveOdds && fastPoints.week === liveOdds.week ? fastPoints.points : liveOdds?.points;
  const shownOdds = liveOdds?.odds ?? data.odds;
  const gameOdds = liveOdds?.gameOdds ?? data.gameOdds;
  // The scenarios as the week is played: its finished games count (the odds above update the same way)
  const scenarios = liveOdds?.scenarios ?? data.scenarios;
  const pointsRacesNow = liveOdds?.pointsRaces ?? data.pointsRaces;
  const odds = shownOdds?.teams ?? {};
  const ranked = [...data.teams].sort(
    (a, b) => (odds[b.rosterId]?.playoffs ?? 0) - (odds[a.rosterId]?.playoffs ?? 0) || (seedOf.get(a.rosterId) ?? 99) - (seedOf.get(b.rosterId) ?? 99)
  );
  const weeksLeft = data.remainingWeeks;
  // The brackets: while a week is played, seeded as if it ended as projected or at the current
  // scores (once every game is over, its results); otherwise after the last scored week
  const weekGames = liveOdds?.games.filter((g) => g.week === liveOdds.week) ?? [];
  const weekOver = weekGames.length > 0 && weekGames.every((g) => g.aWins === 0 || g.aWins === 1);
  const bracketBy: BracketScores | 'final' | null = !weekGames.length ? null : weekOver ? 'final' : bracketScores;
  const bracketTeamList = bracketBy
    ? withWeekDecided(
        data.teams,
        weekGames.map((g) =>
          bracketBy === 'current'
            ? { a: g.a, b: g.b, sa: livePoints?.[g.a] ?? 0, sb: livePoints?.[g.b] ?? 0 }
            // Projected finals; a finished game's are its final scores
            : { a: g.a, b: g.b, sa: g.aMean, sb: g.bMean }
        )
      )
    : data.teams;
  const bracketSeeds = bracketBy ? seedTeams(bracketTeamList, data.format).seeds : data.seeds;
  const bracketToiletSeeds = bracketBy ? toiletSeeds(bracketTeamList, bracketSeeds) : data.toiletSeeds;
  const playoffBracket = bracketBy ? projectedBracket(bracketSeeds, data.playoffWeekStart) : data.bracket;
  const toiletBracket = bracketBy && data.toiletBracket.length ? projectedToiletBracket(bracketToiletSeeds, data.playoffWeekStart) : data.toiletBracket;
  const bracketTeams = new Map(bracketTeamList.map((t) => [t.rosterId, t]));
  const bracketSeeded = new Set(bracketSeeds);
  const firstOut = bracketTeamList
    .filter((t) => !bracketSeeded.has(t.rosterId))
    .sort((a, b) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor)
    .slice(0, 3);
  const nextWeek = data.lastScoredWeek + 1;

  const linesFor = (id: number): Line[] => {
    const sc: TeamScenarios | undefined = scenarios[id];
    const o = odds[id];
    const lines: Line[] = [];
    if (!sc) return lines;
    if (sc.clinchedDivision) lines.push({ tone: 'good', text: 'Clinched the division (a top-3 seed).' });
    else if (sc.clinchedPlayoffs) lines.push({ tone: 'good', text: 'Clinched a playoff spot.' });
    if (sc.clinchedBye) lines.push({ tone: 'good', text: 'Clinched a first-round bye.' });
    const lastPlaceLine = (): Line | null =>
      o?.lastPlace != null && o.lastPlace >= 0.05
        ? { tone: 'bad', text: `${pct(o.lastPlace)} chance of losing the toilet bowl.` }
        : null;
    if (sc.eliminated) {
      lines.push({ tone: 'bad', text: 'Eliminated from playoff contention.' });
      const lp = lastPlaceLine();
      if (lp) lines.push(lp);
      return lines;
    }
    if (sc.eliminatedFromDivision && !sc.clinchedPlayoffs && data.format.hasDivisions) {
      lines.push({ tone: 'neutral', text: 'Can no longer win the division: the wild card is the only way in.' });
    }

    // This week, while it's being played: a team's live chance in a game (null if not playing, or decided)
    const liveChance = (team: number, week: number) => {
      if (!liveOdds || week !== liveOdds.week) return null;
      const g = liveOdds.games.find((x) => x.week === week && (x.a === team || x.b === team));
      if (!g || g.aWins === 0 || g.aWins === 1) return null;
      return g.a === team ? g.aWins : 1 - g.aWins;
    };
    const linesBefore = lines.length;
    if (sc.exact && !sc.clinchedPlayoffs) {
      // How often winning out gets it in, from the simulated seasons where it does ("almost certainly" once
      // it would round to 100%, since only a clinch is certain)
      const winOut = o?.ifWinOut ?? null;
      const often = winOut === null ? null : winOut >= 0.995 ? 'they’re almost certainly in' : `they get in ${pct(winOut)} of the time`;
      // The fewest wins that do it: "win this week", "win 2 of their last 3", or (only when it takes them all) "win out"
      if (sc.winOutAndIn) lines.push({ tone: 'good', text: clinchText(sc, liveOdds?.week ?? nextWeek) });
      else if (sc.winOutPointsAtWorst) {
        // Only a tie on record can keep it out, and ties go to points for: where it stands on points
        const ties = sc.winOutTies;
        const pf = (rid: number) => (data.teams.find((t) => t.rosterId === rid)?.pointsFor ?? 0) + (livePoints?.[rid] ?? 0);
        const behind = (ties ?? []).filter((rid) => pf(rid) >= pf(id)).length;
        const onPoints = !ties?.length
          ? 'a tie on record would go to points for'
          : behind === 0
            ? `they lead ${ties.length === 1 ? 'the one team' : `all ${ties.length} teams`} they could tie on record in points for`
            : behind === ties.length
              ? `they trail ${ties.length === 1 ? 'the one team' : `all ${ties.length} teams`} they could tie on record in points for`
              : `they trail ${behind} of the ${ties.length} teams they could tie on record in points for`;
        lines.push({
          // Grey however likely: green is for certainties (clinched, or in after winning out whatever else happens)
          tone: 'neutral',
          text: `Win out and ${often ?? 'only a tie on record can keep them out'}: ${onPoints}.`,
        });
      }
      if (!sc.winOutAndIn && sc.helpNeeded.length) {
        const help = sc.helpNeeded
          .slice(0, 3)
          .map((h) => {
            // A help result being played now: where it stands
            const now = liveChance(h.winner, h.week);
            return `${name(h.winner)} beating ${name(h.loser)} (week ${h.week}${now !== null ? `, ${name(h.winner)} ${pct(now)} to win now` : ''})`;
          })
          .join(', or ');
        lines.push({
          tone: 'neutral',
          text:
            often && !sc.winOutPointsAtWorst
              ? `Win out and ${often}; they’re certainly in with any one of these too: ${help}.`
              : `Win out plus any one of these and they’re in for sure: ${help}.`,
        });
      } else if (!sc.winOutAndIn && !sc.winOutPointsAtWorst) {
        lines.push({ tone: 'bad', text: `Even winning out, they need help from several other results${often ? ` (${often})` : ''}.` });
      }
    }
    // The likeliest way in, spelled out (the last few weeks, while every outcome can be checked)
    const paths = liveOdds ? liveOdds.paths : data.paths;
    // Points for as they stand, the week being played's points so far included
    const pf = (rid: number) => (data.teams.find((t) => t.rosterId === rid)?.pointsFor ?? 0) + (livePoints?.[rid] ?? 0);
    for (const p of pathLines(paths?.[id], id, name, pf, !!sc.winOutAndIn)) lines.push({ tone: 'neutral', ...p });
    if (sc.exact && data.format.hasDivisions && !sc.clinchedDivision && !sc.eliminatedFromDivision && sc.winOutAndDivision) {
      lines.push({ tone: 'good', text: 'Win out and the division is theirs.' });
    }
    // Winning out includes this week's game: how it's going, while it's being played
    if (lines.length > linesBefore) {
      const own = thisWeekLine(liveChance(id, liveOdds?.week ?? -1));
      if (own) lines.push(own);
    }

    for (const race of pointsRacesNow[id] ?? []) {
      const gap = Math.abs(race.margin).toFixed(1);
      const what = race.kind === 'division' ? 'the division lead' : 'the last playoff spot';
      if (race.margin >= 0) {
        lines.push({ tone: 'neutral', text: `Level on record with ${name(race.rival)} for ${what}, ahead on points by ${gap}.` });
      } else {
        const perWeek = weeksLeft > 0 ? ` (${(Math.abs(race.margin) / weeksLeft).toFixed(1)} a week more than them over ${weeksLeft} weeks)` : '';
        lines.push({ tone: 'neutral', text: `Level on record with ${name(race.rival)} for ${what}, behind on points by ${gap}${perWeek}.` });
      }
    }

    if (o && o.ifWin !== null && o.ifLoss !== null && !sc.clinchedPlayoffs) {
      // Biggest rooting interest among other games this week
      let best: { text: string; swing: number } | null = null;
      for (const g of shownOdds!.nextWeekGames) {
        if (g.a === id || g.b === id || g.settled) continue;
        const swing = g.ifAWins[id] - g.ifBWins[id];
        if (Math.abs(swing) >= 0.03 && (!best || Math.abs(swing) > best.swing)) {
          const [fav, other] = swing > 0 ? [g.a, g.b] : [g.b, g.a];
          best = { text: `Root for ${name(fav)} over ${name(other)} (${pct(Math.max(g.ifAWins[id], g.ifBWins[id]))} vs ${pct(Math.min(g.ifAWins[id], g.ifBWins[id]))}).`, swing: Math.abs(swing) };
        }
      }
      if (best) lines.push({ tone: 'neutral', text: best.text });
    }
    if (o?.champion != null && o.champion >= 0.01) {
      lines.push({ tone: 'good', text: `${pct(o.champion)} chance of winning the league.` });
    }
    const lp = lastPlaceLine();
    if (lp) lines.push(lp);
    return lines;
  };

  /** Now vs after a win / loss this week, for every outcome that this week can change */
  /**
   * A team's win / loss split this week. While its game is to play (or going), the odds' own split;
   * once its game is over during a live week, the split from before the week (what was riding on it)
   * and which side happened, so the table stays and shows how it went
   */
  const splitFor = (id: number) => {
    const o = odds[id];
    if (!o) return null;
    if (o.ifWin && o.ifLoss) {
      const game = shownOdds!.nextWeekGames.find((g) => g.a === id || g.b === id);
      return { o, win: o.ifWin, loss: o.ifLoss, week: nextWeek, opp: game ? (game.a === id ? game.b : game.a) : null, happened: null, score: null };
    }
    const g = liveOdds?.games.find((x) => x.week === liveOdds.week && (x.a === id || x.b === id));
    const before = data.odds?.teams[id];
    if (!g || (g.aWins !== 0 && g.aWins !== 1) || !before?.ifWin || !before.ifLoss) return null;
    const isA = g.a === id;
    const won = isA === (g.aWins === 1);
    return {
      o,
      win: before.ifWin,
      loss: before.ifLoss,
      week: liveOdds!.week,
      opp: isA ? g.b : g.a,
      happened: (won ? 'win' : 'loss') as 'win' | 'loss',
      score: isA ? [g.aMean, g.bMean] : [g.bMean, g.aMean],
    };
  };
  const thisWeekTable = (id: number) => {
    const split = splitFor(id);
    if (!split) return null;
    const { o, happened } = split;
    const ifWin = split.win;
    const ifLoss = split.loss;
    const opp = split.opp;
    const rows: { label: string; now: number; win: number; loss: number; bad?: boolean }[] = [
      { label: 'Playoffs', now: o.playoffs, win: ifWin.playoffs, loss: ifLoss.playoffs },
      ...(data.format.hasDivisions ? [{ label: 'Division', now: o.division, win: ifWin.division, loss: ifLoss.division }] : []),
      { label: 'Playoff bye', now: o.bye, win: ifWin.bye, loss: ifLoss.bye },
      ...(o.champion !== null && ifWin.champion !== null && ifLoss.champion !== null
        ? [{ label: 'Win the league', now: o.champion, win: ifWin.champion, loss: ifLoss.champion }]
        : []),
      // A toilet bowl bye is bad: two losses, not three, lose the toilet bowl
      ...(o.toiletBye !== null && ifWin.toiletBye !== null && ifLoss.toiletBye !== null
        ? [{ label: 'Toilet bowl bye', now: o.toiletBye, win: ifWin.toiletBye, loss: ifLoss.toiletBye, bad: true }]
        : []),
      ...(o.lastPlace !== null && ifWin.lastPlace !== null && ifLoss.lastPlace !== null
        ? [{ label: 'Lose the toilet bowl', now: o.lastPlace, win: ifWin.lastPlace, loss: ifLoss.lastPlace, bad: true }]
        : []),
    ].filter((r) => !(r.win === r.loss && (r.now === 0 || r.now === 1)));
    if (!rows.length) return null;
    // Once the game is over, what happened stands out and the other side fades
    const cellClass = (side: 'win' | 'loss') =>
      !happened ? '' : side === happened ? 'bg-[var(--neutral-bg)] px-1.5 font-semibold' : 'px-1.5 opacity-45';
    // Green for the better result: higher odds, or lower for losing the toilet bowl
    const tone = (r: (typeof rows)[number], v: number, other: number) =>
      v === other ? 'var(--foreground)' : (r.bad ? v < other : v > other) ? RESULT_TEXT_COLORS.W : RESULT_TEXT_COLORS.L;
    return (
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-xs text-[var(--muted)]">
            <th className="py-1 text-left font-medium">
              Week {split.week}
              {opp ? ` vs ${name(opp)}` : ''}
              {/* Its game is over: the score, and the column for what happened stands out */}
              {split.score && (
                <span className="font-semibold" style={{ color: happened === 'win' ? RESULT_TEXT_COLORS.W : RESULT_TEXT_COLORS.L }}>
                  {' · '}
                  {happened === 'win' ? 'Won' : 'Lost'} {split.score[0].toFixed(1)}–{split.score[1].toFixed(1)}
                </span>
              )}
            </th>
            <th className="py-1 text-right font-medium">Now</th>
            <th className={`py-1 text-right font-medium ${cellClass('win')}`}>{happened === 'win' ? '✓ Win' : 'Win'}</th>
            <th className={`py-1 text-right font-medium ${cellClass('loss')}`}>{happened === 'loss' ? '✓ Loss' : 'Loss'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-[var(--border)]">
              <td className="py-1 text-[var(--foreground)]">{r.label}</td>
              <td className="py-1 text-right text-[var(--muted)]">{pct(r.now)}</td>
              <td className={`py-1 text-right font-medium ${cellClass('win')}`} style={{ color: tone(r, r.win, r.loss) }}>{pct(r.win)}</td>
              <td className={`py-1 text-right font-medium ${cellClass('loss')}`} style={{ color: tone(r, r.loss, r.win) }}>{pct(r.loss)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  const status = (id: number) => {
    const sc = scenarios[id];
    if (sc?.clinchedBye) return { label: 'Clinched bye', tone: 'good' as Tone };
    if (sc?.clinchedDivision) return { label: 'Clinched division', tone: 'good' as Tone };
    if (sc?.clinchedPlayoffs) return { label: 'Clinched', tone: 'good' as Tone };
    if (sc?.eliminated) return { label: 'Eliminated', tone: 'bad' as Tone };
    return null;
  };

  const teamLabel = (id: number) => (
    <>
      <div className="text-sm font-medium text-[var(--foreground)]">{name(id)}</div>
      <div className="text-xs text-[var(--muted)]">{managerLabel(user(id))}</div>
    </>
  );

  const boardTeam = (side: ProjectedBracketGame['top'], caption: (id: number) => string | null): BoardTeam =>
    'from' in side
      ? { rosterId: null, name: side.from, placeholder: side.from }
      : {
          rosterId: side.rosterId,
          name: name(side.rosterId),
          username: user(side.rosterId),
          avatarUrl: stats.get(side.rosterId)?.avatarUrl,
          seed: side.seed ?? null,
          caption: [record(bracketTeams.get(side.rosterId)!), caption(side.rosterId)].filter(Boolean).join(' · '),
        };

  /** A projected bracket as board columns, with the byes listed under round 1 */
  const projectedColumns = (
    games: ProjectedBracketGame[],
    rounds: string[],
    byes: number[],
    caption: (id: number) => string | null
  ): BoardColumn[] =>
    rounds.map((round, i) => {
      const roundGames = games.filter((g) => g.label === round);
      return {
        title: round,
        subtitle: roundGames[0] ? `Week ${roundGames[0].week}` : undefined,
        note: i === 0 ? `Byes: ${byes.map((id, j) => `${j + 1}. ${name(id)}`).join(' · ')}` : undefined,
        games: roundGames.map((g, j) => ({
          id: `${round}-${j}`,
          top: boardTeam(g.top, caption),
          bottom: boardTeam(g.bottom, caption),
        })),
      };
    });
  const hasToilet = data.toiletBracket.length > 0 && Object.values(odds).some((o) => o.lastPlace !== null);
  const hasTitle = Object.values(odds).some((o) => o.champion !== null);
  const oddsRows = sortRows(ranked, sort.state, (t, key) => {
    const o = odds[t.rosterId];
    switch (key) {
      case 'record': return recordValue(t.wins, t.losses, t.ties);
      case 'seed': return seedOf.get(t.rosterId);
      case 'playoffs': return o?.playoffs;
      case 'division': return o?.division;
      case 'bye': return o?.bye;
      case 'title': return o?.champion;
      case 'toilet': return o?.lastPlace;
      case 'toiletBye': return o?.toiletBye;
      default:
        return null;
    }
  });

  return (
    <div className="space-y-8">
      {shownOdds && (
        <SectionCard
          id="playoffs-odds"
          jumpLabel="Odds"
          title="Playoff Odds"
          subtitle={`${shownOdds.sims.toLocaleString()} simulations of the remaining ${weeksLeft} week${weeksLeft === 1 ? '' : 's'} on the real schedule${
            liveOdds ? ` · week ${liveOdds.week} at live odds, as of ${new Date(liveOdds.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''
          }`}
          gradientType="info"
          footer={
            <span>
              Each simulated week, a team scores around its expected strength: the league&apos;s average so far, plus a
              weight on how far its best projected lineup sits from the league&apos;s (each player worth half his projection for
              that week and half his points per game this season) and a weight on how far its points per game sit from the
              league&apos;s. Both weights were fitted for each week of the season on 4,486 other 12-team leagues (2018–2025).
              Each simulated season also shifts each team by a random amount for how far off that estimate could be, held all
              season, on top of this season&apos;s week-to-week spread. Tested on those leagues, the odds were well calibrated
              (teams given 30% made the playoffs 31% of the time, 50% made it 50%, 88% made it 87%) and beat the earlier model
              at every week of the season. Bye and title odds are rougher: a single game swings them. On wider screens, where this week&apos;s result moves a
              number by a point or more, the small W and L beside it are the odds after a win and after a loss.
              {liveOdds && (
                <> Week {liveOdds.week} has kicked off, so its games count at the Live tab&apos;s odds: points so far plus what each
                  side&apos;s players still to play are expected to add (as of {new Date(liveOdds.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).</>
              )}
              {hasTitle && (
                <> Title odds play out the playoff bracket (weeks {data.playoffWeekStart}–{data.playoffWeekStart + 2}, higher score
                  advances) with the same model.</>
              )}
              {hasToilet && (
                <> Toilet bowl odds play out the toilet bowl too (weeks {data.playoffWeekStart}–{data.playoffWeekStart + 2}) with the same
                  model.</>
              )}
              {(hasTitle || hasToilet) && (
                <> Tested on thousands of other leagues&apos; real brackets, these beat the earlier model and a coin flip, but a
                  title mostly comes down to a few single games, so they move a lot.</>
              )}{' '}
              <AccuracyLink />
            </span>
          }
        >
          <ColumnChips picker={cols} />
          <SortStatus sort={sort} />
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[var(--border)]">
              <thead className="bg-[var(--surface)]">
                <tr>
                  <th className={`${PIN_TH} py-3 text-left text-xs font-medium text-[var(--muted)] uppercase tracking-wider bg-[var(--surface)]`}>Team</th>
                  <SortableTh sort={sort} col="record" className={`${cols.col('record')} px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider`}>Record</SortableTh>
                  <SortableTh sort={sort} col="seed" best="asc" label="Current seed" className={`${cols.col('seed')} px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider`}>Now</SortableTh>
                  <SortableTh sort={sort} col="playoffs" best="desc" label="Playoff odds" className="px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider">Playoffs</SortableTh>
                  {data.format.hasDivisions && (
                    <SortableTh sort={sort} col="division" best="desc" label="Division odds" className="px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider">Division</SortableTh>
                  )}
                  <SortableTh sort={sort} col="bye" tip="Chance of a first-round playoff bye. *Rougher than the other odds: overconfident in backtests" best="desc" label="Playoff bye odds" className="px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider">Playoff bye*</SortableTh>
                  {hasTitle && (
                    <SortableTh sort={sort} col="title" best="desc" label="Title odds" className="px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider">Title</SortableTh>
                  )}
                  {hasToilet && (
                    <SortableTh sort={sort} col="toiletBye" tip="Chance of a first-round bye in the toilet bowl: one of its top two seeds, the two worst teams" best="asc" label="Toilet bowl bye odds" className={`${cols.col('toiletBye')} px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider`}>Toilet bye</SortableTh>
                  )}
                  {hasToilet && (
                    <SortableTh sort={sort} col="toilet" tip="Chance of losing the toilet bowl (the losers’ bracket final)" best="asc" label="Toilet bowl odds" className="px-3 py-3 text-center text-xs font-medium text-[var(--muted)] uppercase tracking-wider">Lose toilet bowl</SortableTh>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {oddsRows.map((t) => {
                  const o = odds[t.rosterId];
                  const seed = seedOf.get(t.rosterId);
                  const st = status(t.rosterId);
                  // This week's game: each of the odds after a win and after a loss
                  const sp = splitFor(t.rosterId);
                  const split = (k: keyof OutcomeOdds) => sp && { win: sp.win[k], loss: sp.loss[k], happened: sp.happened };
                  return (
                    <tr key={t.rosterId} className={mineRow(t.rosterId === me.rosterId)}>
                      <td className={`${PIN_TD} py-2 whitespace-nowrap bg-[var(--surface-elevated)]`}>
                        <TeamName
                          name={name(t.rosterId)}
                          sub={`@${user(t.rosterId)}`}
                          after={st && <span className="text-xs font-medium" style={{ color: TONE_COLOR[st.tone] }}>{st.label}</span>}
                        />
                      </td>
                      <td className={`${cols.col('record')} px-3 py-2 whitespace-nowrap text-center text-sm text-[var(--foreground)]`}>
                        {record(t)}
                        <div className="text-xs text-[var(--muted)]">{t.pointsFor.toFixed(1)} pts</div>
                      </td>
                      <td className={`${cols.col('seed')} px-3 py-2 whitespace-nowrap text-center text-sm text-[var(--foreground)]`}>
                        {seed ? (
                          <>
                            Seed {seed}
                            <div className="text-xs text-[var(--muted)]">{divisionWinners.has(t.rosterId) ? 'Division leader' : 'Wild card'}</div>
                          </>
                        ) : (
                          <span className="text-[var(--muted)]">Out</span>
                        )}
                      </td>
                      <OddsCell p={o?.playoffs ?? 0} split={split('playoffs')} />
                      {data.format.hasDivisions && <OddsCell p={o?.division ?? 0} split={split('division')} />}
                      <OddsCell p={o?.bye ?? 0} muted split={split('bye')} />
                      {hasTitle && <OddsCell p={o?.champion ?? 0} split={split('champion')} />}
                      {hasToilet && <OddsCell p={o?.toiletBye ?? 0} className={cols.col('toiletBye')} split={split('toiletBye')} />}
                      {hasToilet && <OddsCell p={o?.lastPlace ?? 0} split={split('lastPlace')} />}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <SectionCard
        id="playoffs-needs"
        jumpLabel="Needs"
        title="What Each Team Needs"
        subtitle={
          Object.values(scenarios).some((s) => s.exact)
            ? `Every remaining result checked (${weeksLeft} week${weeksLeft === 1 ? '' : 's'} left)`
            : `Exact scenarios start with 3 weeks left; until then clinches and eliminations are only called when certain`
        }
        gradientType="success"
        footer={
          <span>
            Clinched and eliminated are certain, not simulated: they hold however the remaining games and points go. Ties on
            record are broken by points for, so &quot;comes down to points&quot; means it depends on who outscores whom. The
            this-week lines come from the simulation.
          </span>
        }
      >
        {(() => {
          // Your team (or the top team) in full; every other team a row that opens to the same card
          const featured = ranked.find((t) => t.rosterId === me.rosterId) ?? ranked[0];
          const card = (t: OddsTeam) => {
            const lines = linesFor(t.rosterId);
            return (
              <>
                <ul className="space-y-1.5">
                  {lines.length ? (
                    lines.map((l, i) => (
                      <li key={i} className="flex gap-2 text-sm text-[var(--foreground)]">
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: TONE_COLOR[l.tone] }} />
                        <div className="min-w-0">
                          <span>{l.text}</span>
                          {l.steps && (
                            <dl className="mt-1 space-y-1 text-[0.8125rem]">
                              {l.steps.map((s) => (
                                <div key={s.week}>
                                  <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Week {s.week}</dt>
                                  {s.results.map((r) => (
                                    <dd key={r} className="ml-0 text-[var(--foreground)]">{r}</dd>
                                  ))}
                                </div>
                              ))}
                            </dl>
                          )}
                          {l.after && <p className="mt-1">{l.after}</p>}
                          {l.rivals && (
                            <ul className="mt-1 text-[0.8125rem]">
                              {l.rivals.map((r) => (
                                <li key={r}>{r}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </li>
                    ))
                  ) : (
                    <li className="text-sm text-[var(--muted)]">Nothing decided yet.</li>
                  )}
                </ul>
                {thisWeekTable(t.rosterId)}
              </>
            );
          };
          const header = (t: OddsTeam) => (
            <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
              <div className="min-w-0">{teamLabel(t.rosterId)}</div>
              <div className="shrink-0 text-right text-sm">
                <div className="font-semibold text-[var(--foreground)]">{record(t)}</div>
                {odds[t.rosterId] && <div className="text-xs text-[var(--muted)]">{pct(odds[t.rosterId].playoffs)} playoffs</div>}
              </div>
            </div>
          );
          return (
            <div className="space-y-3 p-4 sm:p-6">
              {featured && (
                <div className="rounded-lg border border-[var(--accent)] bg-[var(--surface)] p-4">
                  {header(featured)}
                  <div className="mt-3">{card(featured)}</div>
                </div>
              )}
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                {ranked
                  .filter((t) => t !== featured)
                  .map((t) => {
                    const top = linesFor(t.rosterId)[0];
                    return (
                      <li key={t.rosterId}>
                        <details className="group">
                          <summary className="flex cursor-pointer list-none items-start gap-2 px-4 py-3 hover:bg-[var(--hover)] [&::-webkit-details-marker]:hidden">
                            <span aria-hidden className="mt-0.5 inline-block text-[var(--muted)] transition-transform group-open:rotate-90">›</span>
                            <div className="min-w-0 flex-1">
                              {header(t)}
                              {top && (
                                <div className="mt-1 flex gap-2 text-xs text-[var(--muted)] group-open:hidden">
                                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: TONE_COLOR[top.tone] }} />
                                  <span className="line-clamp-1">{top.text}</span>
                                </div>
                              )}
                            </div>
                          </summary>
                          <div className="px-4 pb-4 pl-9">{card(t)}</div>
                        </details>
                      </li>
                    );
                  })}
              </ul>
            </div>
          );
        })()}
      </SectionCard>

      {gameOdds && (
        <div id="playoffs-games" className="scroll-mt-16">
          <GamesAhead gameOdds={gameOdds} liveWeek={liveOdds?.week ?? null} teams={data.teams} teamStats={teamStats} />
        </div>
      )}

      <div id="playoffs-whatif" className="scroll-mt-16">
        <WhatIf data={data} teamStats={teamStats} />
      </div>

      {/* One card for both brackets: a switch between them saves a phone a screen of scrolling */}
      <SectionCard
        id="playoffs-bracket"
        jumpLabel="Brackets"
        title="If the Season Ended Now"
        subtitle={
          bracketView === 'toilet' && hasToilet
            ? 'The six teams out of the playoffs, worst record first (ties go to fewer points for). The lower score advances, and the final’s loser loses the toilet bowl.'
            : `${
                bracketBy === 'projected'
                  ? `Seeds if week ${liveOdds!.week} goes as projected`
                  : bracketBy === 'current'
                    ? `Seeds if week ${liveOdds!.week} ended at the current scores`
                    : bracketBy === 'final'
                      ? `Seeds with week ${liveOdds!.week}'s results`
                      : `Seeds after week ${data.lastScoredWeek}`
              }: division winners first, then wild cards; ties go to points for`
        }
        gradientType={bracketView === 'toilet' && hasToilet ? 'warning' : 'primary'}
      >
        <div className="space-y-6 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
          {hasToilet && (
            <span className="flex w-fit gap-0.5 rounded-full border border-[var(--border)] p-0.5 text-xs" role="group" aria-label="Bracket">
              {(['playoffs', 'toilet'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setBracketView(v)}
                  aria-pressed={bracketView === v}
                  className={`rounded-full px-3 py-1 font-semibold ${bracketView === v ? 'bg-[var(--info-bg)] text-[var(--info-text)]' : 'text-[var(--muted)] hover:text-[var(--foreground)]'}`}
                >
                  {v === 'playoffs' ? 'Playoffs' : 'Toilet bowl'}
                </button>
              ))}
            </span>
          )}
          {/* The week being played: decided by projected finals or the current scores, as in Live Standings */}
          {bracketBy && bracketBy !== 'final' && (
            <Segmented label="Decide this week's games by" options={BRACKET_SCORES_OPTIONS} value={bracketScores} onChange={pickBracketScores} />
          )}
          </div>
          {bracketView === 'toilet' && hasToilet ? (
            <BracketBoard
              columns={projectedColumns(toiletBracket, ['Round 1', 'Semifinal', 'Last-place game'], bracketToiletSeeds.slice(0, 2), (id) =>
                odds[id]?.lastPlace != null ? `${pct(odds[id].lastPlace!)} to lose it` : null
              )}
            />
          ) : (
            <>
              <BracketBoard
                columns={projectedColumns(playoffBracket, ['Round 1', 'Semifinal', 'Final'], bracketSeeds.slice(0, 2), (id) =>
                  odds[id]
                    ? `${pct(odds[id].playoffs)} to make it${odds[id].champion != null ? ` · ${pct(odds[id].champion!)} title` : ''}`
                    : null
                )}
              />
              {firstOut.length > 0 && (
                <div className="text-sm text-[var(--muted)]">
                  <span className="font-medium text-[var(--foreground)]">First out:</span>{' '}
                  {firstOut.map((t) => `${name(t.rosterId)} (${record(t)}, ${t.pointsFor.toFixed(1)} pts)`).join(' · ')}
                </div>
              )}
            </>
          )}
        </div>
      </SectionCard>

      <PlayoffFlowChart
        season={data.season}
        teamStats={teamStats}
        live={!!data.live}
        expectedWeek={data.live && data.remainingWeeks === 1 ? data.live.week : undefined}
        now={data.live ? { t: Math.floor(Date.parse(data.live.fetchedAt) / 1000), playoffs: Object.fromEntries(Object.values(data.live.odds.teams).map((o) => [o.rosterId, o.playoffs])) } : null}
      />

      <div id="playoffs-history" className="scroll-mt-16">
        <OddsHistoryChart season={data.season} teamStats={teamStats} latestOdds={data.odds} lastScoredWeek={data.lastScoredWeek} liveOdds={data.live?.odds} liveWeek={data.live?.week} />
      </div>
    </div>
  );
}
