"""Do some managers beat Sleeper's start/sit picks? (exploratory, 2026-11-29)

Reads cache/projection_teamweeks.parquet. Each team-week: the points its starters scored minus
the points of the lineup Sleeper's projections recommended from the same roster (best by
projection, scored at what everyone actually scored). Positive: the manager's own calls beat the
projections. Active leagues, 8-14 teams, regular season, 2018-2025. Builds on manager_decisions.py
(2026-11-17: start/sit persists 0.11 season to season, as a share of all-play strength).

  1. How much managers deviate, and what deviating gains or costs per projected point given up.
  2. Is it a trait? Odd vs even weeks within a season, and the same manager next season.
  3. Are there managers who reliably beat the projections? Shrunk (empirical Bayes) estimates of
     each manager's career gain, and how many are confidently above zero.

Intervals are 95%, bootstrapped by league (or by manager for 3).

    python startsit_vs_projection.py
"""
import os
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    d = pd.read_parquet(os.path.join(HERE, 'cache', 'projection_teamweeks.parquet'))
    d = d[d.active & d.teams.between(8, 14)].copy()
    # Lineups the projections couldn't fill (a slot the method can't model) or empty slots aside
    d = d[(d.best_proj > 0) & (d.proj > 0)]
    d['gain'] = d.pts - d.best_pts
    d['given'] = d.best_proj - d.proj  # projected points given up by the manager's own calls
    d['team'] = d.league + '|' + d.season.astype(str) + '|' + d.roster.astype(str)
    print(f'{d.league.nunique()} leagues, {d.team.nunique()} team-seasons, {len(d)} team-weeks')
    dev = d.given > 0.05
    print(f'\n1. weeks a manager started someone other than the projections\' pick: {dev.mean():.0%};'
          f' projected points given up when he did: median {d.given[dev].median():.1f}, mean {d.given[dev].mean():.1f}')
    print(f'   points vs the projections\' lineup: all weeks {d.gain.mean():+.2f}; weeks with a deviation {d.gain[dev].mean():+.2f}')
    bands = pd.cut(d.given[dev], [0.05, 1, 2, 4, 8, 99])
    t = d[dev].groupby(bands, observed=True).agg(n=('gain', 'size'), given=('given', 'mean'), gain=('gain', 'mean'))
    t['kept'] = 1 + t.gain / t.given  # share of the projected gap the manager's pick got back (1 = broke even)
    print('   by projected points given up:\n' + t.round(2).to_string())
    by = d.groupby('season').apply(lambda x: x.gain.mean(), include_groups=False)
    print('   by season: ' + ' '.join(f'{s} {v:+.2f}' for s, v in by.items()))

    # 2. Trait or luck
    a = d[d.week % 2 == 1].groupby('team').gain.mean(); b = d[d.week % 2 == 0].groupby('team').gain.mean()
    t = pd.concat([a.rename('a'), b.rename('b')], axis=1).dropna()
    t['league'] = t.index.str.split('|').str[0]
    g = t.groupby('league').indices; keys = list(g); rng = np.random.default_rng(0)
    r = np.corrcoef(t.a, t.b)[0, 1]
    bs = [np.corrcoef(t.a.values[i], t.b.values[i])[0, 1] for i in (np.concatenate([g[k] for k in rng.choice(keys, len(keys))]) for _ in range(300))]
    print(f'\n2. odd vs even weeks r {r:+.3f} [{np.percentile(bs, 2.5):+.3f}, {np.percentile(bs, 97.5):+.3f}]: real share of a season\'s spread {max(2 * r / (1 + r), 0):.0%};'
          f' true sd {np.sqrt(max(np.cov(t.a, t.b)[0, 1], 0)):.2f} points a week (noise sd of a season {d.gain.std() / np.sqrt(13):.2f})')
    s = d[d.owner.notna()].groupby(['owner', 'season']).agg(gain=('gain', 'mean'), n=('gain', 'size')).reset_index()
    s = s.merge(s.assign(season=s.season - 1), on=['owner', 'season'], suffixes=('', '_next'))
    print(f'   same manager, next season ({len(s)} pairs): r {np.corrcoef(s.gain, s.gain_next)[0, 1]:+.3f}')

    # 3. Managers who reliably beat the projections: empirical Bayes on career means
    m = d[d.owner.notna()].groupby('owner').gain.agg(['mean', 'size', 'var'])
    m = m[m['size'] >= 26]  # two seasons or more
    noise = d.gain.var()
    se2 = noise / m['size']
    tau2 = max(m['mean'].var() - se2.mean(), 0)
    grand = m['mean'].mean()
    shrink = tau2 / (tau2 + se2)
    post = grand + shrink * (m['mean'] - grand)
    post_sd = np.sqrt(shrink * se2)
    print(f'\n3. {len(m)} managers with 26+ weeks: true spread of career start/sit gain sd {np.sqrt(tau2):.2f} a week (mean {grand:+.2f});'
          f' confidently above 0 (posterior 97.5% above): {(post - 1.96 * post_sd > 0).sum()} ({(post - 1.96 * post_sd > 0).mean():.1%});'
          f' best shrunk estimate {post.max():+.2f}, 99th percentile {post.quantile(0.99):+.2f}, 1st {post.quantile(0.01):+.2f}')


if __name__ == '__main__':
    main()
