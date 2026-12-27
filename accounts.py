"""Logins for the site: passkeys, and what each login keeps. feedback.py runs it, and setup is in CLAUDE.md, "Logging in"."""
import base64, functools, hashlib, json, secrets, sqlite3, time
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit

MOVED = Path(__file__).with_name('moved.json')  # only on the server, once Thicket has a second address: see CLAUDE.md, "Moving to a new address"

BIGGEST = 50_000     # characters of JSON one login can keep; the site needs about 8,000, and a few more for each birthday
YEAR = 365 * 86400   # seconds a browser stays logged in
SESSIONS = 20        # browsers one login stays logged in on; the oldest goes first
ASKED = 50_000       # shortcut: passkey questions remembered at once; more than this in 10 minutes pushes out people who are logging in
PASSKEYS = 10        # one login can have; the page only offers a second one
MOST = 1000          # shortcut: no new logins after this many, so nobody can fill the disk; raise it if Thicket ever has that many viewers

# readers may open inbox.html, and only a command on the server adds one. done holds a scrambled copy of each note marked done.
# How someone logs in is kept apart from who they are, so a password could be one more table (see NOTES.md).
TABLES = """
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, data TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, site TEXT NOT NULL, key BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, until REAL NOT NULL);
CREATE TABLE IF NOT EXISTS counted (token TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS readers (user TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS done (note TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS wrapped (user TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE, data TEXT NOT NULL);
"""  # counted: how much each logged-in browser has added to the counts so far. wrapped: only wrapped.py fills it


class No(Exception):
    """The answer is this HTTP status."""


def scramble(token): return hashlib.sha256(token.encode()).hexdigest()  # a stolen copy of the file can't be used to log in


def words(v): return isinstance(v, list) and all(isinstance(s, str) for s in v)


def each(fits): return lambda v: isinstance(v, dict) and all(fits(x) for x in v.values())


def number(n): return type(n) is int and 0 <= n < 2 ** 53  # what the page can count to


FITS = {  # what a login keeps, and what each part has to look like. False takes one thing away.
    'stickers': words,
    'flowers': words,
    'favs': each(lambda on: type(on) is bool),
    'votes': each(lambda v: v is False or v in ('up', 'down')),
    'paint': each(lambda page: page is False or each(number)(page)),
    'plots': each(lambda p: p is False or isinstance(p, dict) and isinstance(p.get('k'), str) and number(p.get('s')) and number(p.get('at'))),
    'ontv': lambda n: n is None or number(n),
    'tally': each(number),  # from pages opened before "count" existed
    'count': lambda v: each(number)(v) and all(len(k) <= 30 for k in v),
    'cards': lambda c: isinstance(c, dict) and number(c.get('n')) and isinstance(c.get('box'), str),
    'wear': lambda v: v is None or isinstance(v, dict) and words(list(v.values()))}


def blend(old, new, counted):
    """Two devices can save at different times. Stickers and flowers are never lost, counts add up, each heart, vote, picture and garden patch is its own change, and the newest outfit wins."""
    if not isinstance(new, dict) or not all(k in FITS and FITS[k](v) for k, v in new.items()):
        raise No(400)
    out = {**old, **{k: v for k, v in new.items() if k != 'count'}}
    if 'stickers' in new:
        out['stickers'] = list(dict.fromkeys(old.get('stickers', []) + new['stickers']))
    if 'flowers' in new:  # each starts with the time it was picked, and the forest has room for 24
        out['flowers'] = sorted({*old.get('flowers', []), *new['flowers']})[-24:]
    for k in {'favs', 'votes', 'paint', 'plots'} & new.keys():
        out[k] = {x: v for x, v in {**old.get(k, {}), **new[k]}.items() if v}
    if 'cards' in new and new['cards']['n'] <= old.get('cards', {'n': 0})['n']:  # locked, so only a browser can join two lists: it has to have seen the last one
        out['cards'] = old['cards']
    if 'tally' in new:
        was = old.get('tally', {})
        out['tally'] = {**was, **{k: max(n, was.get(k, 0)) for k, n in new['tally'].items()}}
    for k, n in new.get('count', {}).items():  # a browser sends all it counted since it logged in, so sending it twice adds nothing
        out['tally'] = {**out.get('tally', {}), k: out.get('tally', {}).get(k, 0) + max(0, n - counted.get(k, 0))}
        counted[k] = max(n, counted.get(k, 0))
    if len(counted) > 50:  # each of a login's browsers has its own copy, so keep it small
        raise No(400)
    return out


def tidy(name):
    name = name.strip()
    seen = name.replace('\u200d', '')  # invisible: it joins emoji such as 👩‍🚀
    if not seen or len(name) > 24 or not seen.isprintable():
        raise No(400)
    return name


