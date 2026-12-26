"""Checks Thicket Wrapped's numbers with a pretend PostHog. Run: python3 test_wrapped.py"""
import io, json, sqlite3, tempfile, urllib.request
from pathlib import Path

import accounts, wrapped

rows = [['2027-12-31', 23, 'Bluey', 'Camping', 600.0], ['2027-03-01', 20, 'Bluey', 'Camping', 300.0], ['2027-02-28', 20, 'Kipper', 'The Visitor', 1500.0],
        ['2027-02-28', 21, 'Bluey', 'Camping', 1260.0], ['2027-06-01', 9, 'Arthur', "Arthur's Eyes", 20.0], ['2027-06-02', 9, None, None, 500.0]]
w = wrapped.wrap(2027, rows)
assert (w['minutes'], w['days'], w['shows'], w['streak']) == (61, 3, 2, 2), w  # 20 seconds of Arthur is time, but not a day or a show
assert w['top'] == [['Bluey', 36], ['Kipper', 25]] and w['best'] == ['2027-02-28', 46] and w['again'] == ['Bluey', 'Camping', 3], w
assert w['hours'][20] == 1800 and len(w['hours']) == 24
assert wrapped.wrap(2027, []) is wrapped.wrap(2027, rows[4:]) is None, 'nothing to show'

urllib.request.urlopen = lambda q, timeout: io.BytesIO(json.dumps({'results': [rows[0]] * size}).encode())
size = 2
assert wrapped.watched('key', 'r', 2027) == [rows[0]] * 2
size = 50000
try: wrapped.watched('key', 'r', 2027)
except SystemExit: pass
else: assert False, 'a list that was cut short is refused'

with tempfile.TemporaryDirectory() as d:
    path = Path(d, 'accounts.db')
    with sqlite3.connect(path) as db:
        db.executescript(accounts.TABLES)
        db.executemany('INSERT INTO users (id, name) VALUES (?, ?)', [('r', 'Robin'), ('w', 'Wren')])
        db.executemany('INSERT INTO sessions VALUES (?, ?, 9e9)', [(accounts.scramble('robin'), 'r'), (accounts.scramble('wren'), 'w')])
    saved = lambda who: accounts.answer(path, {}, {'do': 'save'}, '', who)[0].get('wrapped')
    assert saved('robin') is None, 'before it is made'
    wrapped.watched = lambda key, login, year: rows if login == 'r' else []
    wrapped.main(2027, 'key', path)
    wrapped.main(2027, 'key', path)  # again, with newer numbers
    assert saved('robin') == json.loads(json.dumps(w)) and saved('wren') is None and saved('nobody') is None, 'each login gets only its own'

    def broken(key, login, year): raise OSError
    wrapped.watched = broken
    try: wrapped.main(2027, 'key', path)
    except OSError: pass
    assert saved('robin'), 'a failure keeps what was there'
print('all good')
