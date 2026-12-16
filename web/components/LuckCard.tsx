'use client';

import { useMemo, useState } from 'react';
import LuckBreakdown from '@/components/LuckBreakdown';
import ScheduleLuckDistribution from '@/components/ScheduleLuckDistribution';
import { scheduleDivisionSize } from '@/lib/analyze/scheduleExtremes';
import Segmented from '@/components/ui/Segmented';
import type { PlayEveryoneStats, ScheduleLuckSimulation, TeamStats, WeekMatchup } from '@/lib/types';

// The view for this visit, so leaving the tab and coming back keeps it
let remembered: 'scoring' | 'schedules' = 'scoring';

/** How lucky each team has been, one card: wins against what its scoring deserved, or across shuffled schedules */
export default function LuckCard(props: {
  teams: TeamStats[];
  playEveryone: PlayEveryoneStats[];
  matchups: Record<number, WeekMatchup[]>;
  maxWeek: number;
  schedules: ScheduleLuckSimulation | null;
}) {
  const [chosen, setView] = useState(remembered);
  const hasSchedules = !!props.schedules && props.schedules.teams.length > 0;
  const divisionSize = useMemo(() => scheduleDivisionSize(props.teams, props.matchups), [props.teams, props.matchups]);
  const view = hasSchedules ? chosen : 'scoring';
  const pick = (v: typeof chosen) => {
    remembered = v;
    setView(v);
  };
  const controls = hasSchedules ? (
    <Segmented
      label="Luck by"
      value={view}
      onChange={pick}
      options={[
        { id: 'scoring', label: 'Scoring' },
        { id: 'schedules', label: 'Schedules' },
      ]}
    />
  ) : undefined;
  return view === 'schedules' ? (
    <ScheduleLuckDistribution data={props.schedules} controls={controls} teams={props.teams} maxWeek={props.maxWeek} divisionSize={divisionSize} />
  ) : (
    <LuckBreakdown teams={props.teams} playEveryone={props.playEveryone} matchups={props.matchups} maxWeek={props.maxWeek} controls={controls} />
  );
}
