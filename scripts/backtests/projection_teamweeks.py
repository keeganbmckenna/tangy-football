"""Team-weeks against Sleeper's projections, from the crawl (exploratory, 2026-11-29)

One row per team-week, regular season, 2018-2025, every crawled league without IDP slots:

  resid_{QB,RB,WR,TE,K,DEF}  starters' points minus their pregame projections, by position, both
                             scored with the league's own settings (projected stat lines times its
                             scoring_settings)
  proj, pts                  the starters' projected and actual totals
  best_pts, best_proj        the lineup the projections recommended (best by projection from the
                             week's roster), at actual and projected points: start/sit calls
  nstart                     starters
  owner                      the manager (Sleeper user ID), for following managers across seasons

Per league (score_err): how well the league's settings applied to each starter's real stat line
reproduce the points Sleeper gave him (median absolute difference), so leagues whose scoring my
method can't reproduce can be left out. active: every team added 0.5+ players a week.

Writes cache/projection_teamweeks.parquet (git-ignored).

    python projection_teamweeks.py
"""
import glob, gzip, json, os
from collections import defaultdict
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = os.path.abspath(os.path.join(HERE, '..', '..', 'data', 'sleeper'))
LEAGUES = os.path.join(HERE, 'cache', 'leagues')
OUT = os.path.join(HERE, 'cache', 'projection_teamweeks.parquet')
POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
SLOTS = {'QB': {'QB'}, 'RB': {'RB'}, 'WR': {'WR'}, 'TE': {'TE'}, 'K': {'K'}, 'DEF': {'DEF'},
         'FLEX': {'RB', 'WR', 'TE'}, 'WRRB_FLEX': {'RB', 'WR'}, 'REC_FLEX': {'WR', 'TE'},
         'SUPER_FLEX': {'QB', 'RB', 'WR', 'TE'}}


def load(season, kind, week):
    p = os.path.join(ARCHIVE, str(season), kind, f'{week}.json.gz')
    return json.load(gzip.open(p)) if os.path.exists(p) else None


def scorer(sc):
    items = [(k, v) for k, v in sc.items() if isinstance(v, (int, float)) and v]
    return lambda s: sum(v * float(s.get(k) or 0) for k, v in items)


def best(ids, proj, pos, slots):
    """Best lineup by projection: the most restricted slots first, each takes the best player left"""
    pool = sorted((p for p in ids if pos.get(p) in POS), key=lambda p: -proj.get(p, 0))
    used = []
    for sl in sorted(slots, key=lambda s: len(SLOTS[s])):
        for p in pool:
            if p not in used and pos[p] in SLOTS[sl]:
                used.append(p)
                break
    return used


def main():
    rows = []
    # Positions from every archived players file (not every season has one); defenses are team codes
    pos = {}
    for p in sorted(glob.glob(f'{ARCHIVE}/*/players.json.gz')):
        pos.update({k: v.get('position') for k, v in json.load(gzip.open(p)).items()})
    for season in range(2018, 2026):
        for w in range(1, 19):
            for r in load(season, 'projections', w) or []:
                if r['player_id'] not in pos:
                    pos[r['player_id']] = 'DEF' if r['player_id'].isalpha() else (r.get('player') or {}).get('position')
        proj = {w: {r['player_id']: (r.get('stats') or {}) for r in (load(season, 'projections', w) or [])} for w in range(1, 19)}
        stats = {w: load(season, 'stats', w) or {} for w in range(1, 19)}
        for f in glob.glob(f'{LEAGUES}/{season}/*.json.gz'):
            try:
                d = json.load(gzip.open(f, 'rt'))
            except Exception:
                continue
            L = d['league']
            rp = L.get('roster_positions') or []
            if any(s not in SLOTS and s not in ('BN', 'IR', 'TAXI') for s in rp):
                continue  # IDP or slots we don't model
            slots = [s for s in rp if s in SLOTS]
            end = (L['settings'].get('playoff_week_start') or 15) - 1
            M = {int(w): m for w, m in d['matchups'].items()}
            if any(w not in M or not proj.get(w) for w in range(1, end + 1)):
                continue
            ros = {w: {m['roster_id']: set(m.get('players') or []) for m in M[w]} for w in range(1, end + 1)}
            adds = defaultdict(list)
            for w in range(2, end + 1):
                for r, s in ros[w].items():
                    adds[r].append(len(s - ros[w - 1].get(r, set())))
            active = bool(adds) and min(np.mean(v) for v in adds.values()) >= 0.5
            owner = {r['roster_id']: r.get('owner_id') for r in d['rosters']}
            score = scorer(L.get('scoring_settings') or {})
            errs, out = [], []
            for w in range(1, end + 1):
                pj = {}
                for m in M[w]:
                    st = [p for p in (m.get('starters') or []) if p and p != '0']
                    if not st:
                        continue
                    pts = m.get('players_points') or {}
                    for p in set(m.get('players') or []) | set(st):
                        if p not in pj:
                            pj[p] = score(proj[w].get(p, {}))
                    for p in st:
                        if p in stats[w] and p in pts:
                            errs.append(abs(score(stats[w][p]) - float(pts[p])))
                    rec = dict(league=L['league_id'], season=season, week=w, roster=m['roster_id'], owner=owner.get(m['roster_id']),
                               teams=len(M[w]), active=active, nstart=len(st),
                               proj=sum(pj[p] for p in st), pts=sum(float(pts.get(p) or 0) for p in st))
                    for ps in POS:
                        rec[f'resid_{ps}'] = sum(float(pts.get(p) or 0) - pj[p] for p in st if pos.get(p) == ps)
                    b = best(m.get('players') or [], pj, pos, slots)
                    rec['best_proj'] = sum(pj[p] for p in b)
                    rec['best_pts'] = sum(float(pts.get(p) or 0) for p in b)
                    out.append(rec)
            if not out:
                continue
            e = float(np.median(errs)) if errs else np.nan
            e90 = float(np.percentile(errs, 90)) if errs else np.nan
            for r in out:
                r['score_err'] = e
                r['score_err90'] = e90
            rows += out
        print(season, len(rows), 'team-weeks so far', flush=True)
    pd.DataFrame(rows).to_parquet(OUT)
    print(len(rows), '->', OUT)


if __name__ == '__main__':
    main()
