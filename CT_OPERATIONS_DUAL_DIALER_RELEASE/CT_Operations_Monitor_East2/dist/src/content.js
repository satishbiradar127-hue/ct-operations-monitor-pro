console.log("CT Operations Monitor (" + ("EAST-2") + ") — Production live feed controller v11.5.0"); // compat v11.3.8

(function () {
    "use strict";

    const CT_EAST2_BUILD_ID = "east2-11.5.0-20261207-final";
    const TARGET_HOST = "east-2.calltools.io";
    const EDITION = "EAST-2";
    let extContextInvalidated = false;
    let extBuildMismatchInfo = null;
    let lastBuildCheckAt = 0;

    function isExtCtxValid() {
        try {
            return typeof chrome !== "undefined" && Boolean(chrome.runtime && chrome.runtime.id);
        } catch (err) {
            return false;
        }
    }

    function safeExtStorageSet(payload, label) {
        if (!isExtCtxValid() || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
            return false;
        }
        try {
            chrome.storage.local.set(payload, function () {
                if (!isExtCtxValid()) return;
                if (chrome.runtime && chrome.runtime.lastError) {
                    console.warn("CT content.js storage warning [" + (label || "unknown") + "]:", chrome.runtime.lastError.message);
                }
            });
            return true;
        } catch (err) {
            const msg = err && err.message ? err.message : String(err);
            if (/invalidated/i.test(msg)) {
                handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension context invalidated during storage write (" + (label || "storage") + ")");
            } else {
                console.warn("CT content.js storage throw [" + (label || "unknown") + "]:", msg);
            }
            return false;
        }
    }

    function safeExtStorageGet(keys, cb, label) {
        if (!isExtCtxValid() || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
            return false;
        }
        try {
            chrome.storage.local.get(keys, function (items) {
                if (!isExtCtxValid()) return;
                if (chrome.runtime && chrome.runtime.lastError) {
                    console.warn("CT content.js storage read warning [" + (label || "unknown") + "]:", chrome.runtime.lastError.message);
                    return;
                }
                if (typeof cb === "function") cb(items || {});
            });
            return true;
        } catch (err) {
            const msg = err && err.message ? err.message : String(err);
            if (/invalidated/i.test(msg)) {
                handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension context invalidated during storage read");
            }
            return false;
        }
    }

    function handleRuntimeDegradation(code, reason, extra) {
        const isCtx = code === "CONTEXT_INVALIDATED";
        const isMismatch = code === "BUILD_MISMATCH";
        if (isCtx) extContextInvalidated = true;
        if (isMismatch) extBuildMismatchInfo = Object.assign({ reason }, extra || {});
        const stateObj = {
            code: code,
            reason: reason,
            contextInvalidated: extContextInvalidated,
            buildMismatch: Boolean(extBuildMismatchInfo),
            pageBuildId: CT_EAST2_BUILD_ID,
            backgroundBuildId: extra && extra.bgBuildId ? extra.bgBuildId : null,
            at: Date.now()
        };
        try { window.__CT_EAST2_RUNTIME_HEALTH__ = stateObj; } catch (_) {}
        try {
            window.dispatchEvent(new CustomEvent("CT_EAST_2_RUNTIME_HEALTH", { detail: stateObj }));
            document.dispatchEvent(new CustomEvent("CT_EAST_2_RUNTIME_HEALTH", { detail: stateObj }));
        } catch (_) {}
        if (typeof cleanup === "function") {
            try { cleanup(); } catch (_) {}
        }
    }

    function checkBuildAndContextIntegrity(forceCheck) {
        const now = Date.now();
        if (!isExtCtxValid()) {
            if (!extContextInvalidated) {
                handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension reloaded or unloaded — refresh tab to restore monitoring");
            }
            return false;
        }
        try {
            const hBuild = window.CT && window.CT.BUILD_ID;
            const pBuild = window.CTParser && window.CTParser.BUILD_ID;
            const iBuild = window.CTDataIntelligence && window.CTDataIntelligence.BUILD_ID;
            if ((hBuild && hBuild !== CT_EAST2_BUILD_ID) || (pBuild && pBuild !== CT_EAST2_BUILD_ID) || (iBuild && iBuild !== CT_EAST2_BUILD_ID)) {
                handleRuntimeDegradation("BUILD_MISMATCH", "In-page module build mismatch detected — reload CallTools tab", { hBuild, pBuild, iBuild, pageBuild: CT_EAST2_BUILD_ID });
                return false;
            }
        } catch (_) {}
        if ((forceCheck || !lastBuildCheckAt || (now - lastBuildCheckAt) >= 30000) && typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.sendMessage === "function") {
            lastBuildCheckAt = now;
            try {
                chrome.runtime.sendMessage({ type: "CT_GET_BUILD_INFO" }, function (resp) {
                    if (!isExtCtxValid()) {
                        handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension context invalidated during background build check");
                        return;
                    }
                    if (chrome.runtime && chrome.runtime.lastError) return;
                    if (resp && resp.ok && resp.buildId && resp.buildId !== CT_EAST2_BUILD_ID) {
                        handleRuntimeDegradation("BUILD_MISMATCH", "Loaded extension build (" + resp.buildId + ") differs from tab content script (" + CT_EAST2_BUILD_ID + ") — refresh tab", { bgBuildId: resp.buildId, version: resp.version });
                    }
                });
            } catch (err) {
                if (/invalidated/i.test(String(err && err.message))) {
                    handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension context invalidated sending build probe");
                    return false;
                }
            }
        }
        return !extContextInvalidated && !extBuildMismatchInfo;
    }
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
    const STATUSES_CACHE_KEY = "ct_east2_statuses_cache_v1";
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

    let lastInboundApiSuccessAt = 0;
    let queueTableMissingStreak = 0;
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
                    {
                        const obj = {};
                        obj[LIVE_FILTERS_INVENTORY_KEY] = inventory;
                        safeExtStorageSet(obj, "live_filters_inventory");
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
                        {
                            const objInv = {};
                            objInv[LIVE_FILTERS_INVENTORY_KEY] = inv;
                            safeExtStorageSet(objInv, "live_filters_catalog");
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
                    {
                        const obj = {};
                        obj[VERIFIED_FILTERS_KEY] = registry;
                        safeExtStorageSet(obj, "verified_filters");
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
        // API-ONLY ARCHITECTURE: Never create hidden iframes or navigate secondary routes.
        teardownInboundIframe();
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

        // 2. Previously observed verified registry keys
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
        // API-ONLY ARCHITECTURE: Live Filter inventory and campaign assignments are acquired strictly via GET APIs.
        teardownLiveFilterMonitors();
        return;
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

    let nextFeedSnapshotSeq = 0;
    const CONTENT_SCRIPT_EPOCH = Date.now();
    try {
        const s0 = JSON.parse(localStorage.getItem(SALES_DOM_FEED_KEY) || "{}") || {};
        nextFeedSnapshotSeq = Math.max(
            0,
            Number(s0.snapshotSeq || 0),
            Number(s0.livePhoneCallsMeta && s0.livePhoneCallsMeta.snapshotSeq || 0),
            Number(s0.larAgentsMeta && s0.larAgentsMeta.snapshotSeq || 0),
            Number(s0.recentCallsMeta && s0.recentCallsMeta.snapshotSeq || 0)
        );
    } catch (e) {}

    function evaluateFeedCompleteness(opts) {
        const o = opts && typeof opts === "object" ? opts : {};
        if (o.unavailable) return "UNAVAILABLE";
        if (o.stale) return "STALE";
        if (o.rowCapHit) return "TRUNCATED";
        if (o.pageGuardHit || o.nextPending || o.countMismatch) return "PARTIAL";
        if (!o.hasPaginationField) return "UNKNOWN";
        if (o.terminalNull === true && o.allPagesOk !== false) return "COMPLETE";
        return "UNKNOWN";
    }

    function persistSalesFeedPayload(patch, route) {
        const now = Date.now();
        const current = readStoredSalesFeed();
        const incoming = Object.assign({}, patch || {});
        const maxStoredSeq = Math.max(
            Number(current.snapshotSeq || 0),
            Number(current.livePhoneCallsMeta && current.livePhoneCallsMeta.snapshotSeq || 0),
            Number(current.larAgentsMeta && current.larAgentsMeta.snapshotSeq || 0),
            Number(current.recentCallsMeta && current.recentCallsMeta.snapshotSeq || 0)
        );
        if (nextFeedSnapshotSeq < maxStoredSeq) nextFeedSnapshotSeq = maxStoredSeq;
        const seq = Number(incoming.snapshotSeq) || (++nextFeedSnapshotSeq);
        incoming.snapshotSeq = seq;

        const isOutOfOrderSeq = (curMeta, incMeta, curSeq, incSeq) => {
            const curStarted = Number(curMeta && (curMeta.fetchStartedAt || curMeta.fetchCompletedAt) || 0);
            const incStarted = Number(incMeta && (incMeta.fetchStartedAt || incMeta.fetchCompletedAt) || 0);
            if (curStarted > 0 && incStarted > 0) {
                return incStarted < curStarted;
            }
            return Boolean(curSeq > 0 && incSeq < curSeq);
        };

        // API-over-DOM Precedence + Out-of-order & incomplete-overwrite protection for Live Phone Calls
        if (incoming.livePhoneCallsMeta && current.livePhoneCallsMeta) {
            const curSeq = Number(current.livePhoneCallsMeta.snapshotSeq || 0);
            const incSeq = Number(incoming.livePhoneCallsMeta.snapshotSeq || seq);
            const curFresh = Boolean(current.livePhoneCallsAt && (now - Number(current.livePhoneCallsAt)) < 60000);
            const curComplete = current.livePhoneCallsMeta.completeness === "COMPLETE";
            const curIsApi = current.livePhoneCallsMeta.source === "API_LIVEPHONECALLS" || current.livePhoneCallsSource === "API_LIVEPHONECALLS";
            const incIsDom = incoming.livePhoneCallsMeta.source === "LIVE_PHONE_CALLS_DOM";
            const incDegraded = incoming.livePhoneCallsMeta.completeness === "UNAVAILABLE" || incoming.livePhoneCallsMeta.completeness === "PARTIAL" || incoming.livePhoneCallsMeta.completeness === "TRUNCATED";
            if (curIsApi && incIsDom) {
                // Preserve newer API snapshot; store DOM as cross-check telemetry only
                incoming.domCrossCheckLiveCalls = { count: Array.isArray(incoming.livePhoneCalls) ? incoming.livePhoneCalls.length : 0, observedAt: incoming.livePhoneCallsAt || now, source: "LIVE_PHONE_CALLS_DOM" };
                delete incoming.livePhoneCalls;
                delete incoming.livePhoneCallsAt;
                delete incoming.livePhoneCallsMeta;
                delete incoming.livePhoneCallsSource;
            } else if (isOutOfOrderSeq(current.livePhoneCallsMeta, incoming.livePhoneCallsMeta, curSeq, incSeq) || (curFresh && curComplete && incDegraded && Array.isArray(current.livePhoneCalls))) {
                incoming.livePhoneCallsRejectedStale = (current.livePhoneCallsRejectedStale || 0) + 1;
                delete incoming.livePhoneCalls;
                delete incoming.livePhoneCallsAt;
                if (incDegraded && curComplete && curFresh) {
                    // Preserve fresh complete array while surfacing latest fetch warning in meta
                    incoming.livePhoneCallsMeta = Object.assign({}, incoming.livePhoneCallsMeta, { preservedFreshComplete: true });
                } else {
                    delete incoming.livePhoneCallsMeta;
                }
            }
        }

        // API-over-DOM Precedence + Out-of-order & incomplete-overwrite protection for Agent Statuses (larAgents)
        if (incoming.larAgentsMeta && current.larAgentsMeta) {
            const curSeq = Number(current.larAgentsMeta.snapshotSeq || 0);
            const incSeq = Number(incoming.larAgentsMeta.snapshotSeq || seq);
            const curFresh = Boolean(current.lastLarAt && (now - Number(current.lastLarAt)) < 60000);
            const curComplete = current.larAgentsMeta.completeness === "COMPLETE";
            const curIsApi = current.larAgentsMeta.source === "API_AGENTSTATUSES";
            const incIsDom = incoming.larAgentsMeta.source === "LIVE_AGENT_REPORT_DOM";
            const incDegraded = incoming.larAgentsMeta.completeness === "UNAVAILABLE" || incoming.larAgentsMeta.completeness === "PARTIAL" || incoming.larAgentsMeta.completeness === "TRUNCATED";
            if (curIsApi && incIsDom) {
                // Preserve newer API snapshot; store DOM as cross-check telemetry only
                incoming.domCrossCheckLar = { count: Array.isArray(incoming.larAgents) ? incoming.larAgents.length : 0, observedAt: incoming.lastLarAt || now, source: "LIVE_AGENT_REPORT_DOM" };
                delete incoming.larAgents;
                delete incoming.lastLarAt;
                delete incoming.larAgentsMeta;
            } else if (isOutOfOrderSeq(current.larAgentsMeta, incoming.larAgentsMeta, curSeq, incSeq) || (curFresh && curComplete && incDegraded && Array.isArray(current.larAgents) && current.larAgents.length > 0)) {
                incoming.larAgentsRejectedStale = (current.larAgentsRejectedStale || 0) + 1;
                delete incoming.larAgents;
                delete incoming.lastLarAt;
                if (incDegraded && curComplete && curFresh) {
                    incoming.larAgentsMeta = Object.assign({}, incoming.larAgentsMeta, { preservedFreshComplete: true });
                } else {
                    delete incoming.larAgentsMeta;
                }
            }
        }
        if (incoming.livePhoneCallsMeta && !incoming.livePhoneCallsMeta.preservedFreshComplete) {
            const minLpcSeq = Math.max(seq, maxStoredSeq + (incoming.livePhoneCalls ? 1 : 0));
            if (Number(incoming.livePhoneCallsMeta.snapshotSeq || 0) < minLpcSeq) {
                incoming.livePhoneCallsMeta = Object.assign({}, incoming.livePhoneCallsMeta, { snapshotSeq: minLpcSeq });
                if (incoming.snapshotSeq < minLpcSeq) incoming.snapshotSeq = minLpcSeq;
                if (nextFeedSnapshotSeq < minLpcSeq) nextFeedSnapshotSeq = minLpcSeq;
            }
        }
        if (incoming.larAgentsMeta && !incoming.larAgentsMeta.preservedFreshComplete) {
            const minLarSeq = Math.max(seq, maxStoredSeq + (incoming.larAgents ? 1 : 0));
            if (Number(incoming.larAgentsMeta.snapshotSeq || 0) < minLarSeq) {
                incoming.larAgentsMeta = Object.assign({}, incoming.larAgentsMeta, { snapshotSeq: minLarSeq });
                if (incoming.snapshotSeq < minLarSeq) incoming.snapshotSeq = minLarSeq;
                if (nextFeedSnapshotSeq < minLarSeq) nextFeedSnapshotSeq = minLarSeq;
            }
        }

        // Out-of-order & incomplete-overwrite protection for Recent Calls / API_CALLS_SALE
        if (incoming.recentCallsMeta && current.recentCallsMeta) {
            const curSeq = Number(current.recentCallsMeta.snapshotSeq || 0);
            const incSeq = Number(incoming.recentCallsMeta.snapshotSeq || seq);
            const curFresh = Boolean(current.lastRecentCallsAt && (now - Number(current.lastRecentCallsAt)) < 60000);
            const curComplete = current.recentCallsMeta.completeness === "COMPLETE";
            const incDegraded = incoming.recentCallsMeta.completeness === "UNAVAILABLE" || incoming.recentCallsMeta.completeness === "PARTIAL" || incoming.recentCallsMeta.completeness === "TRUNCATED";
            if (isOutOfOrderSeq(current.recentCallsMeta, incoming.recentCallsMeta, curSeq, incSeq) || (curFresh && curComplete && incDegraded && Array.isArray(current.recentCallsFiltered) && current.recentCallsFiltered.length > 0)) {
                incoming.recentCallsRejectedStale = (current.recentCallsRejectedStale || 0) + 1;
                delete incoming.recentCalls;
                delete incoming.recentCallsFiltered;
                delete incoming.apiSaleCalls;
                delete incoming.lastRecentCallsAt;
                if (incDegraded && curComplete && curFresh) {
                    incoming.recentCallsMeta = Object.assign({}, incoming.recentCallsMeta, { preservedFreshComplete: true });
                } else {
                    delete incoming.recentCallsMeta;
                }
            }
        }

        const compactCandidateRow = (c) => (!c || typeof c !== "object") ? c : {
            id: c.id,
            name: c.name,
            active: c.active,
            count: c.count,
            ignoreTimeZoneCount: c.ignoreTimeZoneCount,
            observedAt: c.observedAt,
            todayDials: c.todayDials,
            todayHuman: c.todayHuman,
            d7Dials: c.d7Dials,
            d7Human: c.d7Human,
            dials: c.dials,
            human: c.human,
            humanConnects: c.humanConnects,
            connectRate: c.connectRate,
            todayConnectRate: c.todayConnectRate,
            d7ConnectRate: c.d7ConnectRate,
            wilsonLcb: c.wilsonLcb,
            windowUsed: c.windowUsed,
            inventoryPaginationOk: c.inventoryPaginationOk
        };

        const compactFilterTelemetryMap = (byId, minimalMode) => {
            if (!byId || typeof byId !== "object") return {};
            const entries = Object.entries(byId)
                .filter(([, v]) => v && typeof v === "object")
                .sort((a, b) => Number(b[1].observedAt || 0) - Number(a[1].observedAt || 0))
                .slice(0, 12);
            const out = {};
            entries.forEach(([k, v], idx) => {
                out[k] = minimalMode ? {
                    campaignId: v.campaignId,
                    campaignName: v.campaignName,
                    filterId: v.filterId,
                    filterName: v.filterName,
                    filterCount: v.filterCount,
                    ignoreTimeZoneCount: v.ignoreTimeZoneCount,
                    isComplete: v.isComplete,
                    passesComplete: v.passesComplete,
                    passesPartial: Boolean(v.passesPartial),
                    dials: v.dials,
                    humanConnects: v.humanConnects,
                    machineConnects: v.machineConnects,
                    otherNoTalk: v.otherNoTalk !== undefined ? v.otherNoTalk : null,
                    unknownOutcomes: v.unknownOutcomes !== undefined ? v.unknownOutcomes : null,
                    connectedTotal: v.connectedTotal,
                    abandoned: v.abandoned,
                    observedAt: v.observedAt,
                    source: v.source
                } : {
                    campaignId: v.campaignId,
                    campaignName: v.campaignName,
                    filterId: v.filterId,
                    filterName: v.filterName,
                    filterCount: v.filterCount,
                    ignoreTimeZoneCount: v.ignoreTimeZoneCount,
                    isComplete: v.isComplete,
                    passesComplete: v.passesComplete,
                    passesPartial: Boolean(v.passesPartial),
                    dials: v.dials,
                    humanConnects: v.humanConnects,
                    machineConnects: v.machineConnects,
                    otherNoTalk: v.otherNoTalk !== undefined ? v.otherNoTalk : null,
                    unknownOutcomes: v.unknownOutcomes !== undefined ? v.unknownOutcomes : null,
                    connectedTotal: v.connectedTotal,
                    abandoned: v.abandoned,
                    outcomes: v.outcomes || null,
                    reconciliation: v.reconciliation || null,
                    passSegmentationMethod: v.passSegmentationMethod || null,
                    passes: Array.isArray(v.passes) ? v.passes.slice(0, 30) : [],
                    currentFilter7d: v.currentFilter7d || null,
                    nextBestFilters: (idx === 0 && Array.isArray(v.nextBestFilters)) ? v.nextBestFilters.slice(0, 20).map(compactCandidateRow) : [],
                    inventoryMeta: v.inventoryMeta || null,
                    cohortStats: v.cohortStats || null,
                    observedAt: v.observedAt,
                    source: v.source
                };
            });
            return out;
        };

        const compactSaleCallRecord = (c) => {
            if (!c || typeof c !== "object") return c;
            return {
                id: c.id, uuid: c.uuid, call_uuid: c.call_uuid,
                contact: c.contact, contact_id: c.contact_id, phone_number: c.phone_number,
                call_disposition: c.call_disposition, disposition: c.disposition, disposition_name: c.disposition_name,
                campaign: c.campaign, campaign_id: c.campaign_id, campaignName: c.campaignName,
                live_filter: c.live_filter, live_filter_id: c.live_filter_id, liveFilterId: c.liveFilterId,
                agent: c.agent, agent_name: c.agent_name, user: c.user,
                created: c.created, created_on: c.created_on, start: c.start, duration: c.duration,
                direction: c.direction, inbound: c.inbound, outbound: c.outbound,
                tags: c.tags, contactTags: c.contactTags, verified: c.verified
            };
        };

        const next = Object.assign({
            larAgents: [],
            recentCalls: [],
            goalsRows: [],
            opportunitiesRows: [],
            lastLarAt: null,
            lastRecentCallsAt: null,
            lastGoalsAt: null,
            lastOppsAt: null
        }, current, incoming);

        if (next.liveFilterApiByFilterId && typeof next.liveFilterApiByFilterId === "object") {
            next.liveFilterApiByFilterId = compactFilterTelemetryMap(next.liveFilterApiByFilterId, false);
        }
        if (next.liveFilterApiTelemetry && Array.isArray(next.liveFilterApiTelemetry.nextBestFilters)) {
            next.liveFilterApiTelemetry = Object.assign({}, next.liveFilterApiTelemetry, {
                nextBestFilters: next.liveFilterApiTelemetry.nextBestFilters.slice(0, 20).map(compactCandidateRow),
                passes: Array.isArray(next.liveFilterApiTelemetry.passes) ? next.liveFilterApiTelemetry.passes.slice(0, 20) : []
            });
        }
        if (Array.isArray(next.recentApiTransitions) && next.recentApiTransitions.length > 25) {
            next.recentApiTransitions = next.recentApiTransitions.slice(-25);
        }

        let chromePersisted = false;
        try {
            if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local) {
                chromePersisted = true;
                chrome.storage.local.set({ [SALES_DOM_FEED_KEY]: Object.assign({}, next, { updatedAt: now }) }, () => {
                    try {
                        if (!isExtCtxValid()) return;
                        if (chrome.runtime.lastError) {
                            const errTxt = String(chrome.runtime.lastError.message || "");
                            if (/invalidated/i.test(errTxt)) {
                                handleRuntimeDegradation("CONTEXT_INVALIDATED", errTxt);
                            } else if (window.CT && window.CT.recordDiagnostic) {
                                window.CT.recordDiagnostic("content:storage", "SALES_DOM_FEED_CHROME_WARN", "warning", errTxt);
                            }
                        }
                    } catch (_) {}
                });
            }
        } catch (e) {
            chromePersisted = false;
        }

        let localPersisted = false;
        let localTier = "FULL";
        let localError = null;
        const compactAgentRow = (a) => a && typeof a === "object" ? {
            id: a.id, agentId: a.agentId, agent_id: a.agent_id, user_id: a.user_id, app_user: a.app_user,
            appUserId: a.appUserId, uuid: a.uuid, extension: a.extension,
            name: a.name, agentName: a.agentName, full_name: a.full_name,
            agentStatus: a.agentStatus, agent_status: a.agent_status, agent_status_name: a.agent_status_name,
            agentStatusId: a.agentStatusId, statusReportingFlag: a.statusReportingFlag, reporting_flag: a.reporting_flag,
            state: a.state, status: a.status, current_state: a.current_state,
            loggedIn: a.loggedIn, logged_in: a.logged_in,
            campaign: a.campaign, campaignId: a.campaignId, hasExplicitCampaign: a.hasExplicitCampaign, campaignName: a.campaignName, campaign_id: a.campaign_id,
            activeTime: a.activeTime, campaignAvailableTime: a.campaignAvailableTime, loggedInSince: a.loggedInSince,
            ready: a.ready, readyState: a.readyState, webPhoneStatus: a.webPhoneStatus, phone: a.phone,
            liveCallsCount: a.liveCallsCount, liveCampaignCallsCount: a.liveCampaignCallsCount,
            liveQueueCallsCount: a.liveQueueCallsCount, liveInboundCallsCount: a.liveInboundCallsCount,
            webPhoneModifiedOn: a.webPhoneModifiedOn, statusModifiedOn: a.statusModifiedOn, statusModifiedOnIso: a.statusModifiedOnIso,
            callsToday: a.callsToday, observedAt: a.observedAt, source: a.source,
            agentStatusDuration: a.agentStatusDuration, statusDuration: a.statusDuration, duration: a.duration, durationSeconds: a.durationSeconds,
            last_state_change: a.last_state_change, updated_at: a.updated_at
        } : a;
        const compactLiveCallRow = (c) => c && typeof c === "object" ? {
            id: c.id, call_uuid: c.call_uuid, agent: c.agent, agent_id: c.agent_id,
            user_id: c.user_id, app_user: c.app_user, agent_name: c.agent_name, full_name: c.full_name,
            inbound: c.inbound, queue: c.queue, campaign: c.campaign, call_type: c.call_type,
            answered_on: c.answered_on, duration: c.duration, start: c.start, created: c.created
        } : c;

        const candidateTiers = [
            {
                name: "FULL",
                build: () => Object.assign({}, next, { updatedAt: now })
            },
            {
                name: "COMPACT_TIER_2",
                build: () => Object.assign({}, next, {
                    updatedAt: now,
                    recentCalls: Array.isArray(next.recentCalls) ? next.recentCalls.slice(0, 100) : [],
                    recentCallsFiltered: Array.isArray(next.recentCallsFiltered) ? next.recentCallsFiltered.slice(0, 120) : [],
                    apiSaleCalls: Array.isArray(next.apiSaleCalls) ? next.apiSaleCalls.slice(0, 500).map(compactSaleCallRecord) : undefined,
                    larAgents: Array.isArray(next.larAgents) ? next.larAgents.slice(0, 200).map(compactAgentRow) : [],
                    livePhoneCalls: Array.isArray(next.livePhoneCalls) ? next.livePhoneCalls.slice(0, 150).map(compactLiveCallRow) : [],
                    goalsRows: Array.isArray(next.goalsRows) ? next.goalsRows.slice(0, 50) : [],
                    opportunitiesRows: Array.isArray(next.opportunitiesRows) ? next.opportunitiesRows.slice(0, 50) : []
                })
            },
            {
                name: "COMPACT_TIER_3_MINIMAL",
                build: () => {
                    const minimal = Object.assign({}, next, {
                        updatedAt: now,
                        recentCalls: [],
                        recentCallsFiltered: [],
                        apiSaleCalls: Array.isArray(next.apiSaleCalls) ? next.apiSaleCalls.slice(0, 500).map(compactSaleCallRecord) : undefined,
                        larAgents: Array.isArray(next.larAgents) ? next.larAgents.slice(0, 150).map(compactAgentRow) : [],
                        livePhoneCalls: Array.isArray(next.livePhoneCalls) ? next.livePhoneCalls.slice(0, 100).map(compactLiveCallRow) : [],
                        goalsRows: [],
                        opportunitiesRows: [],
                        liveFilterApiByFilterId: compactFilterTelemetryMap(next.liveFilterApiByFilterId, true)
                    });
                    if (minimal.liveFilterApiTelemetry && typeof minimal.liveFilterApiTelemetry === "object") {
                        minimal.liveFilterApiTelemetry = Object.assign({}, minimal.liveFilterApiTelemetry, {
                            passes: [],
                            nextBestFilters: Array.isArray(minimal.liveFilterApiTelemetry.nextBestFilters) ? minimal.liveFilterApiTelemetry.nextBestFilters.slice(0, 5).map(compactCandidateRow) : []
                        });
                    }
                    return minimal;
                }
            }
        ];

        for (let tIdx = 0; tIdx < candidateTiers.length; tIdx++) {
            const tier = candidateTiers[tIdx];
            try {
                const payloadObj = tier.build();
                const serialized = JSON.stringify(payloadObj);
                if (tier.name === "FULL" && serialized.length > 900000) {
                    continue;
                }
                localStorage.setItem(SALES_DOM_FEED_KEY, serialized);
                localPersisted = true;
                localTier = tier.name;
                break;
            } catch (errTier) {
                localError = errTier;
            }
        }

        next.updatedAt = localPersisted || chromePersisted ? now : current.updatedAt || null;
        next._persistenceStatus = {
            ok: Boolean(localPersisted || chromePersisted),
            localStorage: localPersisted ? localTier : "FAILED",
            chromeStorage: chromePersisted ? "QUEUED" : "UNAVAILABLE",
            error: (!localPersisted && localError) ? (localError.message || String(localError)) : null,
            at: now
        };

        if (!localPersisted && !chromePersisted) {
            console.error("CT content.js failed to persist SALES_DOM_FEED_KEY across all tiers:", localError);
            return next;
        }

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

    let cachedTagsCatalogMap = null;
    let lastTagsCatalogAt = 0;

    async function enrichSaleContactTagsReadOnly(salesRows) {
        const now = Date.now();
        const uniqueCids = Array.from(new Set((Array.isArray(salesRows) ? salesRows : [])
            .map(r => r && r.contactId ? String(r.contactId).trim() : "")
            .filter(cid => /^\d+$/.test(cid))));
        const cache = readStoredContactTagsCache();
        if (!cache.items || typeof cache.items !== "object") cache.items = {};

        const isFreshVerified = (entry) => Boolean(entry && entry.tagsObserved && (now - Number(entry.observedAt || 0)) <= 10 * 60 * 1000);
        const missingCids = uniqueCids.filter(cid => !isFreshVerified(cache.items[cid]));
        let tagsCatalogStatus = cachedTagsCatalogMap && (now - lastTagsCatalogAt) < 15 * 60 * 1000 ? "COMPLETE" : "UNKNOWN";
        let tagsCatalogPages = 0;
        let tagsCatalogLoop = false;
        let tagsCatalogError = null;
        let failedContactCount = 0;
        let queuedRemaining = 0;

        if (missingCids.length > 0) {
            if (!cachedTagsCatalogMap || (now - lastTagsCatalogAt) >= 15 * 60 * 1000) {
                try {
                    const tMap = {};
                    let tagsUrl = "https://east-2.calltools.io/api/tags/?page_size=max";
                    const visitedTagsUrls = new Set();
                    let nextUrlMalformed = false;
                    let pageFailed = false;
                    const MAX_SAFE_PAGES = 200;
                    while (tagsUrl && tagsCatalogPages < MAX_SAFE_PAGES) {
                        if (visitedTagsUrls.has(tagsUrl)) {
                            tagsCatalogLoop = true;
                            break;
                        }
                        visitedTagsUrls.add(tagsUrl);
                        tagsCatalogPages += 1;
                        const tagsResp = await readOnlyJsonGet(tagsUrl);
                        if (!tagsResp || typeof tagsResp !== "object" || (!Array.isArray(tagsResp.results) && !Array.isArray(tagsResp))) {
                            pageFailed = true;
                            tagsCatalogError = "Malformed /api/tags/ response on page " + tagsCatalogPages;
                            break;
                        }
                        const tList = unwrapApiList(tagsResp);
                        tList.forEach(t => {
                            if (t && t.id !== undefined && t.name) tMap[String(t.id)] = String(t.name).trim();
                        });
                        const rawNext = (tagsResp && typeof tagsResp.next === "string" && tagsResp.next.trim()) ? tagsResp.next.trim() : null;
                        if (!rawNext) {
                            tagsUrl = null;
                        } else {
                            let resolvedNext = null;
                            try {
                                const parsed = new URL(rawNext, "https://east-2.calltools.io");
                                if (parsed.origin === "https://east-2.calltools.io") resolvedNext = parsed.href;
                                else nextUrlMalformed = true;
                            } catch (_) {
                                nextUrlMalformed = true;
                            }
                            if (nextUrlMalformed) {
                                tagsCatalogError = "Invalid /api/tags/ next URL";
                                break;
                            }
                            tagsUrl = resolvedNext;
                        }
                    }
                    const hitSafetyCeiling = Boolean(tagsUrl && tagsCatalogPages >= MAX_SAFE_PAGES);
                    if (Object.keys(tMap).length > 0) {
                        cachedTagsCatalogMap = Object.assign({}, cachedTagsCatalogMap || {}, tMap);
                    }
                    if (!pageFailed && !tagsCatalogLoop && !nextUrlMalformed && !hitSafetyCeiling) {
                        tagsCatalogStatus = "COMPLETE";
                        lastTagsCatalogAt = Date.now();
                    } else if (pageFailed || nextUrlMalformed) {
                        tagsCatalogStatus = "FAILED";
                    } else {
                        tagsCatalogStatus = "INCOMPLETE";
                    }
                } catch (eTags) {
                    tagsCatalogStatus = "FAILED";
                    tagsCatalogError = String(eTags && eTags.message ? eTags.message : "Tags catalog fetch failed");
                }
            }
            let updatedAny = false;
            const BATCH_LIMIT = 500;
            const batchTargets = missingCids.slice(0, BATCH_LIMIT);
            queuedRemaining = Math.max(0, missingCids.length - batchTargets.length);
            for (let i = 0; i < batchTargets.length; i += 5) {
                const slice = batchTargets.slice(i, i + 5);
                await Promise.all(slice.map(async (cid) => {
                    try {
                        const cObj = await readOnlyJsonGet("https://east-2.calltools.io/api/contacts/" + encodeURIComponent(cid) + "/");
                        if (!cObj || typeof cObj !== "object" || Array.isArray(cObj)) {
                            failedContactCount += 1;
                            return;
                        }
                        const rawTagArr = Array.isArray(cObj.tags) ? cObj.tags
                            : (Array.isArray(cObj.tag_names) ? cObj.tag_names
                            : (Array.isArray(cObj.contact_tags) ? cObj.contact_tags : []));
                        const resolvedTags = rawTagArr.map(t => {
                            if (t && typeof t === "object") return String(t.name || t.label || (cachedTagsCatalogMap && cachedTagsCatalogMap[String(t.tag || t.id)]) || "").trim();
                            const s = String(t || "").trim();
                            return (cachedTagsCatalogMap && cachedTagsCatalogMap[s]) ? cachedTagsCatalogMap[s] : s;
                        }).filter(Boolean);
                        const tsNow = Date.now();
                        const rawPhone = cObj.phone_number || cObj.home_phone_number || cObj.mobile_phone_number || cObj.work_phone_number || cObj.phone || "";
                        const digitsPhone = String(rawPhone || "").replace(/\D+/g, "");
                        const normPhone = digitsPhone.length === 11 && digitsPhone.startsWith("1")
                            ? digitsPhone.slice(1)
                            : (digitsPhone.length >= 10 ? digitsPhone.slice(-10) : digitsPhone);
                        const fullName = [cObj.first_name, cObj.last_name].filter(Boolean).join(" ").trim() || (cObj.full_name ? String(cObj.full_name).trim() : null);
                        const prevEntry = (cache.items && cache.items[cid] && typeof cache.items[cid] === "object") ? cache.items[cid] : {};
                        const hasCrmInfo = Boolean(fullName || cObj.email || normPhone || resolvedTags.length > 0 || cObj.custom_fields || prevEntry.hasExistingCustomerInfo);
                        cache.items[cid] = {
                            dialer: EDITION,
                            contactId: cid,
                            tagsObserved: true,
                            tags: resolvedTags,
                            listIdField: cObj.lead_list_name || cObj.list_name || prevEntry.listIdField || null,
                            customerName: fullName || prevEntry.customerName || null,
                            customerEmail: (cObj.email ? String(cObj.email).trim() : null) || prevEntry.customerEmail || null,
                            customerPhoneNormalized: normPhone || prevEntry.customerPhoneNormalized || null,
                            hasExistingCustomerInfo: hasCrmInfo,
                            lookupStatus: "VERIFIED",
                            source: "API_CONTACT_TAGS",
                            observedAt: tsNow,
                            validationStatus: "VERIFIED"
                        };
                        updatedAny = true;
                    } catch (_) {
                        failedContactCount += 1;
                        if (cache.items && cache.items[cid] && typeof cache.items[cid] === "object") {
                            cache.items[cid].lookupStatus = "LOOKUP_FAILED";
                        }
                    }
                }));
            }
            if (updatedAny) {
                cache.dialer = EDITION;
                cache.version = 1;
                cache.updatedAt = Date.now();
                try { localStorage.setItem(CONTACT_TAGS_CACHE_KEY, JSON.stringify(cache)); } catch (_) {}
                if (typeof safeExtStorageSet === "function") {
                    safeExtStorageSet({ [CONTACT_TAGS_CACHE_KEY]: cache }, "contact_tags_updated");
                } else if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local) {
                    chrome.storage.local.set({ [CONTACT_TAGS_CACHE_KEY]: cache }, function () { void (chrome.runtime && chrome.runtime.lastError); });
                }
                try {
                    window.dispatchEvent(new CustomEvent("CT_EAST_2_CONTACT_TAGS_UPDATED", { detail: { updatedAt: cache.updatedAt, total: Object.keys(cache.items).length } }));
                } catch (_) {}
            }
        } else if (uniqueCids.length > 0) {
            // All current-day sale contacts are already verified-fresh in cache; record verification check without faking missing contacts
            cache.dialer = EDITION;
            cache.version = 1;
            cache.lastCheckedAt = now;
            cache.updatedAt = now;
            try { localStorage.setItem(CONTACT_TAGS_CACHE_KEY, JSON.stringify(cache)); } catch (_) {}
            if (typeof safeExtStorageSet === "function") {
                safeExtStorageSet({ [CONTACT_TAGS_CACHE_KEY]: cache }, "contact_tags_verified");
            } else if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local) {
                chrome.storage.local.set({ [CONTACT_TAGS_CACHE_KEY]: cache }, function () { void (chrome.runtime && chrome.runtime.lastError); });
            }
        }

        const enrichedCount = uniqueCids.filter(cid => Boolean(cache.items[cid] && cache.items[cid].tagsObserved)).length;
        const missingCount = Math.max(0, uniqueCids.length - enrichedCount);
        const allContactsEnriched = uniqueCids.length === 0 || (enrichedCount === uniqueCids.length && queuedRemaining === 0);
        const catalogHealthy = tagsCatalogStatus === "COMPLETE" || tagsCatalogStatus === "UNKNOWN";
        const overallStatus = (failedContactCount > 0 || tagsCatalogStatus === "FAILED")
            ? "FAILED"
            : ((allContactsEnriched && catalogHealthy && !tagsCatalogLoop) ? "COMPLETE" : "INCOMPLETE");
        return {
            totalSaleContacts: uniqueCids.length,
            enrichedContacts: enrichedCount,
            missingContacts: missingCount,
            queuedRemaining: queuedRemaining,
            failedContacts: failedContactCount,
            tagsCatalogStatus: tagsCatalogStatus,
            tagsCatalogPages: tagsCatalogPages,
            tagsCatalogLoop: tagsCatalogLoop,
            tagsCatalogError: tagsCatalogError,
            status: overallStatus,
            isComplete: overallStatus === "COMPLETE",
            observedAt: Date.now()
        };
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
        safeExtStorageSet({ [CONTACT_TAGS_CACHE_KEY]: cache }, "contact_tags_dom");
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
                larObservedFromBg: isBackgroundSalesFrame(),
                larAgentsMeta: {
                    source: "LIVE_AGENT_REPORT_DOM",
                    fetchStartedAt: now,
                    fetchCompletedAt: now,
                    retainedCount: Math.min(rows.length, 300),
                    rawCount: rows.length,
                    rowCapHit: rows.length > 300,
                    completeness: rows.length > 300 ? "TRUNCATED" : "UNKNOWN"
                }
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
                livePhoneCallsSource: "LIVE_PHONE_CALLS_DOM",
                livePhoneCallsMeta: {
                    source: "LIVE_PHONE_CALLS_DOM",
                    fetchStartedAt: now,
                    fetchCompletedAt: now,
                    retainedCount: Math.min(calls.length, 250),
                    rawCount: calls.length,
                    rowCapHit: calls.length > 250,
                    completeness: calls.length > 250 ? "TRUNCATED" : "UNKNOWN"
                }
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

    const LIVE_CALLS_API_INTERVAL_MS = 6000;
    const API_REQUEST_TIMEOUT_MS = 20000;
    let supportingDomainsPromise = null;
    let lastForcedStatusCatalogRetryAt = 0;
    const OPERATIONAL_API_INTERVAL_MS = 15000;
    const LIVE_FILTERS_API_INTERVAL_MS = 30000;
    const USERS_MINIMAL_API_INTERVAL_MS = 60000;
    const METADATA_API_INTERVAL_MS = 180000;
    const CALLS_SALE_API_INTERVAL_MS = 45000;
    let lastLiveCallsApiAt = 0;
    let lastUsersApiAt = 0;
    let lastMetadataApiAt = 0;
    let lastOperationalApiAt = 0;
    let lastLiveFiltersApiAt = 0;
    let lastCallsSaleApiAt = 0;
    let liveCallsApiInFlight = false;
    let cachedUsersMap = null;
    let cachedStatusesMap = null;
    let cachedSaleDispositionIds = null;
    let cachedCampaignsMap = null;
    let cachedFiltersMap = null;
    let cachedLiveFiltersCatalog = null;
    let cachedQueuesMap = null;
    let apiWorkforceAuthBackoffUntil = 0;
    let apiWorkforceBlockedTokenSig = "";
    let apiWorkforceConfirmedOk = false;
    let apiGlobalNoTokenBackoffUntil = 0;
    let globalCallsRateLimitUntil = 0;
    let calls429Consecutive = 0;
    let callsSuccessStreak = 0;
    let callsThrottleChain = Promise.resolve();
    let lastCallsDispatchAt = 0;
    let tokenRefreshWaitPromise = null;
    const CALLS_MIN_GAP_MS = 600;
    const cachedNbTodayByFilter = Object.create(null);
    const rejectedTokensUntil = new Map();

    async function runSerializedCallsRequest(taskFn, gapMs) {
        const myTurn = callsThrottleChain.then(async function () {
            const effectiveGap = Number.isFinite(gapMs) ? gapMs : CALLS_MIN_GAP_MS;
            if (effectiveGap > 0) {
                const nowT = Date.now();
                const waitMs = Math.max(0, lastCallsDispatchAt + effectiveGap - nowT);
                if (waitMs > 0) await new Promise(function (r) { setTimeout(r, waitMs); });
            }
            try {
                return await taskFn();
            } finally {
                lastCallsDispatchAt = Date.now();
            }
        });
        callsThrottleChain = myTurn.then(function () {}, function () {});
        return myTurn;
    }

    async function waitForFreshSessionToken(failedTok, ctrlSignal) {
        if (failedTok) rejectedTokensUntil.set(failedTok, Date.now() + 60000);
        if (tokenRefreshWaitPromise) return tokenRefreshWaitPromise;
        tokenRefreshWaitPromise = (async function () {
            const failedSig = computeSessionTokenSig(failedTok);
            try {
                if (typeof window !== "undefined" && typeof window.postMessage === "function") {
                    window.postMessage({ type: "CT_EAST_2_SYNC_TOKEN_ONLY", rejectedTokenSig: failedSig }, window.location.origin || "https://east-2.calltools.io");
                }
            } catch (_) {}
            for (let step = 0; step < 10; step++) {
                if (ctrlSignal && ctrlSignal.aborted) break;
                await new Promise(function (r) { setTimeout(r, 150); });
                const cand = getCurrentSessionToken();
                if (cand && cand !== failedTok) return cand;
            }
            return "";
        })();
        try {
            return await tokenRefreshWaitPromise;
        } finally {
            tokenRefreshWaitPromise = null;
        }
    }

    function getCurrentSessionToken() {
        try {
            const isRejectedJwt = (t) => Boolean(t && rejectedTokensUntil.has(t) && rejectedTokensUntil.get(t) > Date.now());
            const ngTok = (typeof document !== "undefined" && document.documentElement)
                ? (document.documentElement.getAttribute("data-ct-east2-ng-token") || "")
                : "";
            if (ngTok && ngTok.startsWith("eyJ") && !isJwtExpired(ngTok)) { if (!isRejectedJwt(ngTok)) return ngTok; }
            const ssTok = window.sessionStorage ? (window.sessionStorage.getItem("access_token") || "") : "";
            if (ssTok && ssTok.startsWith("eyJ") && !isJwtExpired(ssTok) && !isRejectedJwt(ssTok)) return ssTok;
            const lsTok = window.localStorage ? (window.localStorage.getItem("access_token") || window.localStorage.getItem("token") || "") : "";
            if (lsTok && lsTok.startsWith("eyJ") && !isJwtExpired(lsTok) && !isRejectedJwt(lsTok)) return lsTok;
            return "";
        } catch (e) {
            return "";
        }
    }

    function computeSessionTokenSig(t) {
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

    function getCurrentSessionTokenSig() {
        return computeSessionTokenSig(getCurrentSessionToken());
    }

    function isJwtExpired(tok) {
        if (!tok || typeof tok !== "string" || tok.split(".").length < 3) return true;
        try {
            const payload = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
            if (!payload) return true;
            if (payload.token_type && String(payload.token_type).toLowerCase() !== "access") return true;
            return Boolean(payload.exp && (payload.exp * 1000) <= (Date.now() + 5000));
        } catch (e) {
            return true;
        }
    }

    function isAppRootEmpty() {
        if (typeof document === "undefined") return false;
        if (document.readyState && document.readyState === "loading") return true;
        const appRoot = document.querySelector("app-root");
        if (!appRoot || String(appRoot.innerHTML || "").trim().length < 50) return true;
        return false;
    }

    function isAppBootstrapping() {
        if (isAppRootEmpty()) return true;
        const appRoot = document.querySelector("app-root");
        const spinner = appRoot ? appRoot.querySelector("mat-spinner, mat-progress-bar, [role='progressbar']") : null;
        if (spinner) return true;
        return false;
    }

    async function readOnlyJsonGet(url, timeoutMs) {
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") {
            throw new Error("CT.readOnlyRequest unavailable");
        }
        const isCallsEndpoint = url.includes("/api/calls/");
        const authStartAt = Date.now();
        const shortPath = (() => { try { return new URL(url).pathname; } catch (_) { return String(url || "").split("?")[0]; } })();
        if (isCallsEndpoint && globalCallsRateLimitUntil > authStartAt) {
            const remSec = Math.max(1, Math.ceil((globalCallsRateLimitUntil - authStartAt) / 1000));
            const errRl = new Error("HTTP 429 (CallTools /api/calls/ rate-limit cooldown " + remSec + "s) for " + shortPath);
            errRl.httpStatus = 429;
            errRl.errorCategory = "RATE_LIMIT";
            throw errRl;
        }
        const effTimeout = Number(timeoutMs || API_REQUEST_TIMEOUT_MS);
        const ctrl = typeof AbortController === "function" ? new AbortController() : null;
        let tok = getCurrentSessionToken();
        if (tok) {
            apiGlobalNoTokenBackoffUntil = 0;
        } else if (apiGlobalNoTokenBackoffUntil > authStartAt) {
            const errNoTok = new Error("HTTP 401 (Session token unavailable; awaiting CallTools token refresh) for " + url);
            errNoTok.httpStatus = 401;
            errNoTok.errorCategory = "AUTH";
            throw errNoTok;
        } else if (typeof document !== "undefined" && typeof document.querySelector === "function" && document.querySelector("app-root") && window.localStorage && (window.localStorage.getItem("refresh_token") || window.sessionStorage && window.sessionStorage.getItem("refresh_token"))) {
            await waitForFreshSessionToken("", ctrl ? ctrl.signal : null);
            tok = getCurrentSessionToken();
        }
        const isRealChromeBrowser = Boolean(typeof navigator !== "undefined" && /Chrome\//.test(String(navigator.userAgent || "")));
        const executeHttpGet = async function () {
            if (isCallsEndpoint && globalCallsRateLimitUntil > Date.now()) {
                const remSecPost = Math.max(1, Math.ceil((globalCallsRateLimitUntil - Date.now()) / 1000));
                const errRlPost = new Error("HTTP 429 (CallTools /api/calls/ rate-limit cooldown " + remSecPost + "s) for " + shortPath);
                errRlPost.httpStatus = 429;
                errRlPost.errorCategory = "RATE_LIMIT";
                throw errRlPost;
            }
            const tokNow = getCurrentSessionToken() || tok;
            const hdrs = { Accept: "application/json" };
            if (tokNow) hdrs["Authorization"] = "Bearer " + tokNow;
            const timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, effTimeout) : null;
            let resp;
            try {
                const reqOpts = { method: "GET", headers: hdrs, credentials: "same-origin" };
                if (ctrl) reqOpts.signal = ctrl.signal;
                resp = await window.CT.readOnlyRequest(url, reqOpts);
                if (resp && (resp.status === 401 || resp.status === 403)) {
                    await waitForFreshSessionToken(tokNow, ctrl ? ctrl.signal : null);
                    const refreshedTok = getCurrentSessionToken();
                    if (refreshedTok && refreshedTok !== tokNow) {
                        const retryHdrs = { Accept: "application/json", Authorization: "Bearer " + refreshedTok };
                        const retryOpts = { method: "GET", headers: retryHdrs, credentials: "same-origin" };
                        if (ctrl) retryOpts.signal = ctrl.signal;
                        resp = await window.CT.readOnlyRequest(url, retryOpts);
                        if (resp && (resp.status === 401 || resp.status === 403)) {
                            await waitForFreshSessionToken(refreshedTok, ctrl ? ctrl.signal : null);
                            const secondTok = getCurrentSessionToken();
                            if (secondTok && secondTok !== refreshedTok && secondTok !== tokNow) {
                                const retryOpts2 = { method: "GET", headers: { Accept: "application/json", Authorization: "Bearer " + secondTok }, credentials: "same-origin" };
                                if (ctrl) retryOpts2.signal = ctrl.signal;
                                resp = await window.CT.readOnlyRequest(url, retryOpts2);
                            }
                        }
                    }
                }
            } catch (fetchErr) {
                if (timer) clearTimeout(timer);
                const isAbort = Boolean(fetchErr && (fetchErr.name === "AbortError" || String(fetchErr.message || "").toLowerCase().includes("abort")));
                const err = new Error(isAbort ? ("TIMEOUT after " + effTimeout + "ms for " + url) : String(fetchErr && fetchErr.message ? fetchErr.message : "Network error"));
                err.httpStatus = null;
                err.errorCategory = isAbort ? "TIMEOUT" : "NETWORK_ERROR";
                throw err;
            }
            if (timer) clearTimeout(timer);
            return resp;
        };
        const resp = (isCallsEndpoint && typeof runSerializedCallsRequest === "function")
            ? await runSerializedCallsRequest(executeHttpGet, isRealChromeBrowser ? CALLS_MIN_GAP_MS : (calls429Consecutive > 0 ? 50 : 0))
            : await executeHttpGet();
        if (!resp || !resp.ok) {
            const st = resp ? Number(resp.status) : 0;
            if (st === 429) {
                calls429Consecutive += 1;
                callsSuccessStreak = 0;
                let retryAfterMs = Math.min(180000, 30000 * Math.pow(2, Math.min(3, calls429Consecutive - 1)));
                try {
                    const raRaw = resp.headers && typeof resp.headers.get === "function" ? resp.headers.get("Retry-After") : null;
                    if (raRaw) {
                        const raNum = Number(raRaw);
                        if (Number.isFinite(raNum) && raNum > 0) retryAfterMs = Math.min(180000, Math.max(20000, Math.round(raNum * 1000)));
                        else {
                            const raDate = Date.parse(raRaw);
                            if (Number.isFinite(raDate) && raDate > Date.now()) retryAfterMs = Math.min(180000, Math.max(20000, raDate - Date.now()));
                        }
                    }
                } catch (_) {}
                globalCallsRateLimitUntil = Math.max(globalCallsRateLimitUntil, Date.now() + retryAfterMs);
                const err429 = new Error("HTTP 429 for " + shortPath + " (cooldown " + Math.round(retryAfterMs / 1000) + "s)");
                err429.httpStatus = 429;
                err429.errorCategory = "RATE_LIMIT";
                throw err429;
            }
            if (st === 401 || st === 403) {
                apiWorkforceConfirmedOk = false;
                // Only back off briefly and prevent uncoordinated retry floods when no new token is available
                if (!tok && st === 401) {
                    apiGlobalNoTokenBackoffUntil = Date.now() + 12000;
                } else if (st === 401) {
                    apiGlobalNoTokenBackoffUntil = Date.now() + 8000;
                }
                if (url.includes("/api/agentstatuses") || url.includes("/api/livephonecalls")) {
                    apiWorkforceAuthBackoffUntil = Date.now() + 5000;
                    apiWorkforceBlockedTokenSig = getCurrentSessionTokenSig();
                }
            }
            const err = new Error("HTTP " + (resp ? resp.status : "NO_RESPONSE") + " for " + url);
            err.httpStatus = st || null;
            err.errorCategory = (st === 401 || st === 403) ? "AUTH" : ((st === 400 || st === 404) ? "UNSUPPORTED_PARAM" : (st >= 500 ? "SERVER_ERROR" : "NETWORK_ERROR"));
            throw err;
        }
        apiWorkforceConfirmedOk = true;
        apiWorkforceAuthBackoffUntil = 0;
        apiGlobalNoTokenBackoffUntil = 0;
        if (isCallsEndpoint) {
            callsSuccessStreak += 1;
            if (callsSuccessStreak >= 3 && calls429Consecutive > 0) {
                calls429Consecutive = Math.max(0, calls429Consecutive - 1);
            }
        }
        const parseStartAt = Date.now();
        const json = await resp.json();
        const parseMs = Math.max(0, Date.now() - parseStartAt);
        if (json && typeof json === "object" && !Array.isArray(json)) {
            try {
                Object.defineProperty(json, "__ctTiming", {
                    value: { authPrepDurationMs: authPrepMs, httpDurationMs: httpMs, parseDurationMs: parseMs, httpStatus: Number(resp.status || 200) },
                    enumerable: false, configurable: true
                });
            } catch (_) {}
        }
        return json;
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
        const nameToUsers = {};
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
            if (fullName) {
                const nk = fullName.replace(/\s+/g, " ").toLowerCase();
                if (!nameToUsers[nk]) nameToUsers[nk] = [];
                nameToUsers[nk].push(entry);
            }
        });
        map.__byName = nameToUsers;
        return map;
    }

    function attachFlagsToStatusesMap(map, flags) {
        const out = (map && typeof map === "object") ? Object.assign({}, map) : {};
        const cleanFlags = (flags && typeof flags === "object") ? Object.assign({}, flags) : {};
        try { Object.defineProperty(out, "__flags", { value: cleanFlags, enumerable: false, configurable: true }); } catch (_) { out.__flags = cleanFlags; }
        return out;
    }

    function readPersistentStatusesCache() {
        try {
            if (typeof localStorage !== "undefined") {
                const raw = localStorage.getItem(STATUSES_CACHE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && parsed.statusesMap && typeof parsed.statusesMap === "object" && Object.keys(parsed.statusesMap).length > 0) {
                        return attachFlagsToStatusesMap(parsed.statusesMap, parsed.statusFlags || {});
                    }
                }
            }
        } catch (err) {
            console.warn("CT content.js failed to read STATUSES_CACHE_KEY:", err && err.message ? err.message : err);
        }
        try {
            const storedFeed = readStoredSalesFeed();
            if (storedFeed && storedFeed.statusesMap && typeof storedFeed.statusesMap === "object" && Object.keys(storedFeed.statusesMap).length > 0) {
                return attachFlagsToStatusesMap(storedFeed.statusesMap, storedFeed.statusFlags || storedFeed.statusesMap.__flags || {});
            }
        } catch (err) {
            console.warn("CT content.js failed to read statusesMap fallback:", err && err.message ? err.message : err);
        }
        return null;
    }

    function persistStatusesCatalog(map) {
        if (!map || typeof map !== "object" || Object.keys(map).length === 0) return;
        const payload = {
            statusesMap: Object.assign({}, map),
            statusFlags: (map.__flags && typeof map.__flags === "object") ? Object.assign({}, map.__flags) : {},
            updatedAt: Date.now()
        };
        if (typeof safeExtStorageSet === "function") {
            safeExtStorageSet({ [STATUSES_CACHE_KEY]: payload }, "statuses_catalog");
        } else if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local && chrome.runtime && chrome.runtime.id) {
            try { chrome.storage.local.set({ [STATUSES_CACHE_KEY]: payload }, function () { void (chrome.runtime && chrome.runtime.lastError); }); } catch (_) {}
        }
        try {
            if (typeof localStorage !== "undefined") {
                localStorage.setItem(STATUSES_CACHE_KEY, JSON.stringify(payload));
            }
        } catch (err) {
            console.warn("CT content.js failed to persist STATUSES_CACHE_KEY:", err && err.message ? err.message : err);
        }
    }

    function buildStatusesMap(statusList) {
        const map = {};
        const flags = {};
        if (!Array.isArray(statusList)) return attachFlagsToStatusesMap(map, flags);
        statusList.forEach(function (s) {
            if (!s || s.id === undefined || s.id === null) return;
            const idStr = String(s.id).trim();
            if (!idStr) return;
            const name = String(s.name || s.label || "").trim();
            if (name) map[idStr] = name;
            if (s.reporting_flag !== undefined && s.reporting_flag !== null && String(s.reporting_flag).trim()) {
                flags[idStr] = String(s.reporting_flag).trim();
            }
        });
        return attachFlagsToStatusesMap(map, flags);
    }

    function resolveAgentStatusLabel(rawStatusVal, statusesMap) {
        if (rawStatusVal === null || rawStatusVal === undefined || rawStatusVal === "") return null;
        const effMap = (statusesMap && Object.keys(statusesMap).length > 0) ? statusesMap : (cachedStatusesMap || readPersistentStatusesCache());
        if (typeof rawStatusVal === "object") {
            const directObjName = String(rawStatusVal.name || rawStatusVal.label || "").trim();
            if (directObjName) return directObjName;
            if (rawStatusVal.id !== undefined && rawStatusVal.id !== null) {
                const objId = String(rawStatusVal.id).trim();
                return (effMap && effMap[objId]) ? effMap[objId] : null;
            }
            return null;
        }
        const str = String(rawStatusVal).trim();
        if (!str) return null;
        if (/^[0-9]+$/.test(str)) {
            return (effMap && effMap[str]) ? effMap[str] : null;
        }
        return str;
    }

    function normalizeApiAgentStatusRow(row, usersMap, statusesMap, now) {
        if (!row || typeof row !== "object") return null;
        const uuid = String(row.app_user || "").trim().toLowerCase();
        const userMeta = (uuid && usersMap && usersMap[uuid]) ? usersMap[uuid] : null;
        const agentName = String(row.full_name || row.agent_name || (userMeta && userMeta.fullName) || "").trim();
        if (!agentName && !uuid && !row.id) return null;
        const effectiveStatusesMap = (statusesMap && Object.keys(statusesMap).length > 0) ? statusesMap : (cachedStatusesMap || readPersistentStatusesCache());
        const rawAgSt = row.agent_status;
        const agentStatusId = (rawAgSt && typeof rawAgSt === "object" && rawAgSt.id !== undefined && rawAgSt.id !== null)
            ? String(rawAgSt.id).trim()
            : ((typeof rawAgSt === "number" || /^[0-9]+$/.test(String(rawAgSt || "").trim()))
                ? String(rawAgSt).trim()
                : (row.agent_status_id !== undefined && row.agent_status_id !== null ? String(row.agent_status_id).trim() : null));
        const directStatusName = row.agent_status_name
            ? String(row.agent_status_name).trim()
            : ((rawAgSt && typeof rawAgSt === "object" && (rawAgSt.name || rawAgSt.label)) ? String(rawAgSt.name || rawAgSt.label).trim() : null);
        const statusLabel = directStatusName || resolveAgentStatusLabel(rawAgSt, effectiveStatusesMap);
        const rawDirectFlag = row.agent_status_reporting_flag || row.status_reporting_flag || row.reporting_flag || (rawAgSt && typeof rawAgSt === "object" ? rawAgSt.reporting_flag : null);
        const statusReportingFlag = rawDirectFlag
            ? String(rawDirectFlag).trim()
            : ((agentStatusId && effectiveStatusesMap && effectiveStatusesMap.__flags && effectiveStatusesMap.__flags[agentStatusId]) ? effectiveStatusesMap.__flags[agentStatusId] : null);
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
            campaignId: row.campaign !== undefined && row.campaign !== null ? String(row.campaign) : null,
            hasExplicitCampaign: Object.prototype.hasOwnProperty.call(row, "campaign") || Object.prototype.hasOwnProperty.call(row, "campaign_name"),
            campaignName: row.campaign_name ? String(row.campaign_name) : null,
            activeTime: row.active_time !== undefined && row.active_time !== null && !isNaN(Number(row.active_time)) ? Number(row.active_time) : null,
            campaignAvailableTime: row.campaign_available_time !== undefined && row.campaign_available_time !== null && !isNaN(Number(row.campaign_available_time)) ? Number(row.campaign_available_time) : null,
            loggedInSince: row.logged_in_since ? String(row.logged_in_since) : null,
            currentContact: row.current_contact ? String(row.current_contact) : null,
            agentStatus: statusLabel,
            agentStatusId: agentStatusId,
            statusReportingFlag: statusReportingFlag,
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

    const apiDomainRegistry = Object.create(null);

    function ensureApiDomainEntry(domainKey, endpoint, cadenceMs) {
        if (!apiDomainRegistry[domainKey]) {
            apiDomainRegistry[domainKey] = {
                domain: domainKey,
                transport: "REST_API_POLL",
                endpoint: endpoint || "",
                cadenceMs: Number(cadenceMs || 15000),
                inFlight: false,
                lastAttemptAt: null,
                lastSuccessAt: null,
                lastObservedAt: null,
                lastLatencyMs: null,
                avgLatencyMs: null,
                requestCount: 0,
                errorCount: 0,
                consecutiveErrors: 0,
                backoffUntil: 0,
                completeness: "UNKNOWN",
                availabilityStatus: "UNKNOWN",
                errorStatus: "NONE",
                httpStatus: null,
                rowsReceived: null,
                countDeclared: null,
                pagesFetched: null,
                lastError: null
            };
        }
        return apiDomainRegistry[domainKey];
    }

    async function acquireDomainFeed(domainKey, endpoint, cadenceMs, forceNow, fetcher) {
        const entry = ensureApiDomainEntry(domainKey, endpoint, cadenceMs);
        const now = Date.now();
        if (entry.inFlight) return { status: "skipped_in_flight", domain: domainKey };
        if (!forceNow && entry.backoffUntil && now < entry.backoffUntil) {
            return { status: "skipped_backoff", domain: domainKey, backoffUntil: entry.backoffUntil };
        }
        if (!forceNow && entry.lastAttemptAt && (now - entry.lastAttemptAt) < entry.cadenceMs) {
            return { status: "skipped_cadence", domain: domainKey };
        }
        entry.inFlight = true;
        entry.lastAttemptAt = now;
        entry.requestCount += 1;
        const startedAt = Date.now();
        try {
            const value = await fetcher();
            const completedAt = Date.now();
            const latencyMs = Math.max(0, completedAt - startedAt);
            entry.lastSuccessAt = completedAt;
            entry.lastObservedAt = completedAt;
            entry.lastLatencyMs = latencyMs;
            entry.avgLatencyMs = entry.avgLatencyMs === null ? latencyMs : Math.round((entry.avgLatencyMs * 0.7) + (latencyMs * 0.3));
            entry.consecutiveErrors = 0;
            entry.backoffUntil = 0;
            entry.lastError = null;
            entry.errorStatus = "NONE";
            entry.httpStatus = 200;
            entry.availabilityStatus = "AVAILABLE";
            if (value && Array.isArray(value.results)) {
                entry.rowsReceived = value.results.length;
                entry.countDeclared = (value.count !== undefined && value.count !== null) ? Number(value.count) : null;
            } else if (Array.isArray(value)) {
                entry.rowsReceived = value.length;
            }
            if (entry.completeness === "UNKNOWN" || entry.completeness === "UNAVAILABLE") {
                entry.completeness = "COMPLETE";
            }
            return { status: "fulfilled", value: value, domain: domainKey, latencyMs: latencyMs };
        } catch (err) {
            const errMsg = String(err && err.message ? err.message : (domainKey + " fetch failed"));
            entry.errorCount += 1;
            entry.consecutiveErrors += 1;
            entry.lastError = errMsg;
            entry.httpStatus = (err && err.httpStatus) ? Number(err.httpStatus) : null;
            entry.errorStatus = (err && err.errorCategory) ? String(err.errorCategory) : (errMsg.includes("JSON") ? "PARSE_ERROR" : "NETWORK_ERROR");
            entry.completeness = "UNAVAILABLE";
            entry.availabilityStatus = "UNAVAILABLE";
            const backoffMs = entry.errorStatus === "AUTH"
                ? Math.min(10000, 2000 * Math.pow(2, Math.min(2, entry.consecutiveErrors - 1)))
                : Math.min(30000, entry.cadenceMs * Math.pow(2, Math.min(4, entry.consecutiveErrors - 1)));
            entry.backoffUntil = Date.now() + backoffMs;
            return { status: "rejected", reason: err, domain: domainKey, error: errMsg };
        } finally {
            entry.inFlight = false;
        }
    }

    function updateApiDomainCompleteness(domainKey, completeness, observedAt) {
        const entry = apiDomainRegistry[domainKey];
        if (!entry) return;
        if (completeness) entry.completeness = String(completeness);
        if (observedAt) entry.lastObservedAt = Number(observedAt);
    }

    function getApiFeedHealthSnapshot(now) {
        const ts = now || Date.now();
        const out = {};
        Object.keys(apiDomainRegistry).forEach(function (k) {
            const e = apiDomainRegistry[k];
            const ageMs = e.lastSuccessAt ? Math.max(0, ts - e.lastSuccessAt) : null;
            const staleThresholdMs = Math.max(45000, e.cadenceMs * 4);
            let freshness = "UNKNOWN";
            if (e.lastError && e.consecutiveErrors > 0 && (!e.lastSuccessAt || (ageMs !== null && ageMs > staleThresholdMs))) {
                freshness = "UNAVAILABLE";
            } else if (e.lastSuccessAt !== null) {
                if (e.completeness === "PARTIAL" || e.completeness === "TRUNCATED") {
                    freshness = e.completeness;
                } else {
                    freshness = ageMs <= staleThresholdMs ? "FRESH" : "STALE";
                }
            }
            out[k] = {
                feedId: e.domain,
                domain: e.domain,
                source: e.transport,
                transport: e.transport,
                endpoint: e.endpoint,
                cadenceMs: e.cadenceMs,
                inFlight: e.inFlight,
                fetchedStartedAt: e.lastAttemptAt,
                fetchedCompletedAt: e.lastSuccessAt,
                lastAttemptAt: e.lastAttemptAt,
                lastSuccessfulAt: e.lastSuccessAt,
                lastSuccessAt: e.lastSuccessAt,
                serverObservedAt: null,
                lastObservedAt: e.lastObservedAt,
                ageMs: ageMs,
                lastLatencyMs: e.lastLatencyMs,
                avgLatencyMs: e.avgLatencyMs,
                requestCount: e.requestCount,
                errorCount: e.errorCount,
                consecutiveErrors: e.consecutiveErrors,
                completeness: e.completeness,
                availabilityStatus: e.availabilityStatus || (freshness === "UNAVAILABLE" ? "UNAVAILABLE" : "AVAILABLE"),
                errorStatus: e.errorStatus || "NONE",
                httpStatus: e.httpStatus || null,
                rowsReceived: e.rowsReceived,
                countDeclared: e.countDeclared,
                pagesFetched: e.pagesFetched,
                freshnessStatus: e.inFlight ? "REFRESHING" : freshness,
                freshness: freshness,
                lastError: e.lastError
            };
        });
        try { window.__CT_EAST2_API_HEALTH__ = out; } catch (_) {}
        return out;
    }

    let callsSaleApiInFlight = false;

    function extractSaleDispositionIds(disposList) {
        if (!Array.isArray(disposList)) return [];
        return disposList
            .filter(function (d) { return d && /\b(sale|sold)\b/i.test(String(d.name || d.label || "")); })
            .map(function (d) { return String(d.id); });
    }

    function persistLiveFiltersCatalog(rawFilters) {
        if (!Array.isArray(rawFilters) || rawFilters.length === 0) return { liveFiltersById: null, filterIdMap: null };
        const now = Date.now();
        const liveFiltersById = {};
        const idMap = {};
        const nextFiltersMap = (cachedFiltersMap && typeof cachedFiltersMap === "object") ? Object.assign({}, cachedFiltersMap) : {};
        let existingMap = {};
        let inv = {};
        try { existingMap = JSON.parse(localStorage.getItem(FILTER_ID_MAP_KEY) || "{}") || {}; } catch (_) {}
        try { inv = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}") || {}; } catch (_) {}
        if (!inv || typeof inv !== "object") inv = {};
        if (!inv.items || typeof inv.items !== "object") inv.items = {};
        if (existingMap && typeof existingMap === "object") {
            Object.keys(existingMap).forEach(function (k) { idMap[k] = existingMap[k]; });
        }

        rawFilters.forEach(function (f) {
            if (!f || typeof f !== "object") return;
            const fid = (f.id !== undefined && f.id !== null) ? String(f.id).trim() : "";
            const fname = f.name ? String(f.name).trim() : "";
            if (!fid || !fname) return;
            const rawAvail = f.count !== undefined && f.count !== null ? f.count
                : (f.available_contacts !== undefined && f.available_contacts !== null ? f.available_contacts
                    : (f.contacts_count !== undefined && f.contacts_count !== null ? f.contacts_count : null));
            const availCount = (rawAvail !== null && Number.isFinite(Number(rawAvail))) ? Math.max(0, Number(rawAvail)) : null;
            const rawTotal = f.ignore_time_zone_count !== undefined && f.ignore_time_zone_count !== null ? f.ignore_time_zone_count
                : (f.contacts !== undefined && f.contacts !== null ? f.contacts : null);
            const apiTotalCount = (rawTotal !== null && Number.isFinite(Number(rawTotal))) ? Math.max(0, Number(rawTotal)) : null;
            const isActive = f.active !== false;

            nextFiltersMap[fid] = fname;
            const nKey = normFilterKey(fname);
            if (nKey) {
                idMap[nKey] = { filterId: fid, name: fname, count: availCount, active: isActive, observedAt: now };
            }

            // Migrate any slug-keyed entry matching this normalized name onto the canonical numeric filter ID
            Object.keys(inv.items).forEach(function (k) {
                if (k === fid) return;
                const oldItem = inv.items[k];
                if (oldItem && oldItem.name && nKey && normFilterKey(oldItem.name) === nKey && !/^[0-9]+$/.test(k)) {
                    if (!inv.items[fid]) inv.items[fid] = Object.assign({}, oldItem, { id: fid });
                    delete inv.items[k];
                }
            });

            const existingInv = inv.items[fid] || null;
            const prevObsAt = existingInv && existingInv.observedAt ? Number(existingInv.observedAt) : 0;
            const hasVerifiedPageTotal = Boolean(existingInv && existingInv.totalCount !== undefined && existingInv.totalCount !== null && (existingInv.source === "LIVE_FILTERS_PAGE" || existingInv.totalCountSource === "LIVE_FILTERS_PAGE"));
            const preservedTotal = apiTotalCount !== null
                ? apiTotalCount
                : (hasVerifiedPageTotal ? Number(existingInv.totalCount) : (existingInv && existingInv.totalCount !== undefined && existingInv.totalCount !== null ? Number(existingInv.totalCount) : null));
            const totalCountSource = apiTotalCount !== null
                ? "API_LIVEFILTERS"
                : (hasVerifiedPageTotal ? "LIVE_FILTERS_PAGE" : (existingInv && existingInv.totalCountSource ? existingInv.totalCountSource : "UNAVAILABLE"));

            const entry = {
                id: fid,
                name: fname,
                active: isActive,
                count: availCount !== null ? availCount : (existingInv && existingInv.count !== undefined ? existingInv.count : null),
                totalCount: preservedTotal,
                totalCountSource: totalCountSource,
                observedAt: (existingInv && existingInv.source === "LIVE_FILTERS_PAGE" && prevObsAt > now) ? prevObsAt : now,
                source: (existingInv && existingInv.source === "LIVE_FILTERS_PAGE" && prevObsAt > now) ? "LIVE_FILTERS_PAGE" : "API_LIVEFILTERS"
            };
            liveFiltersById[fid] = Object.assign({}, entry);
            if (!existingInv || existingInv.source !== "LIVE_FILTERS_PAGE" || (now - prevObsAt) >= 4000) {
                inv.items[fid] = entry;
            }
        });

        cachedFiltersMap = nextFiltersMap;
        inv.lastObservedAt = Math.max(Number(inv.lastObservedAt || 0), now);
        inv.totalCount = Object.keys(inv.items).length;
        try { localStorage.setItem(FILTER_ID_MAP_KEY, JSON.stringify(idMap)); } catch (_) {}
        try { localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(inv)); } catch (_) {}
        try {
            const payload = {};
            payload[LIVE_FILTERS_INVENTORY_KEY] = inv;
            payload[FILTER_ID_MAP_KEY] = idMap;
            safeExtStorageSet(payload, "live_filters_catalog");
        } catch (_) {}
        return { liveFiltersById: liveFiltersById, filterIdMap: idMap };
    }

    async function pollReadOnlySalesAndTagsApi(forceNow) {
        if (window.top !== window || isCallToolsLoginPage()) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        const now = Date.now();
        if (callsSaleApiInFlight) return false;
        if (globalCallsRateLimitUntil > now) return false;
        const minSaleGapMs = forceNow ? 15000 : CALLS_SALE_API_INTERVAL_MS;
        if (lastCallsSaleApiAt && (now - lastCallsSaleApiAt) < minSaleGapMs) return false;
        callsSaleApiInFlight = true;
        try {
            if (!Array.isArray(cachedSaleDispositionIds) || cachedSaleDispositionIds.length === 0) {
                try {
                    const dispResp = await readOnlyJsonGet("https://east-2.calltools.io/api/calldispositions/?page_size=max");
                    const rawDispos = unwrapApiList(dispResp);
                    const saleIds = extractSaleDispositionIds(rawDispos);
                    if (saleIds.length > 0) cachedSaleDispositionIds = saleIds;
                } catch (_) {}
            }
            if (!Array.isArray(cachedSaleDispositionIds) || cachedSaleDispositionIds.length === 0) return false;
            const seq = ++nextFeedSnapshotSeq;
            let apiSaleRaw = [];
            let totalApiCount = 0;
            let pagesFetched = 0;
            let anyPartial = false;
            for (let dIdx = 0; dIdx < cachedSaleDispositionIds.length; dIdx++) {
                const dispParam = cachedSaleDispositionIds[dIdx];
                let nextUrl = "https://east-2.calltools.io/api/calls/?ordering=-pk&page=1&page_size=250&call_disposition_id=" + encodeURIComponent(dispParam) + "&start__date_local_today=true";
                let pageGuard = 0;
                let dispTotalAdded = false;
                while (nextUrl && pageGuard < 40) {
                    pageGuard++;
                    pagesFetched++;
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
            const doneAt = Date.now();
            lastCallsSaleApiAt = doneAt;
            const normalizedSales = apiSaleRaw.map(function (c) {
                return normalizeApiSaleCallRow(c, cachedUsersMap, cachedCampaignsMap, cachedFiltersMap, cachedQueuesMap, doneAt);
            }).filter(Boolean);
            const storedSales = readStoredSalesFeed();
            const nyTodayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(doneAt));
            const isSameNyDayRow = function (r) {
                if (!r) return false;
                const rawTs = r.observedAt || r.createdAt || r.startTimeIso || r.created || null;
                if (!rawTs) return true;
                const d = new Date(rawTs);
                if (Number.isNaN(d.getTime())) return true;
                return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d) === nyTodayKey;
            };
            const domRowsRaw = Array.isArray(storedSales.recentCallsFiltered) ? storedSales.recentCallsFiltered : (Array.isArray(storedSales.recentCalls) ? storedSales.recentCalls : []);
            const domRows = (!anyPartial && apiSaleRaw.length === 0 && totalApiCount === 0) ? [] : domRowsRaw.filter(isSameNyDayRow);
            const seenKeys = new Set();
            const merged = [];
            normalizedSales.concat(domRows).forEach(function (r) {
                if (!r) return;
                const k = r.callId ? ("id:" + r.callId) : ("c:" + (r.contactId || "") + "|" + (r.startTimeText || ""));
                if (seenKeys.has(k)) return;
                seenKeys.add(k);
                merged.push(r);
            });
            const salePatch = {
                snapshotSeq: seq,
                apiSaleCalls: normalizedSales,
                apiSaleCallsRawCount: totalApiCount || normalizedSales.length,
                lastRecentCallsAt: doneAt,
                recentCalls: merged.slice(0, 2000),
                recentCallsFiltered: merged.slice(0, 2000),
                recentCallsMeta: {
                    snapshotSeq: seq,
                    fetchStartedAt: now,
                    fetchCompletedAt: doneAt,
                    pagesFetched: pagesFetched,
                    recordsReceived: apiSaleRaw.length,
                    uniqueRecords: merged.length,
                    terminalNull: !anyPartial,
                    hasSaleDispositionFilter: true,
                    hasTodayOnlyFilter: true,
                    totalResultsCount: totalApiCount || normalizedSales.length,
                    partialPagination: anyPartial,
                    completeness: anyPartial ? "PARTIAL" : (merged.length > 2000 ? "TRUNCATED" : "COMPLETE"),
                    contactTagsCoverage: (storedSales && storedSales.contactTagsCoverage) || null,
                    source: "API_CALLS_SALE"
                }
            };
            persistSalesFeedPayload(salePatch, "calls_sale_api");
            // Enrich contact tags asynchronously so tag API latency never blocks Recent Calls or live workforce polling
            enrichSaleContactTagsReadOnly(merged.slice(0, 300)).then(function (tagsCov) {
                if (tagsCov) {
                    const curAfter = readStoredSalesFeed();
                    const curMeta = (curAfter && curAfter.recentCallsMeta && typeof curAfter.recentCallsMeta === "object") ? curAfter.recentCallsMeta : {};
                    persistSalesFeedPayload({
                        contactTagsCoverage: tagsCov,
                        recentCallsMeta: Object.assign({}, curMeta, { contactTagsCoverage: tagsCov })
                    }, "contact_tags_api");
                }
            }).catch(function () {});
            return true;
        } catch (eSales) {
            lastCallsSaleApiAt = Date.now();
            persistSalesFeedPayload({ apiSaleCallsError: String(eSales && eSales.message ? eSales.message : "calls sale fetch failed") }, "calls_sale_api");
            return false;
        } finally {
            callsSaleApiInFlight = false;
        }
    }

    let queuesOnlyInFlight = false;
    let lastQueuesApiAt = 0;
    let campaignStatusesOnlyInFlight = false;
    let lastCampaignStatusesApiAt = 0;
    let cachedCampaignRows = [];
    let cachedCampaignDetailsById = {};
    let lastCampaignDetailsAt = 0;

    function normalizeApiCampaignStatusRow(c, campDetail, filtersMap, verifiedReg, invMap, index, now) {
        if (!c || typeof c !== "object") return null;
        const cid = String(c.campaign !== undefined && c.campaign !== null ? c.campaign : (c.id !== undefined && c.id !== null ? c.id : "")).trim();
        const name = String(c.name || (campDetail && campDetail.name) || "").trim();
        if (!cid || !name) return null;
        const numOrNull = function (v) {
            if (v === null || v === undefined || v === "") return null;
            const n = Number(v);
            return Number.isFinite(n) ? n : null;
        };
        const rawFilterId = (campDetail && campDetail.live_filter !== undefined && campDetail.live_filter !== null)
            ? String(campDetail.live_filter).trim()
            : ((verifiedReg && verifiedReg[cid] && verifiedReg[cid].filterId) ? String(verifiedReg[cid].filterId).trim() : null);
        const invEntry = (rawFilterId && invMap && invMap[rawFilterId]) ? invMap[rawFilterId] : null;
        const filterName = (rawFilterId && filtersMap && filtersMap[rawFilterId])
            ? String(filtersMap[rawFilterId]).trim()
            : ((invEntry && invEntry.name) ? String(invEntry.name).trim()
            : ((verifiedReg && verifiedReg[cid] && (verifiedReg[cid].liveFilter || verifiedReg[cid].filter)) ? String(verifiedReg[cid].liveFilter || verifiedReg[cid].filter).trim() : null));
        const hasLiveFilter = Boolean(filterName && filterName !== "None" && filterName !== "Unassigned");
        const filterCount = (invEntry && invEntry.count !== undefined && invEntry.count !== null)
            ? Number(invEntry.count)
            : ((verifiedReg && verifiedReg[cid] && verifiedReg[cid].filterCount !== undefined && verifiedReg[cid].filterCount !== null) ? Number(verifiedReg[cid].filterCount) : null);
        const contactsVal = numOrNull(
            c.total_contact_count !== undefined ? c.total_contact_count
            : (c.total_saved_contact_count !== undefined ? c.total_saved_contact_count
            : (c.contact_count !== undefined ? c.contact_count
            : (c.contacts !== undefined ? c.contacts
            : (campDetail ? (campDetail.total_contact_count ?? campDetail.total_saved_contact_count ?? campDetail.contact_count ?? campDetail.contacts_available) : null))))
        );
        const channelsVal = numOrNull(
            (campDetail && campDetail.channels_per_agent !== undefined && campDetail.channels_per_agent !== null)
                ? campDetail.channels_per_agent
                : (c.channels_per_agent !== undefined && c.channels_per_agent !== null
                    ? c.channels_per_agent
                    : (c.channels !== undefined && c.channels !== null ? c.channels : null))
        );
        const waitNowVal = numOrNull(c.now_avg_wait_time ?? c.cached_now_avg_wait_time ?? c.wait_now);
        const waitTodayVal = numOrNull(c.today_avg_wait_time ?? c.recent_avg_wait_time ?? c.cached_today_avg_wait_time ?? c.wait_today);
        const filterCountTs = (invEntry && invEntry.observedAt)
            ? Number(invEntry.observedAt)
            : ((verifiedReg && verifiedReg[cid] && verifiedReg[cid].timestamp) ? Number(verifiedReg[cid].timestamp) : now);
        const filterMismatch = Boolean(invEntry && rawFilterId && invEntry.id !== undefined && invEntry.id !== null && String(invEntry.id).trim() !== String(rawFilterId));
        return {
            id: cid,
            rawId: cid,
            leadList: (campDetail && campDetail.lead_list_name) ? String(campDetail.lead_list_name) : null,
            rowIndex: index || 0,
            name: name,
            active: typeof c.active === "boolean" ? c.active : (campDetail && typeof campDetail.active === "boolean" ? campDetail.active : null),
            contacts: contactsVal !== null ? String(contactsVal) : "",
            campaignTotalContacts: contactsVal,
            channels: channelsVal !== null ? String(channelsVal) : "",
            channelsPerAgentConfigured: channelsVal,
            channelsSource: (campDetail && campDetail.channels_per_agent !== undefined) ? "API_CAMPAIGNS" : ((c.channels_per_agent !== undefined || c.channels !== undefined) ? "API_CAMPAIGNSTATUSES" : "UNAVAILABLE"),
            channelsObservedAt: channelsVal !== null ? now : null,
            waitNow: waitNowVal !== null ? String(waitNowVal) : "",
            waitToday: waitTodayVal !== null ? String(waitTodayVal) : "",
            outbound: numOrNull(c.calls_outbound ?? 0),
            human: numOrNull(c.calls_outbound_human ?? 0),
            machine: numOrNull(c.calls_outbound_machine ?? c.calls_outbound_amd),
            agentConnect: numOrNull(c.calls_outbound_agent_connect ?? 0),
            abandoned: numOrNull(c.calls_outbound_abandoned ?? 0),
            noAnswer: numOrNull(c.calls_outbound_noanswer ?? 0),
            busy: numOrNull(c.calls_outbound_busy ?? 0),
            failed: numOrNull(c.calls_outbound_failed ?? 0),
            loggedIn: numOrNull(c.logged_in_agents),
            waiting: numOrNull(c.waiting_agents),
            onCall: numOrNull(c.phone_call_agents),
            postCall: numOrNull(c.post_call_wrap_up_agents),
            goals: numOrNull(c.goals),
            sales: numOrNull(c.sales),
            liveFilter: filterName,
            liveFilterId: rawFilterId,
            liveFilterCount: filterMismatch ? null : filterCount,
            liveFilterFilterIdMismatch: filterMismatch,
            liveFilterStatus: hasLiveFilter ? "ASSIGNED" : (rawFilterId === null ? "NONE" : "FILTER SOURCE UNAVAILABLE"),
            liveFilterSource: hasLiveFilter ? "API_CAMPAIGNS" : "API_UNAVAILABLE",
            liveFilterConfidence: (hasLiveFilter && !filterMismatch) ? "VERIFIED" : "UNAVAILABLE",
            liveFilterTimestamp: filterCountTs,
            observedAt: now,
            source: "API_CAMPAIGNSTATUSES"
        };
    }

    async function pollInboundQueuesApi(forceNow) {
        if (window.top !== window || isCallToolsLoginPage()) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        const now = Date.now();
        if (queuesOnlyInFlight) return false;
        const qLatency = apiDomainRegistry.queues && apiDomainRegistry.queues.avgLatencyMs ? Number(apiDomainRegistry.queues.avgLatencyMs) : 0;
        const adaptiveIntervalMs = Math.min(10000, Math.max(6000, Math.round(qLatency * 1.5)));
        if (!forceNow && lastQueuesApiAt && (now - lastQueuesApiAt) < adaptiveIntervalMs) return false;
        const curTokenSig = getCurrentSessionTokenSig();
        if (apiWorkforceAuthBackoffUntil > now && curTokenSig && curTokenSig === apiWorkforceBlockedTokenSig) return false;

        queuesOnlyInFlight = true;
        try {
            const res = await acquireDomainFeed("queues", "/api/queuestatuses/", adaptiveIntervalMs, forceNow, function () {
                return readOnlyJsonGet("https://east-2.calltools.io/api/queuestatuses/?page=1&page_size=50");
            });
            if (res.status === "skipped_in_flight" || res.status === "skipped_backoff" || res.status === "skipped_cadence") return false;
            lastQueuesApiAt = now;

            if (res.status === "fulfilled" && res.value) {
                let qList = unwrapApiList(res.value).slice();
                let nextQueueUrl = (res.value && !Array.isArray(res.value) && typeof res.value.next === "string" && res.value.next.includes("east-2.calltools.io/api/queuestatuses")) ? res.value.next : null;
                let qPages = 1;
                while (nextQueueUrl && qPages < 10) {
                    qPages++;
                    try {
                        const qp = await readOnlyJsonGet(nextQueueUrl);
                        qList = qList.concat(unwrapApiList(qp));
                        nextQueueUrl = (qp && !Array.isArray(qp) && typeof qp.next === "string" && qp.next.includes("east-2.calltools.io/api/queuestatuses")) ? qp.next : null;
                    } catch (_) { break; }
                }
                const qMap = {};
                const apiQueues = [];
                qList.forEach(function (q, idx) {
                    if (!q || typeof q !== "object") return;
                    const qid = String(q.queue !== undefined && q.queue !== null ? q.queue : (q.id !== undefined && q.id !== null ? q.id : ""));
                    const qname = String(q.name || "").trim();
                    if (qid && qname) qMap[qid] = qname;
                    const hasCoreMetrics = q.calls_inbound !== undefined && q.calls_inbound !== null && q.calls_inbound_human !== undefined && q.calls_inbound_human !== null;
                    if (qname && qid && hasCoreMetrics) {
                        apiQueues.push({
                            id: qid,
                            rowIndex: idx,
                            name: qname,
                            callsTodayTotal: Number(q.calls_inbound),
                            callsTodayAnswered: Number(q.calls_inbound_human),
                            callsTodayNotAnswered: Number(q.calls_inbound_noanswer ?? 0),
                            inboundMachine: Number(q.calls_inbound_machine ?? 0),
                            inboundNoAnswer: Number(q.calls_inbound_noanswer ?? 0),
                            loggedIn: Number(q.logged_in_agents_count ?? 0),
                            onQueueCalls: Number(q.agents_on_calls_this_queue_count ?? 0),
                            callsNowTotal: Number((q.live_calls_waiting_count || 0) + (q.live_calls_answered_count || 0)),
                            waiting: Number(q.live_calls_waiting_count ?? 0),
                            callsNowAnswered: Number(q.live_calls_answered_count ?? 0),
                            waitAverage: Number(q.live_wait_time_avg ?? 0),
                            waitMax: Number(q.live_wait_time_max ?? 0),
                            calendarEvents: Number(q.calendar_events ?? 0),
                            opportunities: Number(q.opportunities ?? 0),
                            goals: Number(q.goals ?? 0),
                            sales: 0,
                            source: "API_QUEUESTATUSES"
                        });
                    }
                });
                if (Object.keys(qMap).length > 0) cachedQueuesMap = qMap;
                if (apiQueues.length > 0) {
                    const qNow = Date.now();
                    lastInboundApiSuccessAt = qNow;
                    updateApiDomainCompleteness("queues", nextQueueUrl ? "PARTIAL" : "COMPLETE", qNow);
                    persistInboundSnapshot(apiQueues, qNow, "API_QUEUESTATUSES");
                    persistInboundFeedStatus("LIVE", apiQueues.length, qNow);
                    try { window.dispatchEvent(new CustomEvent("CT_EAST_2_INBOUND_API_UPDATED", { detail: { queues: apiQueues, observedAt: qNow } })); } catch (_) {}
                    publish([], {
                        sourceUpdatedAt: qNow,
                        dataChangedAt: qNow,
                        observationAt: qNow,
                        status: "LIVE",
                        reason: "api-queuestatuses-poll",
                        rowCount: apiQueues.length,
                        source: "API_QUEUESTATUSES"
                    }, apiQueues);
                    publishFeedStatus("LIVE", {
                        reason: "CallTools /api/queuestatuses/ verified",
                        rowCount: apiQueues.length,
                        route: "queues",
                        lastCheckAt: qNow
                    });
                    return true;
                }
                updateApiDomainCompleteness("queues", "UNAVAILABLE", Date.now());
                return false;
            } else if (res.status === "rejected") {
                const errNow = Date.now();
                const qErrs = apiDomainRegistry.queues ? Number(apiDomainRegistry.queues.consecutiveErrors || 0) : 2;
                const hasFreshQ = Boolean(lastInboundApiSuccessAt && (errNow - lastInboundApiSuccessAt) < 60000);
                if (qErrs >= 2 || !hasFreshQ) {
                    updateApiDomainCompleteness("queues", "UNAVAILABLE", errNow);
                    persistInboundFeedStatus("SOURCE_ERROR", 0, errNow);
                    publishFeedStatus("SOURCE_ERROR", {
                        reason: String(res.error || "Inbound Queue API unavailable"),
                        route: "queues",
                        lastCheckAt: errNow
                    });
                }
                return false;
            }
            return false;
        } catch (_) {
            return false;
        } finally {
            queuesOnlyInFlight = false;
        }
    }

    async function pollCampaignStatusesApi(forceNow) {
        if (window.top !== window || isCallToolsLoginPage()) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        const now = Date.now();
        if (campaignStatusesOnlyInFlight) return false;
        if (!forceNow && lastCampaignStatusesApiAt && (now - lastCampaignStatusesApiAt) < OPERATIONAL_API_INTERVAL_MS) return false;
        const curTokenSig = getCurrentSessionTokenSig();
        if (apiWorkforceAuthBackoffUntil > now && curTokenSig && curTokenSig === apiWorkforceBlockedTokenSig) return false;

        campaignStatusesOnlyInFlight = true;
        try {
            const res = await acquireDomainFeed("campaigns", "/api/campaignstatuses/", OPERATIONAL_API_INTERVAL_MS, forceNow, function () {
                return readOnlyJsonGet("https://east-2.calltools.io/api/campaignstatuses/?page=1&page_size=100&ordering=-pk");
            });
            if (res.status === "skipped_in_flight" || res.status === "skipped_backoff" || res.status === "skipped_cadence") return false;
            lastCampaignStatusesApiAt = res.status === "fulfilled" ? Date.now() : 0;

            if (res.status === "fulfilled" && res.value) {
                let cList = unwrapApiList(res.value).slice();
                let nextCampUrl = (res.value && !Array.isArray(res.value) && typeof res.value.next === "string" && res.value.next.includes("east-2.calltools.io/api/campaignstatuses")) ? res.value.next : null;
                let cPages = 1;
                while (nextCampUrl && cPages < 10) {
                    cPages++;
                    try {
                        const cp = await readOnlyJsonGet(nextCampUrl);
                        cList = cList.concat(unwrapApiList(cp));
                        nextCampUrl = (cp && !Array.isArray(cp) && typeof cp.next === "string" && cp.next.includes("east-2.calltools.io/api/campaignstatuses")) ? cp.next : null;
                    } catch (_) { break; }
                }
                const cMap = {};
                cList.forEach(c => {
                    if (c && (c.id !== undefined || c.campaign !== undefined) && c.name) {
                        cMap[String(c.campaign !== undefined && c.campaign !== null ? c.campaign : c.id)] = String(c.name);
                    }
                });
                if (Object.keys(cMap).length > 0) cachedCampaignsMap = cMap;

                const detailTargets = cList
                    .filter(c => c && (c.active === true || !cachedCampaignDetailsById[String(c.campaign !== undefined && c.campaign !== null ? c.campaign : c.id)]))
                    .slice(0, 6);
                const missingDetailTargets = detailTargets.filter(c => {
                    const cid = String(c.campaign !== undefined && c.campaign !== null ? c.campaign : c.id);
                    return !cachedCampaignDetailsById[cid];
                });
                const publishNormalizedCampaigns = function () {
                    let verifiedReg = {};
                    let invMap = {};
                    try { verifiedReg = JSON.parse(localStorage.getItem(VERIFIED_FILTERS_KEY) || "{}") || {}; } catch (_) {}
                    try {
                        const invRaw = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}") || {};
                        invMap = (invRaw && invRaw.items && typeof invRaw.items === "object") ? invRaw.items : {};
                    } catch (_) {}

                    const cNow = Date.now();
                    const apiCampaigns = cList.map(function (c, idx) {
                        const cid = String(c && (c.campaign !== undefined && c.campaign !== null ? c.campaign : c.id) || "");
                        return normalizeApiCampaignStatusRow(c, cachedCampaignDetailsById[cid] || null, cachedFiltersMap, verifiedReg, invMap, idx, cNow);
                    }).filter(Boolean);

                    if (apiCampaigns.length > 0) {
                        cachedCampaignRows = apiCampaigns;
                        let regChanged = false;
                        apiCampaigns.forEach(function (camp) {
                            if (camp.liveFilterId && camp.liveFilter) {
                                verifiedReg[camp.id] = {
                                    campaignId: camp.id,
                                    campaignName: camp.name,
                                    filterId: camp.liveFilterId,
                                    liveFilter: camp.liveFilter,
                                    filter: camp.liveFilter,
                                    filterCount: camp.liveFilterCount,
                                    source: "API_CAMPAIGNS",
                                    timestamp: cNow
                                };
                                regChanged = true;
                            }
                        });
                        if (regChanged) {
                            try { localStorage.setItem(VERIFIED_FILTERS_KEY, JSON.stringify(verifiedReg)); } catch (_) {}
                        }
                        const nextSnap = snapshotKey(apiCampaigns);
                        const changed = nextSnap !== lastSnapshot;
                        if (changed) { lastSnapshot = nextSnap; lastDataChangeAt = cNow; }
                        hasPublishedData = true;
                        updateApiDomainCompleteness("campaigns", nextCampUrl ? "PARTIAL" : "COMPLETE", cNow);
                        publish(apiCampaigns, {
                            sourceUpdatedAt: lastDataChangeAt || cNow,
                            dataChangedAt: lastDataChangeAt || cNow,
                            observationAt: cNow,
                            changed: changed,
                            status: "LIVE",
                            reason: "api-campaignstatuses-poll",
                            rowCount: apiCampaigns.length,
                            unverifiedCount: 0,
                            source: "API_CAMPAIGNSTATUSES"
                        }, []);
                        publishFeedStatus("LIVE", {
                            reason: "CallTools /api/campaignstatuses/ verified",
                            rowCount: apiCampaigns.length,
                            unverifiedCount: 0,
                            route: "campaigns",
                            source: "API_CAMPAIGNSTATUSES",
                            lastCheckAt: cNow
                        });
                        return true;
                    }
                    return false;
                };
                if (detailTargets.length > 0 && (forceNow || missingDetailTargets.length > 0 || !lastCampaignDetailsAt || (Date.now() - lastCampaignDetailsAt) >= 15000)) {
                    let bgDetailChanged = false;
                    const detailsPromise = Promise.allSettled(detailTargets.map(async (c) => {
                        const cid = String(c.campaign !== undefined && c.campaign !== null ? c.campaign : c.id);
                        const prevDet = cachedCampaignDetailsById[cid] || null;
                        const prevFid = prevDet && prevDet.live_filter !== undefined && prevDet.live_filter !== null ? String(prevDet.live_filter).trim() : "";
                        const prevCh = prevDet && prevDet.channels_per_agent !== undefined ? prevDet.channels_per_agent : null;
                        try {
                            const det = await readOnlyJsonGet("https://east-2.calltools.io/api/campaigns/" + encodeURIComponent(cid) + "/");
                            if (det && typeof det === "object") {
                                cachedCampaignDetailsById[cid] = det;
                                const fid = det.live_filter !== undefined && det.live_filter !== null ? String(det.live_filter).trim() : "";
                                if (fid !== prevFid || det.channels_per_agent !== prevCh) bgDetailChanged = true;
                                if (fid && (!cachedFiltersMap || !cachedFiltersMap[fid])) {
                                    try {
                                        const lfRaw = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/" + encodeURIComponent(fid) + "/");
                                        const lfDet = (lfRaw && lfRaw.name)
                                            ? lfRaw
                                            : (Array.isArray(lfRaw && lfRaw.results) ? lfRaw.results.find(x => x && String(x.id) === fid) : null);
                                        if (lfDet && lfDet.name) {
                                            if (!cachedFiltersMap) cachedFiltersMap = {};
                                            cachedFiltersMap[fid] = String(lfDet.name).trim();
                                            bgDetailChanged = true;
                                        }
                                    } catch (_) {}
                                }
                            }
                        } catch (_) {}
                    })).then(function () {
                        lastCampaignDetailsAt = Date.now();
                        return bgDetailChanged;
                    });
                    if (missingDetailTargets.length > 0) {
                        // Cold start: give missing campaign details up to 750ms before publishing
                        await Promise.race([
                            detailsPromise,
                            new Promise(function (resolve) { setTimeout(resolve, 750); })
                        ]);
                    } else {
                        // Cached details exist: publish /api/campaignstatuses/ immediately and re-publish only if background details changed
                        detailsPromise.then(function (didChange) {
                            if (didChange && !extContextInvalidated && isExtCtxValid()) {
                                publishNormalizedCampaigns();
                            }
                        }).catch(function () {});
                    }
                }

                if (publishNormalizedCampaigns()) {
                    return true;
                }
                updateApiDomainCompleteness("campaigns", "UNAVAILABLE", Date.now());
                return false;
            } else if (res.status === "rejected") {
                const errNow = Date.now();
                const cErrs = apiDomainRegistry.campaigns ? Number(apiDomainRegistry.campaigns.consecutiveErrors || 0) : 2;
                const hasFreshCamp = Boolean(lastDataChangeAt && (errNow - lastDataChangeAt) < 60000);
                if (cErrs >= 2 || !hasFreshCamp) {
                    updateApiDomainCompleteness("campaigns", "UNAVAILABLE", errNow);
                    publishFeedStatus("SOURCE_ERROR", {
                        reason: String(res.error || "Campaigns API unavailable"),
                        route: "campaigns",
                        lastCheckAt: errNow
                    });
                    publish([], { apiError: true, observationAt: errNow, status: "SOURCE_ERROR" }, []);
                }
                return false;
            }
            return false;
        } catch (_) {
            return false;
        } finally {
            campaignStatusesOnlyInFlight = false;
        }
    }

    async function fetchPaginatedStatusesCatalog() {
        let nextUrl = "https://east-2.calltools.io/api/statuses/?page_size=max";
        const allStatuses = [];
        const visited = new Set();
        const MAX_STATUS_PAGES = 50;
        let pageCount = 0;
        let usedFallback = false;

        while (nextUrl && pageCount < MAX_STATUS_PAGES) {
            if (visited.has(nextUrl)) break;
            visited.add(nextUrl);
            let pageResp = null;
            try {
                pageResp = await readOnlyJsonGet(nextUrl);
            } catch (err) {
                const st = err && err.httpStatus ? Number(err.httpStatus) : 0;
                if (!usedFallback && pageCount === 0 && (st === 400 || st === 404 || (err && err.errorCategory === "UNSUPPORTED_PARAM"))) {
                    usedFallback = true;
                    nextUrl = "https://east-2.calltools.io/api/statuses/?page=1&page_size=100";
                    continue;
                }
                throw err;
            }
            pageCount += 1;
            const pageItems = unwrapApiList(pageResp);
            if (pageItems.length > 0) {
                for (let i = 0; i < pageItems.length; i++) allStatuses.push(pageItems[i]);
            }
            const rawNext = (pageResp && !Array.isArray(pageResp) && typeof pageResp.next === "string" && pageResp.next.trim()) ? pageResp.next.trim() : null;
            if (!rawNext) {
                nextUrl = null;
            } else {
                try {
                    const parsed = new URL(rawNext, "https://east-2.calltools.io");
                    nextUrl = (parsed.origin === "https://east-2.calltools.io") ? parsed.href : null;
                } catch (_) {
                    nextUrl = null;
                }
            }
        }
        return { results: allStatuses };
    }

    safeExtStorageGet([STATUSES_CACHE_KEY], function (items) {
        if (!items || !items[STATUSES_CACHE_KEY] || !items[STATUSES_CACHE_KEY].statusesMap) return;
        const stObj = items[STATUSES_CACHE_KEY];
        if (!cachedStatusesMap || !cachedStatusesMap.__flags || Object.keys(cachedStatusesMap.__flags).length === 0) {
            cachedStatusesMap = attachFlagsToStatusesMap(stObj.statusesMap, stObj.statusFlags || {});
        }
    }, "statuses_cache_init");

    async function pollReadOnlySupportingDomains(forceNow) {
        if (!cachedStatusesMap) {
            const persistedSt = readPersistentStatusesCache();
            if (persistedSt) cachedStatusesMap = persistedSt;
        }
        if (supportingDomainsPromise) return await supportingDomainsPromise;
        const now = Date.now();
        const hasStatusFlags = Boolean(cachedStatusesMap && cachedStatusesMap.__flags && Object.keys(cachedStatusesMap.__flags).length > 0);
        const needUsers = Boolean(forceNow || !cachedUsersMap || !lastUsersApiAt || (now - lastUsersApiAt) >= USERS_MINIMAL_API_INTERVAL_MS);
        const needMetadata = Boolean(forceNow || !cachedStatusesMap || Object.keys(cachedStatusesMap).length === 0 || !hasStatusFlags || !cachedSaleDispositionIds || !lastMetadataApiAt || (now - lastMetadataApiAt) >= METADATA_API_INTERVAL_MS);
        const needLiveFilters = Boolean(forceNow || !cachedLiveFiltersCatalog || !lastLiveFiltersApiAt || (now - lastLiveFiltersApiAt) >= LIVE_FILTERS_API_INTERVAL_MS);
        if (!needUsers && !needMetadata && !needLiveFilters) return true;

        supportingDomainsPromise = (async function () {
            let updatedAny = false;
            try {
                const settled = await Promise.allSettled([
                    needUsers ? acquireDomainFeed("agent_identities", "/api/users/minimal/", USERS_MINIMAL_API_INTERVAL_MS, forceNow, function () {
                        return readOnlyJsonGet("https://east-2.calltools.io/api/users/minimal/?page_size=max");
                    }) : Promise.resolve({ status: "skipped" }),
                    needMetadata ? acquireDomainFeed("agent_status_catalog", "/api/statuses/", METADATA_API_INTERVAL_MS, forceNow, fetchPaginatedStatusesCatalog) : Promise.resolve({ status: "skipped" }),
                    needMetadata ? acquireDomainFeed("dispositions", "/api/calldispositions/", METADATA_API_INTERVAL_MS, forceNow, function () {
                        return readOnlyJsonGet("https://east-2.calltools.io/api/calldispositions/?page_size=max");
                    }) : Promise.resolve({ status: "skipped" }),
                    needLiveFilters ? acquireDomainFeed("live_filters", "/api/livefilters/", LIVE_FILTERS_API_INTERVAL_MS, forceNow, function () {
                        return readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/?page_size=max&ordering=name");
                    }) : Promise.resolve({ status: "skipped" })
                ]);
                const unwrapDomain = function (s) {
                    if (!s || s.status !== "fulfilled" || !s.value) return { status: "skipped" };
                    const acq = s.value;
                    if (acq.status !== "fulfilled" && acq.status !== "ok") return { status: "skipped" };
                    const val = acq.value !== undefined ? acq.value : acq.data;
                    return val !== undefined ? { status: "fulfilled", value: val } : { status: "skipped" };
                };
                const [usersRes, statusesRes, disposRes, filtersRes] = settled.map(unwrapDomain);
                if (usersRes.status === "fulfilled" && usersRes.value) {
                    const rawUsers = unwrapApiList(usersRes.value);
                    if (rawUsers.length > 0) cachedUsersMap = buildUsersKeyMap(rawUsers);
                    lastUsersApiAt = Date.now();
                    updatedAny = true;
                }
                if (statusesRes.status === "fulfilled" && statusesRes.value) {
                    const rawSt = unwrapApiList(statusesRes.value);
                    if (rawSt.length > 0) {
                        cachedStatusesMap = buildStatusesMap(rawSt);
                        persistStatusesCatalog(cachedStatusesMap);
                    }
                    updatedAny = true;
                }
                if (disposRes.status === "fulfilled" && disposRes.value) {
                    const rawDisp = unwrapApiList(disposRes.value);
                    if (rawDisp.length > 0) cachedSaleDispositionIds = extractSaleDispositionIds(rawDisp);
                    updatedAny = true;
                }
                if (needMetadata && (statusesRes.status === "fulfilled" || disposRes.status === "fulfilled")) {
                    lastMetadataApiAt = Date.now();
                }
                if (filtersRes.status === "fulfilled" && filtersRes.value) {
                    const firstLfPage = filtersRes.value;
                    let rawLf = unwrapApiList(firstLfPage).slice();
                    let nextLfUrl = (!Array.isArray(firstLfPage) && typeof firstLfPage.next === "string") ? firstLfPage.next : null;
                    let lfPages = 1;
                    const visitedLfUrls = new Set();
                    while (nextLfUrl && lfPages < 10) {
                        let resolvedLfUrl = null;
                        try {
                            const parsedLf = new URL(nextLfUrl, "https://east-2.calltools.io");
                            if (parsedLf.origin === "https://east-2.calltools.io" && parsedLf.pathname.includes("/api/livefilters")) {
                                resolvedLfUrl = parsedLf.href;
                            }
                        } catch (_) {}
                        if (!resolvedLfUrl || visitedLfUrls.has(resolvedLfUrl)) break;
                        visitedLfUrls.add(resolvedLfUrl);
                        lfPages++;
                        try {
                            const nextLfPayload = await readOnlyJsonGet(resolvedLfUrl);
                            rawLf = rawLf.concat(unwrapApiList(nextLfPayload));
                            nextLfUrl = (!Array.isArray(nextLfPayload) && typeof nextLfPayload.next === "string") ? nextLfPayload.next : null;
                        } catch (_) { break; }
                    }
                    if (rawLf.length > 0) {
                        const invPatch = persistLiveFiltersCatalog(rawLf);
                        if (invPatch && invPatch.liveFiltersById) cachedLiveFiltersCatalog = invPatch.liveFiltersById;
                    }
                    lastLiveFiltersApiAt = Date.now();
                    updatedAny = true;
                }
            } finally {
                supportingDomainsPromise = null;
            }
            return updatedAny;
        })();
        return await supportingDomainsPromise;
    }

    let liveCallsOnlyInFlight = false;
    let agentStatusesOnlyInFlight = false;
    let lastAgentStatusesApiAt = 0;
    let _deferWorkforcePersist = false;

    async function pollLiveCallsApi(forceNow, opts) {
        if (window.top !== window || isCallToolsLoginPage()) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        const now = Date.now();
        if (liveCallsOnlyInFlight) return false;
        const lpcLatency = apiDomainRegistry.live_calls && apiDomainRegistry.live_calls.avgLatencyMs ? Number(apiDomainRegistry.live_calls.avgLatencyMs) : 0;
        const agSyncLatency = apiDomainRegistry.agent_statuses && apiDomainRegistry.agent_statuses.avgLatencyMs ? Number(apiDomainRegistry.agent_statuses.avgLatencyMs) : 0;
        const wfSyncLatency = Math.max(lpcLatency, agSyncLatency);
        const adaptiveIntervalMs = Math.min(15000, Math.max(LIVE_CALLS_API_INTERVAL_MS, Math.round(wfSyncLatency * 1.5)));
        if (!forceNow && lastLiveCallsApiAt && (now - lastLiveCallsApiAt) < adaptiveIntervalMs) return false;
        const curTokenSig = getCurrentSessionTokenSig();
        if (apiWorkforceAuthBackoffUntil > now && curTokenSig && curTokenSig === apiWorkforceBlockedTokenSig) return false;

        liveCallsOnlyInFlight = true;
        try {
            const res = await acquireDomainFeed("live_calls", "/api/livephonecalls/", adaptiveIntervalMs, forceNow, async function () {
                try {
                    return await readOnlyJsonGet("https://east-2.calltools.io/api/livephonecalls/?page_size=max");
                } catch (eMax) {
                    const msg = String(eMax && eMax.message ? eMax.message : "");
                    if (msg.includes("HTTP 400") || msg.includes("HTTP 404")) {
                        try {
                            return await readOnlyJsonGet("https://east-2.calltools.io/api/livephonecalls/?page=1&page_size=250");
                        } catch (e250) {
                            return await readOnlyJsonGet("https://east-2.calltools.io/api/livephonecalls/");
                        }
                    }
                    throw eMax;
                }
            });
            if (res.status === "skipped_in_flight" || res.status === "skipped_backoff" || res.status === "skipped_cadence") return false;
            lastLiveCallsApiAt = res.status === "fulfilled" ? Date.now() : 0;

            const seq = ++nextFeedSnapshotSeq;
            const patch = { snapshotSeq: seq };
            if (res.status === "fulfilled" && res.value) {
                const firstPage = res.value;
                const hasPaginationField = Boolean(firstPage && !Array.isArray(firstPage) && Object.prototype.hasOwnProperty.call(firstPage, "next"));
                const countDeclared = (firstPage && !Array.isArray(firstPage) && firstPage.count !== undefined && firstPage.count !== null && Number.isFinite(Number(firstPage.count)))
                    ? Number(firstPage.count) : null;
                let allCalls = unwrapApiList(firstPage).slice();
                let nextCallsUrl = (hasPaginationField && typeof firstPage.next === "string") ? firstPage.next : null;
                let callPages = 1;
                let allPagesOk = true;
                const CALL_PAGE_LIMIT = 40;
                const CALL_ROW_CAP = 1000;
                const visitedCallUrls = new Set();
                while (nextCallsUrl && callPages < CALL_PAGE_LIMIT) {
                    let resolvedCallUrl = null;
                    try {
                        const parsedCall = new URL(nextCallsUrl, "https://east-2.calltools.io");
                        if (parsedCall.origin === "https://east-2.calltools.io" && parsedCall.pathname.includes("/api/livephonecalls")) {
                            resolvedCallUrl = parsedCall.href;
                        }
                    } catch (_) {}
                    if (!resolvedCallUrl || visitedCallUrls.has(resolvedCallUrl)) {
                        if (resolvedCallUrl && visitedCallUrls.has(resolvedCallUrl)) allPagesOk = false;
                        break;
                    }
                    visitedCallUrls.add(resolvedCallUrl);
                    callPages++;
                    try {
                        const np = await readOnlyJsonGet(resolvedCallUrl);
                        allCalls = allCalls.concat(unwrapApiList(np));
                        nextCallsUrl = (!Array.isArray(np) && typeof np.next === "string") ? np.next : null;
                    } catch (ePage) { allPagesOk = false; break; }
                }
                const rowCapHit = allCalls.length > CALL_ROW_CAP;
                const retainedCalls = rowCapHit ? allCalls.slice(0, CALL_ROW_CAP) : allCalls;
                const pageGuardHit = Boolean(nextCallsUrl && callPages >= CALL_PAGE_LIMIT);
                const countMismatch = (countDeclared !== null && allPagesOk && !pageGuardHit && !rowCapHit) ? (allCalls.length !== countDeclared) : false;
                const callsDoneAt = Date.now();
                const comp = evaluateFeedCompleteness({
                    hasPaginationField: hasPaginationField,
                    terminalNull: nextCallsUrl === null,
                    allPagesOk: allPagesOk,
                    pageGuardHit: pageGuardHit,
                    rowCapHit: rowCapHit,
                    countMismatch: countMismatch
                });
                patch.livePhoneCalls = retainedCalls;
                patch.livePhoneCallsAt = callsDoneAt;
                patch.livePhoneCallsError = null;
                patch.livePhoneCallsSource = "API_LIVEPHONECALLS";
                patch.livePhoneCallsMeta = {
                    snapshotSeq: seq,
                    source: "API_LIVEPHONECALLS",
                    fetchStartedAt: now,
                    fetchCompletedAt: callsDoneAt,
                    pagesFetched: callPages,
                    pageLimit: CALL_PAGE_LIMIT,
                    nextPending: Boolean(nextCallsUrl),
                    pageGuardHit: pageGuardHit,
                    rawCount: allCalls.length,
                    retainedCount: retainedCalls.length,
                    rowCapHit: rowCapHit,
                    countDeclared: countDeclared,
                    countMismatch: countMismatch,
                    completeness: comp
                };
                updateApiDomainCompleteness("live_calls", comp, callsDoneAt);
            } else if (res.status === "rejected") {
                const errMsg = String(res.error || (res.reason && res.reason.message) || "livephonecalls fetch failed");
                const storedLpc = readStoredSalesFeed();
                const hasFreshLpc = Boolean(storedLpc && storedLpc.livePhoneCallsAt && (Date.now() - Number(storedLpc.livePhoneCallsAt)) < 60000);
                const lpcErrs = apiDomainRegistry.live_calls ? Number(apiDomainRegistry.live_calls.consecutiveErrors || 0) : 2;
                if (lpcErrs >= 2 || !hasFreshLpc) {
                    patch.livePhoneCallsError = errMsg;
                    patch.livePhoneCallsMeta = {
                        snapshotSeq: seq,
                        source: "API_LIVEPHONECALLS",
                        fetchStartedAt: now,
                        fetchCompletedAt: Date.now(),
                        completeness: "UNAVAILABLE",
                        error: errMsg
                    };
                }
            }
            const pubStartLpc = Date.now();
            patch.apiFeedHealth = getApiFeedHealthSnapshot(pubStartLpc);
            if ((opts && opts.deferPersist) || _deferWorkforcePersist) {
                return { ok: res.status === "fulfilled", patch: patch, seq: seq, startedAt: now, latencyMs: res.latencyMs || (Date.now() - now) };
            }
            persistSalesFeedPayload(patch, "live_phone_calls_api");
            const pubMsLpc = Math.max(0, Date.now() - pubStartLpc);
            try {
                const tl = Array.isArray(window.__CT_EAST2_API_TIMELINE__) ? window.__CT_EAST2_API_TIMELINE__ : [];
                tl.push({ feedId: "live_calls", snapshotSeq: seq, requestStartedAt: now, completedAt: Date.now(), requestDurationMs: res.latencyMs || (Date.now() - now), publicationDurationMs: pubMsLpc, completeness: (patch.livePhoneCallsMeta && patch.livePhoneCallsMeta.completeness) || "UNKNOWN" });
                window.__CT_EAST2_API_TIMELINE__ = tl.slice(-20);
            } catch (_) {}
            return res.status === "fulfilled";
        } catch (err) {
            return false;
        } finally {
            liveCallsOnlyInFlight = false;
        }
    }

    async function pollAgentStatusesApi(forceNow, opts) {
        if (window.top !== window || isCallToolsLoginPage()) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        const now = Date.now();
        if (agentStatusesOnlyInFlight) return false;
        const agLatency = apiDomainRegistry.agent_statuses && apiDomainRegistry.agent_statuses.avgLatencyMs ? Number(apiDomainRegistry.agent_statuses.avgLatencyMs) : 0;
        const lpcSyncLatency = apiDomainRegistry.live_calls && apiDomainRegistry.live_calls.avgLatencyMs ? Number(apiDomainRegistry.live_calls.avgLatencyMs) : 0;
        const wfSyncLatencyAg = Math.max(agLatency, lpcSyncLatency);
        const adaptiveIntervalMs = Math.min(15000, Math.max(LIVE_CALLS_API_INTERVAL_MS, Math.round(wfSyncLatencyAg * 1.5)));
        if (!forceNow && lastAgentStatusesApiAt && (now - lastAgentStatusesApiAt) < adaptiveIntervalMs) return false;
        const curTokenSig = getCurrentSessionTokenSig();
        if (apiWorkforceAuthBackoffUntil > now && curTokenSig && curTokenSig === apiWorkforceBlockedTokenSig) return false;

        agentStatusesOnlyInFlight = true;
        try {
            if (!cachedStatusesMap) {
                const persistedSt = readPersistentStatusesCache();
                if (persistedSt) cachedStatusesMap = persistedSt;
            }
            if (!cachedStatusesMap || Object.keys(cachedStatusesMap).length === 0 || !cachedUsersMap) {
                try {
                    await pollReadOnlySupportingDomains(true);
                } catch (err) {
                    const preMsg = String(err && err.message ? err.message : err);
                    if (/invalidated/i.test(preMsg) || !isExtCtxValid()) {
                        handleRuntimeDegradation("CONTEXT_INVALIDATED", preMsg);
                    } else if (window.CT && window.CT.recordDiagnostic) {
                        window.CT.recordDiagnostic("content:supporting_domains", "SUPPORTING_PRESYNC_WARN", "warning", preMsg);
                    }
                }
                if (!cachedStatusesMap) {
                    const persistedStAfter = readPersistentStatusesCache();
                    if (persistedStAfter) cachedStatusesMap = persistedStAfter;
                }
            }
            const res = await acquireDomainFeed("agent_statuses", "/api/agentstatuses/", adaptiveIntervalMs, forceNow, async function () {
                try {
                    return await readOnlyJsonGet("https://east-2.calltools.io/api/agentstatuses/?page_size=max");
                } catch (eMaxAg) {
                    const msgAg = String(eMaxAg && eMaxAg.message ? eMaxAg.message : "");
                    if (msgAg.includes("HTTP 400") || msgAg.includes("HTTP 404")) {
                        try {
                            return await readOnlyJsonGet("https://east-2.calltools.io/api/agentstatuses/?page=1&page_size=250");
                        } catch (e250Ag) {
                            return await readOnlyJsonGet("https://east-2.calltools.io/api/agentstatuses/");
                        }
                    }
                    throw eMaxAg;
                }
            });
            if (res.status === "skipped_in_flight" || res.status === "skipped_backoff" || res.status === "skipped_cadence") return false;
            lastAgentStatusesApiAt = res.status === "fulfilled" ? Date.now() : 0;

            const seq = ++nextFeedSnapshotSeq;
            const patch = { snapshotSeq: seq };
            if (cachedUsersMap) patch.usersMap = cachedUsersMap;
            if (cachedStatusesMap) {
                patch.statusesMap = Object.assign({}, cachedStatusesMap);
                patch.statusFlags = (cachedStatusesMap.__flags && typeof cachedStatusesMap.__flags === "object") ? Object.assign({}, cachedStatusesMap.__flags) : {};
            }

            if (res.status === "fulfilled" && res.value) {
                const firstAgentPage = res.value;
                const hasAgPagination = Boolean(firstAgentPage && !Array.isArray(firstAgentPage) && Object.prototype.hasOwnProperty.call(firstAgentPage, "next"));
                const agCountDeclared = (firstAgentPage && !Array.isArray(firstAgentPage) && firstAgentPage.count !== undefined && firstAgentPage.count !== null && Number.isFinite(Number(firstAgentPage.count)))
                    ? Number(firstAgentPage.count) : null;
                let rawStatuses = unwrapApiList(firstAgentPage).slice();
                let nextAgentUrl = (hasAgPagination && typeof firstAgentPage.next === "string") ? firstAgentPage.next : null;
                let agentPages = 1;
                let agPagesOk = true;
                const AGENT_PAGE_LIMIT = 40;
                const AGENT_ROW_CAP = 1000;
                const visitedAgUrls = new Set();
                while (nextAgentUrl && agentPages < AGENT_PAGE_LIMIT) {
                    let resolvedAgUrl = null;
                    try {
                        const parsedAg = new URL(nextAgentUrl, "https://east-2.calltools.io");
                        if (parsedAg.origin === "https://east-2.calltools.io" && parsedAg.pathname.includes("/api/agentstatuses")) {
                            resolvedAgUrl = parsedAg.href;
                        }
                    } catch (_) {}
                    if (!resolvedAgUrl || visitedAgUrls.has(resolvedAgUrl)) {
                        if (resolvedAgUrl && visitedAgUrls.has(resolvedAgUrl)) agPagesOk = false;
                        break;
                    }
                    visitedAgUrls.add(resolvedAgUrl);
                    agentPages++;
                    try {
                        const ap = await readOnlyJsonGet(resolvedAgUrl);
                        rawStatuses = rawStatuses.concat(unwrapApiList(ap));
                        nextAgentUrl = (!Array.isArray(ap) && typeof ap.next === "string") ? ap.next : null;
                    } catch (eAg) { agPagesOk = false; break; }
                }
                const hasUnresolvedStatusId = rawStatuses.some(function (r) {
                    if (!r || r.agent_status_name) return false;
                    const st = r.agent_status;
                    if (st === null || st === undefined || st === "") return false;
                    if (typeof st === "object") return !(st.name || st.label) && !resolveAgentStatusLabel(st, cachedStatusesMap);
                    return !resolveAgentStatusLabel(st, cachedStatusesMap);
                });
                if (hasUnresolvedStatusId && (Date.now() - lastForcedStatusCatalogRetryAt) >= 15000) {
                    lastForcedStatusCatalogRetryAt = Date.now();
                    try {
                        await pollReadOnlySupportingDomains(true);
                    } catch (err) {
                        const recMsg = String(err && err.message ? err.message : err);
                        if (/invalidated/i.test(recMsg) || !isExtCtxValid()) {
                            handleRuntimeDegradation("CONTEXT_INVALIDATED", recMsg);
                        } else if (window.CT && window.CT.recordDiagnostic) {
                            window.CT.recordDiagnostic("content:status_catalog", "STATUS_CATALOG_RECOVERY_WARN", "warning", recMsg);
                        }
                    }
                    if (!cachedStatusesMap) {
                        const persistedRetry = readPersistentStatusesCache();
                        if (persistedRetry) cachedStatusesMap = persistedRetry;
                    }
                    if (cachedStatusesMap) {
                        patch.statusesMap = Object.assign({}, cachedStatusesMap);
                        patch.statusFlags = (cachedStatusesMap.__flags && typeof cachedStatusesMap.__flags === "object") ? Object.assign({}, cachedStatusesMap.__flags) : {};
                    }
                }
                const apiRows = rawStatuses.map(function (r) {
                    return normalizeApiAgentStatusRow(r, cachedUsersMap, cachedStatusesMap, Date.now());
                }).filter(Boolean);
                const agRowCapHit = apiRows.length > AGENT_ROW_CAP;
                const agRetained = agRowCapHit ? apiRows.slice(0, AGENT_ROW_CAP) : apiRows;
                const agPageGuardHit = Boolean(nextAgentUrl && agentPages >= AGENT_PAGE_LIMIT);
                const agCountMismatch = (agCountDeclared !== null && agPagesOk && !agPageGuardHit && !agRowCapHit) ? (rawStatuses.length !== agCountDeclared) : false;
                const agDoneAt = Date.now();
                const agComp = evaluateFeedCompleteness({
                    hasPaginationField: hasAgPagination,
                    terminalNull: nextAgentUrl === null,
                    allPagesOk: agPagesOk,
                    pageGuardHit: agPageGuardHit,
                    rowCapHit: agRowCapHit,
                    countMismatch: agCountMismatch
                });
                if (agRetained.length > 0 || agComp === "COMPLETE") {
                    patch.larAgents = agRetained;
                    patch.lastLarAt = agDoneAt;
                    patch.larObservedFromBg = false;
                    patch.larAgentsMeta = {
                        snapshotSeq: seq,
                        source: "API_AGENTSTATUSES",
                        fetchStartedAt: now,
                        fetchCompletedAt: agDoneAt,
                        pagesFetched: agentPages,
                        pageLimit: AGENT_PAGE_LIMIT,
                        nextPending: Boolean(nextAgentUrl),
                        pageGuardHit: agPageGuardHit,
                        rawCount: rawStatuses.length,
                        retainedCount: agRetained.length,
                        rowCapHit: agRowCapHit,
                        countDeclared: agCountDeclared,
                        countMismatch: agCountMismatch,
                        completeness: agComp
                    };
                }
                updateApiDomainCompleteness("agent_statuses", agComp, agDoneAt);
            } else if (res.status === "rejected") {
                const errMsg = String(res.error || (res.reason && res.reason.message) || "agentstatuses fetch failed");
                const storedAg = readStoredSalesFeed();
                const hasFreshAg = Boolean(storedAg && storedAg.lastLarAt && (Date.now() - Number(storedAg.lastLarAt)) < 60000);
                const agErrs = apiDomainRegistry.agent_statuses ? Number(apiDomainRegistry.agent_statuses.consecutiveErrors || 0) : 2;
                if (agErrs >= 2 || !hasFreshAg) {
                    patch.larAgentsMeta = {
                        snapshotSeq: seq,
                        source: "API_AGENTSTATUSES",
                        fetchStartedAt: now,
                        fetchCompletedAt: Date.now(),
                        completeness: "UNAVAILABLE",
                        error: errMsg
                    };
                }
            }
            const pubStartAg = Date.now();
            patch.apiFeedHealth = getApiFeedHealthSnapshot(pubStartAg);
            if ((opts && opts.deferPersist) || _deferWorkforcePersist) {
                return { ok: res.status === "fulfilled", patch: patch, seq: seq, startedAt: now, latencyMs: res.latencyMs || (Date.now() - now) };
            }
            persistSalesFeedPayload(patch, "agent_statuses_api");
            const pubMsAg = Math.max(0, Date.now() - pubStartAg);
            try {
                const tl = Array.isArray(window.__CT_EAST2_API_TIMELINE__) ? window.__CT_EAST2_API_TIMELINE__ : [];
                tl.push({ feedId: "agent_statuses", snapshotSeq: seq, requestStartedAt: now, completedAt: Date.now(), requestDurationMs: res.latencyMs || (Date.now() - now), publicationDurationMs: pubMsAg, completeness: (patch.larAgentsMeta && patch.larAgentsMeta.completeness) || "UNKNOWN" });
                window.__CT_EAST2_API_TIMELINE__ = tl.slice(-20);
            } catch (_) {}
            return res.status === "fulfilled";
        } catch (err) {
            return false;
        } finally {
            agentStatusesOnlyInFlight = false;
        }
    }

    let workforcePollInFlight = null;

    async function pollReadOnlyWorkforceApi(forceNow) {
        if (window.top !== window || isCallToolsLoginPage()) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        if (workforcePollInFlight) {
            const pendingResult = await workforcePollInFlight.catch(function () { return false; });
            if (!forceNow) return pendingResult;
        }
        const now = Date.now();
        // P1/P2/P3 supporting domains & campaigns run asynchronously without blocking P0 live feeds
        pollReadOnlySupportingDomains(forceNow).catch(function () {});
        pollCampaignStatusesApi(forceNow).catch(function () {});
        const saleGapCheckMs = forceNow ? 15000 : CALLS_SALE_API_INTERVAL_MS;
        if (!lastCallsSaleApiAt || (now - lastCallsSaleApiAt) >= saleGapCheckMs) {
            pollReadOnlySalesAndTagsApi(forceNow).catch(function () {});
        }
        try { pollLiveFilterCallsTelemetry(now, null, Boolean(forceNow)).catch(function () {}); } catch (_) {}
        // Poll Agent Statuses & Inbound Queues, then synchronize Live Phone Calls right after,
        // and persist Agent Statuses + Live Phone Calls atomically to eliminate split-brain updates.
        let agRes = null;
        let lpcRes = null;
        let iqOk = false;
        let agentPolledOk = false;
        const runLocked = (async function () {
            _deferWorkforcePersist = true;
            try {
                const primaryResults = await Promise.allSettled([
                    pollAgentStatusesApi(forceNow),
                    pollLiveCallsApi(forceNow),
                    pollInboundQueuesApi(forceNow)
                ]);
                agRes = (primaryResults[0] && primaryResults[0].status === "fulfilled") ? primaryResults[0].value : null;
                lpcRes = (primaryResults[1] && primaryResults[1].status === "fulfilled") ? primaryResults[1].value : null;
                iqOk = Boolean(primaryResults[2] && primaryResults[2].status === "fulfilled" && primaryResults[2].value === true);
                agentPolledOk = Boolean(agRes === true || (agRes && agRes.ok));
                if (!lpcRes) {
                    lpcRes = await pollLiveCallsApi(Boolean(forceNow || agentPolledOk)).catch(function () { return null; });
                }
                const lpcOkNow = Boolean(lpcRes === true || (lpcRes && lpcRes.ok));
                const agTsNow = (agRes && agRes.patch && agRes.patch.lastLarAt) ? Number(agRes.patch.lastLarAt) : 0;
                const lpcTsNow = (lpcRes && lpcRes.patch && lpcRes.patch.livePhoneCallsAt) ? Number(lpcRes.patch.livePhoneCallsAt) : 0;
                if (agentPolledOk && (!lpcOkNow || (agTsNow && lpcTsNow && Math.abs(agTsNow - lpcTsNow) > 2500))) {
                    if (agTsNow && lpcTsNow && agTsNow < lpcTsNow) {
                        const reSyncedAg = await pollAgentStatusesApi(true).catch(function () { return null; });
                        if (reSyncedAg && (reSyncedAg === true || reSyncedAg.ok)) agRes = reSyncedAg;
                    } else {
                        const reSyncedLpc = await pollLiveCallsApi(true).catch(function () { return null; });
                        if (reSyncedLpc && (reSyncedLpc === true || reSyncedLpc.ok)) lpcRes = reSyncedLpc;
                    }
                }
            } finally {
                _deferWorkforcePersist = false;
            }
        })();
        workforcePollInFlight = runLocked;
        try {
            await runLocked;
        } finally {
            if (workforcePollInFlight === runLocked) workforcePollInFlight = null;
        }
        if (agRes || lpcRes) {
            const agPatch = (agRes && typeof agRes === "object" && agRes.patch) ? agRes.patch : null;
            const lpcPatch = (lpcRes && typeof lpcRes === "object" && lpcRes.patch) ? lpcRes.patch : null;
            if (agPatch || lpcPatch) {
                const unifiedSeq = ++nextFeedSnapshotSeq;
                const unifiedPatch = Object.assign({}, agPatch || {}, lpcPatch || {}, {
                    snapshotSeq: unifiedSeq,
                    workforceBatchAt: Date.now(),
                    apiFeedHealth: getApiFeedHealthSnapshot(Date.now())
                });
                if (unifiedPatch.larAgentsMeta) unifiedPatch.larAgentsMeta = Object.assign({}, unifiedPatch.larAgentsMeta, { snapshotSeq: unifiedSeq });
                if (unifiedPatch.livePhoneCallsMeta) unifiedPatch.livePhoneCallsMeta = Object.assign({}, unifiedPatch.livePhoneCallsMeta, { snapshotSeq: unifiedSeq });
                persistSalesFeedPayload(unifiedPatch, "workforce_atomic_api");
                try {
                    const tl = Array.isArray(window.__CT_EAST2_API_TIMELINE__) ? window.__CT_EAST2_API_TIMELINE__ : [];
                    if (agRes && agPatch) {
                        tl.push({ feedId: "agent_statuses", snapshotSeq: unifiedSeq, requestStartedAt: agRes.startedAt || now, completedAt: Date.now(), requestDurationMs: agRes.latencyMs || 0, publicationDurationMs: 0, completeness: (agPatch.larAgentsMeta && agPatch.larAgentsMeta.completeness) || "UNKNOWN" });
                    }
                    if (lpcRes && lpcPatch) {
                        tl.push({ feedId: "live_calls", snapshotSeq: unifiedSeq, requestStartedAt: lpcRes.startedAt || now, completedAt: Date.now(), requestDurationMs: lpcRes.latencyMs || 0, publicationDurationMs: 0, completeness: (lpcPatch.livePhoneCallsMeta && lpcPatch.livePhoneCallsMeta.completeness) || "UNKNOWN" });
                    }
                    window.__CT_EAST2_API_TIMELINE__ = tl.slice(-20);
                } catch (_) {}
            }
        }
        const lpcOk = Boolean(lpcRes === true || (lpcRes && lpcRes.ok));
        return Boolean(lpcOk || agentPolledOk || iqOk);
    }

    const lftCallsCacheByFilter = new Map();
    const lftCountsByFilter = (function () {
        try {
            const st = readStoredSalesFeed();
            const map = (st && st.liveFilterApiByFilterId && typeof st.liveFilterApiByFilterId === "object") ? Object.assign({}, st.liveFilterApiByFilterId) : {};
            if (st && st.liveFilterApiTelemetry && st.liveFilterApiTelemetry.filterId && !map[String(st.liveFilterApiTelemetry.filterId)]) {
                map[String(st.liveFilterApiTelemetry.filterId)] = st.liveFilterApiTelemetry;
            }
            return map;
        } catch (err) {
            return {};
        }
    })();
    let lastPolledPrimaryFid = "";
    const API_FILTER_BASELINES_KEY = "ct_east2_api_filter_baselines_v1";
    const API_TRANSITION_SEQ_KEY = "ct_east2_api_transition_seq_v1";
    let lftTransitionSeq = (function () {
        try { return Number(localStorage.getItem(API_TRANSITION_SEQ_KEY) || 0) || 0; } catch (_) { return 0; }
    })();
    function nextApiTransitionSeq() {
        const nowFloor = Date.now() * 100;
        lftTransitionSeq = Math.max(lftTransitionSeq + 1, nowFloor);
        try { localStorage.setItem(API_TRANSITION_SEQ_KEY, String(lftTransitionSeq)); } catch (_) {}
        return lftTransitionSeq;
    }
    const lastApiFilterByCid = (function () {
        try {
            const raw = JSON.parse(localStorage.getItem(API_FILTER_BASELINES_KEY) || "{}");
            return (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
        } catch (_) { return {}; }
    })();
    function persistApiFilterBaselines() {
        try { localStorage.setItem(API_FILTER_BASELINES_KEY, JSON.stringify(lastApiFilterByCid)); } catch (_) {}
        {
            const payload = {};
            payload[API_FILTER_BASELINES_KEY] = lastApiFilterByCid;
            payload[API_TRANSITION_SEQ_KEY] = lftTransitionSeq;
            safeExtStorageSet(payload, "api_filter_baselines");
        }
    }
    safeExtStorageGet([API_FILTER_BASELINES_KEY, API_TRANSITION_SEQ_KEY], function (items) {
        if (!items) return;
        if (items[API_TRANSITION_SEQ_KEY] && Number(items[API_TRANSITION_SEQ_KEY]) > lftTransitionSeq) {
            lftTransitionSeq = Number(items[API_TRANSITION_SEQ_KEY]);
        }
        const storedBase = items[API_FILTER_BASELINES_KEY];
        if (storedBase && typeof storedBase === "object") {
            Object.keys(storedBase).forEach(function (cidKey) {
                const inc = storedBase[cidKey];
                const cur = lastApiFilterByCid[cidKey];
                if (inc && (!cur || Number(inc.observedAt || inc.updatedAt || 0) > Number(cur.observedAt || cur.updatedAt || 0))) {
                    lastApiFilterByCid[cidKey] = inc;
                }
            });
        }
    }, "api_filter_baselines_init");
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

    let cachedInventoryMeta = null;

    function classifyLftCallOutcome(c) {
        const sd = String(c && c.system_disposition !== undefined && c.system_disposition !== null ? c.system_disposition : "").trim();
        const sdLow = sd.toLowerCase();
        if (/abandon/i.test(sdLow)) {
            return { cat: "A", isTerminal: true, rawDisp: sd || null };
        }
        if (sd === "Answered Human Agentconnect" || (/^answered\s+human/i.test(sdLow) && !/abandon|no\s*agent/i.test(sdLow)) || (sdLow === "answered" && Boolean(c && c.app_user))) {
            return { cat: "H", isTerminal: true, rawDisp: sd || null };
        }
        if (/^(?:answered\s*machine|machine|voicemail|amd)\b/i.test(sdLow)) {
            return { cat: "M", isTerminal: true, rawDisp: sd || null };
        }
        if (/^(?:no\s*answer|noanswer|busy|failed|cancel|congestion|chanunavail|disconnected|operator|fax|dnc|do\s*not\s*call|blocked|rejected|time\s*out|timeout|unreachable|invalid\s*number|answered\s*no\s*agent|normal\s*clearing|originator\s*cancel|voicemail\s*drop|hung\s*up|hangup|ring\s*no\s*answer)\b/i.test(sdLow) || (sdLow === "answered" && !(c && c.app_user))) {
            return { cat: "O", isTerminal: true, rawDisp: sd || null };
        }
        return { cat: "U", isTerminal: false, rawDisp: sd || null };
    }

    function computePassesFromCompactCalls(callsById) {
        const timedCalls = [];
        let hasExplicitPass = false;
        callsById.forEach(tc => {
            if (!tc) return;
            if (tc.explicitPass !== null && tc.explicitPass !== undefined && Number.isFinite(Number(tc.explicitPass)) && Number(tc.explicitPass) > 0) {
                hasExplicitPass = true;
            }
            if (tc.ts > 0) timedCalls.push(tc);
        });
        timedCalls.sort((a, b) => (a.ts - b.ts) || (a.id - b.id));
        const passes = [];
        if (timedCalls.length === 0) return { passes, method: "UNAVAILABLE" };

        if (hasExplicitPass && timedCalls.every(tc => tc.explicitPass !== null && tc.explicitPass !== undefined)) {
            const byPass = new Map();
            timedCalls.forEach(tc => {
                const pNum = Math.max(1, Math.trunc(Number(tc.explicitPass)));
                if (!byPass.has(pNum)) {
                    byPass.set(pNum, {
                        passNumber: pNum,
                        startMs: tc.ts,
                        endMs: tc.ts,
                        dials: 0,
                        humanConnects: 0,
                        machineConnects: 0,
                        otherNoTalk: 0,
                        unknownOutcomes: 0,
                        totalConnected: 0,
                        abandoned: 0
                    });
                }
                const cur = byPass.get(pNum);
                cur.startMs = Math.min(cur.startMs, tc.ts);
                cur.endMs = Math.max(cur.endMs, tc.ts);
                cur.dials++;
                if (tc.cat === "H") { cur.humanConnects++; cur.totalConnected++; }
                else if (tc.cat === "M") { cur.machineConnects++; cur.totalConnected++; }
                else if (tc.cat === "A") { cur.abandoned++; }
                else if (tc.cat === "O") { cur.otherNoTalk++; }
                else { cur.unknownOutcomes++; }
            });
            return {
                passes: Array.from(byPass.values()).sort((a, b) => a.passNumber - b.passNumber),
                method: "API_PASS_FIELD"
            };
        }

        let cur = {
            passNumber: 1,
            startMs: timedCalls[0].ts,
            endMs: timedCalls[0].ts,
            dials: 0,
            humanConnects: 0,
            machineConnects: 0,
            otherNoTalk: 0,
            unknownOutcomes: 0,
            totalConnected: 0,
            abandoned: 0
        };
        for (let i = 0; i < timedCalls.length; i++) {
            const tc = timedCalls[i];
            if (i > 0 && (tc.ts - cur.endMs) >= 5 * 60 * 1000) {
                passes.push(cur);
                cur = {
                    passNumber: passes.length + 1,
                    startMs: tc.ts,
                    endMs: tc.ts,
                    dials: 0,
                    humanConnects: 0,
                    machineConnects: 0,
                    otherNoTalk: 0,
                    unknownOutcomes: 0,
                    totalConnected: 0,
                    abandoned: 0
                };
            }
            cur.endMs = Math.max(cur.endMs, tc.ts);
            cur.dials++;
            if (tc.cat === "H") { cur.humanConnects++; cur.totalConnected++; }
            else if (tc.cat === "M") { cur.machineConnects++; cur.totalConnected++; }
            else if (tc.cat === "A") { cur.abandoned++; }
            else if (tc.cat === "O") { cur.otherNoTalk++; }
            else { cur.unknownOutcomes++; }
        }
        passes.push(cur);
        return { passes, method: "IDLE_GAP_5M" };
    }

    function compactApiCallRecord(c) {
        const cls = classifyLftCallOutcome(c);
        const tsRaw = c && (c.start || c.created_on || c.created);
        const tsParsed = tsRaw ? Date.parse(tsRaw) : 0;
        const ts = Number.isFinite(tsParsed) && tsParsed > 0 ? tsParsed : 0;
        const rawPass = c && (c.pass_number !== undefined && c.pass_number !== null ? c.pass_number : (c.pass !== undefined && c.pass !== null ? c.pass : (c.round !== undefined && c.round !== null ? c.round : null)));
        const expPass = (rawPass !== null && Number.isFinite(Number(rawPass)) && Number(rawPass) > 0) ? Math.trunc(Number(rawPass)) : null;
        return {
            id: Number(c.id),
            ts: ts,
            contactId: (c && c.contact !== undefined && c.contact !== null && String(c.contact).trim() !== "") ? String(c.contact).trim() : null,
            cat: cls.cat,
            isTerminal: cls.isTerminal,
            rawDisp: cls.cat === "U" ? cls.rawDisp : null,
            explicitPass: expPass
        };
    }

    function summarizeCompactCallCache(fCache, apiDials, apiHuman, apiMachine, apiAbandoned) {
        let h = 0, m = 0, o = 0, a = 0, u = 0;
        const contactIds = new Set();
        const callIds = new Set();
        const unknownSlugs = {};
        let minPendingId = Infinity;
        const recentPendingCutoff = Date.now() - 180000;
        fCache.callsById.forEach(tc => {
            if (!tc) return;
            callIds.add(String(tc.id));
            if (tc.contactId) contactIds.add(tc.contactId);
            if (tc.cat === "H") h++;
            else if (tc.cat === "M") m++;
            else if (tc.cat === "A") a++;
            else if (tc.cat === "O") o++;
            else {
                u++;
                if (tc.rawDisp) unknownSlugs[tc.rawDisp] = (unknownSlugs[tc.rawDisp] || 0) + 1;
            }
            if (!tc.isTerminal || (tc.ts > 0 && tc.ts >= recentPendingCutoff)) {
                if (tc.id < minPendingId) minPendingId = tc.id;
            }
        });
        const paginatedTotal = h + m + o + a + u;
        const isFullyPaginated = Boolean(fCache.complete && !fCache.partial && !fCache.pageFailed && !fCache.loopDetected && !fCache.truncated);
        const refDials = Number.isFinite(Number(apiDials)) ? Number(apiDials) : paginatedTotal;
        const delta = paginatedTotal - refDials;
        const tol = Math.max(5, Math.ceil(Math.max(1, refDials) * 0.002));
        const hasBigDelta = refDials > 0 ? Math.abs(delta) > tol : paginatedTotal > tol;

        let reconStatus = "AWAITING";
        let reconReason = "Waiting for per-call log";
        if (fCache.truncated) {
            reconStatus = "TRUNCATED";
            reconReason = "Pagination limit reached (" + paginatedTotal + " of " + refDials + " calls fetched)";
        } else if (fCache.pageFailed || fCache.loopDetected) {
            reconStatus = "PARTIAL";
            reconReason = fCache.errorReason || ("Incomplete call log (" + paginatedTotal + " of " + refDials + " calls fetched)");
        } else if (!isFullyPaginated) {
            reconStatus = "PAGINATING";
            reconReason = "Syncing per-call breakdown (" + paginatedTotal + " of " + refDials + " calls fetched)";
        } else if (hasBigDelta) {
            reconStatus = "DISCREPANCY";
            reconReason = "Paginated log (" + paginatedTotal + ") differs from count endpoint (" + refDials + ") by " + (delta > 0 ? "+" : "") + delta + " calls";
        } else {
            reconStatus = "IN_SYNC";
            reconReason = delta === 0
                ? ("Matched (" + paginatedTotal + " / " + refDials + ")")
                : ("Matched within active dial window (" + paginatedTotal + " / " + refDials + ", " + (delta > 0 ? "+" : "") + delta + " live)");
        }

        const effectiveComplete = Boolean(isFullyPaginated && reconStatus === "IN_SYNC");
        const effDials = effectiveComplete ? paginatedTotal : refDials;
        const effHuman = effectiveComplete ? h : (Number.isFinite(Number(apiHuman)) ? Number(apiHuman) : h);
        const effMachine = effectiveComplete ? m : (Number.isFinite(Number(apiMachine)) ? Number(apiMachine) : m);
        const effAbandoned = effectiveComplete ? a : (Number.isFinite(Number(apiAbandoned)) ? Number(apiAbandoned) : a);
        const effOther = effectiveComplete ? o : null;
        const effUnknown = effectiveComplete ? u : null;

        return {
            paginatedTotal,
            apiDials: refDials,
            dials: effDials,
            human: effHuman,
            machine: effMachine,
            otherNoTalk: effOther,
            abandoned: effAbandoned,
            unknown: effUnknown,
            perCallHuman: h,
            perCallMachine: m,
            perCallOther: o,
            perCallAbandoned: a,
            perCallUnknown: u,
            delta,
            tol,
            effectiveComplete,
            reconStatus,
            reconReason,
            unknownSlugs,
            callIds,
            contactIds,
            minPendingId: Number.isFinite(minPendingId) ? minPendingId : null
        };
    }

    function publishLftMemoryCohort(fid, nyDate, obsAt, summary) {
        try {
            if (typeof window === "undefined") return;
            if (!window.__CT_EAST2_LFT_COHORTS__) window.__CT_EAST2_LFT_COHORTS__ = Object.create(null);
            window.__CT_EAST2_LFT_COHORTS__[String(fid)] = {
                filterId: String(fid),
                nyDate: nyDate,
                observedAt: obsAt,
                complete: Boolean(summary && summary.effectiveComplete),
                totalCalls: summary ? summary.paginatedTotal : 0,
                callIds: summary ? summary.callIds : new Set(),
                contactIds: summary ? summary.contactIds : new Set()
            };
        } catch (_) {}
    }

    function computeLftWilsonLcb(human, dials, z = 1.96) {
        if (!Number.isFinite(dials) || dials <= 0 || !Number.isFinite(human) || human < 0 || human > dials) return null;
        const p = human / dials;
        const z2 = z * z;
        const denom = 1 + z2 / dials;
        const center = p + z2 / (2 * dials);
        const radius = z * Math.sqrt((p * (1 - p) + z2 / (4 * dials)) / dials);
        return Math.max(0, ((center - radius) / denom) * 100);
    }

    async function pollLiveFilterCallsTelemetry(now, recentSaleCalls, forceRefresh) {
        if (lftApiInFlight) return;
        const campList = Array.isArray(cachedCampaignRows) ? cachedCampaignRows : [];
        const activeCamps = campList.filter(c => c && (c.active === true || c.__operational === true || /running|active/i.test(String(c.state || ""))));
        const targetCamps = (activeCamps.length > 0 ? activeCamps : (campList[0] ? [campList[0]] : [])).slice(0, 4);
        const primaryCamp = targetCamps[0] || null;
        const cid = primaryCamp && (primaryCamp.rawId || primaryCamp.id) ? String(primaryCamp.rawId || primaryCamp.id).replace(/[^0-9]/g, "") : "";
            if (!cid) return;
        if (!cid) return;
        const primaryFidHint = primaryCamp && primaryCamp.liveFilterId ? String(primaryCamp.liveFilterId).trim() : "";
        const filterSwitched = Boolean(primaryFidHint && (primaryFidHint !== lastPolledPrimaryFid || !lftCountsByFilter[primaryFidHint]));
        if (!filterSwitched && lastLftApiAt && (now - lastLftApiAt) < (forceRefresh ? 4000 : 10000)) return;
        lftApiInFlight = true;
        lastLftApiAt = now;
        try {
            if (targetCamps.length > 1) {
                for (let ecIdx = 1; ecIdx < targetCamps.length; ecIdx++) {
                    if (globalCallsRateLimitUntil > Date.now()) break;
                    const extraCamp = targetCamps[ecIdx];
                    const ecid = (extraCamp && (extraCamp.rawId || extraCamp.id)) ? String(extraCamp.rawId || extraCamp.id).replace(/[^0-9]/g, "") : "";
                    if (!ecid) continue;
                    try {
                        const edet = await readOnlyJsonGet("https://east-2.calltools.io/api/campaigns/" + encodeURIComponent(ecid) + "/");
                        const efid = (edet && edet.live_filter !== undefined && edet.live_filter !== null) ? String(edet.live_filter).trim() : "";
                        if (!efid) continue;
                        cachedCampaignDetailsById[ecid] = edet;
                        const existingEx = lftCountsByFilter[efid];
                        if (!existingEx || (Date.now() - Number(existingEx.observedAt || 0)) >= 30000) {
                            const ecBase = "https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(efid) + "&start__date_local_today=true&page_size=1";
                            const edLf = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/" + encodeURIComponent(efid) + "/").catch(() => null);
                            const edD = await readOnlyJsonGet(ecBase);
                            const dCnt = Number(edD && edD.count ? edD.count : 0);
                            const edH = dCnt > 0 ? await readOnlyJsonGet(ecBase + "&system_disposition=Answered+Human+Agentconnect") : null;
                            const edM = dCnt > 0 ? await readOnlyJsonGet(ecBase + "&system_disposition=Answered+Machine") : null;
                            const edA = dCnt > 0 ? await readOnlyJsonGet(ecBase + "&system_disposition=Answered+Human+Abandoned") : null;
                            const hCnt = Number(edH && edH.count ? edH.count : 0);
                            const mCnt = Number(edM && edM.count ? edM.count : 0);
                            const aCnt = Number(edA && edA.count ? edA.count : 0);
                            lftCountsByFilter[efid] = Object.assign({}, existingEx || {}, {
                                campaignId: ecid,
                                campaignName: edet.name || "",
                                filterId: efid,
                                filterName: (edLf && edLf.name) ? String(edLf.name).trim() : ((cachedFiltersMap && cachedFiltersMap[efid]) || (existingEx && existingEx.filterName) || ("Filter #" + efid)),
                                filterCount: (edLf && edLf.count !== undefined && edLf.count !== null) ? Math.max(0, Number(edLf.count)) : (existingEx ? existingEx.filterCount : null),
                                isComplete: Boolean(existingEx && existingEx.passesComplete),
                                dials: dCnt,
                                humanConnects: hCnt,
                                machineConnects: mCnt,
                                connectedTotal: hCnt + mCnt,
                                abandoned: aCnt,
                                observedAt: Date.now(),
                                source: "API_CALLS_LIVE_FILTER"
                            });
                        }
                    } catch (eExtra) {
                        if (eExtra && (eExtra.httpStatus === 401 || eExtra.httpStatus === 429 || eExtra.errorCategory === "AUTH" || eExtra.errorCategory === "RATE_LIMIT")) break;
                    }
                }
            }
            const campDetail = await readOnlyJsonGet("https://east-2.calltools.io/api/campaigns/" + encodeURIComponent(cid) + "/");
            if (!campDetail || typeof campDetail !== "object") return;
            if (campDetail.id !== undefined && campDetail.id !== null && String(campDetail.id).trim() !== cid) return;
            cachedCampaignDetailsById[cid] = campDetail;

            const fid = (campDetail.live_filter !== undefined && campDetail.live_filter !== null) ? String(campDetail.live_filter).trim() : "";
            if (fid) lastPolledPrimaryFid = fid;
            if (!fid) {
                const fastObservedAt = Date.now();
                const prevApiState = lastApiFilterByCid[cid] || null;
                const obsSeq = nextApiTransitionSeq();
                if (prevApiState && ((prevApiState.observedAt && fastObservedAt < Number(prevApiState.observedAt)) || (prevApiState.snapshotSeq && obsSeq <= Number(prevApiState.snapshotSeq)))) {
                    return;
                }
                if (prevApiState && prevApiState.verified && prevApiState.fid) {
                    let prevLfDetail = null;
                    try {
                        const pRes = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/" + encodeURIComponent(prevApiState.fid) + "/");
                        if (pRes && (pRes.id === undefined || pRes.id === null || String(pRes.id).trim() === String(prevApiState.fid))) {
                            prevLfDetail = pRes;
                        }
                    } catch (_) {}
                    const prevName = (prevLfDetail && prevLfDetail.name) ? String(prevLfDetail.name) : (prevApiState.fname || (cachedFiltersMap && cachedFiltersMap[prevApiState.fid]) || ("Filter #" + prevApiState.fid));
                    const prevCount = (prevLfDetail && prevLfDetail.count !== undefined && prevLfDetail.count !== null) ? Number(prevLfDetail.count) : prevApiState.availCount;
                    const removalTransition = {
                        seq: obsSeq,
                        snapshotSeq: obsSeq,
                        campaignId: cid,
                        campaignName: campDetail.name || ("Campaign #" + cid),
                        previousFilterId: prevApiState.fid,
                        previousFilterName: prevName,
                        previousCount: prevCount,
                        currentFilterId: null,
                        currentFilterName: "None",
                        currentCount: null,
                        timestamp: fastObservedAt,
                        observedAt: fastObservedAt,
                        source: "API_CAMPAIGNS",
                        verificationState: "VERIFIED"
                    };
                    lastApiFilterByCid[cid] = {
                        campaignId: cid,
                        fid: "",
                        filterId: null,
                        fname: "None",
                        availCount: null,
                        ignoreTzCount: null,
                        snapshotSeq: obsSeq,
                        observedAt: fastObservedAt,
                        updatedAt: fastObservedAt,
                        source: "API_CAMPAIGNS",
                        verified: true
                    };
                    persistApiFilterBaselines();
                    const storedForRemoval = readStoredSalesFeed();
                    const existingRemTrans = Array.isArray(storedForRemoval.recentApiTransitions) ? storedForRemoval.recentApiTransitions.slice(-24) : [];
                    existingRemTrans.push(removalTransition);
                    persistSalesFeedPayload({
                        campaignLiveFilterApi: {
                            campaignId: cid,
                            campaignName: campDetail.name || "",
                            filterId: null,
                            filterName: null,
                            filterCount: null,
                            ignoreTimeZoneCount: null,
                            snapshotSeq: obsSeq,
                            verificationState: "VERIFIED",
                            observedAt: fastObservedAt
                        },
                        recentApiTransitions: existingRemTrans.slice(-25)
                    }, "api_calls_live_filter_fast");
                }
                return;
            }

            let lfDetail = null;
            try {
                const lfRes = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/" + encodeURIComponent(fid) + "/");
                const lfCand = (lfRes && typeof lfRes === "object" && Array.isArray(lfRes.results) && lfRes.id === undefined)
                    ? lfRes.results.find(x => x && String(x.id) === fid)
                    : lfRes;
                if (lfCand && typeof lfCand === "object" && (lfCand.id === undefined || lfCand.id === null || String(lfCand.id).trim() === fid)) {
                    lfDetail = lfCand;
                }
            } catch (eLf) {}
            if (!lfDetail) return;

            const fname = lfDetail.name ? String(lfDetail.name).trim() : ((cachedFiltersMap && cachedFiltersMap[fid]) ? String(cachedFiltersMap[fid]).trim() : "");
            if (!fname) return;
            const availCount = (lfDetail.count !== undefined && lfDetail.count !== null && Number.isFinite(Number(lfDetail.count))) ? Math.max(0, Number(lfDetail.count)) : null;
            const ignoreTzCount = (lfDetail.ignore_time_zone_count !== undefined && lfDetail.ignore_time_zone_count !== null && Number.isFinite(Number(lfDetail.ignore_time_zone_count)))
                ? Math.max(0, Number(lfDetail.ignore_time_zone_count))
                : ((lfDetail.contacts !== undefined && lfDetail.contacts !== null && Number.isFinite(Number(lfDetail.contacts))) ? Math.max(0, Number(lfDetail.contacts)) : null);
            const fastObservedAt = Date.now();
            const obsSeq = nextApiTransitionSeq();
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
                        active: lfDetail.active !== false,
                        count: availCount !== null ? availCount : prevEx.count,
                        totalCount: ignoreTzCount !== null ? ignoreTzCount : prevEx.totalCount,
                        observedAt: fastObservedAt,
                        source: "API_LIVEFILTERS"
                    });
                    inv.lastObservedAt = fastObservedAt;
                    localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(inv));
                } catch (eInv) {}
            }

            const prevApiState = lastApiFilterByCid[cid] || null;
            if (prevApiState && ((prevApiState.observedAt && fastObservedAt < Number(prevApiState.observedAt)) || (prevApiState.snapshotSeq && obsSeq <= Number(prevApiState.snapshotSeq)))) {
                return;
            }
            let newTransition = null;
            if (!prevApiState || !prevApiState.verified) {
                lastApiFilterByCid[cid] = {
                    campaignId: cid,
                    fid,
                    filterId: fid,
                    fname,
                    availCount,
                    ignoreTzCount,
                    snapshotSeq: obsSeq,
                    observedAt: fastObservedAt,
                    updatedAt: fastObservedAt,
                    source: "API_CAMPAIGNS",
                    verified: true
                };
                persistApiFilterBaselines();
            } else if (String(prevApiState.fid || "") !== fid) {
                let prevLfDetail = null;
                if (prevApiState.fid) {
                    try {
                        const pRes = await readOnlyJsonGet("https://east-2.calltools.io/api/livefilters/" + encodeURIComponent(prevApiState.fid) + "/");
                        if (pRes && (pRes.id === undefined || pRes.id === null || String(pRes.id).trim() === String(prevApiState.fid))) {
                            prevLfDetail = pRes;
                        }
                    } catch (eP) {}
                }
                const prevName = prevApiState.fid
                    ? ((prevLfDetail && prevLfDetail.name) ? String(prevLfDetail.name).trim() : (prevApiState.fname || (cachedFiltersMap && cachedFiltersMap[prevApiState.fid]) || ("Filter #" + prevApiState.fid)))
                    : "None";
                const prevCount = prevApiState.fid
                    ? ((prevLfDetail && prevLfDetail.count !== undefined && prevLfDetail.count !== null) ? Number(prevLfDetail.count) : prevApiState.availCount)
                    : null;
                newTransition = {
                    seq: obsSeq,
                    snapshotSeq: obsSeq,
                    campaignId: cid,
                    campaignName: campDetail.name || ("Campaign #" + cid),
                    previousFilterId: prevApiState.fid || null,
                    previousFilterName: prevName,
                    previousCount: prevCount,
                    currentFilterId: fid,
                    currentFilterName: fname || ("Filter #" + fid),
                    currentCount: availCount,
                    timestamp: fastObservedAt,
                    observedAt: fastObservedAt,
                    source: "API_CAMPAIGNS",
                    verificationState: "VERIFIED"
                };
                lastApiFilterByCid[cid] = {
                    campaignId: cid,
                    fid,
                    filterId: fid,
                    fname,
                    availCount,
                    ignoreTzCount,
                    snapshotSeq: obsSeq,
                    observedAt: fastObservedAt,
                    updatedAt: fastObservedAt,
                    source: "API_CAMPAIGNS",
                    verified: true
                };
                persistApiFilterBaselines();
            } else {
                lastApiFilterByCid[cid].campaignId = cid;
                lastApiFilterByCid[cid].filterId = fid;
                lastApiFilterByCid[cid].fname = fname || prevApiState.fname;
                if (availCount !== null) lastApiFilterByCid[cid].availCount = availCount;
                if (ignoreTzCount !== null) lastApiFilterByCid[cid].ignoreTzCount = ignoreTzCount;
                lastApiFilterByCid[cid].snapshotSeq = obsSeq;
                lastApiFilterByCid[cid].observedAt = fastObservedAt;
                lastApiFilterByCid[cid].updatedAt = fastObservedAt;
                lastApiFilterByCid[cid].verified = true;
                persistApiFilterBaselines();
            }
            if (newTransition) {
                const storedEarly = readStoredSalesFeed();
                const earlyTransitions = Array.isArray(storedEarly.recentApiTransitions) ? storedEarly.recentApiTransitions.slice(-24) : [];
                const lastEarlyTr = earlyTransitions[earlyTransitions.length - 1];
                const isDupEarly = lastEarlyTr &&
                    String(lastEarlyTr.campaignId || "") === String(newTransition.campaignId || "") &&
                    String(lastEarlyTr.previousFilterId || "") === String(newTransition.previousFilterId || "") &&
                    String(lastEarlyTr.currentFilterId || "") === String(newTransition.currentFilterId || "") &&
                    Math.abs(Number(newTransition.observedAt || 0) - Number(lastEarlyTr.observedAt || 0)) < 15000;
                if (!isDupEarly) earlyTransitions.push(newTransition);
                persistSalesFeedPayload({
                    campaignLiveFilterApi: {
                        campaignId: cid,
                        campaignName: campDetail.name || "",
                        filterId: fid,
                        filterName: fname,
                        filterCount: availCount,
                        ignoreTimeZoneCount: ignoreTzCount,
                        observedAt: fastObservedAt
                    },
                    recentApiTransitions: earlyTransitions.slice(-25)
                }, "api_campaigns_live_filter");
            }

            // Phase 1: Paced authoritative /api/calls/ count queries for Today (plus 7D baseline every 5m)
            const countBase = "https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&page_size=1";
            const since7dIsoCur = new Date(Date.now() - 7 * 86400 * 1000).toISOString().slice(0, 19) + "Z";
            const cachedCur7d = cachedNb7dByFilter[fid];
            const needCur7d = forceRefresh || !cachedCur7d || (Date.now() - Number(cachedCur7d.ts || 0)) >= 300000;
            const nyDateCurCheck = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
            const existingFCache = lftCallsCacheByFilter.get(fid);
            let dCountRes = null, hCountRes = null, mCountRes = null, aCountRes = null;
            let p1PartialErr = null;
            try {
                dCountRes = await readOnlyJsonGet(countBase);
                const dNowTmp = Number(dCountRes && dCountRes.count ? dCountRes.count : 0);
                const prevCountsRec = lftCountsByFilter[fid];
                const canReuseRecentCounts = Boolean(
                    !forceRefresh &&
                    prevCountsRec &&
                    prevCountsRec.observedAt &&
                    (Date.now() - Number(prevCountsRec.observedAt || 0)) < 45000 &&
                    Math.abs(Number(prevCountsRec.dials || 0) - dNowTmp) <= Math.max(25, Math.ceil(dNowTmp * 0.02))
                );
                const canReuseCachedDisps = canReuseRecentCounts || Boolean(
                    !forceRefresh &&
                    existingFCache &&
                    existingFCache.nyDate === nyDateCurCheck &&
                    existingFCache.complete &&
                    existingFCache.callsById &&
                    Math.abs(existingFCache.callsById.size - dNowTmp) <= Math.max(25, Math.ceil(dNowTmp * 0.01)) &&
                    lftCountsByFilter[fid] &&
                    (Date.now() - Number(lftCountsByFilter[fid].observedAt || 0)) < 60000
                );
                if (dNowTmp > 0 && !canReuseCachedDisps) {
                    hCountRes = await readOnlyJsonGet(countBase + "&system_disposition=Answered+Human+Agentconnect");
                    mCountRes = await readOnlyJsonGet(countBase + "&system_disposition=Answered+Machine");
                    aCountRes = await readOnlyJsonGet(countBase + "&system_disposition=Answered+Human+Abandoned");
                }
            } catch (p1Err) {
                p1PartialErr = p1Err;
                const hasExistingValidCounts = Boolean(lftCountsByFilter[fid] && Number(lftCountsByFilter[fid].dials || 0) > 0);
                if (!dCountRes || dCountRes.count === undefined || dCountRes.count === null || hasExistingValidCounts) {
                    const errStatus = p1Err && p1Err.httpStatus ? Number(p1Err.httpStatus) : null;
                    persistSalesFeedPayload({
                        liveFilterApiError: {
                            filterId: fid,
                            campaignId: cid,
                            httpStatus: errStatus,
                            errorCategory: (p1Err && p1Err.errorCategory) || "API_ERROR",
                            message: String(p1Err && p1Err.message ? p1Err.message : "Failed to fetch /api/calls/ live filter counts"),
                            failedAt: Date.now()
                        }
                    }, "api_calls_live_filter_error");
                    return;
                }
            }
            const dials = Number(dCountRes && dCountRes.count ? dCountRes.count : 0);
            const cachedPreSum = (existingFCache && existingFCache.complete) ? summarizeCompactCallCache(existingFCache, dials, null, null, null) : null;
            const prevLftRec = lftCountsByFilter[fid];
            const humanConnects = hCountRes ? Number(hCountRes.count || 0) : (dials === 0 ? 0 : (cachedPreSum ? Number(cachedPreSum.human || 0) : (prevLftRec && prevLftRec.humanConnects != null ? Number(prevLftRec.humanConnects) : 0)));
            const machineConnects = mCountRes ? Number(mCountRes.count || 0) : (dials === 0 ? 0 : (cachedPreSum ? Number(cachedPreSum.machine || 0) : (prevLftRec && prevLftRec.machineConnects != null ? Number(prevLftRec.machineConnects) : 0)));
            const abandoned = aCountRes ? Number(aCountRes.count || 0) : (dials === 0 ? 0 : (cachedPreSum ? Number(cachedPreSum.abandoned || 0) : (prevLftRec && prevLftRec.abandoned != null ? Number(prevLftRec.abandoned) : 0)));

            if (needCur7d && globalCallsRateLimitUntil <= Date.now()) {
                try {
                    const d7C = await readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__gte=" + encodeURIComponent(since7dIsoCur) + "&page_size=1");
                    const d7TotalCur = Number(d7C && d7C.count ? d7C.count : 0);
                    const h7C = d7TotalCur > 0
                        ? await readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__gte=" + encodeURIComponent(since7dIsoCur) + "&system_disposition=Answered+Human+Agentconnect&page_size=1")
                        : null;
                    cachedNb7dByFilter[fid] = {
                        dials: d7TotalCur,
                        humanConnects: h7C ? Number(h7C.count || 0) : 0,
                        sales: 0,
                        ts: Date.now()
                    };
                    try { localStorage.setItem(NB_7D_CACHE_KEY, JSON.stringify(cachedNb7dByFilter)); } catch (_) {}
                } catch (_) {}
            }
            const cur7dData = cachedNb7dByFilter[fid] ? {
                filterId: fid,
                filterName: fname,
                dials: Number(cachedNb7dByFilter[fid].dials || 0),
                humanConnects: Number(cachedNb7dByFilter[fid].humanConnects || 0),
                connectRate: cachedNb7dByFilter[fid].dials > 0 ? (Number(cachedNb7dByFilter[fid].humanConnects || 0) / Number(cachedNb7dByFilter[fid].dials)) * 100 : null,
                wilsonLcb: computeLftWilsonLcb(Number(cachedNb7dByFilter[fid].humanConnects || 0), Number(cachedNb7dByFilter[fid].dials || 0)),
                observedAt: cachedNb7dByFilter[fid].ts || fastObservedAt
            } : null;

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
                fCache = {
                    nyDate: nyDateStr,
                    callsById: new Map(),
                    maxId: 0,
                    complete: false,
                    partial: false,
                    truncated: false,
                    pageFailed: false,
                    loopDetected: false,
                    errorReason: null,
                    pagesFetched: 0,
                    expectedTotalCount: dials,
                    lastFullRebuildAt: 0,
                    passes: [],
                    passMethod: "UNAVAILABLE"
                };
                lftCallsCacheByFilter.set(fid, fCache);
            }
            fCache.expectedTotalCount = dials;

            const fastSnapshotAt = Date.now();
            const preSummary = summarizeCompactCallCache(fCache, dials, humanConnects, machineConnects, abandoned);
            const fastComplete = Boolean(dials === 0 || preSummary.effectiveComplete);
            publishLftMemoryCohort(fid, nyDateStr, fastSnapshotAt, preSummary);
            const fastObj = {
                campaignId: cid,
                campaignName: campDetail.name || "",
                filterId: fid,
                filterName: fname,
                filterCount: availCount,
                ignoreTimeZoneCount: ignoreTzCount,
                isComplete: fastComplete,
                passesComplete: fastComplete,
                passesPartial: Boolean(dials > 0 && !fastComplete),
                dials: preSummary.dials,
                humanConnects: preSummary.human,
                machineConnects: preSummary.machine,
                otherNoTalk: preSummary.otherNoTalk,
                unknownOutcomes: preSummary.unknown,
                connectedTotal: (preSummary.human || 0) + (preSummary.machine || 0),
                abandoned: preSummary.abandoned,
                outcomes: {
                    total: preSummary.dials,
                    paginatedTotal: preSummary.paginatedTotal,
                    apiDials: preSummary.apiDials,
                    human: preSummary.human,
                    machine: preSummary.machine,
                    otherNoTalk: preSummary.otherNoTalk,
                    abandoned: preSummary.abandoned,
                    unknown: preSummary.unknown,
                    unknownSlugs: preSummary.unknownSlugs
                },
                reconciliation: {
                    status: dials === 0 ? "IN_SYNC" : preSummary.reconStatus,
                    reason: dials === 0 ? "Matched (0 / 0)" : preSummary.reconReason,
                    paginatedTotal: preSummary.paginatedTotal,
                    apiDials: preSummary.apiDials,
                    delta: preSummary.delta,
                    tolerance: preSummary.tol,
                    pagesFetched: fCache.pagesFetched || 0
                },
                cohortStats: {
                    complete: fastComplete,
                    totalCallIds: preSummary.callIds.size,
                    uniqueContacts: preSummary.contactIds.size,
                    observedAt: fastSnapshotAt
                },
                passSegmentationMethod: fCache.passMethod || "UNAVAILABLE",
                passes: fCache.passes || [],
                currentFilter7d: cur7dData,
                nextBestFilters: cachedNextBestFilters,
                inventoryMeta: cachedInventoryMeta,
                observedAt: fastSnapshotAt,
                source: "API_CALLS_LIVE_FILTER"
            };

            lftCountsByFilter[fid] = fastObj;
            const existingTransitions = Array.isArray(storedForSales.recentApiTransitions) ? storedForSales.recentApiTransitions.slice(-24) : [];
            if (newTransition) {
                const lastTr = existingTransitions[existingTransitions.length - 1];
                const isDupTr = lastTr &&
                    String(lastTr.campaignId || "") === String(newTransition.campaignId || "") &&
                    String(lastTr.previousFilterId || "") === String(newTransition.previousFilterId || "") &&
                    String(lastTr.currentFilterId || "") === String(newTransition.currentFilterId || "") &&
                    Math.abs(Number(newTransition.observedAt || 0) - Number(lastTr.observedAt || 0)) < 15000;
                if (!isDupTr) existingTransitions.push(newTransition);
            }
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
                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter),
                liveFilterApiError: p1PartialErr ? {
                    filterId: fid,
                    campaignId: cid,
                    httpStatus: p1PartialErr.httpStatus ? Number(p1PartialErr.httpStatus) : null,
                    errorCategory: p1PartialErr.errorCategory || "API_ERROR",
                    message: String(p1PartialErr.message || "Partial /api/calls/ live filter counts"),
                    failedAt: Date.now()
                } : null
            }, "api_calls_live_filter_fast");

            // Background Comparable Filter Scan (paused while active filter pagination is incomplete or rate-limited)
            const activeFilterComplete = Boolean((lftCountsByFilter[fid] && lftCountsByFilter[fid].isComplete) || dials === 0);
            if (!lftNbInFlight && activeFilterComplete && calls429Consecutive === 0 && globalCallsRateLimitUntil <= Date.now() && (!lastNextBestApiAt || (Date.now() - lastNextBestApiAt) >= (forceRefresh ? 30000 : 300000))) {
                lftNbInFlight = true;
                (async function () {
                    try {
                        let invRaw = {};
                        try { invRaw = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}"); } catch (e) {}
                        if (!invRaw.items || typeof invRaw.items !== "object") invRaw.items = {};
                        try {
                            const lfRows = [];
                            const seenLfIds = new Set();
                            let lfUrl = "https://east-2.calltools.io/api/livefilters/?active=true&page_size=100";
                            const visitedLfUrls = new Set();
                            let lfPages = 0;
                            let lfLoopDetected = false;
                            let lfPageFailed = false;
                            let lfErrorReason = null;
                            const MAX_LF_SAFE_PAGES = 200;
                            while (lfUrl && lfPages < MAX_LF_SAFE_PAGES) {
                                if (visitedLfUrls.has(lfUrl)) {
                                    lfLoopDetected = true;
                                    lfErrorReason = "Pagination loop detected on /api/livefilters/ page " + (lfPages + 1);
                                    break;
                                }
                                visitedLfUrls.add(lfUrl);
                                lfPages += 1;
                                const lfResp = await readOnlyJsonGet(lfUrl);
                                if (!lfResp || typeof lfResp !== "object" || (!Array.isArray(lfResp.results) && !Array.isArray(lfResp))) {
                                    lfPageFailed = true;
                                    lfErrorReason = "Malformed /api/livefilters/ response on page " + lfPages;
                                    break;
                                }
                                unwrapApiList(lfResp).forEach(r => {
                                    if (!r || !r.id) return;
                                    const rk = String(r.id);
                                    if (!seenLfIds.has(rk)) {
                                        seenLfIds.add(rk);
                                        lfRows.push(r);
                                    }
                                });
                                const nextLfUrl = (lfResp && typeof lfResp.next === "string" && lfResp.next.trim()) ? lfResp.next.trim() : null;
                                if (!nextLfUrl) {
                                    lfUrl = null;
                                } else {
                                    try {
                                        const parsedLf = new URL(nextLfUrl, "https://east-2.calltools.io");
                                        if (parsedLf.origin === "https://east-2.calltools.io") {
                                            lfUrl = parsedLf.href;
                                        } else {
                                            lfPageFailed = true;
                                            lfErrorReason = "Cross-origin /api/livefilters/ next URL rejected";
                                            break;
                                        }
                                    } catch (_) {
                                        lfPageFailed = true;
                                        lfErrorReason = "Malformed /api/livefilters/ next URL";
                                        break;
                                    }
                                }
                            }
                            const lfHitCeiling = Boolean(lfUrl && lfPages >= MAX_LF_SAFE_PAGES);
                            const scanTs = Date.now();
                            lfRows.forEach(lf => {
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
                            invRaw.paginationStatus = lfPageFailed ? "FAILED" : ((lfLoopDetected || lfHitCeiling) ? "INCOMPLETE" : "COMPLETE");
                            invRaw.paginationPages = lfPages;
                            invRaw.paginationLoop = lfLoopDetected;
                            invRaw.paginationError = lfErrorReason;
                            if (lfRows.length > 0 || invRaw.paginationStatus !== "COMPLETE") {
                                if (invRaw.paginationStatus === "COMPLETE") {
                                    invRaw.lastObservedAt = scanTs;
                                    invRaw.lastCompleteAt = scanTs;
                                }
                                localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(invRaw));
                            }
                        } catch (eLfList) {
                            invRaw.paginationStatus = "FAILED";
                            invRaw.paginationError = String(eLfList && eLfList.message ? eLfList.message : "Live filters pagination failed");
                            try { localStorage.setItem(LIVE_FILTERS_INVENTORY_KEY, JSON.stringify(invRaw)); } catch (_) {}
                        }

                        const invPaginationOk = invRaw.paginationStatus === "COMPLETE";
                        const invItems = Object.values(invRaw.items || {});
                        const specificCands = invItems.filter(it => it && it.id && /^\d+$/.test(String(it.id)) && String(it.id) !== fid && it.active !== false && Number(it.count || 0) > 0 && !/^All Contacts\b/i.test(String(it.name || "")));
                        const candsRaw = specificCands.length > 0 ? specificCands : invItems.filter(it => it && it.id && /^\d+$/.test(String(it.id)) && String(it.id) !== fid && it.active !== false && Number(it.count || 0) > 0);
                        const cands = candsRaw.slice().sort((a, b) => Number(b.count || 0) - Number(a.count || 0)).slice(0, 5);
                        const since7dIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString().slice(0, 19) + "Z";
                        const evalList = [];
                        let nbAbortReason = null;
                        for (let i = 0; i < cands.length && !nbAbortReason; i++) {
                            if (globalCallsRateLimitUntil > Date.now()) {
                                nbAbortReason = "RATE_LIMIT";
                                break;
                            }
                            const it = cands[i];
                            const cidKey = String(it.id);
                            try {
                                const cachedToday = cachedNbTodayByFilter[cidKey];
                                let td = 0, th = 0;
                                if (cachedToday && !forceRefresh && (Date.now() - Number(cachedToday.ts || 0)) < 300000) {
                                    td = Number(cachedToday.dials || 0);
                                    th = Number(cachedToday.humanConnects || 0);
                                } else {
                                    const dRes = await readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__date_local_today=true&page_size=1");
                                    td = Number(dRes && dRes.count ? dRes.count : 0);
                                    if (td > 0) {
                                        const hRes = await readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__date_local_today=true&system_disposition=Answered+Human+Agentconnect&page_size=1");
                                        th = Number(hRes && hRes.count ? hRes.count : 0);
                                    }
                                    cachedNbTodayByFilter[cidKey] = { dials: td, humanConnects: th, ts: Date.now() };
                                }
                                const tSales = salesByFid[cidKey] || 0;

                                let d7Dials = 0, d7Human = 0;
                                const cached7d = cachedNb7dByFilter[cidKey];
                                if (cached7d && (Date.now() - Number(cached7d.ts || 0)) < 1800000) {
                                    d7Dials = Number(cached7d.dials || 0);
                                    d7Human = Number(cached7d.humanConnects || 0);
                                } else {
                                    const d7Res = await readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__gte=" + encodeURIComponent(since7dIso) + "&page_size=1");
                                    d7Dials = Number(d7Res && d7Res.count ? d7Res.count : 0);
                                    if (d7Dials > 0) {
                                        const h7Res = await readOnlyJsonGet("https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__gte=" + encodeURIComponent(since7dIso) + "&system_disposition=Answered+Human+Agentconnect&page_size=1");
                                        d7Human = Number(h7Res && h7Res.count ? h7Res.count : 0);
                                    }
                                    cachedNb7dByFilter[cidKey] = { dials: d7Dials, humanConnects: d7Human, sales: 0, ts: Date.now() };
                                }

                                const avail = Number(it.count || 0);
                                const totMatch = (it.totalCount !== null && it.totalCount !== undefined) ? Number(it.totalCount) : null;
                                const todayRate = (td > 0 && th <= td) ? (th / td) * 100 : null;
                                const todayLcb = td >= 30 ? computeLftWilsonLcb(th, td) : null;
                                const d7Rate = (d7Dials > 0 && d7Human <= d7Dials) ? (d7Human / d7Dials) * 100 : null;
                                const d7Lcb = d7Dials >= 30 ? computeLftWilsonLcb(d7Human, d7Dials) : null;

                                const scope = td >= 30 ? "TODAY" : (d7Dials >= 30 ? "7D" : (td > 0 ? "TODAY_LOW" : (d7Dials > 0 ? "7D_LOW" : "POOL_ONLY")));
                                const fd = scope.startsWith("TODAY") ? td : d7Dials;
                                const fh = scope.startsWith("TODAY") ? th : d7Human;
                                const cr = fd > 0 && fh <= fd ? (fh / fd) * 100 : null;
                                const lcb = fd >= 30 ? computeLftWilsonLcb(fh, fd) : null;
                                const bestScore = (invPaginationOk && lcb !== null && avail > 0)
                                    ? (100 + lcb + (scope === "TODAY" ? 0.5 : 0) + (avail >= 2000 ? 0.4 : (avail < 500 ? -1.5 : 0)))
                                    : (invPaginationOk && fd > 0 ? (20 + Math.min(15, fd * 0.3)) : Math.min(15, Math.log10(Math.max(10, avail)) * 3));

                                evalList.push({
                                    id: cidKey,
                                    name: String(it.name || ""),
                                    active: it.active !== false,
                                    observedAt: it.observedAt || Date.now(),
                                    inventoryPaginationOk: invPaginationOk,
                                    dials: fd,
                                    humanConnects: fh,
                                    connectRate: cr,
                                    wilsonLcb: lcb,
                                    todayDials: td,
                                    todayHuman: th,
                                    todayRate,
                                    todayLcb,
                                    d7Dials,
                                    d7Human,
                                    d7Rate,
                                    d7Lcb,
                                    salesCount: tSales,
                                    runsToday: td > 0 ? 1 : 0,
                                    count: avail,
                                    totalCount: totMatch,
                                    scope: scope,
                                    score: bestScore
                                });
                            } catch (candErr) {
                                if (candErr && (candErr.httpStatus === 401 || candErr.httpStatus === 429 || candErr.errorCategory === "AUTH" || candErr.errorCategory === "RATE_LIMIT")) {
                                    nbAbortReason = candErr.errorCategory || String(candErr.httpStatus);
                                    break;
                                }
                            }
                        }
                        try { localStorage.setItem(NB_7D_CACHE_KEY, JSON.stringify(cachedNb7dByFilter)); } catch (eCache) {}
                        evalList.sort((a, b) => (b.score - a.score) || ((b.wilsonLcb || 0) - (a.wilsonLcb || 0)) || (b.count - a.count));
                        cachedNextBestFilters = evalList.slice(0, 25);
                        cachedInventoryMeta = {
                            paginationStatus: invRaw.paginationStatus || "UNKNOWN",
                            paginationPages: invRaw.paginationPages || 0,
                            paginationError: invRaw.paginationError || null,
                            lastCompleteAt: invRaw.lastCompleteAt || null
                        };
                        lastNextBestApiAt = Date.now();
                        if (lftCountsByFilter[fid]) {
                            lftCountsByFilter[fid] = Object.assign({}, lftCountsByFilter[fid], {
                                nextBestFilters: cachedNextBestFilters,
                                inventoryMeta: cachedInventoryMeta,
                                nbError: null
                            });
                            persistSalesFeedPayload({
                                liveFilterApiTelemetry: lftCountsByFilter[fid],
                                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter)
                            }, "api_next_best_filters");
                        }
                    } catch (eNb) {
                        if (lftCountsByFilter[fid]) {
                            lftCountsByFilter[fid] = Object.assign({}, lftCountsByFilter[fid], {
                                nbError: String(eNb && eNb.message ? eNb.message : eNb)
                            });
                        }
                    } finally {
                        lftNbInFlight = false;
                    }
                })();
            }

            // Phase 2: Complete untruncated /api/calls/ pagination & open-call re-verification (eliminates 6,000-dial & daily/pass gaps)
            if (!lftPagesInFlight) {
                lftPagesInFlight = true;
                (async function () {
                    try {
                        const baseUrl = "https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&ordering=-pk&page_size=1000";
                        const rebuildBaseUrl = "https://east-2.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&ordering=pk&page_size=1000";
                        const MAX_PASS_PAGES = 300;
                        let needFullRebuild = !fCache.complete;
                        const curCountCheck = fCache.callsById.size;
                        if (!needFullRebuild && dials > 0 && (curCountCheck === 0 || curCountCheck < (dials - Math.max(2500, Math.ceil(dials * 0.20)))) && (Date.now() - Number(fCache.lastFullRebuildAt || 0)) > 60000) {
                            needFullRebuild = true;
                            fCache.callsById.clear();
                            fCache.maxId = 0;
                        }

                        if (needFullRebuild) {
                            fCache.lastFullRebuildAt = Date.now();
                            fCache.partial = false;
                            fCache.truncated = false;
                            fCache.pageFailed = false;
                            fCache.loopDetected = false;
                            fCache.errorReason = null;
                            const visitedPassUrls = new Set();
                            const resumeStart = Math.max(2, Number(fCache.nextResumePage || 2));
                            const skipPage1 = Boolean(fCache.callsById.size > 0 && resumeStart > 2);
                            let firstPage = null;
                            let p1Rows = [];
                            let totalCount = dials;
                            if (!skipPage1) {
                                const firstPageUrl = rebuildBaseUrl + "&page=1";
                                visitedPassUrls.add(firstPageUrl);
                                firstPage = await readOnlyJsonGet(firstPageUrl);
                                p1Rows = unwrapApiList(firstPage);
                                totalCount = Number(firstPage && firstPage.count !== undefined && firstPage.count !== null ? firstPage.count : dials);
                                p1Rows.forEach(c => {
                                    if (!c || c.id === undefined || c.id === null) return;
                                    const compact = compactApiCallRecord(c);
                                    fCache.callsById.set(compact.id, compact);
                                    if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                });
                            }
                            let pagesDone = skipPage1 ? Math.max(1, Number(fCache.pagesFetched || 1)) : 1;
                            let phase2Aborted = false;
                            let hitCeiling = false;
                            let loopDetected = false;
                            let failErrMsg = null;

                            if (skipPage1 || (totalCount > p1Rows.length && firstPage && firstPage.next)) {
                                const actualPageSize = Math.max(1, p1Rows.length || 1000);
                                const rawTotalPages = Math.ceil(totalCount / actualPageSize);
                                const totalPages = Math.min(MAX_PASS_PAGES, rawTotalPages);
                                const resumeFromPage = Math.max(2, Math.min(totalPages + 1, Number(fCache.nextResumePage || 2)));
                                const maxPagesThisCycle = MAX_PASS_PAGES;
                                let pagesFetchedThisCycle = 0;
                                let lastProgressFlush = resumeFromPage - 1;
                                let lastPageNext = Boolean(firstPage && firstPage.next);
                                for (let p = 2; p <= totalPages; p += 2) {
                                    if ((p + 1) < resumeFromPage) continue;
                                    const batchPages = (p + 1 <= totalPages) ? [p, p + 1] : [p];
                                    for (let bi = 0; bi < batchPages.length && !phase2Aborted && !loopDetected; bi++) {
                                        if (pagesFetchedThisCycle >= maxPagesThisCycle) {
                                            phase2Aborted = true;
                                            failErrMsg = "Paced incremental pagination (" + Math.min(totalPages, Number(fCache.nextResumePage || 2) - 1) + "/" + totalPages + " pages)";
                                            break;
                                        }
                                        const pgNum = batchPages[bi];
                                        if (pgNum < resumeFromPage) continue;
                                        if (globalCallsRateLimitUntil > Date.now()) {
                                            phase2Aborted = true;
                                            failErrMsg = "HTTP 429 rate-limit cooldown active during pagination";
                                            break;
                                        }
                                        let yieldWaits = 0;
                                        while ((liveCallsOnlyInFlight || agentStatusesOnlyInFlight) && yieldWaits < 4) {
                                            yieldWaits++;
                                            await new Promise(r => setTimeout(r, 80));
                                        }
                                        const pageUrl = rebuildBaseUrl + "&page=" + pgNum;
                                        if (visitedPassUrls.has(pageUrl)) {
                                            loopDetected = true;
                                            break;
                                        }
                                        visitedPassUrls.add(pageUrl);
                                        try {
                                            const pageRes = await readOnlyJsonGet(pageUrl);
                                            if (pageRes) {
                                                pagesDone++;
                                                pagesFetchedThisCycle++;
                                                fCache.nextResumePage = pgNum + 1;
                                                lastPageNext = Boolean(pageRes.next);
                                                unwrapApiList(pageRes).forEach(c => {
                                                    if (!c || c.id === undefined || c.id === null) return;
                                                    const compact = compactApiCallRecord(c);
                                                    fCache.callsById.set(compact.id, compact);
                                                    if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                                });
                                            } else {
                                                phase2Aborted = true;
                                                failErrMsg = "Empty response on /api/calls/ page " + pgNum;
                                                break;
                                            }
                                        } catch (pageErr) {
                                            phase2Aborted = true;
                                            failErrMsg = pageErr && pageErr.message ? String(pageErr.message) : ("Failed /api/calls/ page " + pgNum);
                                            break;
                                        }
                                    }
                                    if (phase2Aborted || loopDetected) break;
                                    if ((p - lastProgressFlush) >= 2) {
                                        lastProgressFlush = p;
                                        const progPass = computePassesFromCompactCalls(fCache.callsById);
                                        fCache.passes = progPass.passes;
                                        fCache.passMethod = progPass.method;
                                        fCache.pagesFetched = pagesDone;
                                        const progSum = summarizeCompactCallCache(fCache, dials, humanConnects, machineConnects, abandoned);
                                        const midLatest = lftCountsByFilter[fid] || fastObj;
                                        lftCountsByFilter[fid] = Object.assign({}, midLatest, {
                                            passes: fCache.passes,
                                            passSegmentationMethod: fCache.passMethod,
                                            passesComplete: false,
                                            passesPartial: true,
                                            isComplete: false,
                                            outcomes: {
                                                total: dials,
                                                paginatedTotal: progSum.paginatedTotal,
                                                apiDials: dials,
                                                human: humanConnects,
                                                machine: machineConnects,
                                                otherNoTalk: null,
                                                abandoned: abandoned,
                                                unknown: null
                                            },
                                            reconciliation: {
                                                status: "PAGINATING",
                                                reason: "Paginating " + progSum.paginatedTotal + " of " + totalCount + " calls (" + pagesDone + "/" + totalPages + " pages)",
                                                paginatedTotal: progSum.paginatedTotal,
                                                apiDials: dials,
                                                delta: progSum.paginatedTotal - dials,
                                                pagesFetched: pagesDone
                                            }
                                        });
                                        persistSalesFeedPayload({
                                            liveFilterApiTelemetry: lftCountsByFilter[fid],
                                            liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter)
                                        }, "api_calls_live_filter_passes_progress");
                                    }
                                }
                                if (rawTotalPages > MAX_PASS_PAGES) hitCeiling = true;
                                let tailPg = totalPages + 1;
                                while (lastPageNext && !phase2Aborted && !loopDetected && tailPg <= MAX_PASS_PAGES) {
                                    if (globalCallsRateLimitUntil > Date.now()) break;
                                    const tailUrl = rebuildBaseUrl + "&page=" + tailPg;
                                    if (visitedPassUrls.has(tailUrl)) { loopDetected = true; break; }
                                    visitedPassUrls.add(tailUrl);
                                    try {
                                        const tailRes = await readOnlyJsonGet(tailUrl);
                                        if (!tailRes) break;
                                        pagesDone++;
                                        fCache.nextResumePage = tailPg + 1;
                                        lastPageNext = Boolean(tailRes.next);
                                        unwrapApiList(tailRes).forEach(c => {
                                            if (!c || c.id === undefined || c.id === null) return;
                                            const compact = compactApiCallRecord(c);
                                            fCache.callsById.set(compact.id, compact);
                                            if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                        });
                                        tailPg++;
                                    } catch (_) {
                                        break;
                                    }
                                }
                            }
                            fCache.pagesFetched = pagesDone;
                            fCache.pageFailed = phase2Aborted;
                            if (!phase2Aborted && !loopDetected && !hitCeiling) fCache.nextResumePage = 2;
                            fCache.loopDetected = loopDetected;
                            fCache.truncated = hitCeiling;
                            fCache.errorReason = failErrMsg || (hitCeiling ? ("Page ceiling reached (" + MAX_PASS_PAGES + ")") : (loopDetected ? "Pagination URL loop detected" : null));
                            fCache.complete = !phase2Aborted && !hitCeiling && !loopDetected;
                            fCache.partial = !fCache.complete;
                        } else {
                            // Incremental sync: fetch newest pages AND refresh down past any non-terminal/recent calls
                            const preSum = summarizeCompactCallCache(fCache, dials, humanConnects, machineConnects, abandoned);
                            const recheckFloorId = preSum.minPendingId !== null ? Math.min(fCache.maxId, preSum.minPendingId) : fCache.maxId;
                            for (let p = 1; p <= 25; p++) {
                                const pageData = await readOnlyJsonGet(baseUrl + "&page=" + p);
                                const rows = unwrapApiList(pageData);
                                if (rows.length === 0) break;
                                let pageMinId = Infinity;
                                rows.forEach(c => {
                                    if (!c || c.id === undefined || c.id === null) return;
                                    const compact = compactApiCallRecord(c);
                                    if (compact.id < pageMinId) pageMinId = compact.id;
                                    fCache.callsById.set(compact.id, compact);
                                    if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                });
                                if ((pageMinId < recheckFloorId && recheckFloorId > 0) || !pageData.next) break;
                            }
                        }

                        const passRes = computePassesFromCompactCalls(fCache.callsById);
                        fCache.passes = passRes.passes;
                        fCache.passMethod = passRes.method;
                        const finalSum = summarizeCompactCallCache(fCache, dials, humanConnects, machineConnects, abandoned);
                        const obsFinalAt = Date.now();
                        publishLftMemoryCohort(fid, nyDateStr, obsFinalAt, finalSum);
                        const latest = lftCountsByFilter[fid] || fastObj;
                        lftCountsByFilter[fid] = Object.assign({}, latest, {
                            isComplete: Boolean(finalSum.effectiveComplete || dials === 0),
                            passesComplete: Boolean(finalSum.effectiveComplete || dials === 0),
                            passesPartial: !Boolean(finalSum.effectiveComplete || dials === 0),
                            dials: dials === 0 ? 0 : finalSum.dials,
                            humanConnects: dials === 0 ? 0 : finalSum.human,
                            machineConnects: dials === 0 ? 0 : finalSum.machine,
                            otherNoTalk: dials === 0 ? 0 : finalSum.otherNoTalk,
                            unknownOutcomes: dials === 0 ? 0 : finalSum.unknown,
                            connectedTotal: dials === 0 ? 0 : ((finalSum.human || 0) + (finalSum.machine || 0)),
                            abandoned: dials === 0 ? 0 : finalSum.abandoned,
                            outcomes: {
                                total: dials === 0 ? 0 : finalSum.dials,
                                paginatedTotal: finalSum.paginatedTotal,
                                apiDials: dials,
                                human: dials === 0 ? 0 : finalSum.human,
                                machine: dials === 0 ? 0 : finalSum.machine,
                                otherNoTalk: dials === 0 ? 0 : finalSum.otherNoTalk,
                                abandoned: dials === 0 ? 0 : finalSum.abandoned,
                                unknown: dials === 0 ? 0 : finalSum.unknown,
                                unknownSlugs: finalSum.unknownSlugs
                            },
                            reconciliation: {
                                status: dials === 0 ? "IN_SYNC" : finalSum.reconStatus,
                                reason: dials === 0 ? "Matched (0 / 0)" : finalSum.reconReason,
                                paginatedTotal: finalSum.paginatedTotal,
                                apiDials: dials,
                                delta: finalSum.delta,
                                tolerance: finalSum.tol,
                                pagesFetched: fCache.pagesFetched || 1
                            },
                            cohortStats: {
                                complete: Boolean(finalSum.effectiveComplete || dials === 0),
                                totalCallIds: finalSum.callIds.size,
                                uniqueContacts: finalSum.contactIds.size,
                                observedAt: obsFinalAt
                            },
                            passSegmentationMethod: fCache.passMethod,
                            passes: fCache.passes,
                            nextBestFilters: cachedNextBestFilters,
                            inventoryMeta: cachedInventoryMeta || (latest && latest.inventoryMeta) || null,
                            observedAt: obsFinalAt
                        });
                        persistSalesFeedPayload({
                            liveFilterApiTelemetry: lftCountsByFilter[fid],
                            liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter)
                        }, "api_calls_live_filter_passes");
                    } catch (ePg) {
                        const mid = lftCountsByFilter[fid];
                        if (mid) {
                            lftCountsByFilter[fid] = Object.assign({}, mid, {
                                isComplete: false,
                                passesComplete: false,
                                passesPartial: true,
                                reconciliation: {
                                    status: "PARTIAL",
                                    reason: String(ePg && ePg.message ? ePg.message : "Per-call pass pagination error"),
                                    paginatedTotal: fCache.callsById ? fCache.callsById.size : 0,
                                    apiDials: dials,
                                    pagesFetched: fCache.pagesFetched || 0
                                }
                            });
                            persistSalesFeedPayload({
                                liveFilterApiTelemetry: lftCountsByFilter[fid],
                                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter)
                            }, "api_calls_live_filter_passes_error");
                        }
                    } finally {
                        lftPagesInFlight = false;
                    }
                })();
            }
        } finally {
            lftApiInFlight = false;
        }
    }

    function ensureRecentCallsSaleMonitor(now) {
        // API-ONLY ARCHITECTURE: Recent Calls / SALE acquisition uses /api/calls/ only; never open hidden iframes.
        teardownSalesFeedMonitor();
        return;
    }

    function coordinateSalesFeedMonitor(forceUrgent) {
        // API-ONLY ARCHITECTURE: Workforce & Sales acquisition use GET APIs only; never open hidden iframes.
        teardownSalesFeedMonitor();
        return;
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
        safeExtStorageSet({ [INBOUND_STORAGE_STATUS_KEY]: payload }, "inbound_status");
        try { localStorage.setItem(INBOUND_STATUS_KEY, JSON.stringify(payload)); } catch (error) {}
    }

    function persistInboundSnapshot(queues, timestamp, sourceLabel) {
        const payload = {
            data: Array.isArray(queues) ? queues : [],
            updatedAt: timestamp || Date.now(),
            source: sourceLabel || "CallTools Queues DOM"
        };
        safeExtStorageSet({ [INBOUND_STORAGE_DATA_KEY]: payload }, "inbound_data");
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
                // API-ONLY ARCHITECTURE: Primary campaign data is acquired strictly via GET /api/campaignstatuses/ & /api/campaigns/<cid>/.
                pollReadOnlyWorkforceApi(Boolean(forcePublish)).catch(function () {});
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
                let apiStorageFresh = false;
                try {
                    const rawIb = localStorage.getItem(INBOUND_DATA_KEY);
                    const parsedIb = rawIb ? JSON.parse(rawIb) : null;
                    apiStorageFresh = Boolean(parsedIb && parsedIb.source === "API_QUEUESTATUSES" && Array.isArray(parsedIb.data) && parsedIb.data.length > 0 && (now - Number(parsedIb.updatedAt || 0)) < 60000);
                } catch (_) {}
                const apiFresh = (lastInboundApiSuccessAt && (now - lastInboundApiSuccessAt) < 30000) || apiStorageFresh;
                if (apiFresh) return;
                const missingNow = !queueTableNode;
                queueTableMissingStreak = missingNow ? (queueTableMissingStreak + 1) : 0;
                const tableMissing = missingNow && queueTableMissingStreak >= 12;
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
            queueTableMissingStreak = 0;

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
        let ranTopCampaignsWorkforcePoll = false;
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
                ranTopCampaignsWorkforcePoll = true;
                pollReadOnlyWorkforceApi(false);
            }
        } else if (isCampaignsPage()) {
            teardownInboundIframe();
        }
        if (!ranTopCampaignsWorkforcePoll && window.top === window && !isCallToolsLoginPage() && !isAppRootEmpty()) {
            pollReadOnlyWorkforceApi(false);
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
        let lastObserverWfPollAt = 0;
        observer = new MutationObserver(function (mutations) {
            if (extContextInvalidated || extBuildMismatchInfo || !isExtCtxValid()) return;
            if (!isMonitorPage()) return;
            if (Array.isArray(mutations) && mutations.length > 0 && mutations.every(function (m) {
                return m && m.target && m.target.closest && m.target.closest("#ct-operations-dashboard-east2");
            })) {
                return;
            }
            if (isCampaignEditPage()) {
                if (!observer._editT) {
                    observer._editT = window.setTimeout(function () { observer._editT = 0; if (!extContextInvalidated && isExtCtxValid()) observeCampaignEditForm(); }, 120);
                }
                return;
            }
            if (isLiveFiltersPage()) {
                if (!observer._lfT) {
                    observer._lfT = window.setTimeout(function () { observer._lfT = 0; if (!extContextInvalidated && isExtCtxValid()) observeLiveFiltersPage(); }, 120);
                }
                return;
            }
            if (isSalesMonitorRoute()) {
                scheduleSalesDomObserve();
                return;
            }
            const obsNow = Date.now();
            if (window.top === window && !isCallToolsLoginPage() && !isAppBootstrapping() && (obsNow - lastObserverWfPollAt) >= 2500) {
                lastObserverWfPollAt = obsNow;
                pollReadOnlyWorkforceApi(false);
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
        const _hadFastCtx = isExtCtxValid();
        fastBgRetryTimer = window.setInterval(function () {
            if (_hadFastCtx && !isExtCtxValid()) {
                handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension context invalidated during fast background retry");
                return;
            }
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
        if (observer && observer._editT) { window.clearTimeout(observer._editT); observer._editT = 0; }
        if (observer && observer._lfT) { window.clearTimeout(observer._lfT); observer._lfT = 0; }
        if (chromeStorageListener && isExtCtxValid() && typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
            try { chrome.storage.onChanged.removeListener(chromeStorageListener); } catch (_) {}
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
                    if (extContextInvalidated || !isExtCtxValid() || !isCampaignEditPage()) return;
                    [20, 80, 200, 450, 900].forEach(function(delay) {
                        window.setTimeout(function () {
                            if (!extContextInvalidated && isExtCtxValid()) observeCampaignEditForm();
                        }, delay);
                    });
                }, true);
            });
        }
        installObserver();
        if (isTopLevelCampaignsPage()) {
            lastInboundCoordinationAt = Date.now();
            if (!isCallToolsLoginPage() && !isAppBootstrapping()) {
                ensureInboundFeedMonitor();
                window.setTimeout(function () { if (!isCallToolsLoginPage() && !lastCampaignStatusesApiAt) { coordinateLiveFilterMonitors(false); pollReadOnlyWorkforceApi(false); } }, 150);
                window.setTimeout(function () { if (!isCallToolsLoginPage()) coordinateLiveFilterMonitors(false); }, 600);
                window.setTimeout(function () { if (!isCallToolsLoginPage()) { coordinateSalesFeedMonitor(false); pollReadOnlyWorkforceApi(false); } }, 1500);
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
            if ((e.key === SALES_DOM_FEED_KEY || e.key === CONTACT_TAGS_CACHE_KEY) && window.top === window && !isCallToolsLoginPage()) {
                window.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: "storage-sync", observedAt: Date.now() } }));
            }
        };
        window.addEventListener("storage", windowStorageListener);
        if (isExtCtxValid() && typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
            chromeStorageListener = function (changes) {
                if (!isExtCtxValid()) {
                    handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension context invalidated on storage change");
                    return;
                }
                if (changes && (changes[VERIFIED_FILTERS_KEY] || changes[LIVE_FILTERS_INVENTORY_KEY]) && isCampaignsPage()) {
                    readAndPublish("chrome-storage-verified-filter", true);
                }
                if (changes && (changes[SALES_DOM_FEED_KEY] || changes[CONTACT_TAGS_CACHE_KEY]) && window.top === window && !isCallToolsLoginPage()) {
                    window.dispatchEvent(new CustomEvent("CT_EAST_2_SALES_FEED_UPDATED", { detail: { route: "chrome-storage-sync", observedAt: Date.now() } }));
                }
            };
            chrome.storage.onChanged.addListener(chromeStorageListener);
        }
        const _hadExtRuntime = isExtCtxValid();
        checkBuildAndContextIntegrity(true);
        intervalId = window.setInterval(function () {
            if (_hadExtRuntime && !isExtCtxValid()) {
                handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension reloaded or unloaded — refresh page");
                return;
            }
            if (!checkBuildAndContextIntegrity(false)) return;
            poll();
        }, POLL_MS);
        if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
            visibilityListener = function () {
                if (document.visibilityState === "visible" && !document.hidden && !extContextInvalidated && !extBuildMismatchInfo) {
                    if (_hadExtRuntime && !isExtCtxValid()) {
                        handleRuntimeDegradation("CONTEXT_INVALIDATED", "Extension context invalidated on tab focus");
                        return;
                    }
                    checkBuildAndContextIntegrity(true);
                    if (isCampaignEditPage()) {
                        observeCampaignEditForm();
                    } else if (isCampaignsPage()) {
                        readAndPublish("tab-visibility-recovery", true);
                    }
                    poll();
                    if (window.top === window && !isCallToolsLoginPage()) {
                        pollReadOnlyWorkforceApi(true).catch(function () {});
                    }
                }
            };
            document.addEventListener("visibilitychange", visibilityListener);
        }
    }

    if (isExtCtxValid() && typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener(function (message) {
            if (!isExtCtxValid()) return;
            if (message && message.type === "CT_EAST_2_BG_BUILD_INFO") {
                if (message.buildId && message.buildId !== CT_EAST2_BUILD_ID) {
                    handleRuntimeDegradation("BUILD_MISMATCH", "Extension updated to build " + message.buildId + " (tab running " + CT_EAST2_BUILD_ID + ") — refresh tab", { bgBuildId: message.buildId, version: message.version });
                }
                return;
            }
            if (extContextInvalidated || extBuildMismatchInfo) return;
            if (message && message.type === "CT_EAST_2_BG_WAKE_POLL") {
                if (window.top === window && !isCallToolsLoginPage() && !isAppRootEmpty()) {
                    pollReadOnlyWorkforceApi(false).catch(function () {});
                }
                return;
            }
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
        if (window.top === window && !isCallToolsLoginPage() && !isAppBootstrapping()) {
            pollReadOnlyWorkforceApi(false);
        }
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
            const campaigns = Array.isArray(lastPublishedCampaigns) ? lastPublishedCampaigns : [];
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
