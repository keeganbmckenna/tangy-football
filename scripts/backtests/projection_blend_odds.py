"""Does averaging our own projections with Sleeper's improve pregame win odds? (exploratory, 2026-12-16)

Follows projection_correction_odds.py: every regular-season matchup in the active crawled leagues
(every team added 0.5+ players a week, 8-14 teams), 2019-2025 (2018 only trains ffbrains' model).
A team's pregame number is its starters' projections, scored with the league's own settings, with
Questionable starters at 90% (the Live tab's rule). The win odds are a probit on the gap (no
intercept), fitted on the other seasons.

Our projections are ffbrains/research/projections/stat_model.py's, held out by season, for QB/RB/WR/TE
starters who played (Sleeper's archive is saved after the week, so starters who sat are at 0 in every
model). Kickers, defenses and players without one keep Sleeper's.

  site            Sleeper's projections (Q at 90%)
  recalibrated    + Sleeper's full-PPR projection recalibrated per position (a + b x proj, other seasons), as a PPR delta
  blend (points)  + (our stats-then-points + recalibrated Sleeper) / 2 minus Sleeper, as a full-PPR delta
  blend (stats)   each projected stat the average of ours and Sleeper's, scored with the league's settings
  ours + Sleeper  + our direct-points model given Sleeper's stat line, as a full-PPR delta

Brier and log loss per game; differences against the site with 95% intervals bootstrapped by league,
and the seasons won out of 7.

    python projection_blend_odds.py
"""
import glob, gzip, json, os, sys
import numpy as np
import pandas as pd
from scipy.stats import norm

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = os.path.abspath(os.path.join(HERE, '..', '..', 'data', 'sleeper'))
LEAGUES = os.path.join(HERE, 'cache', 'leagues')
FFBRAINS = os.environ.get('FFBRAINS_DIR', os.path.abspath(os.path.join(HERE, '..', '..', '..', 'ffbrains')))
PROJ = os.path.join(FFBRAINS, 'research', 'projections')
OUT = os.path.join(HERE, 'cache', 'projection_blend_odds.parquet')
STATS = ['pass_att', 'pass_cmp', 'pass_yd', 'pass_td', 'pass_int', 'rush_att', 'rush_yd', 'rush_td',
         'rec_tgt', 'rec', 'rec_yd', 'rec_td', 'fum_lost']  # Sleeper's own keys (two_pt is ours, left to Sleeper)
GAPS = ['site', 'recalibrated', 'blend (points)', 'blend (stats)', 'ours + Sleeper']


def load(season, kind, week):
    p = os.path.join(ARCHIVE, str(season), kind, f'{week}.json.gz')
    return json.load(gzip.open(p)) if os.path.exists(p) else None


def scorer(sc):
    items = [(k, v) for k, v in sc.items() if isinstance(v, (int, float)) and v]
    return lambda s: sum(v * float(s.get(k) or 0) for k, v in items)


def ours():
    sys.path.insert(0, PROJ)
    from stat_eval import calibrate
    p = calibrate(pd.read_parquet(os.path.join(PROJ, 'cache', 'preds.parquet')))
    p['blend'] = (p.own + p.sleeper_cal) / 2
    out = {}
    for r in p.itertuples():
        out[(int(r.season), int(r.week), r.player)] = (
            r.sleeper_cal - r.p_ppr, r.blend - r.p_ppr, r.stk_direct - r.p_ppr,
            {s: getattr(r, 'own_' + s) for s in STATS})
    return out


def build():
    mine = ours()
    tags = pd.read_parquet(os.path.join(PROJ, 'cache', 'corrections.parquet'))
    q = {(int(r.season), int(r.week), r.player) for r in tags.itertuples() if str(r.tag).startswith('Q')}
    rows = []
    for season in range(2019, 2026):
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
                    tot = np.zeros(len(GAPS))
                    for p in (m.get('starters') or []):
                        if not p or p == '0':
                            continue
                        s = proj[w].get(p, {})
                        base = score(s)
                        o = mine.get((season, w, p))
                        if o:
                            st = dict(s)
                            for k, v in o[3].items():
                                st[k] = (float(s.get(k) or 0) + v) / 2
                            v = np.array([base, base + o[0], base + o[1], score(st), base + o[2]])
                        else:
                            v = np.full(len(GAPS), base)
                        tot += v * (0.9 if (season, w, p) in q else 1.0)
                    by.setdefault(m['matchup_id'], []).append(np.append(tot, float(m.get('points') or 0)))
                for pair in by.values():
                    if len(pair) == 2:
                        rows.append((L['league_id'], season, w, *(pair[0] - pair[1])))
        print(season, len(rows), 'games', flush=True)
    df = pd.DataFrame(rows, columns=['league', 'season', 'week', *GAPS, 'margin'])
    df.to_parquet(OUT)
    return df


def probit(x, y):
    from scipy.optimize import minimize_scalar
    f = lambda b: -np.mean(y * norm.logcdf(b * x) + (1 - y) * norm.logcdf(-b * x))
    return minimize_scalar(f, bounds=(0.001, 0.5), method='bounded').x


def main():
    d = pd.read_parquet(OUT) if os.path.exists(OUT) else build()
    d = d[d.margin != 0].reset_index(drop=True)
    y = (d.margin > 0).astype(float).values
    seasons = sorted(d.season.unique())
    print(f'{len(d)} games, {d.league.nunique()} leagues; gap sd {d.site.std():.1f}; '
          + ', '.join(f'{k} moves it by sd {(d[k] - d.site).std():.2f}' for k in GAPS[1:]))
    P = {k: np.zeros(len(d)) for k in GAPS}
    for s in seasons:
        tr = (d.season != s).values
        for k in GAPS:
            x = d[k].values
            P[k][~tr] = norm.cdf(probit(x[tr], y[tr]) * x[~tr])
    br = {k: (p - y) ** 2 for k, p in P.items()}
    ll = {k: -(y * np.log(p) + (1 - y) * np.log(1 - p)) for k, p in P.items()}
    for k in GAPS:
        print(f'{k:16} Brier {br[k].mean():.5f}  log loss {ll[k].mean():.5f}')
    rng = np.random.default_rng(0)
    groups = d.groupby('league').indices
    keys = list(groups)
    draws = [np.concatenate([groups[x] for x in rng.choice(keys, len(keys))]) for _ in range(500)]
    pairs = [(k, 'site') for k in GAPS[1:]] + [('blend (points)', 'recalibrated'), ('blend (stats)', 'blend (points)')]
    for k, base in pairs:
        for name, m in (('Brier', br), ('log loss', ll)):
            diff = m[k] - m[base]
            bs = [diff[i].mean() for i in draws]
            by = [diff[(d.season == s).values].mean() for s in seasons]
            print(f'{k} minus {base}, {name}: {diff.mean():+.5f} [{np.percentile(bs, 2.5):+.5f}, {np.percentile(bs, 97.5):+.5f}],'
                  f' better in {sum(v < 0 for v in by)}/{len(seasons)}: ' + ' '.join(f'{v:+.5f}' for v in by))


if __name__ == '__main__':
    main()
