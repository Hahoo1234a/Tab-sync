# LAN Tab Sync

Lightweight, self-hosted tab synchronization between desktop browsers over your
local network. An always-on device (e.g., an Android phone running Termux,
a Raspberry Pi, or a home server) hosts a zero-dependency Python relay; a
Manifest V3 browser extension pushes and pulls the set of open tabs.

Works on **Chromium, Brave, Edge, Vivaldi, and Firefox** (Firefox 121+, which
added MV3 `action` support). The same `extension/` folder loads unpacked in all
browsers.

---

## Features

### Core Sync

- **↑ Sync Up** — collects the current window's tabs, unwraps suspended tabs
  from extensions like *Open Tab Suspender Pro* (`chrome-extension://…?uri=` /
  `?url=` / `?u=` links, including double-encoded and fragment-stashed forms),
  keeps only `http(s)` URLs, deduplicates them (canonical URL matching: ignores
  fragments `#…` and trailing slashes), and POSTs the array to the server.
- **↓ Sync Down** — GETs the saved URL list, checks what is *already open on
  this machine* (suspended copies count as open; fragments and trailing-slash
  differences are ignored), then opens only the missing tabs in the background.
  Existing tabs are never closed. Tabs are created in parallel batches of 10.
- **👁 Preview Server Tabs** — fetches and displays the tabs currently stored
  on the server *without* opening anything:
  - Each row shows the page title (or hostname) with the full URL on hover.
  - A green **new** badge marks tabs not open here; a grey **open** badge marks
    ones that already are (greyed-out link).
  - Header shows `(N total, M open here)`; long lists are capped at 200 rows
    with a "… X more" note.
  - Every row has an **Open** button that opens just that single tab in the
    background and flips its badge to "open" live. (Links deliberately do not
    use `target="_blank"` — Firefox popups block it as a simulated click — so
    opening always goes through `tabs.create`, consistent across browsers.)
  - Closing the popup or pressing ✕ clears the preview; Sync Down refreshes an
    open preview so newly opened tabs show "open".
- **👁 View Saved Tabs** — local toggle that fetches and renders the server's
  tab list in a simple scrollable list inside the popup, with per-tab **Open**
  buttons (same logic as preview).

### Data Format

- The server stores an array of objects: `[{"url": "...", "title": "..."}, …]`
- Legacy string format `["https://…"]` is still accepted and automatically
  upgraded on write.
- Optional title encoding in legacy strings: `"https://page || Title"` is parsed
  back into URL + display title by both Preview and Sync Down.

### Authentication (NEW in v1.5)

- **Bearer token authentication** — optional `--auth-token` on the server;
  extension stores and sends `Authorization: Bearer <token>` header.
- When no token is configured on the server, it accepts all requests (backward
  compatible).
- When a token is configured, all `GET /tabs` and `POST /tabs` requests require
  the correct `Authorization: Bearer <token>` header; missing/incorrect tokens
  receive `401 Unauthorized` with JSON error body `{"error":"unauthorized"}`.
- CORS headers include `Authorization` so browsers allow the header cross-origin.

### HTTPS / TLS (NEW in v1.5)

- **Built-in HTTPS support** — `--ssl-cert` and `--ssl-key` arguments enable
  an HTTPS server on `port+1` (e.g., HTTP on 8765 → HTTPS on 8766).
- **Certificate generator** — `generate_certs.py` creates a local Root CA and
  a server certificate with Subject Alternative Names (SAN) for:
  - `localhost` (DNS)
  - `127.0.0.1` (IP)
  - Your LAN IP (default `192.168.1.100`, configurable via `--ip`)
- **Trust store instructions** — the script prints manual steps to import the
  Root CA (`ca.pem`) into Firefox, Windows, macOS, and Linux system stores.
- Extension seamlessly accepts `https://` server URLs.

### Server Robustness

- **Zero dependencies** — Python 3.7+ standard library only (`http.server`,
  `threading`, `json`, `tempfile`, `argparse`, `ssl`).
- **Threaded** — `ThreadingHTTPServer` handles concurrent syncs from multiple
  machines safely.
- **Atomic writes** — temp file + `os.replace()` crash-safe storage.
- **Validation** — POST body ≤ 1 MiB, ≤ 5000 URLs, only `http://` / `https://`
  URLs accepted; malformed entries skipped.
