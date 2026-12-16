'use client';

import { useMemo } from 'react';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import SectionCard from '@/components/ui/SectionCard';
import TeamAvatar from '@/components/ui/TeamAvatar';
import { usePlayoffOdds } from '@/hooks/useOddsData';
import { useMyTeam } from '@/hooks/useMyTeam';
import { bracketResults } from '@/lib/analyze/history';
import { formatOdds } from '@/lib/analyze/playoffOdds';
import { playoffRoundWeeks, type RunTeamOdds } from '@/lib/analyze/playoffRun';
import { bracketSeeds, pathTeams } from '@/lib/analyze/playoffGames';
import { getTeamName, teamAvatarUrl } from '@/lib/analyze/teamIdentity';
import type { LeagueData } from '@/lib/types';

/** A game's points over its weeks, from the season's matchups */
function finalScores(leagueData: LeagueData, bracket: 'winners' | 'losers', a: number, b: number): [number, number] | null {
  const list = bracket === 'winners' ? leagueData.winnersBracket : leagueData.losersBracket;
  const final = list?.find((g) => g.p === 1);
  if (!final) return null;
  const settings = leagueData.league.settings ?? {};
  const weeks = playoffRoundWeeks(settings.playoff_week_start ?? 15, settings.playoff_round_type ?? 0, final.r, Math.max(...list!.map((g) => g.r)));
  const pts = (id: number) => weeks.reduce((t, w) => t + (leagueData.matchups[w]?.find((m) => m.roster_id === id)?.points ?? 0), 0);
  return [pts(a), pts(b)];
}

/**
 * The season's champion, once the final is settled: their name and photo with the final's
 * score, and who lost the toilet bowl. Tops the Overview and the Playoffs tab, any season.
 */
export function ChampionBanner({ leagueData }: { leagueData: LeagueData }) {
  const results = useMemo(() => bracketResults(leagueData.winnersBracket ?? null, leagueData.losersBracket ?? null), [leagueData]);
  const toiletBowl = (leagueData.league.settings?.playoff_type ?? 0) === 0;
  if (results.champion === null) return null;
  const name = (id: number) => getTeamName(id, leagueData).name;
  const champ = results.champion;
  const final = results.runnerUp !== null ? finalScores(leagueData, 'winners', champ, results.runnerUp) : null;
  const last = toiletBowl ? results.toiletLoser : null;
  return (
    <section
      aria-label={`${leagueData.league.season} champion`}
      className="overflow-hidden rounded-lg border-2 border-amber-400 bg-[var(--surface-elevated)] shadow-lg"
    >
      <div className="flex items-center gap-4 bg-gradient-to-r from-amber-400/25 via-amber-300/10 to-transparent px-4 py-4 sm:px-6">
        <div className="relative shrink-0">
          <TeamAvatar url={teamAvatarUrl(leagueData, champ)} name={name(champ)} size="h-14 w-14 sm:h-16 sm:w-16" />
          <span aria-hidden className="absolute -bottom-1 -right-2 text-2xl sm:text-3xl">🏆</span>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--warning-text)]">{leagueData.league.season} champion</p>
          <h2 className="break-words text-2xl font-bold leading-tight text-[var(--foreground)] sm:text-3xl">{name(champ)}</h2>
          {final && results.runnerUp !== null && (
            <p className="text-sm text-[var(--muted)]">
              Beat {name(results.runnerUp)} {final[0].toFixed(2)}–{final[1].toFixed(2)} in the final
            </p>
          )}
        </div>
      </div>
      {last !== null && (
        <p className="border-t border-[var(--border)] px-4 py-2 text-sm text-[var(--muted)] sm:px-6">
          <span aria-hidden>💩 </span>
          <span className="font-semibold text-[var(--foreground)]">{name(last)}</span> lost the toilet bowl and finished last.
        </p>
      )}
    </section>
  );
}

// A list's columns: photo, name and bar, the chance now, and (in a week with games to play) the chance after this week's result
const ODDS_COLUMNS = 'grid-cols-[auto_minmax(0,1fr)_auto]';
const ODDS_COLUMNS_IF = 'grid-cols-[auto_minmax(0,1fr)_3.25rem_4.5rem]';

/** One team's odds: photo, name and seed, a bar, the chance, and its chance if it advances this week */
function OddsRow({ team, seed, name, avatar, mine, tone, ifColumn }: { team: RunTeamOdds; seed?: number; name: string; avatar: string | null; mine: boolean; tone: 'title' | 'last'; ifColumn: boolean }) {
  return (
    <li className={`grid ${ifColumn ? ODDS_COLUMNS_IF : ODDS_COLUMNS} items-center gap-x-3 rounded-md px-2 py-1.5 ${mine ? 'bg-[var(--info-bg)]' : ''}`}>
      <TeamAvatar url={avatar} name={name} size="h-7 w-7" />
      <div className="min-w-0">
        <div className="flex items-baseline gap-1.5">
          <span className="truncate text-sm font-medium text-[var(--foreground)]">{name}</span>
          {seed !== undefined && <span className="shrink-0 text-xs text-[var(--muted)]">({seed})</span>}
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--neutral-bg)]" aria-hidden>
          <div className={`h-full rounded-full ${tone === 'title' ? 'bg-amber-400' : 'bg-amber-800/70'}`} style={{ width: `${Math.max(team.first * 100, 1)}%` }} />
        </div>
      </div>
      <span className="text-right text-sm font-semibold tabular-nums text-[var(--foreground)]">{formatOdds(team.first)}</span>
      {ifColumn && (
        <span className="text-right text-sm tabular-nums text-[var(--muted)]">{team.ifAdvances !== undefined ? formatOdds(team.ifAdvances) : 'Bye'}</span>
      )}
    </li>
  );
}

