chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === "CT_OPEN_ADJACENT_TAB" && msg.url) {
        const targetUrl = String(msg.url);
        const matchPattern = targetUrl.split("?")[0].split("#")[0] + "*";
        try {
            chrome.tabs.query({ url: matchPattern }, (existingTabs) => {
                const found = Array.isArray(existingTabs) && existingTabs.length > 0 ? existingTabs[0] : null;
                if (found && found.id) {
                    chrome.windows.update(found.windowId, { focused: true }, () => {
                        chrome.tabs.update(found.id, { active: true }, (updated) => {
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
                const idx = (sender && sender.tab && typeof sender.tab.index === "number") ? (sender.tab.index + 1) : undefined;
                const winId = (sender && sender.tab && sender.tab.windowId !== undefined) ? sender.tab.windowId : undefined;
                const opts = { url: targetUrl, active: true };
                if (idx !== undefined) opts.index = idx;
                if (winId !== undefined) opts.windowId = winId;
                chrome.tabs.create(opts, (tab) => {
                    sendResponse({
                        ok: Boolean(tab && tab.id),
                        reused: false,
                        tabId: tab ? tab.id : null,
                        index: tab ? tab.index : null,
                        openerIndex: (sender && sender.tab) ? sender.tab.index : null,
                        url: targetUrl
                    });
                });
            });
            return true;
        } catch (err) {
            sendResponse({ ok: false, error: err && err.message ? err.message : "Failed to open or focus tab" });
        }
    }
});