- **Termux support** — auto-invokes `termux-wake-lock` on Android (disable with
  `--no-wake-lock`).
- **Corrupt file handling** — warns on startup if `tabs.json` is unreadable
  rather than crashing on first request.

---

## Quick Start

### 1. Server Setup

```bash
# Default: HTTP on 0.0.0.0:8765, data file at server/tabs.json
python3 server/server.py

# Custom port and data location
python3 server/server.py --port 9000 --data ~/lan-tabs.json

# With authentication (optional but recommended on shared LANs)
python3 server/server.py --auth-token "your-secret-token-here"

# With HTTPS (see "HTTPS Setup" below for certificates)
python3 server/server.py --ssl-cert server.pem --ssl-key server.key
```

**Firewall (Linux/UFW example):**
```bash
# Adjust subnet and port to your LAN
sudo ufw allow from 192.168.1.0/24 to any port 8765 proto tcp
# If using HTTPS, also allow the HTTPS port (port+1):
sudo ufw allow from 192.168.1.0/24 to any port 8766 proto tcp
```

### 2. Extension Installation

#### Chromium / Brave / Edge / Vivaldi

1. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`, `vivaldi://extensions`).
2. Enable **Developer mode** (toggle top-right).
3. Click **Load unpacked** → select the `extension/` folder.
4. Click the toolbar extension icon → enter server address:
   - `192.168.1.50:8765` (scheme optional, defaults to `http://`)
   - `https://192.168.1.50:8766` (if using HTTPS)
   - **Auth Token** (if server uses `--auth-token`): enter the same token
5. Click **Save Server**.
6. Use **↑ Sync Up** on one machine, **👁 Preview** / **↓ Sync Down** on another.

#### Firefox (121+)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** → pick `extension/manifest.json`.
   - Temporary add-ons unload when Firefox restarts.
   - For permanent install: use Firefox Developer Edition/Nightly, set
     `xpinstall.signatures.required = false` in `about:config`, then install
     the signed `.xpi` (see "Publishing" below), or submit to AMO.
3. Configure the server address in the popup as above.

---

## HTTPS Setup (Recommended for Auth)

> **Why?** If you use `--auth-token`, the token travels in plaintext over HTTP.
> HTTPS encrypts the token and the tab list in transit.

### 1. Generate Certificates

```bash
# From the project root (where generate_certs.py lives)
python3 generate_certs.py --ip 192.168.1.100
# Replace 192.168.1.100 with your server's actual LAN IP
```

This creates four files in the current directory:
- `ca.pem` — Root CA certificate (**import this** into your trust stores)
- `ca.key` — Root CA private key (keep secure!)
- `server.pem` — Server certificate (signed by the Root CA)
- `server.key` — Server private key

### 2. Trust the Root CA

**Firefox** (uses its own trust store):
1. Settings → Privacy & Security → Certificates → View Certificates
2. Authorities tab → Import… → select `ca.pem`
3. Check **Trust this CA to identify websites** → OK

**Windows** (requires Admin):
- PowerShell:
  ```powershell
  Import-Certificate -FilePath 'ca.pem' -CertStoreLocation Cert:\LocalMachine\Root
  ```
- Or: `mmc.exe` → File → Add/Remove Snap-in → Certificates → Computer Account →
  Local Computer → Trusted Root Certification Authorities → Certificates →
  Right-click → All Tasks → Import → `ca.pem`

**macOS** (requires Admin):
```bash
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.pem
```
Or double-click `ca.pem` → Keychain Access → System keychain → Always Trust.

**Linux** (Debian/Ubuntu):
```bash
sudo cp ca.pem /usr/local/share/ca-certificates/lan-tab-sync.crt
sudo update-ca-certificates
```
Fedora/RHEL:
```bash
sudo cp ca.pem /etc/pki/ca-trust/source/anchors/lan-tab-sync.crt
sudo update-ca-trust
```
Arch:
```bash
sudo trust anchor --store ca.pem
```

### 3. Run Server with HTTPS

```bash
python3 server/server.py --ssl-cert server.pem --ssl-key server.key
# HTTP on :8765, HTTPS on :8766
# With auth:
python3 server/server.py --ssl-cert server.pem --ssl-key server.key --auth-token "your-secret-token"
```

### 4. Use HTTPS in Extension

