"""Should underdogs start riskier lineups? (exploratory, 2026-12-16; rule set before the run)

A team's chance to win is about Phi(projected margin / sd of the margin). Two lineups with the same
projection aren't equal: an underdog wants a wider spread (a QB with his own WR, players facing the
opponent's starters' defenses, positions that swing more), a favorite a narrower one. This replays
every regular-season team-week of the active crawled leagues (every team 0.5+ adds a week, 8-14
teams), 2018-2025, with two lineups from the same roster, each against the opponent's actual starters:

  best projection   the lineup with the most projected points (Sleeper, the league's PPR; exact assignment)
  best odds         from there, single swaps (a bench player into a slot he's eligible for) while they raise
                    projected margin / sd; sd from the margin's variance with each player's variance
                    a + b x projection by position and correlations by position pair for players on the
                    same NFL team or facing each other (live_correlation.py's model, fitted on the other seasons)

Each lineup's actual score is its starters' real points in the league's scoring (bench players' points
are on record), so the comparison uses what actually happened. Sleeper's archived projections were saved
after the week (players who sat are at 0), the same for both lineups. Leagues with IDP slots are left out.

Rule (set before the run): a Lineup Assistant hint is worth building only if best odds wins more often
than best projection, 95% interval resampling leagues excluding 0, in at least 5 of 8 seasons, and by at
least 0.5 percentage points in the team-weeks where the two lineups differ.

    python lineup_variance.py            (LIMIT=20: a trial on 20 leagues a season, not saved)

Result (2026-12-16): fails. 330,594 team-weeks; lineups differ in 4.9%, where the swap moves the spread
-0.2% (underdogs +1.5%) for 0.15 projected points. Where they differ, best odds wins 0.52 percentage
points less often [-0.94, -0.11] (1 of 8 seasons); underdogs -0.44 [-1.12, +0.24]. The projection points
given up are real; the modeled spread gain doesn't show up.
"""
import glob, gzip, json, os
from multiprocessing import Pool
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from scipy.optimize import linear_sum_assignment
from scipy.stats import norm
from live_correlation import fit_params

HERE = os.path.dirname(os.path.abspath(__file__))
LEAGUES = os.path.join(HERE, 'cache', 'leagues')
PAIRS = os.path.join(HERE, 'cache', 'lineup_variance_pairs.parquet')
OUT = os.path.join(HERE, 'cache', 'lineup_variance.parquet')
POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
ELIG = {'QB': {'QB'}, 'RB': {'RB'}, 'WR': {'WR'}, 'TE': {'TE'}, 'K': {'K'}, 'DEF': {'DEF'},
        'FLEX': {'RB', 'WR', 'TE'}, 'WRRB_FLEX': {'RB', 'WR'}, 'REC_FLEX': {'WR', 'TE'}, 'SUPER_FLEX': {'QB', 'RB', 'WR', 'TE'}}
WORKERS = 6


def league_pairs(f):
    try:
        d = json.load(gzip.open(f, 'rt'))
    except Exception:
        return []
    L = d['league']
    end = (L['settings'].get('playoff_week_start') or 15) - 1
    M = {int(w): m for w, m in d['matchups'].items()}
    if any(w not in M for w in range(1, end + 1)) or not 8 <= len(M[1]) <= 14:
        return []
    ros = {w: {m['roster_id']: set(m.get('players') or []) for m in M[w]} for w in range(1, end + 1)}
    adds = {}
    for w in range(2, end + 1):
        for r, s in ros[w].items():
            adds.setdefault(r, []).append(len(s - ros[w - 1].get(r, set())))
    if not adds or min(np.mean(v) for v in adds.values()) < 0.5:
        return []
    out = []
    for w in range(1, end + 1):
        by = {}
        for m in M[w]:
            if m.get('matchup_id') is not None:
                by.setdefault(m['matchup_id'], []).append(m['roster_id'])
        out += [(int(L['league_id']), w, a, b) for a, b in (p for p in by.values() if len(p) == 2)]
    return out


def pairs():
    if os.path.exists(PAIRS):
        return pd.read_parquet(PAIRS)
    files = sorted(glob.glob(f'{LEAGUES}/20*/*.json.gz'))
    with Pool(WORKERS) as pool:
        rows = [r for part in pool.imap_unordered(league_pairs, files, chunksize=20) for r in part]
    p = pd.DataFrame(rows, columns=['league_id', 'week', 'a', 'b'])
    p = pd.concat([p, p.rename(columns={'a': 'b', 'b': 'a'})], ignore_index=True)  # one row per team-week
    p.to_parquet(PAIRS)
    return p


