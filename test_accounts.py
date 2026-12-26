"""Checks logging in, with a pretend passkey. Needs cryptography 48 or later (pip install cryptography). Run: python3 test_accounts.py"""
import base64, hashlib, http.client, json, secrets, socket, sqlite3, subprocess, sys, tempfile, time
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric import ec, mldsa, padding, rsa
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

PORT, HOST = 8098, 'thicket.example:8443'
b64 = lambda b: base64.b64encode(b).decode()


def send(ask, cookie='', kind='application/json', host=HOST, **more):
    c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=5)
    c.request('POST', '/account', ask if isinstance(ask, str) else json.dumps(ask), {'Content-Type': kind, 'Host': host, 'Cookie': cookie, **more})
    r = c.getresponse()
    return r.status, json.loads(r.read() or 'null'), r.getheader('Set-Cookie')


save_ = lambda who: send({'do': 'save'}, who)[1].get('name')


class Passkey:
    def __init__(self, key=None):
        self.id, self.key = secrets.token_urlsafe(16), key or ec.generate_private_key(ec.SECP256R1())

    def use(self, do, name=None, origin=f'https://{HOST}', site='thicket.example', there=5, challenge=None, kind=None, key=None, **said):
        challenge = challenge or send({'do': 'ask'})[1]['challenge']
        client = json.dumps({'type': kind or {'join': 'webauthn.create', 'login': 'webauthn.get'}[do], 'origin': origin,
                             'challenge': base64.urlsafe_b64encode(challenge.encode()).decode().rstrip('='), **said}).encode()
        auth = hashlib.sha256(site.encode()).digest() + bytes([there, 0, 0, 0, 0])
        data, key = auth + hashlib.sha256(client).digest(), key or self.key
        sig = key.sign(data, ec.ECDSA(SHA256())) if isinstance(key, ec.EllipticCurvePrivateKey) else key.sign(data, padding.PKCS1v15(), SHA256()) if isinstance(key, rsa.RSAPrivateKey) else key.sign(data)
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
        assert all(w in cookie for w in ('HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/;')), cookie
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
        assert send(robin.use('login', there=1))[0] == 401, 'nobody proved who they are'
        assert send(robin.use('login', crossOrigin=True))[0] == 401, 'inside another website'
        assert send(robin.use('login', origin='https://thicket.example'), host='thicket.example')[0] == 404, 'another app on the same machine'
        assert send({**Passkey().use('join', 'Mal'), 'id': robin.id})[0] == 400, "someone else's passkey"
        assert send(Passkey(ec.generate_private_key(ec.SECP256K1())).use('join', 'Mal'))[0] == 400, 'a kind of key the page never asks for'

        # Post-quantum, also when the browser can't hand over the key (Safari).
        assert send({'do': 'ask'})[1]['algs'][0] == -49
        for raw in False, True:
            owl = Passkey(mldsa.MLDSA65PrivateKey.generate())
            made = owl.use('join', f'Owl {owl.id[:9]}')
            if raw: made.update(key=None, auth=b64(base64.b64decode(made['auth']) + bytes.fromhex('a30107033830205907a0') + owl.key.public_key().public_bytes_raw()))
            assert send(made)[0] == send(owl.use('login'))[0] == 200
            assert send(owl.use('login', key=Passkey(mldsa.MLDSA65PrivateKey.generate()).key))[0] == 401
        assert send(Passkey(mldsa.MLDSA44PrivateKey.generate()).use('join', 'Mal'))[0] == 400

        # Many logins, and one slow sender.
        assert save_(laptop) and send(robin.use('login'), laptop)[0] == 200 and not save_(laptop), 'logging in again ends the old login'
        laptop = send(robin.use('login'))[2].split(';')[0]
        slow = socket.create_connection(('127.0.0.1', PORT)); slow.sendall(b'POST /feedback HTTP/1.1\r\nContent-Type: application/json\r\nContent-Length: 900\r\n\r\n')
        assert send({'do': 'ask'})[0] == 200, 'a slow sender holds up nobody'
        slow.close()
        assert send({'do': 'leave'}, laptop, **{'Sec-Fetch-Site': 'same-site'})[0] == 415 and save_(laptop), 'another app on the same machine'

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
        assert send({'do': 'leave', 'data': {'favs': {'Oobi': True}}}, phone)[1:] == ({}, '__Host-thicket=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict')
        assert save(phone, {'favs': {}})[1] == {}
        assert save(laptop, {})[1]['data']['favs'] == {'Bluey': True, 'Franklin': True, 'Oobi': True}
        full = send(robin.use('login'))[2].split(';')[0]
        assert send({'do': 'leave', 'data': {'stickers': 5}}, full)[0] == 200 and not save_(full), 'logging out works even when the last change is refused'
        assert save('__Host-thicket=nonsense', {})[1] == {} == save('', {})[1]

        # The owner's inbox. Being called Robin isn't enough: only the server's own list counts.
        inbox = lambda who, **more: send({'do': 'notes', **more}, who)
        box = Path(d, 'feedback.jsonl')
        assert inbox('')[:2] == inbox(phone)[:2] == (200, {}), 'logged out'
        assert inbox(laptop)[0] == inbox(laptop, note='x', done=True)[0] == 403
        with sqlite3.connect(Path(d, 'accounts.db')) as c:  # how the owner gets in, from CLAUDE.md
            assert c.execute("INSERT OR IGNORE INTO readers SELECT id FROM users WHERE name = 'robin'").rowcount == 1
        c.close()
        assert inbox(laptop)[1] == {'notes': []}, 'no notes yet'
        old, new = '{"at": "2026-12-25 13:23", "text": "Más\u2028Bluey 🦔"}', '{"at": "2026-12-25 16:54", "text": "<b>hi</b>", "name": "Wren"}'
        box.write_text(f'{old}\n{new}\n', 'utf-8')
        assert inbox(laptop)[1]['notes'] == [[old, False], [new, False]]
        assert inbox(laptop, note=old, done=True)[1]['notes'] == inbox(laptop, note=old, done=True)[1]['notes'] == inbox(laptop)[1]['notes'] == [[old, True], [new, False]]
        assert inbox(laptop, note=old, done=False)[1]['notes'] == [[old, False], [new, False]]
        assert inbox(laptop, note=5, done=True)[0] == inbox(laptop, note=old)[0] == 400
        assert inbox(send(wren.use('login'))[2].split(';')[0])[0] == 403, 'someone else'
        assert box.read_text('utf-8') == f'{old}\n{new}\n', 'the notes themselves never change'

        assert send({'do': 'dance'})[0] == send('[1]')[0] == send('no')[0] == send({'do': 'ask', 'name': 5})[0] == 400
        assert send({'do': 'ask'}, kind='text/plain')[0] == 415, 'another website could send this'
        db = Path(d, 'accounts.db')
        assert db.stat().st_mode & 0o077 == 0, "only the service's own user can read the logins"
        assert laptop.split('=')[1].encode() not in db.read_bytes(), 'a copy of the file is not enough to log in'
        with sqlite3.connect(db) as c:  # how the owner removes a login, from CLAUDE.md
            c.execute('PRAGMA foreign_keys = ON'); c.execute("DELETE FROM users WHERE name = 'robin'")
        c.close()
        assert save(laptop, {})[1] == {} and send(robin.use('login'))[0] == 404
        again = send(Passkey().use('join', 'Robin'))[2].split(';')[0]
        assert inbox(again)[0] == 403, 'a new login with the same name'
    finally:
        server.terminate()
print('all good')
