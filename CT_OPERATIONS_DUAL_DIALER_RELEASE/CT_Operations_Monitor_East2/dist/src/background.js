const CT_EAST2_BUILD_ID = "east2-11.5.0-20261207-final";
const CT_EAST2_SW_BOOT_AT = Date.now();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === "CT_GET_BUILD_INFO") {
        try {
            const manifest = (chrome.runtime && typeof chrome.runtime.getManifest === "function") ? chrome.runtime.getManifest() : null;
            sendResponse({
                ok: true,
                version: manifest && manifest.version ? String(manifest.version) : "11.5.0",
                buildId: CT_EAST2_BUILD_ID,
                runtimeId: chrome.runtime && chrome.runtime.id ? String(chrome.runtime.id) : null,
                serviceWorkerBootAt: CT_EAST2_SW_BOOT_AT
            });
        } catch (err) {
            sendResponse({ ok: false, error: err && err.message ? err.message : "Failed to inspect build info" });
        }
        return false;
    }
    if (msg && msg.type === "CT_OPEN_ADJACENT_TAB" && msg.url) {
        const targetUrl = String(msg.url);
        let parsedOrigin = "";
        let targetPath = "/manager/live-agent-report";
        try {
            const u = new URL(targetUrl);
            parsedOrigin = u.origin;
            targetPath = u.pathname.replace(/\/+$/, "");
        } catch (e) {
            sendResponse({ ok: false, error: "Invalid target URL" });
            return false;
        }
        try {
            chrome.tabs.query({ url: parsedOrigin + "/*" }, (originTabs) => {
                if (chrome.runtime.lastError) {
                    sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                    return;
                }
                const list = Array.isArray(originTabs) ? originTabs : [];
                const found = list.find((t) => {
                    const tu = String(t.url || t.pendingUrl || "");
                    return tu.startsWith(parsedOrigin + targetPath);
                });
                if (found && found.id) {
                    chrome.windows.update(found.windowId, { focused: true }, () => {
                        chrome.tabs.update(found.id, { active: true }, (updated) => {
                            if (chrome.runtime.lastError) {
                                sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                                return;
                            }
                            sendResponse({
                                ok: true,
                                reused: true,
                                tabId: found.id,
                                index: updated ? updated.index : found.index,
                                openerIndex: (sender && sender.tab) ? sender.tab.index : null,
                                url: found.url || targetUrl
                            });
                        });
                    });
                    return;
                }
                if (sender && sender.tab && typeof sender.tab.id === "number") {
                    chrome.tabs.duplicate(sender.tab.id, (dupTab) => {
                        if (chrome.runtime.lastError || !dupTab || !dupTab.id) {
                            sendResponse({ ok: false, error: (chrome.runtime.lastError && chrome.runtime.lastError.message) || "Failed to duplicate authenticated tab" });
                            return;
                        }
                        chrome.tabs.update(dupTab.id, { url: targetUrl, active: true }, (updated) => {
                            if (chrome.runtime.lastError) {
                                sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                                return;
                            }
                            sendResponse({
                                ok: true,
                                reused: false,
                                duplicatedSession: true,
                                tabId: dupTab.id,
                                index: updated ? updated.index : dupTab.index,
                                openerIndex: sender.tab.index,
                                url: targetUrl
                            });
                        });
                    });
                    return;
                }
                sendResponse({ ok: false, error: "No authenticated sender tab available for CallTools session" });
            });
            return true;
        } catch (err) {
            sendResponse({ ok: false, error: err && err.message ? err.message : "Failed to open or focus tab" });
        }
    }
    return false;
});

