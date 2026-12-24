"""Saves notes from the site's feedback box, one JSON line each. Setup is in CLAUDE.md, "Feedback".

Run: python3 feedback.py path/to/feedback.jsonl [port]"""
import json, os, sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer

LONGEST = 1000       # characters in a note, same as maxlength in index.html
FULL = 5_000_000     # shortcut: stops saving at 5 MB (thousands of notes) so nobody can fill the disk; empty the file if it is reached


class Box(BaseHTTPRequestHandler):
    timeout = 10     # seconds before a stalled sender is dropped

    def do_POST(self):
        self.send_response(self.keep())
        self.send_header('Content-Length', '0')
        self.end_headers()

    def keep(self):
        # Other websites can't send JSON here without the browser asking first, and that question gets refused.
        if self.headers.get_content_type() != 'application/json':
            return 415
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= LONGEST * 12 + 100:  # one emoji can take 12 bytes in JSON
                return 413
            text = json.loads(self.rfile.read(size))['text'].strip()
        except (TypeError, ValueError, KeyError, AttributeError):
            return 400
        if not 0 < len(text) <= LONGEST:
            return 400
        # Only the words and the time. Who sent it is never written down.
        line = json.dumps({'at': datetime.now().isoformat(' ', 'minutes'), 'text': text}, ensure_ascii=False)
        try:
            line = (line + '\n').encode()
        except UnicodeEncodeError:  # half an emoji
            return 400
        try:
            with open(self.server.path, 'ab') as f:
                if f.tell() > FULL:
                    return 507
                f.write(line)
        except OSError as e:
            print('could not save a note:', e, file=sys.stderr)
            return 500
        return 204


if __name__ == '__main__':
    os.umask(0o077)  # only the service's own user can read the notes
    server = HTTPServer(('127.0.0.1', int(sys.argv[2]) if len(sys.argv) > 2 else 8090), Box)
    server.path = sys.argv[1]
    server.serve_forever()
