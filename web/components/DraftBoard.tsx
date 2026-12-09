'use client';

import { managerName } from '@/lib/managerName';
import { useEffect, useMemo, useState } from 'react';
import { PlayerLink } from '@/hooks/usePlayerLink';
import SectionCard from '@/components/ui/SectionCard';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import SortableTh, { SortStatus } from '@/components/ui/SortableTh';
import TeamName, { PIN_TD, PIN_TH } from '@/components/ui/TeamName';
import { useTableSort } from '@/hooks/useTableSort';
import { useColumnPicker, type PickableColumn } from '@/hooks/useColumnPicker';
import ColumnChips from '@/components/ui/ColumnChips';
import { sortKeys, sortRows } from '@/lib/tableSort';
import { mineRow, useMyTeam } from '@/hooks/useMyTeam';
import {
  DraftData,
  DraftPickData,
  buildSnakeBoard, buildSnakeSlotTeams,
  buildAuctionBoardByTeam,
  summarizeDraftByTeam,
  positionBadgeClass,
  ppwOf,
  withAvailability,
  buildDraftCore,
  type TeamCore,
} from '@/lib/analyze/draft';
import type { LeagueData } from '@/lib/types';

interface DraftBoardProps {
  season: string;
  leagueData: LeagueData | null;
}

/** Columns a phone can add to the draft results */
const DRAFT_COLUMNS: PickableColumn[] = [
  { key: 'haul', label: 'All picks/wk' },
  { key: 'bestPick', label: 'Best pick' },
];

function teamNameForRoster(leagueData: LeagueData | null, rosterId: number | null): string {
  if (!leagueData || rosterId === null || rosterId === undefined) return '—';
  const userId = leagueData.rosterToUserMap[rosterId];
  const user = userId ? leagueData.userMap[userId] : undefined;
  return user ? managerName(user.display_name || user.username || '') || `Team ${rosterId}` : `Team ${rosterId}`;
}

function PickCell({ pick }: { pick: DraftPickData }) {
  return (
    <div className="min-w-[128px] max-w-[160px]">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] text-[var(--muted)]">#{pick.pick_no}</span>
        <span className="text-[11px] font-semibold text-[var(--foreground)]">
          {ppwOf(pick).toFixed(1)}<span className="font-normal text-[var(--muted)]">/wk</span>
        </span>
      </div>
      <div className="text-xs font-medium text-[var(--foreground)] truncate" title={pick.name}>
        <PlayerLink id={pick.player_id} className="text-left">{pick.name}</PlayerLink>
      </div>
      <div className="flex items-center gap-1 mt-0.5">
        <span className={`text-[11px] font-bold px-1 rounded ${positionBadgeClass(pick.position)}`}>
          {pick.position}
        </span>
        <span className="text-[11px] text-[var(--muted)]">{pick.nfl_team}</span>
        <span className="text-[11px] text-[var(--muted)]">· {pick.games}g</span>
      </div>
      <div className="text-[11px] text-[var(--muted)]">{pick.median_ppg.toFixed(1)} healthy</div>
    </div>
  );
}

