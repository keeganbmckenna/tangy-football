"""Luck beyond the schedule: injuries and players beating or missing their projections (exploratory).

The Luck card counts schedule luck only: real wins against the play-all wins a team's scores
deserved. The owner asked for the part that isn't the manager's fault either: a star hurt in
week 1, players busting. Each team's regular season is split, in wins, into

  healthy roster  expected wins of the best projected lineup with every player who missed a
                  game put back at his healthy projection (the last week he played, else the
                  first week after): the roster the manager built
  injuries        what the missed games cost: the best projected lineup with each missed game
                  filled from waivers (the 2nd-best free agent at his position that week, never
                  more than him), minus healthy. A star's cost is what he's worth above a waiver
                  pickup, so a quarterback (easy to replace) doesn't count more than he should
  lineup calls    the starters' projections against that lineup (the manager's: start/sit, and
                  a hole left unfilled when a waiver pickup would have covered it)
  boom/bust       play-all wins from the real scores against the starters' expected wins
  schedule        real wins against play-all wins (the Luck card's number)

  real wins = healthy roster + injuries + lineup calls + boom/bust + schedule   (exactly)

Expected wins: each week, the chance of outscoring each other team, Phi((x_i - x_j) / (sd*sqrt2)),
averaged over the other teams (play-all with a coin flip instead of a certainty). x is the
projection as it is (a shrink toward the league average, x = m + b (P - m), b about 0.73,
was tried: it tilts boom/bust further toward strong teams). sd, the spread of a score around
its projection, is fitted on the other seasons (leave one season out). The other teams stay at their starters' projections throughout, so each part is
the team's own.

A missed game: rostered, not a bye, didn't play (gp), and he has a healthy projection. Its cause
isn't known for IR players (they're off the weekly report); the share on the NFL injury report
is printed. Kickers and defenses don't miss games.

Checks, on the active 12-team leagues (playoff_horizon.active_leagues), regular season:
  1. the parts add up to real wins
  2. the size of each part (sd in wins)
  3. does it carry over? each part's correlation between the first and second half of a season
     (luck shouldn't; the healthy roster and lineup calls should), league-clustered 95% intervals
  4. boom/bust against projected strength, raw and shrunk (luck shouldn't lean either way)
  5. which predicts second-half wins best: first-half record, play-all wins, or healthy roster

    nice -n 19 python luck_parts.py [--workers 12]
"""
import argparse, gzip, json, math, os, sys, time
from collections import defaultdict
from multiprocessing import Pool
import numpy as np
import pandas as pd
import playoff_horizon as PH

HERE = os.path.dirname(os.path.abspath(__file__))
PW = os.path.join(HERE, 'cache', 'player_weeks.parquet')
OUT = os.path.join(HERE, 'cache', 'luck_parts_v2.pkl')
ARCHIVE = os.path.join(HERE, '..', '..', 'data', 'sleeper')
# The free agent a manager could have added: the Nth best unrostered player at the position that
# week (the best may be taken by someone else first); 2, with 1 and 3 as checks
REPLACEMENT_RANKS = (1, 2, 3)
ELIGIBLE = {'QB': {'QB'}, 'RB': {'RB'}, 'WR': {'WR'}, 'TE': {'TE'}, 'K': {'K'}, 'DEF': {'DEF'},
            'FLEX': {'RB', 'WR', 'TE'}, 'WRRB_FLEX': {'RB', 'WR'}, 'REC_FLEX': {'WR', 'TE'},
            'SUPER_FLEX': {'QB', 'RB', 'WR', 'TE'}}
PARTS = ['healthy', 'injuries', 'lineup', 'boom', 'schedule']


def best(pool, slots):
    """Best lineup's total by projection: the narrowest slots first, each its best eligible player"""
    pool = sorted(pool, reverse=True)
    used, tot = set(), 0.0
    for s in sorted(slots, key=lambda s: len(ELIGIBLE[s])):
        for pts, pid, pos in pool:
            if pid not in used and pos in ELIGIBLE[s]:
                used.add(pid); tot += pts; break
    return tot


_PROJ = {}


def week_projections(season, w):
    """Every player's projection that week from the archive: player_id -> (position, half PPR, full PPR)"""
    key = (season, w)
    if key not in _PROJ:
        f = os.path.join(ARCHIVE, str(season), 'projections', f'{w}.json.gz')
        rows = json.load(gzip.open(f, 'rt')) if os.path.exists(f) else []
        _PROJ[key] = {r['player_id']: ((r.get('player') or {}).get('position'), (r.get('stats') or {}).get('pts_half_ppr') or 0.0,
                                       (r.get('stats') or {}).get('pts_ppr') or 0.0) for r in rows}
    return _PROJ[key]


