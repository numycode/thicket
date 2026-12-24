"""Checks feedback.py by sending it notes. Run: python3 test_feedback.py"""
import http.client, json, subprocess, sys, tempfile, time
from pathlib import Path

PORT = 8097


def send(body, kind='application/json'):
    c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=5)
    c.request('POST', '/', body, {'Content-Type': kind, 'Tailscale-User-Login': 'someone'})
    return c.getresponse().status


with tempfile.TemporaryDirectory() as d:
    notes = Path(d, 'feedback.jsonl')
    server = subprocess.Popen([sys.executable, 'feedback.py', str(notes), str(PORT)], stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: http.client.HTTPConnection('127.0.0.1', PORT).connect(); break
            except OSError: time.sleep(.1)
        note = lambda t: json.dumps({'text': t})
        assert send(note(' ¡Más Bluey!\nplease 🦔 ')) == 204
        assert send(note('🦔' * 1000)) == 204, 'the longest note, all emoji'
        assert send(note('a' * 1001)) == 400
        assert send(note('  ')) == 400
        assert send(note('\ud83e')) == 400, 'half an emoji'
        assert send('{"text": 5}') == 400
        assert send('nonsense') == 400
        assert send(note('hi'), 'text/plain') == 415, 'another website could send this'
        assert send('x' * 20000) == 413
        saved = [json.loads(l) for l in notes.read_text().splitlines()]
        assert [n['text'] for n in saved] == ['¡Más Bluey!\nplease 🦔', '🦔' * 1000]
        assert set(saved[0]) == {'at', 'text'}, 'only the words and the time are kept'
        assert notes.stat().st_mode & 0o077 == 0, 'only the owner can read the notes'
        with notes.open('ab') as f: f.truncate(5_000_001)
        assert send(note('one more')) == 507
    finally:
        server.terminate()
print('all good')
