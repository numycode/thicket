"""Saves notes from the site's feedback box, one JSON line each, and passes /account to accounts.py. Setup is in CLAUDE.md, "Feedback" and "Logging in".

Run: python3 feedback.py path/to/feedback.jsonl [port]"""
import json, os, re, sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

import accounts

LONGEST = 1000       # characters in a note, same as maxlength in index.html
FULL = 5_000_000     # shortcut: stops saving at 5 MB (thousands of notes) so nobody can fill the disk; empty the file if it is reached


class Box(BaseHTTPRequestHandler):
    timeout = 10     # seconds before a stalled sender is dropped

    turn = Lock()    # one change to the logins or the notes at a time; reading what was sent isn't, so a slow sender holds up nobody

    def do_GET(self):  # browsers ask the old address which new one may use its passkeys, and want this type. The page at the old address asks if the new one works
        body = accounts.MOVED.read_bytes() if accounts.MOVED.exists() else b''
        self.send_response(200 if body else 404)
        self.send_header('Content-Type', 'application/json')
        if body: self.send_header('Access-Control-Allow-Origin', json.loads(body)['old'])
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        self.cookie, body = None, b''
        # Other websites can't send JSON here without the browser asking first, and that question gets refused.
        if self.headers.get_content_type() != 'application/json' or self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin':
            status = 415
        elif self.path.rstrip('/') == '/account':
            status, body = self.account()
        else:
            status = self.keep()
        self.send_response(status)
        if self.cookie is not None:
            self.send_header('Set-Cookie', f'__Host-thicket={self.cookie}; Path=/; Max-Age={accounts.YEAR if self.cookie else 0}; HttpOnly; Secure; SameSite=Strict')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def logins(self): return Path(self.server.path).with_name('accounts.db')

    def token(self):  # other apps on this machine share the cookies, and Python's own reader gives up at one it doesn't like
        cookie = re.search(r'(?:^|; *)__Host-thicket=([\w-]+)', self.headers['Cookie'] or '')
        return cookie[1] if cookie else ''

    def account(self):
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= accounts.BIGGEST + 5000:
                return 413, b''
            ask = json.loads(self.rfile.read(size))
            with self.turn:
                reply, self.cookie = accounts.answer(self.logins(), self.server.asked, ask, self.headers['Host'], self.token())
                if 'done' in reply:  # someone who may read the notes, for inbox.html
                    done, file = set(reply['done']), Path(self.server.path)
                    lines = file.read_text('utf-8', 'replace').split('\n') if file.exists() else []
                    reply = {'notes': [[line, accounts.scramble(line) in done] for line in lines if line]}
            return 200, json.dumps(reply).encode()
        except accounts.No as no:
            return no.args[0], b''
        except (TypeError, ValueError, KeyError, AttributeError, IndexError):
            return 400, b''
        except Exception as e:
            print('logging in is broken:', repr(e), file=sys.stderr)
            return 500, b''

    def keep(self):
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= LONGEST * 12 + 100:  # one emoji can take 12 bytes in JSON
                return 413
            text = json.loads(self.rfile.read(size))['text'].strip()
        except (TypeError, ValueError, KeyError, AttributeError):
            return 400
        if not 0 < len(text) <= LONGEST:
            return 400
        try:
            with self.turn:
                who = accounts.signature(self.logins(), self.token())
        except Exception as e:  # the note matters more than who wrote it
            print('could not look up a login:', repr(e), file=sys.stderr)
            who = {}
        # Only the words, the time and the Thicket login, if there is one. Who Tailscale says sent it is never written down.
        line = json.dumps({'at': datetime.now().isoformat(' ', 'minutes'), **who, 'text': text}, ensure_ascii=False)
        try:
            line = (line + '\n').encode()
        except UnicodeEncodeError:  # half an emoji
            return 400
        try:
            with self.turn, open(self.server.path, 'ab') as f:
                if f.tell() > FULL:
                    return 507
                f.write(line)
        except OSError as e:
            print('could not save a note:', e, file=sys.stderr)
            return 500
        return 204


if __name__ == '__main__':
    os.umask(0o077)  # only the service's own user can read the notes
    server = ThreadingHTTPServer(('127.0.0.1', int(sys.argv[2]) if len(sys.argv) > 2 else 8090), Box)
    server.path = sys.argv[1]
    server.asked = {}  # passkey challenges that are waiting for an answer
    server.serve_forever()
