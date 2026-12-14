"use strict";

/* ---------- DOM ---------- */
const setupView = document.getElementById("setup-view");
const mainView = document.getElementById("main-view");
const serverInput = document.getElementById("server-input");
const tokenInput = document.getElementById("token-input");
const currentHostEl = document.getElementById("current-host");
const statusEl = document.getElementById("status");
const upBtn = document.getElementById("up");
const downBtn = document.getElementById("down");
const viewTabsBtn = document.getElementById("view-tabs");
const saveBtn = document.getElementById("save-cfg");
const gearBtn = document.getElementById("gear");
const previewBtn = document.getElementById("preview");
const previewPanel = document.getElementById("preview-panel");
const previewList = document.getElementById("preview-list");
const previewCloseBtn = document.getElementById("preview-close");
const openCountEl = document.getElementById("open-count");

let serverUrl = "";
let authToken = "";
let ready = false;   // true once the saved server address has been loaded

/* ---------- helpers ---------- */

// Normalise a URL for comparison/deduplication:
// - lowercase scheme + host
// - drop the fragment (#...) — it never changes what page loads
// - drop a lone trailing slash on an empty path (example.com/ == example.com)
// Query strings are kept intact so genuinely different pages stay different.
// Trailing slashes on the last path segment are also ignored, since browsers
// auto-append one after loading (e.g. reddit.com/r/linux -> .../linux/).
function canonicalUrl(url) {
    try {
        const u = new URL(url);
        if (!/^https?:$/.test(u.protocol)) return url;
        u.hash = "";
        let clean = u.href;
        // collapse "example.com/" and "example.com" to the same key
        clean = clean.replace(/\/$/, "");
        return clean;
    } catch (e) {
        return url;
    }
}

