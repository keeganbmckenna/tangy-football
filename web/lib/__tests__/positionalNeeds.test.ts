import { describe, expect, it } from 'vitest';
import { leagueNeeds, newHoles, requiredStarters } from '../analyze/positionalNeeds';

describe('requiredStarters', () => {
  it('counts each position slot and the superflex as a QB slot, not flex', () => {
    expect(requiredStarters(['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'FLEX', 'SUPER_FLEX', 'BN', 'BN'])).toEqual({ QB: 2, RB: 2, WR: 3, TE: 1 });
    expect(requiredStarters(['QB', 'RB', 'WR', 'TE', 'K', 'DEF'])).toEqual({ QB: 1, RB: 1, WR: 1, TE: 1 });
  });
});

describe('leagueNeeds', () => {
  // Two teams, superflex: 4 starting QBs league-wide, so the 4th-best QB is replacement level
  const pos: Record<string, string> = { q1: 'QB', q2: 'QB', q3: 'QB', q4: 'QB', q5: 'QB', r1: 'RB', r2: 'RB', r3: 'RB' };
  const value: Record<string, number> = { q1: 9000, q2: 6000, q3: 4000, q4: 3000, q5: 500, r1: 5000, r2: 3000, r3: 2000 };
  const rosters = { 1: ['q1', 'q2', 'r1'], 2: ['q3', 'q4', 'q5', 'r2', 'r3'] };
  const needs = leagueNeeds({ rosters, rosterPositions: ['QB', 'RB', 'SUPER_FLEX'], measure: (id) => value[id] ?? 0, position: (id) => pos[id] });

  it('sets replacement level at the last player the league needs to start', () => {
    expect(needs.required).toEqual({ QB: 2, RB: 1, WR: 0, TE: 0 });
    expect(needs.levels.QB).toBe(3000); // 4th-best QB
    expect(needs.levels.RB).toBe(3000); // 2nd-best RB
  });

  it("counts a team's starter-caliber players, and spots a hole a trade opens", () => {
    const before = needs.of(rosters[1]);
    expect(before.find((n) => n.position === 'QB')!.starters).toEqual(['q1', 'q2']);
    // Trading q1 for picks: one starter-caliber QB of the two the lineup needs
    const after = needs.of(['q2', 'r1']);
    expect(newHoles(before, after)).toEqual(['QB']);
    // Trading q1 for q3 keeps two
    expect(newHoles(before, needs.of(['q2', 'q3', 'r1']))).toEqual([]);
    // Team 2 was already short of nothing at RB; giving r2 leaves r3 below replacement: a new hole
    expect(newHoles(needs.of(rosters[2]), needs.of(['q3', 'q4', 'q5', 'r3']))).toEqual(['RB']);
  });
});
