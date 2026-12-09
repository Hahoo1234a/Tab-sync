const setupView = document.getElementById("setup-view");
const mainView = document.getElementById("main-view");
const serverInput = document.getElementById("server-input");
const currentHostEl = document.getElementById("current-host");
const statusEl = document.getElementById("status");

let serverUrl = "";

function normalizeUrl(raw) {
    let clean = raw.trim().replace(/\/+$/, "");
    if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
        clean = "http://" + clean;
    }
    return clean;
}

function showSetup(prefill = "") {
    mainView.classList.add("hidden");
    setupView.classList.remove("hidden");
    serverInput.value = prefill;
    statusEl.textContent = "Enter your LAN server IP:port";
}

function showMain(url) {
    serverUrl = url;
    setupView.classList.add("hidden");
    mainView.classList.remove("hidden");
    currentHostEl.textContent = url.replace(/^https?:\/\//, "");
    statusEl.textContent = "Ready";
}

// Check saved server address when popup opens
chrome.storage.local.get(["serverUrl"], (res) => {
    if (res.serverUrl) {
        showMain(res.serverUrl);
    } else {
        showSetup();
    }
});

// Save server button
document.getElementById("save-cfg").addEventListener("click", () => {
    const val = serverInput.value.trim();
    if (!val) {
        statusEl.textContent = "Please enter a valid address";
        return;
    }
    const normalized = normalizeUrl(val);
    chrome.storage.local.set({ serverUrl: normalized }, () => {
        showMain(normalized);
    });
});

// Gear button to edit server address later
document.getElementById("gear").addEventListener("click", () => {
    showSetup(serverUrl);
});

function extractRealUrl(rawUrl) {
    if (!rawUrl) return null;
    if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
        return rawUrl;
    }
    if (rawUrl.startsWith("chrome-extension://")) {
        try {
            const combined = rawUrl.replace("#", "&");
            const params = new URLSearchParams(combined.split("?")[1] || combined);
            const realUrl = params.get("uri") || params.get("url") || params.get("u");
            if (realUrl && (realUrl.startsWith("http://") || realUrl.startsWith("https://"))) {
                return realUrl;
            }
        } catch (e) {}
    }
    return null;
}

// Sync Up
document.getElementById("up").addEventListener("click", async () => {
    statusEl.textContent = "Pushing...";
    try {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        const urls = [...new Set(
            tabs.map(t => extractRealUrl(t.url)).filter(Boolean)
        )];

        const res = await fetch(serverUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(urls)
        });

        if (!res.ok) throw new Error("Server error");
        statusEl.textContent = `Saved ${urls.length} tab(s) ↑`;
    } catch (err) {
        statusEl.textContent = "Error: Server unreachable";
    }
});

// Sync Down
document.getElementById("down").addEventListener("click", async () => {
    statusEl.textContent = "Pulling...";
    try {
        const res = await fetch(serverUrl);
        if (!res.ok) throw new Error("Server error");
        const targetUrls = await res.json();

        const currentTabs = await chrome.tabs.query({ currentWindow: true });
        const existingUrls = new Set(
            currentTabs.map(t => extractRealUrl(t.url)).filter(Boolean)
        );

        const urlsToOpen = [...new Set(
            targetUrls.map(u => extractRealUrl(u)).filter(Boolean)
        )].filter(url => !existingUrls.has(url));

        for (const url of urlsToOpen) {
            await chrome.tabs.create({ url, active: false });
        }

        statusEl.textContent = urlsToOpen.length
        ? `Opened ${urlsToOpen.length} tab(s) ↓`
        : "Already up to date";
    } catch (err) {
        statusEl.textContent = "Error: Server unreachable";
    }
});
