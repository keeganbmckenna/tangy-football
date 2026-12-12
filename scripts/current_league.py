"""The league's newest season on Sleeper, from any earlier one (the Python twin of web/lib/newestLeague.ts).

A renewed league gets a new ID whose previous_league_id points back; nothing points forward, so each
season's renewal is found among its managers' leagues for the next season, owners first. A renewal
counts once its draft has started (before that it's an empty 'pre_draft' shell). So a new season
needs no change here or in the site.

    python scripts/current_league.py            # league_id season
    python scripts/current_league.py season     # just the season

Standard library only (the archive workflow runs without the venv).
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = 'https://api.sleeper.app/v1'
# Any season of the league (as in web/lib/config.ts); LEAGUE_ID in the environment overrides it
ANCHOR = os.environ.get('LEAGUE_ID') or '1323741311471194112'


def _get(url: str):
    """Sleeper's answer; None for a 404; retries, then raises, on anything else"""
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'tangy-football'})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if attempt == 4:
                raise
        except Exception:
            if attempt == 4:
                raise
        time.sleep(2 ** attempt)


def renewal_of(league: dict) -> dict | None:
    """The league's renewal for the next season, if there is one (whatever its status)"""
    nxt = str(int(league['season']) + 1)
    users = _get(f"{API}/league/{league['league_id']}/users") or []
    for u in sorted(users, key=lambda u: not u.get('is_owner')):
        for other in _get(f"{API}/user/{u['user_id']}/leagues/nfl/{nxt}") or []:
            if other.get('previous_league_id') == league['league_id']:
                return other
    return None


def newest_league(anchor: str = ANCHOR) -> dict:
    """The newest season whose draft has started, following renewals forward from anchor"""
    league = _get(f'{API}/league/{anchor}')
    if league is None:
        raise SystemExit(f'No Sleeper league {anchor}')
    for _ in range(10):
        nxt = renewal_of(league)
        if not nxt or nxt.get('status') in (None, 'pre_draft'):
            break
        league = nxt
    return league


def newest_league_id(anchor: str = ANCHOR) -> str:
    return newest_league(anchor)['league_id']


def league_chain(anchor: str = ANCHOR) -> list[dict]:
    """Every Sleeper season of the league, newest first"""
    out, league = [], newest_league(anchor)
    while league:
        out.append(league)
        prev = league.get('previous_league_id')
        league = _get(f'{API}/league/{prev}') if prev and prev != '0' else None
    return out


if __name__ == '__main__':
    league = newest_league()
    print(league['season'] if sys.argv[1:] == ['season'] else f"{league['league_id']} {league['season']}")