def replacement(season, w, rostered, full):
    """Each position's free-agent replacement levels that week (REPLACEMENT_RANKS)"""
    by = defaultdict(list)
    for pid, (pos, half, ppr) in week_projections(season, w).items():
        if pid not in rostered and pos in ELIGIBLE: by[pos].append(ppr if full else half)
    out = {}
    for pos, v in by.items():
        v.sort(reverse=True)
        out[pos] = {k: (v[k - 1] if len(v) >= k else 0.0) for k in REPLACEMENT_RANKS}
    return out


def season_rows(args):
    """One league-season's team-weeks: real points, starters' projection, best projected lineup,
    healthy best lineup, and the missed games' report statuses"""
    lid, season, df = args
    f = os.path.join(HERE, 'cache', 'leagues', str(season), f'{lid}.json.gz')
    L = json.load(gzip.open(f, 'rt'))['league']
    slots = [s for s in L.get('roster_positions') or [] if s not in ('BN', 'IR', 'TAXI')]
    if not slots or any(s not in ELIGIBLE for s in slots): return None
    end = (L['settings'].get('playoff_week_start') or 15) - 1
    df = df[df.week <= end]
    full = float(df.ppr.iloc[0]) >= 0.75 if len(df) else False
    rostered = {w: set(g.player_id) for w, g in df.groupby('week')}
    repl = {w: replacement(season, w, rostered[w], full) for w in rostered}
    # Healthy projection: each player's projections in the weeks he played
    played = df[df.played & (df.proj > 0) & ~df.bye]
    seen = defaultdict(list)
    for pid, w, p in played[['player_id', 'week', 'proj']].drop_duplicates(['player_id', 'week']).itertuples(index=False):
        seen[pid].append((w, p))
    for v in seen.values(): v.sort()

    def healthy(pid, w):
        v = seen.get(pid)
        if not v: return None
        before = [p for x, p in v if x < w]
        if before: return before[-1]
        return next(p for x, p in v if x > w) if any(x > w for x, _ in v) else None

    out = []
    statuses = defaultdict(int)
    for (rid, w), g in df.groupby(['roster_id', 'week']):
        proj = g.proj.fillna(0).to_numpy()
        pool = [(float(p), pid, pos) for p, pid, pos in zip(proj, g.player_id, g.position) if pos in ELIGIBLE]
        restored = []
        # A missed game's hole filled from waivers: the replacement-level free agent (no more than him)
        floors = {k: [] for k in REPLACEMENT_RANKS}
        for p, pid, pos, pl, bye, inj in zip(proj, g.player_id, g.position, g.played, g.bye, g.injury):
            h = None if (pl or bye or pos in ('K', 'DEF')) else healthy(pid, w)
            if h is None:
                restored.append((float(p), pid, pos))
                for k in REPLACEMENT_RANKS: floors[k].append((float(p), pid, pos))
                continue
            restored.append((float(h), pid, pos))
            r = repl[w].get(pos, {})
            for k in REPLACEMENT_RANKS: floors[k].append((max(float(p), min(float(h), r.get(k, 0.0))), pid, pos))
            statuses[inj if isinstance(inj, str) else 'unknown'] += 1
        el = lambda xs: [x for x in xs if x[2] in ELIGIBLE]
        out.append((rid, w, float(g.points[g.started].sum()), float(proj[g.started.to_numpy()].sum()),
                    best(pool, slots), best(el(restored), slots), *[best(el(floors[k]), slots) for k in REPLACEMENT_RANKS]))
    return lid, season, end, out, dict(statuses)


