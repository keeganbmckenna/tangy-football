import { describe, expect, it } from 'vitest';
import { projectsPoints, withSaved } from '../savedProjections';

describe('withSaved', () => {
  const saved = { '1': { s: { pts_ppr: 12.98, pts_half_ppr: 10.53, rec: 4.9 }, t: 'ARI', g: '202610930' }, '2': { s: { pts_ppr: 9 } } };

  it('fills only the rows Sleeper blanked', () => {
    type Row = { player_id: string; team: string; game_id?: string | null; stats: Record<string, number> | null };
    const rows: Row[] = [
      // Blanked after he was hurt: no points left, only the draft ranking
      { player_id: '1', team: 'ARI', game_id: null, stats: { adp_dd_ppr: 1000 } },
      { player_id: '2', team: 'KC', stats: { pts_ppr: 11 } },
      { player_id: '3', team: 'KC', stats: null },
    ];
    expect(withSaved(rows, saved)).toEqual([
      { player_id: '1', team: 'ARI', game_id: '202610930', stats: { pts_ppr: 12.98, pts_half_ppr: 10.53, rec: 4.9 } },
      { player_id: '2', team: 'KC', stats: { pts_ppr: 11 } },
      { player_id: '3', team: 'KC', stats: null },
    ]);
  });

  it('leaves the rows alone with nothing saved', () => {
    const rows = [{ player_id: '1', stats: { adp_dd_ppr: 1000 } }];
    expect(withSaved(rows, {})).toBe(rows);
  });

  it('tells a projection from a blank row', () => {
    expect(projectsPoints({ adp_dd_ppr: 1000 })).toBe(false);
    expect(projectsPoints({ pts_half_ppr: 0.1 })).toBe(true);
    expect(projectsPoints(null)).toBe(false);
  });
});
