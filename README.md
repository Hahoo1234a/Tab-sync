# LAN Tab Sync

Lightweight, self-hosted tab synchronization between desktop Chromium/Brave
machines over your local network. An always-on device (e.g., an Android phone
running Termux) hosts a zero-dependency Python relay; a Manifest V3 browser
extension pushes and pulls the set of open tabs.

- **Sync Up** — collects the current window's tabs (unwrapping suspended tabs
  from extensions like Tab Suspender Pro), deduplicates them, and POSTs the URL
  array to the server.
- **Sync Down** — GETs the saved URL array, checks which pages are *already
  open on this machine* (sanitising Open Tab Suspender Pro tabs back into their
  real URLs first, and ignoring fragments/trailing-slash differences), then
  opens only the missing ones in the background — existing tabs are never closed.

## Server

Requires Python 3.7+ (standard library only).

```bash
python3 server/server.py                 # defaults: 0.0.0.0:8765, tabs.json next to script
python3 server/server.py --port 9000     # custom port
python3 server/server.py --data ~/tabs.json
```

On Termux, `termux-wake-lock` is invoked automatically when detected (disable
with `--no-wake-lock`).

Endpoints (both accept `GET`, `POST`, `OPTIONS`; CORS is open for the extension):

| Path        | Behavior                                                    |
|-------------|-------------------------------------------------------------|
| `/` or `/tabs` | `GET` returns the JSON array (empty array if nothing saved); `POST` replaces it |
| anything else  | `404`                                                     |

POST bodies are validated: must be a JSON array of http/https URL strings,
≤ 1 MiB and ≤ 5000 entries. Writes are atomic (temp file + rename), so a crash
can never corrupt `tabs.json`. The server is threaded, so concurrent syncs from
multiple machines are safe.

### Firewall note

Allow inbound TCP on the chosen port from your LAN subnet, e.g.:

```bash
# example, adjust interface/port
sudo ufw allow from 192.168.1.0/24 to any port 8765 proto tcp
```

## Extension

1. Open your browser → `chrome://extensions` (or `brave://extensions`).
2. Enable **Developer mode** → **Load unpacked** → select the `extension/` folder.
3. Click the toolbar icon and enter the server address, e.g.
   `192.168.1.50:8765` (scheme optional, defaults to `http://`).
4. Use **↑ Sync Up** on one machine, **↓ Sync Down** on another.

## Security

This relay stores your browsing history in plain text and speaks unauthenticated
HTTP. It is intended for a trusted home/LAN environment only — do not expose it
to the internet or untrusted networks.

## Files

```
server/server.py      relay server (stdlib only)
extension/manifest.json
extension/popup.html
extension/popup.js
```
