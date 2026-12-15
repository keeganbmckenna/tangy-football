"""Test 11 (PREREGISTRATION_2026.md, addendum 2026-12-15): the playoffs' strength model.

Once the regular season is over, the site's title and last-place odds use the week-14 strength
weights (fittedWeights clamps: lineup 0.84, ppg 0.28, tau 0), fitted to predict one game, for
playoff games up to three weeks out. Here, at the start of each playoff week (e = end + 1, end + 2,
end + 3), on crawled active 12-team leagues 2018-2025, this league excluded, every season held out:

  S       shipped: lineup 0.8389, ppg 0.2786, tau 0
  S+tau   shipped means, tau = rankTau(e) (the Power Rankings' tau, measured over the playoffs)
  F1      weights fitted at each e on the playoff weeks' scores; tau the residual excess
  F2      F1 with weights per e and weeks ahead

Seeds from the final regular-season standings under our rules; the champion and last place
rebuilt from the real playoff-week points (as title_odds.py). Primary: title Brier pooled over the
three snapshots; the bar is 0.35% of the shipped model's Brier, interval resampling league-seasons
excluding zero, better in 5+ of 8 held-out seasons.

    nice -n 19 python playoff_horizon.py [--sims 20000]
"""
import argparse, gzip, json, math, os, pickle
from collections import defaultdict
import numpy as np
import leagues_fit as LF
import rank_odds as R

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache', 'playoff_horizon.pkl')
SHIPPED = (0.8389, 0.2786)
RANK_TAU = (8979.28, 100.0)  # web/lib/analyze/strengthModel.json rankTau: tau^2 = a / (week + b)
NAMES = ['S', 'S+tau', 'F1', 'F2']


def active_leagues():
    z = np.load(os.path.join(HERE, 'cache', 'active_leagues.npz'), allow_pickle=True)
    return sorted({(str(l), int(s)) for l, s in zip(z['league'], z['season'])})


def bracket(order, pts, higher):
    """Our 6-team bracket on order[..., :6] (seeds 1-6): 4 v 5 and 3 v 6, then 1 and 2 host, then
    the final. pts: three rounds of scores, each (..., 12). Returns the team that comes out on top
    (higher score advancing) or, for the toilet bowl, the one that keeps losing."""
    def play(r, a, c):
        sa = np.take_along_axis(pts[r], a, -1); sc = np.take_along_axis(pts[r], c, -1)
        return np.where(sa > sc if higher else sa < sc, a, c)
    s = [order[..., i:i + 1] for i in range(6)]
    x, y = play(0, s[3], s[4]), play(0, s[2], s[5])
    return play(2, play(1, s[0], x), play(1, s[1], y))[..., 0]


def league(lid, season):
    f = os.path.join(HERE, 'cache', 'leagues', str(season), f'{lid}.json.gz')
    if not os.path.exists(f) or lid in LF.OURS: return []
    d = json.load(gzip.open(f, 'rt')); L = d['league']; M = {int(w): m for w, m in d['matchups'].items()}
    end = (L['settings'].get('playoff_week_start') or 15) - 1
    if any(w not in M for w in range(1, end + 4)): return []
    ids = sorted(m['roster_id'] for m in M[1])
    if len(ids) != 12: return []
    ix = {r: i for i, r in enumerate(ids)}
    pts = {w: {m['roster_id']: m.get('points') for m in M[w]} for w in range(1, end + 4)}
    if any(pts[w].get(r) is None for w in range(1, end + 4) for r in ids): return []
    games = {}
    for w in range(1, end + 1):
        by = defaultdict(list)
        for m in M[w]:
            if m.get('matchup_id') is not None: by[m['matchup_id']].append(ix[m['roster_id']])
        games[w] = [tuple(v) for v in by.values() if len(v) == 2]
    W, PF = np.zeros(12), np.zeros(12)
    for w in range(1, end + 1):
        for a, c in games[w]:
            pa, pc = pts[w][ids[a]], pts[w][ids[c]]
            W[a] += 1 if pa > pc else 0.5 if pa == pc else 0; W[c] += 1 if pc > pa else 0.5 if pa == pc else 0
        PF += [pts[w][r] for r in ids]
    key = W + PF / (PF.max() + 1)
    div = R.schedule_divisions(dict(ids=ids, games=games, end=end))
    if div[0] >= 0:
        for k in range(3):
            top = np.flatnonzero(div == k)[np.argmax(key[div == k])]; key[top] += 1000
    best, worst = np.argsort(-key, kind='stable'), np.argsort(key, kind='stable')
    reg = np.array([[pts[w][r] for r in ids] for w in range(1, end + 1)])  # (end, 12)
    ppg = reg.mean(0); lg = reg.mean()
    sd = max(math.sqrt(((reg - ppg) ** 2).sum() / (12 * (end - 1))), 15)
    po = np.array([[pts[end + k][r] for r in ids] for k in (1, 2, 3)])  # (3, 12)
    ppr = L['scoring_settings'].get('rec'); slots = L['roster_positions']
    out = []
    for e in (end + 1, end + 2, end + 3):
        try:
            vals = LF.table(str(season), e, ppr)
        except FileNotFoundError:
            return []
        rosters = {m['roster_id']: (m.get('players') or []) for m in M[e]}
        lineup = np.array([np.mean([LF.lineup(rosters.get(r, []), vals, slots, w, 0) for w in range(e, end + 4)]) for r in ids])
        X = np.column_stack([lineup - lineup.mean(), ppg - ppg.mean()])
        out.append(dict(league=lid, season=season, e=e, r0=e - end - 1, X=X, po=po, best=best, worst=worst, lg=lg, sd=sd))
    return out


