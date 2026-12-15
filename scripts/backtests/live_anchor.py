"""Test 12 (PREREGISTRATION_2026.md, addendum 2026-12-15): anchoring the Live tab at kickoff.

Before kickoff the site shows each game's single-game odds (singleGameModel, the validated
before-kickoff forecast); from the first kickoff, the Live model's, built on Sleeper's projections
as they are. The two disagree at kickoff (2026 week 15: 65% and 55% for the same game), so the
odds jump for no reason on the field. Candidates, on the live replay of crawled 12-team leagues
2018-2025 (cache/live_replay, live_replay.py), each season held out:

  K1  a's projected margin moved by the kickoff gap d = (single-game expected margin) -
      (Sleeper-projected margin at kickoff), scaled by the share of the kickoff variance still
      to come (the replay keeps the matchup's share, not each team's: logged as a deviation)
  K2  K1 with d times a weight fitted on the training seasons (0 = shipped, 1 = K1)

Scored as the live addendum says: log loss averaged over each matchup's samples, each matchup
weighted equally; at least 0.002 better, 95% interval resampling leagues excluding zero, in at
least 6 of 8 seasons. Kickoff log loss secondary. The comparison is on the normal part of the
odds (live_eval.baseline_odds); the shipped late-game blend only acts once the variance left is
under 5%, where d x left is under 5% of d.

The single-game margin: singleGame weights for that week, one week ahead (strengthModel.json, as
the site), on the gap in projected best lineup (leagues_fit.table values for the week) and in
points per game so far. Those weights were fitted on these same leagues (all seasons): a small
in-sample advantage for K1/K2 at kickoff, noted in the result.

    nice -n 19 python live_anchor.py
"""
import json, math, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import torch

import leagues_fit as LF
import live_eval as LE
import live_replay as LR

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = json.load(open(os.path.join(HERE, '..', '..', 'web', 'lib', 'analyze', 'strengthModel.json')))
CACHE = os.path.join(HERE, 'cache', 'live_anchor')


def sg_weights(week):
    weeks = sorted(MODEL['singleGame']['weeks'], key=int)
    w = str(min(max(week, int(weeks[0])), int(weeks[-1])))
    return MODEL['singleGame']['weeks'][w]['1']


def season_gaps(season):
    """Per replay part (week), each matchup's single-game expected margin (a - b), in the replay's order"""
    path = os.path.join(CACHE, f'{season}.npz')
    if os.path.exists(path):
        z = np.load(path); return [z[f'g_{i}'] for i in range(int(z['n']))]
    import gzip, glob
    lgs = LR.leagues(season)
    meta = {}
    for p in sorted(glob.glob(os.path.join(LR.LEAGUES, season, '*.json.gz'))):
        L = json.load(gzip.open(p, 'rt'))['league']
        meta[L['league_id']] = (L['scoring_settings'].get('rec'), L['roster_positions'])
    parts = LR.load(season)
    out = []
    for r in parts:
        w = int(r['week'][0]); c = sg_weights(w)
        need = set(int(x) for x in np.unique(r['league']))
        by_lg = {}
        for lg in lgs:
            if w not in lg['weeks'] or int(lg['id']) not in need: continue
            ppr, slots = meta[lg['id']]
            vals = LF.table(season, w, ppr)
            by = {}
            for m in lg['weeks'][w]:
                if m.get('matchup_id') is not None: by.setdefault(m['matchup_id'], []).append(m)
            g = []
            for _, pair in sorted(by.items()):
                if len(pair) != 2: continue
                def side(m):
                    rid = m['roster_id']
                    lineup = LF.lineup(m.get('players') or [], vals, slots, w, 0)
                    ppg = np.mean([lg['pts'][x][rid] for x in range(1, w)]) if w > 1 else 0.0
                    return lineup, ppg
                (la, pa), (lb, pb) = side(pair[0]), side(pair[1])
                g.append(c['lineup'] * (la - lb) + (c['ppg'] * (pa - pb) if w > 1 else 0.0))
            by_lg[int(lg['id'])] = g
        # The replay's matchups run league by league, each league's pairs by matchup_id: match by league
        gaps, pos = [], {}
        for lid in r['league']:
            k = pos.get(int(lid), 0); pos[int(lid)] = k + 1
            gaps.append(by_lg[int(lid)][k])
        if any(pos[l] != len(by_lg[l]) for l in pos):
            raise RuntimeError(f'{season} week {w}: matchup counts differ from the replay')
        out.append(np.array(gaps))
    os.makedirs(CACHE, exist_ok=True)
    np.savez(path, n=len(out), **{f'g_{i}': g for i, g in enumerate(out)})
    return out