def load(leagues):
    t = pq.read_table(os.path.join(HERE, 'cache', 'player_weeks.parquet'),
                      columns=['season', 'league_id', 'roster_id', 'week', 'player_id', 'started', 'slot', 'position', 'nfl_team', 'opp', 'proj', 'points', 'playoff'],
                      filters=[('playoff', '=', False)]).to_pandas()
    t = t[t['league_id'].isin(leagues)]
    for c in ('position', 'nfl_team', 'opp', 'player_id', 'slot'):
        t[c] = t[c].astype(str)
    t['proj'] = t['proj'].fillna(0.0)
    t['points'] = t['points'].fillna(0.0)
    t['res'] = t['points'] - t['proj']
    bad = t.loc[t['started'] & ~t['slot'].isin(list(ELIG)), 'league_id'].unique()  # IDP or unknown slots
    return t[~t['league_id'].isin(bad)].reset_index(drop=True)


def cov_matrix(pos, team, opp, sd, rho):
    n = len(pos)
    C = np.diag(sd ** 2)
    for i in range(n):
        for j in range(i + 1, n):
            if team[i] == team[j]:
                r = rho.get(('same', pos[i], pos[j]), rho.get(('same', pos[j], pos[i]), 0.0))
            elif opp[i] == team[j]:
                r = rho.get(('opp', pos[i], pos[j]), rho.get(('opp', pos[j], pos[i]), 0.0))
            else:
                continue
            C[i, j] = C[j, i] = r * sd[i] * sd[j]
    return C


def team_week(args):
    """(best-projection lineup, best-odds lineup) for one team-week: mean, sd, actual points, players changed"""
    own, oppo, var, rho = args
    own = own[own['position'].isin(POS)]
    oppo = oppo[oppo['position'].isin(POS)]
    slots = [s for s in own.loc[own['started'], 'slot']]
    if not slots or len(oppo) == 0:
        return None
    pos = own['position'].values
    proj = own['proj'].values
    n, k = len(own), len(slots)
    # exact best projection: players x slots assignment, ineligible pairs forbidden, empty slots allowed
    cost = np.full((n + k, k), 0.0)
    for j, s in enumerate(slots):
        cost[:n, j] = np.where([p in ELIG[s] for p in pos], -proj, 1e6)
    r, c = linear_sum_assignment(cost)
    assign = np.full(k, -1)
    for i, j in zip(r, c):
        if i < n and cost[i, j] < 1e5:
            assign[j] = i
    allp = pd.concat([own, oppo])
    ap = allp['position'].values
    sd = np.sqrt(np.array([var[p][0] + var[p][1] * x for p, x in zip(ap, allp['proj'].values)]))
    C = cov_matrix(ap, allp['nfl_team'].values, allp['opp'].values, sd, rho)
    m_opp = oppo['proj'].sum()

    def score(a):
        x = np.zeros(n + len(oppo))
        x[n:] = -1
        x[[i for i in a if i >= 0]] = 1
        mu = proj[[i for i in a if i >= 0]].sum() - m_opp
        return mu / np.sqrt(x @ C @ x), mu, np.sqrt(x @ C @ x)

    best = assign.copy()
    z, mu0, sd0 = score(best)
    z0 = z
    for _ in range(6):
        cand = None
        used = set(best)
        for j, s in enumerate(slots):
            for i in range(n):
                if i in used or pos[i] not in ELIG[s]:
                    continue
                a = best.copy(); a[j] = i
                zi = score(a)[0]
                if zi > z + 1e-9 and (cand is None or zi > cand[0]):
                    cand = (zi, a)
        if cand is None:
            break
        z, best = cand
    _, mu1, sd1 = score(best)
    pts = own['points'].values
    act0 = pts[[i for i in assign if i >= 0]].sum()
    act1 = pts[[i for i in best if i >= 0]].sum()
    changed = len(set(assign) - set(best))
    return mu0, sd0, act0, mu1, sd1, act1, changed, oppo['points'].sum()


_VR = {}


def _init(var, rho):
    _VR['v'], _VR['r'] = var, rho


def league_weeks(args):
    lg, pr = args
    groups = {k: g for k, g in lg.groupby(['week', 'roster_id'])}
    out = []
    for w, a, b in pr:
        own, oppo = groups.get((w, a)), groups.get((w, b))
        if own is None or oppo is None:
            continue
        v = team_week((own, oppo[oppo['started']], _VR['v'], _VR['r']))
        if v is not None:
            out.append((int(lg['league_id'].iat[0]), w, a, *v))
    return out