def build():
    if os.path.exists(CACHE): return pickle.load(open(CACHE, 'rb'))
    rows = []
    for i, (lid, s) in enumerate(active_leagues()):
        rows += league(lid, s)
        if i % 200 == 0: print(f'  {i} league-seasons read, {len(rows)} snapshots', flush=True)
    pickle.dump(rows, open(CACHE, 'wb'))
    return rows


def targets(r):
    """Centered playoff-week scores still to come: (weeks ahead h, X row, y) for team-weeks scoring > 0"""
    out = []
    for k in range(r['r0'], 3):
        s = r['po'][k]; on = s > 0
        if on.sum() < 2: continue
        y = s - s[on].mean()
        for i in np.flatnonzero(on): out.append((k - r['r0'] + 1, r['X'][i], y[i]))
    return out


def fit(rows, per_h):
    """OLS weights (no intercept) per weeks ahead (per_h) or pooled, and tau from the residual excess"""
    T = [t for r in rows for t in targets(r)]
    hs = sorted({h for h, _, _ in T}) if per_h else [0]
    b = {}
    for h in hs:
        sel = [(x, y) for hh, x, y in T if per_h is False or hh == h]
        X = np.array([x for x, _ in sel]); y = np.array([y for _, y in sel])
        b[h], *_ = np.linalg.lstsq(X, y, rcond=None)
    ex = []
    for r in rows:
        res, cnt = np.zeros(12), np.zeros(12)
        for k in range(r['r0'], 3):
            s = r['po'][k]; on = s > 0
            if on.sum() < 2: continue
            w = b[k - r['r0'] + 1] if per_h else b[0]
            res[on] += (s - s[on].mean())[on] - (r['X'] @ w)[on]; cnt[on] += 1
        m = cnt > 0
        ex.append(np.mean((res[m] / cnt[m]) ** 2 - r['sd'] ** 2 / cnt[m]))
    return b, math.sqrt(max(np.mean(ex), 0.0))


def odds(r, means, tau, sims, rng):
    """Title and last-place odds (12,) each, means (3, 12) per playoff round; rounds before r0 are played"""
    team = rng.standard_normal((sims, 12)) * tau
    rounds = [np.broadcast_to(r['po'][k], (sims, 12)) if k < r['r0'] else r['lg'] + means[k] + team + r['sd'] * rng.standard_normal((sims, 12))
              for k in range(3)]
    best = np.broadcast_to(r['best'], (sims, 12)); worst = np.broadcast_to(r['worst'], (sims, 12))
    c = np.bincount(bracket(best, rounds, True), minlength=12) / sims
    l = np.bincount(bracket(worst, rounds, False), minlength=12) / sims
    return c, l


def interval(df, n=4000, seed=0):
    """Mean of per-league-season differences and its 95% interval resampling league-seasons"""
    g = df.groupby(['league', 'season'])['d'].mean().to_numpy()
    rng = np.random.default_rng(seed); bs = rng.choice(g, (n, len(g))).mean(1)
    return g.mean(), np.percentile(bs, 2.5), np.percentile(bs, 97.5)


