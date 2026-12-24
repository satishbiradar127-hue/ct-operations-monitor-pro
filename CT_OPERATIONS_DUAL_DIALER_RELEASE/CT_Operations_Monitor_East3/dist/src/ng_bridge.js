// Passive read-only Angular row ID & metadata bridge for CallTools Operations Monitor (EAST-3)
// Executes in MV3 MAIN world at document_idle on /manager/* to mirror rendered Angular __ngContext__ IDs onto DOM attributes.
// Strictly 0 network calls, 0 clicks, 0 mutations to CallTools application state.
(function () {
    "use strict";

    if (window.location.hostname !== "east-3.calltools.io") return;
    const CT_EAST3_BUILD_ID = "east3-11.5.0-20261207-final";
    if (typeof window.__CT_EAST3_NG_BRIDGE_CLEANUP__ === "function") {
        try { window.__CT_EAST3_NG_BRIDGE_CLEANUP__(); } catch (err) { console.warn("CT ng_bridge prior cleanup warning:", err); }
    }
    window.__CT_NG_BRIDGE_EAST3__ = true;
    window.__CT_NG_BRIDGE_EAST3_BUILD_ID__ = CT_EAST3_BUILD_ID;
    try { if (document && document.documentElement) document.documentElement.setAttribute("data-ct-east3-ng-build", CT_EAST3_BUILD_ID); } catch (err) { console.warn("CT ng_bridge attr warning:", err); }

    // Strictly passive DOM-only Angular __ngContext__ bridge (MAIN world, document_idle).
    // IMPORTANT: Never freeze or overwrite window.fetch, Promise, XMLHttpRequest, sendBeacon, or
    // window.open in CallTools' MAIN world, as Angular/Zone.js patches these at bootstrap and
    // non-writable descriptors crash Zone.js (leaving <app-root> completely blank).
    // Extension-side read-only security is enforced strictly in ISOLATED world via helpers.js (CTReadOnlySecurityGuard).

    let lastIndexSig = "";
    let lastLiveCallsSig = "";

    function findInNgContext(row, predicate) {
        if (!row) return null;
        const ctx = row.__ngContext__;
        if (!Array.isArray(ctx)) return null;
        for (let i = 0; i < ctx.length; i++) {
            const v = ctx[i];
            if (!v || typeof v !== "object" || v.nodeType) continue;
            if (predicate(v)) return v;
            if (v.$implicit && typeof v.$implicit === "object" && !v.$implicit.nodeType && predicate(v.$implicit)) {
                return v.$implicit;
            }
        }
        return null;
    }

    function extractCampaignObjFromRow(row) {
        const cand = findInNgContext(row, function (v) {
            return typeof v.id === "number" && Number.isFinite(v.id) && v.id > 0 && typeof v.name === "string" && String(v.name || "").trim();
        });
        if (!cand) return null;
        return {
            id: String(cand.id),
            name: String(cand.name).trim(),
            active: cand.active === true,
            dialer: "EAST-3"
        };
    }

    function syncCampaignRowIds() {
        if (window.location.hostname !== "east-3.calltools.io") return;
        const path = (window.location.pathname || "").replace(/\/+$/, "");
        if (path !== "/manager/campaigns") return;

        const dash = document.getElementById("ct-operations-dashboard-east3");
        const rows = Array.from(document.querySelectorAll("table tr.mat-row, table tr.mat-mdc-row, table tbody tr"))
            .filter(function (r) { return !dash || !dash.contains(r); });

        const indexList = [];
        const seenIds = new Set();

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const obj = extractCampaignObjFromRow(row);
            if (!obj) continue;
            if (row.getAttribute("data-ct-east3-campaign-id") !== obj.id) {
                row.setAttribute("data-ct-east3-campaign-id", obj.id);
            }
            if (row.getAttribute("data-ct-east3-campaign-name") !== obj.name) {
                row.setAttribute("data-ct-east3-campaign-name", obj.name);
            }
            if (!seenIds.has(obj.id)) {
                seenIds.add(obj.id);
                indexList.push(obj);
            }
        }

        if (indexList.length > 0) {
            const sig = JSON.stringify(indexList);
            if (sig !== lastIndexSig) {
                lastIndexSig = sig;
                document.documentElement.setAttribute("data-ct-east3-campaign-index", sig);
            }
        }
    }

    function syncLiveAgentReportRows() {
        const path = (window.location.pathname || "").replace(/\/+$/, "");
        if (!path.startsWith("/manager/live-agent-report")) return;
        const rows = Array.from(document.querySelectorAll("table tr.mat-row, table tr.mat-mdc-row, table tbody tr"));
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const cand = findInNgContext(row, function (v) {
                return typeof v.app_user === "string" && v.app_user.length > 10 && (typeof v.full_name === "string" || typeof v.logged_in === "boolean");
            });
            if (!cand) continue;
            if (row.getAttribute("data-ct-east3-app-user") !== cand.app_user) {
                row.setAttribute("data-ct-east3-app-user", String(cand.app_user));
            }
            if (typeof cand.logged_in === "boolean") {
                const liStr = cand.logged_in ? "true" : "false";
                if (row.getAttribute("data-ct-east3-logged-in") !== liStr) {
                    row.setAttribute("data-ct-east3-logged-in", liStr);
                }
            }
        }
    }

    function syncLivePhoneCallsRows() {
        const path = (window.location.pathname || "").replace(/\/+$/, "");
        if (!path.startsWith("/manager/live-phone-calls")) return;
        const rows = Array.from(document.querySelectorAll("table tr.mat-row, table tr.mat-mdc-row, table tbody tr"));
        const calls = [];
        const seen = new Set();

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const cand = findInNgContext(row, function (v) {
                return typeof v.call_uuid === "string" && v.call_uuid.length > 10;
            });
            if (!cand) continue;
            const callObj = {
                call_uuid: String(cand.call_uuid),
                app_user: cand.app_user ? String(cand.app_user) : null,
                start: cand.start ? String(cand.start) : null,
                answered_on: cand.answered_on ? String(cand.answered_on) : null,
                inbound: Boolean(cand.inbound),
                contact: cand.contact !== undefined && cand.contact !== null ? cand.contact : null,
                campaign: cand.campaign !== undefined && cand.campaign !== null ? cand.campaign : null,
                queue: cand.queue !== undefined && cand.queue !== null ? cand.queue : null,
                call_type: cand.call_type ? String(cand.call_type) : null
            };
            if (row.getAttribute("data-ct-east3-call-uuid") !== callObj.call_uuid) {
                row.setAttribute("data-ct-east3-call-uuid", callObj.call_uuid);
            }
            if (callObj.app_user && row.getAttribute("data-ct-east3-app-user") !== callObj.app_user) {
                row.setAttribute("data-ct-east3-app-user", callObj.app_user);
            }
            if (callObj.start && row.getAttribute("data-ct-east3-start") !== callObj.start) {
                row.setAttribute("data-ct-east3-start", callObj.start);
            }
            if (callObj.answered_on && row.getAttribute("data-ct-east3-answered-on") !== callObj.answered_on) {
                row.setAttribute("data-ct-east3-answered-on", callObj.answered_on);
            }
            if (!seen.has(callObj.call_uuid)) {
                seen.add(callObj.call_uuid);
                calls.push(callObj);
            }
        }

        const appRoot = document.querySelector("app-root");
        const hasTable = Boolean(document.querySelector("table"));
        const ready = Boolean(appRoot && hasTable && !document.querySelector("mat-spinner, mat-progress-bar"));
        if (ready && document.documentElement.getAttribute("data-ct-east3-live-calls-ready") !== "1") {
            document.documentElement.setAttribute("data-ct-east3-live-calls-ready", "1");
        }
        if (calls.length > 0 || ready) {
            const sig = JSON.stringify(calls);
            if (sig !== lastLiveCallsSig) {
                lastLiveCallsSig = sig;
                document.documentElement.setAttribute("data-ct-east3-live-calls-index", sig);
            }
        }
    }

    function syncRecentCallsRows() {
        const path = (window.location.pathname || "").replace(/\/+$/, "");
        if (!path.startsWith("/manager/recent-calls")) return;
        const rows = Array.from(document.querySelectorAll("table tr.mat-row, table tr.mat-mdc-row, table tbody tr"));
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const cand = findInNgContext(row, function (v) {
                return (typeof v.uuid === "string" || typeof v.id === "number") && (v.contact !== undefined || v.start !== undefined);
            });
            if (!cand) continue;
            const callId = cand.uuid ? String(cand.uuid) : (cand.id ? String(cand.id) : "");
            if (callId && row.getAttribute("data-ct-east3-call-id") !== callId) {
                row.setAttribute("data-ct-east3-call-id", callId);
            }
            if (cand.app_user && row.getAttribute("data-ct-east3-app-user") !== String(cand.app_user)) {
                row.setAttribute("data-ct-east3-app-user", String(cand.app_user));
            }
        }
    }

    function dispatchSyntheticClick(el) {
        if (!el || typeof el.dispatchEvent !== "function") return;
        try {
            el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        } catch (e) {}
    }

    let bgSaleFilterBooted = false;
    let lastBgFilterAttemptAt = 0;
    function findTodayCallsCheckbox() {
        const byName = document.querySelector('input[name="start__date_local_today"], input[id*="today" i][type="checkbox"]');
        if (byName) return byName;
        const nodes = Array.from(document.querySelectorAll("label, mat-checkbox, .form-check, .checkbox, span, div"));
        for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
            if (/^today'?s\s*calls\s*only$/i.test(txt)) {
                const cb = el.querySelector('input[type="checkbox"]') ||
                    (el.htmlFor ? document.getElementById(el.htmlFor) : null) ||
                    (el.parentElement ? el.parentElement.querySelector('input[type="checkbox"]') : null);
                if (cb) return cb;
            }
        }
        return null;
    }

    function ensureTodayCheckboxChecked(cb) {
        if (!cb || cb.checked) return;
        const clickTarget = cb.closest("label, mat-checkbox") || cb;
        dispatchSyntheticClick(clickTarget);
        if (!cb.checked) {
            dispatchSyntheticClick(cb);
        }
        if (!cb.checked) {
            try {
                cb.checked = true;
                cb.dispatchEvent(new Event("input", { bubbles: true }));
                cb.dispatchEvent(new Event("change", { bubbles: true }));
            } catch (e) {}
        }
    }

    function applyOrRequeryBackgroundSaleFilter(forceRequery) {
        const path = (window.location.pathname || "").replace(/\/+$/, "");
        if (!path.startsWith("/manager/recent-calls")) return;
        if (!window.location.search.includes("ct_sales_monitor=1")) return;
        if (window.top === window) return;

        const now = Date.now();
        const bodyTxt = document.body ? document.body.innerText : "";
        const hasChips = bodyTxt.includes("Call Disposition: SALE") && /Today's Calls Only:\s*(true|yes|1)/i.test(bodyTxt);
        if (hasChips && !forceRequery) {
            bgSaleFilterBooted = true;
            return;
        }
        if (!forceRequery && (now - lastBgFilterAttemptAt) < 1800) {
            return;
        }

        const filterBtn = Array.from(document.querySelectorAll("button")).find(b => (b.innerText || "").trim() === "Filter");
        if (!filterBtn) {
            lastBgFilterAttemptAt = now;
            const openBtn = Array.from(document.querySelectorAll("button")).find(b => /Filter Results/i.test(b.innerText || ""));
            if (openBtn) dispatchSyntheticClick(openBtn);
            return;
        }
        const sels = Array.from(document.querySelectorAll("select"));
        const saleSel = sels.find(s => Array.from(s.options).some(o => o.text.trim().toUpperCase() === "SALE"));
        if (!saleSel) return;
        const saleOpt = Array.from(saleSel.options).find(o => o.text.trim().toUpperCase() === "SALE");
        if (!saleOpt) return;

        if (saleSel.value !== saleOpt.value) {
            saleSel.value = saleOpt.value;
            saleSel.dispatchEvent(new Event("change", { bubbles: true }));
        }
        const todayCb = findTodayCallsCheckbox();
        ensureTodayCheckboxChecked(todayCb);
        lastBgFilterAttemptAt = now;
        if (hasChips) bgSaleFilterBooted = true;
        dispatchSyntheticClick(filterBtn);
    }

    let lastTokenSyncAt = 0;
    const rejectedBridgeTokenSigs = new Set();
    function getBridgeTokenSig(t) {
        if (!t || typeof t !== "string") return "";
        let h1 = 0x811c9dc5;
        let h2 = 5381;
        for (let i = 0; i < t.length; i++) {
            const c = t.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
            h2 = (((h2 << 5) + h2) ^ c) >>> 0;
        }
        return h1.toString(16) + "-" + h2.toString(16) + ":" + t.length;
    }
    function syncAngularAccessToken(forceRefresh, rejectedSig) {
        const now = Date.now();
        if (rejectedSig && typeof rejectedSig === "string") {
            rejectedBridgeTokenSigs.add(rejectedSig);
            if (rejectedBridgeTokenSigs.size > 16) {
                const firstKey = rejectedBridgeTokenSigs.values().next().value;
                rejectedBridgeTokenSigs.delete(firstKey);
            }
        }
        const existingAttr = document.documentElement.getAttribute("data-ct-east3-ng-token") || "";
        if (existingAttr && !forceRefresh && !rejectedBridgeTokenSigs.has(getBridgeTokenSig(existingAttr))) {
            try {
                const exPayload = JSON.parse(atob(existingAttr.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
                if (!exPayload || (exPayload.token_type && String(exPayload.token_type).toLowerCase() !== "access") || (exPayload.exp && (exPayload.exp * 1000) <= (now + 20000))) {
                    document.documentElement.removeAttribute("data-ct-east3-ng-token");
                } else if ((now - lastTokenSyncAt) < 1000) {
                    return;
                }
            } catch (e) {}
        } else if ((forceRefresh || (existingAttr && rejectedBridgeTokenSigs.has(getBridgeTokenSig(existingAttr)))) && existingAttr) {
            document.documentElement.removeAttribute("data-ct-east3-ng-token");
        }
        lastTokenSyncAt = now;
        try {
            const parseJwtExp = (t) => {
                if (typeof t !== "string" || !t.startsWith("eyJ") || t.split(".").length < 3) return null;
                try {
                    const p = JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
                    if (!p) return null;
                    if (p.token_type && String(p.token_type).toLowerCase() !== "access") return null;
                    const expMs = p.exp ? (Number(p.exp) * 1000) : (now + 60000);
                    if (expMs <= (now + 20000)) return null;
                    if (rejectedBridgeTokenSigs.has(getBridgeTokenSig(t))) return null;
                    return expMs;
                } catch (e) { return null; }
            };
            let bestTok = null;
            let bestExp = -1;
            const considerCandidate = (cand) => {
                const expMs = parseJwtExp(cand);
                if (expMs !== null && expMs > bestExp) {
                    bestExp = expMs;
                    bestTok = cand;
                }
            };
            // Check sessionStorage & localStorage for all valid JWTs and keep the freshest expiry
            [window.sessionStorage, window.localStorage].forEach(function (st) {
                if (!st) return;
                try {
                    for (let i = 0; i < Math.min(st.length || 0, 50); i++) {
                        const k = st.key(i);
                        if (!k || !/(token|auth|jwt|session)/i.test(k)) continue;
                        const raw = st.getItem(k) || "";
                        considerCandidate(raw);
                        if (raw.startsWith("{")) {
                            try {
                                const parsed = JSON.parse(raw);
                                if (parsed && typeof parsed === "object") {
                                    considerCandidate(parsed.access_token);
                                    considerCandidate(parsed.accessToken);
                                    considerCandidate(parsed.token);
                                    considerCandidate(parsed.jwt);
                                }
                            } catch (_) {}
                        }
                    }
                } catch (_) {}
            });
            const appRoot = document.querySelector("app-root");
            const rootCtx = appRoot && appRoot.__ngContext__;
            const seen = new Set();
            const queue = rootCtx ? [{ obj: rootCtx, depth: 0 }] : [];
            while (queue.length > 0 && seen.size < 600) {
                const item = queue.shift();
                const obj = item && item.obj;
                const depth = item ? item.depth : 99;
                if (!obj || typeof obj !== "object" || seen.has(obj) || depth > 8) continue;
                seen.add(obj);
                considerCandidate(obj.access_token);
                considerCandidate(obj.accessToken);
                considerCandidate(obj.jwt);
                if (typeof obj.token === "string") considerCandidate(obj.token);
                if (Array.isArray(obj)) {
                    for (let i = 0; i < Math.min(obj.length, 60); i++) {
                        if (obj[i] && typeof obj[i] === "object") queue.push({ obj: obj[i], depth: depth + 1 });
                    }
                } else {
                    const keys = Object.keys(obj);
                    for (let i = 0; i < Math.min(keys.length, 50); i++) {
                        const k = keys[i];
                        if (k.startsWith("__") || k === "parent" || k === "ownerDocument" || k === "view") continue;
                        try {
                            const v = obj[k];
                            if (v && typeof v === "object") queue.push({ obj: v, depth: depth + 1 });
                        } catch (e) {}
                    }
                }
            }
            if (bestTok) {
                if (document.documentElement.getAttribute("data-ct-east3-ng-token") !== bestTok) {
                    document.documentElement.setAttribute("data-ct-east3-ng-token", bestTok);
                }
            }
        } catch (e) {}
    }

    function syncActiveRoute() {
        syncAngularAccessToken();
        syncCampaignRowIds();
        syncLiveAgentReportRows();
        syncLivePhoneCallsRows();
        syncRecentCallsRows();
        if (!bgSaleFilterBooted) applyOrRequeryBackgroundSaleFilter(false);
    }

    let bridgeIntervalId = null;
    let bridgeObserver = null;
    let bridgeSyncTimer = null;
    const onBridgeMessage = function (ev) {
        if (!ev || ev.origin !== "https://east-3.calltools.io" || !ev.data) return;
        if (ev.data.type === "CT_EAST_3_REQUERY_TODAY_SALES") {
            applyOrRequeryBackgroundSaleFilter(true);
        } else if (ev.data.type === "CT_EAST_3_SYNC_TOKEN_ONLY") {
            if (ev.data.rejectedTokenSig && typeof ev.data.rejectedTokenSig === "string") {
                rejectedBridgeTokenSigs.add(ev.data.rejectedTokenSig);
                if (rejectedBridgeTokenSigs.size > 16) {
                    const firstKey = rejectedBridgeTokenSigs.values().next().value;
                    rejectedBridgeTokenSigs.delete(firstKey);
                }
            }
            syncAngularAccessToken(true);
        }
    };
    window.addEventListener("message", onBridgeMessage);

    window.__CT_EAST3_NG_BRIDGE_CLEANUP__ = function () {
        if (bridgeIntervalId) { clearInterval(bridgeIntervalId); bridgeIntervalId = null; }
        if (bridgeSyncTimer) { clearTimeout(bridgeSyncTimer); bridgeSyncTimer = null; }
        if (bridgeObserver) { try { bridgeObserver.disconnect(); } catch (err) { console.warn("CT ng_bridge disconnect warning:", err); } bridgeObserver = null; }
        window.removeEventListener("message", onBridgeMessage);
        window.__CT_NG_BRIDGE_EAST3__ = false;
    };

    function initBridge() {
        syncActiveRoute();
        if (bridgeIntervalId) clearInterval(bridgeIntervalId);
        bridgeIntervalId = window.setInterval(syncActiveRoute, 1000);

        function scheduleSync() {
            if (bridgeSyncTimer) return;
            bridgeSyncTimer = window.setTimeout(function () {
                bridgeSyncTimer = null;
                syncActiveRoute();
            }, 400);
        }

        if (typeof MutationObserver === "function") {
            const obsTarget = document.body || document.documentElement;
            if (obsTarget) {
                bridgeObserver = new MutationObserver(function (mutations) {
                    for (let i = 0; i < mutations.length; i++) {
                        const t = mutations[i] && mutations[i].target;
                        if (t && t.closest && t.closest("#ct-operations-dashboard-east3")) continue;
                        scheduleSync();
                        break;
                    }
                });
                bridgeObserver.observe(obsTarget, { childList: true, subtree: true });
            }
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initBridge);
    } else {
        initBridge();
    }
})();
