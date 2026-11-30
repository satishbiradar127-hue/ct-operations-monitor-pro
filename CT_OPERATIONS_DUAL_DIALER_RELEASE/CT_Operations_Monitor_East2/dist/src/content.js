console.log("CT Operations Monitor (" + ("EAST-2") + ") — Production live feed controller v11.5.0"); // compat v11.3.8

(function () {
    "use strict";

    const TARGET_HOST = "east-2.calltools.io";
    const EDITION = "EAST-2";
    if (window.location.hostname && window.location.hostname !== TARGET_HOST) {
        console.log("CT Operations Monitor (" + EDITION + ") — wrong host " + window.location.hostname + "; expected " + TARGET_HOST);
        return;
    }

    const POLL_MS = 1000;
    const NATIVE_REFRESH_MS = 5000;
    const REFRESH_VERIFY_TIMEOUT_MS = 7000;
    const REFRESH_VERIFY_STEP_MS = 350;
    const INBOUND_DATA_KEY = "ct_east2_last_known_queues_v1";
    const INBOUND_STATUS_KEY = "ct_east2_inbound_feed_status_v1";
    const INBOUND_STORAGE_DATA_KEY = "ct_east2_inbound_data_v2";
    const INBOUND_STORAGE_STATUS_KEY = "ct_east2_inbound_status_v2";
    const VERIFIED_FILTERS_KEY = "ct_east2_verified_campaign_filters_v1";
    const LIVE_FILTERS_INVENTORY_KEY = "ct_east2_live_filters_inventory_v1";
    const FILTER_ID_MAP_KEY = "ct_east2_filter_id_map_v1";
    const SALES_DOM_FEED_KEY = "ct_east2_sales_dom_feed_v1";
    const CONTACT_TAGS_CACHE_KEY = "ct_east2_contact_tags_cache_v1";
    let lastContactTagsSig = "";
    let lastContactTagsWriteAt = 0;
    const SALES_MONITOR_PARAM = "ct_sales_monitor";
    const SALES_IFRAME_ID = "ct-operations-hidden-sales-feed-east2";
    const SALES_RC_IFRAME_ID = "ct-operations-hidden-recent-calls-east2";
    const FEED_HEALTH_KEY = "ct_east2_feed_health_v1";
    const SALES_PROBE_INTERVAL_MS = 10000;
    const SALES_EXTERNAL_FRESH_MS = 12000;
    const SALES_PROBE_TIMEOUT_MS = 8500;
    let lastSalesSig = "";
    let lastSalesWriteAt = 0;
    let lastSalesProbeAt = 0;
    let lastRcRequeryAt = 0;
    let salesProbeInFlight = null;
    let nextSalesRouteKind = "live_agent_report";
    let urgentSalesProbePending = false;
    const lastCampGoalSigByCid = new Map();

    function updateFeedHealthRecord(feedKey, patch) {
        if (!feedKey || typeof localStorage === "undefined") return;
        try {
            const raw = localStorage.getItem(FEED_HEALTH_KEY);
            const map = raw ? (JSON.parse(raw) || {}) : {};
            const prev = (map[feedKey] && typeof map[feedKey] === "object") ? map[feedKey] : {};
            map[feedKey] = Object.assign({}, prev, patch || {});
            localStorage.setItem(FEED_HEALTH_KEY, JSON.stringify(map));
        } catch (e) {}
    }
    let lastEditWriteAt = 0;
    let lastEditSig = "";
    const INBOUND_COORDINATION_MS = 5000;
    const INBOUND_HEARTBEAT_MS = 2500;
    const INBOUND_MONITOR_PARAM = "ct_inbound_monitor";
    // No-data-change is not equivalent to a stale feed. The native table can
    // remain live while metrics are unchanged, so feed health is heartbeat based.

    let lastPersistedFeedStatusSig = "";
    let lastPersistedFeedStatusAt = 0;

    function currentRoute() {
        const path = window.location.pathname.replace(/\/+$/, "");
        if (path === "/manager/campaigns") return "campaigns";
        if (path.startsWith("/manager/campaigns/edit/")) return "campaign_edit";
        if (path === "/manager/queues") return "queues";
        if (path === "/manager/live-filters" || path.startsWith("/manager/live-filters")) return "live_filters";
        if (path === "/manager/live-agent-report" || path.startsWith("/manager/live-agent-report")) return "live_agent_report";
        if (path === "/manager/live-phone-calls" || path.startsWith("/manager/live-phone-calls")) return "live_phone_calls";
        if (path === "/manager/recent-calls" || path.startsWith("/manager/recent-calls")) return "recent_calls";
        if (path === "/manager/contacts" || path.startsWith("/manager/contacts")) return "contacts";
        if (path === "/manager/goals" || path.startsWith("/manager/goals")) return "goals";
        if (path === "/manager/opportunities" || path.startsWith("/manager/opportunities")) return "opportunities";
        return "other";
    }

    const LF_MONITOR_PARAM = "ct_lf_monitor";
    const LF_INVENTORY_IFRAME_ID = "ct-operations-hidden-livefilters-feed-east2";
    const LF_EDIT_IFRAME_ID = "ct-operations-hidden-campaign-filter-east2";
    const LF_INVENTORY_REFRESH_MS = 4500;
    const LF_ACTIVE_PROBE_MS = 8000;
    const LF_IDLE_PROBE_MS = 45000;
    const LF_BETWEEN_PROBES_MS = 550;
    const LF_PROBE_TIMEOUT_MS = 9000;
    const MANUAL_REFRESH_TIMEOUT_MS = 10500;
    let lastInvSig = "";
    let lastInvWriteAt = 0;
    let invCompletedEpoch = -1;
    let editCompletedEpoch = -1;
    let bgCampCompletedEpoch = -1;
    let salesCompletedEpoch = -1;
    let lfInvInFlightStartedAt = 0;
    let lfInvLastCompletedAt = 0;
    let lfProbeInFlight = null;
    let lfLastProbeCompletedAt = 0;
    const lfLastProbeByCid = {};
    let lfAuthPaused = false;
    let lfSpaBooted = false;
    let lfSpaLastCompletedKind = "";
    let lfConsecutiveTimeouts = 0;
    let bgRouteEpoch = 0;
    let manualRefreshSession = null;

    function isCampaignsPage() { return currentRoute() === "campaigns"; }
    function isTopLevelCampaignsPage() { return isCampaignsPage() && (typeof window === "undefined" || !window.top || window === window.top); }
    function isBackgroundCampaignsFrame() { return isCampaignsPage() && new URLSearchParams(window.location.search).get(LF_MONITOR_PARAM) === "1" && (typeof window !== "undefined" && window.top && window !== window.top); }
    function isCampaignEditPage() { return currentRoute() === "campaign_edit"; }
    function isQueuesPage() { return currentRoute() === "queues"; }
    function isLiveFiltersPage() { return currentRoute() === "live_filters"; }
    function isContactsPage() { return currentRoute() === "contacts"; }
    function isSalesMonitorRoute() {
        const r = currentRoute();
        return r === "live_agent_report" || r === "live_phone_calls" || r === "recent_calls" || r === "contacts" || r === "goals" || r === "opportunities";
    }
    function isBackgroundSalesFrame() {
        return isSalesMonitorRoute() &&
            new URLSearchParams(window.location.search).get(SALES_MONITOR_PARAM) === "1" &&
            (typeof window !== "undefined" && window.top && window !== window.top);
    }
    function isBackgroundCampaignEditFrame() { return isCampaignEditPage() && new URLSearchParams(window.location.search).get(LF_MONITOR_PARAM) === "1"; }
    function isBackgroundLiveFiltersFrame() { return isLiveFiltersPage() && new URLSearchParams(window.location.search).get(LF_MONITOR_PARAM) === "1"; }
    function isMonitorPage() { return isCampaignsPage() || isQueuesPage() || isCampaignEditPage() || isLiveFiltersPage() || isSalesMonitorRoute(); }

    function normFilterKey(name) {
        return String(name || "")
            .replace(/[\(\[]\s*(?:Count|Contacts)?\s*:?\s*[0-9,]+\s*[\)\]]/gi, "")
            .replace(/\s*\(\s*Not\s+Active\s*\)\s*$/i, "")
            .trim()
            .toLowerCase();
    }

    function observeLiveFiltersPage() {
        if (!isLiveFiltersPage()) return false;
        if (!window.CTParser || !window.CTParser.readLiveFilters) return false;
        try {
            const filters = window.CTParser.readLiveFilters(document);
            if (filters && filters.length > 0) {
                const now = Date.now();
                const sig = filters.map(function (f) { return [f.id, f.name, f.active ? 1 : 0, f.count, f.totalCount].join(":"); }).join("|");
                const needEpochNotify = isBackgroundLiveFiltersFrame() && invCompletedEpoch !== bgRouteEpoch;
                if (!needEpochNotify && sig === lastInvSig && (now - lastInvWriteAt) < 4000) {
                    return false;
                }
                let inventory = {};
                let idMap = {};
                try {
                    inventory = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}");
                } catch (e) {}
                try {
                    idMap = JSON.parse(localStorage.getItem(FILTER_ID_MAP_KEY) || "{}");
                } catch (e) {}
                if (!inventory.items || typeof inventory.items !== "object") inventory.items = {};

                const observedByNormName = new Set();
                filters.forEach(function (f) {
                    const nKey = normFilterKey(f.name);
                    if (nKey) observedByNormName.add(nKey);
                    const mapHit = nKey && idMap[nKey] ? idMap[nKey] : null;
                    const resolvedId = (f.rawId && /^[0-9]+$/.test(String(f.rawId)))
                        ? String(f.rawId)
                        : (mapHit && mapHit.filterId && /^[0-9]+$/.test(String(mapHit.filterId)) ? String(mapHit.filterId) : String(f.id));
                    const slugId = String(f.id);
                    if (slugId !== resolvedId && inventory.items[slugId]) {
                        delete inventory.items[slugId];
                    }
                    const existingInv = inventory.items[resolvedId];
                    const nextObsAt = Number(f.observedAt || now);
                    if (existingInv && existingInv.observedAt && nextObsAt < Number(existingInv.observedAt)) {
                        return;
                    }
                    inventory.items[resolvedId] = {
                        id: resolvedId,
                        name: f.name,
                        active: f.active,
                        count: f.count,
                        totalCount: f.totalCount,
                        totalCountSource: f.totalCount !== null && f.totalCount !== undefined ? "LIVE_FILTERS_PAGE" : "UNAVAILABLE",
                        observedAt: nextObsAt,
                        source: "LIVE_FILTERS_PAGE"
                    };
                });

                // Prune deleted / unreferenced stale ghost entries when we have an authoritative filter catalog map
                const catalogKnownCount = Object.keys(idMap).length;
                Object.keys(inventory.items).forEach(function (k) {
                    const item = inventory.items[k];
                    if (!item || !item.name) {
                        delete inventory.items[k];
                        return;
                    }
                    const nKey = normFilterKey(item.name);
                    const inLiveScan = observedByNormName.has(nKey);
                    const inCatalog = catalogKnownCount > 0 && Boolean(idMap[nKey]);
                    const itemAge = now - (Number(item.observedAt) || 0);
                    if (!inLiveScan && ((catalogKnownCount > 0 && !inCatalog) || itemAge > 300000)) {
                        delete inventory.items[k];
                    }
                });

                inventory.lastObservedAt = Math.max(Number(inventory.lastObservedAt || 0), now);
                inventory.totalCount = Object.keys(inventory.items).length;
                lastInvSig = sig;
                lastInvWriteAt = now;
                invCompletedEpoch = bgRouteEpoch;

                try {
                    localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(inventory));
                    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                        const obj = {};
                        obj[LIVE_FILTERS_INVENTORY_KEY] = inventory;
                        chrome.storage.local.set(obj);
                    }
                    if (window.parent && window.parent !== window) {
                        window.parent.postMessage({
                            type: "CT_EAST_2_BG_INVENTORY_OBSERVED",
                            dialer: EDITION,
                            inventory: inventory,
                            count: filters.length,
                            observedAt: now
                        }, window.location.origin);
                    } else {
                        window.dispatchEvent(new CustomEvent("CT_EAST_2_INVENTORY_UPDATED", { detail: { count: filters.length, observedAt: now } }));
                        document.dispatchEvent(new CustomEvent("CT_EAST_2_INVENTORY_UPDATED", { detail: { count: filters.length, observedAt: now } }));
                    }
                } catch (e) {}
                return true;
            }
        } catch (e) {}
        return false;
    }

    function observeCampaignEditForm() {
        if (!window.CTParser || !window.CTParser.readCampaignEditForm) return false;
        try {
            const editData = window.CTParser.readCampaignEditForm(document);
            if (!editData) return false;

            const pathCidMatch = String(window.location.pathname || "").match(/\/manager\/campaigns\/edit\/([0-9]+)/i);
            if (pathCidMatch && editData.campaignId && String(editData.campaignId).trim() !== pathCidMatch[1]) {
                return false;
            }

            // Cache permitted dropdown filterId <-> filterName mapping AND sync full authoritative catalog into inventory
            const now = Date.now();
            if (Array.isArray(editData.filterCatalog) && editData.filterCatalog.length > 0) {
                try {
                    const idMap = {};
                    const catById = {};
                    const catByNorm = {};
                    editData.filterCatalog.forEach(function (f) {
                        if (f && f.filterId && f.name) {
                            const key = normFilterKey(f.name);
                            const fid = String(f.filterId).trim();
                            const entryMap = { filterId: fid, name: f.name, count: f.count, active: f.active !== false };
                            idMap[key] = entryMap;
                            catById[fid] = entryMap;
                            catByNorm[key] = entryMap;
                        }
                    });
                    localStorage.setItem(FILTER_ID_MAP_KEY, JSON.stringify(idMap));

                    const inv = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}");
                    if (!inv.items || typeof inv.items !== "object") inv.items = {};
                    let invUpdated = false;

                    // Migrate slug keys to numeric filter IDs and remove deleted filters absent from catalog + recent scan
                    Object.keys(inv.items).forEach(function (k) {
                        const item = inv.items[k];
                        if (!item || !item.name) {
                            delete inv.items[k];
                            invUpdated = true;
                            return;
                        }
                        const nKey = normFilterKey(item.name);
                        const catHit = catById[k] || catByNorm[nKey] || null;
                        if (!catHit) {
                            // Remove stale ghost filters that no longer exist in CallTools catalog
                            if ((now - (Number(item.observedAt) || 0)) > 15000) {
                                delete inv.items[k];
                                invUpdated = true;
                            }
                            return;
                        }
                        if (k !== catHit.filterId) {
                            if (!inv.items[catHit.filterId]) {
                                inv.items[catHit.filterId] = Object.assign({}, item, { id: catHit.filterId });
                            }
                            delete inv.items[k];
                            invUpdated = true;
                        }
                    });

                    // Sync active flags, live counts, and page-2 items from the full unpaginated CallTools <select> catalog
                    editData.filterCatalog.forEach(function (f) {
                        if (!f || !f.filterId || !f.name) return;
                        const fid = String(f.filterId).trim();
                        const existing = inv.items[fid];
                        const isLiveActive = f.active !== false;
                        const prevObsAt = existing ? (Number(existing.observedAt) || 0) : 0;
                        if (prevObsAt > now) return;
                        const hasVerifiedLiveTotal = Boolean(existing && existing.totalCount !== undefined && existing.totalCount !== null && (existing.source === "LIVE_FILTERS_PAGE" || existing.totalCountSource === "LIVE_FILTERS_PAGE"));
                        const prevTotal = hasVerifiedLiveTotal ? Number(existing.totalCount) : null;
                        const prevCount = existing && existing.count !== undefined && existing.count !== null ? Number(existing.count) : null;
                        const recentlyScannedOnPage1 = existing && existing.source === "LIVE_FILTERS_PAGE" && (now - prevObsAt) < 12000;
                        const nextCount = isLiveActive
                            ? (f.count !== null && f.count !== undefined ? Number(f.count) : (recentlyScannedOnPage1 ? prevCount : null))
                            : (recentlyScannedOnPage1 ? prevCount : null);
                        if (!existing || existing.active !== isLiveActive || (!recentlyScannedOnPage1 && (existing.count !== nextCount || (now - prevObsAt) >= 4000))) {
                            inv.items[fid] = {
                                id: fid,
                                name: f.name,
                                active: isLiveActive,
                                count: nextCount,
                                totalCount: prevTotal,
                                totalCountSource: hasVerifiedLiveTotal ? "LIVE_FILTERS_PAGE" : "UNAVAILABLE_ON_EDIT_SELECT",
                                observedAt: recentlyScannedOnPage1 ? prevObsAt : now,
                                source: recentlyScannedOnPage1 ? "LIVE_FILTERS_PAGE" : "CAMPAIGN_EDIT_CATALOG"
                            };
                            invUpdated = true;
                        }
                    });

                    if (invUpdated) {
                        inv.totalCount = Object.keys(inv.items).length;
                        inv.lastObservedAt = Math.max(Number(inv.lastObservedAt || 0), now);
                        localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(inv));
                        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                            const objInv = {};
                            objInv[LIVE_FILTERS_INVENTORY_KEY] = inv;
                            chrome.storage.local.set(objInv);
                        }
                    }
                } catch (e) {}
            }

            // Skip transient mid-load state until campaign form has actually hydrated
            if (editData.status === "LOADING") return false;
            if (editData.campaignId && editData.campaignId !== "unknown" && (editData.liveFilter || editData.status === "NONE")) {
                const cid = String(editData.campaignId).trim();
                if (!cid || !/^[0-9]+$/.test(cid)) return false;

                const sig = [cid, editData.campaignName || "", editData.liveFilter || "", editData.filterId || "", editData.filterCount ?? "", editData.status || ""].join("|");
                const needEpochNotify = isBackgroundCampaignEditFrame() && editCompletedEpoch !== bgRouteEpoch;
                if (!needEpochNotify && sig === lastEditSig && (now - lastEditWriteAt) < 5000) {
                    return false;
                }

                let registry = {};
                try {
                    registry = JSON.parse(localStorage.getItem(VERIFIED_FILTERS_KEY) || "{}");
                } catch (e) {}

                // Clean registry of non-numeric or contaminated keys
                Object.keys(registry).forEach(function(k) {
                    if (!/^[0-9]+$/.test(k)) {
                        delete registry[k];
                    } else if (registry[k] && registry[k].liveFilter && (
                        String(registry[k].liveFilter).startsWith("Detected:") ||
                        String(registry[k].liveFilter).toLowerCase().includes("calltools operations") ||
                        String(registry[k].liveFilter).toLowerCase().includes("scheduled tasks")
                    )) {
                        delete registry[k];
                    }
                });

                const entry = {
                    campaignId: cid,
                    campaignName: editData.campaignName || "",
                    liveFilter: editData.liveFilter || null,
                    rawLiveFilter: editData.rawLiveFilter || null,
                    filterId: editData.filterId || null,
                    filterCount: editData.filterCount !== undefined ? editData.filterCount : null,
                    filterActive: editData.filterActive !== undefined ? editData.filterActive : true,
                    status: editData.status || (editData.liveFilter ? "ASSIGNED" : "NONE"),
                    source: "CAMPAIGN_EDIT_DOM",
                    timestamp: editData.timestamp || now
                };

                const existingReg = registry[cid];
                if (existingReg && existingReg.timestamp && Number(entry.timestamp || 0) < Number(existingReg.timestamp)) {
                    return false;
                }

                // STRICTLY KEY ONLY BY IMMUTABLE CAMPAIGN ID! NEVER BY NAME!
                registry[cid] = entry;
                lastEditSig = sig;
                lastEditWriteAt = now;
                editCompletedEpoch = bgRouteEpoch;

                try {
                    localStorage.setItem(VERIFIED_FILTERS_KEY, JSON.stringify(registry));
                    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                        const obj = {};
                        obj[VERIFIED_FILTERS_KEY] = registry;
                        chrome.storage.local.set(obj);
                    }
                    if (window.parent && window.parent !== window) {
                        window.parent.postMessage({
                            type: "CT_EAST_2_BG_FILTER_OBSERVED",
                            dialer: EDITION,
                            entry: entry,
                            catalogCount: Array.isArray(editData.filterCatalog) ? editData.filterCatalog.length : 0
                        }, window.location.origin);
                    } else {
                        window.dispatchEvent(new CustomEvent("CT_EAST_2_VERIFIED_FILTER_CHANGED", { detail: entry }));
                        document.dispatchEvent(new CustomEvent("CT_EAST_2_VERIFIED_FILTER_CHANGED", { detail: entry }));
                    }
                } catch (e) {}
                return true;
            }
        } catch (e) {}
        return false;
    }
    function isBackgroundInboundMonitor() {
        return isQueuesPage() && new URLSearchParams(window.location.search).get(INBOUND_MONITOR_PARAM) === "1";
    }

    const INBOUND_IFRAME_ID = "ct-operations-hidden-queue-feed-east2";
    const INBOUND_IFRAME_URL = "https://east-2.calltools.io/manager/queues?ct_inbound_monitor=1&ct_inbound_owner=ctompro_east2";
    let inboundIframe = null;
    let inboundIframeReady = false;

    function isInboundMonitorFrame() {
        return isQueuesPage() && new URLSearchParams(window.location.search).get(INBOUND_MONITOR_PARAM) === "1";
    }

    function setInboundFrameStatus(status, reason) {
        if (!isCampaignsPage()) return;
        const now = Date.now();
        persistInboundFeedStatus(status, 0, now);
        try {
            localStorage.setItem(INBOUND_STATUS_KEY, JSON.stringify({
                status: String(status || "WAITING"), heartbeatAt: now, rowCount: 0,
                backgroundMonitor: false, route: "campaigns", reason: String(reason || "")
            }));
        } catch (error) {}
    }

    function ensureInboundFeedMonitor() {
        if (!isTopLevelCampaignsPage()) return;
        let frame = document.getElementById(INBOUND_IFRAME_ID);
        if (frame && frame.tagName !== "IFRAME") {
            try { frame.remove(); } catch (error) {}
            frame = null;
        }
        if (!frame) {
            frame = document.createElement("iframe");
            frame.id = INBOUND_IFRAME_ID;
            frame.title = "CT Operations Monitor native Queue feed";
            frame.setAttribute("aria-hidden", "true");
            frame.tabIndex = -1;
            frame.style.cssText = "position:fixed;left:-10000px;top:-10000px;width:2px;height:2px;border:0;opacity:0;pointer-events:none;visibility:hidden;";
            frame.addEventListener("load", function () {
                inboundIframeReady = true;
                try {
                    const path = String(frame.contentWindow.location.pathname || "");
                    if (/\/(login|signin)(?:\/|$)/i.test(path)) {
                        inboundIframeReady = false;
                        setInboundFrameStatus("AUTH_REQUIRED", "CallTools redirected the hidden Queue feed to the login screen");
                        return;
                    }
                } catch (error) {}
                setInboundFrameStatus("VERIFYING", "Hidden native Queue feed loaded; waiting for verified Queue table");
            });
            frame.addEventListener("error", function () {
                inboundIframeReady = false;
                setInboundFrameStatus("FRAME_ERROR", "Hidden native Queue feed could not load");
            });
            document.documentElement.appendChild(frame);
        }
        inboundIframe = frame;
        if (!frame.src || frame.src.indexOf("ct_inbound_monitor=1") === -1) frame.src = INBOUND_IFRAME_URL;
    }

    function ensureOffscreenIframe(frameId, title) {
        let frame = document.getElementById(frameId);
        if (frame && frame.tagName !== "IFRAME") {
            try { frame.remove(); } catch (e) {}
            frame = null;
        }
        if (!frame) {
            frame = document.createElement("iframe");
            frame.id = frameId;
            frame.title = title;
            frame.setAttribute("aria-hidden", "true");
            frame.tabIndex = -1;
            frame.style.cssText = "position:fixed;left:-20000px;top:-20000px;width:1024px;height:700px;border:0;opacity:0;pointer-events:none;";
            frame.addEventListener("load", function () {
                try {
                    const p = String(frame.contentWindow.location.pathname || "");
                    if (/\/(login|signin)(?:\/|$)/i.test(p)) {
                        lfAuthPaused = true;
                        lfSpaBooted = false;
                        lfProbeInFlight = null;
                        lfInvInFlightStartedAt = 0;
                    }
                } catch (e) {}
            });
            document.documentElement.appendChild(frame);
        }
        return frame;
    }

    function teardownLiveFilterMonitors() {
        [LF_INVENTORY_IFRAME_ID, LF_EDIT_IFRAME_ID].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) {
                try { el.remove(); } catch (e) {}
            }
        });
        lfSpaBooted = false;
        lfSpaLastCompletedKind = "";
        lfProbeInFlight = null;
        lfInvInFlightStartedAt = 0;
    }

    function collectProbeCampaignTargets() {
        const byId = new Map();
        const opIds = new Set();
        try {
            const rawOp = JSON.parse(localStorage.getItem("ct_east2_operating_campaigns") || "[]");
            if (Array.isArray(rawOp)) {
                rawOp.forEach(function (v) {
                    const s = String(v || "").trim();
                    if (/^[0-9]+$/.test(s)) opIds.add(s);
                });
            }
        } catch (e) {}

        // 1. Live Angular row index exported passively by ng_bridge.js (dialer-scoped attribute)
        try {
            const rawIdx = document.documentElement
                ? (document.documentElement.getAttribute("data-ct-east2-campaign-index") || document.documentElement.getAttribute("data-ct-campaign-index"))
                : "";
            if (rawIdx) {
                const arr = JSON.parse(rawIdx);
                if (Array.isArray(arr)) {
                    arr.forEach(function (item) {
                        if (item && item.dialer && item.dialer !== EDITION) return;
                        const cid = item && item.id ? String(item.id).trim() : "";
                        if (/^[0-9]+$/.test(cid)) {
                            byId.set(cid, {
                                id: cid,
                                name: String(item.name || "").trim(),
                                active: item.active === true,
                                operating: opIds.has(cid)
                            });
                        }
                    });
                }
            }
        } catch (e) {}

        // 2. Parsed native campaigns table rows
        try {
            if (window.CTParser && window.CTParser.readCampaigns) {
                const parsed = window.CTParser.readCampaigns() || [];
                parsed.forEach(function (c) {
                    const cid = String((c && (c.rawId || c.id)) || "").trim();
                    if (/^[0-9]+$/.test(cid)) {
                        const prev = byId.get(cid) || { id: cid, name: c.name || "", active: false, operating: opIds.has(cid) };
                        byId.set(cid, {
                            id: cid,
                            name: c.name || prev.name,
                            active: c.active === true || prev.active,
                            operating: opIds.has(cid) || prev.operating
                        });
                    }
                });
            }
        } catch (e) {}

        // 3. Previously observed verified registry keys
        try {
            const reg = JSON.parse(localStorage.getItem(VERIFIED_FILTERS_KEY) || "{}");
            Object.keys(reg).forEach(function (k) {
                if (/^[0-9]+$/.test(k) && !byId.has(k)) {
                    byId.set(k, {
                        id: k,
                        name: (reg[k] && reg[k].campaignName) || "",
                        active: false,
                        operating: opIds.has(k)
                    });
                }
            });
        } catch (e) {}

        // 4. Explicit operating IDs
        opIds.forEach(function (cid) {
            if (!byId.has(cid)) {
                byId.set(cid, { id: cid, name: "", active: false, operating: true });
            }
        });

        return Array.from(byId.values());
    }

    function pickNextCampaignToProbe(targets, now, forceNow) {
        if (!targets.length) return null;
        const neverProbed = targets.filter(function (t) { return !lfLastProbeByCid[t.id]; })
            .sort(function (a, b) { return ((b.operating || b.active) ? 1 : 0) - ((a.operating || a.active) ? 1 : 0); });
        if (neverProbed.length > 0) return neverProbed[0];

        const duePriority = targets.filter(function (t) {
            return (t.operating || t.active) && (forceNow || (now - (lfLastProbeByCid[t.id] || 0)) >= LF_ACTIVE_PROBE_MS);
        }).sort(function (a, b) { return (lfLastProbeByCid[a.id] || 0) - (lfLastProbeByCid[b.id] || 0); });

        const dueStandby = targets.filter(function (t) {
            return !(t.operating || t.active) && (forceNow || (now - (lfLastProbeByCid[t.id] || 0)) >= LF_IDLE_PROBE_MS);
        }).sort(function (a, b) { return (lfLastProbeByCid[a.id] || 0) - (lfLastProbeByCid[b.id] || 0); });

        if (duePriority.length > 0) return duePriority[0];
        if (dueStandby.length > 0) return dueStandby[0];
        return null;
    }

    function dispatchBgSpaStep(frame, routePath, kind, cid, forceHardReload) {
        const now = Date.now();
        lfProbeInFlight = { kind: kind, cid: cid || null, startedAt: now };
        if (kind === "live_filters") lfInvInFlightStartedAt = now;

        let usedSpa = false;
        if (!forceHardReload && lfSpaBooted && lfConsecutiveTimeouts === 0) {
            try {
                const fw = frame.contentWindow;
                const fwPath = fw && fw.location && fw.location.pathname ? String(fw.location.pathname) : "";
                if (fw && fw.history && fwPath && !/\/(login|signin)(?:\/|$)/i.test(fwPath)) {
                    fw.history.pushState(null, "", routePath);
                    const PopCtor = fw.PopStateEvent || PopStateEvent;
                    fw.dispatchEvent(new PopCtor("popstate", { state: null }));
                    usedSpa = true;
                }
            } catch (e) {
                usedSpa = false;
            }
        }
        if (!usedSpa) {
            lfSpaBooted = false;
            const sep = routePath.includes("?") ? "&" : "?";
            frame.src = "https://" + TARGET_HOST + routePath + sep + "ct_ts=" + now;
        }
    }

    function coordinateLiveFilterMonitors(forceNow) {
        if (!isTopLevelCampaignsPage()) {
            teardownLiveFilterMonitors();
            return;
        }
        if (lfAuthPaused) return;

        // Clean up any stale second iframe from prior releases
        const legacyInv = document.getElementById(LF_INVENTORY_IFRAME_ID);
        if (legacyInv) {
            try { legacyInv.remove(); } catch (e) {}
        }

        const now = Date.now();
        if (lfProbeInFlight) {
            if ((now - lfProbeInFlight.startedAt) < LF_PROBE_TIMEOUT_MS) return;
            // Timed out; record failure recovery with short retry backoff and force hard reload fallback
            lfConsecutiveTimeouts++;
            lfSpaBooted = false;
            if (lfProbeInFlight.cid) {
                lfLastProbeByCid[lfProbeInFlight.cid] = now - LF_IDLE_PROBE_MS + 3500;
            }
            if (lfProbeInFlight.kind === "live_filters") lfInvInFlightStartedAt = 0;
            lfLastProbeCompletedAt = now;
            lfSpaLastCompletedKind = lfProbeInFlight.kind;
            lfProbeInFlight = null;
        }

        const frame = ensureOffscreenIframe(LF_EDIT_IFRAME_ID, "CT Operations Monitor Unified Live Filter SPA feed");
        const targets = collectProbeCampaignTargets();

        // Priority Manual Refresh pipeline: campaigns -> live_filters -> active/operating campaign_edit
        if (manualRefreshSession && !manualRefreshSession.done) {
            if (manualRefreshSession.needCampaigns && !manualRefreshSession.doneCampaigns) {
                dispatchBgSpaStep(
                    frame,
                    "/manager/campaigns?" + LF_MONITOR_PARAM + "=1&ct_lf_owner=ctompro_east2",
                    "campaigns",
                    null,
                    !lfSpaBooted || lfConsecutiveTimeouts > 0 || lfSpaLastCompletedKind === "campaigns"
                );
                return;
            }
            if (manualRefreshSession.needInventory && !manualRefreshSession.doneInventory) {
                dispatchBgSpaStep(
                    frame,
                    "/manager/live-filters?" + LF_MONITOR_PARAM + "=1&ct_lf_owner=ctompro_east2",
                    "live_filters",
                    null,
                    !lfSpaBooted || lfConsecutiveTimeouts > 0 || lfSpaLastCompletedKind === "live_filters"
                );
                return;
            }
            if (manualRefreshSession.needEdit && !manualRefreshSession.doneEdit) {
                const editCid = manualRefreshSession.editCid || (targets[0] && targets[0].id);
                if (editCid) {
                    dispatchBgSpaStep(
                        frame,
                        "/manager/campaigns/edit/" + encodeURIComponent(editCid) + "?" + LF_MONITOR_PARAM + "=1&ct_lf_owner=ctompro_east2",
                        "campaign_edit",
                        editCid,
                        !lfSpaBooted || lfConsecutiveTimeouts > 0 || lfSpaLastCompletedKind === "campaign_edit"
                    );
                    return;
                }
                manualRefreshSession.doneEdit = true;
            }
        }

        if (!forceNow && lfLastProbeCompletedAt && (now - lfLastProbeCompletedAt) < LF_BETWEEN_PROBES_MS) {
            return;
        }

        // Always alternate clean component routes: live_filters <-> campaign_edit
        // This forces Angular to destroy & recreate CampaignEditComponent cleanly with zero cross-campaign leak.
        const needInitialBootOrInv = !lfSpaBooted || !lfInvLastCompletedAt;
        const canRunEdit = targets.length > 0 && lfSpaLastCompletedKind !== "campaign_edit";

        if (!needInitialBootOrInv && canRunEdit) {
            const nextCamp = pickNextCampaignToProbe(targets, now, Boolean(forceNow));
            if (nextCamp) {
                dispatchBgSpaStep(
                    frame,
                    "/manager/campaigns/edit/" + encodeURIComponent(nextCamp.id) + "?" + LF_MONITOR_PARAM + "=1&ct_lf_owner=ctompro_east2",
                    "campaign_edit",
                    nextCamp.id,
                    false
                );
                return;
            }
        }

        const invDue = needInitialBootOrInv || Boolean(forceNow) || (lfSpaLastCompletedKind !== "live_filters" && (!lfInvLastCompletedAt || (now - lfInvLastCompletedAt) >= LF_INVENTORY_REFRESH_MS));
        if (invDue) {
            dispatchBgSpaStep(
                frame,
                "/manager/live-filters?" + LF_MONITOR_PARAM + "=1&ct_lf_owner=ctompro_east2",
                "live_filters",
                null,
                lfConsecutiveTimeouts > 0 || !lfSpaBooted
            );
            return;
        }

        // If inventory isn't due yet, check if an edit probe is due via clean alternation
        const fallbackCamp = pickNextCampaignToProbe(targets, now, Boolean(forceNow));
        if (fallbackCamp && lfSpaLastCompletedKind !== "campaign_edit") {
            dispatchBgSpaStep(
                frame,
                "/manager/campaigns/edit/" + encodeURIComponent(fallbackCamp.id) + "?" + LF_MONITOR_PARAM + "=1&ct_lf_owner=ctompro_east2",
                "campaign_edit",
                fallbackCamp.id,
                false
            );
        }
    }

    function requestInboundIframeRefresh(forceReload) {
        if (!isCampaignsPage()) return;
        ensureInboundFeedMonitor();
        const frame = document.getElementById(INBOUND_IFRAME_ID);
        if (!frame) return;
        if (forceReload) {
            try {
                inboundIframeReady = false;
                frame.src = INBOUND_IFRAME_URL + "&ct_ts=" + Date.now();
                return;
            } catch (error) {}
        }
        if (!frame.contentWindow) return;
        try {
            frame.contentWindow.postMessage({ type: "CT_EAST_2_REFRESH_INBOUND_FEED", dialer: EDITION, manual: Boolean(forceReload) }, window.location.origin);
        } catch (error) {}
    }

    function teardownInboundIframe() {
        const frame = document.getElementById(INBOUND_IFRAME_ID);
        if (frame) {
            try { frame.remove(); } catch (error) {}
        }
        inboundIframe = null;
        inboundIframeReady = false;
    }

    function teardownSalesFeedMonitor() {
        const frame = document.getElementById(SALES_IFRAME_ID);
        if (frame) {
            try { frame.remove(); } catch (e) {}
        }
    }

    function readStoredSalesFeed() {
        try {
            const raw = localStorage.getItem(SALES_DOM_FEED_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            return (parsed && typeof parsed === "object") ? parsed : {};
        } catch (e) {
            return {};
        }
    }

    function persistSalesFeedPayload(patch, route) {
        const now = Date.now();
        const current = readStoredSalesFeed();
        const next = Object.assign({
            larAgents: [],
            recentCalls: [],
            goalsRows: [],
            opportunitiesRows: [],
            lastLarAt: null,
            lastRecentCallsAt: null,
            lastGoalsAt: null,
            lastOppsAt: null
        }, current, patch || {}, { updatedAt: now });

        try { localStorage.setItem(SALES_DOM_FEED_KEY, JSON.stringify(next)); } catch (e) {}
        try {
            if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                chrome.storage.local.set({ [SALES_DOM_FEED_KEY]: next });
            }
        } catch (e) {}

        if (isBackgroundSalesFrame() && window.parent && window.parent !== window) {
            try {
                window.parent.postMessage({
                    type: "CT_EAST_2_BG_SALES_OBSERVED",
                    dialer: EDITION,
                    route: route,
                    observedAt: now
                }, window.location.origin);
            } catch (e) {}
        }
        try {
            window.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: route, observedAt: now } }));
            document.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: route, observedAt: now } }));
        } catch (e) {}
        return next;
    }

    function readStoredContactTagsCache() {
        try {
            const raw = localStorage.getItem(CONTACT_TAGS_CACHE_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && typeof parsed === "object" && parsed.items && typeof parsed.items === "object") {
                return parsed;
            }
        } catch (e) {}
        return { dialer: EDITION, version: 1, updatedAt: 0, items: {} };
    }

    function observeContactTagsDom() {
        if (!window.CTParser || !window.CTParser.readContactTagsDialog || isCallToolsLoginPage()) return null;
        if (isBackgroundCampaignEditFrame() || isBackgroundLiveFiltersFrame() || isBackgroundCampaignsFrame() || isBackgroundSalesFrame()) return null;
        const obs = window.CTParser.readContactTagsDialog(document);
        if (!obs || !obs.contactId) return null;

        const now = Date.now();
        const sig = obs.contactId + "|" + (obs.tagsObserved ? "T" : "F") + "|" + (obs.tags || []).join("|") + "|" + (obs.listIdField || "");
        if (sig === lastContactTagsSig && (now - lastContactTagsWriteAt) < 2500) {
            return obs;
        }
        lastContactTagsSig = sig;
        lastContactTagsWriteAt = now;

        const cache = readStoredContactTagsCache();
        if (!cache.items || typeof cache.items !== "object") cache.items = {};
        const cid = String(obs.contactId).trim();
        const prev = cache.items[cid];

        // Never overwrite verified Tags panel observations with an observation where the Tags drawer wasn't opened yet
        if (!obs.tagsObserved && prev && prev.tagsObserved) {
            return obs;
        }

        cache.dialer = EDITION;
        cache.version = 1;
        cache.updatedAt = now;
        cache.items[cid] = {
            dialer: EDITION,
            contactId: cid,
            tagsObserved: Boolean(obs.tagsObserved),
            tags: obs.tagsObserved ? (obs.tags || []).slice() : (prev && Array.isArray(prev.tags) ? prev.tags.slice() : []),
            listIdField: obs.listIdField || (prev && prev.listIdField) || null,
            source: obs.source || "CONTACT_TAGS_DOM",
            observedAt: obs.observedAt || now,
            validationStatus: obs.validationStatus || (obs.tagsObserved ? "VERIFIED" : "TAGS_PANEL_NOT_OPEN")
        };

        try { localStorage.setItem(CONTACT_TAGS_CACHE_KEY, JSON.stringify(cache)); } catch (e) {}
        try {
            if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                chrome.storage.local.set({ [CONTACT_TAGS_CACHE_KEY]: cache });
            }
        } catch (e) {}
        try {
            window.dispatchEvent(new CustomEvent("CT_EAST_2_CONTACT_TAGS_UPDATED", { detail: cache.items[cid] }));
            document.dispatchEvent(new CustomEvent("CT_EAST_2_CONTACT_TAGS_UPDATED", { detail: cache.items[cid] }));
        } catch (e) {}
        return cache.items[cid];
    }

    function observeSalesDomPage() {
        const route = currentRoute();
        if (!isSalesMonitorRoute() || !window.CTParser || isCallToolsLoginPage()) return;
        const now = Date.now();
        observeContactTagsDom();

        let rows = [];
        let patch = null;
        if (route === "live_agent_report" && window.CTParser.readLiveAgentReport) {
            rows = window.CTParser.readLiveAgentReport(document);
            if (!rows.length) return;
            patch = {
                larAgents: rows.slice(0, 300),
                lastLarAt: now,
                larObservedFromBg: isBackgroundSalesFrame()
            };
        } else if (route === "recent_calls" && window.CTParser.readRecentCalls) {
            rows = window.CTParser.readRecentCalls(document);
            const rcMeta = window.CTParser.readRecentCallsMeta ? window.CTParser.readRecentCallsMeta(document) : null;
            const tablePresent = Boolean(document.querySelector("table"));
            if (!rows.length && !(rcMeta && (rcMeta.hasSaleDispositionFilter || rcMeta.hasTodayOnlyFilter || rcMeta.totalResultsCount === 0)) && !tablePresent) {
                return;
            }
            const stored = readStoredSalesFeed();
            const isBg = isBackgroundSalesFrame();
            const isFilteredView = Boolean(rcMeta && (rcMeta.hasSaleDispositionFilter || rcMeta.hasTodayOnlyFilter));

            // Protect foreground operator filtered SALE rows from being overwritten by unfiltered background iframe scans
            let mergedRows = rows.slice(0, 250);
            if (isBg && !isFilteredView && stored.recentCallsMeta && (stored.recentCallsMeta.hasSaleDispositionFilter || stored.recentCallsMeta.hasTodayOnlyFilter) && Array.isArray(stored.recentCallsFiltered) && stored.recentCallsFiltered.length > 0) {
                const seenCallKey = new Set();
                const callKeyFn = (r) => [r.callId || "", r.contactId || "", r.startTimeText || "", r.endTimeText || "", r.agentName || ""].join("|");
                mergedRows = [];
                stored.recentCallsFiltered.concat(rows.slice(0, 250)).forEach((r) => {
                    if (!r) return;
                    const k = callKeyFn(r);
                    if (!seenCallKey.has(k)) {
                        seenCallKey.add(k);
                        mergedRows.push(r);
                    }
                });
                mergedRows = mergedRows.slice(0, 300);
            }
            patch = {
                recentCalls: mergedRows,
                recentCallsFiltered: isFilteredView ? rows.slice(0, 250) : (Array.isArray(stored.recentCallsFiltered) ? stored.recentCallsFiltered : []),
                recentCallsMeta: (isBg && !isFilteredView && stored.recentCallsMeta && stored.recentCallsMeta.hasSaleDispositionFilter) ? stored.recentCallsMeta : rcMeta,
                lastRecentCallsAt: now,
                recentCallsObservedFromBg: isBg
            };
        } else if (route === "live_phone_calls" && window.CTParser.readLivePhoneCallsState) {
            const lpcState = window.CTParser.readLivePhoneCallsState(document);
            const calls = Array.isArray(lpcState && lpcState.calls) ? lpcState.calls : [];
            if (!calls.length && !(lpcState && lpcState.tableReady)) return;
            rows = calls;
            patch = {
                livePhoneCalls: calls.slice(0, 250),
                livePhoneCallsAt: now,
                livePhoneCallsError: null,
                livePhoneCallsSource: "LIVE_PHONE_CALLS_DOM"
            };
        } else if (route === "goals" && window.CTParser.readGoalAchievements) {
            rows = window.CTParser.readGoalAchievements(document);
            if (!rows.length) return;
            patch = {
                goalsRows: rows.slice(0, 120),
                lastGoalsAt: now
            };
        } else if (route === "opportunities" && window.CTParser.readOpportunities) {
            rows = window.CTParser.readOpportunities(document);
            if (!rows.length) return;
            patch = {
                opportunitiesRows: rows.slice(0, 100),
                lastOppsAt: now
            };
        } else if (route === "contacts") {
            return;
        }
        if (!patch) return;

        const sig = route + "|" + JSON.stringify(rows.slice(0, 60)) + "|" + JSON.stringify(patch.recentCallsMeta || {});
        if (sig === lastSalesSig && (now - lastSalesWriteAt) < 4000) {
            return;
        }
        lastSalesSig = sig;
        lastSalesWriteAt = now;
        salesCompletedEpoch = bgRouteEpoch;
        persistSalesFeedPayload(patch, route);
    }

    const LIVE_CALLS_API_INTERVAL_MS = 10000;
    const USERS_MINIMAL_API_INTERVAL_MS = 60000;
    const METADATA_API_INTERVAL_MS = 180000;
    const CALLS_SALE_API_INTERVAL_MS = 15000;
    let lastLiveCallsApiAt = 0;
    let lastUsersApiAt = 0;
    let lastMetadataApiAt = 0;
    let lastCallsSaleApiAt = 0;
    let liveCallsApiInFlight = false;
    let cachedUsersMap = null;
    let cachedStatusesMap = null;
    let cachedSaleDispositionIds = null;
    let cachedCampaignsMap = null;
    let cachedFiltersMap = null;
    let cachedQueuesMap = null;
    let apiWorkforceAuthBackoffUntil = 0;
    let apiWorkforceBlockedTokenSig = "";
    let apiWorkforceConfirmedOk = false;

    function getCurrentSessionToken() {
        try {
            const ngTok = (typeof document !== "undefined" && document.documentElement)
                ? (document.documentElement.getAttribute("data-ct-east2-ng-token") || "")
                : "";
            if (ngTok && ngTok.startsWith("eyJ")) return ngTok;
            return window.sessionStorage ? (window.sessionStorage.getItem("access_token") || "") : "";
        } catch (e) {
            return "";
        }
    }

    function getCurrentSessionTokenSig() {
        const t = getCurrentSessionToken();
        return t ? (t.slice(0, 12) + ":" + t.length) : "";
    }

    function isJwtExpired(tok) {
        if (!tok || typeof tok !== "string" || tok.split(".").length < 2) return true;
        try {
            const payload = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
            return Boolean(payload && payload.exp && (payload.exp * 1000) <= (Date.now() + 5000));
        } catch (e) {
            return false;
        }
    }

    function isAppBootstrapping() {
        if (typeof document === "undefined") return false;
        if (document.readyState && document.readyState !== "complete") return true;
        const appRoot = document.querySelector("app-root");
        if (!appRoot || String(appRoot.innerHTML || "").trim().length < 50) return true;
        const spinner = appRoot.querySelector("mat-spinner, mat-progress-bar, [role='progressbar']");
        if (spinner) return true;
        return false;
    }

    async function readOnlyJsonGet(url) {
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") {
            throw new Error("CT.readOnlyRequest unavailable");
        }
        const tok = getCurrentSessionToken();
        const hdrs = { Accept: "application/json" };
        if (tok) hdrs["Authorization"] = "Bearer " + tok;
        const resp = await window.CT.readOnlyRequest(url, {
            method: "GET",
            headers: hdrs,
            credentials: "same-origin"
        });
        if (!resp || !resp.ok) {
            if (resp && (resp.status === 401 || resp.status === 403)) {
                // Direct fetch uses sessionStorage token which CallTools refreshes in Angular memory only;
                // back off API fetch without setting lfAuthPaused so same-origin Angular iframes continue cleanly.
                apiWorkforceConfirmedOk = false;
                apiWorkforceAuthBackoffUntil = Date.now() + 120000;
                apiWorkforceBlockedTokenSig = getCurrentSessionTokenSig();
            }
            throw new Error("HTTP " + (resp ? resp.status : "NO_RESPONSE") + " for " + url);
        }
        apiWorkforceConfirmedOk = true;
        apiWorkforceAuthBackoffUntil = 0;
        return resp.json();
    }

    function unwrapApiList(payload) {
        if (Array.isArray(payload)) return payload;
        if (payload && Array.isArray(payload.results)) return payload.results;
        return [];
    }

    function formatDurationHMS(secVal) {
        const s = Number(secVal);
        if (!Number.isFinite(s) || s < 0) return null;
        const total = Math.floor(s);
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const sec = total % 60;
        const pad = (n) => String(n).padStart(2, "0");
        return h > 0 ? (pad(h) + ":" + pad(m) + ":" + pad(sec)) : (pad(m) + ":" + pad(sec));
    }

    function computeElapsedHMS(isoStr, nowMs) {
        if (!isoStr) return null;
        const ms = Date.parse(isoStr);
        if (!Number.isFinite(ms)) return null;
        return formatDurationHMS(Math.max(0, Math.floor((nowMs - ms) / 1000)));
    }

    function formatEtTime(isoStr) {
        if (!isoStr) return null;
        const ms = Date.parse(isoStr);
        if (!Number.isFinite(ms)) return null;
        try {
            return new Intl.DateTimeFormat("en-US", {
                timeZone: "America/New_York",
                month: "2-digit",
                day: "2-digit",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
                hour12: true
            }).format(new Date(ms));
        } catch (e) {
            return new Date(ms).toLocaleTimeString("en-US");
        }
    }

    function buildUsersKeyMap(usersList) {
        const map = {};
        if (!Array.isArray(usersList)) return map;
        usersList.forEach(function (u) {
            if (!u || typeof u !== "object") return;
            const uuid = String(u.app_user || u.uuid || "").trim().toLowerCase();
            const numId = u.id !== undefined && u.id !== null ? String(u.id).trim() : "";
            const fullName = [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || String(u.full_name || u.username || "").trim();
            const entry = {
                id: numId || null,
                uuid: uuid || null,
                fullName: fullName || null,
                extension: u.extension !== undefined && u.extension !== null ? String(u.extension).trim() : null
            };
            if (uuid) map[uuid] = entry;
        });
        return map;
    }

    function buildStatusesMap(statusList) {
        const map = {};
        if (!Array.isArray(statusList)) return map;
        statusList.forEach(function (s) {
            if (!s || s.id === undefined || s.id === null) return;
            const name = String(s.name || s.label || "").trim();
            if (name) map[String(s.id)] = name;
        });
        return map;
    }

    function resolveAgentStatusLabel(rawStatusVal, statusesMap) {
        if (rawStatusVal === null || rawStatusVal === undefined || rawStatusVal === "") return null;
        if (typeof rawStatusVal === "object") {
            return String(rawStatusVal.name || rawStatusVal.label || "").trim() || null;
        }
        const str = String(rawStatusVal).trim();
        if (!str) return null;
        if (/^[0-9]+$/.test(str)) {
            return (statusesMap && statusesMap[str]) ? statusesMap[str] : null;
        }
        return str;
    }

    function normalizeApiAgentStatusRow(row, usersMap, statusesMap, now) {
        if (!row || typeof row !== "object") return null;
        const uuid = String(row.app_user || "").trim().toLowerCase();
        const userMeta = (uuid && usersMap && usersMap[uuid]) ? usersMap[uuid] : null;
        const agentName = String(row.full_name || row.agent_name || (userMeta && userMeta.fullName) || "").trim();
        if (!agentName && !uuid && !row.id) return null;
        const statusLabel = row.agent_status_name ? String(row.agent_status_name).trim() : resolveAgentStatusLabel(row.agent_status, statusesMap);
        const modOn = row.agent_status_modified_on ? String(row.agent_status_modified_on) : null;
        const statusDur = row.agent_status_duration ? String(row.agent_status_duration) : computeElapsedHMS(modOn, now);
        return {
            agentName: agentName || ("Agent " + (row.id || uuid)),
            agentId: (userMeta && userMeta.id) || (row.id !== undefined && row.id !== null ? String(row.id) : null),
            appUserId: uuid || null,
            extension: (userMeta && userMeta.extension) || (row.extension ? String(row.extension) : null),
            loggedIn: typeof row.logged_in === "boolean" ? row.logged_in : undefined,
            webPhoneStatus: row.web_phone_status ? String(row.web_phone_status) : null,
            webPhoneModifiedOn: row.web_phone_status_modified_on ? String(row.web_phone_status_modified_on) : null,
            ready: row.ready === true ? true : (row.ready === false ? false : null),
            readySince: row.ready_since ? String(row.ready_since) : null,
            campaignName: row.campaign_name ? String(row.campaign_name) : null,
            currentContact: row.current_contact ? String(row.current_contact) : null,
            agentStatus: statusLabel,
            agentStatusId: (typeof row.agent_status === "number" || /^[0-9]+$/.test(String(row.agent_status || ""))) ? String(row.agent_status) : null,
            agentStatusDuration: statusDur,
            statusModifiedOn: modOn ? (formatEtTime(modOn) || modOn) : null,
            statusModifiedOnIso: modOn,
            liveCallsCount: row.live_calls_count !== undefined && row.live_calls_count !== null ? Number(row.live_calls_count) : null,
            liveCampaignCallsCount: row.live_campaign_calls_count !== undefined && row.live_campaign_calls_count !== null ? Number(row.live_campaign_calls_count) : null,
            liveQueueCallsCount: row.live_queue_calls_count !== undefined && row.live_queue_calls_count !== null ? Number(row.live_queue_calls_count) : null,
            liveInboundCallsCount: row.live_inbound_calls_count !== undefined && row.live_inbound_calls_count !== null ? Number(row.live_inbound_calls_count) : null,
            callsToday: Number(row.calls || 0) || 0,
            observedAt: now,
            source: "API_AGENTSTATUSES"
        };
    }

    function normalizeApiSaleCallRow(call, usersMap, campaignsMap, filtersMap, queuesMap, now) {
        if (!call || typeof call !== "object") return null;
        const appUuid = call.app_user ? String(call.app_user).trim().toLowerCase() : "";
        const userMeta = (appUuid && usersMap && usersMap[appUuid]) ? usersMap[appUuid] : null;
        const agentName = (userMeta && userMeta.fullName) ? userMeta.fullName : (appUuid ? ("User " + appUuid.slice(0, 8)) : null);
        const campId = call.campaign !== undefined && call.campaign !== null ? String(call.campaign) : null;
        const lfId = call.live_filter !== undefined && call.live_filter !== null ? String(call.live_filter) : null;
        const qId = call.queue !== undefined && call.queue !== null ? String(call.queue) : null;
        const isInbound = Boolean(call.inbound || (qId && !campId) || (call.call_type && /inbound/i.test(String(call.call_type))));
        const startText = formatEtTime(call.start);
        const endText = formatEtTime(call.end);
        const createdText = formatEtTime(call.created_on || call.start);
        return {
            callId: call.id !== undefined && call.id !== null ? String(call.id) : (call.uuid ? String(call.uuid) : null),
            callUuid: call.uuid ? String(call.uuid) : null,
            contactId: call.contact !== undefined && call.contact !== null ? String(call.contact) : null,
            appUserId: appUuid || null,
            agentName: agentName,
            campaignId: campId,
            campaignName: (campId && campaignsMap && campaignsMap[campId]) ? campaignsMap[campId] : null,
            liveFilterId: lfId,
            liveFilter: (lfId && filtersMap && filtersMap[lfId]) ? filtersMap[lfId] : null,
            queueName: (qId && queuesMap && queuesMap[qId]) ? queuesMap[qId] : null,
            callDisposition: "SALE",
            systemDisposition: call.system_disposition ? String(call.system_disposition) : null,
            callType: call.call_type ? String(call.call_type) : (isInbound ? "inbound" : "outbound"),
            isInbound: isInbound,
            saleDirection: isInbound ? "INBOUND" : "OUTBOUND",
            startTimeText: startText,
            endTimeText: endText,
            createdOnText: createdText,
            durationText: formatDurationHMS(call.duration),
            callLengthText: formatDurationHMS(call.billsec !== undefined && call.billsec !== null ? call.billsec : call.duration),
            transferredTo: call.transferred_to ? String(call.transferred_to).trim() : "",
            hasRecording: Boolean(call.call_recording_fsfile_id),
            isSaleDisposition: true,
            observedAt: now,
            source: "API_CALLS_SALE"
        };
    }

    async function pollReadOnlyWorkforceApi(forceNow) {
        if (!isTopLevelCampaignsPage() || isCallToolsLoginPage() || lfAuthPaused) return false;
        const campTableReady = Boolean(hasPublishedData || (window.CTParser && window.CTParser.readCampaigns && tableReady(window.CTParser.readCampaigns())));
        if (!forceNow && !campTableReady) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        const now = Date.now();
        if (liveCallsApiInFlight) return false;
        if (!forceNow && lastLiveCallsApiAt && (now - lastLiveCallsApiAt) < LIVE_CALLS_API_INTERVAL_MS) return false;
        const curToken = getCurrentSessionToken();
        if (!curToken || isJwtExpired(curToken)) {
            return false;
        }
        const curTokenSig = getCurrentSessionTokenSig();
        if (apiWorkforceAuthBackoffUntil > now && curTokenSig === apiWorkforceBlockedTokenSig) {
            return false;
        }

        liveCallsApiInFlight = true;
        lastLiveCallsApiAt = now;
        try {
            let probeCalls = null;
            if (!apiWorkforceConfirmedOk) {
                probeCalls = await readOnlyJsonGet("https://east-2.calltools.io/api/livephonecalls/?page=1&page_size=250");
            }
            const needUsers = Boolean(forceNow || !cachedUsersMap || !lastUsersApiAt || (now - lastUsersApiAt) >= USERS_MINIMAL_API_INTERVAL_MS);
            const needMetadata = Boolean(forceNow || !cachedStatusesMap || !cachedSaleDispositionIds || !lastMetadataApiAt || (now - lastMetadataApiAt) >= METADATA_API_INTERVAL_MS);
            const needCallsSale = Boolean(forceNow || !lastCallsSaleApiAt || (now - lastCallsSaleApiAt) >= CALLS_SALE_API_INTERVAL_MS);

            const requests = [
                probeCalls !== null ? Promise.resolve(probeCalls) : readOnlyJsonGet("https://east-2.calltools.io/api/livephonecalls/?page=1&page_size=250"),
                readOnlyJsonGet("https://east-2.calltools.io/api/agentstatuses/?page_size=max"),
                needUsers ? readOnlyJsonGet("https://east-2.calltools.io/api/users/minimal/?page=1&page_size=250") : Promise.resolve(null),
                needMetadata ? readOnlyJsonGet("https://east-2.calltools.io/api/statuses/?page_size=max") : Promise.resolve(null),
                needMetadata ? readOnlyJsonGet("https://east-2.calltools.io/api/calldispositions/?page_size=max") : Promise.resolve(null),
                needMetadata ? readOnlyJsonGet("https://east-2.calltools.io/api/campaignstatuses/?page=1&page_size=100&ordering=-pk") : Promise.resolve(null),
                needMetadata ? readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/?page_size=max&ordering=name") : Promise.resolve(null),
                needMetadata ? readOnlyJsonGet("https://east-2.calltools.io/api/queuestatuses/?page=1&page_size=50") : Promise.resolve(null)
            ];
            const [callsRes, agentRes, usersRes, statusesRes, disposRes, campsRes, filtersRes, queuesRes] = await Promise.allSettled(requests);

            if (usersRes.status === "fulfilled" && usersRes.value) {
                const rawUsers = unwrapApiList(usersRes.value);
                if (rawUsers.length > 0) {
                    cachedUsersMap = buildUsersKeyMap(rawUsers);
                    lastUsersApiAt = Date.now();
                }
            }
            if (statusesRes.status === "fulfilled" && statusesRes.value) {
                const rawSt = unwrapApiList(statusesRes.value);
                if (rawSt.length > 0) {
                    cachedStatusesMap = buildStatusesMap(rawSt);
                }
            }
            if (disposRes.status === "fulfilled" && disposRes.value) {
                const rawDispos = unwrapApiList(disposRes.value);
                const saleIds = rawDispos
                    .filter(function (d) { return d && /\b(sale|sold)\b/i.test(String(d.name || d.label || "")); })
                    .map(function (d) { return String(d.id); });
                if (saleIds.length > 0) cachedSaleDispositionIds = saleIds;
                lastMetadataApiAt = Date.now();
            }
            if (campsRes.status === "fulfilled" && campsRes.value) {
                const cMap = {};
                unwrapApiList(campsRes.value).forEach(function (c) {
                    if (c && c.id !== undefined && c.name) cMap[String(c.id)] = String(c.name);
                });
                if (Object.keys(cMap).length > 0) cachedCampaignsMap = cMap;
            }
            if (queuesRes.status === "fulfilled" && queuesRes.value) {
                const qMap = {};
                unwrapApiList(queuesRes.value).forEach(function (q) {
                    if (q && q.id !== undefined && q.name) qMap[String(q.id)] = String(q.name);
                });
                if (Object.keys(qMap).length > 0) cachedQueuesMap = qMap;
            }
            if (filtersRes.status === "fulfilled" && filtersRes.value) {
                const fList = unwrapApiList(filtersRes.value);
                const fMap = {};
                const invNow = Date.now();
                let inv = {};
                try { inv = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}"); } catch (e) {}
                if (!inv.items || typeof inv.items !== "object") inv.items = {};
                fList.forEach(function (f) {
                    if (!f || f.id === undefined || !f.name) return;
                    const fid = String(f.id);
                    fMap[fid] = String(f.name);
                    const ex = inv.items[fid];
                    const recentlyDom = ex && ex.source === "LIVE_FILTERS_PAGE" && ex.observedAt && (invNow - Number(ex.observedAt)) < 30000;
                    if (!recentlyDom) {
                        inv.items[fid] = {
                            id: fid,
                            name: String(f.name),
                            active: f.active !== false,
                            count: f.contacts_available !== undefined && f.contacts_available !== null ? Number(f.contacts_available) : (ex && ex.count !== undefined ? ex.count : null),
                            totalCount: f.contacts !== undefined && f.contacts !== null ? Number(f.contacts) : (ex && ex.totalCount !== undefined ? ex.totalCount : null),
                            totalCountSource: "API_LIVEFILTERS",
                            observedAt: invNow,
                            source: "API_LIVEFILTERS"
                        };
                    }
                });
                if (Object.keys(fMap).length > 0) {
                    cachedFiltersMap = fMap;
                    inv.lastObservedAt = Math.max(Number(inv.lastObservedAt || 0), invNow);
                    inv.totalCount = Object.keys(inv.items).length;
                    try {
                        localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(inv));
                        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                            const objInv = {}; objInv[LIVE_FILTERS_INVENTORY_KEY] = inv;
                            chrome.storage.local.set(objInv);
                        }
                    } catch (e) {}
                }
            }

            const patch = {};
            if (cachedUsersMap) patch.usersMap = cachedUsersMap;
            if (cachedStatusesMap) patch.statusesMap = cachedStatusesMap;

            if (callsRes.status === "fulfilled" && callsRes.value) {
                const firstPage = callsRes.value;
                let allCalls = unwrapApiList(firstPage).slice();
                let nextCallsUrl = (!Array.isArray(firstPage) && typeof firstPage.next === "string") ? firstPage.next : null;
                let callPages = 1;
                while (nextCallsUrl && nextCallsUrl.includes("east-2.calltools.io/api/livephonecalls") && callPages < 20) {
                    callPages++;
                    try {
                        const np = await readOnlyJsonGet(nextCallsUrl);
                        allCalls = allCalls.concat(unwrapApiList(np));
                        nextCallsUrl = (!Array.isArray(np) && typeof np.next === "string") ? np.next : null;
                    } catch (ePage) { break; }
                }
                patch.livePhoneCalls = allCalls;
                patch.livePhoneCallsAt = Date.now();
                patch.livePhoneCallsError = null;
                patch.livePhoneCallsSource = "API_LIVEPHONECALLS";
            } else if (callsRes.status === "rejected") {
                const storedLpc = readStoredSalesFeed();
                const domFresh = Boolean(storedLpc && storedLpc.livePhoneCallsAt && (Date.now() - Number(storedLpc.livePhoneCallsAt)) < 60000);
                if (!domFresh) {
                    patch.livePhoneCallsError = String(callsRes.reason && callsRes.reason.message ? callsRes.reason.message : "livephonecalls fetch failed");
                }
            }

            if (agentRes.status === "fulfilled" && agentRes.value) {
                const firstAgentPage = agentRes.value;
                let rawStatuses = unwrapApiList(firstAgentPage).slice();
                let nextAgentUrl = (!Array.isArray(firstAgentPage) && typeof firstAgentPage.next === "string") ? firstAgentPage.next : null;
                let agentPages = 1;
                while (nextAgentUrl && nextAgentUrl.includes("east-2.calltools.io/api/agentstatuses") && agentPages < 20) {
                    agentPages++;
                    try {
                        const ap = await readOnlyJsonGet(nextAgentUrl);
                        rawStatuses = rawStatuses.concat(unwrapApiList(ap));
                        nextAgentUrl = (!Array.isArray(ap) && typeof ap.next === "string") ? ap.next : null;
                    } catch (eAg) { break; }
                }
                const apiRows = rawStatuses.map(function (r) {
                    return normalizeApiAgentStatusRow(r, cachedUsersMap, cachedStatusesMap, Date.now());
                }).filter(Boolean);
                const stored = readStoredSalesFeed();
                const domFresh = Boolean(stored && Array.isArray(stored.larAgents) && stored.larAgents.length > 0 && stored.lastLarAt && (Date.now() - Number(stored.lastLarAt)) < 30000);
                if (apiRows.length > 0) {
                    if (domFresh && apiRows.length >= stored.larAgents.length * 0.5) {
                        // Prefer complete API row when status names resolved, preserving DOM exact rows if statuses map not ready
                        patch.larAgents = cachedStatusesMap ? apiRows.slice(0, 300) : stored.larAgents;
                        if (cachedStatusesMap) {
                            patch.lastLarAt = Date.now();
                            patch.larObservedFromBg = false;
                        }
                    } else if (!domFresh || cachedStatusesMap) {
                        patch.larAgents = apiRows.slice(0, 300);
                        patch.lastLarAt = Date.now();
                        patch.larObservedFromBg = false;
                    }
                }
            }

            // Read-only fetch of ALL today's SALE calls from /api/calls/ so Sales ledger never drops calls past Recent Calls page 1
            if (needCallsSale && Array.isArray(cachedSaleDispositionIds) && cachedSaleDispositionIds.length > 0) {
                try {
                    let apiSaleRaw = [];
                    let totalApiCount = 0;
                    let anyPartial = false;
                    for (let dIdx = 0; dIdx < cachedSaleDispositionIds.length; dIdx++) {
                        const dispParam = cachedSaleDispositionIds[dIdx];
                        let nextUrl = "https://east-2.calltools.io/api/calls/?ordering=-pk&page=1&page_size=250&call_disposition_id=" + encodeURIComponent(dispParam) + "&start__date_local_today=true";
                        let pageGuard = 0;
                        let dispTotalAdded = false;
                        while (nextUrl && pageGuard < 4) {
                            pageGuard++;
                            const callsPayload = await readOnlyJsonGet(nextUrl);
                            if (callsPayload && callsPayload.count !== undefined && callsPayload.count !== null && !dispTotalAdded) {
                                totalApiCount += Number(callsPayload.count);
                                dispTotalAdded = true;
                            }
                            apiSaleRaw = apiSaleRaw.concat(unwrapApiList(callsPayload));
                            nextUrl = (callsPayload && typeof callsPayload.next === "string" && callsPayload.next.includes("east-2.calltools.io/api/calls")) ? callsPayload.next : null;
                        }
                        if (nextUrl) anyPartial = true;
                    }
                    lastCallsSaleApiAt = Date.now();
                    const normalizedSales = apiSaleRaw.map(function (c) {
                        return normalizeApiSaleCallRow(c, cachedUsersMap, cachedCampaignsMap, cachedFiltersMap, cachedQueuesMap, Date.now());
                    }).filter(Boolean);
                    patch.apiSaleCalls = normalizedSales;
                    patch.apiSaleCallsRawCount = totalApiCount || normalizedSales.length;
                    patch.lastRecentCallsAt = Date.now();
                    // Merge into recentCallsFiltered so existing ingestion sees every verified today SALE call cleanly
                    const storedSales = readStoredSalesFeed();
                    const domRows = Array.isArray(storedSales.recentCallsFiltered) ? storedSales.recentCallsFiltered : (Array.isArray(storedSales.recentCalls) ? storedSales.recentCalls : []);
                    const seenKeys = new Set();
                    const merged = [];
                    normalizedSales.concat(domRows).forEach(function (r) {
                        if (!r) return;
                        const k = r.callId ? ("id:" + r.callId) : ("c:" + (r.contactId || "") + "|" + (r.startTimeText || ""));
                        if (seenKeys.has(k)) return;
                        seenKeys.add(k);
                        merged.push(r);
                    });
                    patch.recentCalls = merged.slice(0, 300);
                    patch.recentCallsFiltered = merged.slice(0, 300);
                    patch.recentCallsMeta = {
                        hasSaleDispositionFilter: true,
                        hasTodayOnlyFilter: true,
                        totalResultsCount: totalApiCount || normalizedSales.length,
                        partialPagination: anyPartial,
                        source: "API_CALLS_SALE"
                    };
                } catch (eSales) {
                    patch.apiSaleCallsError = String(eSales && eSales.message ? eSales.message : "calls sale fetch failed");
                }
            }

            if (Object.keys(patch).length > 0) {
                persistSalesFeedPayload(patch, "live_phone_calls_api");
            }
            // Trigger fast per-call Live Filter Targeting telemetry without blocking on multi-page pass pagination
            try {
                pollLiveFilterCallsTelemetry(now, patch.apiSaleCalls || null).catch(function () {});
            } catch (eLft) {}
            return true;
        } catch (err) {
            return false;
        } finally {
            liveCallsApiInFlight = false;
        }
    }

    const lftCallsCacheByFilter = new Map();
    const lftCountsByFilter = {};
    const lastApiFilterByCid = {};
    let lftTransitionSeq = 0;
    let lastLftApiAt = 0;
    let lastNextBestApiAt = 0;
    const NB_7D_CACHE_KEY = "ct_east2_nb_7d_cache_v1";
    let cachedNextBestFilters = [];
    let cachedNb7dByFilter = (function () {
        try {
            const raw = JSON.parse(localStorage.getItem(NB_7D_CACHE_KEY) || "{}");
            return raw && typeof raw === "object" ? raw : {};
        } catch (e) { return {}; }
    })();
    let lftApiInFlight = false;
    let lftPagesInFlight = false;
    let lftNbInFlight = false;

    function computePassesFromCompactCalls(callsById) {
        const timedCalls = [];
        callsById.forEach(tc => {
            if (tc && tc.ts > 0) timedCalls.push(tc);
        });
        timedCalls.sort((a, b) => a.ts - b.ts);
        const passes = [];
        if (timedCalls.length > 0) {
            let cur = { passNumber: 1, startMs: timedCalls[0].ts, endMs: timedCalls[0].ts, dials: 0, humanConnects: 0, machineConnects: 0, totalConnected: 0, abandoned: 0 };
            for (let i = 0; i < timedCalls.length; i++) {
                const tc = timedCalls[i];
                if (i > 0 && (tc.ts - cur.endMs) >= 5 * 60 * 1000) {
                    passes.push(cur);
                    cur = { passNumber: passes.length + 1, startMs: tc.ts, endMs: tc.ts, dials: 0, humanConnects: 0, machineConnects: 0, totalConnected: 0, abandoned: 0 };
                }
                cur.endMs = tc.ts;
                cur.dials++;
                if (tc.cat === "H") cur.humanConnects++;
                if (tc.cat === "M") cur.machineConnects++;
                if (tc.cat === "H" || tc.cat === "M") cur.totalConnected++;
                if (tc.cat === "A") cur.abandoned++;
            }
            passes.push(cur);
        }
        return passes;
    }

    function compactApiCallRecord(c) {
        const sd = String(c.system_disposition || "").trim();
        let cat = "O";
        if (/abandon/i.test(sd)) cat = "A";
        else if (/^Answered Human/i.test(sd) || (sd === "Answered" && Boolean(c.app_user))) cat = "H";
        else if (/^Answered Machine/i.test(sd)) cat = "M";
        const ts = c.start ? Date.parse(c.start) : 0;
        return { id: Number(c.id), ts, cat };
    }

    async function pollLiveFilterCallsTelemetry(now, recentSaleCalls) {
        if (lftApiInFlight) return;
        if (lastLftApiAt && (now - lastLftApiAt) < 10000) return;
        lftApiInFlight = true;
        lastLftApiAt = now;
        try {
            const campList = (window.CTParser && window.CTParser.readCampaigns) ? window.CTParser.readCampaigns(document) : [];
            const activeCamp = campList.find(c => c && (c.active === true || c.__operational === true || /running|active/i.test(String(c.state || "")))) || campList[0] || null;
            const cid = activeCamp && (activeCamp.rawId || activeCamp.id) ? String(activeCamp.rawId || activeCamp.id).replace(/[^0-9]/g, "") : "1716";
            if (!cid) return;
            const campDetail = await readOnlyJsonGet("https://east-2.calltools.io/api/campaigns/" + encodeURIComponent(cid) + "/");
            const fid = campDetail && campDetail.live_filter ? String(campDetail.live_filter) : "";
            if (!fid) return;

            let lfDetail = null;
            try {
                lfDetail = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/" + encodeURIComponent(fid) + "/");
            } catch (eLf) {}
            const fname = (lfDetail && lfDetail.name) ? String(lfDetail.name) : ((cachedFiltersMap && cachedFiltersMap[fid]) ? cachedFiltersMap[fid] : "");
            const availCount = (lfDetail && lfDetail.count !== undefined && lfDetail.count !== null) ? Number(lfDetail.count) : null;
            const ignoreTzCount = (lfDetail && lfDetail.ignore_time_zone_count !== undefined && lfDetail.ignore_time_zone_count !== null)
                ? Number(lfDetail.ignore_time_zone_count)
                : ((lfDetail && lfDetail.contacts !== undefined && lfDetail.contacts !== null) ? Number(lfDetail.contacts) : null);
            const fastObservedAt = Date.now();
            if (fname) {
                if (!cachedFiltersMap) cachedFiltersMap = {};
                cachedFiltersMap[fid] = fname;
                try {
                    const inv = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}");
                    if (!inv.items || typeof inv.items !== "object") inv.items = {};
                    const prevEx = inv.items[fid] || {};
                    inv.items[fid] = Object.assign({}, prevEx, {
                        id: fid,
                        name: fname,
                        active: lfDetail ? (lfDetail.active !== false) : true,
                        count: availCount !== null ? availCount : prevEx.count,
                        totalCount: ignoreTzCount !== null ? ignoreTzCount : prevEx.totalCount,
                        observedAt: fastObservedAt,
                        source: "API_LIVEFILTERS"
                    });
                    inv.lastObservedAt = fastObservedAt;
                    localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(inv));
                } catch (eInv) {}
            }

            // Detect authoritative campaign filter switch immediately without waiting for DOM table lag
            const prevApiState = lastApiFilterByCid[cid] || null;
            let newTransition = null;
            if (!prevApiState) {
                lastApiFilterByCid[cid] = { fid, fname, availCount, updatedAt: fastObservedAt };
            } else if (prevApiState.fid !== fid) {
                let prevLfDetail = null;
                if (prevApiState.fid) {
                    try { prevLfDetail = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/" + encodeURIComponent(prevApiState.fid) + "/"); } catch (eP) {}
                }
                const prevName = (prevLfDetail && prevLfDetail.name) ? String(prevLfDetail.name) : (prevApiState.fname || (cachedFiltersMap && cachedFiltersMap[prevApiState.fid]) || ("Filter #" + prevApiState.fid));
                const prevCount = (prevLfDetail && prevLfDetail.count !== undefined && prevLfDetail.count !== null) ? Number(prevLfDetail.count) : prevApiState.availCount;
                lftTransitionSeq++;
                newTransition = {
                    seq: fastObservedAt * 100 + (lftTransitionSeq % 100),
                    campaignId: cid,
                    campaignName: campDetail.name || ("Campaign #" + cid),
                    previousFilterId: prevApiState.fid,
                    previousFilterName: prevName,
                    previousCount: prevCount,
                    currentFilterId: fid,
                    currentFilterName: fname || ("Filter #" + fid),
                    currentCount: availCount,
                    observedAt: fastObservedAt,
                    source: "API_CAMPAIGNS"
                };
                lastApiFilterByCid[cid] = { fid, fname, availCount, updatedAt: fastObservedAt };
            } else {
                lastApiFilterByCid[cid].fname = fname || prevApiState.fname;
                if (availCount !== null) lastApiFilterByCid[cid].availCount = availCount;
                lastApiFilterByCid[cid].updatedAt = fastObservedAt;
            }

            // Phase 1 (<350ms): Fast exact CallTools /api/calls/ count queries — never gated on full page download or Next Best fan-out
            const countBase = "https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&page_size=1";
            const [dCountRes, hCountRes, mCountRes, aCountRes] = await Promise.all([
                readOnlyJsonGet(countBase),
                readOnlyJsonGet(countBase + "&system_disposition=Answered+Human+Agentconnect"),
                readOnlyJsonGet(countBase + "&system_disposition=Answered+Machine"),
                readOnlyJsonGet(countBase + "&system_disposition=Answered+Human+Abandoned")
            ]);
            const dials = Number(dCountRes && dCountRes.count ? dCountRes.count : 0);
            const humanConnects = Number(hCountRes && hCountRes.count ? hCountRes.count : 0);
            const machineConnects = Number(mCountRes && mCountRes.count ? mCountRes.count : 0);
            const abandoned = Number(aCountRes && aCountRes.count ? aCountRes.count : 0);
            const connectedTotal = humanConnects + machineConnects;

            const storedForSales = readStoredSalesFeed();
            const saleListForNb = Array.isArray(recentSaleCalls) ? recentSaleCalls : (Array.isArray(storedForSales.apiSaleCalls) ? storedForSales.apiSaleCalls : []);
            const salesByFid = {};
            saleListForNb.forEach(s => {
                if (s && s.liveFilterId) {
                    const k = String(s.liveFilterId);
                    salesByFid[k] = (salesByFid[k] || 0) + 1;
                }
            });

            const nyDateStr = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
            let fCache = lftCallsCacheByFilter.get(fid);
            if (!fCache || fCache.nyDate !== nyDateStr) {
                fCache = { nyDate: nyDateStr, callsById: new Map(), maxId: 0, complete: false, passes: [] };
                lftCallsCacheByFilter.set(fid, fCache);
            }

            const fastSnapshotAt = Date.now();
            const fastObj = {
                campaignId: cid,
                campaignName: campDetail.name || "",
                filterId: fid,
                filterName: fname,
                filterCount: availCount,
                ignoreTimeZoneCount: ignoreTzCount,
                isComplete: true,
                passesComplete: Boolean(fCache.complete),
                dials,
                humanConnects,
                machineConnects,
                connectedTotal,
                abandoned,
                passes: fCache.passes || [],
                nextBestFilters: cachedNextBestFilters,
                observedAt: fastSnapshotAt,
                source: "API_CALLS_LIVE_FILTER"
            };

            // Immediately persist verified Phase 1 counts & transitions (<400ms from poll start!)
            lftCountsByFilter[fid] = fastObj;
            const existingTransitions = Array.isArray(storedForSales.recentApiTransitions) ? storedForSales.recentApiTransitions.slice(-24) : [];
            if (newTransition) existingTransitions.push(newTransition);
            persistSalesFeedPayload({
                campaignLiveFilterApi: {
                    campaignId: cid,
                    campaignName: campDetail.name || "",
                    filterId: fid,
                    filterName: fname,
                    filterCount: availCount,
                    ignoreTimeZoneCount: ignoreTzCount,
                    observedAt: fastSnapshotAt
                },
                recentApiTransitions: existingTransitions.slice(-25),
                liveFilterApiTelemetry: lftCountsByFilter[fid],
                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter)
            }, "api_calls_live_filter_fast");

            // Background Next Best Filters scan (Active Live Filters API + Today & 7D /api/calls/ + Sales + Leads)
            if (!lftNbInFlight && (!lastNextBestApiAt || (Date.now() - lastNextBestApiAt) >= 45000)) {
                lftNbInFlight = true;
                (async function () {
                    try {
                        let invRaw = {};
                        try { invRaw = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}"); } catch (e) {}
                        if (!invRaw.items || typeof invRaw.items !== "object") invRaw.items = {};
                        try {
                            const lfResp = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/?active=true&page_size=100");
                            const lfRows = unwrapApiList(lfResp);
                            const scanTs = Date.now();
                            lfRows.forEach(lf => {
                                if (!lf || !lf.id) return;
                                const k = String(lf.id);
                                const prevEx = invRaw.items[k] || {};
                                invRaw.items[k] = Object.assign({}, prevEx, {
                                    id: k,
                                    name: String(lf.name || prevEx.name || ("Filter #" + k)),
                                    active: lf.active !== false,
                                    count: lf.count !== undefined && lf.count !== null ? Number(lf.count) : prevEx.count,
                                    totalCount: lf.ignore_time_zone_count !== undefined && lf.ignore_time_zone_count !== null ? Number(lf.ignore_time_zone_count) : prevEx.totalCount,
                                    observedAt: scanTs,
                                    source: "API_LIVEFILTERS"
                                });
                            });
                            if (lfRows.length > 0) {
                                invRaw.lastObservedAt = scanTs;
                                localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(invRaw));
                            }
                        } catch (eLfList) {}

                        const invItems = Object.values(invRaw.items || {});
                        const specificCands = invItems.filter(it => it && it.id && String(it.id) !== fid && it.active !== false && Number(it.count || 0) > 0 && !/^All Contacts\b/i.test(String(it.name || "")));
                        const cands = specificCands.length > 0 ? specificCands : invItems.filter(it => it && it.id && String(it.id) !== fid && it.active !== false && Number(it.count || 0) > 0);
                        const since7dIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString().slice(0, 19) + "Z";
                        const saleDispList = Array.isArray(cachedSaleDispositionIds) ? cachedSaleDispositionIds : [];
                        const evalList = [];
                        for (let i = 0; i < cands.length; i += 6) {
                            const batch = cands.slice(i, i + 6);
                            const bRes = await Promise.allSettled(batch.map(async (it) => {
                                const cidKey = String(it.id);
                                const [dRes, hRes] = await Promise.all([
                                    readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__date_local_today=true&page_size=1"),
                                    readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__date_local_today=true&system_disposition=Answered+Human+Agentconnect&page_size=1")
                                ]);
                                const td = Number(dRes && dRes.count ? dRes.count : 0);
                                const th = Number(hRes && hRes.count ? hRes.count : 0);
                                const tSales = salesByFid[cidKey] || 0;

                                let d7Dials = 0, d7Human = 0, d7Sales = 0;
                                if (td < 30) {
                                    const cached7d = cachedNb7dByFilter[cidKey];
                                    if (cached7d && (Date.now() - cached7d.ts) < 300000) {
                                        d7Dials = cached7d.dials;
                                        d7Human = cached7d.humanConnects;
                                        d7Sales = cached7d.sales;
                                    } else {
                                        const d7Res = await readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__gte=" + encodeURIComponent(since7dIso) + "&page_size=1");
                                        d7Dials = Number(d7Res && d7Res.count ? d7Res.count : 0);
                                        if (d7Dials > 0) {
                                            const h7Promise = readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__gte=" + encodeURIComponent(since7dIso) + "&system_disposition=Answered+Human+Agentconnect&page_size=1");
                                            const sPromise = (d7Dials >= 10 && saleDispList.length > 0)
                                                ? Promise.allSettled(saleDispList.map(did => readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__gte=" + encodeURIComponent(since7dIso) + "&call_disposition_id=" + encodeURIComponent(did) + "&page_size=1").catch(() => null)))
                                                : Promise.resolve([]);
                                            const [h7Res, sSettled] = await Promise.all([h7Promise, sPromise]);
                                            d7Human = Number(h7Res && h7Res.count ? h7Res.count : 0);
                                            sSettled.forEach(sr => { if (sr.status === "fulfilled" && sr.value && sr.value.count) d7Sales += Number(sr.value.count); });
                                        }
                                        cachedNb7dByFilter[cidKey] = { dials: d7Dials, humanConnects: d7Human, sales: d7Sales, ts: Date.now() };
                                    }
                                }

                                const scope = td >= 30 ? "TODAY" : (d7Dials >= 30 ? "7D" : (td > 0 ? "TODAY_LOW" : (d7Dials > 0 ? "7D_LOW" : "POOL_ONLY")));
                                const fd = scope.startsWith("TODAY") ? td : d7Dials;
                                const fh = scope.startsWith("TODAY") ? th : d7Human;
                                const fSales = scope.startsWith("TODAY") ? tSales : Math.max(tSales, d7Sales);
                                const avail = Number(it.count || 0);
                                const totMatch = (it.totalCount !== null && it.totalCount !== undefined) ? Number(it.totalCount) : null;

                                let cr = null, lcb = null, salesConvPct = 0;
                                if (fd > 0) {
                                    cr = (fh / fd) * 100;
                                    const z = 1.96, p = fh / fd;
                                    lcb = ((p + (z * z) / (2 * fd) - z * Math.sqrt((p * (1 - p) + (z * z) / (4 * fd)) / fd)) / (1 + (z * z) / fd)) * 100;
                                    if (fSales > 0 && fh > 0) salesConvPct = (fSales / fh) * 100;
                                }
                                const sr = fSales > 0 ? (fh > 0 ? (fSales + " (" + salesConvPct.toFixed(1) + "%)") : String(fSales)) : "0";
                                const score = fd >= 30
                                    ? (100 + (lcb || 0) + Math.min(4.0, salesConvPct * 1.5) + (fSales > 0 ? 1.2 : 0) + (avail >= 1000 ? 0.6 : (avail < 300 ? -1.5 : 0)) + (scope === "TODAY" ? 0.4 : 0))
                                    : (fd > 0 ? (20 + Math.min(15, fd * 0.3) + (avail >= 1000 ? 2 : 0)) : Math.min(15, Math.log10(Math.max(10, avail)) * 3));
                                return {
                                    id: cidKey,
                                    name: String(it.name || ""),
                                    dials: fd,
                                    humanConnects: fh,
                                    connectRate: cr,
                                    wilsonLcb: lcb,
                                    salesCount: fSales,
                                    salesConvPct: salesConvPct,
                                    salesConversionRate: sr,
                                    runsToday: td > 0 ? 1 : 0,
                                    count: avail,
                                    totalCount: totMatch,
                                    scope: scope,
                                    score: score
                                };
                            }));
                            bRes.forEach(r => { if (r.status === "fulfilled" && r.value) evalList.push(r.value); });
                        }
                        try { localStorage.setItem(NB_7D_CACHE_KEY, JSON.stringify(cachedNb7dByFilter)); } catch (eCache) {}
                        try { localStorage.setItem(NB_7D_CACHE_KEY, JSON.stringify(cachedNb7dByFilter)); } catch (eCache) {}
                        evalList.sort((a, b) => (b.score - a.score) || ((b.wilsonLcb || 0) - (a.wilsonLcb || 0)) || ((b.salesCount || 0) - (a.salesCount || 0)) || (b.count - a.count));
                        cachedNextBestFilters = evalList.slice(0, 6);
                        lastNextBestApiAt = Date.now();
                        if (lftCountsByFilter[fid]) {
                            lftCountsByFilter[fid] = Object.assign({}, lftCountsByFilter[fid], { nextBestFilters: cachedNextBestFilters });
                            persistSalesFeedPayload({
                                liveFilterApiTelemetry: lftCountsByFilter[fid],
                                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter)
                            }, "api_next_best_filters");
                        }
                    } catch (eNb) {} finally {
                        lftNbInFlight = false;
                    }
                })();
            }

            // Phase 2: Decoupled background call pagination for Pass Analysis — preserves newest Phase 1 filterCount when saving
            if (!lftPagesInFlight) {
                lftPagesInFlight = true;
                (async function () {
                    try {
                        const baseUrl = "https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&ordering=-pk&page_size=1000";
                        if (!fCache.complete) {
                            const firstPage = await readOnlyJsonGet(baseUrl + "&page=1");
                            const p1Rows = unwrapApiList(firstPage);
                            const totalCount = Number(firstPage && firstPage.count ? firstPage.count : dials);
                            p1Rows.forEach(c => {
                                if (!c || c.id === undefined) return;
                                const compact = compactApiCallRecord(c);
                                fCache.callsById.set(compact.id, compact);
                                if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                            });
                            const actualPageSize = Math.max(1, p1Rows.length || 1000);
                            const totalPages = Math.min(150, Math.ceil(totalCount / actualPageSize));
                            for (let p = 2; p <= totalPages; p += 5) {
                                const batch = [];
                                for (let k = p; k < p + 5 && k <= totalPages; k++) {
                                    batch.push(readOnlyJsonGet(baseUrl + "&page=" + k));
                                }
                                const resBatch = await Promise.allSettled(batch);
                                resBatch.forEach(rb => {
                                    if (rb.status === "fulfilled" && rb.value) {
                                        unwrapApiList(rb.value).forEach(c => {
                                            if (!c || c.id === undefined) return;
                                            const compact = compactApiCallRecord(c);
                                            fCache.callsById.set(compact.id, compact);
                                            if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                        });
                                    }
                                });
                            }
                            fCache.passes = computePassesFromCompactCalls(fCache.callsById);
                            fCache.complete = totalCount <= 100000;
                        } else {
                            let prevMax = fCache.maxId;
                            for (let p = 1; p <= 10; p++) {
                                const pageData = await readOnlyJsonGet(baseUrl + "&page=" + p);
                                const rows = unwrapApiList(pageData);
                                if (rows.length === 0) break;
                                let hitOld = false;
                                rows.forEach(c => {
                                    if (!c || c.id === undefined) return;
                                    const compact = compactApiCallRecord(c);
                                    if (compact.id <= prevMax) hitOld = true;
                                    fCache.callsById.set(compact.id, compact);
                                    if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                });
                                if (hitOld || !pageData.next) break;
                            }
                            fCache.passes = computePassesFromCompactCalls(fCache.callsById);
                        }
                        const latest = lftCountsByFilter[fid] || fastObj;
                        lftCountsByFilter[fid] = Object.assign({}, latest, {
                            passes: fCache.passes || [],
                            passesComplete: Boolean(fCache.complete),
                            nextBestFilters: cachedNextBestFilters
                        });
                        persistSalesFeedPayload({
                            liveFilterApiTelemetry: lftCountsByFilter[fid],
                            liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter)
                        }, "api_calls_live_filter_passes");
                    } catch (ePg) {} finally {
                        lftPagesInFlight = false;
                    }
                })();
            }
        } finally {
            lftApiInFlight = false;
        }
    }

    function ensureRecentCallsSaleMonitor(now) {
        if (!isTopLevelCampaignsPage() || lfAuthPaused) return;
        let rcFrame = document.getElementById(SALES_RC_IFRAME_ID);
        if (!rcFrame) {
            rcFrame = ensureOffscreenIframe(SALES_RC_IFRAME_ID, "CallTools Today SALE Recent Calls Passive Monitor");
            try {
                rcFrame.src = "/manager/recent-calls?" + SALES_MONITOR_PARAM + "=1&ct_ts=" + now;
                lastRcRequeryAt = now;
            } catch (e) {}
            return;
        }
        if ((now - lastRcRequeryAt) >= 15000 && rcFrame.contentWindow) {
            lastRcRequeryAt = now;
            try {
                rcFrame.contentWindow.postMessage({ type: "CT_EAST_2_REQUERY_TODAY_SALES", ts: now }, "https://east-2.calltools.io");
            } catch (e) {}
        }
    }

    function coordinateSalesFeedMonitor(forceUrgent) {
        if (!isTopLevelCampaignsPage() || lfAuthPaused) return;
        const now = Date.now();
        ensureRecentCallsSaleMonitor(now);
        if (salesProbeInFlight && (now - salesProbeInFlight.startedAt) < SALES_PROBE_TIMEOUT_MS) {
            return;
        }
        if (salesProbeInFlight && (now - salesProbeInFlight.startedAt) >= SALES_PROBE_TIMEOUT_MS) {
            const timedOutKind = salesProbeInFlight.kind;
            updateFeedHealthRecord(timedOutKind, {
                status: "DEGRADED",
                lastError: "Background probe timed out after " + SALES_PROBE_TIMEOUT_MS + "ms",
                lastFailedAt: now,
                inFlight: false
            });
            salesProbeInFlight = null;
        }
        if (!forceUrgent && !urgentSalesProbePending && lastSalesProbeAt && (now - lastSalesProbeAt) < SALES_PROBE_INTERVAL_MS) {
            return;
        }
        if (forceUrgent || urgentSalesProbePending) {
            // Rate-limit urgent re-probes so campaign ticks never thrash iframe navigation
            if (lastSalesProbeAt && (now - lastSalesProbeAt) < 4000) return;
        }
        const stored = readStoredSalesFeed();
        const larFreshExternal = stored.lastLarAt && !stored.larObservedFromBg && (now - Number(stored.lastLarAt)) < SALES_EXTERNAL_FRESH_MS;
        const lpcFresh = stored.livePhoneCallsAt && (now - Number(stored.livePhoneCallsAt)) < 15000;

        let chosenKind = (nextSalesRouteKind === "live_phone_calls") ? "live_phone_calls" : "live_agent_report";
        if (chosenKind === "live_agent_report" && larFreshExternal) {
            chosenKind = "live_phone_calls";
        } else if (chosenKind === "live_phone_calls" && lpcFresh) {
            chosenKind = "live_agent_report";
        }
        if (larFreshExternal && lpcFresh && !forceUrgent && !urgentSalesProbePending) {
            lastSalesProbeAt = now;
            return;
        }

        urgentSalesProbePending = false;
        lastSalesProbeAt = now;
        salesProbeInFlight = { kind: chosenKind, startedAt: now };
        updateFeedHealthRecord(chosenKind, {
            status: "UPDATING",
            lastAttemptedAt: now,
            inFlight: true
        });
        nextSalesRouteKind = (chosenKind === "live_agent_report") ? "live_phone_calls" : "live_agent_report";
        const url = (chosenKind === "live_phone_calls")
            ? "/manager/live-phone-calls?" + SALES_MONITOR_PARAM + "=1&ct_ts=" + now
            : "/manager/live-agent-report?" + SALES_MONITOR_PARAM + "=1&ct_ts=" + now;

        const frame = ensureOffscreenIframe(SALES_IFRAME_ID, "CallTools Sales Activity Passive Monitor");
        try {
            frame.src = url;
        } catch (e) {
            salesProbeInFlight = null;
        }
    }

    function trackCampaignGoalDeltasForSalesMonitor(campaigns) {
        if (!isTopLevelCampaignsPage() || !Array.isArray(campaigns)) return;
        let sawDelta = false;
        campaigns.forEach(function (c, idx) {
            if (!c) return;
            const cid = String(c.rawId || c.id || c.__id || c.name || idx).trim();
            const goals = Number(c.goals);
            const opps = Number(c.opportunities);
            const sig = (Number.isFinite(goals) ? goals : 0) + ":" + (Number.isFinite(opps) ? opps : 0);
            const prev = lastCampGoalSigByCid.get(cid);
            if (prev) {
                const [pG, pO] = prev.split(":").map(Number);
                if ((Number.isFinite(goals) && goals > pG) || (Number.isFinite(opps) && opps > pO)) {
                    sawDelta = true;
                }
            }
            lastCampGoalSigByCid.set(cid, sig);
        });
        if (sawDelta) {
            urgentSalesProbePending = true;
            window.setTimeout(function () { coordinateSalesFeedMonitor(true); }, 500);
        }
    }

    function inspectInboundIframeAuth() {
        if (!isCampaignsPage()) return;
        const frame = document.getElementById(INBOUND_IFRAME_ID);
        if (!frame || !frame.contentWindow) return;
        try {
            const path = String(frame.contentWindow.location.pathname || "");
            if (/\/(login|signin)(?:\/|$)/i.test(path)) {
                inboundIframeReady = false;
                setInboundFrameStatus("AUTH_REQUIRED", "CallTools redirected the hidden Queue feed to the login screen");
            }
        } catch (error) {}
    }

    function persistInboundFeedStatus(status, queueCount, timestamp) {
        if (!isQueuesPage() && !isTopLevelCampaignsPage()) {
            return;
        }
        const now = timestamp || Date.now();
        const normalizedStatus = String(status || "WAITING");
        const count = Number(queueCount) || 0;
        const sig = normalizedStatus + "|" + count + "|" + currentRoute();

        // Avoid hammering storage when status has not changed unless 5 seconds have elapsed
        if (sig === lastPersistedFeedStatusSig && now - lastPersistedFeedStatusAt < 5000) {
            return;
        }
        lastPersistedFeedStatusSig = sig;
        lastPersistedFeedStatusAt = now;

        const payload = {
            status: normalizedStatus,
            heartbeatAt: now,
            rowCount: count,
            backgroundMonitor: isBackgroundInboundMonitor(),
            route: currentRoute()
        };
        // Extension storage is the authoritative cross-tab bridge. localStorage
        // remains only as a compatibility fallback for older installed builds.
        try {
            if (chrome.storage && chrome.storage.local) {
                chrome.storage.local.set({ [INBOUND_STORAGE_STATUS_KEY]: payload });
            }
        } catch (error) {}
        try { localStorage.setItem(INBOUND_STATUS_KEY, JSON.stringify(payload)); } catch (error) {}
    }

    function persistInboundSnapshot(queues, timestamp) {
        const payload = {
            data: Array.isArray(queues) ? queues : [],
            updatedAt: timestamp || Date.now(),
            source: "CallTools Queues DOM"
        };
        try {
            if (chrome.storage && chrome.storage.local) {
                chrome.storage.local.set({ [INBOUND_STORAGE_DATA_KEY]: payload });
            }
        } catch (error) {}
        try { localStorage.setItem(INBOUND_DATA_KEY, JSON.stringify(payload)); } catch (error) {}
    }

    function normalizeText(value) {
        return String(value || "").replace(/\s+/g, " ").trim();
    }

    // STRICTLY READ-ONLY OBSERVER: Zero native button clicks. All native refresh button finders and clickers permanently removed.
    function tableReady(campaigns) {
        return Array.isArray(campaigns) && campaigns.length > 0 && campaigns.some(function (campaign) {
            return campaign && String(campaign.name || "").trim();
        });
    }

    function snapshotKey(campaigns) {
        // Order is intentionally excluded from the freshness signature.
        // A CallTools row reorder must never masquerade as new operational data.
        return JSON.stringify((campaigns || []).map(function (c) {
            return [
                c.id || c.name || "",
                c.name || "",
                c.active === true ? 1 : c.active === false ? 0 : -1,
                c.contacts || "",
                c.channels || "",
                c.waitNow || "",
                c.waitToday || "",
                c.outbound || "",
                c.human || "",
                c.machine || "",
                c.agentConnect || "",
                c.abandoned || "",
                c.noAnswer || "",
                c.busy || "",
                c.failed || "",
                c.loggedIn || "",
                c.waiting || "",
                c.onCall || "",
                c.postCall || "",
                c.goals || "",
                c.liveFilter || "",
                c.liveFilterId || "",
                c.liveFilterCount ?? ""
            ];
        }).sort(function (a, b) {
            return String(a[0]).localeCompare(String(b[0]));
        }));
    }

    function isCallToolsLoginPage() {
        const password = document.querySelector("input[type='password']");
        const bodyText = normalizeText(document.body && (document.body.innerText || document.body.textContent || "")).toLowerCase();
        return Boolean(password) && /log in|login|forgot password/.test(bodyText);
    }

    function queueTableReady(queues) {
        return Array.isArray(queues) && queues.length > 0 && queues.some(function (queue) {
            return queue && String(queue.name || "").trim();
        });
    }

    function queueSnapshotKey(queues) {
        return JSON.stringify((queues || []).map(function (q) {
            return [
                q.id || q.name || "", q.name || "", q.callsTodayTotal || "", q.callsTodayAnswered || "",
                q.callsTodayNotAnswered || "", q.inboundMachine || "", q.inboundNoAnswer || "",
                q.loggedIn || "", q.onQueueCalls || "", q.callsNowTotal || "", q.waiting || "",
                q.callsNowAnswered || "", q.waitAverage || "", q.waitMax || "", q.calendarEvents || "",
                q.opportunities || "", q.goals || ""
            ];
        }).sort(function(a,b){ return String(a[0]).localeCompare(String(b[0])); }));
    }

    let intervalId = null;
    let observer = null;
    let observerTimer = null;
    let lastSnapshot = "";
    let lastPublishAt = 0;
    let lastDataChangeAt = 0;
    let lastSourceRefreshAt = 0;
    let lastRefreshClickAt = 0;
    let refreshVerificationTimer = null;
    let refreshVerificationStartedAt = 0;
    let refreshWasBusy = false;
    let refreshSnapshotBefore = "";
    let hasPublishedData = false;
    let lastQueueSnapshot = "";
    let lastQueueDataChangeAt = 0;
    let hasPublishedQueues = false;
    let lastInboundCoordinationAt = 0;
    let lastInboundHeartbeatAt = 0;
    let tableMissingStreak = 0;

    function publish(campaigns, meta, queues) {
        document.dispatchEvent(new CustomEvent("CT_EAST_2_UPDATE", {
            detail: {
                dialer: EDITION,
                targetHost: TARGET_HOST,
                campaigns: Array.isArray(campaigns) ? campaigns : [],
                queues: Array.isArray(queues) ? queues : [],
                route: currentRoute(),
                meta: meta
            }
        }));
        lastPublishAt = Date.now();
    }

    function publishFeedStatus(status, extra) {
        document.dispatchEvent(new CustomEvent("CT_EAST_2_FEED_STATUS", {
            detail: Object.assign({
                dialer: EDITION,
                targetHost: TARGET_HOST,
                status: status,
                lastSourceRefreshAt: lastSourceRefreshAt || null,
                lastDataChangeAt: lastDataChangeAt || null,
                lastPublishAt: lastPublishAt || null,
                lastCheckAt: Date.now(),
                dataAgeMs: lastDataChangeAt ? Date.now() - lastDataChangeAt : null,
                rowCount: hasPublishedData ? undefined : 0
            }, extra || {})
        }));
    }

    function readAndPublish(reason, forcePublish) {
        if (!isMonitorPage() || !window.CTParser) return;

        try {
            const route = currentRoute();
            const now = Date.now();

            if (isCallToolsLoginPage()) {
                teardownInboundIframe();
                teardownLiveFilterMonitors();
                teardownSalesFeedMonitor();
                publish([], {
                    authRequired: true,
                    observationAt: now,
                    status: "AUTH_REQUIRED",
                    reason: "CallTools login screen detected"
                }, []);
                publishFeedStatus("AUTH_REQUIRED", { reason: "CallTools login screen detected; authentication required.", route: route, rowCount: 0, authRequired: true, lastCheckAt: now });
                return;
            }

            if (route === "campaigns") {
                const campaigns = window.CTParser.readCampaigns();
                const tableNode = window.CTParser.findCampaignTable ? window.CTParser.findCampaignTable() : document.querySelector("table, mat-table");
                const isPageLoading = (typeof document !== "undefined" && document.readyState && document.readyState !== "complete") || isAppBootstrapping();
                if (isBackgroundCampaignsFrame()) {
                    if (tableReady(campaigns) && window.parent && window.parent !== window) {
                        const sig = snapshotKey(campaigns);
                        const needNotify = bgCampCompletedEpoch !== bgRouteEpoch || sig !== lastSnapshot;
                        if (needNotify) {
                            lastSnapshot = sig;
                            lastDataChangeAt = now;
                            bgCampCompletedEpoch = bgRouteEpoch;
                            try {
                                window.parent.postMessage({
                                    type: "CT_EAST_2_BG_CAMPAIGNS_OBSERVED",
                                    dialer: EDITION,
                                    campaigns: campaigns,
                                    observedAt: now,
                                    count: campaigns.length
                                }, window.location.origin);
                            } catch (e) {}
                        }
                    }
                    return;
                }
                if (!tableReady(campaigns)) {
                    const missingNow = !tableNode && !isPageLoading;
                    tableMissingStreak = missingNow ? (tableMissingStreak + 1) : 0;
                    const tableMissing = missingNow && tableMissingStreak >= 12;
                    publishFeedStatus(tableMissing ? "SOURCE_ERROR" : "VERIFYING", {
                        reason: tableMissing ? "Campaign table not found in DOM" : (isPageLoading ? "CallTools page is loading" : (hasPublishedData ? "CallTools is rebuilding the campaign table" : "Waiting for the CallTools campaign table")),
                        route: route,
                        tableMissing: tableMissing,
                        lastCheckAt: now
                    });
                    if (tableMissing) {
                        publish([], { tableMissing: true, observationAt: now, status: "SOURCE_ERROR" }, []);
                    }
                    return;
                }
                tableMissingStreak = 0;
                trackCampaignGoalDeltasForSalesMonitor(campaigns);
                const nextSnapshot = snapshotKey(campaigns);
                const changed = nextSnapshot !== lastSnapshot;
                const unverified = campaigns.filter(function (c) { return c.active !== true && c.active !== false; }).length;
                if (changed) { lastSnapshot = nextSnapshot; lastDataChangeAt = now; }
                hasPublishedData = true;
                if (!changed && !forcePublish && lastCampaignPublishAt && (now - lastCampaignPublishAt) < 2500) {
                    return;
                }
                lastCampaignPublishAt = now;

                // Always publish snapshot to notify dashboard of live observation and update observation timestamp
                publish(campaigns, {
                    sourceUpdatedAt: lastDataChangeAt || now,
                    dataChangedAt: lastDataChangeAt || now,
                    observationAt: now,
                    changed: changed,
                    status: unverified ? "DATA CHECK" : "LIVE",
                    reason: changed ? (reason || "data-change") : (forcePublish ? (reason || "manual-refresh") : "poll-heartbeat"),
                    rowCount: campaigns.length,
                    unverifiedCount: unverified
                }, []);

                if (unverified) {
                    publishFeedStatus("DATA CHECK", { reason: unverified + " campaign status" + (unverified === 1 ? " is" : "es are") + " unverified", rowCount: campaigns.length, unverifiedCount: unverified, route: route, lastCheckAt: now });
                    return;
                }
                publishFeedStatus("LIVE", { reason: changed ? "New CallTools campaign data received" : "CallTools checked; feed alive", rowCount: campaigns.length, unverifiedCount: 0, route: route, lastCheckAt: now });
                return;
            }

            if (route === "campaign_edit") {
                observeCampaignEditForm();
                return;
            }
            if (route === "live_filters") {
                observeLiveFiltersPage();
                return;
            }
            if (route !== "queues") {
                return;
            }

            // Queues page
            const queues = window.CTParser.readQueues ? window.CTParser.readQueues() : [];
            const queueTableNode = window.CTParser.findQueueTable ? window.CTParser.findQueueTable() : document.querySelector("table, mat-table");
            if (!queueTableReady(queues)) {
                const tableMissing = !queueTableNode;
                if (now - lastInboundHeartbeatAt >= INBOUND_HEARTBEAT_MS) {
                    lastInboundHeartbeatAt = now;
                    persistInboundFeedStatus(tableMissing ? "SOURCE_ERROR" : "VERIFYING", 0, now);
                }
                publishFeedStatus(tableMissing ? "SOURCE_ERROR" : "VERIFYING", {
                    reason: tableMissing ? "Queue table not found in DOM" : (hasPublishedQueues ? "CallTools is rebuilding the queue table" : "Waiting for the CallTools queue table"),
                    route: route,
                    tableMissing: tableMissing,
                    lastCheckAt: now
                });
                if (tableMissing) {
                    publish([], { tableMissing: true, observationAt: now, status: "SOURCE_ERROR" }, []);
                }
                return;
            }

            const nextQueueSnapshot = queueSnapshotKey(queues);
            const queueChanged = nextQueueSnapshot !== lastQueueSnapshot;
            if (queueChanged) { lastQueueSnapshot = nextQueueSnapshot; lastQueueDataChangeAt = now; }
            hasPublishedQueues = true;
            persistInboundSnapshot(queues, now);

            publish([], {
                sourceUpdatedAt: lastQueueDataChangeAt || now,
                dataChangedAt: lastQueueDataChangeAt || now,
                observationAt: now,
                changed: queueChanged,
                manualRefresh: reason === "manual-inbound-refresh-check" || reason === "initial",
                status: "LIVE",
                reason: queueChanged ? (reason || "queue-data-change") : (forcePublish ? (reason || "manual-queue-refresh") : "queue-poll-heartbeat"),
                rowCount: queues.length,
                unverifiedCount: 0
            }, queues);

            if (isInboundMonitorFrame() && window.parent && window.parent !== window && (forcePublish || queueChanged || reason === "initial" || String(reason || "").indexOf("mount-settle") === 0)) {
                try {
                    window.parent.postMessage({
                        type: "CT_EAST_2_BG_INBOUND_OBSERVED",
                        dialer: EDITION,
                        count: queues.length,
                        queues: queues,
                        observedAt: now,
                        reason: reason || "queue-poll"
                    }, window.location.origin);
                } catch (e) {}
            }

            if (now - lastInboundHeartbeatAt >= INBOUND_HEARTBEAT_MS || queueChanged || !hasPublishedQueues) {
                lastInboundHeartbeatAt = now;
                persistInboundFeedStatus("LIVE", queues.length, now);
            }
            publishFeedStatus("LIVE", { reason: queueChanged ? "New CallTools queue data received" : "CallTools checked; feed alive", rowCount: queues.length, unverifiedCount: 0, route: route, lastCheckAt: now });
        } catch (err) {
            console.error("CT Operations Monitor (" + EDITION + ") feed processing error:", err);
            publishFeedStatus("ERROR", { reason: "Processing error: " + (err && err.message ? err.message : String(err)), route: currentRoute(), lastCheckAt: Date.now() });
        }
    }

    // STRICTLY READ-ONLY OBSERVER: No simulated button clicks or verification timers.
    let lastBackgroundPollAt = 0;
    function poll() {
        if (!isMonitorPage() || !window.CTParser) return;
        const now = Date.now();
        // Adaptive polling: when tab is in background (document.hidden), throttle polling to 10s to conserve CPU & memory
        if (typeof document !== "undefined" && document.hidden) {
            if (now - lastBackgroundPollAt < 10000) {
                return;
            }
            lastBackgroundPollAt = now;
        }
        if (isLiveFiltersPage()) {
            observeLiveFiltersPage();
            return;
        }
        if (isCampaignEditPage()) {
            observeCampaignEditForm();
            return;
        }
        if (isSalesMonitorRoute()) {
            observeSalesDomPage();
            return;
        }
        if (isTopLevelCampaignsPage()) {
            if (!isCallToolsLoginPage() && !isAppBootstrapping()) {
                if (now - lastInboundCoordinationAt >= INBOUND_COORDINATION_MS) {
                    lastInboundCoordinationAt = now;
                    ensureInboundFeedMonitor();
                    requestInboundIframeRefresh();
                }
                if (now - lastInboundHeartbeatAt >= INBOUND_HEARTBEAT_MS) inspectInboundIframeAuth();
                coordinateLiveFilterMonitors(false);
                coordinateSalesFeedMonitor(false);
                pollReadOnlyWorkforceApi(false);
            }
        } else if (isCampaignsPage()) {
            teardownInboundIframe();
        }
        if (isQueuesPage()) {
            teardownInboundIframe();
            teardownSalesFeedMonitor();
            if (now - (poll._lastQueueReadAt || 0) >= 2500) {
                poll._lastQueueReadAt = now;
                readAndPublish("queue-poll");
            }
            return;
        }

        if (now - (poll._lastDomReadAt || 0) >= 3000) {
            poll._lastDomReadAt = now;
            readAndPublish("poll");
        }
    }

    // A successful parser poll is the feed heartbeat. Unchanged campaign
        // values are normal and must not be mislabeled as stale.
        // IMPORTANT: stale data is reported, but the extension NEVER reloads
        // the CallTools page automatically. Automatic page reloads destroy the
        // operator's diagnostic session and can interrupt live monitoring.
        // Recovery is operator-controlled through the dashboard's Refresh Data
        // button or a normal browser refresh when genuinely required.

    const ROW_SELECTOR = "tr.mat-row, tr.mat-mdc-row, mat-row, tr[mat-row], tbody tr, [role='row'].mat-row, [role='row'].mat-mdc-row";

    function mutationTouchesCampaignTable(mutation) {
        if (!mutation) return false;
        const dashboard = document.getElementById("ct-operations-dashboard-east2");
        if (dashboard && mutation.target && dashboard.contains(mutation.target)) return false;

        if (mutation.type === "childList") {
            const target = mutation.target;
            if (target && target.closest && target.closest(ROW_SELECTOR)) return true;
            for (const node of Array.from(mutation.addedNodes || [])) {
                if (node.nodeType !== 1) continue;
                if ((node.matches && node.matches(ROW_SELECTOR)) ||
                    (node.querySelector && node.querySelector(ROW_SELECTOR))) return true;
            }
            return false;
        }

        // CallTools frequently updates existing campaign cells in place.
        const target = mutation.target;
        const row = target && target.closest ? target.closest(ROW_SELECTOR) : (target && target.parentElement && target.parentElement.closest ? target.parentElement.closest(ROW_SELECTOR) : null);
        if (!row) return false;
        if (mutation.type === "characterData") return true;
        if (mutation.type === "attributes") {
            return ["class", "style", "aria-label", "title", "data-state", "data-value"].includes(String(mutation.attributeName || "").toLowerCase());
        }
        return false;
    }

    function mutationTouchesQueueTable(mutation) {
        if (!mutation) return false;
        const dashboard = document.getElementById("ct-operations-dashboard-east2");
        if (dashboard && mutation.target && dashboard.contains(mutation.target)) return false;
        const target = mutation.target;
        const rowFromTarget = target && target.closest ? target.closest("tr.mat-row, tr.mat-mdc-row, tbody tr") : null;
        const tableLooksLikeQueue = function(table) {
            if (!table) return false;
            const text = String(table.innerText || table.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
            return /calls \(today\)/.test(text) && /agents \(now\)/.test(text) && /wait time \(now\)/.test(text);
        };
        if (rowFromTarget && tableLooksLikeQueue(rowFromTarget.closest("table, mat-table"))) return true;
        if (mutation.type === "childList") {
            for (const node of Array.from(mutation.addedNodes || [])) {
                if (node.nodeType !== 1) continue;
                const row = node.matches && node.matches("tr.mat-row, tr.mat-mdc-row, tbody tr") ? node : node.querySelector && node.querySelector("tr.mat-row, tr.mat-mdc-row, tbody tr");
                if (row && tableLooksLikeQueue(row.closest("table, mat-table"))) return true;
            }
        }
        return false;
    }

    let salesObserveTimer = null;
    let lastCampaignPublishAt = 0;
    function scheduleSalesDomObserve() {
        if (salesObserveTimer) return;
        salesObserveTimer = window.setTimeout(function () {
            salesObserveTimer = null;
            observeSalesDomPage();
        }, 120);
    }

    function scheduleDomRead() {
        if (observerTimer) return;
        observerTimer = window.setTimeout(function () {
            observerTimer = null;
            poll._lastDomReadAt = Date.now();
            poll._lastQueueReadAt = Date.now();
            readAndPublish("dom-change");
            // CallTools may replace the table node during a render. Keep the
            // observer attached to the body so replacement is still detected.
        }, 120);
    }

    function installObserver() {
        if (observer) observer.disconnect();
        const target = document.body;
        observer = new MutationObserver(function (mutations) {
            if (!isMonitorPage()) return;
            if (isCampaignEditPage()) {
                if (!observer._editT) {
                    observer._editT = window.setTimeout(function () { observer._editT = 0; observeCampaignEditForm(); }, 120);
                }
                return;
            }
            if (isLiveFiltersPage()) {
                if (!observer._lfT) {
                    observer._lfT = window.setTimeout(function () { observer._lfT = 0; observeLiveFiltersPage(); }, 120);
                }
                return;
            }
            if (isSalesMonitorRoute()) {
                scheduleSalesDomObserve();
                return;
            }
            if (isQueuesPage()) {
                if (mutations.some(mutationTouchesQueueTable)) scheduleDomRead();
                return;
            }
            if (mutations.some(mutationTouchesCampaignTable)) scheduleDomRead();
        });
        // Watch structural table changes only. Text/attribute churn elsewhere
        // on the CallTools page must not trigger parser work.
        observer.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "aria-label", "title", "data-state", "data-value", "data-ct-east2-app-user", "data-ct-east2-logged-in", "data-ct-east2-live-calls-index", "data-ct-east2-call-id"] });
    }

    let fastBgRetryTimer = null;
    function scheduleBackgroundFastPoll() {
        if (!isBackgroundCampaignEditFrame() && !isBackgroundLiveFiltersFrame() && !isBackgroundCampaignsFrame() && !isBackgroundSalesFrame()) return;
        let ticks = 0;
        const epoch = bgRouteEpoch;
        if (fastBgRetryTimer) window.clearInterval(fastBgRetryTimer);
        fastBgRetryTimer = window.setInterval(function () {
            ticks++;
            if (epoch !== bgRouteEpoch) {
                window.clearInterval(fastBgRetryTimer);
                fastBgRetryTimer = null;
                return;
            }
            if (isBackgroundCampaignEditFrame()) {
                observeCampaignEditForm();
                if (editCompletedEpoch === epoch || ticks >= 45) {
                    window.clearInterval(fastBgRetryTimer);
                    fastBgRetryTimer = null;
                }
            } else if (isBackgroundLiveFiltersFrame()) {
                observeLiveFiltersPage();
                if (invCompletedEpoch === epoch || ticks >= 45) {
                    window.clearInterval(fastBgRetryTimer);
                    fastBgRetryTimer = null;
                }
            } else if (isBackgroundCampaignsFrame()) {
                readAndPublish("bg-campaigns-fast-poll", true);
                if (bgCampCompletedEpoch === epoch || ticks >= 45) {
                    window.clearInterval(fastBgRetryTimer);
                    fastBgRetryTimer = null;
                }
            } else if (isBackgroundSalesFrame()) {
                observeSalesDomPage();
                if (salesCompletedEpoch === epoch || ticks >= 45) {
                    window.clearInterval(fastBgRetryTimer);
                    fastBgRetryTimer = null;
                }
            } else {
                window.clearInterval(fastBgRetryTimer);
                fastBgRetryTimer = null;
            }
        }, 200);
    }

    let visibilityListener = null;
    let windowStorageListener = null;
    let chromeStorageListener = null;

    function cleanup() {
        if (intervalId) window.clearInterval(intervalId);
        if (observerTimer) window.clearTimeout(observerTimer);
        if (salesObserveTimer) window.clearTimeout(salesObserveTimer);
        if (refreshVerificationTimer) window.clearTimeout(refreshVerificationTimer);
        if (fastBgRetryTimer) window.clearInterval(fastBgRetryTimer);
        if (observer) observer.disconnect();
        if (visibilityListener) document.removeEventListener("visibilitychange", visibilityListener);
        if (windowStorageListener) window.removeEventListener("storage", windowStorageListener);
        if (chromeStorageListener && typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
            chrome.storage.onChanged.removeListener(chromeStorageListener);
        }
        intervalId = null;
        observerTimer = null;
        refreshVerificationTimer = null;
        fastBgRetryTimer = null;
        observer = null;
        visibilityListener = null;
        windowStorageListener = null;
        chromeStorageListener = null;
    }

    function init() {
        if (typeof window.__CTOperationsFeedCleanup_EAST2 === "function") {
            try { window.__CTOperationsFeedCleanup_EAST2(); } catch (e) {}
        }
        cleanup();
        if (!isMonitorPage()) return;

        window.__CTOperationsFeedCleanup_EAST2 = cleanup;
        // Proactive interactive edit form event tracking (SPA-safe: checks route on event)
        if (!window.__CT_EDIT_EVENTS_ATTACHED_EAST2) {
            window.__CT_EDIT_EVENTS_ATTACHED_EAST2 = true;
            ['change', 'input', 'click', 'blur'].forEach(function(evType) {
                document.addEventListener(evType, function() {
                    if (!isCampaignEditPage()) return;
                    [20, 80, 200, 450, 900].forEach(function(delay) {
                        window.setTimeout(observeCampaignEditForm, delay);
                    });
                }, true);
            });
        }
        installObserver();
        if (isTopLevelCampaignsPage()) {
            lastInboundCoordinationAt = Date.now();
            if (!isCallToolsLoginPage() && !isAppBootstrapping()) {
                ensureInboundFeedMonitor();
                window.setTimeout(function () { if (!isCallToolsLoginPage()) coordinateLiveFilterMonitors(false); }, 600);
                window.setTimeout(function () { if (!isCallToolsLoginPage()) { coordinateSalesFeedMonitor(false); pollReadOnlyWorkforceApi(false); } }, 2500);
            }
        } else if (isQueuesPage()) {
            teardownInboundIframe();
            teardownLiveFilterMonitors();
            teardownSalesFeedMonitor();
        } else if (isCampaignEditPage()) {
            observeCampaignEditForm();
            scheduleBackgroundFastPoll();
        } else if (isLiveFiltersPage()) {
            observeLiveFiltersPage();
            scheduleBackgroundFastPoll();
        } else if (isSalesMonitorRoute()) {
            observeSalesDomPage();
            scheduleBackgroundFastPoll();
        }
        if (isBackgroundInboundMonitor()) {
            persistInboundFeedStatus("VERIFYING", 0, Date.now());
        }
        readAndPublish("initial");
        [120, 350, 750, 1200].forEach(function (delay) {
            window.setTimeout(function () {
                readAndPublish("mount-settle-" + delay);
            }, delay);
        });
        visibilityListener = function () {
            if (document.visibilityState === "visible") {
                if (isCampaignEditPage()) {
                    observeCampaignEditForm();
                } else if (isCampaignsPage()) {
                    readAndPublish("tab-visibility-recovery", true);
                }
            }
        };
        document.addEventListener("visibilitychange", visibilityListener);

        // Intercept Angular SPA Navigation
        (function interceptSpa() {
            if (window.__CT_SPA_INTERCEPTED_EAST2) return;
            window.__CT_SPA_INTERCEPTED_EAST2 = true;
            const pushStateOrig = history.pushState;
            const replaceStateOrig = history.replaceState;
            function onRouteTransition() {
                bgRouteEpoch++;
                invCompletedEpoch = -1;
                editCompletedEpoch = -1;
                bgCampCompletedEpoch = -1;
                lastEditSig = "";
                lastEditWriteAt = 0;
                lastInvSig = "";
                lastInvWriteAt = 0;
                const myEpoch = bgRouteEpoch;
                window.setTimeout(function () {
                    if (myEpoch !== bgRouteEpoch) return;
                    if (isCampaignEditPage()) {
                        observeCampaignEditForm();
                        scheduleBackgroundFastPoll();
                    } else if (isLiveFiltersPage()) {
                        observeLiveFiltersPage();
                        scheduleBackgroundFastPoll();
                    } else if (isSalesMonitorRoute()) {
                        observeSalesDomPage();
                        scheduleBackgroundFastPoll();
                    } else if (isCampaignsPage()) {
                        readAndPublish("spa-navigation", isBackgroundCampaignsFrame());
                        if (isBackgroundCampaignsFrame()) scheduleBackgroundFastPoll();
                    }
                }, 180);
            }
            history.pushState = function () {
                const res = pushStateOrig.apply(this, arguments);
                onRouteTransition();
                return res;
            };
            history.replaceState = function () {
                const res = replaceStateOrig.apply(this, arguments);
                onRouteTransition();
                return res;
            };
            window.addEventListener("popstate", onRouteTransition);
        })();

        // Cross-tab immediate storage sync (tracked cleanly for teardown)
        windowStorageListener = function (e) {
            if ((e.key === VERIFIED_FILTERS_KEY || e.key === LIVE_FILTERS_INVENTORY_KEY) && isCampaignsPage()) {
                readAndPublish("storage-sync-verified-filter", true);
            }
            if ((e.key === SALES_DOM_FEED_KEY || e.key === CONTACT_TAGS_CACHE_KEY) && isTopLevelCampaignsPage()) {
                window.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: "storage-sync", observedAt: Date.now() } }));
            }
        };
        window.addEventListener("storage", windowStorageListener);
        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
            chromeStorageListener = function (changes) {
                if (changes && (changes[VERIFIED_FILTERS_KEY] || changes[LIVE_FILTERS_INVENTORY_KEY]) && isCampaignsPage()) {
                    readAndPublish("chrome-storage-verified-filter", true);
                }
                if (changes && (changes[SALES_DOM_FEED_KEY] || changes[CONTACT_TAGS_CACHE_KEY]) && isTopLevelCampaignsPage()) {
                    window.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: "chrome-storage-sync", observedAt: Date.now() } }));
                }
            };
            chrome.storage.onChanged.addListener(chromeStorageListener);
        }
        intervalId = window.setInterval(poll, POLL_MS);
        if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
            document.addEventListener("visibilitychange", function () {
                if (!document.hidden) {
                    poll(); // Immediate wake-up poll upon returning to foreground
                }
            });
        }
    }

    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener(function (message) {
            if (!message || message.type !== "CT_EAST_2_REFRESH_INBOUND_FEED" || !isQueuesPage()) return;
            lastSourceRefreshAt = Date.now();
            publishFeedStatus("VERIFYING", { reason: "Inbound feed re-check requested from Operations Monitor", route: "queues" });
            readAndPublish("manual-inbound-refresh-check", true);
        });
    }

    function finalizeManualRefreshSession(timedOut) {
        const s = manualRefreshSession;
        if (!s || s.done) return;
        s.done = true;
        if (s.timer) {
            try { window.clearTimeout(s.timer); } catch (e) {}
            s.timer = null;
        }
        const completedAt = Date.now();
        const unavailableSources = [];
        if (s.needCampaigns && !s.doneCampaigns) unavailableSources.push("Campaigns Table");
        if (s.needInventory && !s.doneInventory) unavailableSources.push("Live Filter Inventory");
        if (s.needEdit && !s.doneEdit) unavailableSources.push("Campaign Edit Filter DOM");
        if (s.needInbound && !s.doneInbound) unavailableSources.push("Inbound Queues");

        const anySucceeded = Boolean(s.doneCampaigns || s.doneInventory || s.doneEdit || s.doneInbound);
        const result = unavailableSources.length === 0 ? "SUCCESS" : (anySucceeded ? "PARTIAL" : "FAILED");
        const totalRecords = Number(s.counts.campaigns || 0) + Number(s.counts.filters || 0) + Number(s.counts.queues || 0);

        const detail = {
            refreshId: s.id,
            requestAt: s.startedAt,
            completedAt: completedAt,
            elapsedMs: Math.max(0, completedAt - s.startedAt),
            timedOut: Boolean(timedOut),
            source: "CallTools (Campaigns · Live Filters · Edit DOM · Queues)",
            result: result,
            recordsRead: totalRecords,
            failureReason: unavailableSources.length ? ("Timed out waiting for: " + unavailableSources.join(", ")) : null,
            unavailableSources: unavailableSources,
            sourceDetails: {
                campaigns: { status: s.doneCampaigns ? "SUCCESS" : "TIMEOUT", count: s.counts.campaigns || 0 },
                liveFilters: { status: s.doneInventory ? "SUCCESS" : "TIMEOUT", count: s.counts.filters || 0 },
                campaignEdit: { status: s.doneEdit ? "SUCCESS" : (s.needEdit ? "TIMEOUT" : "SKIPPED"), campaignId: s.editCid || null },
                inboundQueues: { status: s.doneInbound ? "SUCCESS" : "TIMEOUT", count: s.counts.queues || 0 }
            }
        };
        manualRefreshSession = null;
        document.dispatchEvent(new CustomEvent("CT_EAST_2_REFRESH_RESULT", { detail: detail }));
        window.setTimeout(function () { coordinateLiveFilterMonitors(false); }, 150);
    }

    function maybeCompleteManualRefreshSession() {
        const s = manualRefreshSession;
        if (!s || s.done) return;
        const allDone = (!s.needCampaigns || s.doneCampaigns) &&
                        (!s.needInventory || s.doneInventory) &&
                        (!s.needEdit || s.doneEdit) &&
                        (!s.needInbound || s.doneInbound);
        if (allDone) {
            finalizeManualRefreshSession(false);
        }
    }

    window.addEventListener("message", function (event) {
        if (event.origin !== window.location.origin || !event.data) return;
        if (window.location.hostname && window.location.hostname !== TARGET_HOST) return;
        if (event.data.dialer && event.data.dialer !== EDITION) return;
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_2_BG_CAMPAIGNS_OBSERVED" && Array.isArray(event.data.campaigns)) {
            const now = Date.now();
            const merged = event.data.campaigns.map(function (c) {
                return Object.assign({}, c);
            });
            lfAuthPaused = false;
            lfSpaBooted = true;
            lfConsecutiveTimeouts = 0;
            lfSpaLastCompletedKind = "campaigns";
            if (lfProbeInFlight && lfProbeInFlight.kind === "campaigns") {
                lfProbeInFlight = null;
                lfLastProbeCompletedAt = now;
            }
            if (merged.length > 0) {
                lastSnapshot = snapshotKey(merged);
                lastDataChangeAt = now;
                hasPublishedData = true;
                const unverified = merged.filter(function (c) { return c.active !== true && c.active !== false; }).length;
                publish(merged, {
                    sourceUpdatedAt: now,
                    dataChangedAt: now,
                    observationAt: now,
                    changed: true,
                    manualRefresh: true,
                    verifiedFromServer: true,
                    status: unverified ? "DATA CHECK" : "LIVE",
                    reason: "manual-bg-campaigns-refresh",
                    rowCount: merged.length,
                    unverifiedCount: unverified
                }, []);
                publishFeedStatus(unverified ? "DATA CHECK" : "LIVE", {
                    reason: "Fresh CallTools campaign data received",
                    rowCount: merged.length,
                    unverifiedCount: unverified,
                    route: "campaigns",
                    lastCheckAt: now
                });
            }
            if (manualRefreshSession && !manualRefreshSession.done) {
                manualRefreshSession.doneCampaigns = true;
                manualRefreshSession.counts.campaigns = merged.length;
                maybeCompleteManualRefreshSession();
                if (manualRefreshSession && !manualRefreshSession.done) {
                    window.setTimeout(function () { coordinateLiveFilterMonitors(true); }, 120);
                }
                return;
            }
            window.setTimeout(function () { coordinateLiveFilterMonitors(false); }, LF_BETWEEN_PROBES_MS);
            return;
        }
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_2_BG_FILTER_OBSERVED" && event.data.entry) {
            const entry = event.data.entry;
            const now = Date.now();
            // Reject stale pre-transition edit payloads whose campaignId/name disagrees with active probe
            if (lfProbeInFlight && lfProbeInFlight.kind === "campaign_edit" && lfProbeInFlight.cid) {
                if (String(entry.campaignId) !== String(lfProbeInFlight.cid)) {
                    return;
                }
                const targetObj = collectProbeCampaignTargets().find(function (t) { return String(t.id) === String(lfProbeInFlight.cid); });
                if (targetObj && targetObj.name && entry.campaignName &&
                    String(entry.campaignName).trim().toLowerCase() !== String(targetObj.name).trim().toLowerCase()) {
                    return;
                }
            }
            lfAuthPaused = false;
            lfSpaBooted = true;
            lfConsecutiveTimeouts = 0;
            lfSpaLastCompletedKind = "campaign_edit";
            if (entry.campaignId) {
                lfLastProbeByCid[String(entry.campaignId)] = now;
                if (lfProbeInFlight && (!lfProbeInFlight.cid || String(lfProbeInFlight.cid) === String(entry.campaignId))) {
                    lfProbeInFlight = null;
                    lfLastProbeCompletedAt = now;
                }
            }
            readAndPublish("bg-filter-observed", true);
            window.dispatchEvent(new CustomEvent("CT_EAST_2_VERIFIED_FILTER_CHANGED", { detail: entry }));
            document.dispatchEvent(new CustomEvent("CT_EAST_2_VERIFIED_FILTER_CHANGED", { detail: entry }));
            if (manualRefreshSession && !manualRefreshSession.done) {
                if (!manualRefreshSession.editCid || String(entry.campaignId) === String(manualRefreshSession.editCid)) {
                    manualRefreshSession.doneEdit = true;
                }
                maybeCompleteManualRefreshSession();
                if (manualRefreshSession && !manualRefreshSession.done) {
                    window.setTimeout(function () { coordinateLiveFilterMonitors(true); }, 120);
                }
                return;
            }
            window.setTimeout(function () { coordinateLiveFilterMonitors(false); }, LF_BETWEEN_PROBES_MS + 50);
            return;
        }
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_2_BG_INVENTORY_OBSERVED") {
            const now = Date.now();
            lfAuthPaused = false;
            lfSpaBooted = true;
            lfConsecutiveTimeouts = 0;
            lfSpaLastCompletedKind = "live_filters";
            lfInvInFlightStartedAt = 0;
            lfInvLastCompletedAt = now;
            if (lfProbeInFlight && lfProbeInFlight.kind === "live_filters") {
                lfProbeInFlight = null;
                lfLastProbeCompletedAt = now;
            }
            readAndPublish("bg-inventory-observed", true);
            window.dispatchEvent(new CustomEvent("CT_EAST_2_INVENTORY_UPDATED", { detail: { count: event.data.count || 0, observedAt: event.data.observedAt || now } }));
            document.dispatchEvent(new CustomEvent("CT_EAST_2_INVENTORY_UPDATED", { detail: { count: event.data.count || 0, observedAt: event.data.observedAt || now } }));
            if (manualRefreshSession && !manualRefreshSession.done) {
                manualRefreshSession.doneInventory = true;
                manualRefreshSession.counts.filters = event.data.count || 0;
                maybeCompleteManualRefreshSession();
                if (manualRefreshSession && !manualRefreshSession.done) {
                    window.setTimeout(function () { coordinateLiveFilterMonitors(true); }, 120);
                }
                return;
            }
            window.setTimeout(function () { coordinateLiveFilterMonitors(false); }, LF_BETWEEN_PROBES_MS + 50);
            return;
        }
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_2_BG_SALES_OBSERVED") {
            const now = Date.now();
            const obsRoute = event.data.route || "bg-sales";
            if (salesProbeInFlight && (!obsRoute || salesProbeInFlight.kind === obsRoute)) {
                salesProbeInFlight = null;
            }
            updateFeedHealthRecord(obsRoute, {
                status: "LIVE",
                lastSuccessAt: now,
                sourceTimestamp: event.data.observedAt || now,
                lastError: null,
                inFlight: false
            });
            window.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: obsRoute, observedAt: event.data.observedAt || now } }));
            document.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: obsRoute, observedAt: event.data.observedAt || now } }));
            if (event.data.route === "live_agent_report") {
                const stored = readStoredSalesFeed();
                if (!stored.livePhoneCallsAt || (now - Number(stored.livePhoneCallsAt)) > SALES_PROBE_INTERVAL_MS) {
                    urgentSalesProbePending = true;
                    nextSalesRouteKind = "live_phone_calls";
                    window.setTimeout(function () { coordinateSalesFeedMonitor(true); }, 1200);
                } else if (!stored.lastRecentCallsAt || (now - Number(stored.lastRecentCallsAt)) > SALES_PROBE_INTERVAL_MS) {
                    urgentSalesProbePending = true;
                    nextSalesRouteKind = "recent_calls";
                    window.setTimeout(function () { coordinateSalesFeedMonitor(true); }, 1200);
                }
            } else if (event.data.route === "live_phone_calls") {
                const stored = readStoredSalesFeed();
                if (!stored.lastRecentCallsAt || (now - Number(stored.lastRecentCallsAt)) > SALES_PROBE_INTERVAL_MS) {
                    urgentSalesProbePending = true;
                    nextSalesRouteKind = "recent_calls";
                    window.setTimeout(function () { coordinateSalesFeedMonitor(true); }, 1200);
                }
            }
            return;
        }
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_2_BG_INBOUND_OBSERVED") {
            const now = Date.now();
            lastInboundHeartbeatAt = now;
            persistInboundFeedStatus("LIVE", Number(event.data.count) || 0, now);
            if (Array.isArray(event.data.queues) && event.data.queues.length > 0) {
                persistInboundSnapshot(event.data.queues, now);
            }
            if (manualRefreshSession && !manualRefreshSession.done) {
                manualRefreshSession.doneInbound = true;
                manualRefreshSession.counts.queues = Number(event.data.count) || 0;
                maybeCompleteManualRefreshSession();
            }
            return;
        }
        if (!isInboundMonitorFrame()) return;
        if (event.data.type !== "CT_EAST_2_REFRESH_INBOUND_FEED") return;
        lastSourceRefreshAt = Date.now();
        publishFeedStatus("VERIFYING", { reason: "Inbound feed re-check requested from Operations Monitor", route: "queues" });
        readAndPublish("manual-inbound-refresh-check", true);
    });

    document.addEventListener("CT_EAST_2_REQUEST_INBOUND_REFRESH", function (ev) {
        if (isQueuesPage()) {
            lastSourceRefreshAt = Date.now();
            publishFeedStatus("VERIFYING", { reason: "Manual inbound feed re-check requested", route: "queues" });
            readAndPublish("manual-inbound-refresh-check", true);
            return;
        }
        const forceReload = Boolean(ev && ev.detail && ev.detail.forceReload);
        requestInboundIframeRefresh(forceReload);
    });

    document.addEventListener("CT_EAST_2_REQUEST_REFRESH", function (ev) {
        const now = Date.now();
        lastSourceRefreshAt = now;
        const route = currentRoute();
        const reqDetail = ev && ev.detail && typeof ev.detail === "object" ? ev.detail : {};
        const isManual = Boolean(reqDetail.manual || reqDetail.refreshId);
        const refreshId = reqDetail.refreshId || now;

        if (route === "campaigns" && isTopLevelCampaignsPage() && !isManual) {
            readAndPublish("scheduler-heartbeat", false);
            requestInboundIframeRefresh(false);
            coordinateLiveFilterMonitors(false);
            return;
        }

        if (route === "campaigns" && isTopLevelCampaignsPage()) {
            publishFeedStatus("VERIFYING", { reason: "Refreshing CallTools Campaigns, Live Filters, Edit DOM, and Inbound Queues…", route: "campaigns" });
            if (manualRefreshSession && manualRefreshSession.timer) {
                try { window.clearTimeout(manualRefreshSession.timer); } catch (e) {}
            }
            const targets = collectProbeCampaignTargets();
            const priorityTarget = targets.find(function (t) { return t.operating; }) || targets.find(function (t) { return t.active; }) || targets[0] || null;
            manualRefreshSession = {
                id: refreshId,
                startedAt: now,
                needCampaigns: true,
                needInventory: true,
                needEdit: Boolean(priorityTarget),
                needInbound: true,
                editCid: priorityTarget ? String(priorityTarget.id) : null,
                doneCampaigns: false,
                doneInventory: false,
                doneEdit: !priorityTarget,
                doneInbound: false,
                counts: { campaigns: 0, filters: 0, queues: 0 },
                done: false,
                timer: window.setTimeout(function () { finalizeManualRefreshSession(true); }, MANUAL_REFRESH_TIMEOUT_MS)
            };
            lfAuthPaused = false;
            lfProbeInFlight = null;
            lfLastProbeCompletedAt = 0;
            lastInvSig = "";
            lastInvWriteAt = 0;
            lastEditSig = "";
            lastEditWriteAt = 0;
            invCompletedEpoch = -1;
            editCompletedEpoch = -1;
            bgCampCompletedEpoch = -1;

            requestInboundIframeRefresh(true);
            coordinateLiveFilterMonitors(true);
            pollReadOnlyWorkforceApi(true);
            return;
        }

        let recordsRead = 0;
        let result = "SUCCESS";
        let failureReason = null;
        let unavailableSources = [];
        const sourceDetails = {};
        if (route === "campaigns") {
            readAndPublish("manual-campaign-refresh", true);
            const campaigns = window.CTParser && window.CTParser.readCampaigns ? window.CTParser.readCampaigns() : [];
            recordsRead = campaigns.length;
            sourceDetails.campaigns = { status: campaigns.length > 0 ? "SUCCESS" : "EMPTY", count: campaigns.length, timestamp: now };
        } else if (route === "live_filters") {
            observeLiveFiltersPage();
            const filters = window.CTParser && window.CTParser.readLiveFilters ? window.CTParser.readLiveFilters(document) : [];
            recordsRead = filters.length;
            sourceDetails.liveFilters = { status: filters.length > 0 ? "SUCCESS" : "EMPTY", count: filters.length, timestamp: now };
            unavailableSources = ["Campaigns Table (requires navigation to /manager/campaigns)"];
        } else if (route === "queues") {
            publishFeedStatus("VERIFYING", { reason: "Manual queue feed re-check requested", route: "queues" });
            readAndPublish("manual-queue-refresh-check", true);
            const queues = window.CTParser && window.CTParser.readQueues ? window.CTParser.readQueues() : [];
            recordsRead = queues.length;
            sourceDetails.queues = { status: queues.length > 0 ? "SUCCESS" : "EMPTY", count: queues.length, timestamp: now };
            unavailableSources = ["Campaigns Table (requires navigation to /manager/campaigns)", "Live Filter Inventory (requires navigation to /manager/live-filters)"];
        } else {
            result = "PARTIAL";
            failureReason = "Current page (" + route + ") does not contain primary operational tables";
            unavailableSources = ["Campaigns Table", "Live Filter Inventory", "Queues Table"];
        }

        const detail = {
            refreshId: refreshId,
            requestAt: now,
            completedAt: Date.now(),
            source: route,
            result: result,
            recordsRead: recordsRead,
            failureReason: failureReason,
            unavailableSources: unavailableSources,
            sourceDetails: sourceDetails
        };

        document.dispatchEvent(new CustomEvent("CT_EAST_2_REFRESH_RESULT", { detail: detail }));
    });

    init();
})();