def collect(workers):
    if os.path.exists(OUT): return pd.read_pickle(OUT)
    keep = set(PH.active_leagues())
    cols = ['season', 'league_id', 'roster_id', 'week', 'playoff', 'ppr', 'started', 'player_id', 'points', 'position', 'proj', 'played', 'bye', 'injury']
    d = pd.read_parquet(PW, columns=cols, filters=[('league_id', 'in', sorted({l for l, _ in keep})), ('playoff', '==', False)])
    d['season'] = d.season.astype(int)
    d = d[(d.league_id.astype(str) + ':' + d.season.astype(str)).isin({f'{l}:{s}' for l, s in keep})]
    jobs = [(lid, s, g) for (lid, s), g in d.groupby(['league_id', 'season'])]
    print(f'{len(jobs)} active league-seasons', flush=True)
    rows, statuses = [], defaultdict(int)
    with Pool(workers) as pool:
        for r in pool.imap_unordered(season_rows, jobs, chunksize=4):
            if not r: continue
            lid, season, end, out, st = r
            for k, v in st.items(): statuses[k] += v
            rows += [(str(lid), season, end) + x for x in out]
    t = pd.DataFrame(rows, columns=['league', 'season', 'end', 'roster', 'week', 'actual', 'started', 'best', 'healthy'] + [f'floor{k}' for k in REPLACEMENT_RANKS])
    t.attrs['statuses'] = dict(statuses)
    t.to_pickle(OUT)
    return t


from scipy.special import ndtr as Phi


def fit(t, shrink=False):
    """Spread sd (and with shrink, b) from team-weeks: actual - m = b (started - m) + noise; b = 1
    unless shrink: the shrink tilts boom/bust toward strong teams (check 4), the raw projections less"""
    m_a = t.groupby(['league', 'season', 'week']).actual.transform('mean')
    m_p = t.groupby(['league', 'season', 'week']).started.transform('mean')
    x, y = (t.started - m_p).to_numpy(), (t.actual - m_a).to_numpy()
    b = (x * y).sum() / (x * x).sum() if shrink else 1.0
    return b, float(np.std(y - b * x))


def expected(x_i, others, sd):
    """Expected play-all share for a score x_i against the other teams' x"""
    return float(Phi((x_i - others) / (sd * math.sqrt(2))).mean())


def parts(t, b, sd, floor='floor2'):
    """Each team-season's five parts, plus its first- and second-half versions"""
    res = []
    for (lg, s), g in t.groupby(['league', 'season']):
        weeks = sorted(g.week.unique()); teams = sorted(g.roster.unique())
        if len(teams) != 12: continue
        G = g.set_index(['week', 'roster'])
        if len(G) != len(weeks) * len(teams): continue
        A = np.array([[G.actual[(w, r)] for r in teams] for w in weeks])
        S = np.array([[G.started[(w, r)] for r in teams] for w in weeks])
        B = np.array([[G[floor][(w, r)] for r in teams] for w in weeks])
        H = np.array([[G.healthy[(w, r)] for r in teams] for w in weeks])
        m = S.mean(1, keepdims=True)
        sh = lambda P: m + b * (P - m)
        xs, xb, xh = sh(S), sh(B), sh(H)
        n = len(teams)
        # Real results from the league's own pairings aren't in the table: real wins via the
        # schedule part are taken from the league file
        for i, r in enumerate(teams):
            o = [j for j in range(n) if j != i]
            per = []
            for k in range(len(weeks)):
                ap = ((A[k, i] > A[k, o]).sum() + 0.5 * (A[k, i] == A[k, o]).sum()) / (n - 1)
                es = expected(xs[k, i], xs[k, o], sd); eb = expected(xb[k, i], xs[k, o], sd); eh = expected(xh[k, i], xs[k, o], sd)
                per.append((eh, eb - eh, es - eb, ap - es))
            res.append((lg, s, r, weeks, np.array(per)))
    return res


def real_wins(lg, s, weeks):
    f = os.path.join(HERE, 'cache', 'leagues', str(s), f'{lg}.json.gz')
    M = {int(w): m for w, m in json.load(gzip.open(f, 'rt'))['matchups'].items()}
    out = defaultdict(lambda: np.zeros(len(weeks)))
    for k, w in enumerate(weeks):
        by = defaultdict(list)
        for x in M[w]: by[x.get('matchup_id')].append(x)
        for mid, pair in by.items():
            if mid is None or len(pair) != 2: continue
            a, c = pair
            pa, pc = a.get('points') or 0, c.get('points') or 0
            out[a['roster_id']][k] = 1 if pa > pc else 0.5 if pa == pc else 0
            out[c['roster_id']][k] = 1 if pc > pa else 0.5 if pa == pc else 0
    return out


