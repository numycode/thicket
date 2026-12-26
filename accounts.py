"""Logins for the site: passkeys, and what each login keeps. feedback.py runs it, and setup is in CLAUDE.md, "Logging in"."""
import base64, functools, hashlib, json, secrets, sqlite3, time
from contextlib import closing

BIGGEST = 20_000     # characters of JSON one login can keep; the site needs about 3,000
YEAR = 365 * 86400   # seconds a browser stays logged in
SESSIONS = 20        # browsers one login stays logged in on; the oldest goes first
ASKED = 50_000       # shortcut: passkey questions remembered at once; more than this in 10 minutes pushes out people who are logging in
MOST = 1000          # shortcut: no new logins after this many, so nobody can fill the disk; raise it if Thicket ever has that many viewers

# readers may open inbox.html, and only a command on the server adds one. done holds a scrambled copy of each note marked done.
# How someone logs in is kept apart from who they are, so a password could be one more table (see NOTES.md).
TABLES = """
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, data TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, site TEXT NOT NULL, key BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, until REAL NOT NULL);
CREATE TABLE IF NOT EXISTS readers (user TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS done (note TEXT PRIMARY KEY);
"""


class No(Exception):
    """The answer is this HTTP status."""


def scramble(token): return hashlib.sha256(token.encode()).hexdigest()  # a stolen copy of the file can't be used to log in


def words(v): return isinstance(v, list) and all(isinstance(s, str) for s in v)


FITS = {  # what a login keeps, and what each part has to look like
    'stickers': words,
    'favs': lambda v: isinstance(v, dict) and all(type(on) is bool for on in v.values()),
    'tally': lambda v: isinstance(v, dict) and all(type(n) is int for n in v.values()),
    'wear': lambda v: v is None or isinstance(v, dict) and words(list(v.values()))}


def blend(old, new):
    """Two devices can save at different times. Stickers are never lost, each heart is its own change, and the newest outfit wins."""
    if not isinstance(new, dict) or not all(k in FITS and FITS[k](v) for k, v in new.items()):
        raise No(400)
    out = {**old, **new}
    if 'stickers' in new:
        out['stickers'] = list(dict.fromkeys(old.get('stickers', []) + new['stickers']))
    if 'favs' in new:
        out['favs'] = {show: on for show, on in {**old.get('favs', {}), **new['favs']}.items() if on}
    if 'tally' in new:
        was = old.get('tally', {})
        out['tally'] = {**was, **{k: max(n, was.get(k, 0)) for k, n in new['tally'].items()}}
    return out


def tidy(name):
    name = name.strip()
    seen = name.replace('\u200d', '')  # invisible: it joins emoji such as 👩‍🚀
    if not seen or len(name) > 24 or not seen.isprintable():
        raise No(400)
    return name


def check(ask, asked, host, kind):
    """Did this site just ask for this passkey? Returns the bytes that a login signs, the challenge, and the address."""
    client, auth = base64.b64decode(ask['client']), base64.b64decode(ask['auth'])
    said = json.loads(client)
    challenge = base64.urlsafe_b64decode(said['challenge'] + '==').decode()
    if asked.pop(challenge, 0) < time.time():  # each one works once
        raise No(401)
    name = host.split(':')[0]
    site = ('http://' if name == 'localhost' else 'https://') + host
    here = hashlib.sha256(name.encode()).digest()
    if said['type'] != kind or said['origin'] != site or auth[:32] != here or auth[32] & 5 != 5 or said.get('crossOrigin'):  # 1: someone was there, 4: and proved who they are
        raise No(401)
    return auth + hashlib.sha256(client).digest(), challenge, site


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
            return {'challenge': challenge, 'algs': algorithms()}, None

        if do in ('join', 'login'):
            if do == 'join':
                name, key = tidy(ask['name']), usable(ask['key'], ask['auth'])
                _, user, site = check(ask, asked, host, 'webauthn.create')  # the challenge is random, so it is also the new login's ID
                if taken(name):
                    raise No(409)
                if not isinstance(ask['id'], str) or len(ask['id']) > 1400 or db.execute('SELECT 1 FROM passkeys WHERE id = ?', [ask['id']]).fetchone():
                    raise No(400)
                if db.execute('SELECT count(*) FROM users').fetchone()[0] >= MOST:
                    raise No(507)
                db.execute('INSERT INTO users (id, name) VALUES (?, ?)', [user, name])
                db.execute('INSERT INTO passkeys VALUES (?, ?, ?, ?)', [ask['id'], user, site, key])
            else:
                data, _, site = check(ask, asked, host, 'webauthn.get')
                user, key = db.execute('SELECT user, key FROM passkeys WHERE id = ? AND site = ?', [ask['id'], site]).fetchone() or (None, None)
                if not user:
                    raise No(404)
                signed(key, base64.b64decode(ask['sig']), data)
            fresh = secrets.token_urlsafe(32)
            db.execute('DELETE FROM sessions WHERE until < ? OR token = ?', [time.time(), scramble(token)])
            db.execute('INSERT INTO sessions VALUES (?, ?, ?)', [scramble(fresh), user, time.time() + YEAR])
            db.execute('DELETE FROM sessions WHERE user = ? AND token NOT IN (SELECT token FROM sessions WHERE user = ? ORDER BY until DESC LIMIT ?)', [user, user, SESSIONS])
        elif do in ('save', 'leave', 'notes'):
            user, = db.execute('SELECT user FROM sessions WHERE token = ? AND until > ?', [scramble(token), time.time()]).fetchone() or [None]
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
        data = json.loads(data)
        if ask.get('data'):
            try:
                data = blend(data, ask['data'])
                text = json.dumps(data)
                if len(text) > BIGGEST:
                    raise No(413)
                db.execute('UPDATE users SET data = ? WHERE id = ?', [text, user])
            except No:
                if do != 'leave':  # logging out always works, even when the last changes can't be kept
                    raise
        if do == 'leave':
            db.execute('DELETE FROM sessions WHERE token = ?', [scramble(token)])
            return {}, ''
        return {'id': user, 'name': name, 'data': data}, fresh
