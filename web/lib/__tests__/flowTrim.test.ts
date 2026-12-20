import { describe, expect, it } from 'vitest';
import { playedSamples } from '../flowTrim';

// Samples (ET): Thursday night, then Sunday afternoon, an hour apart within each day
const THU = Date.UTC(2026, 11, 18, 1, 0) / 1000; // Thu 8:00 PM ET
const SUN = Date.UTC(2026, 11, 20, 18, 0) / 1000; // Sun 1:00 PM ET
const times = [THU, THU + 3600, THU + 7200, SUN, SUN + 3600, SUN + 7200, SUN + 10800];
const flat = (n: number) => Array.from({ length: n }, () => [0, 0] as [number, number]);

describe('the stretch a matchup was played', () => {
  it('drops a day none of its starters played, and the time after its last game', () => {
    // Nothing moves Thursday; Sunday it moves at the 2nd and 3rd samples, then sits still
    const odds = [0.5, 0.5, 0.5, 0.5, 0.6, 0.7, 0.7];
    const scores: Array<[number, number]> = [[0, 0], [0, 0], [0, 0], [0, 0], [6, 0], [12, 0], [12, 0]];
    expect(playedSamples(times, odds, scores)).toEqual([3, 4, 5]);
  });

  it('keeps both days when it was played on both, with the sample before its first move', () => {
    const odds = [0.5, 0.55, 0.55, 0.55, 0.55, 0.6, 0.6];
    expect(playedSamples(times, odds, flat(7))).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('starts a day where it moved first, not at the end of the day before', () => {
    // The first move is Sunday's first sample: no lone Thursday point before it
    const odds = [0.5, 0.5, 0.5, 0.6, 0.65, 0.65, 0.65];
    expect(playedSamples(times, odds, flat(7))).toEqual([3, 4]);
  });

  it('keeps everything before anything moved', () => {
    expect(playedSamples(times, times.map(() => 0.5), flat(7))).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
