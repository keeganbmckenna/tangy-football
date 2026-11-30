"""Does correcting Sleeper's projections improve pregame win odds? (exploratory, 2026-11-29)

Every regular-season matchup in the active crawled leagues (every team added 0.5+ players a week,
8-14 teams), 2018-2025. A team's pregame number is its starters' projections, scored with the
league's own settings. The win odds are a normal curve on the gap (the Live tab's pregame form).

  raw projections            Sleeper's projections
  site (Q at 90%)            Questionable starters at 90% (the Live tab's pregame rule)
  raw + full correction      plus ffbrains/research/projections/corrections.py's held-out correction
                             for each QB/RB/WR/TE starter (game context, injury report, coming back,
                             QB form, high projections running high; fitted in full PPR on the
                             other seasons), in place of the 90% rule
  site + context correction  the site's rule plus the correction without the injury report

Each model is a probit on its gaps (no intercept), fitted on the other seasons.

Brier and log loss per game; differences with 95% intervals bootstrapped by league, and the
seasons won out of 8. The playoff odds average each team's lineup over the remaining weeks, so a
one-week correction can't move them much: that's estimated at the end.

    python projection_correction_odds.py
"""
import glob, gzip, json, os
import numpy as np
import pandas as pd
from scipy.stats import norm

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = os.path.abspath(os.path.join(HERE, '..', '..', 'data', 'sleeper'))
LEAGUES = os.path.join(HERE, 'cache', 'leagues')
FFBRAINS = os.environ.get('FFBRAINS_DIR', os.path.abspath(os.path.join(HERE, '..', '..', '..', 'ffbrains')))
CORR = os.path.join(FFBRAINS, 'research', 'projections', 'cache', 'corrections.parquet')
OUT = os.path.join(HERE, 'cache', 'projection_correction_odds.parquet')


def load(season, kind, week):
    p = os.path.join(ARCHIVE, str(season), kind, f'{week}.json.gz')
    return json.load(gzip.open(p)) if os.path.exists(p) else None


def scorer(sc):
    items = [(k, v) for k, v in sc.items() if isinstance(v, (int, float)) and v]
    return lambda s: sum(v * float(s.get(k) or 0) for k, v in items)


def build():
    c = pd.read_parquet(CORR)
    delta = {(int(r.season), int(r.week), r.player): (r.delta, r.delta_ctx, str(r.tag).startswith('Q')) for r in c.itertuples()}
    none = (0.0, 0.0, False)
    rows = []
    for season in range(2018, 2026):
        proj = {w: {r['player_id']: (r.get('stats') or {}) for r in (load(season, 'projections', w) or [])} for w in range(1, 19)}
        for f in glob.glob(f'{LEAGUES}/{season}/*.json.gz'):
            try:
                d = json.load(gzip.open(f, 'rt'))
            except Exception:
                continue
            L = d['league']
            end = (L['settings'].get('playoff_week_start') or 15) - 1
            M = {int(w): m for w, m in d['matchups'].items()}
            if any(w not in M or not proj.get(w) for w in range(1, end + 1)):
                continue
            if not 8 <= len(M[1]) <= 14:
                continue
            ros = {w: {m['roster_id']: set(m.get('players') or []) for m in M[w]} for w in range(1, end + 1)}
            adds = {}
            for w in range(2, end + 1):
                for r, s in ros[w].items():
                    adds.setdefault(r, []).append(len(s - ros[w - 1].get(r, set())))
            if not adds or min(np.mean(v) for v in adds.values()) < 0.5:
                continue
            score = scorer(L.get('scoring_settings') or {})
            for w in range(1, end + 1):
                by = {}
                for m in M[w]:
                    if m.get('matchup_id') is None:
                        continue
                    st = [p for p in (m.get('starters') or []) if p and p != '0']
                    pr = {p: score(proj[w].get(p, {})) for p in st}
                    dl = {p: delta.get((season, w, p), none) for p in st}
                    by.setdefault(m['matchup_id'], []).append(np.array([
                        sum(pr.values()),
                        sum(pr[p] * (0.9 if dl[p][2] else 1.0) for p in st),  # the Live tab: Questionable at 90%
                        sum(dl[p][0] for p in st),
                        sum(dl[p][1] for p in st),
                        float(m.get('points') or 0)]))
                for pair in by.values():
                    if len(pair) == 2:
                        x = pair[0] - pair[1]
                        rows.append((L['league_id'], season, w, *x))
        print(season, len(rows), 'games', flush=True)
    df = pd.DataFrame(rows, columns=['league', 'season', 'week', 'gap', 'gap_site', 'dgap', 'dgap_ctx', 'margin'])
    df.to_parquet(OUT)
    return df