Enter the HTTPS URL in the extension popup:
```
https://192.168.1.100:8766
```
The extension automatically sends the `Authorization` header if you've saved
an Auth Token.

---

## Detailed Usage

### Sync Up (↑)
- Queries tabs in the **current window**.
- Unwraps suspended tabs (Open Tab Suspender Pro, etc.).
- Deduplicates by canonical URL (ignores `#fragment` and trailing `/`).
- POSTs `[{"url": "...", "title": "Page Title"}, …]` to server.
- Shows `Saved N tab(s) ↑` on success.

### Sync Down (↓)
- GETs array from server.
- Builds clean entries via `buildServerEntries()` (handles both legacy strings
  and `{url,title}` objects, unwraps suspenders, deduplicates).
- Compares against tabs currently open **in the current window** (also unwrapped).
- Opens only missing tabs in background (`active: false`), batched 10 at a time.
- Never closes existing tabs.
- If preview panel is open, refreshes badges to "open".
- Shows `Opened N tab(s) ↓ · M already open here`.

### Preview (👁 Preview Server Tabs)
- Fetches and renders server tabs with per-tab **Open** buttons.
- Green **new** badge = not open here; grey **open** badge = already open.
- Clicking **Open** creates the tab and flips the badge live.
- Header shows `(total, open here)`.

### View Saved Tabs (👁 View Saved Tabs)
- Toggles a simple scrollable list inside the popup.
- Each row: title + **Open** button.
- Same fetch/sanitise logic as Preview.

### Change Server (⚙ Gear Icon)
- Returns to setup view with current server/token pre-filled.
- Edit and click **Save Server** (or press Enter in server input).

---

## Server CLI Reference

```bash
python3 server/server.py [options]

Options:
  --port PORT           Port to listen on (default: 8765)
  --host HOST           Bind address (default: 0.0.0.0)
  --data PATH           Path to tabs.json (default: server/tabs.json)
  --no-wake-lock        Skip termux-wake-lock even on Termux
  --ssl-cert PATH       SSL certificate file (enables HTTPS on port+1)
  --ssl-key PATH        SSL private key file (enables HTTPS on port+1)
  --auth-token TOKEN    Bearer token for GET/POST /tabs (optional)
```

**Endpoints:**

| Method | Path | Description |
|--------|------|-------------|
| GET    | `/` or `/tabs` | Returns JSON array of `{url,title}` objects |
| POST   | `/` or `/tabs` | Replaces stored array (validates, atomically writes) |
| OPTIONS| `/` or `/tabs` | CORS preflight |
| *      | other | 404 |

**Response headers:**
- `Access-Control-Allow-Origin: *`
- `Access-Control-Allow-Methods: GET, POST, OPTIONS`
- `Access-Control-Allow-Headers: Content-Type, Authorization`
- `Content-Type: application/json`

**Error responses:** JSON `{"error": "..."}` with appropriate HTTP status.

---

## Extension Details

### Manifest (extension/manifest.json)
- Manifest V3, version **1.5**
- Permissions: `tabs`, `storage`
- Host permissions: `<all_urls>` (http/https)
- Action popup: `popup.html`
- Firefox config: `browser_specific_settings.gecko` with ID and `strict_min_version: 121.0`

### Storage (chrome.storage.local)
Keys:
- `serverUrl` — normalized origin (e.g., `http://192.168.1.50:8765`)
- `authToken` — Bearer token string (empty if none)

### Network
- All requests go to `serverUrl` (the origin, no path appended).
- `GET /tabs` for sync down / preview.
- `POST /tabs` for sync up.
- Headers: `Content-Type: application/json` always; `Authorization: Bearer <token>` if `authToken` is set.

---

## Project Structure

```
/home/hahoo/sync-extension-chromium/
├── .git/
├── .gitignore
├── AGENTS.md              # AI agent instructions
├── LICENSE                # MIT
├── README.md              # This file
├── extension.pem          # Extension signing key (private, not committed)
├── 1.0.crx                # Packed extension v1.0 (artifact)
├── 1.1.crx                # Packed extension v1.1 (artifact)
├── extension/             # Browser extension (Manifest V3)
│   ├── manifest.json      # Extension config (name, version, permissions)
│   ├── popup.html         # UI: server input, token input, sync buttons, status
│   └── popup.js           # Core logic: sync up/down, preview, tab handling
├── server/                # Python relay server (stdlib only)
│   └── server.py          # Threaded HTTP/HTTPS server, atomic JSON storage
└── generate_certs.py      # Root CA + server cert generator (requires cryptography)
```