def run_season(t, P, s, limit=None):
    var, rho = fit_params(t[(t['season'] != s) & t['started'] & t['position'].isin(POS)])
    te = t[t['season'] == s]
    pg = {k: list(zip(g['week'], g['a'], g['b'])) for k, g in P[P['league_id'].isin(te['league_id'].unique())].groupby('league_id')}
    jobs = [(g, pg[k]) for k, g in te.groupby('league_id') if k in pg][:limit]
    with Pool(WORKERS, initializer=_init, initargs=(var, rho)) as pool:
        rows = [r for part in pool.imap_unordered(league_weeks, jobs, chunksize=4) for r in part]
    return pd.DataFrame([(s, *r) for r in rows], columns=['season', 'league_id', 'week', 'roster', 'mu0', 'sd0', 'act0', 'mu1', 'sd1', 'act1', 'changed', 'opp_pts'])


def main():
    if os.path.exists(OUT):
        d = pd.read_parquet(OUT)
    else:
        P = pairs()
        t = load(set(P['league_id']))
        print(f'{len(P):,} team-weeks in {P.league_id.nunique():,} active league-seasons; {len(t):,} player rows', flush=True)
        parts = []
        limit = int(os.environ['LIMIT']) if os.environ.get('LIMIT') else None
        for s in sorted(t['season'].unique()):
            parts.append(run_season(t, P, s, limit))
            x = parts[-1]
            print(f'  {s}: {len(x):,} team-weeks, lineups differ in {(x.changed > 0).mean():.1%}', flush=True)
        d = pd.concat(parts, ignore_index=True)
        if not limit:
            d.to_parquet(OUT)
    win = lambda a: (a > d['opp_pts']).astype(float) + 0.5 * (a == d['opp_pts'])
    d['w0'], d['w1'] = win(d['act0']), win(d['act1'])
    seasons = sorted(d['season'].unique())
    # the model's scale: probit on z for the best-projection lineups, fitted on all seasons (reporting only)
    from scipy.optimize import minimize_scalar
    z0 = d['mu0'] / d['sd0']
    kfit = minimize_scalar(lambda k: -np.mean(d['w0'] * norm.logcdf(k * z0) + (1 - d['w0']) * norm.logcdf(-k * z0)), bounds=(0.2, 2), method='bounded').x
    d['p0'] = norm.cdf(kfit * z0)
    d['p1'] = norm.cdf(kfit * d['mu1'] / d['sd1'])
    ch = d['changed'] > 0
    print(f'{len(d):,} team-weeks, {d.league_id.nunique():,} leagues; lineups differ in {ch.mean():.1%} '
          f'(mean {d.changed[ch].mean():.2f} players); probit scale on z {kfit:.2f}')
    print(f'where they differ: projection {(d.mu1 - d.mu0)[ch].mean():+.2f} pts, sd {(d.sd1 - d.sd0)[ch].mean():+.2f} '
          f'({(d.sd1 / d.sd0 - 1)[ch].mean():+.1%}), predicted win chance {(d.p1 - d.p0)[ch].mean() * 100:+.2f} pts')
    rng = np.random.default_rng(0)
    lg = d['league_id'].astype(str) + '-' + d['season'].astype(str)
    for label, sel in (('all team-weeks', np.ones(len(d), bool)), ('lineups differ', ch.values),
                       ('differ, underdog (p0 < 0.4)', (ch & (d.p0 < 0.4)).values),
                       ('differ, close (0.4-0.6)', (ch & d.p0.between(0.4, 0.6)).values),
                       ('differ, favourite (p0 > 0.6)', (ch & (d.p0 > 0.6)).values)):
        x = d[sel]
        diff = (x.w1 - x.w0).values
        g = pd.Series(diff).groupby(lg[sel].values).agg(['sum', 'count'])
        s_, c_ = g['sum'].values, g['count'].values
        idx = rng.integers(0, len(g), (2000, len(g)))
        bs = s_[idx].sum(1) / c_[idx].sum(1)
        by = [diff[(x.season == y).values].mean() for y in seasons]
        print(f'{label:30} {sel.sum():9,}  win rate {x.w0.mean():.4f} -> {x.w1.mean():.4f}: {diff.mean() * 100:+.3f} pts '
              f'[{np.percentile(bs, 2.5) * 100:+.3f}, {np.percentile(bs, 97.5) * 100:+.3f}], better in {sum(v > 0 for v in by)}/{len(seasons)}; '
              f'predicted {(x.p1 - x.p0).mean() * 100:+.3f}; by season ' + ' '.join(f'{v * 100:+.2f}' for v in by))


if __name__ == '__main__':
    main()