def flat_with_gap(season):
    """live_eval.flat plus, per sample, the matchup's kickoff gap d (single-game minus Sleeper margin)"""
    d = LE.flat(season)
    parts = LR.load(season); gaps = season_gaps(season)
    per = []
    for r, g in zip(parts, gaps):
        keep = r['outcome'] != 0.5
        per.append((g - r['diff'][:, 0])[keep])
    per = np.concatenate(per)
    d['gap'] = per[d['mi']]
    d['gap_m'] = per
    return d


def odds(D, theta):
    diff = D['diff'] + theta * D['gap'] * D['left']
    sd = D['sd']
    return torch.where(sd > 0.01, LE.phi(diff / sd.clamp(min=0.01)), torch.where(diff > 0, 1.0, torch.where(diff < 0, 0.0, 0.5)))


def main():
    seasons = [str(s) for s in range(2018, 2026)]
    with ProcessPoolExecutor(max_workers=5) as ex:
        list(ex.map(season_gaps, seasons))
    data = {}
    for s in seasons:
        d = flat_with_gap(s)
        D = LE.to_dev(d); D['gap'] = torch.tensor(d['gap'], dtype=torch.float32, device=LE.DEV)
        D['kick'] = D['stage'] == 0
        data[s] = (d, D)
        print(f'{s}: {D["M"]:,} matchups, kickoff gap mean {d["gap_m"].mean():+.2f} sd {d["gap_m"].std():.2f}', flush=True)

    def score(D, theta):
        return LE.per_matchup(D, odds(D, theta))

    def kick(D, theta):
        p = odds(D, theta)[D['kick']].clamp(LE.EPS, 1 - LE.EPS); y = D['y'][D['mi']][D['kick']]
        return -(y * torch.log(p) + (1 - y) * torch.log(1 - p))

    grid = torch.linspace(0, 1.5, 31).tolist()
    rows = []
    for s in seasons:
        train = [data[t][1] for t in seasons if t != s]
        tot = [sum(float(score(D, th).sum()) for D in train) / sum(D['M'] for D in train) for th in grid]
        th2 = grid[int(np.argmin(tot))]
        d, D = data[s]
        base, k1, k2 = score(D, 0.0), score(D, 1.0), score(D, th2)
        kb, kk1, kk2 = kick(D, 0.0), kick(D, 1.0), kick(D, th2)
        rows.append((s, th2, d['league'], base.cpu().numpy(), k1.cpu().numpy(), k2.cpu().numpy(),
                     float(kb.mean()), float(kk1.mean()), float(kk2.mean())))
    print('\nheld-out season: shipped / K1 / K2 (theta) primary log loss; kickoff log loss')
    for s, th, lg, b, a1, a2, kb, k1, k2 in rows:
        print(f'  {s}: {b.mean():.5f} / {a1.mean():.5f} / {a2.mean():.5f} (theta {th:.2f});  kickoff {kb:.5f} / {k1:.5f} / {k2:.5f}')
    # The live addendum's rule as live_eval.loso applies it: a season meets the bar when its mean is
    # at least 0.002 better with its 95% interval (resampling leagues) below zero; 6 of 8 to pass
    for name, j in (('K1', 4), ('K2', 5)):
        wins = 0
        for r in rows:
            dd = r[j] - r[3]; lo, hi = LE.league_interval(r[2], dd)
            ok = dd.mean() <= -0.002 and hi < 0; wins += ok
            print(f'  {name} {r[0]}: {dd.mean():+.5f} [{lo:+.5f}, {hi:+.5f}]{"  meets" if ok else ""}')
        print(f'{name}: meets the bar in {wins} of 8 seasons -> {"PASSES" if wins >= 6 else "fails"}')

if __name__ == '__main__':
    main()
