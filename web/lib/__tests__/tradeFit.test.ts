import { describe, it, expect } from 'vitest';
import { ageOn, shortName, tradeFitContext, type FitPlayer } from '../analyze/tradeFit';

const P = (name: string, position: string, expectedPerWeek: number, value: number | null = null, injury: string | null = null): FitPlayer => ({
  name,
  position,
  expectedPerWeek,
  value,
  injury,
});

// Two teams, one QB and one RB slot each
const players: Record<string, FitPlayer> = {
  qa1: P('Patrick Mahomes', 'QB', 19),
  qa2: P('Jaxson Dart', 'QB', 14),
  ra1: P('Cam Skattebo', 'RB', 13),
  ra2: P('Hurt Back', 'RB', 0, 3000, 'IR'),
  qb1: P('Caleb Williams', 'QB', 15),
  rb1: P('Jahmyr Gibbs', 'RB', 25),
  rb2: P('Jaylen Warren', 'RB', 14),
};
const rosters = { 1: ['qa1', 'qa2', 'ra1', 'ra2'], 2: ['qb1', 'rb1', 'rb2'] };
const ctx = () => tradeFitContext({ rosters, rosterPositions: ['QB', 'RB', 'BN', 'BN'], players });

describe('trade fit', () => {
  it("reads each team's lineup against the league's best, and where it's short", () => {
    const a = ctx().outlook(1);
    const b = ctx().outlook(2);
    expect(b).toMatchObject({ perWeek: 40, share: 1, rank: 1, teams: 2 });
    expect(a).toMatchObject({ perWeek: 32, share: 0.8, rank: 2 });
    // The league's 2nd-best RB is 14 points: Skattebo (13) is under it
    expect(a.needs).toEqual(['RB']);
    expect(b.needs).toEqual([]);
  });

  it('marks starters, weak starters and starter-caliber bench players', () => {
    // The starter level is the league's 2nd-best QB (Williams, 15) and RB (Warren, 14)
    expect(ctx().roles(1, rosters[1])).toEqual({ qa1: 'starter', qa2: 'bench', ra1: 'weak', ra2: 'bench' });
    expect(ctx().roles(2, rosters[2])).toEqual({ qb1: 'starter', rb1: 'starter', rb2: 'bench-starter' });
  });

  it('says who a player would start over, and what their lineup gains', () => {
    expect(ctx().fit('qa1', 2)).toMatchObject({ label: 'starts over C. Williams (+4.0)', useful: true });
    // Skattebo (13) beats their bench RB but is under the starter level (14): no spot
    expect(ctx().fit('ra1', 2)).toMatchObject({ label: 'no spot in their lineup', useful: false });
    expect(ctx().fit('rb2', 1)).toMatchObject({ label: 'starts over C. Skattebo (+1.0)', useful: true });
    expect(ctx().fit('ra2', 2)).toMatchObject({ label: 'no help this season', useful: false });
  });

  it("names who he'd replace only at his own position", () => {
    // A flex: a 20-point RB pushes their WR out of it, not another RB
    const c = tradeFitContext({
      rosters: { 1: ['x'], 2: ['r1', 'w1'] },
      rosterPositions: ['RB', 'FLEX', 'BN'],
      players: { x: P('Big Back', 'RB', 20), r1: P('Their Back', 'RB', 15), w1: P('Their Wideout', 'WR', 10) },
    });
    expect(c.fit('x', 2)).toMatchObject({ label: 'starts for them (+10.0)', useful: true });
  });

  it('calls a starter-caliber player better than their bench depth', () => {
    const c = tradeFitContext({
      rosters: { 1: ['qa2'], 2: ['qa1', 'qb1'] },
      rosterPositions: ['QB', 'BN'],
      players: { ...players, qa2: P('Jaxson Dart', 'QB', 16) },
    });
    // Dart (16) won't start over Mahomes (19), but he's at the starter level (the 2nd-best QB) and beats Williams (15) on their bench
    expect(c.fit('qa2', 2)).toMatchObject({ label: 'depth for them', useful: true });
    expect(c.fit('qb1', 1)).toMatchObject({ label: 'no spot in their lineup', useful: false });
  });

  it("reads a rebuilding team's needs by trade value", () => {
    const valued: Record<string, FitPlayer> = { ...players, ra2: P('Hurt Back', 'RB', 0, 9000, 'IR'), rb1: P('Jahmyr Gibbs', 'RB', 25, 2000), rb2: P('Jaylen Warren', 'RB', 14, 1000), ra1: P('Cam Skattebo', 'RB', 13, 5000) };
    const c = tradeFitContext({ rosters, rosterPositions: ['QB', 'RB', 'BN', 'BN'], players: valued, future: { rosters, rebuilding: (id) => id === 2 } });
    // Measured by trade value: Gibbs (2,000) is under the league's 2nd-best RB value (Skattebo, 5,000)
    expect(c.outlook(2).needs).toContain('RB');
    expect(c.fit('ra2', 2)).toMatchObject({ label: 'fills their future RB', useful: true });
  });

  it('shortens names and works out ages', () => {
    expect(shortName('Caleb Williams')).toBe('C. Williams');
    expect(shortName('Anthony Richardson Sr.')).toBe('A. Richardson Sr.');
    expect(shortName('Broncos')).toBe('Broncos');
    expect(ageOn('2000-11-28', new Date('2026-11-28T12:00:00Z'))).toBe(26);
    expect(ageOn(null)).toBeNull();
  });
});
