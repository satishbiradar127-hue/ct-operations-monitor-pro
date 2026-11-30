chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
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
});
