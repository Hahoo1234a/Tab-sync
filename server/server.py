from http.server import BaseHTTPRequestHandler, HTTPServer
import os

DATA_FILE = os.path.expanduser("~/tabs.json")

class SyncHandler(BaseHTTPRequestHandler):
    def _set_headers(self):
        self.send_response(200)
        self.send_header("Content-type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_OPTIONS(self):
        self._set_headers()

    def do_GET(self):
        self._set_headers()
        if os.path.exists(DATA_FILE):
            with open(DATA_FILE, "rb") as f:
                self.wfile.write(f.read())
        else:
            self.wfile.write(b"[]")

    def do_POST(self):
        content_length = int(self.headers.get("Content-Length", 0))
        post_data = self.rfile.read(content_length)
        with open(DATA_FILE, "wb") as f:
            f.write(post_data)
        self._set_headers()
        self.wfile.write(b'{"status": "saved"}')

if __name__ == "__main__":
    os.system("termux-wake-lock")
    server = HTTPServer(("0.0.0.0", 8765), SyncHandler)
    print("LAN Tab Sync Server running on port 8765...")
    server.serve_forever()
