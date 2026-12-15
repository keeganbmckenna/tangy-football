'use client';

import dynamic from 'next/dynamic';
import MatchupDetail, { type MatchupPlayer, type MatchupSide } from '@/components/MatchupDetail';
import WhatItTakes from '@/components/WhatItTakes';
import { useMyTeam } from '@/hooks/useMyTeam';
import { gameMatchup, isRuledOut, liveLineup, type LiveMatchupOdds, type LiveSide, type LiveWeekData, type MatchupModel } from '@/lib/analyze/live';
import { formatStatLine } from '@/lib/analyze/statLine';
import { getTeamName, teamAvatarUrl } from '@/lib/analyze/teamIdentity';
import { RESULT_TEXT_COLORS } from '@/lib/constants';
import { percent } from '@/lib/format';
import type { LeagueData } from '@/lib/types';

// The game-flow chart (and its charting library) loads when a game's lineups first open
const WinSwing = dynamic(() => import('@/components/WinSwing'));

const oddsText = (p: number) => percent(p);
/** No points yet and no starter playing: the game hasn't started */
export const isPregame = (m: { a: LiveSide; b: LiveSide }) => m.a.score === 0 && m.b.score === 0 && !m.a.playing && !m.b.playing && m.a.toPlay + m.b.toPlay > 0;

interface LiveMatchupDialogProps {
  leagueData: LeagueData;
  live: LiveWeekData;
  m: LiveMatchupOdds;
  /** The game's model, for What Each Team Needs */
  model?: MatchupModel;
  names: Map<number, string>;
  onClose: () => void;
}

/**
 * A game being played, both lineups live: the Live tab's matchup view, opened from the Live tab
 * or from a bracket's game.
 */
export default function LiveMatchupDialog({ leagueData, live, m, model, names, onClose }: LiveMatchupDialogProps) {
  const me = useMyTeam();
  const { projections, games } = live;
  if (!projections || !games) return null;
  const defense = { allowed: live.allowed, allowedScoring: live.allowedScoring };
  // A finished game, or one he's been ruled out of: his projection from before it, to
  // compare with what he scored (his projected final is just his points by then). One
  // ruled out who never got on the field was projected for nothing.
  const shownProjection = (p: NonNullable<ReturnType<typeof liveLineup>[number]>) => {
    const over = p.game?.state === 'post' || (p.game?.state === 'in' && isRuledOut(p.injury));
    if (!over) return p.projected;
    const played = p.points !== 0 || !!live.stats?.[p.playerId];
    return isRuledOut(p.injury) && !played ? 0 : p.original;
  };
  const toPlayer = (p: ReturnType<typeof liveLineup>[number]): MatchupPlayer | null =>
    p && {
      ...p,
      projected: shownProjection(p),
      status: p.game ? p.game.label : 'No game',
      game: (p.game && gameMatchup(p.game)) || undefined,
      state: p.game?.state ?? 'none',
      // Where the ball is in his game (a defense's from its own side)
      drive: p.game?.state === 'in' ? p.game.drive : undefined,
      // A defense in a game: what its points allowed are worth and where the next bracket starts
      stats: formatStatLine(p.position, live.stats?.[p.playerId], p.game?.state === 'in' ? live.allowedScoring : undefined) || undefined,
    };
  const side = (s: LiveSide, odds: number): MatchupSide | null => {
    const sm = live.matchups.find((x) => x.roster_id === s.rosterId);
    if (!sm) return null;
    return {
      name: names.get(s.rosterId) ?? `Team ${s.rosterId}`,
      username: getTeamName(s.rosterId, leagueData).username,
      avatarUrl: teamAvatarUrl(leagueData, s.rosterId),
      score: s.score,
      started: s.started > 0,
      projected: s.projected,
      sub: (
        <>
          {`proj ${s.projected.toFixed(1)} · `}
          <span className="font-semibold" style={{ color: odds >= 0.5 ? RESULT_TEXT_COLORS.W : 'var(--muted)' }}>{oddsText(odds)}</span>
        </>
      ),
      starters: liveLineup(sm, projections, games, false, defense).map(toPlayer),
      bench: liveLineup(sm, projections, games, true, defense)
        .filter((p): p is NonNullable<typeof p> => !!p)
        .map((p) => toPlayer(p)!)
        .sort((x, y) => (y.projected ?? y.points) - (x.projected ?? x.points)),
    };
  };
  const a = m && side(m.a, m.aWinOdds);
  const b = m && side(m.b, 1 - m.aWinOdds);
  const slots = (leagueData.league.roster_positions ?? []).filter((s) => s !== 'BN' && s !== 'IR');
  return a && b ? (
    <MatchupDetail
      title={`${a.name} vs ${b.name}`}
      a={a}
      b={b}
      slots={slots}
      status={isPregame(m) ? 'pregame' : 'live'}
      footnote="Projected finals are points so far plus each player's projection for the share of his game left; for a finished game, his projection from before it. Bench players don't count toward the score. Injury statuses from Sleeper."
      chart={
        <WinSwing
          live
          season={live.season}
          week={live.week}
          a={{ rosterId: m.a.rosterId, name: a.name }}
          b={{ rosterId: m.b.rosterId, name: b.name }}
          refreshKey={live.fetchedAt}
          now={{ odds: m.aWinOdds, sa: m.a.score, sb: m.b.score, pa: m.a.projected, pb: m.b.projected }}
        />
      }
      panel={
        model && (
          <WhatItTakes
            model={model}
            leftRosterId={m.a.rosterId}
            names={names}
            matchups={live.matchups}
            projections={projections}
            games={games}
            slots={slots}
            defense={defense}
          />
        )
      }
      sharePath={`/?season=${live.season}&week=${live.week}&matchup=${m.matchupId}${me.rosterId !== null && (m.a.rosterId === me.rosterId || m.b.rosterId === me.rosterId) ? `&me=${me.rosterId}` : ''}`}
      onClose={onClose}
    />
  ) : null;
}
