"""Checks logging in, with a pretend passkey. Needs cryptography 48 or later (pip install cryptography). Run: python3 test_accounts.py"""
import base64, hashlib, http.client, json, secrets, shutil, socket, sqlite3, subprocess, sys, tempfile, time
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
        client = json.dumps({'type': kind or {'join': 'webauthn.create', 'add': 'webauthn.create', 'login': 'webauthn.get'}[do], 'origin': origin,
                             'challenge': base64.urlsafe_b64encode(challenge.encode()).decode().rstrip('='), **said}).encode()
        auth = hashlib.sha256(site.encode()).digest() + bytes([there, 0, 0, 0, 0])
        data, key = auth + hashlib.sha256(client).digest(), key or self.key
        sig = key.sign(data, ec.ECDSA(SHA256())) if isinstance(key, ec.EllipticCurvePrivateKey) else key.sign(data, padding.PKCS1v15(), SHA256()) if isinstance(key, rsa.RSAPrivateKey) else key.sign(data)
        return {'do': do, 'name': name, 'id': self.id, 'client': b64(client), 'auth': b64(auth), 'sig': b64(sig),
                'key': b64(self.key.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo))}


with tempfile.TemporaryDirectory() as d:
    for file in 'feedback.py', 'accounts.py': shutil.copy(file, d)  # moved.json goes next to them
    server = subprocess.Popen([sys.executable, str(Path(d, 'feedback.py')), str(Path(d, 'feedback.jsonl')), str(PORT)], stderr=subprocess.DEVNULL)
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

        # Moving to a new address: the old passkeys work there too, and new ones belong to the old address.
        new, get = 'nicer.example', lambda: (c := http.client.HTTPConnection('127.0.0.1', PORT, timeout=5), c.request('GET', '/.well-known/webauthn'), c.getresponse())[2]
        there = lambda who, do, name=None, host=new, **more: send(who.use(do, name, **{'origin': f'https://{host}', **more}), host=host)[0]
        assert get().status == 404 and there(robin, 'login') == 401, 'not moved yet'
        moved = {'origins': [f'https://{new}'], 'old': f'https://{HOST}'}
        Path(d, 'moved.json').write_text(json.dumps(moved))
        r = get(); assert r.getheader('Content-Type') == 'application/json' and r.getheader('Access-Control-Allow-Origin') == moved['old'] and json.loads(r.read()) == moved, 'browsers ask for this'
        assert send({'do': 'ask'}, host=new)[1]['rp'] == send({'do': 'ask'})[1]['rp'] == 'thicket.example'
        lark = Passkey()
        assert there(robin, 'login') == there(lark, 'join', 'Lark') == send(lark.use('login'))[0] == send(robin.use('login'))[0] == 200, 'one login, both addresses'
        assert there(robin, 'login', site=new) == 401, 'a passkey for the new name alone'
        assert there(robin, 'login', origin=f'https://{HOST}') == there(robin, 'login', host='evil.example') == there(robin, 'login', host=new + ':444') == 401, 'any other address'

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

        # Counts add up: each browser sends everything it counted since it logged in, as often as it likes.
        counts = lambda who, n: save(who, {'count': {'caught': n}})[1]['data']['tally']['caught']
        assert [counts(phone, 5), counts(phone, 5), counts(laptop, 3), counts(phone, 6), counts(phone, 2)] == [5, 5, 8, 9, 9]
        tablet = send(robin.use('login'))[2].split(';')[0]
        assert counts(tablet, 1) == 10, 'a new login starts counting again'
        assert send({'do': 'save'}, tablet)[1]['counted'] == {'caught': 1}, 'a browser that forgot can go on from there'
        send({'do': 'leave', 'data': {'count': {'caught': 2}}}, tablet)
        assert save(phone, {})[1]['data']['tally'] == {'Musician': 8, 'Singer': 1, 'Copycat': 1, 'caught': 11}
        assert [save(phone, {'count': {str(n): 0 for n in range(a, a + 30)}})[0] for a in (0, 30)] == [200, 400], 'a browser counts 50 things at most'
        assert save(phone, {})[1]['counted'].keys() == {'caught', *map(str, range(30))}
        # Flowers join, the newest 24 stay, and one heart, thumb, picture or patch at a time can go.
        save(phone, {'flowers': ['11 tulip', '13 daisy']})
        assert save(laptop, {'flowers': ['12 berry', '11 tulip']})[1]['data']['flowers'] == ['11 tulip', '12 berry', '13 daisy']
        assert save(phone, {'flowers': [f'{n} tulip' for n in range(20, 60)]})[1]['data']['flowers'][0] == '36 tulip'
        mine = save(phone, {'votes': {'Bluey': 'up', 'Kipper': 'down'}, 'paint': {'1': {'0': 3}}, 'plots': {'0': {'k': 'tulip', 's': 1, 'at': 5}}, 'ontv': 1})[1]['data']
        assert (mine['votes'], mine['paint'], mine['plots'], mine['ontv']) == ({'Bluey': 'up', 'Kipper': 'down'}, {'1': {'0': 3}}, {'0': {'k': 'tulip', 's': 1, 'at': 5}}, 1)
        mine = save(laptop, {'votes': {'Kipper': False}, 'paint': {'1': False}, 'plots': {'0': False}})[1]['data']
        assert (mine['votes'], mine['paint'], mine['plots']) == ({'Bluey': 'up'}, {}, {})
        # Another passkey for the same login: only with the cookie and a fresh yes from an old passkey, and never once cards are locked.
        plus = Passkey()
        more = lambda who, old, key=plus: send({**key.use('add'), 'old': old}, who)[0]
        assert send({'do': 'ask'}, phone)[1]['passkeys'] == [robin.id] and send({'do': 'ask'})[1]['passkeys'] == []
        used = robin.use('login'); send(used)
        assert more('', robin.use('login')) == more(phone, wren.use('login')) == more(phone, used) == more(phone, robin.use('login', key=Passkey().key)) == 401
        assert more(phone, plus.use('login')) == more(phone, {**robin.use('login'), 'id': []}) == 404 and more(phone, None) == send(plus.use('add'), phone)[0] == more(phone, robin.use('login'), wren) == 400
        assert send(plus.use('login'))[0] == 404, 'none of those added it'
        assert more(phone, robin.use('login')) == 200
        assert send(plus.use('login'))[1]['id'] == send(robin.use('login'))[1]['id'] == me['id'], 'both open it'
        assert [more(phone, plus.use('login'), Passkey()) for _ in range(9)] == [200] * 8 + [507]
        # Locked cards: a browser that hasn't seen the newest ones can't replace them.
        cards = lambda who, n, box: save(who, {'cards': {'n': n, 'box': box}})[1]['data']['cards']['box']
        assert [cards(phone, 1, 'a'), cards(laptop, 1, 'b'), cards(laptop, 2, 'c'), cards(phone, 2, 'd')] == ['a', 'a', 'c', 'c']
        assert more(phone, robin.use('login'), Passkey()) == 409, "a new passkey couldn't open them"
        for bad in ({'stickers': 'Bluey'}, {'tally': {'a': 'b'}}, {'favs': ['Bluey']}, {'favs': {'Bluey': 1}}, {'wear': 3}, {'count': {'caught': -1}}, {'count': {str(n): 1 for n in range(51)}}, {'count': {'x' * 31: 1}}, {'count': {'caught': True}}, {'votes': {'Bluey': 'sideways'}}, {'plots': {'0': {'k': 'tulip'}}}, {'paint': {'0': {'1': 'red'}}}, {'cards': {'n': 1}}, {'flowers': [1]}, {'more': []}, []):
            assert save(phone, bad)[0] == (400 if bad else 200), bad
        assert save(phone, {'stickers': ['x' * 30000]})[0] == 200
        assert save(phone, {'stickers': ['y' * 30000]})[0] == 413, 'one login keeps a limited amount'
        assert save(phone, {'stickers': ['x' * 60000]})[0] == 413

        # A note carries the login of the cookie, whatever it says itself.
        def write(cookie, **more):
            c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=5)
            c.request('POST', '/feedback', json.dumps({'text': 'hi', **more}), {'Content-Type': 'application/json', 'Cookie': cookie, 'Tailscale-User-Login': 'someone'})
            assert c.getresponse().status == 204
            note = json.loads(Path(d, 'feedback.jsonl').read_text().splitlines()[-1]); note.pop('at'); return note
        assert write(phone, name='Wren', id='x') == {'name': 'Robin', 'id': me['id'], 'text': 'hi'}
        assert write('', name='Wren') == write('__Host-thicket=nonsense') == {'text': 'hi'}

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
        box.unlink()  # the notes from above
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