def addresses(host):
    """This address, and the one its passkeys belong to: the old one, if Thicket moved here from there."""
    site = ('http://' if host.split(':')[0] == 'localhost' else 'https://') + host
    moved = json.loads(MOVED.read_text()) if MOVED.exists() else {'origins': []}
    return site, moved['old'] if site in moved['origins'] else site


def check(ask, asked, host, kind):
    """Did this site just ask for this passkey? Returns the bytes that a login signs, the challenge, and the address the passkey belongs to."""
    client, auth = base64.b64decode(ask['client']), base64.b64decode(ask['auth'])
    said = json.loads(client)
    challenge = base64.urlsafe_b64decode(said['challenge'] + '==').decode()
    if asked.pop(challenge, 0) < time.time():  # each one works once
        raise No(401)
    site, home = addresses(host)
    here = hashlib.sha256(urlsplit(home).hostname.encode()).digest()
    if said['type'] != kind or said['origin'] != site or auth[:32] != here or auth[32] & 5 != 5 or said.get('crossOrigin'):  # 1: someone was there, 4: and proved who they are
        raise No(401)
    return auth + hashlib.sha256(client).digest(), challenge, home


@functools.cache
def algorithms():
    """Which passkeys this server can check, best first, as WebAuthn numbers. -49 is ML-DSA-65, which quantum computers can't break. It needs cryptography 48 or later, with OpenSSL 3.5."""
    try:
        from cryptography.exceptions import UnsupportedAlgorithm
        from cryptography.hazmat.primitives.asymmetric.mldsa import MLDSA65PublicKey
        MLDSA65PublicKey.from_public_bytes(bytes(1952))
    except (ImportError, UnsupportedAlgorithm):
        return [-7, -257]
    return [-49, -7, -257]


def signed(key, signature, data):
    from cryptography.exceptions import InvalidSignature  # here, so the feedback box works without it
    from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
    from cryptography.hazmat.primitives.hashes import SHA256
    from cryptography.hazmat.primitives.serialization import load_der_public_key
    key = load_der_public_key(key)
    how = [ec.ECDSA(SHA256())] if isinstance(key, ec.EllipticCurvePublicKey) else [padding.PKCS1v15(), SHA256()] if isinstance(key, rsa.RSAPublicKey) else []  # ML-DSA has no choices
    try:
        key.verify(signature, data, *how)
    except InvalidSignature:
        raise No(401)


def usable(key, auth):
    if key:
        key = base64.b64decode(key)
    else:  # Safari can't hand over an ML-DSA-65 key by itself, but it is in what the passkey sent
        key = bytes.fromhex('308207b2300b0609608648016503040312038207a100') + base64.b64decode(auth).partition(bytes.fromhex('a30107033830205907a0'))[2][:1952]
    from cryptography.hazmat.primitives.asymmetric import ec, rsa
    from cryptography.hazmat.primitives.serialization import load_der_public_key
    k = load_der_public_key(key)
    if not (-49 in algorithms() and type(k).__name__ == 'MLDSA65PublicKey' or isinstance(k, ec.EllipticCurvePublicKey) and k.curve.name == 'secp256r1' or isinstance(k, rsa.RSAPublicKey) and k.key_size >= 2048):  # what index.html asks for
        raise No(400)
    return key


def proven(db, ask, asked, host):
    """Which login this passkey opens."""
    data, _, site = check(ask, asked, host, 'webauthn.get')
    user, key = db.execute('SELECT user, key FROM passkeys WHERE id = ? AND site = ?', [str(ask['id']), site]).fetchone() or (None, None)
    if not user:
        raise No(404)
    signed(key, base64.b64decode(ask['sig']), data)
    return user


def unused(db, passkey):
    if not isinstance(passkey, str) or len(passkey) > 1400 or db.execute('SELECT 1 FROM passkeys WHERE id = ?', [passkey]).fetchone():
        raise No(400)
    return passkey


def owner(db, token):
    return (db.execute('SELECT user FROM sessions WHERE token = ? AND until > ?', [scramble(token), time.time()]).fetchone() or [None])[0]


def signature(path, token):
    """Which login a note came from, going only by the cookie."""
    if not token:
        return {}
    with closing(sqlite3.connect(path)) as db:
        db.executescript(TABLES)
        return dict(zip(('name', 'id'), db.execute('SELECT name, id FROM users WHERE id = ?', [owner(db, token)]).fetchone() or ()))


