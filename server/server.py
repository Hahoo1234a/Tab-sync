#!/usr/bin/env python3
"""
LAN Tab Sync - zero-dependency relay server.

Stores an array of tab URLs in tabs.json and serves it over HTTP with CORS
headers so the browser extension can POST (sync up) / GET (sync down).

Usage:
    python3 server.py [--port 8765] [--host 0.0.0.0] [--data ~/tabs.json]
"""

import argparse
import json
import os
import ssl
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DEFAULT_PORT = 8765
DEFAULT_HOST = "0.0.0.0"
DEFAULT_DATA_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tabs.json")
ENDPOINT = "/tabs"          # canonical endpoint; "/" kept for backwards compat
MAX_BODY_BYTES = 1 * 1024 * 1024   # 1 MiB cap on POST body
MAX_URLS = 5000                    # cap on number of URLs per sync
MAX_TITLE_BYTES = 500              # cap on title length per entry

_lock = threading.Lock()
DATA_FILE = DEFAULT_DATA_FILE
AUTH_TOKEN = None


def _atomic_write(path, data_bytes):
    """Write data to path atomically (temp file + rename) so a crash mid-write
    never leaves a truncated/corrupt tabs.json."""
    directory = os.path.dirname(os.path.abspath(path)) or "."
    fd, tmp_path = tempfile.mkstemp(dir=directory, prefix=".tabs-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data_bytes)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, path)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _read_tabs():
    """Return the stored tabs as a list of objects [{url, title}].
    A missing file yields [].
    Raises ValueError if the file exists but is unreadable/corrupt.
    Backward compat: if stored entry is a plain string, treat its title as the URL itself.
    """
    if not os.path.exists(DATA_FILE):
        return []
    with open(DATA_FILE, "rb") as f:
        raw = f.read()
    if not raw.strip():
        return []
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as exc:
        raise ValueError("data file is corrupt: %s" % exc)
    if not isinstance(parsed, list):
        raise ValueError("data file does not contain a JSON array")
    result = []
    for item in parsed:
        if isinstance(item, str):
            # Backward compat: old format was plain URL string
            result.append({"url": item, "title": item})
        elif isinstance(item, dict) and isinstance(item.get("url", ""), str):
            url = item["url"]
            title = item.get("title", "")
            if not isinstance(title, str):
                title = url
            result.append({"url": url, "title": title})
        # silently skip malformed entries
    return result


def _validate_payload(data_bytes):
    """Validate a POST body. Returns (ok, message, normalized_bytes).
    Accepts either:
      - array of strings: ["http://..."]
      - array of objects: [{"url": "http://...", "title": "Page Title"}]
    Returns normalized array of objects with both fields.
    """
    if len(data_bytes) > MAX_BODY_BYTES:
        return False, "payload too large (max %d bytes)" % MAX_BODY_BYTES, None
    if not data_bytes.strip():
        return False, "empty body", None
    try:
        parsed = json.loads(data_bytes.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return False, "body must be valid JSON", None
    if not isinstance(parsed, list):
        return False, "body must be a JSON array", None
    if len(parsed) > MAX_URLS:
        return False, "too many URLs (max %d)" % MAX_URLS, None
    cleaned = []
    for item in parsed:
        if isinstance(item, str):
            # Backward compat: plain URL string
            url = item.strip()
            if not url.lower().startswith(("http://", "https://")):
                return False, "only http/https URLs are allowed", None
            cleaned.append({"url": url, "title": url})
        elif isinstance(item, dict):
            # New format: object with url and optional title
            url = (item.get("url", "") or "").strip()
            if not url.lower().startswith(("http://", "https://")):
                return False, "only http/https URLs are allowed", None
            title = (item.get("title", "") or "").strip()
            if len(title) > MAX_TITLE_BYTES:
                title = title[:MAX_TITLE_BYTES]
            if not title:
                title = url
            cleaned.append({"url": url, "title": title})
        else:
            return False, "array items must be URL strings or objects with url/title", None
    return True, "ok", json.dumps(cleaned).encode("utf-8")


class SyncHandler(BaseHTTPRequestHandler):
    server_version = "LanTabSync/1.5"

    def _set_headers(self, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.end_headers()

    def _check_auth(self):
        """Check Authorization header for Bearer token.
        Returns True if auth passes (or no token configured), False if auth fails.
        On failure, sends 401 response."""
        global AUTH_TOKEN
        if AUTH_TOKEN is None or AUTH_TOKEN == "":
            return True  # No auth configured, allow all
        auth_header = self.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            self._reply(401, json.dumps({"error": "unauthorized"}).encode("utf-8"))
            return False
        token = auth_header[7:]  # strip "Bearer "
        if token != AUTH_TOKEN:
            self._reply(401, json.dumps({"error": "unauthorized"}).encode("utf-8"))
            return False
        return True

    def _reply(self, status, payload_bytes):
        self._set_headers(status)
        self.wfile.write(payload_bytes)

    def _is_known_path(self):
        path = self.path.split("?", 1)[0].rstrip("/") or "/"
        return path in ("/", ENDPOINT)

    def do_OPTIONS(self):
        if self._is_known_path():
            self._set_headers(200)
        else:
            self._reply(404, b'{"error": "not found"}')

    def do_GET(self):
        if not self._is_known_path():
            self._reply(404, b'{"error": "not found"}')
            return
        if not self._check_auth():
            return
        try:
            with _lock:
                tabs = _read_tabs()
        except ValueError as exc:
            self.log_message("GET failed: %s", exc)
            self._reply(500, json.dumps({"error": str(exc)}).encode("utf-8"))
            return
        self._reply(200, json.dumps(tabs).encode("utf-8"))

    def do_POST(self):
        if not self._is_known_path():
            self._reply(404, b'{"error": "not found"}')
            return
        if not self._check_auth():
            return

        try:
            content_length = int(self.headers.get("Content-Length", 0))
        except (TypeError, ValueError):
            content_length = -1
        if content_length < 0:
            self._reply(400, b'{"error": "invalid Content-Length"}')
            return
        if content_length > MAX_BODY_BYTES:
            self._reply(413, b'{"error": "payload too large"}')
            return

        post_data = self.rfile.read(content_length)
        ok, message, normalized = _validate_payload(post_data)
        if not ok:
            self._reply(400, json.dumps({"error": message}).encode("utf-8"))
            return

        try:
            with _lock:
                _atomic_write(DATA_FILE, normalized)
        except OSError as exc:
            self.log_message("POST write failed: %s", exc)
            self._reply(500, json.dumps({"error": "write failed"}).encode("utf-8"))
            return

        count = len(json.loads(normalized.decode("utf-8")))
        self._reply(200, json.dumps({"status": "saved", "count": count}).encode("utf-8"))

    def log_message(self, fmt, *args):
        sys.stderr.write("[lan-sync] %s - %s\n" % (self.address_string(), fmt % args))


def main():
    global DATA_FILE, AUTH_TOKEN

    parser = argparse.ArgumentParser(description="LAN Tab Sync relay server")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--data", default=DEFAULT_DATA_FILE,
                        help="path to the tabs JSON file (default: tabs.json next to server.py)")
    parser.add_argument("--no-wake-lock", action="store_true",
                        help="skip termux-wake-lock even on Termux")
    parser.add_argument("--ssl-cert", default=None,
                        help="path to SSL certificate file (enables HTTPS on port+1)")
    parser.add_argument("--ssl-key", default=None,
                        help="path to SSL private key file (enables HTTPS on port+1)")
    parser.add_argument("--auth-token", default=None,
                        help="Bearer token required for GET/POST /tabs (optional)")
    args = parser.parse_args()

    DATA_FILE = os.path.expanduser(args.data)
    AUTH_TOKEN = args.auth_token

    # Keep Termux awake when available, but never crash elsewhere.
    if not args.no_wake_lock and "com.termux" in os.environ.get("PREFIX", ""):
        try:
            os.system("termux-wake-lock")
        except Exception:
            pass

    # Fail fast if the existing data file is corrupt rather than at first request.
    try:
        _read_tabs()
    except ValueError as exc:
        print("WARNING: %s (%s) - first successful sync will overwrite it" % (DATA_FILE, exc))

    httpd = ThreadingHTTPServer((args.host, args.port), SyncHandler)
    print("LAN Tab Sync Server running on http://%s:%d%s (data: %s)"
          % (args.host, args.port, ENDPOINT, DATA_FILE))

    https_server = None
    if args.ssl_cert and args.ssl_key:
        https_port = args.port + 1
        https_server = ThreadingHTTPServer((args.host, https_port), SyncHandler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(args.ssl_cert, args.ssl_key)
        https_server.socket = context.wrap_socket(https_server.socket, server_side=True)
        https_thread = threading.Thread(target=https_server.serve_forever, daemon=True)
        https_thread.start()
        print("HTTPS server running on https://%s:%d%s"
              % (args.host, https_port, ENDPOINT))

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
    finally:
        httpd.server_close()
        if https_server:
            https_server.server_close()


if __name__ == "__main__":
    main()
