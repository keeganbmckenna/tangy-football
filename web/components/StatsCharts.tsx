'use client';

import { useState } from 'react';
import CumulativeScores from '@/components/CumulativeScores';
import PointsVsMedian from '@/components/PointsVsMedian';
import PowerRankBump from '@/components/PowerRankBump';
import StandingsOverTime from '@/components/StandingsOverTime';
import Segmented from '@/components/ui/Segmented';
import type { TeamStats } from '@/lib/types';

// The view for this visit, so leaving the tab and coming back keeps it
type TrendView = 'standings' | 'power' | 'total' | 'median';
let rememberedTrend: TrendView = 'standings';

/**
 * The season week by week, one card: the standings, the playoff-odds model's power rankings, running
 * point totals, or points above and below each week's median
 */
export function TrendsOverTime(props: {
  standingsData: Record<string, number[]>;
  cumulativeData: Record<string, number[]>;
  differenceData: Record<string, number[]>;
  teams: TeamStats[];
  maxWeek?: number;
  /** Power rankings need the season's odds history (Sleeper seasons) */
  season?: string;
  complete: boolean;
}) {
  const [chosen, setView] = useState(rememberedTrend);
  const view = chosen === 'power' && !props.season ? 'standings' : chosen;
  const pick = (v: TrendView) => {
    rememberedTrend = v;
    setView(v);
  };
  const controls = (
    <Segmented
      label="Show"
      value={view}
      onChange={pick}
      options={[
        { id: 'standings' as const, label: 'Standings' },
        ...(props.season ? [{ id: 'power' as const, label: 'Power' }] : []),
        { id: 'total' as const, label: 'Points' },
        { id: 'median' as const, label: 'vs median' },
      ]}
    />
  );
  if (view === 'power') return <PowerRankBump season={props.season!} teamStats={props.teams} complete={props.complete} controls={controls} />;
  if (view === 'total') return <CumulativeScores cumulativeData={props.cumulativeData} teams={props.teams} maxWeek={props.maxWeek} controls={controls} />;
  if (view === 'median') return <PointsVsMedian differenceData={props.differenceData} teams={props.teams} maxWeek={props.maxWeek} controls={controls} />;
  return <StandingsOverTime standingsData={props.standingsData} teams={props.teams} maxWeek={props.maxWeek} controls={controls} />;
}
