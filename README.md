# LAN Tab Sync

Lightweight, self-hosted tab synchronization between desktop browsers over your
local network. An always-on device (e.g., an Android phone running Termux)
hosts a zero-dependency Python relay; a Manifest V3 browser extension pushes
and pulls the set of open tabs.

Works on **Chromium, Brave, and Firefox** (Firefox 121+, which added MV3
`action` support). The same `extension/` folder loads unpacked in all three.

## Features

- **↑ Sync Up** — collects the current window's tabs, unwraps suspended tabs
  from extensions like *Open Tab Suspender Pro* (`chrome-extension://…?uri=` /
  `?url=` / `?u=` links, including double-encoded and fragment-stashed forms),
  keeps only `http(s)` URLs, deduplicates them, and POSTs the array to the
  server.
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
- Optional title encoding: entries may be stored as `"https://page || Title"`
  and are parsed back into URL + display title by both Preview and Sync Down.

## Server

Requires Python 3.7+ (standard library only — no pip installs).

```bash
python3 server/server.py                 # defaults: 0.0.0.0:8765, tabs.json next to script
python3 server/server.py --port 9000     # custom port
python3 server/server.py --data ~/tabs.json
```

On Termux, `termux-wake-lock` is invoked automatically when detected (disable
with `--no-wake-lock`).

Endpoints (both accept `GET`, `POST`, `OPTIONS`; CORS is open for the extension):

| Path        | Behavior                                                                       |
|-------------|--------------------------------------------------------------------------------|
| `/` or `/tabs` | `GET` returns the JSON array (empty array if nothing saved); `POST` replaces it |
| anything else  | `404`                                                                          |

POST bodies are validated: must be a JSON array of http/https URL strings,
≤ 1 MiB and ≤ 5000 entries. Writes are atomic (temp file + rename), so a crash
can never corrupt `tabs.json`. The server is threaded, so concurrent syncs from
multiple machines are safe. Corrupt data files return a clear 500 instead of
crashing the handler.

### Firewall note

Allow inbound TCP on the chosen port from your LAN subnet, e.g.:

```bash
# example, adjust interface/port
sudo ufw allow from 192.168.1.0/24 to any port 8765 proto tcp
```

## Extension

### Chromium / Brave

1. Open `chrome://extensions` (or `brave://extensions`).
2. Enable **Developer mode** → **Load unpacked** → select the `extension/` folder.
3. Click the toolbar icon and enter the server address, e.g.
   `192.168.1.50:8765` (scheme optional, defaults to `http://`).
4. Use **↑ Sync Up** on one machine, **👁 Preview** / **↓ Sync Down** on another.

### Firefox

Same folder loads in Firefox — Manifest V3 is fully supported since
**Firefox 121** (older builds ignore the `action` key and won't show the popup;
upgrade if the toolbar icon doesn't appear).

1. Open `about:debugging#/runtime/this-firefox`.
2. **Load Temporary Add-on…** → pick `extension/manifest.json`.
   (Temporary add-ons are unloaded when Firefox restarts; for a permanent
   install load it as a signed/unsigned dev build via `about:config` →
   `xpinstall.signatures.required = false` in Developer Edition/Nightly, or
   submit to AMO.)
3. Configure the server address in the popup as above.

The manifest includes `browser_specific_settings.gecko` (add-on ID and
`strict_min_version: 121.0`), which Firefox requires for installation.

### Publishing status

The extension is currently **unpublished**: there are no store listings yet.
To distribute beyond local "load unpacked/temporary" installs:

- **Firefox Add-ons (AMO)** — zip the contents of `extension/` (manifest at
  the zip root, not the folder itself) and submit for unlisted/listed review.
  Unlisted does not require full review for side-loading via `web-ext sign`.
- **Chrome Web Store / Brave** — Chrome Web Store listing also makes it
  installable in Brave. Requires a one-time $5 developer registration.

Local development/testing:

```bash
npx web-ext build --s ./extension          # packages for Firefox
```

## Security

This relay stores your browsing history in plain text and speaks unauthenticated
HTTP. It is intended for a trusted home/LAN environment only — do not expose it
to the internet or untrusted networks.

## Files

```
server/server.py        relay server (stdlib only)
extension/manifest.json MV3 manifest (Chromium/Brave/Firefox)
extension/popup.html    popup UI: setup, sync buttons, preview list
extension/popup.js      sync logic, suspender sanitising, preview rendering
LICENSE                 MIT
```

## Changelog (current: v1.5)

- **v1.5** — Per-tab **Open** buttons in the preview list; preview rendering
  unified behind one code path shared with post-Sync-Down refresh; Firefox
  support (MV3 `action`, `browser_specific_settings.gecko`, removed
  `target="_blank"` links which Firefox popups block).
- **v1.4** — 👁 Preview Server Tabs button; Sync Down now sanitises Open Tab
  Suspender Pro tabs when checking what's already open; canonical URL matching
  (fragments/trailing slashes) fixes duplicate opens.
- **v1.3** — Hardened server (atomic writes, payload validation, threading,
  configurable port/host/data path, Termux wake-lock); race-free popup init.
