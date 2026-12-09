import { describe, expect, it } from 'vitest';
import { anchorOdds } from '@/components/WhatIf';

const t = (playoffs: number, bye = 0, division = 0) => ({ playoffs, bye, division });

describe('anchorOdds', () => {
  it('matches the official odds with no picks', () => {
    const official = { 1: t(0.54, 0.1), 2: t(0.35) };
    const sim = { 1: t(0.55, 0.11), 2: t(0.34) };
    expect(anchorOdds(official, sim, sim)).toEqual(official);
  });

  it('moves by the picks’ effect and keeps settled results', () => {
    const official = { 1: t(0.54), 2: t(0.35), 3: t(0.02) };
    const base = { 1: t(0.55), 2: t(0.34), 3: t(0.03) };
    const picked = { 1: t(1), 2: t(0.2), 3: t(0.001) };
    const out = anchorOdds(official, base, picked);
    expect(out[1].playoffs).toBe(1);
    expect(out[2].playoffs).toBeCloseTo(0.21);
    // 0.02 − 0.029 would go below zero: the simulation's own small figure instead
    expect(out[3].playoffs).toBe(0.001);
  });
});