def main():
    import pandas as pd
    ap = argparse.ArgumentParser(); ap.add_argument('--sims', type=int, default=20000); a = ap.parse_args()
    rows = build()
    seasons = sorted({r['season'] for r in rows})
    print(f'{len(rows)} snapshots, {len({(r["league"], r["season"]) for r in rows})} active 12-team league-seasons, seasons {seasons}', flush=True)
    rng = np.random.default_rng(0)
    recs, fits = [], {}
    for s in seasons:
        train = [r for r in rows if r['season'] != s]
        for e0 in (0, 1, 2):
            tr = [r for r in train if r['r0'] == e0]
            fits[(s, e0)] = (fit(tr, False), fit(tr, True))
    for r in rows:
        (b1, t1), (b2, t2) = fits[(r['season'], r['r0'])]
        e_site = 15 + r['r0']  # the site's snapshot week in a league like ours
        shipped = np.repeat((r['X'] @ np.array(SHIPPED))[None], 3, 0)
        f1 = np.repeat((r['X'] @ b1[0])[None], 3, 0)
        f2 = np.stack([r['X'] @ b2.get(max(k - r['r0'] + 1, 1), b2[min(b2)]) for k in range(3)])
        models = [(shipped, 0.0), (shipped, math.sqrt(RANK_TAU[0] / (e_site + RANK_TAU[1]))), (f1, t1), (f2, t2)]
        champ = bracket(r['best'][None], [r['po'][k][None] for k in range(3)], True)[0]
        last = bracket(r['worst'][None], [r['po'][k][None] for k in range(3)], False)[0]
        yc, yl = np.eye(12)[champ], np.eye(12)[last]
        seed = rng.integers(1 << 31)
        for m, (mean, tau) in enumerate(models):
            c, l = odds(r, mean, tau, a.sims, np.random.default_rng(seed))  # common random numbers across models
            recs.append(dict(league=r['league'], season=r['season'], r0=r['r0'], model=NAMES[m],
                             title=((c - yc) ** 2).mean(), last=((l - yl) ** 2).mean(),
                             logloss=-math.log(max(c[champ], 1 / a.sims))))
    df = pd.DataFrame(recs)
    print('\nfitted weights (lineup, ppg) and tau, 2025 held out:')
    for e0 in (0, 1, 2):
        (b1, t1), (b2, t2) = fits[(2025, e0)]
        print(f'  e = end+{e0 + 1}: F1 {np.round(b1[0], 3)} tau {t1:.2f}; F2 ' + ', '.join(f'h{h} {np.round(v, 3)}' for h, v in sorted(b2.items())) + f' tau {t2:.2f}')
    print('\nmean scores (title Brier / last Brier / title log loss):')
    for sel, label in ((None, 'all three'), (0, 'e = end+1'), (1, 'e = end+2'), (2, 'e = end+3')):
        d = df if sel is None else df[df.r0 == sel]
        print(f'  {label:10s} ' + '  '.join(f'{m}: {d[d.model == m].title.mean():.5f} / {d[d.model == m]["last"].mean():.5f} / {d[d.model == m].logloss.mean():.4f}' for m in NAMES))
    base = df[df.model == 'S']
    print('\nvs S (shipped): mean difference [95% interval], seasons better of 8, bar = 0.35% of S')
    for m in NAMES[1:]:
        for metric in ('title', 'last', 'logloss'):
            for sel, label in ((None, 'all'), (0, 'end+1'), (1, 'end+2'), (2, 'end+3')):
                x = df[df.model == m].reset_index(drop=True); y = base.reset_index(drop=True)
                if sel is not None: keep = (y.r0 == sel).to_numpy(); x, y = x[keep], y[keep]
                dd = y[['league', 'season']].copy(); dd['d'] = x[metric].to_numpy() - y[metric].to_numpy()
                mm, lo, hi = interval(dd)
                per = dd.groupby('season')['d'].mean()
                bar = 0.0035 * y[metric].mean()
                ok = metric != 'logloss' and sel is None and mm <= -bar and hi < 0 and (per < 0).sum() >= 5
                print(f'  {m:6s} {metric:8s} {label:6s}: {mm:+.6f} [{lo:+.6f}, {hi:+.6f}]  better in {(per < 0).sum()} of {len(per)}'
                      f'  (bar {bar:.6f}){"  PASSES" if ok else ""}')


if __name__ == '__main__':
    main()
