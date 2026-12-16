"""Does a learned correction to Sleeper's projections improve pregame win odds? (exploratory, 2026-12-16)

Follows projection_blend_odds.py (same matchups, 2019-2025, active crawled leagues, Q at 90%, probit on the gap
fitted on the other seasons), with ffbrains' second round of projection models, all held out by season:

  site          Sleeper's projections
  skill         QB/RB/WR/TE starters who played: the corrected stat line (research/projections/v2_model.py, each stat
                boosted from Sleeper's projected stat), scored with the league's own settings
  K and DEF     kickers and defenses: Sleeper's points plus kdef.py's stat-by-stat correction (each scored stat a line on
                Sleeper's projection of it and the Vegas totals), added in standard-scoring points
  all           both

Brier and log loss per game; differences against the site with 95% intervals bootstrapped by NFL week (season and
week): every league that week is scored on the same players, so leagues aren't independent draws for a projection change
(resampling leagues, as projection_blend_odds.py did, gives intervals that are too narrow).

    python projection_v2_odds.py            (WALK=1: the walk-forward fits, 2021-2025; SKILL=file: other skill fits)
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
WALK = os.environ.get('WALK') == '1'  # the walk-forward fits (2021-2025, each season from earlier ones only)
SKILL = os.environ.get('SKILL')  # another skill-position prediction file in ffbrains' cache, e.g. preds2e_stats_walk.parquet (with ESPN)
OUT = os.path.join(HERE, 'cache', f'projection_v2_odds_{SKILL.split(".")[0]}.parquet' if SKILL else 'projection_v2_odds_walk.parquet' if WALK else 'projection_v2_odds.parquet')
STATS = ['pass_att', 'pass_cmp', 'pass_yd', 'pass_td', 'pass_int', 'rush_att', 'rush_yd', 'rush_td',
         'rec_tgt', 'rec', 'rec_yd', 'rec_td', 'fum_lost']  # Sleeper's own keys (two_pt is ours, left to Sleeper)
GAPS = ['site', 'skill', 'K and DEF', 'all']


def load(season, kind, week):
    p = os.path.join(ARCHIVE, str(season), kind, f'{week}.json.gz')
    return json.load(gzip.open(p)) if os.path.exists(p) else None


def scorer(sc):
    items = [(k, v) for k, v in sc.items() if isinstance(v, (int, float)) and v]
    return lambda s: sum(v * float(s.get(k) or 0) for k, v in items)


def ours():
    p = pd.read_parquet(os.path.join(PROJ, 'cache', SKILL or ('preds2_stats_walk.parquet' if WALK else 'preds2_stats.parquet')))
    skill = {(int(r.season), int(r.week), r.player): {s: getattr(r, 'v2_' + s) for s in STATS} for r in p.itertuples()}
    k = pd.read_parquet(os.path.join(PROJ, 'cache', 'kdef_walk.parquet' if WALK else 'kdef_preds.parquet'))
    k = k[k.stats.notna()]
    kdef = {(int(r.season), int(r.week), r.player): r.stats - r.p_pts for r in k.itertuples()}
    return skill, kdef


def build():
    skill, kdef = ours()
    tags = pd.read_parquet(os.path.join(PROJ, 'cache', 'corrections.parquet'))
    q = {(int(r.season), int(r.week), r.player) for r in tags.itertuples() if str(r.tag).startswith('Q')}
    rows = []
    for season in range(2021 if WALK else 2019, 2026):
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
                        key = (season, w, p)
                        v = np.full(len(GAPS), base)
                        if key in skill:
                            v[1] = v[3] = score({**s, **skill[key]})
                        elif key in kdef:
                            v[2] = v[3] = base + kdef[key]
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
    groups = d.groupby(['season', 'week']).indices
    keys = list(groups)
    draws = [np.concatenate([groups[keys[i]] for i in rng.integers(0, len(keys), len(keys))]) for _ in range(500)]
    pairs = [(k, 'site') for k in GAPS[1:]]
    for k, base in pairs:
        for name, m in (('Brier', br), ('log loss', ll)):
            diff = m[k] - m[base]
            bs = [diff[i].mean() for i in draws]
            by = [diff[(d.season == s).values].mean() for s in seasons]
            print(f'{k} minus {base}, {name}: {diff.mean():+.5f} [{np.percentile(bs, 2.5):+.5f}, {np.percentile(bs, 97.5):+.5f}],'
                  f' better in {sum(v < 0 for v in by)}/{len(seasons)}: ' + ' '.join(f'{v:+.5f}' for v in by))


if __name__ == '__main__':
    main()
