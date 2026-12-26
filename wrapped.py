"""Works out everyone's Thicket Wrapped from what PostHog counted, and saves it with the logins. See CLAUDE.md, "Wrapped".

Run on the server: sudo python3 wrapped.py YEAR"""
import json, sqlite3, sys, urllib.request
from collections import Counter
from contextlib import closing
from datetime import date, timedelta
from getpass import getpass

import accounts

DB = '/var/lib/thicket-feedback/accounts.db'
API = 'https://us.posthog.com/api/projects/845188/query/'
LEAST = 60  # seconds; less than this in a day is only flipping past
# shortcut: days and hours are in the PostHog project's time zone, so split this by viewer if someone ever watches from another one
QUERY = """SELECT toString(toDate(timestamp)), toHour(timestamp), properties.show, properties.title, sum(toFloat(properties.seconds))
FROM events WHERE event = 'watch' AND person_id IN (SELECT person_id FROM events WHERE distinct_id = {login})
AND timestamp >= {start} AND timestamp < {end} GROUP BY 1, 2, 3, 4 LIMIT 50000"""  # a login's ID in PostHog is its ID here


def watched(key, login, year):
    ask = {'query': {'kind': 'HogQLQuery', 'query': QUERY, 'values': {'login': login, 'start': f'{year}-01-01', 'end': f'{year + 1}-01-01'}}}
    q = urllib.request.Request(API, json.dumps(ask).encode(), {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'})
    with urllib.request.urlopen(q, timeout=60) as r:
        rows = json.load(r)['results']
    if len(rows) >= 50000:
        sys.exit('PostHog cut the list short, so the numbers would be too low. Nothing was changed.')
    return rows


def wrap(year, rows):
    """One person's year, from rows of day, hour, show, title and seconds. None if they hardly watched."""
    spent, hours = Counter(), [0] * 24  # spent: seconds of each episode on each day
    for day, hour, show, title, seconds in rows:
        if show and title and seconds:
            spent[day, show, title] += seconds
            hours[hour] += seconds
    days, shows, again = Counter(), Counter(), Counter()
    for (day, show, title), seconds in spent.items():
        days[day] += seconds
        shows[show] += seconds
        again[show, title] += seconds >= LEAST
    days = Counter({d: s for d, s in days.items() if s >= LEAST})
    top = [[show, round(s / 60)] for show, s in shows.most_common() if s >= LEAST]
    if not days or not top:
        return None
    streak = run = 0
    for d in sorted(map(date.fromisoformat, days)):
        run = run + 1 if (d - timedelta(1)).isoformat() in days else 1
        streak = max(streak, run)
    [(best, most)], [((show, title), times)] = days.most_common(1), again.most_common(1)
    return {'year': year, 'minutes': round(sum(hours) / 60), 'days': len(days), 'shows': len(top), 'top': top[:5], 'hours': [round(s) for s in hours],
            'best': [best, round(most / 60)], 'streak': streak, 'again': [show, title, times]}


def main(year, key, path=DB):
    with closing(sqlite3.connect(f'file:{path}?mode=rw', uri=True)) as db:
        db.executescript(accounts.TABLES)
        # Everything is fetched first, so a failure halfway changes nothing.
        done = [(user, name, wrap(year, watched(key, user, year))) for user, name in db.execute('SELECT id, name FROM users').fetchall()]
        with db:
            db.execute('PRAGMA foreign_keys = ON')
            db.execute('DELETE FROM wrapped')
            db.executemany('INSERT INTO wrapped VALUES (?, ?)', [(user, json.dumps(w)) for user, _, w in done if w])
    for _, name, w in done:
        print(f"{name}: {w['minutes']} minutes" if w else f'{name}: nothing to wrap')


if __name__ == '__main__':
    main(int(sys.argv[1]), getpass('PostHog personal API key (it is not saved): ').strip())
