'use client';

import { managerLabel } from '@/lib/managerName';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import TeamAvatar from '@/components/ui/TeamAvatar';
import RetryButton from '@/components/ui/RetryButton';
import { TEAM_COLORS } from '@/lib/constants';
import { useBackToClose } from '@/hooks/useBackToClose';
import { usePageTitle } from '@/hooks/usePageTitle';
import type { LeagueTeamRef, PlayerLeagueSeason, PlayerMove, PlayerPageData, PlayerSeason } from '@/lib/playerPage';
import { loadEarlierSeasons, loadPlayer } from '@/lib/playerClient';

const fmt = (n: number) => n.toFixed(1);

function Photo({ data }: { data: Pick<PlayerPageData, 'id' | 'position' | 'team' | 'name'> }) {
  const [failed, setFailed] = useState(false);
  const def = data.position === 'DEF';
  const src = def
    ? `https://sleepercdn.com/images/team_logos/nfl/${(data.team ?? data.id).toLowerCase()}.png`
    : `https://sleepercdn.com/content/nfl/players/thumb/${data.id}.jpg`;
  if (failed) {
    return (
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--neutral-bg)] text-base font-semibold text-[var(--muted)]">
        {data.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}
      </div>
    );
  }
  return (
    <Image
      src={src}
      alt=""
      width={56}
      height={56}
      unoptimized
      onError={() => setFailed(true)}
      className={`h-14 w-14 shrink-0 rounded-full bg-[var(--neutral-bg)] ${def ? 'object-contain p-1.5' : 'object-cover'}`}
    />
  );
}

/** 72 -> 6'0" */
const height = (h: string | null) => {
  const n = Number(h);
  return Number.isFinite(n) && n > 0 ? `${Math.floor(n / 12)}'${n % 12}"` : h;
};