// Background keepalive alarm + tab activation wake-up for background-tab throttling immunity
(function initEast2BackgroundKeepalive() {
    const ALARM_NAME = "ct_east2_keepalive_poll";
    function wakeOneEast2Tab() {
        try {
            chrome.tabs.query({ url: "https://east-2.calltools.io/manager/*" }, (tabs) => {
                if (chrome.runtime.lastError || !Array.isArray(tabs) || tabs.length === 0) return;
                const target = tabs.find(t => t && t.active) || tabs.find(t => t && String(t.url || "").includes("/manager/campaigns")) || tabs[0];
                if (target && typeof target.id === "number") {
                    chrome.tabs.sendMessage(target.id, { type: "CT_EAST_2_BG_WAKE_POLL", ts: Date.now() }, () => {
                        void chrome.runtime.lastError;
                    });
                }
            });
        } catch (err) {
            console.warn("CT background wakeOneEast2Tab error:", err && err.message ? err.message : err);
        }
    }

    function broadcastBuildInfo() {
        try {
            if (!chrome.runtime || !chrome.runtime.id || !chrome.tabs) return;
            const manifest = typeof chrome.runtime.getManifest === "function" ? chrome.runtime.getManifest() : null;
            const payload = {
                type: "CT_EAST_2_BG_BUILD_INFO",
                version: manifest && manifest.version ? String(manifest.version) : "11.5.0",
                buildId: CT_EAST2_BUILD_ID,
                runtimeId: String(chrome.runtime.id),
                serviceWorkerBootAt: CT_EAST2_SW_BOOT_AT,
                ts: Date.now()
            };
            chrome.tabs.query({ url: "https://east-2.calltools.io/manager/*" }, (tabs) => {
                if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
                tabs.forEach((t) => {
                    if (t && typeof t.id === "number") {
                        chrome.tabs.sendMessage(t.id, payload, () => {
                            void chrome.runtime.lastError;
                        });
                    }
                });
            });
        } catch (err) {
            console.warn("CT background broadcastBuildInfo error:", err && err.message ? err.message : err);
        }
    }

    function ensureKeepaliveAlarm() {
        if (typeof chrome === "undefined" || !chrome.alarms || !chrome.runtime || !chrome.runtime.id) return;
        try {
            chrome.alarms.get(ALARM_NAME, (existing) => {
                if (chrome.runtime.lastError) return;
                if (!existing) {
                    try {
                        chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
                    } catch (err) {
                        console.warn("CT background alarms.create error:", err && err.message ? err.message : err);
                    }
                }
            });
        } catch (err) {
            console.warn("CT background ensureKeepaliveAlarm error:", err && err.message ? err.message : err);
        }
    }

    if (typeof chrome !== "undefined" && chrome.runtime) {
        try {
            if (chrome.runtime.onInstalled) {
                chrome.runtime.onInstalled.addListener(() => {
                    ensureKeepaliveAlarm();
                    broadcastBuildInfo();
                });
            }
            if (chrome.runtime.onStartup) {
                chrome.runtime.onStartup.addListener(() => {
                    ensureKeepaliveAlarm();
                    broadcastBuildInfo();
                });
            }
        } catch (err) {
            console.warn("CT background runtime listener setup error:", err && err.message ? err.message : err);
        }
    }
    ensureKeepaliveAlarm();

    if (typeof chrome !== "undefined" && chrome.alarms && chrome.alarms.onAlarm) {
        try {
            chrome.alarms.onAlarm.addListener((alarm) => {
                if (alarm && alarm.name === ALARM_NAME) wakeOneEast2Tab();
            });
        } catch (err) {
            console.warn("CT background alarms listener error:", err && err.message ? err.message : err);
        }
    }
    if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.onActivated) {
        try {
            chrome.tabs.onActivated.addListener((activeInfo) => {
                if (!activeInfo || typeof activeInfo.tabId !== "number") return;
                chrome.tabs.get(activeInfo.tabId, (tab) => {
                    if (chrome.runtime.lastError || !tab || !tab.url) return;
                    if (String(tab.url).startsWith("https://east-2.calltools.io/manager/")) {
                        chrome.tabs.sendMessage(tab.id, { type: "CT_EAST_2_BG_WAKE_POLL", ts: Date.now() }, () => {
                            void chrome.runtime.lastError;
                        });
                    }
                });
            });
        } catch (err) {
            console.warn("CT background tab activated listener error:", err && err.message ? err.message : err);
        }
    }
})();