function SnakeBoard({ data, leagueData }: { data: DraftData; leagueData: LeagueData | null }) {
  const rows = buildSnakeBoard(data.picks, data.teams);
  const slotTeams = buildSnakeSlotTeams(data.picks, data.teams);
  const slots = Array.from({ length: data.teams }, (_, i) => i + 1);

  return (
    <div className="overflow-x-auto">
      <table className="border-collapse">
        <thead>
          <tr>
            <th className="px-3 py-2 text-left text-xs font-medium text-[var(--muted)] uppercase pin-col sticky left-0 bg-[var(--surface)] z-10">
              Rd
            </th>
            {slots.map((slot) => {
              const rosterId = slotTeams[slot - 1];
              const label = rosterId !== null ? teamNameForRoster(leagueData, rosterId) : `Slot ${slot}`;
              return (
                <th
                  key={slot}
                  className="px-2 py-2 text-center text-xs font-medium text-[var(--muted)] whitespace-nowrap max-w-[140px] overflow-hidden text-ellipsis"
                  title={label}
                >
                  {label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">
          {rows.map((row) => (
            <tr key={row.round}>
              <td className="px-3 py-2 text-sm font-bold text-[var(--muted)] pin-col sticky left-0 bg-[var(--surface-elevated)] z-10">
                {row.round}
              </td>
              {row.cells.map((pick, i) => (
                <td
                  key={i}
                  className="px-2 py-2 align-top border-l border-[var(--border)]"
                  title={pick ? `${pick.name} — drafted by ${teamNameForRoster(leagueData, pick.roster_id)}` : undefined}
                >
                  {pick ? <PickCell pick={pick} /> : <span className="text-[var(--muted)]">—</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuctionBoard({ data, leagueData, core }: { data: DraftData; leagueData: LeagueData | null; core: TeamCore[] }) {
  const teams = buildAuctionBoardByTeam(data.picks, core);
  // Each team's picks fold away (one line each), so the whole draft fits on a screen
  const [open, setOpen] = useState<Set<string>>(new Set());
  const keyOf = (rosterId: number | null) => String(rosterId ?? 'none');
  const allOpen = open.size === teams.length;
  const toggle = (k: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <div>
      <div className="flex justify-end px-3 pt-3 sm:px-6">
        <button
          type="button"
          onClick={() => setOpen(allOpen ? new Set() : new Set(teams.map((t) => keyOf(t.rosterId))))}
          className="rounded-full border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--muted)] hover:text-[var(--foreground)]"
        >
          {allOpen ? 'Close all' : 'Open all'}
        </button>
      </div>
      {teams.map((team) => {
        const k = keyOf(team.rosterId);
        const isOpen = open.has(k);
        return (
        <div key={k} className="border-b border-[var(--border)] last:border-b-0">
          <button
            type="button"
            onClick={() => toggle(k)}
            aria-expanded={isOpen}
            className="flex w-full items-baseline gap-2 px-3 py-3 text-left hover:bg-[var(--hover)] sm:px-6"
          >
            <span aria-hidden className={`inline-block text-[var(--muted)] transition-transform ${isOpen ? 'rotate-90' : ''}`}>›</span>
            <span className="text-sm font-bold text-[var(--foreground)]">{teamNameForRoster(leagueData, team.rosterId)}</span>
            <span className="text-xs text-[var(--muted)]">
              {team.picks.length} picks · ${team.spent} spent · {(team.core ?? 0).toFixed(1)}/wk core
            </span>
          </button>
          {isOpen && (
          <table className="w-full table-fixed divide-y divide-[var(--border)]">
            <colgroup>
              <col className="w-12 sm:w-20" />
              <col />
              <col className="w-28 sm:w-64" />
            </colgroup>
            <tbody className="divide-y divide-[var(--border)]">
              {team.picks.map((pick) => (
                <tr key={pick.pick_no} className="hover:bg-[var(--hover)]">
                  <td className="px-3 py-2 whitespace-nowrap text-sm font-bold text-[var(--accent)] sm:w-16 sm:px-6">
                    ${pick.amount ?? '—'}
                  </td>
                  <td className="truncate px-2 py-2 whitespace-nowrap sm:px-4" title={pick.name}>
                    <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded mr-2 ${positionBadgeClass(pick.position)}`}>
                      {pick.position}
                    </span>
                    <PlayerLink id={pick.player_id} className="text-left text-sm font-medium text-[var(--foreground)]">{pick.name}</PlayerLink>
                    <span className="text-xs text-[var(--muted)] ml-2">{pick.nfl_team}</span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-sm text-right text-[var(--foreground)] sm:px-4">
                    <span className="font-semibold">{ppwOf(pick).toFixed(1)}</span>
                    <span className="text-[var(--muted)]">/wk</span>
                    {/* The detail goes under on phones */}
                    <span className="block whitespace-normal text-xs text-[var(--muted)] sm:inline sm:whitespace-nowrap sm:text-sm">
                      <span className="hidden sm:inline"> · </span>
                      {pick.median_ppg.toFixed(1)} healthy · {pick.games}g
                      {pick.available_weeks !== undefined && `/${pick.available_weeks}`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
        </div>
        );
      })}
    </div>
  );
}

function DraftCore({ data, leagueData, core }: {
  data: DraftData;
  leagueData: LeagueData | null;
  core: { labels: string[]; teams: TeamCore[] };
}) {
  const { labels, teams } = core;
  const isAuction = data.type === 'auction';
  const me = useMyTeam();

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-[var(--border)]">
        <thead className="bg-[var(--surface)]">
          <tr>
            <th className={`${PIN_TH} py-3 text-left text-xs font-medium text-[var(--muted)] uppercase tracking-wider bg-[var(--surface)]`}>
              Team
            </th>
            {labels.map((label) => (
              <th key={label} className="px-3 py-3 text-left text-xs font-medium text-[var(--muted)] uppercase tracking-wider">
                {label}
              </th>
            ))}
            <th className="px-4 py-3 text-right text-xs font-medium text-[var(--muted)] uppercase tracking-wider">
              Core/wk
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">
          {teams.map((team) => (
            <tr key={team.rosterId ?? 'none'} className={mineRow(team.rosterId === me.rosterId)}>
              <td className={`${PIN_TD} py-2 whitespace-nowrap bg-[var(--surface-elevated)]`}>
                <TeamName name={teamNameForRoster(leagueData, team.rosterId)} />
              </td>
              {team.slots.map(({ label, pick }) => (
                <td key={label} className="px-3 py-2 align-top">
                  {pick ? (
                    <div className="min-w-[110px] max-w-[150px]">
                      <div className="text-xs font-medium text-[var(--foreground)] truncate" title={pick.name}>
                        <PlayerLink id={pick.player_id} className="text-left">{pick.name}</PlayerLink>
                      </div>
                      <div className="text-[11px] text-[var(--muted)] whitespace-nowrap">
                        <span className="font-semibold text-[var(--foreground)]">{ppwOf(pick).toFixed(1)}</span>/wk
                        {' · '}
                        {isAuction ? `$${pick.amount ?? 0}` : `#${pick.pick_no}`}
                        {/^(QB|RB|WR|TE)\d*$/.test(label) ? '' : ` · ${pick.position}`}
                      </div>
                    </div>
                  ) : (
                    <span className="text-[var(--muted)]">—</span>
                  )}
                </td>
              ))}
              <td className="px-4 py-2 whitespace-nowrap text-sm text-right font-semibold text-[var(--foreground)]">
                {team.total.toFixed(1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TeamSummary({ data, leagueData, core }: { data: DraftData; leagueData: LeagueData | null; core: TeamCore[] }) {
  const summaries = summarizeDraftByTeam(data.picks, core);
  const isAuction = data.type === 'auction';
  const sort = useTableSort('draftResults');
  const cols = useColumnPicker('draft-results', DRAFT_COLUMNS, sortKeys(sort.state));
  const me = useMyTeam();
  const rows = sortRows(summaries, sort.state, (s, key) =>
    ({ spent: s.spent, perPoint: s.dollarsPerPoint, core: s.core, haul: s.haul })[key]
  );

  return (
    <>
      <ColumnChips picker={cols} />
      <SortStatus sort={sort} />
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-[var(--border)]">
          <thead className="bg-[var(--surface)]">
            <tr>
              <th className={`${PIN_TH} py-3 text-left text-xs font-medium text-[var(--muted)] uppercase tracking-wider bg-[var(--surface)]`}>Team</th>
              {isAuction && (
                <>
                  <SortableTh sort={sort} col="spent" className="px-4 py-3 text-right text-xs font-medium text-[var(--muted)] uppercase tracking-wider">Spent</SortableTh>
                  <SortableTh sort={sort} col="perPoint" tip="Auction dollars spent per Core/wk point: lower means a better-value draft" best="asc" label="$ per Core/wk point" className="px-4 py-3 text-right text-xs font-medium text-[var(--muted)] uppercase tracking-wider">$/pt</SortableTh>
                </>
              )}
              <SortableTh sort={sort} col="core" tip="Core/wk: points per available week from the team’s intended starters (most expensive or earliest pick at each lineup slot)" className="px-4 py-3 text-right text-xs font-medium text-[var(--muted)] uppercase tracking-wider">
                Core/wk
              </SortableTh>
              <SortableTh sort={sort} col="haul" tip="Points per available week from every player drafted, starters or not" className={`${cols.col('haul')} px-4 py-3 text-right text-xs font-medium text-[var(--muted)] uppercase tracking-wider`}>
                All picks/wk
              </SortableTh>
              <th className={`${cols.col('bestPick')} px-6 py-3 text-left text-xs font-medium text-[var(--muted)] uppercase tracking-wider`}>Best pick</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((s) => (
              <tr key={s.rosterId ?? 'none'} className={mineRow(s.rosterId === me.rosterId)}>
                <td className={`${PIN_TD} py-3 whitespace-nowrap bg-[var(--surface-elevated)]`}>
                  <TeamName name={teamNameForRoster(leagueData, s.rosterId)} sub={`${s.count} picks`} />
                </td>
                {isAuction && (
                  <>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-[var(--foreground)]">
                      ${s.spent}
                      {data.budget !== null && (
                        <span className="hidden text-xs text-[var(--muted)] sm:inline"> / ${data.budget}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-right text-[var(--muted)]">
                      {s.dollarsPerPoint !== null ? `$${s.dollarsPerPoint}` : '—'}
                    </td>
                  </>
                )}
                <td className="px-4 py-3 whitespace-nowrap text-sm text-right font-semibold text-[var(--foreground)]">
                  {(s.core ?? 0).toFixed(1)}
                </td>
                <td className={`${cols.col('haul')} px-4 py-3 whitespace-nowrap text-sm text-right text-[var(--muted)]`}>
                  {s.haul.toFixed(1)}
                </td>
                <td className={`${cols.col('bestPick')} px-6 py-3 whitespace-nowrap text-sm text-[var(--muted)]`}>
                  {s.bestPick ? (
                    <>
                      {s.bestPick.name}
                      <span className="text-xs"> ({ppwOf(s.bestPick).toFixed(1)}/wk{s.bestPick.amount ? `, $${s.bestPick.amount}` : ''})</span>
                    </>
                  ) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function DraftBoard({ season, leagueData }: DraftBoardProps) {
  const [data, setData] = useState<DraftData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // The in-progress season is built live from Sleeper so it tracks the latest
  // scored week; completed seasons never change and use pre-built JSON.
  const isLive =
    leagueData?.league.season === season && leagueData.league.status !== 'complete';
  // Lineup rules have changed over the years, so use this season's own slots
  const rosterPositions =
    leagueData?.league.season === season ? leagueData.league.roster_positions : undefined;
  const core = useMemo(
    () => (data ? buildDraftCore(data, rosterPositions) : null),
    [data, rosterPositions]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);

    const load = async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('not found');
      return res.json() as Promise<DraftData>;
    };
    const staticUrl = `/data/drafts/${season}.json`;
    // If the live build fails, fall back to the last pre-built snapshot
    const request = isLive
      ? load(`/api/draft/${season}`).catch(() => load(staticUrl))
      : load(staticUrl);

    request
      .then((json) => {
        if (!cancelled) {
          setData(withAvailability(json));
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [season, isLive]);

  if (loading) {
    return <LoadingSpinner title="Draft Results" subtitle="Teams ranked by Core/wk" gradientType="info" height={{ phone: 720, wide: 820, from: 'sm' }} message={`Loading ${season} draft...`} />;
  }

  if (notFound || !data || !core) {
    return (
      <SectionCard id="draft-board" title={`${season} Draft`} subtitle="Draft board">
        <p className="px-6 py-8 text-[var(--muted)]">
          Draft data for the {season} season hasn&apos;t been generated yet.
        </p>
      </SectionCard>
    );
  }

  const typeLabel = data.type === 'auction' ? `Auction · $${data.budget} budget` : 'Snake';
  const subtitle = `${typeLabel} · ${data.picks.length} picks · ${data.weeks_scored} weeks scored`;

  return (
    <div className="space-y-8">
      <SectionCard title="Draft Results" subtitle="Teams ranked by Core/wk" gradientType="info">
        <TeamSummary data={data} leagueData={leagueData} core={core.teams} />
      </SectionCard>

      <SectionCard
        title="Draft Core"
        subtitle={data.type === 'auction'
          ? 'Most expensive player drafted for each starting slot'
          : 'Earliest pick for each starting slot'}
        gradientType="info"
        footer={
          <span>
            The players each team invested in to start: the {data.type === 'auction' ? 'most expensive' : 'earliest-drafted'}{' '}
            QB for QB, the top two RBs for RB1/RB2, and so on, with flex taking the top remaining eligible
            player. Slots follow this season&apos;s lineup rules; kickers and defenses aren&apos;t included.
            Each shows the player&apos;s /wk (injuries count as zeros, byes don&apos;t), and{' '}
            <strong>Core/wk</strong> adds them up: did the draft&apos;s big bets pay off?
          </span>
        }
      >
        <DraftCore data={data} leagueData={leagueData} core={core} />
      </SectionCard>

      <SectionCard
        id="draft-board"
        title={`${data.season} Draft`}
        subtitle={subtitle}
        gradientType="warning"
        footer={
          <span>
            <strong>/wk</strong> is half-PPR points per available week: total points divided by the weeks
            the player could have played (weeks scored minus their bye), so games missed to injury,
            suspension or benching count as zeros. <strong>Healthy</strong> is the median over games
            actually played: how good they were on the field. Teams are ranked by{' '}
            <strong>Core/wk</strong> (see Draft Core above).
            {data.type === 'auction' && (
              <> <strong>$/pt</strong> is dollars spent per Core/wk point (lower is better).</>
            )}
          </span>
        }
      >
        {data.type === 'auction' ? (
          <AuctionBoard data={data} leagueData={leagueData} core={core.teams} />
        ) : (
          <SnakeBoard data={data} leagueData={leagueData} />
        )}
      </SectionCard>
    </div>
  );
}