def answer(path, asked, ask, host, token):
    """Returns what to send back, and the browser's new token: None leaves it alone, '' takes it away."""
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript(TABLES)
        db.execute('PRAGMA foreign_keys = ON')
        taken = lambda name: db.execute('SELECT 1 FROM users WHERE name = ?', [name]).fetchone()
        do, fresh = ask['do'], None

        if do == 'ask':  # the start of making a login or logging in
            if ask.get('name') is not None and taken(tidy(ask['name'])):
                raise No(409)
            for old in [c for c, until in asked.items() if until < time.time()] + list(asked)[:-ASKED]:
                asked.pop(old, None)
            challenge = secrets.token_urlsafe(32)
            asked[challenge] = time.time() + 600
            return {'challenge': challenge, 'algs': algorithms(), 'rp': urlsplit(addresses(host)[1]).hostname,
                    'passkeys': [p for p, in db.execute('SELECT id FROM passkeys WHERE user = ?', [owner(db, token)])]}, None

        if do in ('join', 'login'):
            if do == 'join':
                name, key = tidy(ask['name']), usable(ask['key'], ask['auth'])
                _, user, site = check(ask, asked, host, 'webauthn.create')  # the challenge is random, so it is also the new login's ID
                if taken(name):
                    raise No(409)
                unused(db, ask['id'])
                if db.execute('SELECT count(*) FROM users').fetchone()[0] >= MOST:
                    raise No(507)
                db.execute('INSERT INTO users (id, name) VALUES (?, ?)', [user, name])
                db.execute('INSERT INTO passkeys VALUES (?, ?, ?, ?)', [ask['id'], user, site, key])
            else:
                user = proven(db, ask, asked, host)
            fresh = secrets.token_urlsafe(32)
            db.execute('DELETE FROM sessions WHERE until < ? OR token = ?', [time.time(), scramble(token)])
            db.execute('INSERT INTO sessions VALUES (?, ?, ?)', [scramble(fresh), user, time.time() + YEAR])
            db.execute('DELETE FROM sessions WHERE user = ? AND token NOT IN (SELECT token FROM sessions WHERE user = ? ORDER BY until DESC LIMIT ?)', [user, user, SESSIONS])
        elif do == 'add':  # another passkey for the same login. The cookie isn't enough: the old passkey has to agree
            user, key = owner(db, token), usable(ask['key'], ask['auth'])
            _, _, site = check(ask, asked, host, 'webauthn.create')
            if not user or proven(db, ask['old'], asked, host) != user:
                raise No(401)
            if 'cards' in json.loads(db.execute('SELECT data FROM users WHERE id = ?', [user]).fetchone()[0]):  # locked by another passkey, and this one couldn't open them
                raise No(409)
            if db.execute('SELECT count(*) FROM passkeys WHERE user = ?', [user]).fetchone()[0] >= PASSKEYS:
                raise No(507)
            db.execute('INSERT INTO passkeys VALUES (?, ?, ?, ?)', [unused(db, ask['id']), user, site, key])
        elif do in ('save', 'leave', 'notes'):
            user = owner(db, token)
            if not user:
                return {}, None
        else:
            raise No(400)

        if do == 'notes':  # feedback.py adds the notes themselves
            if not db.execute('SELECT 1 FROM readers WHERE user = ?', [user]).fetchone():
                raise No(403)
            if 'note' in ask:
                db.execute('INSERT OR IGNORE INTO done VALUES (?)' if ask['done'] else 'DELETE FROM done WHERE note = ?', [scramble(ask['note'])])
            return {'done': [note for note, in db.execute('SELECT note FROM done')]}, None

        name, data = db.execute('SELECT name, data FROM users WHERE id = ?', [user]).fetchone()
        data, here = json.loads(data), scramble(fresh or token)
        counted = json.loads((db.execute('SELECT data FROM counted WHERE token = ?', [here]).fetchone() or ['{}'])[0])
        if ask.get('data'):
            try:
                data = blend(data, ask['data'], counted)
                text = json.dumps(data)
                if len(text) > BIGGEST:
                    raise No(413)
                db.execute('UPDATE users SET data = ? WHERE id = ?', [text, user])
                db.execute('INSERT OR REPLACE INTO counted VALUES (?, ?)', [here, json.dumps(counted)])
            except No:
                if do != 'leave':  # logging out always works, even when the last changes can't be kept
                    raise
        if do == 'leave':
            db.execute('DELETE FROM sessions WHERE token = ?', [scramble(token)])
            return {}, ''
        wrapped = db.execute('SELECT data FROM wrapped WHERE user = ?', [user]).fetchone()
        return {'id': user, 'name': name, 'data': data, 'counted': counted, 'wrapped': wrapped and json.loads(wrapped[0])}, fresh