def clustered_corr(df, a, b, reps=1000, seed=7):
    rng = np.random.default_rng(seed)
    groups = [g for _, g in df.groupby('league')]
    est = np.corrcoef(df[a], df[b])[0, 1]
    boots = []
    for _ in range(reps):
        pick = pd.concat([groups[i] for i in rng.integers(0, len(groups), len(groups))])
        boots.append(np.corrcoef(pick[a], pick[b])[0, 1])
    lo, hi = np.percentile(boots, [2.5, 97.5])
    return est, lo, hi


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workers', type=int, default=max(1, (os.cpu_count() or 4) - 2))
    args = ap.parse_args()
    t0 = time.time()
    t = collect(args.workers)
    print(f'{len(t)} team-weeks; missed games by NFL injury report status: {t.attrs.get("statuses")}', flush=True)
    seasons = sorted(t.season.unique())
    rows = []
    for s in seasons:
        b, sd = fit(t[t.season != s])
        print(f'  {s}: spread sd {sd:.1f} (fitted on the other seasons)', flush=True)
        for lg, ss, r, weeks, per in parts(t[t.season == s], b, sd):
            rw = real_wins(lg, ss, weeks)[r]
            sched = rw - per[:, 0:4].sum(1) - 0  # real - (healthy + injuries + lineup + boom) per week
            full = np.column_stack([per, sched])
            h = len(weeks) // 2
            rows.append(dict(league=lg, season=ss, roster=r, real=rw.sum(),
                             **{p: full[:, i].sum() for i, p in enumerate(PARTS)},
                             **{f'{p}_1': full[:h, i].sum() for i, p in enumerate(PARTS)},
                             **{f'{p}_2': full[h:, i].sum() for i, p in enumerate(PARTS)},
                             real_1=rw[:h].sum(), real_2=rw[h:].sum(), weeks=len(weeks)))
    R = pd.DataFrame(rows)
    R.to_pickle(os.path.join(HERE, 'cache', 'luck_parts_teams.pkl'))
    print(f'\n{len(R)} team-seasons in {R.league.nunique()} leagues, {len(seasons)} seasons ({time.time() - t0:.0f}s)')
    print('1. parts add up to real wins: max gap', float((R[PARTS].sum(1) - R.real).abs().max()))
    print('\n2. size (sd in wins over a season):')
    for p in PARTS: print(f'   {p:9} mean {R[p].mean():+.2f}  sd {R[p].std():.2f}')
    print(f'   total luck (injuries + boom/bust + schedule) sd {(R.injuries + R.boom + R.schedule).std():.2f}')
    print('\n2b. the injury part with other waiver floors (mean / sd in wins):')
    for col in ['best', 'floor1', 'floor3']:
        alt = []
        for s in seasons:
            _, sd = fit(t[t.season != s])
            alt += [per[:, 1].sum() for *_, per in parts(t[t.season == s], 1.0, sd, floor=col)]
        label = 'no floor (bench only)' if col == 'best' else f'free agent #{col[-1]}'
        print(f'   {label:22} {np.mean(alt):+.2f} / {np.std(alt):.2f}')
    print('\n3. carries over? first-half vs second-half correlation, league-clustered 95% interval:')
    for p in PARTS:
        e, lo, hi = clustered_corr(R, f'{p}_1', f'{p}_2')
        print(f'   {p:9} {e:+.3f}  [{lo:+.3f}, {hi:+.3f}]')
    print('\n4. boom/bust against projected strength (healthy roster):')
    e, lo, hi = clustered_corr(R, 'boom', 'healthy')
    print(f'   raw projections (used): {e:+.3f} [{lo:+.3f}, {hi:+.3f}]')
    alt = []
    for s in seasons:
        b, sd = fit(t[t.season != s], shrink=True)
        alt += [dict(league=lg, boom=per[:, 3].sum(), healthy=per[:, 0].sum()) for lg, _, _, _, per in parts(t[t.season == s], b, sd)]
    e, lo, hi = clustered_corr(pd.DataFrame(alt), 'boom', 'healthy')
    print(f'   shrunk toward the league average: {e:+.3f} [{lo:+.3f}, {hi:+.3f}]')
    print('\n5. predicting second-half wins (correlation):')
    R['allplay_1'] = R.real_1 - R.schedule_1
    for c in ['real_1', 'allplay_1', 'healthy_1']:
        e, lo, hi = clustered_corr(R, c, 'real_2')
        print(f'   first-half {c:10} {e:+.3f} [{lo:+.3f}, {hi:+.3f}]')
    print('\nby season (sd of each part):')
    print(R.groupby('season')[PARTS].std().round(2).to_string())


if __name__ == '__main__':
    main()
