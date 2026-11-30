"""Do fantasy teams keep beating (or missing) their projections? (exploratory, 2026-11-29)

Reads cache/projection_teamweeks.parquet (projection_teamweeks.py): each team-week's starters'
points minus their pregame Sleeper projections, both scored with the league's own settings,
demeaned by league and week so what every team shares cancels. Active leagues (every team added
0.5+ players a week), 8-14 teams, regular season, 2018-2025.

Leagues are split by whether the league's settings applied to real stat lines reproduce the points
Sleeper gave (score_err: median absolute difference per starter under 0.05 points, 90th
percentile under 0.5): in the others, part of each "miss" is my scoring, not the projection.

  1. Odd weeks vs even weeks, same team and season: how much of a season's spread repeats
     (split-half r, stepped up to the whole season), by season, by position.
  2. Weeks 1-7 vs weeks 8 on: what an early miss says about the rest of the season.
  3. Same manager, next season.

Intervals are 95%, bootstrapped by league.

    python team_vs_projection.py
"""
import os
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']


def boot(groups, fn, n=500, seed=0):
    """fn(index array) on the data, then on leagues resampled with replacement"""
    rng = np.random.default_rng(seed)
    keys = list(groups)
    est = fn(np.concatenate([groups[k] for k in keys]))
    bs = [fn(np.concatenate([groups[k] for k in rng.choice(keys, len(keys))])) for _ in range(n)]
    return est, np.nanpercentile(bs, 2.5), np.nanpercentile(bs, 97.5)


def halves(d, col, a, b):
    """Per team-season mean of col over weeks where a / b holds"""
    x = d[a].groupby('team')[col].agg(['mean', 'count']).rename(columns={'mean': 'a', 'count': 'na'})
    y = d[b].groupby('team')[col].agg(['mean', 'count']).rename(columns={'mean': 'b', 'count': 'nb'})
    t = x.join(y, how='inner')
    t['league'] = t.index.str.split('|').str[0]
    t['season'] = t.index.str.split('|').str[1].astype(int)
    return t[(t.na >= 5) & (t.nb >= 5)]


def report(d, label):
    print(f'\n=== {label}: {d.league.nunique()} leagues, {d.team.nunique()} team-seasons, {len(d)} team-weeks')
    sd = d.resid.std()
    print(f'weekly miss sd {sd:.1f}; season-average spread from noise alone (13 weeks) {sd / np.sqrt(13):.2f};'
          f' actual team-season sd {d.groupby("team").resid.mean().std():.2f}')
    for col in ['resid'] + [f'resid_{p}' for p in POS]:
        if d[col].abs().sum() == 0:
            continue
        t = halves(d, col, d.week % 2 == 1, d.week % 2 == 0)
        g = {k: v.values for k, v in t.reset_index().groupby('league').groups.items()}
        tv = t.reset_index()
        r, lo, hi = boot(g, lambda i: np.corrcoef(tv.a.values[i], tv.b.values[i])[0, 1])
        cov = np.cov(t.a, t.b)[0, 1]
        by = [np.corrcoef(t.a[t.season == s], t.b[t.season == s])[0, 1] for s in range(2018, 2026) if (t.season == s).sum() > 50]
        print(f'  {col:10} weekly sd {d[col].std():5.1f}  odd-even r {r:+.3f} [{lo:+.3f}, {hi:+.3f}]'
              f'  real share of a season {max(2 * r / (1 + r), 0):4.0%}  true sd {np.sqrt(max(cov, 0)):.2f}/wk'
              f'  by season ' + ' '.join(f'{v:+.2f}' for v in by))
    t = halves(d, 'resid', d.week <= 7, d.week >= 8)
    tv = t.reset_index()
    g = {k: v.values for k, v in tv.groupby('league').groups.items()}
    b, lo, hi = boot(g, lambda i: np.polyfit(tv.a.values[i], tv.b.values[i], 1)[0])
    q = np.percentile(t.a, [20, 80])
    print(f'  weeks 8+ per point of weeks 1-7: {b:+.3f} [{lo:+.3f}, {hi:+.3f}]; bottom fifth {t.a[t.a <= q[0]].mean():+.1f}'
          f' then {t.b[t.a <= q[0]].mean():+.1f}; top fifth {t.a[t.a >= q[1]].mean():+.1f} then {t.b[t.a >= q[1]].mean():+.1f}')


def main():
    d = pd.read_parquet(os.path.join(HERE, 'cache', 'projection_teamweeks.parquet'))
    d = d[d.active & d.teams.between(8, 14)].copy()
    d['team'] = d.league + '|' + d.season.astype(str) + '|' + d.roster.astype(str)
    raw = d[['resid_' + p for p in POS]].sum(axis=1)
    print('mean miss per starter-week by position and season (before demeaning; K and DEF only where projected):')
    for p in POS:
        print(f'  {p:3} ' + ' '.join(f'{d[d.season == s]["resid_" + p].mean():+6.2f}' for s in range(2018, 2026)))
    d['resid'] = raw
    for c in ['resid'] + ['resid_' + p for p in POS]:
        d[c] = d[c] - d.groupby(['league', 'week'])[c].transform('mean')
    ok = (d.score_err < 0.05) & (d.score_err90 < 0.5)
    print(f'\nleagues whose scoring my method reproduces: {d[ok].league.nunique()} of {d.league.nunique()}')
    report(d[ok], 'verified scoring')
    report(d[~ok], 'scoring not reproduced')
    # Same manager, next season
    v = d[ok]
    s = v.groupby(['owner', 'season']).resid.mean().reset_index()
    s = s.merge(s.assign(season=s.season - 1), on=['owner', 'season'], suffixes=('', '_next'))
    print(f'\nsame manager, next season (verified leagues, {len(s)} pairs): r = {np.corrcoef(s.resid, s.resid_next)[0, 1]:+.3f}')


if __name__ == '__main__':
    main()