/** The card's height before its odds arrive, from each list's rows (OddsRow: 42px, 2px apart), so the cards below don't move */
function placeholderHeight(leagueData: LeagueData, toiletBowl: boolean): { phone: number; wide: number } | null {
  const column = ({ alive, out }: { alive: number; out: number }) => 24 + alive * 44 - 2 + (out > 0 ? 24 : 0);
  const winners = pathTeams(leagueData.winnersBracket);
  const losers = pathTeams(leagueData.losersBracket);
  const cols = [winners.alive > 1 ? column(winners) : null, toiletBowl && losers.alive > 1 ? column(losers) : null].filter((c): c is number => c !== null);
  if (!cols.length) return null;
  return { phone: 32 + cols.reduce((a, b) => a + b, 0) + (cols.length - 1) * 24, wide: 48 + Math.max(...cols) };
}

/**
 * Who wins it all, and who finishes last: each team still in it, ranked by its chance, with the
 * week being played at its live odds (lib/analyze/playoffRun.ts). Teams already out of it listed
 * on one line under each. Shown from the end of the regular season until both are settled.
 */
export function PlayoffOddsCard({ leagueData }: { leagueData: LeagueData }) {
  const { data, error } = usePlayoffOdds();
  const me = useMyTeam();
  const run = data?.run;
  // Last place is a toilet bowl's (a consolation bracket plays for the places after the playoffs)
  const toiletBowl = (leagueData.league.settings?.playoff_type ?? 0) === 0 && !!leagueData.losersBracket?.length;
  // While the odds load: the card's space, if it's going to show (a season still being played)
  if (!data && !error && leagueData.league.status !== 'complete') {
    const height = placeholderHeight(leagueData, toiletBowl);
    return height && <LoadingSpinner title="Who Wins It All" subtitle="Title and last-place odds" gradientType="warning" height={{ ...height, from: 'md' }} message="Playing out the brackets..." />;
  }
  if (!run || (run.champion !== null && (run.lastPlace !== null || !toiletBowl))) return null;
  const name = (id: number) => getTeamName(id, leagueData).name;
  const list = (bracket: 'winners' | 'losers', title: string, tone: 'title' | 'last', outWord: string, ifWord: string) => {
    const teams = run.teams.filter((t) => t.bracket === bracket);
    if (!teams.length) return null;
    const alive = teams.filter((t) => t.alive);
    const out = teams.filter((t) => !t.alive);
    const seeds = bracketSeeds((bracket === 'winners' ? leagueData.winnersBracket : leagueData.losersBracket) ?? []);
    // Each team's odds after this week's result, while the week has games to play
    const ifColumn = alive.some((t) => t.ifAdvances !== undefined);
    return (
      <div>
        {ifColumn ? (
          <div className={`mb-1 grid ${ODDS_COLUMNS_IF} items-end gap-x-3 px-2`}>
            <h3 className="col-span-2 text-sm font-semibold text-[var(--foreground)]">{title}</h3>
            <span className="text-right text-xs text-[var(--muted)]">Now</span>
            <span className="text-right text-xs text-[var(--muted)]">{ifWord}</span>
          </div>
        ) : (
          <h3 className="mb-1 text-sm font-semibold text-[var(--foreground)]">{title}</h3>
        )}
        <ol className="space-y-0.5">
          {alive.map((t) => (
            <OddsRow key={t.rosterId} team={t} seed={seeds[t.rosterId]} name={name(t.rosterId)} avatar={teamAvatarUrl(leagueData, t.rosterId)} mine={t.rosterId === me.rosterId} tone={tone} ifColumn={ifColumn} />
          ))}
        </ol>
        {out.length > 0 && (
          <p className="mt-2 px-2 text-xs text-[var(--muted)]">
            <span className="font-semibold">{outWord}:</span> {out.map((t) => name(t.rosterId)).join(', ')}
          </p>
        )}
      </div>
    );
  };
  const live = run.week > (data?.lastScoredWeek ?? 0);
  return (
    <SectionCard
      title="Who Wins It All"
      subtitle={live ? `Title and last-place odds, with week ${run.week} as it's played` : 'Title and last-place odds'}
      gradientType="warning"
      jumpLabel="Odds"
      footer={
        <span>
          Every game still to play, played out 20,000 times. A settled game stands; the week being played counts its live
          odds (the Live tab&apos;s), so these move with the scores; later rounds come from each team&apos;s expected score
          (its best lineup&apos;s projections and its season scoring, as the playoff odds were all season). In the toilet bowl the lower
          score moves on, and the loser of its final finishes last. With a win (in the toilet bowl, a loss): the odds in the
          runs where the team gets through this week&apos;s game.
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-6 p-4 sm:p-6 md:grid-cols-2">
        {list('winners', '🏆 Title odds', 'title', 'Out', 'With a win')}
        {toiletBowl && run.lastPlace === null && list('losers', '💩 Odds of finishing last', 'last', 'Safe', 'With a loss')}
      </div>
    </SectionCard>
  );
}