function normalizeServerInput(raw) {
    let clean = String(raw || "").trim().replace(/\/+$/, "");
    if (!clean) return null;
    if (!/^https?:\/\//i.test(clean)) clean = "http://" + clean;
    try {
        const u = new URL(clean);
        if (!u.hostname) return null;
        // reject things like "http://" or bare words with no dot/colon/port
        if (!/[.:]/.test(u.hostname) && u.hostname !== "localhost") return null;
        return u.origin; // strips any stray path
    } catch (e) {
        return null;
    }
}

function setBusy(busy) {
    upBtn.disabled = busy || !ready;
    downBtn.disabled = busy || !ready;
    previewBtn.disabled = busy || !ready;
}

function setStatus(text, kind = "") {
    statusEl.textContent = text;
    statusEl.dataset.kind = kind;
}

/* ---------- preview helpers (shared by Preview & Sync Down) ---------- */

// Turn the raw server array into a clean, de-duplicated list of entries:
// [{ url, key, title }] — suspended-tab wrappers are unwrapped, non-http(s)
// and duplicate entries dropped. `title` is the page title when the server
// provided one ("url||Title" format); otherwise the hostname.
function buildServerEntries(rawList) {
    const seen = new Set();
    const entries = [];
    for (const raw of rawList) {
        let url = null;
        let title = "";

        // Support BOTH legacy strings AND new {url, title} objects
        if (typeof raw === "string") {
            url = raw;
            const sep = raw.indexOf("||");
            if (sep !== -1) {
                const maybeUrl = raw.slice(0, sep).trim();
                const candidate = extractRealUrl(maybeUrl);
                if (candidate) {
                    url = candidate;
                    title = raw.slice(sep + 2).trim();
                } else {
                    url = raw.trim();
                }
            }
        } else if (raw && typeof raw === "object" && typeof raw.url === "string") {
            url = raw.url;
            if (typeof raw.title === "string") title = raw.title;
        } else {
            continue;
        }

        const real = extractRealUrl(url);
        if (!real) continue;

        const key = canonicalUrl(real);
        if (seen.has(key)) continue;
        seen.add(key);

        if (!title) {
            try {
                title = new URL(real).hostname.replace(/^www\./, "");
            } catch (e) {
                title = real;
            }
        }

        entries.push({ url: real, key, title });
    }
    return entries;
}

function clearPreview() {
    previewPanel.classList.add("hidden");
    previewList.textContent = "";
    openCountEl.textContent = "";
}

// Render (or re-render) the preview list. Entries are objects from
// buildServerEntries(); those whose key is in `openSet` get an "open" badge.
// Each row shows an "Open" button that opens just that tab in the background.
// Returns the number of entries already open here.
function renderPreview(entries, rawCount, openSet) {
    previewList.textContent = "";
    let openCount = 0;
    for (const e of entries) e.openHere = openSet.has(e.key);

    if (entries.length === 0) {
        const empty = document.createElement("div");
        empty.className = "preview-item";
        empty.textContent = rawCount
            ? "No syncable http(s) tabs on server"
            : "Server has no saved tabs yet";
        previewList.appendChild(empty);
    } else {
        const frag = document.createDocumentFragment();
        for (const e of entries.slice(0, PREVIEW_RENDER_LIMIT)) {
            frag.appendChild(makePreviewRow(e));
        }
        previewList.appendChild(frag);
        if (entries.length > PREVIEW_RENDER_LIMIT) {
            const more = document.createElement("div");
            more.className = "preview-item";
            more.textContent = `… ${entries.length - PREVIEW_RENDER_LIMIT} more`;
            previewList.appendChild(more);
        }
    }

    for (const e of entries) if (e.openHere) openCount++;
    openCountEl.textContent =
        `(${entries.length}${entries.length !== 1 ? "s" : ""}, ${openCount} open here)`;
    previewPanel.classList.remove("hidden");
    return openCount;
}

// Build one preview row: title link + open/new badge + "Open" action button.
function makePreviewRow(e) {
    const row = document.createElement("div");
    row.className = "preview-item";

    const link = document.createElement("a");
    link.className = "preview-link" + (e.openHere ? " open-here" : "");
    link.href = e.url;
    link.title = e.url;
    link.textContent = e.title || e.url;
    // Do NOT rely on target="_blank": Firefox popups block it as a simulated
    // click. Opening goes through chrome.tabs.create in the button handler.
    link.addEventListener("click", (ev) => ev.preventDefault());
    row.appendChild(link);

    const badge = document.createElement("span");
    badge.className = "badge " + (e.openHere ? "open" : "missing");
    badge.textContent = e.openHere ? "open" : "new";
    row.appendChild(badge);

    const openBtn = document.createElement("button");
    openBtn.className = "open-btn";
    openBtn.textContent = "Open";
    openBtn.title = e.url;
    openBtn.addEventListener("click", async () => {
        openBtn.disabled = true;
        try {
            await chrome.tabs.create({ url: e.url, active: false });
            e.openHere = true;
            link.classList.add("open-here");
            badge.className = "badge open";
            badge.textContent = "open";
            setStatus(`Opened: ${e.title || e.url}`);
            refreshOpenCount();
        } catch (err) {
            setStatus("Could not open tab", "error");
        } finally {
            openBtn.disabled = false;
        }
    });
    row.appendChild(openBtn);

    return row;
}

// Re-count how many rendered preview rows are now open in this window and
// update the "(N total, M open here)" header after single-tab opens.
async function refreshOpenCount() {
    if (previewPanel.classList.contains("hidden")) return;
    const openSet = await getOpenUrls();
    let openCount = 0;
    for (const child of previewList.children) {
        const link = child.querySelector && child.querySelector(".preview-link");
        if (!link) continue;
        if (openSet.has(canonicalUrl(link.href))) openCount++;
    }
    const totalText = openCountEl.textContent.match(/^\((\d+)/);
    const total = totalText ? totalText[1] : "?";
    openCountEl.textContent = `(${total}, ${openCount} open here)`;
}

/* ---------- views ---------- */

function showSetup(prefill = "") {
    mainView.classList.add("hidden");
    setupView.classList.remove("hidden");
    serverInput.value = prefill;
    tokenInput.value = authToken;
    setStatus("Enter your LAN server IP:port");
}

function showMain(url) {
    serverUrl = url;
    ready = true;
    setupView.classList.add("hidden");
    mainView.classList.remove("hidden");
    currentHostEl.textContent = url.replace(/^https?:\/\//, "");
    setStatus("Ready");
    setBusy(false);
    clearPreview();
}

/* ---------- config load / save ---------- */

// Buttons start disabled so they can't fire before serverUrl is loaded.
setBusy(true);
statusEl.textContent = "Loading...";

chrome.storage.local.get(["serverUrl", "authToken"], (res) => {
    if (chrome.runtime.lastError) {
        setStatus("Storage unavailable", "error");
        return;
    }
    const saved = res && res.serverUrl ? normalizeServerInput(res.serverUrl) : null;
    if (res && res.authToken) authToken = res.authToken;
    if (saved) {
        showMain(saved);
    } else {
        ready = false;
        showSetup(res && res.serverUrl ? res.serverUrl : "");
    }
});

saveBtn.addEventListener("click", () => {
    const normalized = normalizeServerInput(serverInput.value);
    if (!normalized) {
        setStatus("Please enter a valid address (e.g. 192.168.1.100:8765)", "error");
        serverInput.focus();
        return;
    }
    const token = tokenInput.value.trim();
    chrome.storage.local.set({ serverUrl: normalized, authToken: token }, () => {
        if (chrome.runtime.lastError) {
            setStatus("Could not save: storage error", "error");
            return;
        }
        authToken = token;
        showMain(normalized);
    });
});

// Allow Enter key to save in the input
serverInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveBtn.click();
});

/* ---------- Tab List (View Tabs) ---------- */

// Open a single tab in background (same logic as syncDown per-tab)
async function openSingleTab(url) {
    try {
        await chrome.tabs.create({ url, active: false });
        setStatus("Opened tab");
    } catch (err) {
        setStatus(describeError(err), "error");
    }
}

// Render the tab list from server data
async function renderTabList() {
    const listEl = document.getElementById("tab-list");
    if (!listEl) return;

    // Safe DOM injection for "Loading" state
    listEl.textContent = "";
    const loadingMsg = document.createElement("div");
    loadingMsg.style.cssText = "padding: 8px; color: #a6adc8; font-size: 12px; text-align: center;";
    loadingMsg.textContent = "Loading…";
    listEl.appendChild(loadingMsg);

    listEl.classList.remove("hidden");

    try {
        const data = await requestTabs("GET");
        if (!data || data.length === 0) {
            // Safe DOM injection for "Empty" state
            listEl.textContent = "";
            const emptyMsg = document.createElement("div");
            emptyMsg.style.cssText = "padding: 8px; color: #a6adc8; font-size: 12px; text-align: center;";
            emptyMsg.textContent = "No tabs saved on server";
            listEl.appendChild(emptyMsg);
            return;
        }

        const frag = document.createDocumentFragment();
        for (const entry of data) {
            const url = typeof entry === "string" ? entry : entry.url;
            const title = typeof entry === "string" ? entry : (entry.title || url);

            const row = document.createElement("div");
            row.style.cssText = "display:flex; align-items:center; padding:6px 8px; border-bottom:1px solid #313244; gap:8px;";

            const titleSpan = document.createElement("span");
            titleSpan.textContent = title.length > 50 ? title.slice(0, 47) + "…" : title;
            titleSpan.title = title;
            titleSpan.style.cssText = "flex:1; min-width:0; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:#cdd6f4;";

            const openBtn = document.createElement("button");
            openBtn.textContent = "Open";
            openBtn.style.cssText = "flex-shrink:0; padding:2px 8px; font-size:11px; border:none; border-radius:4px; background:#89b4fa; color:#11111b; cursor:pointer;";
            openBtn.addEventListener("click", () => openSingleTab(url));

            row.appendChild(titleSpan);
            row.appendChild(openBtn);
            frag.appendChild(row);
        }

        listEl.textContent = "";
        listEl.appendChild(frag);

    } catch (err) {
        // Safe DOM injection for "Error" state
        listEl.textContent = "";
        const errorMsg = document.createElement("div");
        errorMsg.style.cssText = "padding: 8px; color: #f38ba8; font-size: 12px; text-align: center;";
        errorMsg.textContent = describeError(err);
        listEl.appendChild(errorMsg);
    }
}
// Toggle tab list visibility
viewTabsBtn.addEventListener("click", () => {
    const listEl = document.getElementById("tab-list");
    if (!listEl) return;
    
    if (listEl.classList.contains("hidden")) {
        renderTabList();
    } else {
        listEl.classList.add("hidden");
        listEl.innerHTML = "";
    }
});

gearBtn.addEventListener("click", () => {
    ready = false;
    setBusy(true);
    clearPreview();
    showSetup(serverUrl);
});

/* ---------- suspended-tab sanitising ----------
   Handles Open Tab Suspender Pro (and similar suspenders) that replace the
   real page with a chrome-extension:// tab page carrying the original URL in
   a uri/url/u query parameter, optionally followed by #params.
   Returns the cleaned http/https URL, or null for anything not syncable.
-------------------------------------------------*/

const SUSPENDER_PARAM_KEYS = ["uri", "url", "u"];

function isHttpUrl(s) {
    return typeof s === "string" && /^https?:\/\//i.test(s);
}

// Decode a candidate value up to twice (suspenders sometimes double-encode).
function decodeCandidate(value) {
    let c = String(value || "");
    for (let i = 0; i < 2; i++) {
        if (isHttpUrl(c)) return c;
        try {
            const decoded = decodeURIComponent(c);
            if (decoded === c) break;
            c = decoded;
        } catch (e) {
            break;
        }
    }
    return isHttpUrl(c) ? c : null;
}

function extractRealUrl(rawUrl) {
    if (!rawUrl) return null;
    if (isHttpUrl(rawUrl)) return rawUrl;

    if (rawUrl.startsWith("chrome-extension://")) {
        const candidates = [];
        try {
            const u = new URL(rawUrl);
            // Open Tab Suspender Pro style: .../tab.html?uri=https%3A%2F%2F...#extra
            for (const k of SUSPENDER_PARAM_KEYS) {
                if (u.searchParams.get(k)) candidates.push(u.searchParams.get(k));
            }
            // Some suspenders stash the URL after the fragment instead
            if (u.hash) {
                const hashParams = new URLSearchParams(u.hash.replace(/^#/, ""));
                for (const k of SUSPENDER_PARAM_KEYS) {
                    if (hashParams.get(k)) candidates.push(hashParams.get(k));
                }
            }
            // Fallback: naive split on "?" then "#" -> "&" (legacy behaviour)
            if (candidates.length === 0) {
                const combined = rawUrl.replace("#", "&");
                const params = new URLSearchParams(combined.split("?")[1] || combined);
                for (const k of SUSPENDER_PARAM_KEYS) {
                    if (params.get(k)) candidates.push(params.get(k));
                }
            }
        } catch (e) {
            return null;
        }

        for (const c of candidates) {
            const real = decodeCandidate(c);
            if (real) return real;
        }
    }
    return null;
}

// Build the set of normalised, sanitised URLs currently open in a window.
async function getOpenUrls(windowId) {
    const tabs = await chrome.tabs.query(
        windowId !== undefined ? { windowId } : { currentWindow: true }
    );
    const open = new Set();
    for (const t of tabs) {
        const real = extractRealUrl(t.url);
        if (real) open.add(canonicalUrl(real));
    }
    return open;
}

/* ---------- network ---------- */

function buildHeaders() {
    const h = { "Content-Type": "application/json" };
    if (authToken) h["Authorization"] = "Bearer " + authToken;
    return h;
}

async function requestTabs(method) {
    const res = await fetch(serverUrl, {
        method,
        headers: buildHeaders(),
    });
    if (!res.ok) {
        let detail = "";
        try {
            const body = await res.json();
            detail = body && body.error ? ` (${body.error})` : "";
        } catch (e) { /* non-JSON error body */ }
        throw Object.assign(new Error(`HTTP ${res.status}${detail}`), { kind: "http" });
    }
    let data;
    try {
        data = await res.json();
    } catch (e) {
        throw Object.assign(new Error("bad JSON from server"), { kind: "parse" });
    }
    if (!Array.isArray(data)) {
        throw Object.assign(new Error("server did not return an array"), { kind: "parse" });
    }
    return data;
}

function describeError(err) {
    if (err && err.kind === "http") return `Server error: ${err.message}`;
    if (err && err.kind === "parse") return `Bad response: ${err.message}`;
    return "Error: server unreachable (is it running? same Wi-Fi?)";
}

/* ---------- Preview server tabs ---------- */

const PREVIEW_RENDER_LIMIT = 200;   // keep the popup DOM light for huge lists

previewCloseBtn.addEventListener("click", clearPreview);

previewBtn.addEventListener("click", async () => {
    if (!ready) return;
    setBusy(true);
    setStatus("Fetching server tabs...");
    try {
        const rawList = await requestTabs("GET");
        const entries = buildServerEntries(rawList);

        // Mark which of them are already open on THIS machine (suspended
        // copies count as open too). Rows get an "Open" button per tab.
        const openSet = await getOpenUrls();
        const openCount = renderPreview(entries, rawList.length, openSet);

        setStatus(entries.length
            ? `Preview ↓ — ${entries.length - openCount} not open here · click "Open" per tab`
            : "Nothing to preview");
    } catch (err) {
        clearPreview();
        setStatus(describeError(err), "error");
    } finally {
        setBusy(false);
    }
});

/* ---------- Sync Up ---------- */

upBtn.addEventListener("click", async () => {
    if (!ready) return;
    setBusy(true);
    setStatus("Pushing...");
    try {
        // Sanitise open tabs: unwrap Open Tab Suspender Pro pages, keep only
        // http(s), deduplicate on the normalised form.
        const tabs = await chrome.tabs.query({ currentWindow: true });
        const seen = new Set();
        const entries = [];  // array of {url, title}
        for (const t of tabs) {
            const real = extractRealUrl(t.url);
            if (!real) continue;
            const key = canonicalUrl(real);
            if (seen.has(key)) continue;
            seen.add(key);
            entries.push({ url: real, title: t.title || real });
        }

        if (entries.length === 0) {
            setStatus("No http(s) tabs to save", "error");
            return;
        }

        const res = await fetch(serverUrl, {
            method: "POST",
            headers: buildHeaders(),
            body: JSON.stringify(entries),
        });
        if (!res.ok) {
            let detail = "";
            try {
                const body = await res.json();
                detail = body && body.error ? ` (${body.error})` : "";
            } catch (e) { /* ignore */ }
            throw Object.assign(new Error(`HTTP ${res.status}${detail}`), { kind: "http" });
        }

        setStatus(`Saved ${entries.length} tab(s) ↑`);
    } catch (err) {
        setStatus(describeError(err), "error");
    } finally {
        setBusy(false);
    }
});

/* ---------- Sync Down ---------- */

downBtn.addEventListener("click", async () => {
    if (!ready) return;
    setBusy(true);
    setStatus("Pulling...");
    try {
        const targetEntries = await requestTabs("GET");

        // Reuse the shared sanitiser/deduper so Sync Down and Preview always
        // agree on what the server list means.
        const entries = buildServerEntries(targetEntries);

        // Check what is already open on THIS machine: sanitise every tab in
        // the current window (unwrapping Open Tab Suspender Pro pages) and
        // normalise, so suspended copies count as "already open" too.
        const existing = await getOpenUrls();

        const urlsToOpen = [];
        for (const e of entries) {
            if (existing.has(e.key)) continue;
            urlsToOpen.push(e.url);
        }

        if (urlsToOpen.length === 0) {
            setStatus(entries.length ? "Already up to date — all tabs open here" : "Server has no saved tabs");
            clearPreview();
            return;
        }

        const skipped = entries.length - urlsToOpen.length;

        setStatus(`Opening ${urlsToOpen.length} tab(s)...`);
        // Create in parallel but sequentially-batched to avoid hammering the browser
        const BATCH = 10;
        for (let i = 0; i < urlsToOpen.length; i += BATCH) {
            await Promise.all(
                urlsToOpen.slice(i, i + BATCH).map((url) => chrome.tabs.create({ url, active: false }))
            );
        }

        // Refresh the preview (if visible) so freshly-opened tabs show "open".
        if (!previewPanel.classList.contains("hidden")) {
            const openSet = await getOpenUrls();
            let openCount = 0;
            for (const child of previewList.children) {
                const link = child.querySelector && child.querySelector(".preview-link");
                if (!link) continue;
                const isOpen = openSet.has(canonicalUrl(link.href));
                if (isOpen) openCount++;
                link.classList.toggle("open-here", isOpen);
                const badge = child.querySelector(".badge");
                if (badge) {
                    badge.className = "badge " + (isOpen ? "open" : "missing");
                    badge.textContent = isOpen ? "open" : "new";
                }
            }
            openCountEl.textContent = `(${entries.length}${entries.length !== 1 ? "s" : ""}, ${openCount} open here)`;
        }

        setStatus(
            `Opened ${urlsToOpen.length} tab(s) ↓` +
            (skipped > 0 ? ` · ${skipped} already open here` : "")
        );
    } catch (err) {
        setStatus(describeError(err), "error");
    } finally {
        setBusy(false);
    }
});