def probit(X, y):
    """Probit coefficients (no intercept: the gaps are symmetric), by maximum likelihood"""
    from scipy.optimize import minimize
    f = lambda b: -np.mean(y * norm.logcdf(X @ b) + (1 - y) * norm.logcdf(-(X @ b)))
    return minimize(f, np.full(X.shape[1], 0.03), method='BFGS').x


MODELS = {
    'raw projections': ['gap'],
    'site (Q at 90%)': ['gap_site'],
    'raw + full correction': ['gap', 'dgap'],
    'site + context correction': ['gap_site', 'dgap_ctx'],
}


def main():
    d = pd.read_parquet(OUT) if os.path.exists(OUT) else build()
    d = d[d.margin != 0].reset_index(drop=True)
    y = (d.margin > 0).astype(float).values
    print(f'{len(d)} games, {d.league.nunique()} leagues; full correction moves the gap by sd {d.dgap.std():.2f}, context only {d.dgap_ctx.std():.2f} (gap sd {d.gap.std():.1f})')
    P = {k: np.zeros(len(d)) for k in MODELS}
    for s in sorted(d.season.unique()):
        tr = (d.season != s).values
        line = []
        for k, cols in MODELS.items():
            X = d[cols].values
            b = probit(X[tr], y[tr])
            P[k][~tr] = norm.cdf(X[~tr] @ b)
            line.append(f'{k}: ' + ', '.join(f'{v:.4f}' for v in b))
        print(f'  {s}: ' + ' | '.join(line))
    br = {k: (p - y) ** 2 for k, p in P.items()}
    ll = {k: -(y * np.log(p) + (1 - y) * np.log(1 - p)) for k, p in P.items()}
    for k in P:
        print(f'{k:26} Brier {br[k].mean():.5f}  log loss {ll[k].mean():.5f}')
    rng = np.random.default_rng(0)
    groups = d.groupby('league').indices
    keys = list(groups)
    draws = [np.concatenate([groups[x] for x in rng.choice(keys, len(keys))]) for _ in range(500)]
    for k, base in (('site (Q at 90%)', 'raw projections'), ('raw + full correction', 'site (Q at 90%)'), ('site + context correction', 'site (Q at 90%)')):
        for name, m in (('Brier', br), ('log loss', ll)):
            diff = m[k] - m[base]
            bs = [diff[i].mean() for i in draws]
            by = [diff[(d.season == s).values].mean() for s in sorted(d.season.unique())]
            print(f'{k} minus {base}, {name}: {diff.mean():+.5f} [{np.percentile(bs, 2.5):+.5f}, {np.percentile(bs, 97.5):+.5f}],'
                  f' better in {sum(v < 0 for v in by)}/8: ' + ' '.join(f'{v:+.5f}' for v in by))
    big = np.abs(d.dgap_ctx.values) >= 3
    print(f'games where the context correction moves the gap 3+ points ({big.mean():.0%}): Brier {(br["site + context correction"] - br["site (Q at 90%)"])[big].mean():+.5f}')


if __name__ == '__main__':
    main()