---

## Security Model

> ⚠️ **Trusted LAN only** — do not expose to the internet or untrusted networks.

- **Without `--auth-token` and HTTPS:** No authentication, no encryption (plain HTTP).
  Browsing history stored in plaintext `tabs.json`. CORS `*` allows any origin to
  read/write. Intended for home LAN behind a firewall.
- **With `--auth-token` + HTTPS:** Token authentication + TLS encryption.
  Root CA is self-signed; you must manually trust it on each client device.
  The token is a shared secret — treat it like a password.

---

## Publishing the Extension (Optional)

The extension is currently **unpublished** — local "load unpacked" only.

### Firefox Add-ons (AMO)
```bash
# From project root
cd extension
zip -r ../lan-tab-sync-firefox.zip . -x "*.DS_Store"
# Submit lan-tab-sync-firefox.zip to addons.mozilla.org (unlisted for side-loading)
```
Firefox requires `web-ext sign` for unlisted distribution:
```bash
npx web-ext sign --s ./extension --api-key $AMO_KEY --api-secret $AMO_SECRET
```

### Chrome Web Store / Brave
1. Zip `extension/` contents (manifest at zip root).
2. Submit to Chrome Web Store Developer Dashboard ($5 one-time registration).
3. Once published, it's installable in Chrome, Brave, Edge, Vivaldi.

---

## Changelog

### v1.5 (current)
- **Authentication:** `--auth-token` server arg; token input in extension; `Authorization: Bearer` header on all requests.
- **HTTPS:** `--ssl-cert`/`--ssl-key` enable HTTPS on `port+1`; CORS allows `Authorization` header.
- **Certificate generator:** `generate_certs.py` creates Root CA + server cert with SANs for `localhost`, `127.0.0.1`, and configurable LAN IP; prints trust-store instructions for Firefox/Windows/macOS/Linux.
- **Extension:** `https://` URLs accepted; token saved/retrieved via `chrome.storage.local`.
- **Server:** Version bumped to `LanTabSync/1.5`.

### v1.4
- **Preview Server Tabs** button with per-tab Open buttons, badges, live refresh.
- **Sync Down** now sanitises Open Tab Suspender Pro tabs when checking what's already open.
- Canonical URL matching (ignores fragments/trailing slashes) fixes duplicate opens.
- `buildServerEntries()` unified for Preview + Sync Down.

### v1.3
- Hardened server: atomic writes, payload validation, threading, configurable port/host/data path, Termux wake-lock.
- Race-free popup init (buttons disabled until config loaded).

### v1.2 / v1.1 / v1.0
- Initial releases; basic sync up/down, suspended tab unwrapping.

---

## License

MIT — see `LICENSE` file.

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| "Server unreachable" | Check server is running, firewall allows port, same LAN, correct IP:port in extension |
| "401 Unauthorized" | Server has `--auth-token` but extension token is missing/wrong; update token in extension popup |
| HTTPS "certificate not trusted" | Import `ca.pem` into your browser/system trust store (see HTTPS Setup) |
| Firefox: "Could not establish connection" | Firefox 121+ required; check `about:debugging` shows add-on loaded |
| Tabs not opening on Sync Down | Check browser allows popups for the extension; try **Preview → Open** per tab |
| "Extension context invalidated" | Reload extension in `chrome://extensions` after code changes |

---

## Development

### Pack Extension (Chromium)
1. `chrome://extensions` → Developer mode → **Pack extension**
2. Select `extension/` folder + `extension.pem` → creates `.crx` and updates `.pem`

### Version Bump
Edit `extension/manifest.json` `"version"` before packing.

### Test Server Locally
```bash
curl http://localhost:8765/tabs
curl -X POST http://localhost:8765/tabs -H "Content-Type: application/json" -d '[{"url":"https://example.com","title":"Example"}]'
# With auth:
curl -H "Authorization: Bearer your-token" http://localhost:8765/tabs
```

### View Stored Tabs
```bash
cat server/tabs.json
# or custom --data path
cat ~/lan-tabs.json
```

---

*Self-hosted, zero-dependency, your LAN, your tabs.*