/** One season's points week by week: a bar per week, in the color of the league team that had him (faded on its bench) */
function WeekBars({ season, league, colors }: { season: PlayerSeason; league: PlayerLeagueSeason | undefined; colors: Map<number, string> }) {
  const [picked, setPicked] = useState<number | null>(null);
  // The week under the pointer: its game shows below, as a tap does
  const [hovered, setHovered] = useState<number | null>(null);
  // A season in progress: through the last scored week; a finished one: through week 17 (18 if he played it)
  const projected = new Map(season.projected?.map((w) => [w.week, w]) ?? []);
  // The week being played: his points so far, not final
  const live = new Map(season.inProgress?.map((w) => [w.week, w]) ?? []);
  const lastWeek = Math.max(Math.min(17, season.throughWeek), ...season.weeks.map((w) => w.week), ...projected.keys(), ...live.keys(), ...(league?.weeks.map((w) => w.week) ?? []));
  const nfl = new Map(season.weeks.map((w) => [w.week, w]));
  const held = new Map(league?.weeks.map((w) => [w.week, w]) ?? []);
  const max = Math.max(10, ...season.weeks.map((w) => w.points), ...[...projected.values(), ...live.values()].map((w) => w.points));
  const min = Math.min(0, ...season.weeks.map((w) => w.points));
  const range = max - min;
  const show = hovered ?? picked ?? null;
  const detail = (week: number) => {
    const n = nfl.get(week);
    const h = held.get(week);
    const team = h && league?.teams[h.roster];
    const parts = [`Week ${week}`];
    const proj = projected.get(week);
    const now = live.get(week);
    const holder = now && league?.playing?.week === week ? league.playing : undefined;
    const holderTeam = holder && league?.teams[holder.roster];
    if (now?.final) {
      return [`Week ${week}`, now.didNotPlay ? `didn’t play${now.opponent ? ` vs ${now.opponent}` : ''}` : `${fmt(now.points)} pts${now.opponent ? ` vs ${now.opponent}` : ''}`, ...(holderTeam ? [`${holder.started ? 'started' : 'benched'} by ${holderTeam.name}`] : [])].join(' · ');
    }
    if (now) return `${parts[0]} · ${fmt(now.points)} so far${now.opponent ? ` vs ${now.opponent}` : ''}${proj ? ` · expected ${fmt(proj.points)}` : ''} · not final`;
    if (proj) return `${parts[0]} · expected ${fmt(proj.points)}${proj.opponent ? ` vs ${proj.opponent}` : ''} · not played yet`;
    parts.push(n ? `${fmt(n.points)} pts${n.opponent ? ` vs ${n.opponent}` : ''}${n.team && season.teams.length > 1 ? ` (${n.team})` : ''}` : 'Didn’t play');
    if (team) parts.push(`${h.started ? 'started' : 'benched'} by ${team.name}`);
    else if (league) parts.push('not on a roster');
    return parts.join(' · ');
  };
  return (
    <div>
      <div className="flex h-28 items-end gap-[3px]" role="list" aria-label={`${season.season} points by week`}>
        {Array.from({ length: lastWeek }, (_, i) => i + 1).map((week) => {
          const n = nfl.get(week);
          const h = held.get(week);
          const proj = projected.get(week);
          const now = live.get(week);
          // The week being played: the team he's on this week
          const on = h ?? (now && league?.playing?.week === week ? league.playing : undefined);
          const color = on ? colors.get(on.roster) ?? 'var(--accent)' : 'var(--muted)';
          const height = n ? Math.max(3, ((Math.max(n.points, 0) - min) / range) * 100) : 0;
          return (
            <button
              key={week}
              type="button"
              role="listitem"
              aria-label={detail(week)}
              onClick={() => setPicked(picked === week ? null : week)}
              onMouseEnter={() => setHovered(week)}
              onMouseLeave={() => setHovered(null)}
              className={`relative flex h-full min-w-0 flex-1 flex-col justify-end rounded-sm ${(hovered ?? picked) === week ? 'bg-[var(--hover)]' : ''}`}
            >
              {now?.didNotPlay ? (
                // His team's game is over without him
                <span className="block w-full text-center text-[9px] leading-none text-[var(--muted)]">–</span>
              ) : now?.final ? (
                // His game is over: final, though Sleeper hasn't scored the week yet
                <span
                  className="block w-full rounded-sm"
                  style={{ height: `${Math.max(3, ((Math.max(now.points, 0) - min) / range) * 100)}%`, backgroundColor: color, opacity: on ? (on.started ? 1 : 0.4) : 0.35 }}
                />
              ) : proj || now ? (
                // Not final: a dashed outline at his expected points, filled solid to his points so far in the week being played
                <span className="relative block h-full w-full">
                  {proj && (
                    <span
                      className="absolute bottom-0 block w-full rounded-sm border border-dashed border-[var(--muted)]"
                      style={{ height: `${Math.max(3, ((Math.max(proj.points, 0) - min) / range) * 100)}%` }}
                    />
                  )}
                  {now && (
                    <span
                      className="absolute bottom-0 block w-full rounded-sm"
                      style={{ height: `${Math.max(3, ((Math.max(now.points, 0) - min) / range) * 100)}%`, backgroundColor: color, opacity: on && !on.started ? 0.4 : 1 }}
                    />
                  )}
                </span>
              ) : n ? (
                <span
                  className="block w-full rounded-sm"
                  style={{ height: `${height}%`, backgroundColor: color, opacity: h ? (h.started ? 1 : 0.4) : 0.35 }}
                />
              ) : (
                <span className="block w-full text-center text-[9px] leading-none text-[var(--muted)]">–</span>
              )}
              {league && week === league.playoffStart && week > 1 && <span aria-hidden className="absolute -left-[2px] top-0 h-full border-l border-dashed border-[var(--border)]" />}
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[11px] tabular-nums text-[var(--muted)]">
        <span>Wk 1</span>
        {league && league.playoffStart <= lastWeek && <span>Playoffs from wk {league.playoffStart}</span>}
        <span>Wk {lastWeek}</span>
      </div>
      <p className="mt-1 min-h-[1.25rem] text-xs text-[var(--muted)]">
        {show ? detail(show) : projected.size || live.size ? 'Tap a week for its game. Dashed: expected points, not final.' : 'Tap a week for its game.'}
      </p>
    </div>
  );
}

/** "Drafted by X in round 1 (pick 5)", "Traded to Y by X", ... */
function moveText(m: PlayerMove, teams: Record<number, LeagueTeamRef>): { label: string; team: LeagueTeamRef | null; tail?: string } {
  const to = m.to !== null ? teams[m.to] ?? null : null;
  const from = m.from !== null ? teams[m.from] ?? null : null;
  switch (m.kind) {
    case 'draft':
      return {
        label: m.keeper ? 'Kept by' : 'Drafted by',
        team: to,
        tail: m.bid !== undefined ? `for $${m.bid}` : m.round ? `in round ${m.round}, pick ${m.pick}` : undefined,
      };
    case 'trade':
      return { label: 'Traded to', team: to, tail: from ? `by ${from.name}` : undefined };
    case 'waiver':
      return { label: 'Claimed by', team: to, tail: m.bid !== undefined ? `on waivers for $${m.bid} FAAB` : 'on waivers' };
    case 'free_agent':
      return { label: 'Picked up by', team: to, tail: m.bid ? `as a free agent for $${m.bid} FAAB` : 'as a free agent' };
    case 'drop':
      return { label: 'Dropped by', team: from };
  }
}

/** His time in one league season: each team that had him, its starts and points, and how he moved */
function LeagueSeason({ l, colors }: { l: PlayerLeagueSeason; colors: Map<number, string> }) {
  // Each run of weeks on one team (a team that had him twice gets two)
  const stints = useMemo(() => {
    const runs: Array<{ roster: number; weeks: number; started: number; points: number; first: number; last: number }> = [];
    for (const w of l.weeks) {
      let s = runs[runs.length - 1];
      if (!s || s.roster !== w.roster) {
        s = { roster: w.roster, weeks: 0, started: 0, points: 0, first: w.week, last: w.week };
        runs.push(s);
      }
      s.weeks++;
      if (w.started) {
        s.started++;
        s.points += w.points;
      }
      s.last = w.week;
    }
    return runs;
  }, [l]);
  return (
    <div className="space-y-2">
      {stints.map((s) => {
        const roster = s.roster;
        const t = l.teams[roster];
        return (
          <div key={`${roster}-${s.first}`} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colors.get(roster) }} aria-hidden />
            {t && <TeamAvatar url={t.avatarUrl} name={t.name} size="h-6 w-6" />}
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-[var(--foreground)]">{t?.name ?? `Team ${roster}`}</div>
              <div className="text-xs text-[var(--muted)]">
                {s.first === s.last ? `Week ${s.first}` : `Weeks ${s.first}–${s.last}`} · started {s.started} of {s.weeks}
                {s.started > 0 && <> · {fmt(s.points)} pts as a starter</>}
              </div>
            </div>
          </div>
        );
      })}
      {l.moves.length > 0 && (
        <ul className="space-y-0.5 border-l border-[var(--border)] pl-3 text-xs text-[var(--muted)]">
          {l.moves.map((m, i) => {
            const t = moveText(m, l.teams);
            return (
              <li key={i}>
                {m.kind !== 'draft' && <span className="tabular-nums">Week {m.week}: </span>}
                {t.label}{' '}
                <span className="text-[var(--foreground)]">{t.team?.name ?? 'a team no longer in the league'}</span>
                {t.tail && <> {t.tail}</>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** A player's page, over whatever is open: who he is, each season's points, and his time in the league */
export default function PlayerSheet({ playerId, onClose }: { playerId: string; onClose: () => void }) {
  const [data, setData] = useState<PlayerPageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [season, setSeason] = useState<string | null>(null);
  // Seasons before the first ones the page came with ("Show earlier seasons")
  const [earlier, setEarlier] = useState<{ seasons: PlayerSeason[]; more: boolean | null; loading: boolean; failed: boolean }>({ seasons: [], more: null, loading: false, failed: false });
  const closeRef = useRef<HTMLButtonElement | null>(null);
  usePageTitle([data?.name ?? 'Player']);
  const isTop = useBackToClose(onClose);

  useEffect(() => {
    let live = true;
    loadPlayer(playerId)
      .then((d) => {
        if (!live) return;
        setData(d);
        setSeason(d.seasons[0]?.season ?? null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [playerId, attempt]);

  // While he's playing, his week being played keeps filling in (once a minute, paused while the tab is hidden)
  const playing = !!data?.seasons[0]?.inProgress?.length;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      loadPlayer(playerId)
        .then(setData)
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(timer);
  }, [playerId, playing]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && isTop() && onClose();
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose, isTop]);

  const leagueBySeason = useMemo(() => new Map(data?.league.map((l) => [l.season, l]) ?? []), [data]);
  // A color per league team that had him, the same in a season's chart and its list
  const colorsFor = (l: PlayerLeagueSeason | undefined) => {
    const m = new Map<number, string>();
    for (const w of [...(l?.weeks ?? []), ...(l?.playing ? [l.playing] : [])]) if (!m.has(w.roster)) m.set(w.roster, TEAM_COLORS[m.size % TEAM_COLORS.length]);
    return m;
  };
  const allSeasons = useMemo(() => [...(data?.seasons ?? []), ...earlier.seasons], [data, earlier.seasons]);
  const moreSeasons = earlier.more ?? data?.moreSeasons ?? false;
  const showEarlier = () => {
    const oldest = allSeasons[allSeasons.length - 1]?.season;
    if (!oldest || earlier.loading) return;
    setEarlier((e) => ({ ...e, loading: true, failed: false }));
    loadEarlierSeasons(playerId, oldest)
      .then((r) => setEarlier((e) => ({ seasons: [...e.seasons, ...r.seasons], more: r.moreSeasons, loading: false, failed: false })))
      .catch(() => setEarlier((e) => ({ ...e, loading: false, failed: true })));
  };
  const shown = allSeasons.find((s) => s.season === season) ?? null;
  const shownLeague = season ? leagueBySeason.get(season) : undefined;
  const colors = colorsFor(shownLeague);
  // League seasons where he only moved (dropped right after a pick-up, say) still list
  const leagueOnly = data?.league.filter((l) => !allSeasons.some((s) => s.season === l.season)) ?? [];

  const facts = data
    ? [
        data.age !== null && `Age ${data.age}`,
        data.yearsExp !== null && data.position !== 'DEF' && (data.yearsExp === 0 ? 'Rookie' : `${data.yearsExp} yr${data.yearsExp === 1 ? '' : 's'} in the NFL`),
        data.height && data.weight && `${height(data.height)}, ${data.weight} lb`,
        data.college,
      ].filter(Boolean)
    : [];

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={data?.name ?? 'Player'}
        className="flex h-[88vh] max-h-[88vh] w-full max-w-xl flex-col rounded-t-xl sm:h-auto border border-[var(--border)] bg-[var(--solid-elevated)] shadow-2xl sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-[var(--border)] p-4">
          {data ? <Photo data={data} /> : <div className="h-14 w-14 shrink-0 animate-pulse rounded-full bg-[var(--neutral-bg)]" />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-lg font-semibold text-[var(--foreground)]">{data?.name ?? (error ? 'Player' : 'Loading…')}</div>
            {data && (
              <>
                <div className="text-sm text-[var(--muted)]">
                  {[data.position, data.team ?? 'Free agent', data.number !== null && data.position !== 'DEF' ? `#${data.number}` : null].filter(Boolean).join(' · ')}
                  {data.injury && <span className="ml-1.5 font-semibold text-[var(--warning-text)]">{data.injury}</span>}
                </div>
                {facts.length > 0 && <div className="text-xs text-[var(--muted)]">{facts.join(' · ')}</div>}
                <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--muted)]">
                  {data.rosteredBy ? (
                    <>
                      <TeamAvatar url={data.rosteredBy.avatarUrl} name={data.rosteredBy.name} size="h-5 w-5" />
                      <span className="truncate">
                        On <span className="font-medium text-[var(--foreground)]">{data.rosteredBy.name}</span> ({managerLabel(data.rosteredBy.username)})
                      </span>
                    </>
                  ) : (
                    'Not on a roster in the league'
                  )}
                </div>
              </>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 -mt-1 rounded-md px-2 py-1 text-lg leading-none text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)]"
          >
            ✕
          </button>
        </div>
        <div className="overflow-y-auto p-4">
          {error ? (
            <div className="flex flex-col items-center gap-3 py-8 text-sm text-[var(--muted)]">
              <p>{error}</p>
              <RetryButton
                onClick={() => {
                  setError(null);
                  setAttempt((a) => a + 1);
                }}
              />
            </div>
          ) : !data ? (
            <div className="space-y-2 py-2" aria-busy="true">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-8 animate-pulse rounded bg-[var(--neutral-bg)]" />
              ))}
            </div>
          ) : (
            <div className="space-y-5">
              {data.seasons.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">No NFL stats yet.</p>
              ) : (
                <section>
                  <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">Seasons</h3>
                  <table className="w-full text-sm tabular-nums">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-wide text-[var(--muted)]">
                        <th className="py-1 font-semibold">Season</th>
                        <th className="py-1 font-semibold">Team</th>
                        <th className="py-1 text-right font-semibold">GP</th>
                        <th className="py-1 text-right font-semibold">Pts</th>
                        <th className="py-1 text-right font-semibold">Per game</th>
                        <th className="py-1 text-right font-semibold">Rank</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allSeasons.map((s) => (
                        <tr
                          key={s.season}
                          onClick={() => setSeason(s.season)}
                          aria-selected={s.season === season}
                          className={`cursor-pointer border-t border-[var(--border)] hover:bg-[var(--hover)] ${s.season === season ? 'bg-[var(--neutral-bg)] font-semibold' : ''}`}
                        >
                          <td className="py-1.5">
                            <button type="button" onClick={() => setSeason(s.season)} className="text-left">
                              {s.season}
                            </button>
                          </td>
                          <td className="py-1.5">{s.teams.join(' → ')}</td>
                          <td className="py-1.5 text-right">{s.games}</td>
                          <td className="py-1.5 text-right">{fmt(s.points)}</td>
                          <td className="py-1.5 text-right">{s.games ? fmt(s.points / s.games) : '–'}</td>
                          <td className="py-1.5 text-right">{s.rank ? `${data.position}${s.rank}` : '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {moreSeasons && (
                    <button
                      type="button"
                      onClick={showEarlier}
                      disabled={earlier.loading}
                      className="mt-2 w-full rounded-md border border-[var(--border)] py-1.5 text-sm font-medium text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--foreground)] disabled:opacity-60"
                    >
                      {earlier.loading ? 'Loading earlier seasons…' : earlier.failed ? 'Couldn’t load them: try again' : 'Show earlier seasons'}
                    </button>
                  )}
                  {shown && (
                    <div className="mt-4">
                      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">{shown.season} week by week</h3>
                      <WeekBars key={shown.season} season={shown} league={shownLeague} colors={colors} />
                    </div>
                  )}
                  {shown && (
                    <div className="mt-3">
                      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">{shown.season} in the league</h3>
                      {shownLeague ? (
                        <LeagueSeason l={shownLeague} colors={colors} />
                      ) : (
                        <p className="text-sm text-[var(--muted)]">{Number(shown.season) < Number(data.leagueSince) ? 'Before the league was on Sleeper.' : 'Never on a roster.'}</p>
                      )}
                    </div>
                  )}
                </section>
              )}
              {leagueOnly.map((l) => (
                <section key={l.season}>
                  <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">{l.season} in the league</h3>
                  <LeagueSeason l={l} colors={colorsFor(l)} />
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
