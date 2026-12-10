"use strict";

/* ---------- DOM ---------- */
const setupView = document.getElementById("setup-view");
const mainView = document.getElementById("main-view");
const serverInput = document.getElementById("server-input");
const currentHostEl = document.getElementById("current-host");
const statusEl = document.getElementById("status");
const upBtn = document.getElementById("up");
const downBtn = document.getElementById("down");
const viewTabsBtn = document.getElementById("view-tabs");
const saveBtn = document.getElementById("save-cfg");
const gearBtn = document.getElementById("gear");

let serverUrl = "";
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
    if (viewTabsBtn) viewTabsBtn.disabled = busy || !ready;
}

function setStatus(text, kind = "") {
    statusEl.textContent = text;
    statusEl.dataset.kind = kind;
}

/* ---------- views ---------- */

function showSetup(prefill = "") {
    mainView.classList.add("hidden");
    setupView.classList.remove("hidden");
    serverInput.value = prefill;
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
}

/* ---------- config load / save ---------- */

// Buttons start disabled so they can't fire before serverUrl is loaded.
setBusy(true);
statusEl.textContent = "Loading...";

chrome.storage.local.get(["serverUrl"], (res) => {
    if (chrome.runtime.lastError) {
        setStatus("Storage unavailable", "error");
        return;
    }
    const saved = res && res.serverUrl ? normalizeServerInput(res.serverUrl) : null;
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
    chrome.storage.local.set({ serverUrl: normalized }, () => {
        if (chrome.runtime.lastError) {
            setStatus("Could not save: storage error", "error");
            return;
        }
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
    
    listEl.innerHTML = "<div style='padding: 8px; color: #a6adc8; font-size: 12px; text-align: center;'>Loading…</div>";
    listEl.classList.remove("hidden");
    
    try {
        const data = await requestTabs("GET");
        
        if (!data || data.length === 0) {
            listEl.innerHTML = "<div style='padding: 8px; color: #a6adc8; font-size: 12px; text-align: center;'>No tabs saved on server</div>";
            return;
        }
        
        const frag = document.createDocumentFragment();
        for (const entry of data) {
            // entry is either {url, title} or legacy string
            const url = typeof entry === "string" ? entry : entry.url;
            const title = typeof entry === "string" ? entry : (entry.title || url);
            
            const row = document.createElement("div");
            row.style.cssText = "display:flex; align-items:center; padding:6px 8px; border-bottom:1px solid #313244; gap:8px;";
            
            const titleSpan = document.createElement("span");
            titleSpan.textContent = title.length > 50 ? title.slice(0, 47) + "…" : title;
            titleSpan.title = title; // full title on hover
            titleSpan.style.cssText = "flex:1; min-width:0; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:#cdd6f4;";
            
            const openBtn = document.createElement("button");
            openBtn.textContent = "Open";
            openBtn.style.cssText = "flex-shrink:0; padding:2px 8px; font-size:11px; border:none; border-radius:4px; background:#89b4fa; color:#11111b; cursor:pointer;";
            openBtn.addEventListener("click", () => openSingleTab(url));
            
            row.appendChild(titleSpan);
            row.appendChild(openBtn);
            frag.appendChild(row);
        }
        listEl.innerHTML = "";
        listEl.appendChild(frag);
    } catch (err) {
        listEl.innerHTML = "<div style='padding: 8px; color: #f38ba8; font-size: 12px; text-align: center;'>" + describeError(err) + "</div>";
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

async function requestTabs(method) {
    const res = await fetch(serverUrl, {
        method,
        headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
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
            headers: { "Content-Type": "application/json" },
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

        // Check what is already open on THIS machine: sanitise every tab in
        // the current window (unwrapping Open Tab Suspender Pro pages) and
        // normalise, so suspended copies count as "already open" too.
        const existing = await getOpenUrls();

        const seen = new Set();
        const urlsToOpen = [];
        for (const entry of targetEntries) {
            // entry is either {url, title} or legacy string
            const raw = typeof entry === "string" ? entry : entry.url;
            const real = extractRealUrl(raw);
            if (!real) continue;
            const key = canonicalUrl(real);
            if (existing.has(key) || seen.has(key)) continue;
            seen.add(key);
            urlsToOpen.push(real);
        }

        if (urlsToOpen.length === 0) {
            setStatus(targetEntries.length ? "Already up to date — all tabs open here" : "Server has no saved tabs");
            return;
        }

        const skipped = targetEntries.length - urlsToOpen.length;

        setStatus(`Opening ${urlsToOpen.length} tab(s)...`);
        // Create in parallel but sequentially-batched to avoid hammering the browser
        const BATCH = 10;
        for (let i = 0; i < urlsToOpen.length; i += BATCH) {
            await Promise.all(
                urlsToOpen.slice(i, i + BATCH).map((url) => chrome.tabs.create({ url, active: false }))
            );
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
