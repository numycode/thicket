"""Checks logging in, with a pretend passkey. Needs python3-cryptography. Run: python3 test_accounts.py"""
import base64, hashlib, http.client, json, secrets, sqlite3, subprocess, sys, tempfile, time
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

PORT, HOST = 8098, 'thicket.example:8443'
b64 = lambda b: base64.b64encode(b).decode()


def send(ask, cookie='', kind='application/json'):
    c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=5)
    c.request('POST', '/account', ask if isinstance(ask, str) else json.dumps(ask), {'Content-Type': kind, 'Host': HOST, 'Cookie': cookie})
    r = c.getresponse()
    return r.status, json.loads(r.read() or 'null'), r.getheader('Set-Cookie')


class Passkey:
    def __init__(self, key=None):
        self.id, self.key = secrets.token_urlsafe(16), key or ec.generate_private_key(ec.SECP256R1())

    def use(self, do, name=None, origin=f'https://{HOST}', site='thicket.example', there=1, challenge=None, kind=None, key=None):
        challenge = challenge or send({'do': 'ask'})[1]['challenge']
        client = json.dumps({'type': kind or {'join': 'webauthn.create', 'login': 'webauthn.get'}[do], 'origin': origin,
                             'challenge': base64.urlsafe_b64encode(challenge.encode()).decode().rstrip('=')}).encode()
        auth = hashlib.sha256(site.encode()).digest() + bytes([there, 0, 0, 0, 0])
        data, key = auth + hashlib.sha256(client).digest(), key or self.key
        sig = key.sign(data, ec.ECDSA(SHA256())) if isinstance(key, ec.EllipticCurvePrivateKey) else key.sign(data, padding.PKCS1v15(), SHA256())
        return {'do': do, 'name': name, 'id': self.id, 'client': b64(client), 'auth': b64(auth), 'sig': b64(sig),
                'key': b64(self.key.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo))}


with tempfile.TemporaryDirectory() as d:
    server = subprocess.Popen([sys.executable, 'feedback.py', str(Path(d, 'feedback.jsonl')), str(PORT)], stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: http.client.HTTPConnection('127.0.0.1', PORT).connect(); break
            except OSError: time.sleep(.1)
        robin, wren = Passkey(), Passkey(rsa.generate_private_key(65537, 2048))
        status, me, cookie = send(robin.use('join', ' Robin '))
        assert (status, me['name'], me['data']) == (200, 'Robin', {})
        assert all(w in cookie for w in ('HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/account')), cookie
        phone = cookie.split(';')[0]
        assert send({'do': 'ask', 'name': 'ROBIN'})[0] == 409, 'a name is taken in any case'
        assert send(Passkey().use('join', 'robin'))[0] == 409
        assert send(Passkey().use('join', 'x' * 25))[0] == 400
        assert send(Passkey().use('join', '👩‍🚀'))[0] == 200 and send(Passkey().use('join', 'a\nb'))[0] == send(Passkey().use('join', '\u200d'))[0] == 400
        assert send(wren.use('join', 'Wren'))[0] == 200, 'Windows can make RSA passkeys'
        assert send(wren.use('login'))[1]['name'] == 'Wren'

        # Everything that isn't this passkey, on this site, right now.
        again = robin.use('login')
        status, back, cookie = send(again)
        assert (status, back['id']) == (200, me['id'])
        laptop = cookie.split(';')[0]
        assert send(again)[0] == 401, 'the same answer twice'
        assert send(robin.use('login', challenge='made up'))[0] == 401
        assert send(robin.use('login', origin='https://evil.example'))[0] == 401
        assert send(robin.use('login', site='evil.example'))[0] == 401
        assert send(robin.use('login', there=0))[0] == 401
        assert send(robin.use('login', kind='webauthn.create'))[0] == 401
        assert send(robin.use('login', key=Passkey().key))[0] == 401, 'signed by another key'
        assert send(Passkey().use('login'))[0] == 404, 'a passkey nobody made here'

        # Two devices save different things.
        save = lambda who, data: send({'do': 'save', 'data': data}, who)
        save(phone, {'stickers': ['Bluey', 'Musician'], 'tally': {'Musician': 8, 'Singer': 1}, 'favs': {'Bluey': True, 'Kipper': True}, 'wear': None})
        got = save(laptop, {'stickers': ['Kipper', 'Bluey'], 'tally': {'Musician': 3, 'Copycat': 1}, 'favs': {'Franklin': True, 'Kipper': False}, 'wear': {'Hats': 'crown'}})[1]['data']
        assert got == {'stickers': ['Bluey', 'Musician', 'Kipper'], 'tally': {'Musician': 8, 'Singer': 1, 'Copycat': 1}, 'favs': {'Bluey': True, 'Franklin': True}, 'wear': {'Hats': 'crown'}}
        assert save(f'theme=dark mode; {phone}; a="', {})[1].get('id') == me['id'], "another app's cookies"
        assert save(phone, {})[1]['data'] == got
        assert send(wren.use('login'))[1]['data'] == {}, "nobody else's"
        for bad in ({'stickers': 'Bluey'}, {'tally': {'a': 'b'}}, {'favs': ['Bluey']}, {'favs': {'Bluey': 1}}, {'wear': 3}, {'more': []}, []):
            assert save(phone, bad)[0] == (400 if bad else 200), bad
        assert save(phone, {'stickers': ['x' * 15000]})[0] == 200
        assert save(phone, {'stickers': ['y' * 15000]})[0] == 413, 'one login keeps a limited amount'
        assert save(phone, {'stickers': ['x' * 30000]})[0] == 413

        # Logged out here, still logged in there.
        assert send({'do': 'leave', 'data': {'favs': {'Oobi': True}}}, phone)[1:] == ({}, 'thicket=; Path=/account; Max-Age=0; HttpOnly; Secure; SameSite=Strict')
        assert save(phone, {'favs': {}})[1] == {}
        assert save(laptop, {})[1]['data']['favs'] == {'Bluey': True, 'Franklin': True, 'Oobi': True}
        assert save('thicket=nonsense', {})[1] == {} == save('', {})[1]

        assert send({'do': 'dance'})[0] == send('[1]')[0] == send('no')[0] == send({'do': 'ask', 'name': 5})[0] == 400
        assert send({'do': 'ask'}, kind='text/plain')[0] == 415, 'another website could send this'
        db = Path(d, 'accounts.db')
        assert db.stat().st_mode & 0o077 == 0, "only the service's own user can read the logins"
        assert laptop.split('=')[1].encode() not in db.read_bytes(), 'a copy of the file is not enough to log in'
        with sqlite3.connect(db) as c:  # how the owner removes a login, from CLAUDE.md
            c.execute('PRAGMA foreign_keys = ON'); c.execute("DELETE FROM users WHERE name = 'robin'")
        c.close()
        assert save(laptop, {})[1] == {} and send(robin.use('login'))[0] == 404
    finally:
        server.terminate()
print('all good')
