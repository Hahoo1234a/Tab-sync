"use strict";

/* ---------- DOM ---------- */
const setupView = document.getElementById("setup-view");
const mainView = document.getElementById("main-view");
const serverInput = document.getElementById("server-input");
const currentHostEl = document.getElementById("current-host");
const statusEl = document.getElementById("status");
const upBtn = document.getElementById("up");
const downBtn = document.getElementById("down");
const saveBtn = document.getElementById("save-cfg");
const gearBtn = document.getElementById("gear");

let serverUrl = "";
let ready = false;   // true once the saved server address has been loaded

/* ---------- helpers ---------- */

// Normalize a tab URL for comparison: strip fragment, drop trailing slash,
// lowercase scheme+host. Keeps path/query intact so distinct pages stay distinct.
function canonicalUrl(url) {
    try {
        const u = new URL(url);
        if (!/^https?:$/.test(u.protocol)) return url;
        u.hash = "";
        let clean = u.href;
        // remove a single trailing slash when there is no meaningful path beyond "/"
        if (u.pathname === "/" && clean.endsWith("/")) clean = clean.slice(0, -1);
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

gearBtn.addEventListener("click", () => {
    ready = false;
    setBusy(true);
    showSetup(serverUrl);
});

/* ---------- suspended-tab unwrapping ----------
   Handles Tab Suspender Pro and similar suspenders that replace the real URL
   with chrome-extension://...?uri=<encoded>, optionally followed by #params.
-------------------------------------------------*/

const SUSPENDER_PARAM_KEYS = ["uri", "url", "u"];

function extractRealUrl(rawUrl) {
    if (!rawUrl) return null;
    if (/^https?:\/\//i.test(rawUrl)) return rawUrl;

    if (rawUrl.startsWith("chrome-extension://")) {
        const candidates = [];
        try {
            const u = new URL(rawUrl);
            // Tab Suspender Pro style: .../tab.html?uri=https%3A%2F%2F...#extra
            const query = u.searchParams;
            for (const k of SUSPENDER_PARAM_KEYS) {
                if (query.get(k)) candidates.push(query.get(k));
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

        for (let c of candidates) {
            // Values may be double-encoded (%253A%252F%252F)
            for (let i = 0; i < 2; i++) {
                if (/^https?:\/\//i.test(c)) break;
                try {
                    const decoded = decodeURIComponent(c);
                    if (decoded === c) break;
                    c = decoded;
                } catch (e) {
                    break;
                }
            }
            if (/^https?:\/\//i.test(c)) return c;
        }
    }
    return null;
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
        const tabs = await chrome.tabs.query({ currentWindow: true });
        const seen = new Set();
        const urls = [];
        for (const t of tabs) {
            const real = extractRealUrl(t.url);
            if (!real) continue;
            const key = canonicalUrl(real);
            if (seen.has(key)) continue;
            seen.add(key);
            urls.push(real);
        }

        if (urls.length === 0) {
            setStatus("No http(s) tabs to save", "error");
            return;
        }

        const res = await fetch(serverUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(urls),
        });
        if (!res.ok) {
            let detail = "";
            try {
                const body = await res.json();
                detail = body && body.error ? ` (${body.error})` : "";
            } catch (e) { /* ignore */ }
            throw Object.assign(new Error(`HTTP ${res.status}${detail}`), { kind: "http" });
        }

        setStatus(`Saved ${urls.length} tab(s) ↑`);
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
        const targetUrls = await requestTabs("GET");

        const currentTabs = await chrome.tabs.query({ currentWindow: true });
        const existing = new Set(
            currentTabs.map((t) => extractRealUrl(t.url)).filter(Boolean).map(canonicalUrl)
        );

        const seen = new Set();
        const urlsToOpen = [];
        for (const raw of targetUrls) {
            const real = extractRealUrl(typeof raw === "string" ? raw : "");
            if (!real) continue;
            const key = canonicalUrl(real);
            if (existing.has(key) || seen.has(key)) continue;
            seen.add(key);
            urlsToOpen.push(real);
        }

        if (urlsToOpen.length === 0) {
            setStatus(targetUrls.length ? "Already up to date" : "Server has no saved tabs");
            return;
        }

        setStatus(`Opening ${urlsToOpen.length} tab(s)...`);
        // Create in parallel but sequentially-batched to avoid hammering the browser
        const BATCH = 10;
        for (let i = 0; i < urlsToOpen.length; i += BATCH) {
            await Promise.all(
                urlsToOpen.slice(i, i + BATCH).map((url) => chrome.tabs.create({ url, active: false }))
            );
        }

        setStatus(`Opened ${urlsToOpen.length} tab(s) ↓`);
    } catch (err) {
        setStatus(describeError(err), "error");
    } finally {
        setBusy(false);
    }
});
