console.log("CT Operations Monitor (" + ("EAST-3") + ") — Production live feed controller v11.5.0"); // compat v11.3.8

(function () {
    "use strict";

    const CT_EAST3_BUILD_ID = "east3-11.5.0-20261207-final";
    const TARGET_HOST = "east-3.calltools.io";
    const EDITION = "EAST-3";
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
            pageBuildId: CT_EAST3_BUILD_ID,
            backgroundBuildId: extra && extra.bgBuildId ? extra.bgBuildId : null,
            at: Date.now()
        };
        try { window.__CT_EAST3_RUNTIME_HEALTH__ = stateObj; } catch (_) {}
        try {
            window.dispatchEvent(new CustomEvent("CT_EAST_3_RUNTIME_HEALTH", { detail: stateObj }));
            document.dispatchEvent(new CustomEvent("CT_EAST_3_RUNTIME_HEALTH", { detail: stateObj }));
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
            if ((hBuild && hBuild !== CT_EAST3_BUILD_ID) || (pBuild && pBuild !== CT_EAST3_BUILD_ID) || (iBuild && iBuild !== CT_EAST3_BUILD_ID)) {
                handleRuntimeDegradation("BUILD_MISMATCH", "In-page module build mismatch detected — reload CallTools tab", { hBuild, pBuild, iBuild, pageBuild: CT_EAST3_BUILD_ID });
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
                    if (resp && resp.ok && resp.buildId && resp.buildId !== CT_EAST3_BUILD_ID) {
                        handleRuntimeDegradation("BUILD_MISMATCH", "Loaded extension build (" + resp.buildId + ") differs from tab content script (" + CT_EAST3_BUILD_ID + ") — refresh tab", { bgBuildId: resp.buildId, version: resp.version });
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
    const INBOUND_DATA_KEY = "ct_east3_last_known_queues_v1";
    const INBOUND_STATUS_KEY = "ct_east3_inbound_feed_status_v1";
    const INBOUND_STORAGE_DATA_KEY = "ct_east3_inbound_data_v2";
    const INBOUND_STORAGE_STATUS_KEY = "ct_east3_inbound_status_v2";
    const VERIFIED_FILTERS_KEY = "ct_east3_verified_campaign_filters_v1";
    const LIVE_FILTERS_INVENTORY_KEY = "ct_east3_live_filters_inventory_v1";
    const FILTER_ID_MAP_KEY = "ct_east3_filter_id_map_v1";
    const SALES_DOM_FEED_KEY = "ct_east3_sales_dom_feed_v1";
    const CONTACT_TAGS_CACHE_KEY = "ct_east3_contact_tags_cache_v1";
    const STATUSES_CACHE_KEY = "ct_east3_statuses_cache_v1";
    let lastContactTagsSig = "";
    let lastContactTagsWriteAt = 0;
    const SALES_MONITOR_PARAM = "ct_sales_monitor";
    const SALES_IFRAME_ID = "ct-operations-hidden-sales-feed-east3";
    const SALES_RC_IFRAME_ID = "ct-operations-hidden-recent-calls-east3";
    const FEED_HEALTH_KEY = "ct_east3_feed_health_v1";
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
    const LF_INVENTORY_IFRAME_ID = "ct-operations-hidden-livefilters-feed-east3";
    const LF_EDIT_IFRAME_ID = "ct-operations-hidden-campaign-filter-east3";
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
                            type: "CT_EAST_3_BG_INVENTORY_OBSERVED",
                            dialer: EDITION,
                            inventory: inventory,
                            count: filters.length,
                            observedAt: now
                        }, window.location.origin);
                    } else {
                        window.dispatchEvent(new CustomEvent("CT_EAST_3_INVENTORY_UPDATED", { detail: { count: filters.length, observedAt: now } }));
                        document.dispatchEvent(new CustomEvent("CT_EAST_3_INVENTORY_UPDATED", { detail: { count: filters.length, observedAt: now } }));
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
                            type: "CT_EAST_3_BG_FILTER_OBSERVED",
                            dialer: EDITION,
                            entry: entry,
                            catalogCount: Array.isArray(editData.filterCatalog) ? editData.filterCatalog.length : 0
                        }, window.location.origin);
                    } else {
                        window.dispatchEvent(new CustomEvent("CT_EAST_3_VERIFIED_FILTER_CHANGED", { detail: entry }));
                        document.dispatchEvent(new CustomEvent("CT_EAST_3_VERIFIED_FILTER_CHANGED", { detail: entry }));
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

    const INBOUND_IFRAME_ID = "ct-operations-hidden-queue-feed-east3";
    const INBOUND_IFRAME_URL = "https://east-3.calltools.io/manager/queues?ct_inbound_monitor=1&ct_inbound_owner=ctompro_east3";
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
            const rawOp = JSON.parse(localStorage.getItem("ct_east3_operating_campaigns") || "[]");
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
                ? (document.documentElement.getAttribute("data-ct-east3-campaign-index") || document.documentElement.getAttribute("data-ct-campaign-index"))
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
            frame.contentWindow.postMessage({ type: "CT_EAST_3_REFRESH_INBOUND_FEED", dialer: EDITION, manual: Boolean(forceReload) }, window.location.origin);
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
        if (next.liveFilterApiByCampaignFilterKey && typeof next.liveFilterApiByCampaignFilterKey === "object") {
            next.liveFilterApiByCampaignFilterKey = compactFilterTelemetryMap(next.liveFilterApiByCampaignFilterKey, false);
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
                        liveFilterApiByFilterId: compactFilterTelemetryMap(next.liveFilterApiByFilterId, true),
                        liveFilterApiByCampaignFilterKey: compactFilterTelemetryMap(next.liveFilterApiByCampaignFilterKey, true)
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
                    type: "CT_EAST_3_BG_SALES_OBSERVED",
                    dialer: EDITION,
                    route: route,
                    observedAt: now
                }, window.location.origin);
            } catch (e) {}
        }
        try {
            window.dispatchEvent(new CustomEvent("CT_EAST_3_SALES_FEED_UPDATED", { detail: { route: route, observedAt: now } }));
            document.dispatchEvent(new CustomEvent("CT_EAST_3_SALES_FEED_UPDATED", { detail: { route: route, observedAt: now } }));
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
    let cachedTagsMetaById = null;
    let lastTagsCatalogAt = 0;

    let cachedDispositionsMeta = null;
    let lastDispositionsMetaAt = 0;

    function buildListPeriodWindow(period) {
        const p = String(period || "today").toLowerCase();
        const tz = "America/New_York";
        const now = new Date();
        const parts = new Intl.DateTimeFormat("en-US", {
            timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
        }).formatToParts(now);
        const getP = (t) => Number((parts.find(x => x.type === t) || {}).value || 0);
        // Offset between UTC and America/New_York right now (handles EST/EDT safely)
        const nyAsUtc = Date.UTC(getP("year"), getP("month") - 1, getP("day"), getP("hour") === 24 ? 0 : getP("hour"), getP("minute"), getP("second"));
        const offsetMs = nyAsUtc - now.getTime();
        const startOfTodayNyUtc = Date.UTC(getP("year"), getP("month") - 1, getP("day"), 0, 0, 0) - offsetMs;
        if (p === "yesterday") {
            const s = new Date(startOfTodayNyUtc - 86400000).toISOString();
            const e = new Date(startOfTodayNyUtc).toISOString();
            return { key: "yesterday", label: "Yesterday (ET)", timezone: tz, startIso: s, endIso: e, queryParams: "start__gte=" + encodeURIComponent(s) + "&start__lt=" + encodeURIComponent(e) };
        }
        if (p === "7d") {
            const s = new Date(startOfTodayNyUtc - 6 * 86400000).toISOString();
            return { key: "7d", label: "Last 7 Days", timezone: tz, startIso: s, endIso: now.toISOString(), queryParams: "start__gte=" + encodeURIComponent(s) };
        }
        if (p === "30d") {
            const s = new Date(startOfTodayNyUtc - 29 * 86400000).toISOString();
            return { key: "30d", label: "Last 30 Days", timezone: tz, startIso: s, endIso: now.toISOString(), queryParams: "start__gte=" + encodeURIComponent(s) };
        }
        return { key: "today", label: "Today (ET)", timezone: tz, startIso: new Date(startOfTodayNyUtc).toISOString(), endIso: now.toISOString(), queryParams: "start__date_local_today=true" };
    }

    function mapPeriodToTagPerformanceRange(periodKey) {
        const p = String(periodKey || "today").toLowerCase();
        if (p === "yesterday") return "yesterday";
        if (p === "7d") return "last 7 days";
        if (p === "30d") return "last 30 days";
        return "today";
    }

    const _cachedTagPerformanceMap = new Map();
    const _inflightTagPerfMap = new Map();
    const TAG_PERF_LIVE_TTL_MS = 20 * 1000;
    const TAG_PERF_CLOSED_TTL_MS = 120 * 1000;
    const TAG_PERF_STALE_MAX_MS = 300 * 1000;
    const TAG_PERF_CACHE_MAX = 40;

    async function readOnlyTagPerformanceGet(tagId, periodWin, tpOpts) {
        const tid = String(tagId !== undefined && tagId !== null ? tagId : "").trim();
        const pw = periodWin && typeof periodWin === "object" ? periodWin : {};
        const opt = tpOpts && typeof tpOpts === "object" ? tpOpts : {};
        const forceRefresh = Boolean(opt.forceRefresh);
        const useEtCustom = Boolean(pw.startIso && pw.endIso);
        const periodKey = String(pw.key || "today").toLowerCase();
        const reqTz = String(pw.timezone || "America/New_York");
        const rangeKey = useEtCustom ? "custom" : mapPeriodToTagPerformanceRange(periodKey);
        const isClosedWindow = periodKey === "yesterday" || (periodKey === "custom" && pw.endIso && Date.parse(pw.endIso) <= Date.now());
        const ttlMs = isClosedWindow ? TAG_PERF_CLOSED_TTL_MS : TAG_PERF_LIVE_TTL_MS;
        const winKey = (useEtCustom && isClosedWindow) ? (String(pw.startIso) + "::" + String(pw.endIso)) : "rolling";
        const sourcePath = "/api/tagperformance/?tag_ids__in=" + tid + "&range=" + rangeKey + (useEtCustom ? "&et_custom=1" : "");
        const cacheKey = [tid, periodKey, rangeKey, reqTz, winKey, sourcePath].join("::");
        const nowMs = Date.now();
        const baseResult = {
            tagId: tid || null,
            range: rangeKey,
            periodKey,
            requestedTimezone: reqTz,
            windowStartIso: pw.startIso || null,
            windowEndIso: pw.endIso || null,
            status: "UNAVAILABLE",
            cacheStatus: "CURRENT",
            cacheAgeMs: 0,
            fetchedAt: nowMs,
            timeZone: null,
            generatedAt: null,
            record: null,
            source: sourcePath,
            error: null
        };
        if (!tid) return baseResult;

        const existing = _cachedTagPerformanceMap.get(cacheKey);
        if (!forceRefresh && existing && (nowMs - existing.fetchedAt) < ttlMs) {
            return Object.assign({}, existing.result, {
                cacheStatus: "CACHED",
                cacheAgeMs: nowMs - existing.fetchedAt
            });
        }
        if (!forceRefresh && _inflightTagPerfMap.has(cacheKey)) {
            return _inflightTagPerfMap.get(cacheKey);
        }

        const url = "https://east-3.calltools.io/api/tagperformance/?page_size=max&tag_ids__in=" + encodeURIComponent(tid) + "&range=" + encodeURIComponent(rangeKey) +
            (useEtCustom ? ("&range_start=" + encodeURIComponent(pw.startIso) + "&range_end=" + encodeURIComponent(pw.endIso)) : "");

        const runFetch = (async () => {
            try {
                let payload = await readOnlyJsonGet(url, 12000);
                if (payload && payload.task_uuid && !Array.isArray(payload.records) && !Array.isArray(payload.results)) {
                    const asyncUrl = "https://east-3.calltools.io/api/getasyncdata/?task_uuid=" + encodeURIComponent(String(payload.task_uuid));
                    for (let attempt = 0; attempt < 8; attempt++) {
                        await new Promise(r => setTimeout(r, 750));
                        const pollRes = await readOnlyJsonGet(asyncUrl, 10000).catch(() => null);
                        if (pollRes && (Array.isArray(pollRes.records) || Array.isArray(pollRes.results))) {
                            payload = pollRes;
                            break;
                        }
                    }
                }
                if (!payload || typeof payload !== "object") {
                    baseResult.status = "ERROR";
                    baseResult.error = "Empty response from /api/tagperformance/";
                    if (existing && (Date.now() - existing.fetchedAt) < TAG_PERF_STALE_MAX_MS) {
                        return Object.assign({}, existing.result, { cacheStatus: "STALE", cacheAgeMs: Date.now() - existing.fetchedAt, error: baseResult.error });
                    }
                    return baseResult;
                }
                const meta = (payload["report meta data"] && typeof payload["report meta data"] === "object")
                    ? payload["report meta data"]
                    : (payload.report_meta_data && typeof payload.report_meta_data === "object" ? payload.report_meta_data : null);
                if (meta) {
                    baseResult.timeZone = meta.time_zone ? String(meta.time_zone) : null;
                    baseResult.generatedAt = meta.time_stamp ? String(meta.time_stamp) : null;
                }
                const rows = Array.isArray(payload.records)
                    ? payload.records
                    : (Array.isArray(payload.results) ? payload.results : []);
                const matchedRow = rows.find(r => r && String(r["Tag Id"] ?? r.tag_id ?? r.id ?? "").trim() === tid) || null;
                baseResult.fetchedAt = Date.now();
                baseResult.cacheStatus = "CURRENT";
                baseResult.cacheAgeMs = 0;
                if (matchedRow) {
                    baseResult.status = "COMPLETE";
                    baseResult.record = matchedRow;
                    if (_cachedTagPerformanceMap.size >= TAG_PERF_CACHE_MAX) {
                        const oldestKey = _cachedTagPerformanceMap.keys().next().value;
                        if (oldestKey !== undefined) _cachedTagPerformanceMap.delete(oldestKey);
                    }
                    _cachedTagPerformanceMap.set(cacheKey, { result: baseResult, fetchedAt: baseResult.fetchedAt });
                } else {
                    baseResult.status = "UNAVAILABLE";
                    baseResult.error = "No tagperformance row matched Tag Id #" + tid;
                }
                return baseResult;
            } catch (err) {
                const code = err && err.httpStatus ? Number(err.httpStatus) : null;
                const errStr = code ? ("HTTP " + code) : String(err && err.message || err);
                if (existing && (Date.now() - existing.fetchedAt) < TAG_PERF_STALE_MAX_MS) {
                    return Object.assign({}, existing.result, { cacheStatus: "STALE", cacheAgeMs: Date.now() - existing.fetchedAt, error: errStr });
                }
                baseResult.status = "ERROR";
                baseResult.error = errStr;
                return baseResult;
            }
        })();

        _inflightTagPerfMap.set(cacheKey, runFetch);
        try {
            return await runFetch;
        } finally {
            _inflightTagPerfMap.delete(cacheKey);
        }
    }

    let _inflightDispositionsMetaPromise = null;
    async function ensureCallDispositionsMeta() {
        const now = Date.now();
        if (cachedDispositionsMeta && (now - lastDispositionsMetaAt) < 15 * 60 * 1000) return cachedDispositionsMeta;
        if (_inflightDispositionsMetaPromise) return _inflightDispositionsMetaPromise;
        _inflightDispositionsMetaPromise = (async () => {
            try {
                const j = await readOnlyJsonGet("https://east-3.calltools.io/api/calldispositions/?page_size=100").catch(() => null);
                const list = j && Array.isArray(j.results) ? j.results : (Array.isArray(j) ? j : []);
                const byName = {};
                const byId = {};
                let saleId = null;
                let noPitchId = null;
                let dncAllId = null;
                list.forEach(d => {
                    if (!d || d.id === undefined || d.id === null) return;
                    const idStr = String(d.id);
                    const nm = String(d.name || "").trim();
                    const nmLow = nm.toLowerCase();
                    byId[idStr] = nm;
                    byName[nmLow] = idStr;
                    if (saleId === null && nmLow === "sale") saleId = idStr;
                    if (noPitchId === null && nmLow.includes("no pitch")) noPitchId = idStr;
                    if (dncAllId === null && nmLow.includes("dnc all")) dncAllId = idStr;
                });
                cachedDispositionsMeta = { list, byId, byName, saleId, noPitchId, dncAllId, fetchedAt: Date.now() };
                if (list.length > 0) lastDispositionsMetaAt = Date.now();
                return cachedDispositionsMeta;
            } finally {
                _inflightDispositionsMetaPromise = null;
            }
        })();
        return _inflightDispositionsMetaPromise;
    }

    let _cachedListLfPack = null;
    let _lastListLfPackAt = 0;
    let _inflightListLfPackPromise = null;
    const LIST_LF_PACK_TTL_MS = 45 * 1000;
    const _cachedListTagQueryMap = new Map();
    const LIST_TAG_QUERY_TTL_MS = 30 * 1000;
    const LIST_TAG_QUERY_MAX_ENTRIES = 30;

    async function queryListIntelligenceReadOnly(rawQuery, options) {
        const opts = options && typeof options === "object" ? options : {};
        const periodWin = buildListPeriodWindow(opts.period || "today");
        const q = String(rawQuery !== undefined && rawQuery !== null ? rawQuery : "").trim();
        if (!q) {
            return {
                tags: [], liveFilters: [], periodWindow: periodWin,
                meta: { liveFiltersTotal: 0, liveFiltersReturned: 0, liveFiltersComplete: true }
            };
        }
        try {
            const isNumericId = /^\d+$/.test(q);
            const tagUrl = isNumericId
                ? ("https://east-3.calltools.io/api/tags/" + encodeURIComponent(q) + "/")
                : ("https://east-3.calltools.io/api/tags/?page_size=100&search=" + encodeURIComponent(q));

            const fetchAllLiveFilters = async () => {
                const nowLf = Date.now();
                if (!opts.forceRefresh && _cachedListLfPack && (nowLf - _lastListLfPackAt) < LIST_LF_PACK_TTL_MS && _cachedListLfPack.complete) {
                    return _cachedListLfPack;
                }
                if (!opts.forceRefresh && _inflightListLfPackPromise) {
                    return _inflightListLfPackPromise;
                }
                _inflightListLfPackPromise = (async () => {
                    const collected = [];
                    const seenIds = new Set();
                    let url = "https://east-3.calltools.io/api/livefilters/?page_size=max&ordering=name";
                    let totalCount = null;
                    let pages = 0;
                    let duplicatesDropped = 0;
                    let hitPageCap = false;
                    const seenUrls = new Set();
                    const MAX_LF_PAGES = 50;
                    while (url && pages < MAX_LF_PAGES) {
                        if (seenUrls.has(url)) break;
                        seenUrls.add(url);
                        pages++;
                        const j = await readOnlyJsonGet(url).catch(() => null);
                        if (!j) break;
                        if (totalCount === null && typeof j.count === "number") totalCount = j.count;
                        const batch = Array.isArray(j.results) ? j.results : (Array.isArray(j) ? j : null);
                        if (!batch) break;
                        batch.forEach(item => {
                            if (!item || typeof item !== "object") return;
                            const k = (item.id !== undefined && item.id !== null) ? String(item.id) : null;
                            if (k && seenIds.has(k)) { duplicatesDropped++; return; }
                            if (k) seenIds.add(k);
                            collected.push(item);
                        });
                        if (!Array.isArray(j.results)) { url = null; break; }
                        const nxt = (j.next && typeof j.next === "string") ? j.next : null;
                        if (nxt) {
                            try {
                                const pu = new URL(nxt, "https://east-3.calltools.io");
                                url = (pu.origin === "https://east-3.calltools.io" && pu.pathname.includes("/api/livefilters")) ? pu.toString() : null;
                            } catch (_) { url = null; }
                        } else {
                            url = null;
                        }
                    }
                    if (url && pages >= MAX_LF_PAGES) hitPageCap = true;
                    const hasTagField = collected.some(item => item && (Array.isArray(item.filter_tags) || Array.isArray(item.exclude_tags) || Array.isArray(item.include_tags) || Array.isArray(item.tags)));
                    const complete = !url && !hitPageCap && (totalCount === null || collected.length >= totalCount);
                    const pack = {
                        list: collected,
                        total: totalCount !== null ? totalCount : collected.length,
                        returned: collected.length,
                        complete,
                        hitPageCap,
                        duplicatesDropped,
                        liveFiltersDetailMissing: collected.length > 0 && !hasTagField,
                        pages
                    };
                    if (complete && collected.length > 0) {
                        _cachedListLfPack = pack;
                        _lastListLfPackAt = Date.now();
                    }
                    return pack;
                })();
                try {
                    return await _inflightListLfPackPromise;
                } finally {
                    _inflightListLfPackPromise = null;
                }
            };

            const fetchTagJsonCached = async () => {
                const nowTag = Date.now();
                const cachedEntry = !opts.forceRefresh ? _cachedListTagQueryMap.get(tagUrl) : null;
                if (cachedEntry && (nowTag - cachedEntry.at) < LIST_TAG_QUERY_TTL_MS) {
                    return cachedEntry.data;
                }
                const data = await readOnlyJsonGet(tagUrl);
                if (data) {
                    if (_cachedListTagQueryMap.size >= LIST_TAG_QUERY_MAX_ENTRIES) {
                        const oldestKey = _cachedListTagQueryMap.keys().next().value;
                        if (oldestKey !== undefined) _cachedListTagQueryMap.delete(oldestKey);
                    }
                    _cachedListTagQueryMap.set(tagUrl, { data, at: Date.now() });
                }
                return data;
            };

            const [tJson, lfPack, dispMeta] = await Promise.all([
                fetchTagJsonCached(),
                fetchAllLiveFilters(),
                ensureCallDispositionsMeta()
            ]);
            const tags = [];
            if (tJson) {
                if (Array.isArray(tJson.results)) tags.push.apply(tags, tJson.results);
                else if (Array.isArray(tJson)) tags.push.apply(tags, tJson);
                else if (tJson.id !== undefined) tags.push(tJson);
            }

            // Identify exact resolved tag ID (numeric query, exact name match, or single unique match)
            const qNorm = q.replace(/\s+/g, " ").trim().toLowerCase();
            let resolvedTag = null;
            if (isNumericId) {
                resolvedTag = tags.find(t => t && String(t.id) === q) || null;
            } else {
                const exactName = tags.filter(t => t && String(t.name || "").replace(/\s+/g, " ").trim().toLowerCase() === qNorm);
                if (exactName.length === 1) resolvedTag = exactName[0];
                else if (tags.length === 1) resolvedTag = tags[0];
            }

            // Helper: safe read-only count getter with short 12s timeout that NEVER turns errors into 0
            const safeCountGet = async (url, label, errorsOut, rateFlag, customTimeoutMs) => {
                if (rateFlag && rateFlag.hit429) {
                    if (errorsOut) errorsOut.push(label + ": skipped (HTTP 429 cooldown)");
                    return null;
                }
                try {
                    const j = await readOnlyJsonGet(url, customTimeoutMs || 12000);
                    if (j && typeof j.count === "number" && Number.isFinite(j.count)) return j.count;
                    if (errorsOut) errorsOut.push(label + ": missing numeric count");
                    return null;
                } catch (e) {
                    const code = e && e.httpStatus ? e.httpStatus : null;
                    if (code === 429 && rateFlag) rateFlag.hit429 = true;
                    const st = code ? ("HTTP " + code) : String(e && e.message || e);
                    if (errorsOut) errorsOut.push(label + ": " + st);
                    return null;
                }
            };

            const wantContacts = opts.phase === "contacts" || (!opts.phase && opts.skipDeepMetrics !== true);
            const wantCalls = opts.phase === "calls" || (!opts.phase && opts.skipDeepMetrics !== true);
            const wantTagPerf = Boolean(opts.phase === "tagperformance" || wantContacts || opts.includeTagPerformance === true);
            let listContactInventory = null;
            let tagPerformance = null;
            let filterCallsStatus = wantCalls ? "COMPLETE" : "NOT_REQUESTED";
            const filterCallMetricsById = {};
            if (resolvedTag && resolvedTag.id !== undefined && resolvedTag.id !== null && wantContacts) {
                const tid = encodeURIComponent(String(resolvedTag.id));
                const base = "https://east-3.calltools.io/api/contacts/?tags__id=" + tid + "&page_size=1";
                const invErrs = [];
                const contactRateFlag = { hit429: false };
                // Run authoritative native /api/tagperformance/ concurrently with contact inventory counts (no /api/calls/ throttle contention)
                const tagPerfPromise = wantTagPerf
                    ? readOnlyTagPerformanceGet(resolvedTag.id, periodWin, { forceRefresh: Boolean(opts.forceRefresh) }).catch(e => ({ tagId: String(resolvedTag.id), range: mapPeriodToTagPerformanceRange(periodWin.key), periodKey: periodWin.key || "today", cacheStatus: "ERROR", status: "ERROR", record: null, error: String(e && e.message || e) }))
                    : Promise.resolve(null);
                // Batched (4 concurrent, 8s timeout each) with HTTP 429 short-circuit so search never hangs
                const [totalContacts, readyTrue, readyFalse, dncTrue, tpRes] = await Promise.all([
                    safeCountGet(base, "totalContacts", invErrs, contactRateFlag),
                    safeCountGet(base + "&ready=true", "readyTrue", invErrs, contactRateFlag),
                    safeCountGet(base + "&ready=false", "readyFalse", invErrs, contactRateFlag),
                    safeCountGet(base + "&do_not_contact=true", "dncTrue", invErrs, contactRateFlag),
                    tagPerfPromise
                ]);
                tagPerformance = tpRes || null;
                const [dncFalse, fdncTrue, fdncFalse, baseEligible] = await Promise.all([
                    safeCountGet(base + "&do_not_contact=false", "dncFalse", invErrs, contactRateFlag),
                    safeCountGet(base + "&all_phone_numbers_fdnc=true", "fdncTrue", invErrs, contactRateFlag),
                    safeCountGet(base + "&all_phone_numbers_fdnc=false", "fdncFalse", invErrs, contactRateFlag),
                    safeCountGet(base + "&ready=true&do_not_contact=false&all_phone_numbers_fdnc=false", "baseEligible", invErrs, contactRateFlag)
                ]);
                const [neverDialed, neverHumanConnected, latestHuman, latestMachine] = await Promise.all([
                    safeCountGet(base + "&calls_outbound=0", "neverDialed", invErrs, contactRateFlag),
                    safeCountGet(base + "&calls_outbound_human=0", "neverHumanConnected", invErrs, contactRateFlag),
                    safeCountGet(base + "&system_disposition=Answered+Human+Agentconnect", "latestHuman", invErrs, contactRateFlag),
                    safeCountGet(base + "&system_disposition=Answered+Machine", "latestMachine", invErrs, contactRateFlag)
                ]);
                const dispPromises = [];
                dispPromises.push(dispMeta && dispMeta.saleId
                    ? safeCountGet(base + "&call_disposition_id=" + encodeURIComponent(dispMeta.saleId), "saleDispContacts", invErrs, contactRateFlag)
                    : Promise.resolve(null));
                dispPromises.push(dispMeta && dispMeta.noPitchId
                    ? safeCountGet(base + "&call_disposition_id=" + encodeURIComponent(dispMeta.noPitchId), "noPitchDispContacts", invErrs, contactRateFlag)
                    : Promise.resolve(null));
                dispPromises.push(dispMeta && dispMeta.dncAllId
                    ? safeCountGet(base + "&call_disposition_id=" + encodeURIComponent(dispMeta.dncAllId), "dncDispContacts", invErrs, contactRateFlag)
                    : Promise.resolve(null));
                const [saleDispContacts, noPitchDispContacts, dncDispContacts] = await Promise.all(dispPromises);

                listContactInventory = {
                    tagId: String(resolvedTag.id),
                    totalContacts,
                    readyTrue,
                    readyFalse,
                    dncTrue,
                    dncFalse,
                    fdncTrue,
                    fdncFalse,
                    baseEligiblePreTzSuppress: baseEligible,
                    neverDialed,
                    attemptedContacts: (totalContacts !== null && neverDialed !== null && totalContacts >= neverDialed) ? (totalContacts - neverDialed) : null,
                    neverHumanConnected,
                    everHumanContacts: (totalContacts !== null && neverHumanConnected !== null && totalContacts >= neverHumanConnected) ? (totalContacts - neverHumanConnected) : null,
                    latestHuman,
                    latestMachine,
                    saleDispContacts,
                    noPitchDispContacts,
                    dncDispContacts,
                    saleDispositionId: dispMeta ? dispMeta.saleId : null,
                    noPitchDispositionId: dispMeta ? dispMeta.noPitchId : null,
                    dncAllDispositionId: dispMeta ? dispMeta.dncAllId : null,
                    readyConserved: (totalContacts !== null && readyTrue !== null && readyFalse !== null) ? (readyTrue + readyFalse === totalContacts) : null,
                    dncConserved: (totalContacts !== null && dncTrue !== null && dncFalse !== null) ? (dncTrue + dncFalse === totalContacts) : null,
                    fdncConserved: (totalContacts !== null && fdncTrue !== null && fdncFalse !== null) ? (fdncTrue + fdncFalse === totalContacts) : null,
                    observedAt: Date.now(),
                    source: "/api/contacts/?tags__id=" + String(resolvedTag.id),
                    errors: invErrs
                };
            }

            if (resolvedTag && resolvedTag.id !== undefined && resolvedTag.id !== null && wantCalls) {
                // Query period-scoped /api/calls/ counts for FILTER-VERIFIED live filters (dedicated first, cap 2, short-circuit on 429)
                // Also reuse fresh (<120s) LFT cached telemetry for today's window OR skip shared filters during active /api/calls/ 429 cooldown so search NEVER hangs on "LOADING FILTER CALLS..."!
                const matchedLf = lfPack.list.filter(f => {
                    if (!f || typeof f !== "object") return false;
                    const arr = [].concat(
                        Array.isArray(f.filter_tags) ? f.filter_tags : [],
                        Array.isArray(f.include_tags) ? f.include_tags : [],
                        Array.isArray(f.tag_ids) ? f.tag_ids : [],
                        Array.isArray(f.tags) ? f.tags : []
                    );
                    return arr.some(x => String(typeof x === "object" && x ? (x.id ?? x.tag_id) : x) === String(resolvedTag.id));
                });
                const prioritized = matchedLf.slice().sort((a, b) => {
                    const al = Array.isArray(a.filter_tags) ? a.filter_tags.length : 999;
                    const bl = Array.isArray(b.filter_tags) ? b.filter_tags.length : 999;
                    return al - bl;
                }).slice(0, 2);

                const callsRateFlag = { hit429: Boolean(typeof globalCallsRateLimitUntil !== "undefined" && globalCallsRateLimitUntil > Date.now()) };
                let reusedCacheCount = 0;
                for (const lf of prioritized) {
                    const fid = String(lf.id);
                    const tagsLen = Array.isArray(lf.filter_tags) ? lf.filter_tags.length : null;
                    const ownership = tagsLen === 1 ? "DEDICATED" : (tagsLen !== null && tagsLen > 1 ? "SHARED" : "UNKNOWN");
                    const cachedLft = (periodWin.key === "today" && typeof lftCountsByFilter !== "undefined" && lftCountsByFilter && lftCountsByFilter[fid]) ? lftCountsByFilter[fid] : null;
                    if (cachedLft && cachedLft.observedAt && (Date.now() - Number(cachedLft.observedAt)) < 120000 && cachedLft.dials !== undefined && cachedLft.dials !== null) {
                        reusedCacheCount++;
                        filterCallMetricsById[fid] = {
                            filterId: fid,
                            dials: Number(cachedLft.dials),
                            humanConnects: cachedLft.humanConnects !== undefined && cachedLft.humanConnects !== null ? Number(cachedLft.humanConnects) : null,
                            machineAmd: cachedLft.machineConnects !== undefined && cachedLft.machineConnects !== null ? Number(cachedLft.machineConnects) : null,
                            abandoned: cachedLft.abandoned !== undefined && cachedLft.abandoned !== null ? Number(cachedLft.abandoned) : null,
                            pitches: (cachedLft.isComplete && cachedLft.pitchesOver300Billsec !== undefined && cachedLft.pitchesOver300Billsec !== null) ? Number(cachedLft.pitchesOver300Billsec) : null,
                            saleCandidates: null,
                            ownership,
                            filterTagsCount: tagsLen,
                            period: periodWin.key,
                            periodLabel: periodWin.label,
                            timezone: periodWin.timezone,
                            source: "LFT_LIVE_CACHE (/api/calls/?live_filter_id=" + fid + ")",
                            errors: []
                        };
                        continue;
                    }
                    // Multi-tag SHARED filters cannot be attributed exclusively to the searched list and may span millions of rows;
                    // skip uncached /api/calls/ network polling for SHARED filters cleanly so loading terminates without stalls.
                    if (ownership !== "DEDICATED") {
                        filterCallMetricsById[fid] = {
                            filterId: fid,
                            dials: null, humanConnects: null, machineAmd: null, abandoned: null, saleCandidates: null,
                            ownership, filterTagsCount: tagsLen, period: periodWin.key, periodLabel: periodWin.label, timezone: periodWin.timezone,
                            source: "/api/calls/?live_filter_id=" + fid,
                            errors: ["Skipped network call counts (SHARED multi-tag filter; not list-exclusive)"]
                        };
                        continue;
                    }
                    // For DEDICATED filters during active 429 cooldown, fail gracefully without hanging in queue
                    if (callsRateFlag.hit429) {
                        filterCallsStatus = "COOLDOWN_SKIPPED";
                        filterCallMetricsById[fid] = {
                            filterId: fid,
                            dials: null, humanConnects: null, machineAmd: null, abandoned: null, saleCandidates: null,
                            ownership, filterTagsCount: tagsLen, period: periodWin.key, periodLabel: periodWin.label, timezone: periodWin.timezone,
                            source: "/api/calls/?live_filter_id=" + fid,
                            errors: ["Skipped: /api/calls/ rate-limit cooldown active"]
                        };
                        continue;
                    }
                    const callErrs = [];
                    const cBase = "https://east-3.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&" + periodWin.queryParams + "&page_size=1";
                    const dials = await safeCountGet(cBase, "dials", callErrs, callsRateFlag, 15000);
                    let human = null;
                    let machine = null;
                    let abandoned = null;
                    let saleCand = null;
                    if (dials !== null && dials > 0 && !callsRateFlag.hit429) {
                        human = await safeCountGet(cBase + "&system_disposition=Answered+Human+Agentconnect", "human", callErrs, callsRateFlag, 15000);
                        machine = await safeCountGet(cBase + "&system_disposition=Answered+Machine", "machine", callErrs, callsRateFlag, 15000);
                        abandoned = await safeCountGet(cBase + "&system_disposition=Answered+Human+Abandoned", "abandoned", callErrs, callsRateFlag, 15000);
                        if (dispMeta && dispMeta.saleId && !callsRateFlag.hit429) {
                            saleCand = await safeCountGet(cBase + "&call_disposition_id=" + encodeURIComponent(dispMeta.saleId), "saleCandidates", callErrs, callsRateFlag, 15000);
                        }
                    } else if (dials === 0) {
                        human = 0; machine = 0; abandoned = 0; saleCand = dispMeta && dispMeta.saleId ? 0 : null;
                    }
                    if (callsRateFlag.hit429 || callErrs.length > 0) filterCallsStatus = callsRateFlag.hit429 ? "COOLDOWN_SKIPPED" : "PARTIAL_ERRORS";
                    filterCallMetricsById[fid] = {
                        filterId: fid,
                        dials,
                        humanConnects: human,
                        machineAmd: machine,
                        abandoned,
                        saleCandidates: saleCand,
                        ownership,
                        filterTagsCount: tagsLen,
                        period: periodWin.key,
                        periodLabel: periodWin.label,
                        timezone: periodWin.timezone,
                        source: "/api/calls/?live_filter_id=" + fid,
                        errors: callErrs
                    };
                }
                if (reusedCacheCount > 0 && filterCallsStatus === "COMPLETE") {
                    filterCallsStatus = "REUSED_LFT_CACHE";
                }
            }

            return {
                tags,
                liveFilters: lfPack.list,
                listContactInventory,
                tagPerformance,
                filterCallMetricsById,
                dispositions: dispMeta ? { saleId: dispMeta.saleId, noPitchId: dispMeta.noPitchId, dncAllId: dispMeta.dncAllId, byId: dispMeta.byId } : null,
                periodWindow: periodWin,
                meta: {
                    liveFiltersTotal: lfPack.total,
                    liveFiltersReturned: lfPack.returned,
                    liveFiltersComplete: lfPack.complete,
                    liveFiltersHitPageCap: lfPack.hitPageCap,
                    liveFiltersDuplicatesDropped: lfPack.duplicatesDropped,
                    liveFiltersDetailMissing: lfPack.liveFiltersDetailMissing,
                    liveFiltersPages: lfPack.pages,
                    filterCallsStatus
                }
            };
        } catch (err) {
            return {
                tags: [], liveFilters: [], periodWindow: periodWin,
                error: "Read-only /api/tags/ query failed: " + String(err && err.message || err)
            };
        }
    }
    const _cachedListSuggestMap = new Map();
    const LIST_SUGGEST_TTL_MS = 20 * 1000;
    const LIST_SUGGEST_MAX_ENTRIES = 40;

    async function suggestListsReadOnly(rawQuery, options) {
        const opts = options && typeof options === "object" ? options : {};
        const q = String(rawQuery !== undefined && rawQuery !== null ? rawQuery : "").trim();
        if (!q) {
            return { tags: [], liveFilters: [], source: "EMPTY" };
        }
        const now = Date.now();
        const isNumericId = /^\d+$/.test(q);
        const cacheKey = q.toLowerCase();
        if (!opts.forceRefresh) {
            const cached = _cachedListSuggestMap.get(cacheKey);
            if (cached && (now - cached.at) < LIST_SUGGEST_TTL_MS) {
                return cached.data;
            }
        }
        const localTags = [];
        if (cachedTagsMetaById && typeof cachedTagsMetaById === "object") {
            Object.keys(cachedTagsMetaById).forEach(k => {
                const m = cachedTagsMetaById[k];
                if (m) localTags.push({ id: m.id, name: m.name, contact_count: m.contactCount });
            });
        }
        const localLf = (_cachedListLfPack && Array.isArray(_cachedListLfPack.list)) ? _cachedListLfPack.list : [];

        // If full catalog was loaded <15m ago AND query is non-empty, check local first + fetch focused /api/tags/ matches concurrently when >=2 chars or numeric
        const shouldQueryApi = isNumericId || q.length >= 2;
        let remoteTags = [];
        let lfList = localLf;
        let apiFailed = false;
        let apiError = null;
        if (shouldQueryApi && opts.localOnly !== true) {
            try {
                const tagUrl = isNumericId
                    ? ("https://east-3.calltools.io/api/tags/?page_size=25&search=" + encodeURIComponent(q))
                    : ("https://east-3.calltools.io/api/tags/?page_size=25&search=" + encodeURIComponent(q));
                const tasks = [
                    readOnlyJsonGet(tagUrl, 8000).catch(() => null),
                    isNumericId ? readOnlyJsonGet("https://east-3.calltools.io/api/tags/" + encodeURIComponent(q) + "/", 6000).catch(() => null) : Promise.resolve(null)
                ];
                if (localLf.length === 0) {
                    tasks.push(readOnlyJsonGet("https://east-3.calltools.io/api/livefilters/?page_size=max&ordering=name", 10000).catch(() => null));
                }
                const [tSearch, tExact, lfResp] = await Promise.all(tasks);
                if (tExact && tExact.id !== undefined) remoteTags.push(tExact);
                if (tSearch) {
                    const arr = Array.isArray(tSearch.results) ? tSearch.results : (Array.isArray(tSearch) ? tSearch : []);
                    remoteTags.push.apply(remoteTags, arr);
                }
                if (lfResp) {
                    const lfArr = Array.isArray(lfResp.results) ? lfResp.results : (Array.isArray(lfResp) ? lfResp : []);
                    if (lfArr.length > 0) lfList = lfArr;
                }
            } catch (e) {
                apiFailed = true;
                apiError = String(e && e.message || e);
            }
        }

        const mergedTags = [];
        const seenTagIds = new Set();
        remoteTags.concat(localTags).forEach(t => {
            if (!t || typeof t !== "object") return;
            const k = t.id !== undefined && t.id !== null ? String(t.id) : String(t.name || "");
            if (!k || seenTagIds.has(k)) return;
            seenTagIds.add(k);
            mergedTags.push(t);
        });

        const result = {
            tags: mergedTags,
            liveFilters: lfList,
            source: remoteTags.length > 0 ? "API_AND_CATALOG" : (localTags.length > 0 ? "CATALOG_CACHE" : "NONE"),
            error: apiFailed ? apiError : null
        };
        if (mergedTags.length > 0 && !apiFailed) {
            if (_cachedListSuggestMap.size >= LIST_SUGGEST_MAX_ENTRIES) {
                const oldest = _cachedListSuggestMap.keys().next().value;
                if (oldest !== undefined) _cachedListSuggestMap.delete(oldest);
            }
            _cachedListSuggestMap.set(cacheKey, { data: result, at: Date.now() });
        }
        return result;
    }

    const DID_REPUTATION_CACHE_TTL_MS = 120000;
    const DID_IDB_NAME = "ct_east3_did_intel_db_v1";
    const DID_IDB_STORE = "snapshots";
    let didReputationCache = { fetchedAt: 0, promise: null, data: null };
    let didFullSyncCache = { fetchedAt: 0, promise: null, data: null };

    function openDidIdb() {
        return new Promise((resolve) => {
            if (typeof indexedDB === "undefined") { resolve(null); return; }
            try {
                const req = indexedDB.open(DID_IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    try {
                        const db = req.result;
                        if (!db.objectStoreNames.contains(DID_IDB_STORE)) db.createObjectStore(DID_IDB_STORE);
                    } catch (_) {}
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
    }

    async function saveDidSnapshotToIdb(payload) {
        const db = await openDidIdb();
        if (!db || !payload) return false;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(DID_IDB_STORE, "readwrite");
                tx.objectStore(DID_IDB_STORE).put(payload, "latest");
                tx.oncomplete = () => { try { db.close(); } catch (_) {} resolve(true); };
                tx.onerror = () => { try { db.close(); } catch (_) {} resolve(false); };
            } catch (_) {
                try { db.close(); } catch (_2) {}
                resolve(false);
            }
        });
    }

    async function loadDidSnapshotFromIdb() {
        const db = await openDidIdb();
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(DID_IDB_STORE, "readonly");
                const req = tx.objectStore(DID_IDB_STORE).get("latest");
                req.onsuccess = () => { try { db.close(); } catch (_) {} resolve(req.result || null); };
                req.onerror = () => { try { db.close(); } catch (_) {} resolve(null); };
            } catch (_) {
                try { db.close(); } catch (_2) {}
                resolve(null);
            }
        });
    }

    /**
     * Full read-only CallTools DID Intelligence sync across /api/callerids/, /api/callerids/stats/,
     * /api/calleridgroups/ (?group=<id>), /api/calleridstrategies/, /api/campaigns/, /api/subscriptions/,
     * and /api/callerids/recentlydeleted/. Zero /api/calls/ bulk scanning.
     */
    async function syncDidIntelligenceReadOnly(options = {}) {
        const now = Date.now();
        const forceRefresh = !!(options && options.forceRefresh);
        if (!forceRefresh && didFullSyncCache.data && (now - didFullSyncCache.fetchedAt) < DID_REPUTATION_CACHE_TTL_MS) {
            return Object.assign({}, didFullSyncCache.data, { cacheHit: true });
        }
        if (!forceRefresh && didFullSyncCache.promise) {
            return didFullSyncCache.promise;
        }
        const runPromise = (async function () {
            const base = "https://east-3.calltools.io";
            const maxPages = Math.max(1, Math.min(80, Number((options && options.maxPages) || 40)));
            const fetchPaged = async (pathUrl, listKey, pageSize) => {
                const sep = pathUrl.includes("?") ? "&" : "?";
                const p1 = await readOnlyJsonGet(base + pathUrl + sep + "page_size=" + pageSize + "&page=1", 15000);
                if (!p1 || typeof p1 !== "object") throw new Error("Endpoint unavailable: " + pathUrl);
                const serverCount = typeof p1.count === "number" ? p1.count : (Array.isArray(p1[listKey]) ? p1[listKey].length : 0);
                const firstRows = Array.isArray(p1[listKey]) ? p1[listKey] : [];
                const actualPageSize = firstRows.length > 0 ? firstRows.length : pageSize;
                const totalPages = Math.ceil(serverCount / actualPageSize);
                const pagesToFetch = Math.min(maxPages, Math.max(1, totalPages));
                const allRows = firstRows.slice();
                let truncated = totalPages > maxPages;
                for (let startP = 2; startP <= pagesToFetch; startP += 4) {
                    const batch = [];
                    for (let p = startP; p < startP + 4 && p <= pagesToFetch; p++) {
                        batch.push(readOnlyJsonGet(base + pathUrl + sep + "page_size=" + actualPageSize + "&page=" + p, 15000));
                    }
                    const resBatch = await Promise.all(batch);
                    for (const res of resBatch) {
                        if (res && Array.isArray(res[listKey])) {
                            allRows.push(...res[listKey]);
                        } else {
                            truncated = true;
                        }
                    }
                }
                return { serverCount, rows: allRows, truncated, meta: p1["report meta data"] || null };
            };

            const [cidsRes, statsRes, groupsRes, stratsRes, campsRes, delRes, subsRes] = await Promise.all([
                fetchPaged("/api/callerids/", "results", 500),
                fetchPaged("/api/callerids/stats/", "records", 500),
                readOnlyJsonGet(base + "/api/calleridgroups/?page_size=100", 12000),
                readOnlyJsonGet(base + "/api/calleridstrategies/?page_size=100", 12000),
                readOnlyJsonGet(base + "/api/campaigns/?page_size=100", 12000),
                readOnlyJsonGet(base + "/api/callerids/recentlydeleted/?page_size=10", 10000).catch(() => null),
                readOnlyJsonGet(base + "/api/subscriptions/?page_size=10", 10000).catch(() => null)
            ]);

            const groups = Array.isArray(groupsRes && groupsRes.results) ? groupsRes.results : [];
            const groupMemberIds = {};
            for (const g of groups) {
                if (!g || g.id == null) continue;
                try {
                    const gPaged = await fetchPaged("/api/callerids/?group=" + encodeURIComponent(g.id), "results", 500);
                    groupMemberIds[g.id] = gPaged.rows.map(r => r && r.id).filter(v => v != null);
                    if (gPaged.truncated) cidsRes.truncated = true;
                } catch (_) {
                    groupMemberIds[g.id] = [];
                }
            }

            let inboundRoutes = [];
            if (options && options.includeInboundRoutes) {
                try {
                    const inbRes = await fetchPaged("/api/inboundroutes/", "results", 250);
                    inboundRoutes = inbRes.rows;
                } catch (_) {}
            }

            const rawPayload = {
                fetchedAt: Date.now(),
                callerIdsServerCount: cidsRes.serverCount,
                statsServerCount: statsRes.serverCount,
                statsTimeZone: (statsRes.meta && statsRes.meta.time_zone) ? statsRes.meta.time_zone : "US/Pacific",
                truncated: Boolean(cidsRes.truncated || statsRes.truncated),
                callerIds: cidsRes.rows,
                callerIdStats: statsRes.rows,
                groups,
                groupMemberIds,
                strategies: Array.isArray(stratsRes && stratsRes.results) ? stratsRes.results : [],
                campaigns: Array.isArray(campsRes && campsRes.results) ? campsRes.results : [],
                inboundRoutes,
                subscriptions: Array.isArray(subsRes && subsRes.results) ? subsRes.results : [],
                recentlyDeletedCount: (delRes && typeof delRes.count === "number") ? delRes.count : null,
                cacheHit: false
            };

            saveDidSnapshotToIdb(rawPayload).catch(() => false);
            didFullSyncCache = { fetchedAt: Date.now(), promise: null, data: rawPayload };
            return rawPayload;
        })();
        didFullSyncCache.promise = runPromise;
        try {
            return await runPromise;
        } catch (err) {
            if (didFullSyncCache.promise === runPromise) didFullSyncCache.promise = null;
            throw err;
        }
    }

    /**
     * Single-DID recent calls drill-down (1 serialized GET /api/calls/?source=<phone>&page_size=25).
     * Never used for bulk DID statistics; strictly honors CALLS_MIN_GAP_MS = 4500ms.
     */
    async function queryDidRecentCallsReadOnly(phoneNumber) {
        const clean = String(phoneNumber || "").trim();
        if (!clean) throw new Error("Phone number required");
        const url = "https://east-3.calltools.io/api/calls/?source=" + encodeURIComponent(clean) + "&page_size=25";
        const data = await readOnlyJsonGet(url, 15000);
        return {
            ok: true,
            phoneNumber: clean,
            count: typeof data?.count === "number" ? data.count : 0,
            results: Array.isArray(data?.results) ? data.results.slice(0, 25) : []
        };
    }

    /**
     * Read-only CallTools DID / CallerID Reputation reader using GET /api/callerids/ (+ stats).
     * Fixed vacuous-truth bug: empty ?negative_reputation=true probe NEVER suppresses full inspection
     * or claims 0% negative when DIDs are uninspected (null).
     */
    async function queryDidReputationReadOnly(options = {}) {
        const now = Date.now();
        const forceRefresh = !!(options && options.forceRefresh);
        const maxPages = Math.max(1, Math.min(80, Number((options && options.maxPages) || 40)));
        if (!forceRefresh && didReputationCache.data && (now - didReputationCache.fetchedAt) < DID_REPUTATION_CACHE_TTL_MS) {
            return { ...didReputationCache.data, cacheHit: true };
        }
        if (!forceRefresh && didReputationCache.promise) {
            return didReputationCache.promise;
        }
        const runPromise = (async function () {
            const baseUrl = "https://east-3.calltools.io/api/callerids/";
            const summaryPage = await readOnlyJsonGet(baseUrl + "?page_size=10", 12000);
            if (!summaryPage || typeof summaryPage !== "object") {
                throw new Error("CallerID reputation endpoint unavailable");
            }
            const totalDids = Number(summaryPage.count || 0);
            let negativeFilterProbe = null;
            let serverNegativeFilterVerified = false;
            try {
                negativeFilterProbe = await readOnlyJsonGet(baseUrl + "?negative_reputation=true&page_size=5", 10000);
                // Only trust server-side negative filter when it proves non-empty verified matches;
                // an empty (count===0) probe must NEVER skip inspecting all DIDs (null !== clean).
                if (
                    negativeFilterProbe &&
                    typeof negativeFilterProbe.count === "number" &&
                    negativeFilterProbe.count > 0 &&
                    Array.isArray(negativeFilterProbe.results) &&
                    negativeFilterProbe.results.length > 0 &&
                    negativeFilterProbe.count < totalDids &&
                    negativeFilterProbe.results.every(r => r && r.negative_reputation === true)
                ) {
                    serverNegativeFilterVerified = true;
                }
            } catch (_) {
                negativeFilterProbe = null;
            }

            const seenIds = new Set();
            const flaggedSamples = [];
            let inspectedCount = 0;
            let verifiedCleanCount = 0;
            let uninspectedCount = 0;
            let negativeReputationCount = 0;
            let attFlaggedCount = 0;
            let verizonFlaggedCount = 0;
            let tmobileFlaggedCount = 0;
            let ftcFlaggedCount = 0;
            let trueSpamFlaggedCount = 0;
            let iceHookFlaggedCount = 0;
            let nomoroboFlaggedCount = 0;
            let roboKillerFlaggedCount = 0;
            let youmailFlaggedCount = 0;
            let stiVerifiedCount = 0;
            let stiUnverifiedCount = 0;
            let pagesFetched = 0;
            let truncated = false;
            let nextUrl = serverNegativeFilterVerified
                ? (baseUrl + "?negative_reputation=true&page_size=200")
                : (baseUrl + "?page_size=500");

            const processRow = function (row) {
                if (!row || typeof row !== "object") return;
                const rowKey = row.id != null ? String(row.id) : String(row.phone_number || seenIds.size);
                if (seenIds.has(rowKey)) return;
                seenIds.add(rowKey);
                const isNeg = row.negative_reputation === true;
                const hasAnyFlag = Boolean(
                    isNeg || row.negative_reputation_detected_on || row.att_flagged_on || row.verizon_flagged_on ||
                    row.tmobile_flagged_on || row.ftc_complaints_on || row.true_spam_flagged_on ||
                    row.ice_hook_flagged_on || row.nomorobo_flagged_on || row.robo_killer_flagged_on || row.youmail_flagged_on
                );
                const hasCompletedCheck = Boolean(row.negative_reputation === false || hasAnyFlag);
                if (hasCompletedCheck) {
                    inspectedCount += 1;
                    if (!hasAnyFlag) verifiedCleanCount += 1;
                } else {
                    uninspectedCount += 1;
                }
                if (isNeg || hasAnyFlag) negativeReputationCount += 1;
                if (row.att_flagged_on) attFlaggedCount += 1;
                if (row.verizon_flagged_on) verizonFlaggedCount += 1;
                if (row.tmobile_flagged_on) tmobileFlaggedCount += 1;
                if (row.ftc_complaints_on) ftcFlaggedCount += 1;
                if (row.true_spam_flagged_on) trueSpamFlaggedCount += 1;
                if (row.ice_hook_flagged_on) iceHookFlaggedCount += 1;
                if (row.nomorobo_flagged_on) nomoroboFlaggedCount += 1;
                if (row.robo_killer_flagged_on) roboKillerFlaggedCount += 1;
                if (row.youmail_flagged_on) youmailFlaggedCount += 1;
                if (row.sti_verified === true) stiVerifiedCount += 1;
                else if (row.sti_verified === false) stiUnverifiedCount += 1;
                if (hasAnyFlag && flaggedSamples.length < 25) {
                    flaggedSamples.push({
                        id: row.id != null ? row.id : null,
                        phoneNumber: row.phone_number || row.caller_id || null,
                        name: row.name || null,
                        negativeReputation: isNeg,
                        negativeDetectedOn: row.negative_reputation_detected_on || null,
                        attFlaggedOn: row.att_flagged_on || null,
                        verizonFlaggedOn: row.verizon_flagged_on || null,
                        tmobileFlaggedOn: row.tmobile_flagged_on || null,
                        ftcComplaintsOn: row.ftc_complaints_on || null,
                        callsToday: Number(row.calls_today || 0),
                        callsThisHour: Number(row.calls_this_hour || 0)
                    });
                }
            };

            if (totalDids > 0) {
                while (nextUrl && pagesFetched < maxPages) {
                    const pageData = await readOnlyJsonGet(nextUrl, 12000);
                    pagesFetched += 1;
                    if (!pageData || !Array.isArray(pageData.results)) break;
                    for (const row of pageData.results) processRow(row);
                    const rawNext = pageData.next ? String(pageData.next) : "";
                    if (!rawNext) {
                        nextUrl = "";
                    } else if (/^https?:\/\//i.test(rawNext)) {
                        nextUrl = rawNext.startsWith("https://east-3.calltools.io/") ? rawNext : "";
                    } else if (rawNext.startsWith("/")) {
                        nextUrl = "https://east-3.calltools.io" + rawNext;
                    } else {
                        nextUrl = "";
                    }
                }
                if (nextUrl) truncated = true;
            }

            const expectedScopeCount = serverNegativeFilterVerified ? Number(negativeFilterProbe.count || 0) : totalDids;
            const effectiveNegCount = serverNegativeFilterVerified
                ? Number(negativeFilterProbe.count || negativeReputationCount)
                : negativeReputationCount;
            const coverageStatus = (totalDids === 0 || (!truncated && seenIds.size >= expectedScopeCount))
                ? "COMPLETE"
                : "PARTIAL";

            const effectiveInspectedCount = serverNegativeFilterVerified ? seenIds.size : inspectedCount;
            const payload = {
                ok: true,
                endpoint: "/api/callerids/",
                observedAt: new Date().toISOString(),
                cacheTtlMs: DID_REPUTATION_CACHE_TTL_MS,
                cacheHit: false,
                totalDids,
                recordsScanned: seenIds.size,
                inspectedCount: effectiveInspectedCount,
                verifiedCleanCount,
                uninspectedCount,
                expectedScopeCount,
                serverNegativeFilterVerified,
                coverageStatus,
                truncated,
                pagesFetched,
                negativeReputationCount: effectiveNegCount,
                negativeReputationPct: (serverNegativeFilterVerified && totalDids > 0 && coverageStatus === "COMPLETE")
                    ? Number(((effectiveNegCount / totalDids) * 100).toFixed(2))
                    : (inspectedCount > 0 ? Number(((effectiveNegCount / inspectedCount) * 100).toFixed(2)) : null),
                carrierFlags: {
                    att: attFlaggedCount,
                    verizon: verizonFlaggedCount,
                    tmobile: tmobileFlaggedCount,
                    ftc: ftcFlaggedCount,
                    trueSpam: trueSpamFlaggedCount,
                    iceHook: iceHookFlaggedCount,
                    nomorobo: nomoroboFlaggedCount,
                    roboKiller: roboKillerFlaggedCount,
                    youmail: youmailFlaggedCount
                },
                stiVerifiedCount,
                stiUnverifiedCount,
                flaggedSamples,
                sourceLimitation: inspectedCount === 0
                    ? "0 / " + seenIds.size + " DIDs have completed CallTools reputation checks (negative_reputation is null across scanned inventory; uninspected != clean; not multi-day historical reputation score trends)."
                    : "CallTools /api/callerids/ exposes snapshot flag timestamps (*_flagged_on) only, not multi-day historical reputation score trends."
            };
            didReputationCache = { fetchedAt: Date.now(), promise: null, data: payload };
            return payload;
        })();
        didReputationCache.promise = runPromise;
        try {
            return await runPromise;
        } catch (err) {
            if (didReputationCache.promise === runPromise) {
                didReputationCache.promise = null;
            }
            throw err;
        }
    }

    if (typeof window !== "undefined") {
        window.CT = window.CT || {};
        window.CT.queryListIntelligenceReadOnly = queryListIntelligenceReadOnly;
        window.CT.suggestListsReadOnly = suggestListsReadOnly;
        window.CT.buildListPeriodWindow = buildListPeriodWindow;
        window.CT.queryDidReputationReadOnly = queryDidReputationReadOnly;
        window.CT.syncDidIntelligenceReadOnly = syncDidIntelligenceReadOnly;
        window.CT.loadDidSnapshotFromIdb = loadDidSnapshotFromIdb;
        window.CT.queryDidRecentCallsReadOnly = queryDidRecentCallsReadOnly;
    }

    async function ensureTagsCatalogLoaded(forceRefresh) {
        const now = Date.now();
        if (!forceRefresh && cachedTagsCatalogMap && cachedTagsMetaById && (now - lastTagsCatalogAt) < 15 * 60 * 1000) {
            return { status: "COMPLETE", pages: 0, loop: false, error: null };
        }
        let tagsCatalogStatus = "UNKNOWN";
        let tagsCatalogPages = 0;
        let tagsCatalogLoop = false;
        let tagsCatalogError = null;
        try {
            const tMap = {};
            const tMeta = {};
            let tagsUrl = "https://east-3.calltools.io/api/tags/?page_size=max";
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
                    if (t && t.id !== undefined && t.name) {
                        const tid = String(t.id).trim();
                        const tname = String(t.name).trim();
                        tMap[tid] = tname;
                        tMeta[tid] = {
                            id: tid,
                            name: tname,
                            contactCount: (t.contact_count !== undefined && t.contact_count !== null && Number.isFinite(Number(t.contact_count))) ? Math.max(0, Number(t.contact_count)) : null,
                            contactsCountedOn: t.contacts_counted_on ? String(t.contacts_counted_on) : null,
                            lastUsedOn: t.last_used_on ? String(t.last_used_on) : null,
                            contactsArchived: Boolean(t.contacts_archived)
                        };
                    }
                });
                const rawNext = (tagsResp && typeof tagsResp.next === "string" && tagsResp.next.trim()) ? tagsResp.next.trim() : null;
                if (!rawNext) {
                    tagsUrl = null;
                } else {
                    let resolvedNext = null;
                    try {
                        const parsed = new URL(rawNext, "https://east-3.calltools.io");
                        if (parsed.origin === "https://east-3.calltools.io") resolvedNext = parsed.href;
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
                cachedTagsMetaById = Object.assign({}, cachedTagsMetaById || {}, tMeta);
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
        return { status: tagsCatalogStatus, pages: tagsCatalogPages, loop: tagsCatalogLoop, error: tagsCatalogError };
    }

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
                    const tMeta = {};
                    let tagsUrl = "https://east-3.calltools.io/api/tags/?page_size=max";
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
                            if (t && t.id !== undefined && t.name) {
                                const tid = String(t.id).trim();
                                const tname = String(t.name).trim();
                                tMap[tid] = tname;
                                tMeta[tid] = {
                                    id: tid,
                                    name: tname,
                                    contactCount: (t.contact_count !== undefined && t.contact_count !== null && Number.isFinite(Number(t.contact_count))) ? Math.max(0, Number(t.contact_count)) : null,
                                    contactsCountedOn: t.contacts_counted_on ? String(t.contacts_counted_on) : null,
                                    lastUsedOn: t.last_used_on ? String(t.last_used_on) : null,
                                    contactsArchived: Boolean(t.contacts_archived)
                                };
                            }
                        });
                        const rawNext = (tagsResp && typeof tagsResp.next === "string" && tagsResp.next.trim()) ? tagsResp.next.trim() : null;
                        if (!rawNext) {
                            tagsUrl = null;
                        } else {
                            let resolvedNext = null;
                            try {
                                const parsed = new URL(rawNext, "https://east-3.calltools.io");
                                if (parsed.origin === "https://east-3.calltools.io") resolvedNext = parsed.href;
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
                        try { if (typeof cachedTagsMetaById !== "undefined") cachedTagsMetaById = Object.assign({}, cachedTagsMetaById || {}, tMeta); } catch (_) {}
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
                        const cObj = await readOnlyJsonGet("https://east-3.calltools.io/api/contacts/" + encodeURIComponent(cid) + "/");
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
                    window.dispatchEvent(new CustomEvent("CT_EAST_3_CONTACT_TAGS_UPDATED", { detail: { updatedAt: cache.updatedAt, total: Object.keys(cache.items).length } }));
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
            window.dispatchEvent(new CustomEvent("CT_EAST_3_CONTACT_TAGS_UPDATED", { detail: cache.items[cid] }));
            document.dispatchEvent(new CustomEvent("CT_EAST_3_CONTACT_TAGS_UPDATED", { detail: cache.items[cid] }));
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
    const API_CALLS_TIMEOUT_MS = 45000;
    let supportingDomainsPromise = null;
    let lastForcedStatusCatalogRetryAt = 0;
    const OPERATIONAL_API_INTERVAL_MS = 15000;
    const LIVE_FILTERS_API_INTERVAL_MS = 30000;
    const USERS_MINIMAL_API_INTERVAL_MS = 60000;
    const METADATA_API_INTERVAL_MS = 180000;
    const CALLS_SALE_API_INTERVAL_MS = 60000;
    let lastLiveCallsApiAt = 0;
    let lastUsersApiAt = 0;
    let lastMetadataApiAt = 0;
    let lastOperationalApiAt = 0;
    let lastLiveFiltersApiAt = 0;
    let lastCallsSaleApiAt = 0;
    let liveCallsApiInFlight = false;
    let cachedUsersMap = null;
    let cachedTeamsCatalog = null;
    let lastTeamsApiAt = 0;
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
    let authDegradedSince = 0;
    let authDegradedReason = null;
    let authRecoveryConfirmedAt = 0;
    let lftAuthRecoveryPending = false;
    let lastAuthRecoveryTriggerAt = 0;
    let authRecoveryTimerId = null;
    let authRecoveryInstanceGen = 0;
    let globalCallsRateLimitUntil = 0;
    let lastCalls429At = 0;
    let calls429Consecutive = 0;
    let callsSuccessStreak = 0;
    let callsThrottleChain = Promise.resolve();
    let lastCallsDispatchAt = 0;
    const CALLS_RL_STORAGE_KEY = "ct_east3_calls_rl_v1";
    const callsRequestAuditLog = [];
    const callsPriorityQueue = [];
    let callsQueueRunning = false;
    function recordCallsAuditEntry(entry) {
        callsRequestAuditLog.push(entry);
        if (callsRequestAuditLog.length > 200) callsRequestAuditLog.splice(0, callsRequestAuditLog.length - 200);
    }
    function inferCallsConsumerPriority(url) {
        const u = String(url || "");
        if (u.includes("page_size=1") || u.includes("call_disposition_id=")) return { priority: 1, consumer: "ESSENTIAL_COUNTS_OR_SALES" };
        if (u.includes("source=")) return { priority: 2, consumer: "DID_RECENT_CALLS" };
        return { priority: 2, consumer: "HISTORICAL_PAGINATION_BACKFILL" };
    }
    function persistCallsRateLimitState() {
        try {
            if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local && isExtCtxValid()) {
                chrome.storage.local.set({
                    [CALLS_RL_STORAGE_KEY]: {
                        globalCallsRateLimitUntil,
                        lastCalls429At,
                        calls429Consecutive,
                        lastCallsDispatchAt,
                        updatedAt: Date.now()
                    }
                });
            }
        } catch (_) {}
    }
    try {
        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local && isExtCtxValid()) {
            chrome.storage.local.get([CALLS_RL_STORAGE_KEY], function (res) {
                const st = res && res[CALLS_RL_STORAGE_KEY];
                if (!st || typeof st !== "object") return;
                if (Number(st.globalCallsRateLimitUntil || 0) > globalCallsRateLimitUntil) globalCallsRateLimitUntil = Number(st.globalCallsRateLimitUntil);
                if (Number(st.lastCalls429At || 0) > lastCalls429At) lastCalls429At = Number(st.lastCalls429At);
                if (Number(st.lastCallsDispatchAt || 0) > lastCallsDispatchAt) lastCallsDispatchAt = Number(st.lastCallsDispatchAt);
                if (Number(st.globalCallsRateLimitUntil || 0) > Date.now() && Number(st.calls429Consecutive || 0) > calls429Consecutive) {
                    calls429Consecutive = Number(st.calls429Consecutive);
                }
            });
            if (chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === "function") {
                chrome.storage.onChanged.addListener(function (changes, area) {
                    if (area !== "local" || !changes || !changes[CALLS_RL_STORAGE_KEY]) return;
                    const st = changes[CALLS_RL_STORAGE_KEY].newValue;
                    if (!st || typeof st !== "object") return;
                    if (Number(st.globalCallsRateLimitUntil || 0) > globalCallsRateLimitUntil) globalCallsRateLimitUntil = Number(st.globalCallsRateLimitUntil);
                    if (Number(st.lastCalls429At || 0) > lastCalls429At) lastCalls429At = Number(st.lastCalls429At);
                    if (Number(st.lastCallsDispatchAt || 0) > lastCallsDispatchAt) lastCallsDispatchAt = Number(st.lastCallsDispatchAt);
                });
            }
        }
    } catch (_) {}
    let tokenRefreshWaitPromise = null;
    const CALLS_MIN_GAP_MS = 4500;
    let callsAdaptiveGapMs = CALLS_MIN_GAP_MS;
    const callsInFlightByUrl = new Map();
    const apiCoordinator = (typeof window !== "undefined" && window.CT && typeof window.CT.createApiCoordinator === "function")
        ? (window.__CT_EAST3_API_COORDINATOR__ || (window.__CT_EAST3_API_COORDINATOR__ = window.CT.createApiCoordinator()))
        : null;
    const cachedNbTodayByFilter = Object.create(null);
    const cachedTailVerifByKey = Object.create(null);
    const rejectedTokensUntil = new Map();

    async function readSharedCallsRlFromStorage() {
        return new Promise(function (resolve) {
            try {
                if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local && isExtCtxValid()) {
                    chrome.storage.local.get([CALLS_RL_STORAGE_KEY], function (res) {
                        const st = res && res[CALLS_RL_STORAGE_KEY];
                        if (st && typeof st === "object") {
                            if (Number(st.globalCallsRateLimitUntil || 0) > globalCallsRateLimitUntil) globalCallsRateLimitUntil = Number(st.globalCallsRateLimitUntil);
                            if (Number(st.lastCalls429At || 0) > lastCalls429At) lastCalls429At = Number(st.lastCalls429At);
                            if (Number(st.lastCallsDispatchAt || 0) > lastCallsDispatchAt) lastCallsDispatchAt = Number(st.lastCallsDispatchAt);
                            if (Number(st.globalCallsRateLimitUntil || 0) > Date.now() && Number(st.calls429Consecutive || 0) > calls429Consecutive) {
                                calls429Consecutive = Number(st.calls429Consecutive);
                            }
                        }
                        resolve(st || null);
                    });
                    return;
                }
            } catch (_) {}
            resolve(null);
        });
    }

    async function runSerializedCallsRequest(taskFn, gapMs, opts) {
        const meta = opts || {};
        const priority = Number.isFinite(Number(meta.priority)) ? Number(meta.priority) : 2;
        const consumer = String(meta.consumer || "UNKNOWN_CALLER");
        const execSerialized = async function () {
            await readSharedCallsRlFromStorage();
            const baseGap = Number.isFinite(gapMs) ? gapMs : CALLS_MIN_GAP_MS;
            const jitter = baseGap > 0 ? Math.floor(Math.random() * 250) : 0;
            const effectiveGap = baseGap + jitter;
            if (effectiveGap > 0) {
                const nowT = Date.now();
                const waitMs = Math.max(0, lastCallsDispatchAt + effectiveGap - nowT);
                if (waitMs > 0) await new Promise(function (r) { setTimeout(r, waitMs); });
            }
            try {
                const res = await taskFn();
                recordCallsAuditEntry({ ts: Date.now(), consumer, priority, status: res ? res.status : null, url: String(meta.url || "").slice(0, 120) });
                return res;
            } finally {
                lastCallsDispatchAt = Date.now();
                persistCallsRateLimitState();
            }
        };
        const runWithLock = function () {
            if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
                return navigator.locks.request("ct_east3_calls_dispatch_lock", { mode: "exclusive" }, execSerialized);
            }
            // Fail closed for non-essential callers if in a real Chrome browser without Web Locks
            const isRealBrowser = Boolean(typeof navigator !== "undefined" && /Chrome\//.test(String(navigator.userAgent || "")));
            if (isRealBrowser && priority >= 2) {
                return Promise.reject(new Error("Shared Web Locks unavailable; failing closed for non-essential /api/calls/ backfill (" + consumer + ")"));
            }
            return execSerialized();
        };
        return new Promise(function (resolve, reject) {
            callsPriorityQueue.push({ priority, run: runWithLock, resolve, reject });
            callsPriorityQueue.sort(function (a, b) { return a.priority - b.priority; });
            if (callsQueueRunning) return;
            callsQueueRunning = true;
            (async function drain() {
                while (callsPriorityQueue.length > 0) {
                    const next = callsPriorityQueue.shift();
                    try { next.resolve(await next.run()); } catch (err) { next.reject(err); }
                }
                callsQueueRunning = false;
            })();
        });
    }

    async function waitForFreshSessionToken(failedTok, ctrlSignal) {
        if (failedTok) rejectedTokensUntil.set(failedTok, Date.now() + 60000);
        if (tokenRefreshWaitPromise) return tokenRefreshWaitPromise;
        tokenRefreshWaitPromise = (async function () {
            const failedSig = computeSessionTokenSig(failedTok);
            try {
                if (typeof window !== "undefined" && typeof window.postMessage === "function") {
                    window.postMessage({ type: "CT_EAST_3_SYNC_TOKEN_ONLY", rejectedTokenSig: failedSig }, window.location.origin || "https://east-3.calltools.io");
                }
            } catch (_) {}
            for (let step = 0; step < 30; step++) {
                if (ctrlSignal && ctrlSignal.aborted) break;
                if (step === 10 || step === 20) {
                    try {
                        if (typeof window !== "undefined" && typeof window.postMessage === "function") {
                            window.postMessage({ type: "CT_EAST_3_SYNC_TOKEN_ONLY", rejectedTokenSig: failedSig }, window.location.origin || "https://east-3.calltools.io");
                        }
                    } catch (_) {}
                }
                await new Promise(function (r) { setTimeout(r, 250); });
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
                ? (document.documentElement.getAttribute("data-ct-east3-ng-token") || "")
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
        if (appRoot && appRoot.querySelector("table, mat-table")) return false;
        const spinner = appRoot ? appRoot.querySelector("mat-spinner, mat-progress-bar, [role='progressbar']") : null;
        if (spinner) return true;
        return false;
    }

    async function readOnlyJsonGet(url, timeoutMs) {
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") {
            throw new Error("CT.readOnlyRequest unavailable");
        }
        const canonUrl = (typeof apiCoordinator !== "undefined" && apiCoordinator) ? apiCoordinator.canonicalizeUrl(url) : url;
        if (typeof callsInFlightByUrl !== "undefined" && callsInFlightByUrl.has(canonUrl)) {
            return callsInFlightByUrl.get(canonUrl);
        }
        const reqPromise = (async function () {
        const isCallsEndpoint = url.includes("/api/calls/");
        const authStartAt = Date.now();
        const epHealth = (typeof apiCoordinator !== "undefined" && apiCoordinator) ? apiCoordinator.getEndpointHealth(apiCoordinator.resolveEndpoint(url)) : null;
        if (epHealth && epHealth.cooldownUntil > authStartAt) {
            if (isCallsEndpoint) globalCallsRateLimitUntil = Math.max(globalCallsRateLimitUntil, epHealth.cooldownUntil);
            const remSecEp = Math.max(1, Math.ceil((epHealth.cooldownUntil - authStartAt) / 1000));
            const errEp = new Error("HTTP 429 (Circuit OPEN for " + epHealth.endpoint + "; cooldown " + remSecEp + "s)");
            errEp.httpStatus = 429;
            errEp.errorCategory = "RATE_LIMIT";
            throw errEp;
        }
        const shortPath = (() => { try { return new URL(url).pathname; } catch (_) { return String(url || "").split("?")[0]; } })();
        if (isCallsEndpoint && globalCallsRateLimitUntil > authStartAt) {
            const remSec = Math.max(1, Math.ceil((globalCallsRateLimitUntil - authStartAt) / 1000));
            const errRl = new Error("HTTP 429 (CallTools /api/calls/ rate-limit cooldown " + remSec + "s) for " + shortPath);
            errRl.httpStatus = 429;
            errRl.errorCategory = "RATE_LIMIT";
            throw errRl;
        }
        const effTimeout = Number(timeoutMs || (isCallsEndpoint ? (typeof API_CALLS_TIMEOUT_MS !== "undefined" ? API_CALLS_TIMEOUT_MS : 45000) : API_REQUEST_TIMEOUT_MS));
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
                if (resp && resp.status === 401) {
                    await waitForFreshSessionToken(tokNow, ctrl ? ctrl.signal : null);
                    const refreshedTok = getCurrentSessionToken();
                    if (refreshedTok && refreshedTok !== tokNow) {
                        const retryHdrs = { Accept: "application/json", Authorization: "Bearer " + refreshedTok };
                        const retryOpts = { method: "GET", headers: retryHdrs, credentials: "same-origin" };
                        if (ctrl) retryOpts.signal = ctrl.signal;
                        resp = await window.CT.readOnlyRequest(url, retryOpts);
                        if (resp && resp.status === 401) {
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
        const callsMeta = isCallsEndpoint ? inferCallsConsumerPriority(url) : { priority: 1, consumer: "OTHER_API" };
        const resp = (isCallsEndpoint && typeof runSerializedCallsRequest === "function")
            ? await runSerializedCallsRequest(executeHttpGet, isRealChromeBrowser ? Math.max(CALLS_MIN_GAP_MS, callsAdaptiveGapMs) : (calls429Consecutive > 0 ? 50 : 0), { priority: callsMeta.priority, consumer: callsMeta.consumer, url })
            : await executeHttpGet();
        if (!resp || !resp.ok) {
            const st = resp ? Number(resp.status) : 0;
            if (st === 429) {
                lastCalls429At = Date.now();
                calls429Consecutive += 1;
                callsSuccessStreak = 0;
                callsAdaptiveGapMs = Math.min(10000, Math.round(Math.max(callsAdaptiveGapMs, CALLS_MIN_GAP_MS) * 1.5));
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
                const jitterMs = 500 + Math.floor(Math.random() * 2000);
                retryAfterMs = Math.min(180000, retryAfterMs + jitterMs);
                globalCallsRateLimitUntil = Math.max(globalCallsRateLimitUntil, Date.now() + retryAfterMs);
                persistCallsRateLimitState();
                const err429 = new Error("HTTP 429 for " + shortPath + " (cooldown " + Math.round(retryAfterMs / 1000) + "s)");
                err429.httpStatus = 429;
                err429.errorCategory = "RATE_LIMIT";
                throw err429;
            }
            if (st === 401 || st === 403) {
                const isWfEndpoint = url.includes("/api/agentstatuses") || url.includes("/api/livephonecalls");
                if (isWfEndpoint) {
                    apiWorkforceConfirmedOk = false;
                }
                if (st === 401) {
                    authDegradedSince = authDegradedSince || Date.now();
                    authDegradedReason = "HTTP_401";
                }
                // Only back off briefly and prevent uncoordinated retry floods when no new token is available
                if (!tok && st === 401) {
                    apiGlobalNoTokenBackoffUntil = Date.now() + 12000;
                } else if (st === 401 && isWfEndpoint) {
                    apiGlobalNoTokenBackoffUntil = Date.now() + 8000;
                }
                if (isWfEndpoint) {
                    apiWorkforceAuthBackoffUntil = Date.now() + 5000;
                    apiWorkforceBlockedTokenSig = getCurrentSessionTokenSig();
                }
            }
            const err = new Error("HTTP " + (resp ? resp.status : "NO_RESPONSE") + " for " + url);
            err.httpStatus = st || null;
            err.errorCategory = st === 401 ? "AUTH" : (st === 403 ? "PERMISSION_DENIED" : ((st === 400 || st === 404) ? "UNSUPPORTED_PARAM" : (st >= 500 ? "SERVER_ERROR" : "NETWORK_ERROR")));
            throw err;
        }
        apiWorkforceConfirmedOk = true;
        apiWorkforceAuthBackoffUntil = 0;
        apiGlobalNoTokenBackoffUntil = 0;
        if (authDegradedSince > 0) {
            authDegradedSince = 0;
            authDegradedReason = null;
            authRecoveryConfirmedAt = Date.now();
            if (lftAuthRecoveryPending && !lftApiInFlight && !lftPagesInFlight && !authRecoveryTimerId && !extContextInvalidated && isExtCtxValid() && globalCallsRateLimitUntil <= Date.now() && (Date.now() - lastAuthRecoveryTriggerAt) >= 5000) {
                lastAuthRecoveryTriggerAt = Date.now();
                const scheduledGen = authRecoveryInstanceGen;
                authRecoveryTimerId = setTimeout(function () {
                    authRecoveryTimerId = null;
                    if (scheduledGen !== authRecoveryInstanceGen) return;
                    if (extContextInvalidated || !isExtCtxValid()) return;
                    if (!lftAuthRecoveryPending || authRecoveryConfirmedAt <= 0 || (Date.now() - authRecoveryConfirmedAt) >= 30000) return;
                    if (lftApiInFlight || lftPagesInFlight || globalCallsRateLimitUntil > Date.now() || calls429Consecutive > 0) return;
                    if (lastLftApiAt && (Date.now() - lastLftApiAt) < 5000) return;
                    if (typeof pollLiveFilterCallsTelemetry === "function") {
                        try { pollLiveFilterCallsTelemetry(Date.now(), null, false).catch(function () {}); } catch (_) {}
                    }
                }, 50);
            }
        }
        if (isCallsEndpoint) {
            callsSuccessStreak += 1;
            if (calls429Consecutive > 0 && globalCallsRateLimitUntil <= Date.now() && callsSuccessStreak >= 2) {
                calls429Consecutive = 0;
                persistCallsRateLimitState();
            }
            if (callsSuccessStreak >= 5) {
                callsSuccessStreak = 0;
                if (callsAdaptiveGapMs > CALLS_MIN_GAP_MS) callsAdaptiveGapMs = Math.max(CALLS_MIN_GAP_MS, Math.round(callsAdaptiveGapMs * 0.9));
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
        })();
        if (typeof callsInFlightByUrl !== "undefined") callsInFlightByUrl.set(canonUrl, reqPromise);
        try {
            return await reqPromise;
        } finally {
            if (typeof callsInFlightByUrl !== "undefined" && callsInFlightByUrl.get(canonUrl) === reqPromise) {
                callsInFlightByUrl.delete(canonUrl);
            }
        }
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
                extension: u.extension !== undefined && u.extension !== null ? String(u.extension).trim() : null,
                teamId: u.team_id !== undefined && u.team_id !== null ? String(u.team_id).trim() : (typeof u.team === "number" || (typeof u.team === "string" && u.team.trim()) ? String(u.team).trim() : (u.team && typeof u.team === "object" && u.team.id !== undefined ? String(u.team.id).trim() : null)),
                teamName: u.team_name ? String(u.team_name).trim() : (u.team && typeof u.team === "object" && u.team.name ? String(u.team.name).trim() : null)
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
            teamId: (userMeta && userMeta.teamId) || (row.team_id !== undefined && row.team_id !== null ? String(row.team_id).trim() : (row.team && typeof row.team === "object" && row.team.id !== undefined ? String(row.team.id).trim() : null)),
            teamName: (userMeta && userMeta.teamName) || (row.team_name ? String(row.team_name).trim() : (row.team && typeof row.team === "object" && row.team.name ? String(row.team.name).trim() : null)),
            accountId: row.account_id !== undefined && row.account_id !== null ? String(row.account_id).trim() : null,
            psEndpointId: row.ps_endpoint_id ? String(row.ps_endpoint_id).trim() : null,
            webPhoneRegisteredOn: row.web_phone_registered_on ? String(row.web_phone_registered_on) : null,
            lastCallOn: row.last_call_on ? String(row.last_call_on) : null,
            campaignModifiedOn: row.campaign_modified_on ? String(row.campaign_modified_on) : null,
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
        const rawLf = call.live_filter !== undefined && call.live_filter !== null ? call.live_filter : (call.live_filter_id !== undefined && call.live_filter_id !== null ? call.live_filter_id : null);
        const lfId = rawLf !== null && String(rawLf).trim() !== "" ? String(rawLf).trim() : null;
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
        try { window.__CT_EAST3_API_HEALTH__ = out; } catch (_) {}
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
        if (globalCallsRateLimitUntil > now || calls429Consecutive > 0 || (lastCalls429At && (now - lastCalls429At) < 90000)) return false;
        const minSaleGapMs = forceNow ? 15000 : CALLS_SALE_API_INTERVAL_MS;
        if (lastCallsSaleApiAt && (now - lastCallsSaleApiAt) < minSaleGapMs) return false;
        callsSaleApiInFlight = true;
        try {
            if (!Array.isArray(cachedSaleDispositionIds) || cachedSaleDispositionIds.length === 0) {
                try {
                    const dispResp = await readOnlyJsonGet("https://east-3.calltools.io/api/calldispositions/?page_size=max");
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
                if (globalCallsRateLimitUntil > Date.now() || calls429Consecutive > 0) {
                    anyPartial = true;
                    break;
                }
                const dispParam = cachedSaleDispositionIds[dIdx];
                let nextUrl = "https://east-3.calltools.io/api/calls/?ordering=-pk&page=1&page_size=250&call_disposition_id=" + encodeURIComponent(dispParam) + "&start__date_local_today=true";
                let pageGuard = 0;
                let dispTotalAdded = false;
                while (nextUrl && pageGuard < 40) {
                    if (globalCallsRateLimitUntil > Date.now() || calls429Consecutive > 0) {
                        anyPartial = true;
                        break;
                    }
                    pageGuard++;
                    pagesFetched++;
                    const callsPayload = await readOnlyJsonGet(nextUrl);
                    if (callsPayload && callsPayload.count !== undefined && callsPayload.count !== null && !dispTotalAdded) {
                        totalApiCount += Number(callsPayload.count);
                        dispTotalAdded = true;
                    }
                    apiSaleRaw = apiSaleRaw.concat(unwrapApiList(callsPayload));
                    nextUrl = (callsPayload && typeof callsPayload.next === "string" && callsPayload.next.includes("east-3.calltools.io/api/calls")) ? callsPayload.next : null;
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
                return readOnlyJsonGet("https://east-3.calltools.io/api/queuestatuses/?page=1&page_size=50");
            });
            if (res.status === "skipped_in_flight" || res.status === "skipped_backoff" || res.status === "skipped_cadence") return false;
            lastQueuesApiAt = now;

            if (res.status === "fulfilled" && res.value) {
                let qList = unwrapApiList(res.value).slice();
                let nextQueueUrl = (res.value && !Array.isArray(res.value) && typeof res.value.next === "string" && res.value.next.includes("east-3.calltools.io/api/queuestatuses")) ? res.value.next : null;
                let qPages = 1;
                while (nextQueueUrl && qPages < 10) {
                    qPages++;
                    try {
                        const qp = await readOnlyJsonGet(nextQueueUrl);
                        qList = qList.concat(unwrapApiList(qp));
                        nextQueueUrl = (qp && !Array.isArray(qp) && typeof qp.next === "string" && qp.next.includes("east-3.calltools.io/api/queuestatuses")) ? qp.next : null;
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
                    try { window.dispatchEvent(new CustomEvent("CT_EAST_3_INBOUND_API_UPDATED", { detail: { queues: apiQueues, observedAt: qNow } })); } catch (_) {}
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
                return readOnlyJsonGet("https://east-3.calltools.io/api/campaignstatuses/?page=1&page_size=100&ordering=-pk");
            });
            if (res.status === "skipped_in_flight" || res.status === "skipped_backoff" || res.status === "skipped_cadence") return false;
            lastCampaignStatusesApiAt = res.status === "fulfilled" ? Date.now() : 0;

            if (res.status === "fulfilled" && res.value) {
                let cList = unwrapApiList(res.value).slice();
                let nextCampUrl = (res.value && !Array.isArray(res.value) && typeof res.value.next === "string" && res.value.next.includes("east-3.calltools.io/api/campaignstatuses")) ? res.value.next : null;
                let cPages = 1;
                while (nextCampUrl && cPages < 10) {
                    cPages++;
                    try {
                        const cp = await readOnlyJsonGet(nextCampUrl);
                        cList = cList.concat(unwrapApiList(cp));
                        nextCampUrl = (cp && !Array.isArray(cp) && typeof cp.next === "string" && cp.next.includes("east-3.calltools.io/api/campaignstatuses")) ? cp.next : null;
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
                            const det = await readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/" + encodeURIComponent(cid) + "/");
                            if (det && typeof det === "object") {
                                cachedCampaignDetailsById[cid] = det;
                                const fid = det.live_filter !== undefined && det.live_filter !== null ? String(det.live_filter).trim() : "";
                                if (fid !== prevFid || det.channels_per_agent !== prevCh) bgDetailChanged = true;
                                if (fid && (!cachedFiltersMap || !cachedFiltersMap[fid])) {
                                    try {
                                        const lfRaw = await readOnlyJsonGet("https://east-3.calltools.io/api/livefilters/" + encodeURIComponent(fid) + "/");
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
        let nextUrl = "https://east-3.calltools.io/api/statuses/?page_size=max";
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
                    nextUrl = "https://east-3.calltools.io/api/statuses/?page=1&page_size=100";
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
                    const parsed = new URL(rawNext, "https://east-3.calltools.io");
                    nextUrl = (parsed.origin === "https://east-3.calltools.io") ? parsed.href : null;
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
        const needTeams = Boolean(forceNow || !cachedTeamsCatalog || !lastTeamsApiAt || (now - lastTeamsApiAt) >= METADATA_API_INTERVAL_MS);
        const needLiveFilters = Boolean(forceNow || !cachedLiveFiltersCatalog || !lastLiveFiltersApiAt || (now - lastLiveFiltersApiAt) >= LIVE_FILTERS_API_INTERVAL_MS);
        if (!needUsers && !needMetadata && !needTeams && !needLiveFilters) return true;

        supportingDomainsPromise = (async function () {
            let updatedAny = false;
            try {
                const settled = await Promise.allSettled([
                    needUsers ? acquireDomainFeed("agent_identities", "/api/users/minimal/", USERS_MINIMAL_API_INTERVAL_MS, forceNow, function () {
                        return readOnlyJsonGet("https://east-3.calltools.io/api/users/minimal/?page_size=max");
                    }) : Promise.resolve({ status: "skipped" }),
                    needMetadata ? acquireDomainFeed("agent_status_catalog", "/api/statuses/", METADATA_API_INTERVAL_MS, forceNow, fetchPaginatedStatusesCatalog) : Promise.resolve({ status: "skipped" }),
                    needMetadata ? acquireDomainFeed("dispositions", "/api/calldispositions/", METADATA_API_INTERVAL_MS, forceNow, function () {
                        return readOnlyJsonGet("https://east-3.calltools.io/api/calldispositions/?page_size=max");
                    }) : Promise.resolve({ status: "skipped" }),
                    needLiveFilters ? acquireDomainFeed("live_filters", "/api/livefilters/", LIVE_FILTERS_API_INTERVAL_MS, forceNow, function () {
                        return readOnlyJsonGet("https://east-3.calltools.io/api/livefilters/?page_size=max&ordering=name");
                    }) : Promise.resolve({ status: "skipped" }),
                    needTeams ? acquireDomainFeed("teams_catalog", "/api/teams/minimal/", METADATA_API_INTERVAL_MS, forceNow, function () {
                        return readOnlyJsonGet("https://east-3.calltools.io/api/teams/minimal/?page_size=max");
                    }) : Promise.resolve({ status: "skipped" })
                ]);
                const unwrapDomain = function (s) {
                    if (!s || s.status !== "fulfilled" || !s.value) return { status: "skipped" };
                    const acq = s.value;
                    if (acq.status !== "fulfilled" && acq.status !== "ok") return { status: "skipped" };
                    const val = acq.value !== undefined ? acq.value : acq.data;
                    return val !== undefined ? { status: "fulfilled", value: val } : { status: "skipped" };
                };
                const [usersRes, statusesRes, disposRes, filtersRes, teamsRes] = settled.map(unwrapDomain);
                if (teamsRes && teamsRes.status === "fulfilled" && teamsRes.value) {
                    const rawTeams = unwrapApiList(teamsRes.value);
                    if (rawTeams.length > 0) {
                        cachedTeamsCatalog = rawTeams.filter(function (t) { return t && t.id !== undefined && t.id !== null; }).map(function (t) {
                            return { id: String(t.id), name: String(t.name || ("Team #" + t.id)).trim() };
                        });
                        lastTeamsApiAt = Date.now();
                        updatedAny = true;
                    }
                }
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
                            const parsedLf = new URL(nextLfUrl, "https://east-3.calltools.io");
                            if (parsedLf.origin === "https://east-3.calltools.io" && parsedLf.pathname.includes("/api/livefilters")) {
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
                    return await readOnlyJsonGet("https://east-3.calltools.io/api/livephonecalls/?page_size=max");
                } catch (eMax) {
                    const msg = String(eMax && eMax.message ? eMax.message : "");
                    if (msg.includes("HTTP 400") || msg.includes("HTTP 404")) {
                        try {
                            return await readOnlyJsonGet("https://east-3.calltools.io/api/livephonecalls/?page=1&page_size=250");
                        } catch (e250) {
                            return await readOnlyJsonGet("https://east-3.calltools.io/api/livephonecalls/");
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
                        const parsedCall = new URL(nextCallsUrl, "https://east-3.calltools.io");
                        if (parsedCall.origin === "https://east-3.calltools.io" && parsedCall.pathname.includes("/api/livephonecalls")) {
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
                if (typeof recordLftLivePhoneCallsSnapshot === "function") {
                    recordLftLivePhoneCallsSnapshot(retainedCalls, callsDoneAt);
                }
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
                const tl = Array.isArray(window.__CT_EAST3_API_TIMELINE__) ? window.__CT_EAST3_API_TIMELINE__ : [];
                tl.push({ feedId: "live_calls", snapshotSeq: seq, requestStartedAt: now, completedAt: Date.now(), requestDurationMs: res.latencyMs || (Date.now() - now), publicationDurationMs: pubMsLpc, completeness: (patch.livePhoneCallsMeta && patch.livePhoneCallsMeta.completeness) || "UNKNOWN" });
                window.__CT_EAST3_API_TIMELINE__ = tl.slice(-20);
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
            const selectedTeamId = (function () {
                try {
                    const tid = String(localStorage.getItem("ct_east3_selected_team_id_v1") || "").trim();
                    return /^[0-9]+$/.test(tid) ? tid : "";
                } catch (_) { return ""; }
            })();
            const teamQuerySuffix = selectedTeamId ? ("&team=" + encodeURIComponent(selectedTeamId)) : "";
            const res = await acquireDomainFeed("agent_statuses", "/api/agentstatuses/", adaptiveIntervalMs, forceNow, async function () {
                try {
                    return await readOnlyJsonGet("https://east-3.calltools.io/api/agentstatuses/?page_size=max" + teamQuerySuffix);
                } catch (eMaxAg) {
                    const msgAg = String(eMaxAg && eMaxAg.message ? eMaxAg.message : "");
                    if (msgAg.includes("HTTP 400") || msgAg.includes("HTTP 404")) {
                        try {
                            return await readOnlyJsonGet("https://east-3.calltools.io/api/agentstatuses/?page=1&page_size=250" + teamQuerySuffix);
                        } catch (e250Ag) {
                            return await readOnlyJsonGet("https://east-3.calltools.io/api/agentstatuses/" + (selectedTeamId ? ("?team=" + encodeURIComponent(selectedTeamId)) : ""));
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
            if (cachedTeamsCatalog) {
                patch.teamsCatalog = cachedTeamsCatalog;
                patch.teamsCatalogAt = lastTeamsApiAt;
            }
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
                        const parsedAg = new URL(nextAgentUrl, "https://east-3.calltools.io");
                        if (parsedAg.origin === "https://east-3.calltools.io" && parsedAg.pathname.includes("/api/agentstatuses")) {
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
                        completeness: agComp,
                        teamScopeId: selectedTeamId || null,
                        teamScope: selectedTeamId ? "TEAM_FILTERED" : "ALL_TEAMS"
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
                const tl = Array.isArray(window.__CT_EAST3_API_TIMELINE__) ? window.__CT_EAST3_API_TIMELINE__ : [];
                tl.push({ feedId: "agent_statuses", snapshotSeq: seq, requestStartedAt: now, completedAt: Date.now(), requestDurationMs: res.latencyMs || (Date.now() - now), publicationDurationMs: pubMsAg, completeness: (patch.larAgentsMeta && patch.larAgentsMeta.completeness) || "UNKNOWN" });
                window.__CT_EAST3_API_TIMELINE__ = tl.slice(-20);
            } catch (_) {}
            return res.status === "fulfilled";
        } catch (err) {
            return false;
        } finally {
            agentStatusesOnlyInFlight = false;
        }
    }

    let workforcePollInFlight = null;
    let workforcePollStartedAt = 0;

    async function pollReadOnlyWorkforceApi(forceNow) {
        if (window.top !== window || isCallToolsLoginPage()) return false;
        if (!window.CT || typeof window.CT.readOnlyRequest !== "function") return false;
        if (workforcePollInFlight) {
            if (workforcePollStartedAt && (Date.now() - workforcePollStartedAt) > 30000) {
                workforcePollInFlight = null;
                workforcePollStartedAt = 0;
            } else {
                const pendingResult = await workforcePollInFlight.catch(function () { return false; });
                if (!forceNow) return pendingResult;
            }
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
        workforcePollStartedAt = Date.now();
        try {
            await runLocked;
        } finally {
            if (workforcePollInFlight === runLocked) {
                workforcePollInFlight = null;
                workforcePollStartedAt = 0;
            }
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
                    const tl = Array.isArray(window.__CT_EAST3_API_TIMELINE__) ? window.__CT_EAST3_API_TIMELINE__ : [];
                    if (agRes && agPatch) {
                        tl.push({ feedId: "agent_statuses", snapshotSeq: unifiedSeq, requestStartedAt: agRes.startedAt || now, completedAt: Date.now(), requestDurationMs: agRes.latencyMs || 0, publicationDurationMs: 0, completeness: (agPatch.larAgentsMeta && agPatch.larAgentsMeta.completeness) || "UNKNOWN" });
                    }
                    if (lpcRes && lpcPatch) {
                        tl.push({ feedId: "live_calls", snapshotSeq: unifiedSeq, requestStartedAt: lpcRes.startedAt || now, completedAt: Date.now(), requestDurationMs: lpcRes.latencyMs || 0, publicationDurationMs: 0, completeness: (lpcPatch.livePhoneCallsMeta && lpcPatch.livePhoneCallsMeta.completeness) || "UNKNOWN" });
                    }
                    window.__CT_EAST3_API_TIMELINE__ = tl.slice(-20);
                } catch (_) {}
            }
        }
        const lpcOk = Boolean(lpcRes === true || (lpcRes && lpcRes.ok));
        return Boolean(lpcOk || agentPolledOk || iqOk);
    }

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("ct-east3-team-changed", function () {
            try {
                lastAgentStatusesApiAt = 0;
                if (typeof pollAgentStatusesApi === "function") pollAgentStatusesApi(true).catch(function () {});
            } catch (_) {}
        });
    }

    const lftCallsCacheByFilter = new Map();
    const LFT_IDB_NAME = "ct_east3_calls_cache_v1";
    const LFT_IDB_STORE = "filter_calls";
    function openLftIdb() {
        return new Promise(function (resolve) {
            try {
                if (typeof indexedDB === "undefined") { resolve(null); return; }
                const req = indexedDB.open(LFT_IDB_NAME, 1);
                req.onupgradeneeded = function (e) {
                    const db = e.target && e.target.result;
                    if (db && !db.objectStoreNames.contains(LFT_IDB_STORE)) {
                        db.createObjectStore(LFT_IDB_STORE, { keyPath: "key" });
                    }
                };
                req.onsuccess = function () { resolve(req.result || null); };
                req.onerror = function () { resolve(null); };
            } catch (_) { resolve(null); }
        });
    }
    async function loadLftCallsFromIdb(fid, nyDate) {
        try {
            const db = await openLftIdb();
            if (!db) return null;
            return await new Promise(function (resolve) {
                try {
                    const tx = db.transaction(LFT_IDB_STORE, "readonly");
                    const getReq = tx.objectStore(LFT_IDB_STORE).get(String(fid) + ":" + String(nyDate));
                    getReq.onsuccess = function () { resolve(getReq.result || null); };
                    getReq.onerror = function () { resolve(null); };
                } catch (_) { resolve(null); }
            });
        } catch (_) { return null; }
    }
    async function saveLftCallsToIdb(fid, fCache) {
        try {
            if (!fCache || !fCache.nyDate || !(fCache.callsById instanceof Map) || fCache.callsById.size === 0) return;
            const db = await openLftIdb();
            if (!db) return;
            const payload = {
                key: String(fid) + ":" + String(fCache.nyDate),
                nyDate: String(fCache.nyDate),
                maxId: Number(fCache.maxId || 0),
                complete: Boolean(fCache.complete),
                partial: Boolean(fCache.partial),
                pagesFetched: Number(fCache.pagesFetched || 0),
                nextResumePage: Number(fCache.nextResumePage || 2),
                lastPageSize: Number(fCache.lastPageSize || 1000),
                nextPageUrl: (typeof fCache.nextPageUrl === "string" && fCache.nextPageUrl.includes("/api/calls/")) ? fCache.nextPageUrl : null,
                queryFingerprint: fCache.queryFingerprint || null,
                failedContinuationUrls: Array.isArray(fCache.failedContinuationUrls) ? fCache.failedContinuationUrls.slice(-20) : [],
                savedAt: Date.now(),
                rows: Array.from(fCache.callsById.values())
            };
            const tx = db.transaction(LFT_IDB_STORE, "readwrite");
            tx.objectStore(LFT_IDB_STORE).put(payload);
        } catch (_) {}
    }
    const lftCampaignFilterByCid = {};
    const lftCountsByCampaignFilter = {};
    const lftTagActivityByCampaignFilter = {};
    const lftContactTagsCache = new Map();
    const lftRecentLpcByCampaign = new Map();
    const lftKnownTargetTagsByFilter = {};
    const lftTagLastActivityByCampaignFilter = {};
    const LFT_CONTACT_TTL_MS = 5 * 60 * 1000;
    const LFT_CONTACT_CACHE_MAX = 500;
    const LFT_LPC_WINDOW_MS = 5 * 60 * 1000;

    function recordLftLivePhoneCallsSnapshot(calls, nowTs) {
        const ts = Number(nowTs || Date.now());
        if (!Array.isArray(calls)) return;
        for (const [cid, cmap] of lftRecentLpcByCampaign.entries()) {
            for (const [uuid, rec] of cmap.entries()) {
                if (!rec || (ts - Number(rec.seenAt || 0)) > LFT_LPC_WINDOW_MS) cmap.delete(uuid);
            }
            if (cmap.size === 0) lftRecentLpcByCampaign.delete(cid);
        }
        calls.forEach(c => {
            if (!c || typeof c !== "object") return;
            const cid = c.campaign !== undefined && c.campaign !== null ? String(c.campaign).trim() : "";
            const uuid = c.call_uuid ? String(c.call_uuid).trim() : "";
            if (!cid || !uuid) return;
            if (!lftRecentLpcByCampaign.has(cid)) lftRecentLpcByCampaign.set(cid, new Map());
            const cmap = lftRecentLpcByCampaign.get(cid);
            cmap.set(uuid, {
                callUuid: uuid,
                contactId: c.contact !== undefined && c.contact !== null ? String(c.contact).trim() : null,
                campaignId: cid,
                start: c.start ? String(c.start) : null,
                seenAt: ts
            });
        });
    }

    function getOperatingCampaignIdsHint() {
        try {
            const rawArr = localStorage.getItem("ct_east3_operating_campaigns");
            if (rawArr) {
                const parsed = JSON.parse(rawArr);
                if (Array.isArray(parsed)) {
                    const clean = parsed.map(x => String(x || "").trim()).filter(x => /^\d+$/.test(x));
                    if (clean.length > 0) return clean;
                }
            }
            const rawSingle = localStorage.getItem("ct_east3_operating_campaign");
            if (rawSingle && /^\d+$/.test(String(rawSingle).trim())) {
                return [String(rawSingle).trim()];
            }
        } catch (_) {}
        return [];
    }

    function trimLftContactCache(nowTs) {
        for (const [k, v] of lftContactTagsCache.entries()) {
            if (!v || (nowTs - Number(v.observedAt || 0)) > LFT_CONTACT_TTL_MS) {
                lftContactTagsCache.delete(k);
            }
        }
        while (lftContactTagsCache.size > LFT_CONTACT_CACHE_MAX) {
            const oldestKey = lftContactTagsCache.keys().next().value;
            if (oldestKey === undefined) break;
            lftContactTagsCache.delete(oldestKey);
        }
    }

    async function fetchCampaignCallsTailAndVerifyRunningFilter(cid, assignedFid, campDetail, nowTs) {
        const isCampActive = Boolean(campDetail && campDetail.active === true && campDetail.originate_calls === true);
        if (!assignedFid) {
            return {
                runningState: "UNVERIFIED",
                runningReason: "No live_filter assigned on campaign",
                observedFilterIds: [],
                matchedEndedCalls: [],
                tailCalls: [],
                tailPaginationComplete: false
            };
        }
        if (!isCampActive) {
            return {
                runningState: "ASSIGNED — NOT RUNNING",
                runningReason: "Campaign inactive or originate_calls=false",
                observedFilterIds: [],
                matchedEndedCalls: [],
                tailCalls: [],
                tailPaginationComplete: true
            };
        }
        try {
            // CallTools /api/calls/ ignores start__gte and ordering=-pk; use start__date_local_today=true (ascending) and jump to the last page
            const baseTailUrl = "https://east-3.calltools.io/api/calls/?campaign_id=" + encodeURIComponent(cid) + "&start__date_local_today=true&page_size=250";
            const p1 = await readOnlyJsonGet(baseTailUrl + "&page=1");
            const totalCount = Number(p1 && p1.count ? p1.count : 0);
            if (!Number.isFinite(totalCount) || totalCount === 0) {
                return {
                    runningState: "UNVERIFIED",
                    runningReason: "No campaign calls recorded today",
                    observedFilterIds: [],
                    matchedEndedCalls: [],
                    tailCalls: [],
                    tailPaginationComplete: true
                };
            }
            let tailCalls = unwrapApiList(p1).slice();
            let tailPaginationComplete = Boolean(p1 && p1.next === null);
            if (p1 && p1.next && totalCount > tailCalls.length && globalCallsRateLimitUntil <= Date.now()) {
                const pageSz = Math.max(1, tailCalls.length || 250);
                const lastPage = Math.max(2, Math.ceil(totalCount / pageSz));
                const lastRes = await readOnlyJsonGet(baseTailUrl + "&page=" + lastPage);
                const lastRows = unwrapApiList(lastRes);
                if (lastRows.length > 0) {
                    tailCalls = lastRows.slice();
                }
                if (lastRows.length < 40 && lastPage > 2 && globalCallsRateLimitUntil <= Date.now()) {
                    try {
                        const prevRes = await readOnlyJsonGet(baseTailUrl + "&page=" + (lastPage - 1));
                        const prevRows = unwrapApiList(prevRes);
                        if (prevRows.length > 0) tailCalls = prevRows.concat(tailCalls);
                    } catch (_) {}
                }
                tailPaginationComplete = Boolean(lastRes && lastRes.next === null);
            }

            const recentMap = lftRecentLpcByCampaign.get(String(cid)) || new Map();
            const storedLpc = readStoredSalesFeed();
            const activeUuidSet = new Set(
                (Array.isArray(storedLpc.livePhoneCalls) ? storedLpc.livePhoneCalls : [])
                    .filter(c => c && String(c.campaign || "") === String(cid) && c.call_uuid)
                    .map(c => String(c.call_uuid).trim())
            );
            const tailByUuid = new Map();
            tailCalls.forEach(c => {
                if (c && c.uuid) tailByUuid.set(String(c.uuid).trim(), c);
            });

            const matchedEndedCalls = [];
            for (const [uuid, lpcRec] of recentMap.entries()) {
                if (activeUuidSet.has(uuid)) continue;
                const matchedCall = tailByUuid.get(uuid);
                if (matchedCall) {
                    matchedEndedCalls.push({
                        uuid: uuid,
                        contactId: matchedCall.contact !== undefined && matchedCall.contact !== null ? String(matchedCall.contact).trim() : lpcRec.contactId,
                        liveFilterId: matchedCall.live_filter !== undefined && matchedCall.live_filter !== null ? String(matchedCall.live_filter).trim() : null,
                        start: matchedCall.start ? String(matchedCall.start) : lpcRec.start,
                        end: matchedCall.end ? String(matchedCall.end) : null
                    });
                }
            }

            const recent10mFids = new Set();
            const matchedFids = new Set();
            matchedEndedCalls.forEach(m => { if (m.liveFilterId) matchedFids.add(m.liveFilterId); });
            tailCalls.forEach(c => {
                if (!c || !c.start) return;
                const stMs = Date.parse(c.start);
                if (Number.isFinite(stMs) && (nowTs - stMs) <= 10 * 60 * 1000 && c.live_filter !== undefined && c.live_filter !== null) {
                    recent10mFids.add(String(c.live_filter).trim());
                }
            });

            const combinedFids = Array.from(new Set([...matchedFids, ...recent10mFids]));
            let runningState = "UNVERIFIED";
            let runningReason = "No recent 10m calls or UUID matches in today tail";
            if (combinedFids.length === 1 && combinedFids[0] === String(assignedFid)) {
                runningState = "RUNNING — VERIFIED";
                runningReason = matchedEndedCalls.length > 0
                    ? ("Verified via " + matchedEndedCalls.length + " UUID call match(es) & recent tail")
                    : "Verified via recent 10m campaign calls tail";
            } else if (combinedFids.length > 1 || (combinedFids.length === 1 && combinedFids[0] !== String(assignedFid))) {
                runningState = "TRANSITIONING";
                runningReason = "Observed filter(s) [" + combinedFids.join(", ") + "] vs assigned #" + assignedFid;
            }
            return {
                runningState,
                runningReason,
                observedFilterIds: combinedFids,
                matchedEndedCalls,
                tailCalls,
                tailPaginationComplete
            };
        } catch (errTail) {
            return {
                runningState: "UNVERIFIED",
                runningReason: String(errTail && errTail.message ? errTail.message : "Tail verification failed"),
                observedFilterIds: [],
                matchedEndedCalls: [],
                tailCalls: [],
                tailPaginationComplete: false
            };
        }
    }

    async function computeTagLevelAttribution(cid, fid, lfDetail, tailCalls, matchedEndedCalls, nowTs, runningStateArg) {
        const targetTagIds = (Array.isArray(lfDetail && lfDetail.filter_tags) ? lfDetail.filter_tags : [])
            .map(x => String(x || "").trim()).filter(Boolean);
        const excludeTagIds = (Array.isArray(lfDetail && lfDetail.exclude_tags) ? lfDetail.exclude_tags : [])
            .map(x => String(x || "").trim()).filter(Boolean);

        const prevKnown = Array.isArray(lftKnownTargetTagsByFilter[fid]) ? lftKnownTargetTagsByFilter[fid] : [];
        const removedTagIds = prevKnown.filter(tid => !targetTagIds.includes(tid));
        lftKnownTargetTagsByFilter[fid] = Array.from(new Set([...prevKnown, ...targetTagIds]));

        await ensureTagsCatalogLoaded(false);

        const storedLpc = readStoredSalesFeed();
        const activeCallsForCamp = (Array.isArray(storedLpc.livePhoneCalls) ? storedLpc.livePhoneCalls : [])
            .filter(c => c && String(c.campaign || "") === String(cid));
        if (activeCallsForCamp.length > 0) {
            recordLftLivePhoneCallsSnapshot(activeCallsForCamp, nowTs);
        }

        const activeContactIds = Array.from(new Set(
            activeCallsForCamp.map(c => c && c.contact !== undefined && c.contact !== null ? String(c.contact).trim() : "").filter(cidVal => /^\d+$/.test(cidVal))
        ));
        const recentTailContacts = [];
        const seenTailCids = new Set(activeContactIds);
        const filterTailCalls = (Array.isArray(tailCalls) ? tailCalls : []).filter(c => c && String(c.live_filter || "") === String(fid));
        for (let i = filterTailCalls.length - 1; i >= 0 && recentTailContacts.length < 10; i--) {
            const c = filterTailCalls[i];
            const ctcId = c && c.contact !== undefined && c.contact !== null ? String(c.contact).trim() : "";
            if (/^\d+$/.test(ctcId) && !seenTailCids.has(ctcId)) {
                seenTailCids.add(ctcId);
                recentTailContacts.push(ctcId);
            }
        }

        trimLftContactCache(nowTs);
        const toResolve = [...activeContactIds, ...recentTailContacts].filter(ctcId => {
            const cached = lftContactTagsCache.get(ctcId);
            return !cached || (nowTs - Number(cached.observedAt || 0)) > LFT_CONTACT_TTL_MS;
        }).slice(0, 12);

        let failedLookups = 0;
        // Resolve contacts sequentially to avoid triggering CallTools concurrent-request HTTP 429
        for (let i = 0; i < toResolve.length; i++) {
            if (typeof globalCallsRateLimitUntil !== "undefined" && globalCallsRateLimitUntil > Date.now()) break;
            const ctcId = toResolve[i];
            try {
                const cObj = await readOnlyJsonGet("https://east-3.calltools.io/api/contacts/" + encodeURIComponent(ctcId) + "/");
                if (cObj && typeof cObj === "object" && !Array.isArray(cObj)) {
                    const rawTags = Array.isArray(cObj.tags) ? cObj.tags : [];
                    const tagIds = rawTags.map(t => (t && typeof t === "object" ? String(t.tag || t.id || "") : String(t || ""))).map(s => s.trim()).filter(Boolean);
                    lftContactTagsCache.set(ctcId, {
                        tagIds,
                        lastCallOutbound: cObj.last_call_outbound ? String(cObj.last_call_outbound) : null,
                        callsOutbound: (cObj.calls_outbound !== undefined && cObj.calls_outbound !== null) ? Number(cObj.calls_outbound) : null,
                        observedAt: Date.now()
                    });
                } else {
                    failedLookups += 1;
                }
            } catch (_) {
                failedLookups += 1;
            }
        }

        const cfKey = cid + ":" + fid;
        if (!lftTagLastActivityByCampaignFilter[cfKey]) lftTagLastActivityByCampaignFilter[cfKey] = {};
        const lastActMap = lftTagLastActivityByCampaignFilter[cfKey];

        const activeCountByTag = {};
        const recentCountByTag = {};
        const uniqueContactsByTag = {};
        const firstActMap = {};
        let resolvedActiveCalls = 0;
        let unresolvedActiveCalls = 0;
        let filterVerifiedCalls = 0;
        let campaignAssociatedCalls = 0;
        let contactMatchedOnlyCalls = 0;
        let multiTagOverlapCount = 0;
        let excludeConflictCount = 0;
        const activeCallRecords = [];
        const targetSet = new Set(targetTagIds);
        const excludeSet = new Set(excludeTagIds);
        const isFilterRunVerified = String(runningStateArg || "") === "RUNNING — VERIFIED";

        activeCallsForCamp.forEach(c => {
            const callUuid = c && c.call_uuid ? String(c.call_uuid).trim() : null;
            const ctcId = c && c.contact !== undefined && c.contact !== null ? String(c.contact).trim() : "";
            const callStart = c && c.start ? String(c.start) : null;
            const cached = ctcId ? lftContactTagsCache.get(ctcId) : null;
            if (!cached || !Array.isArray(cached.tagIds)) {
                unresolvedActiveCalls += 1;
                activeCallRecords.push({
                    callUuid,
                    contactId: ctcId || null,
                    campaignId: String(cid),
                    filterId: null,
                    tagIds: [],
                    startTimestamp: callStart,
                    sourceEndpoint: "/api/livephonecalls/",
                    attributionLevel: "UNVERIFIED",
                    evidenceTimestamp: nowTs
                });
                return;
            }
            resolvedActiveCalls += 1;
            const matchedTargets = Array.from(new Set(cached.tagIds.filter(tid => targetSet.has(tid))));
            const hasExcludeConflict = cached.tagIds.some(tid => excludeSet.has(tid));
            if (matchedTargets.length > 1) multiTagOverlapCount += 1;
            if (hasExcludeConflict) excludeConflictCount += 1;

            let callAttrLevel = "CONTACT-MATCHED";
            let provenFid = null;
            if (matchedTargets.length > 0 && isFilterRunVerified && !hasExcludeConflict) {
                callAttrLevel = "FILTER-VERIFIED";
                provenFid = String(fid);
                filterVerifiedCalls += 1;
            } else if (matchedTargets.length > 0) {
                callAttrLevel = "CAMPAIGN-ASSOCIATED";
                campaignAssociatedCalls += 1;
            } else {
                contactMatchedOnlyCalls += 1;
            }

            activeCallRecords.push({
                callUuid,
                contactId: ctcId || null,
                campaignId: String(cid),
                filterId: provenFid,
                tagIds: matchedTargets,
                startTimestamp: callStart,
                sourceEndpoint: "/api/livephonecalls/ + /api/contacts/" + ctcId + "/",
                attributionLevel: callAttrLevel,
                evidenceTimestamp: nowTs
            });

            matchedTargets.forEach(tid => {
                activeCountByTag[tid] = (activeCountByTag[tid] || 0) + 1;
                if (ctcId) {
                    if (!uniqueContactsByTag[tid]) uniqueContactsByTag[tid] = new Set();
                    uniqueContactsByTag[tid].add(ctcId);
                }
                const actTs = callStart || new Date(nowTs).toISOString();
                if (!firstActMap[tid] || actTs < firstActMap[tid]) firstActMap[tid] = actTs;
                if (!lastActMap[tid] || actTs > lastActMap[tid]) lastActMap[tid] = actTs;
            });
        });

        const sampledTailContactSet = new Set();
        const sampledRecentContacts = [...(Array.isArray(matchedEndedCalls) ? matchedEndedCalls : []).map(m => ({ ctcId: m.contactId, start: m.start })), ...filterTailCalls.slice(-15).map(c => ({ ctcId: c && c.contact !== undefined && c.contact !== null ? String(c.contact).trim() : "", start: c && c.start ? String(c.start) : null }))];
        sampledRecentContacts.forEach(item => {
            if (!item.ctcId || sampledTailContactSet.has(item.ctcId)) return;
            sampledTailContactSet.add(item.ctcId);
            const cached = lftContactTagsCache.get(item.ctcId);
            if (!cached || !Array.isArray(cached.tagIds)) return;
            const matchedTargets = Array.from(new Set(cached.tagIds.filter(tid => targetSet.has(tid))));
            matchedTargets.forEach(tid => {
                recentCountByTag[tid] = (recentCountByTag[tid] || 0) + 1;
                if (!uniqueContactsByTag[tid]) uniqueContactsByTag[tid] = new Set();
                uniqueContactsByTag[tid].add(item.ctcId);
                const actTs = item.start || cached.lastCallOutbound || null;
                if (actTs) {
                    if (!firstActMap[tid] || actTs < firstActMap[tid]) firstActMap[tid] = actTs;
                    if (!lastActMap[tid] || actTs > lastActMap[tid]) lastActMap[tid] = actTs;
                }
            });
        });

        const filterToCallAttributionStatus = (isFilterRunVerified && resolvedActiveCalls > 0 && unresolvedActiveCalls === 0)
            ? "VERIFIED"
            : ((isFilterRunVerified && activeCallsForCamp.length === 0)
                ? "NO_ACTIVE_CALLS"
                : ((isFilterRunVerified && resolvedActiveCalls > 0) ? "PARTIAL" : "UNVERIFIED"));

        const buildTagRow = function (tid, role) {
            const meta = (cachedTagsMetaById && cachedTagsMetaById[tid]) ? cachedTagsMetaById[tid] : null;
            const tagName = (meta && meta.name) ? meta.name : ((cachedTagsCatalogMap && cachedTagsCatalogMap[tid]) ? cachedTagsCatalogMap[tid] : ("Tag #" + tid));
            const nameVerified = Boolean((meta && meta.name) || (cachedTagsCatalogMap && cachedTagsCatalogMap[tid]));
            const actCalls = role === "TARGET" ? (activeCountByTag[tid] || 0) : 0;
            const recCalls = role === "TARGET" ? (recentCountByTag[tid] || 0) : 0;
            const uniqDialed = (role === "TARGET" && uniqueContactsByTag[tid] && isFilterRunVerified) ? uniqueContactsByTag[tid].size : null;
            const firstActIso = firstActMap[tid] || null;
            const lastActIso = lastActMap[tid] || (meta && meta.lastUsedOn) || null;
            let status = "UNVERIFIED";
            if (role === "EXCLUDE") {
                status = "EXCLUDED";
            } else if (role === "REMOVED") {
                status = "REMOVED FROM FILTER";
            } else if (!nameVerified && actCalls === 0 && recCalls === 0) {
                status = "UNVERIFIED";
            } else if (actCalls > 0 && isFilterRunVerified) {
                status = "ACTIVE — VERIFIED";
            } else if (actCalls > 0) {
                status = "CAMPAIGN-ASSOCIATED (FILTER UNVERIFIED)";
            } else if (recCalls > 0 || (lastActMap[tid] && (nowTs - Date.parse(lastActMap[tid])) <= 15 * 60 * 1000)) {
                status = "RECENTLY DIALED";
            } else if (resolvedActiveCalls > 0 || activeCallsForCamp.length === 0) {
                status = "INACTIVE IN OBSERVATION WINDOW";
            }
            return {
                tagId: tid,
                tagName,
                nameVerified,
                role,
                filterRelationship: role === "EXCLUDE" ? "EXCLUDED_IN_FILTER" : (role === "REMOVED" ? "REMOVED_FROM_FILTER" : "CONFIGURED_IN_FILTER"),
                attributionLevel: status === "ACTIVE — VERIFIED" ? "FILTER-VERIFIED" : (status === "CAMPAIGN-ASSOCIATED (FILTER UNVERIFIED)" ? "CAMPAIGN-ASSOCIATED" : (role === "TARGET" ? "CONFIGURED" : "UNVERIFIED")),
                status,
                totalTagContacts: (meta && meta.contactCount !== null) ? meta.contactCount : null,
                totalTagContactsSource: (meta && meta.contactCount !== null) ? "API_TAGS" : "UNAVAILABLE",
                callableLeads: null,
                callableLeadsStatus: "UNAVAILABLE",
                activeCalls: role === "TARGET" ? actCalls : null,
                activeCallsSource: resolvedActiveCalls > 0 || activeCallsForCamp.length === 0 ? "API_LIVEPHONECALLS+CONTACTS" : "UNVERIFIED",
                recentSampledCalls: role === "TARGET" ? recCalls : null,
                uniqueContactsDialed: uniqDialed,
                dialsToday: null,
                humanConnections: null,
                pitches: null,
                sales: null,
                metricsStatus: "UNVERIFIED",
                firstActivityIso: firstActIso,
                lastActivityIso: lastActIso,
                observedAt: nowTs
            };
        };

        const targetRows = targetTagIds.map(tid => buildTagRow(tid, "TARGET"));
        const removedRows = removedTagIds.map(tid => buildTagRow(tid, "REMOVED"));
        const excludeRows = excludeTagIds.map(tid => buildTagRow(tid, "EXCLUDE"));

        return {
            campaignId: String(cid),
            filterId: String(fid),
            filterToCallAttributionStatus,
            runningStateAtObservation: runningStateArg || null,
            targetTags: targetRows,
            removedTags: removedRows,
            excludeTags: excludeRows,
            activeCallRecords,
            totalActiveCalls: activeCallsForCamp.length,
            resolvedActiveCalls,
            unresolvedActiveCalls,
            filterVerifiedCalls,
            campaignAssociatedCalls,
            contactMatchedOnlyCalls,
            failedLookups,
            multiTagOverlapCount,
            excludeConflictCount,
            sampledTailContacts: sampledTailContactSet.size,
            observedAt: nowTs,
            source: "API_LIVEFILTERS+TAGS+LIVEPHONECALLS+CONTACTS"
        };
    }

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
    const API_FILTER_BASELINES_KEY = "ct_east3_api_filter_baselines_v1";
    const API_TRANSITION_SEQ_KEY = "ct_east3_api_transition_seq_v1";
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
    const NB_7D_CACHE_KEY = "ct_east3_nb_7d_cache_v1";
    let cachedNextBestFilters = [];
    let cachedNb7dByFilter = (function () {
        try {
            const raw = JSON.parse(localStorage.getItem(NB_7D_CACHE_KEY) || "{}");
            return raw && typeof raw === "object" ? raw : {};
        } catch (e) { return {}; }
    })();
    let lftApiInFlight = false;
    let lftPagesInFlight = false;
    let lftPriorityCallsInFlight = false;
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
        const durNum = (c && c.duration !== undefined && c.duration !== null && Number.isFinite(Number(c.duration)) && Number(c.duration) >= 0) ? Number(c.duration) : null;
        const billNum = (c && c.billsec !== undefined && c.billsec !== null && Number.isFinite(Number(c.billsec)) && Number(c.billsec) >= 0) ? Number(c.billsec) : null;
        return {
            id: Number(c.id),
            uuid: (c && typeof c.uuid === "string" && c.uuid.trim()) ? c.uuid.trim() : null,
            ts: ts,
            contactId: (c && c.contact !== undefined && c.contact !== null && String(c.contact).trim() !== "") ? String(c.contact).trim() : null,
            cat: cls.cat,
            isTerminal: cls.isTerminal,
            rawDisp: cls.cat === "U" ? cls.rawDisp : null,
            explicitPass: expPass,
            duration: durNum,
            billsec: billNum
        };
    }

    function summarizeCompactCallCache(fCache, apiDials, apiHuman, apiMachine, apiAbandoned, windowOpts) {
        let h = 0, m = 0, o = 0, a = 0, u = 0;
        let pitchesOver300Billsec = 0;
        let pitchesOver300Dur = 0;
        let billsecKnownCount = 0;
        let durationKnownCount = 0;
        const contactIds = new Set();
        const callIds = new Set();
        const pitchSeenKeys = new Set();
        const unknownSlugs = {};
        let minPendingId = Infinity;
        const recentPendingCutoff = Date.now() - 180000;
        fCache.callsById.forEach(tc => {
            if (!tc) return;
            const callKey = tc.uuid || ("id:" + String(tc.id));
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
            if (!pitchSeenKeys.has(callKey)) {
                pitchSeenKeys.add(callKey);
                if (tc.billsec !== undefined && tc.billsec !== null && Number.isFinite(Number(tc.billsec))) {
                    billsecKnownCount++;
                    if (Number(tc.billsec) > 300) pitchesOver300Billsec++;
                }
                if (tc.duration !== undefined && tc.duration !== null && Number.isFinite(Number(tc.duration))) {
                    durationKnownCount++;
                    if (Number(tc.duration) > 300) pitchesOver300Dur++;
                }
            }
            if (!tc.isTerminal || (tc.ts > 0 && tc.ts >= recentPendingCutoff)) {
                if (tc.id < minPendingId) minPendingId = tc.id;
            }
        });
        const paginatedTotal = h + m + o + a + u;
        const isFullyPaginated = Boolean(fCache.complete && !fCache.partial && !fCache.pageFailed && !fCache.loopDetected && !fCache.truncated);
        const refDials = Number.isFinite(Number(apiDials)) ? Number(apiDials) : paginatedTotal;
        const delta = paginatedTotal - refDials;
        const winGrowth = (windowOpts && Number.isFinite(Number(windowOpts.windowGrowth))) ? Math.max(0, Number(windowOpts.windowGrowth)) : 0;
        const liveWindowTol = (isFullyPaginated && winGrowth > 0) ? Math.min(500, winGrowth) : 0;
        const tol = Math.max(10, Math.ceil(Math.max(1, refDials) * 0.002), liveWindowTol);
        const hasBigDelta = refDials > 0 ? Math.abs(delta) > tol : paginatedTotal > tol;

        let reconStatus = "AWAITING";
        let reconReason = "Waiting for per-call log";
        if (fCache.truncated) {
            reconStatus = "TRUNCATED";
            reconReason = "Pagination limit reached (" + paginatedTotal + " of " + refDials + " calls fetched)";
        } else if (fCache.paginationState === "PAUSED_RATE_LIMIT" && !isFullyPaginated) {
            reconStatus = "PAUSED_RATE_LIMIT";
            reconReason = fCache.errorReason || ("Rate-limit paused at " + paginatedTotal + " of " + refDials + " calls");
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
            pitchesOver300Billsec: isFullyPaginated ? pitchesOver300Billsec : null,
            pitchesOver300Dur: isFullyPaginated ? pitchesOver300Dur : null,
            pitchesOver300BillsecObserved: pitchesOver300Billsec,
            pitchesOver300DurObserved: pitchesOver300Dur,
            billsecKnownCount,
            durationKnownCount,
            delta,
            tol,
            effectiveComplete,
            reconStatus,
            reconReason,
            paginationState: fCache.paginationState || (effectiveComplete ? "COMPLETE" : "PARTIAL"),
            windowStartedAt: Number(fCache.windowStartedAt || fCache.lastFullRebuildAt || 0) || null,
            lastSuccessfulPage: Number(fCache.lastSuccessfulPage || fCache.pagesFetched || 0),
            lastPageAt: Number(fCache.lastPageAt || 0) || null,
            unknownSlugs,
            callIds,
            contactIds,
            minPendingId: Number.isFinite(minPendingId) ? minPendingId : null
        };
    }

    function publishLftMemoryCohort(fid, nyDate, obsAt, summary) {
        try {
            if (typeof window === "undefined") return;
            if (!window.__CT_EAST3_LFT_COHORTS__) window.__CT_EAST3_LFT_COHORTS__ = Object.create(null);
            window.__CT_EAST3_LFT_COHORTS__[String(fid)] = {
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
        const opHintIds = getOperatingCampaignIdsHint();
        const opHintSet = new Set(opHintIds);
        const selectedCamps = campList.filter(c => c && opHintSet.has(String(c.rawId || c.id || "").replace(/[^0-9]/g, "")));
        const activeCamps = campList.filter(c => c && (c.active === true || c.__operational === true || /running|active/i.test(String(c.state || ""))));
        const orderedCandidates = [];
        const seenCidSet = new Set();
        [...selectedCamps, ...activeCamps, ...campList].forEach(c => {
            if (!c) return;
            const k = String(c.rawId || c.id || "").replace(/[^0-9]/g, "");
            if (!k || seenCidSet.has(k)) return;
            seenCidSet.add(k);
            orderedCandidates.push(c);
        });
        const targetCamps = orderedCandidates.slice(0, 3);
        const primaryCamp = targetCamps[0] || null;
        const cid = primaryCamp && (primaryCamp.rawId || primaryCamp.id) ? String(primaryCamp.rawId || primaryCamp.id).replace(/[^0-9]/g, "") : (opHintIds[0] || "1716");
        if (!cid) return;
        const primaryFidHint = primaryCamp && primaryCamp.liveFilterId ? String(primaryCamp.liveFilterId).trim() : "";
        const filterSwitched = Boolean(primaryFidHint && (primaryFidHint !== lastPolledPrimaryFid || !lftCountsByCampaignFilter[cid + ":" + primaryFidHint]));
        const authRecoveredBypass = Boolean(
            lftAuthRecoveryPending &&
            authRecoveryConfirmedAt > 0 &&
            (now - authRecoveryConfirmedAt) < 30000 &&
            (!lastLftApiAt || (now - lastLftApiAt) >= 5000) &&
            calls429Consecutive === 0 &&
            globalCallsRateLimitUntil <= now
        );
        const adaptiveCadenceMs = forceRefresh ? 8000 : (calls429Consecutive > 0 ? 45000 : 30000);
        if (!filterSwitched && !authRecoveredBypass && lastLftApiAt && (now - lastLftApiAt) < adaptiveCadenceMs) return;
        lftApiInFlight = true;
        lastLftApiAt = now;
        try {
            if (targetCamps.length > 1 && calls429Consecutive === 0) {
                for (let ecIdx = 1; ecIdx < targetCamps.length; ecIdx++) {
                    if (globalCallsRateLimitUntil > Date.now()) break;
                    const extraCamp = targetCamps[ecIdx];
                    if (!extraCamp || extraCamp.active !== true || extraCamp.originate_calls === false) continue;
                    const ecid = (extraCamp && (extraCamp.rawId || extraCamp.id)) ? String(extraCamp.rawId || extraCamp.id).replace(/[^0-9]/g, "") : "";
                    if (!ecid) continue;
                    try {
                        const edet = await readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/" + encodeURIComponent(ecid) + "/");
                        const efid = (edet && edet.live_filter !== undefined && edet.live_filter !== null) ? String(edet.live_filter).trim() : "";
                        cachedCampaignDetailsById[ecid] = edet;
                        if (!efid) {
                            lftCampaignFilterByCid[ecid] = {
                                campaignId: ecid,
                                campaignName: edet && edet.name ? edet.name : "",
                                filterId: null,
                                filterName: null,
                                filterCount: null,
                                ignoreTimeZoneCount: null,
                                targetTagIds: [],
                                excludeTagIds: [],
                                runningState: "UNVERIFIED",
                                runningReason: "No live_filter assigned",
                                observedAt: Date.now(),
                                source: "API_CAMPAIGNS"
                            };
                            continue;
                        }
                        const ecfKey = ecid + ":" + efid;
                        const existingEx = lftCountsByCampaignFilter[ecfKey] || lftCountsByFilter[efid];
                        if (!existingEx || (Date.now() - Number(existingEx.observedAt || 0)) >= 180000) {
                            const ecBase = "https://east-3.calltools.io/api/calls/?campaign_id=" + encodeURIComponent(ecid) + "&live_filter_id=" + encodeURIComponent(efid) + "&start__date_local_today=true&page_size=1";
                            const edLf = await readOnlyJsonGet("https://east-3.calltools.io/api/livefilters/" + encodeURIComponent(efid) + "/").catch(() => null);
                            const edD = await readOnlyJsonGet(ecBase);
                            const dCnt = Number(edD && edD.count ? edD.count : 0);
                            const edH = dCnt > 0 ? await readOnlyJsonGet(ecBase + "&system_disposition=Answered+Human+Agentconnect") : null;
                            const edM = dCnt > 0 ? await readOnlyJsonGet(ecBase + "&system_disposition=Answered+Machine") : null;
                            const edA = dCnt > 0 ? await readOnlyJsonGet(ecBase + "&system_disposition=Answered+Human+Abandoned") : null;
                            const hCnt = Number(edH && edH.count ? edH.count : 0);
                            const mCnt = Number(edM && edM.count ? edM.count : 0);
                            const aCnt = Number(edA && edA.count ? edA.count : 0);
                            const exName = (edLf && edLf.name) ? String(edLf.name).trim() : ((cachedFiltersMap && cachedFiltersMap[efid]) || (existingEx && existingEx.filterName) || ("Filter #" + efid));
                            const exCount = (edLf && edLf.count !== undefined && edLf.count !== null) ? Math.max(0, Number(edLf.count)) : (existingEx ? existingEx.filterCount : null);
                            const exTz = (edLf && edLf.ignore_time_zone_count !== undefined && edLf.ignore_time_zone_count !== null) ? Math.max(0, Number(edLf.ignore_time_zone_count)) : null;
                            const exIsActive = Boolean(edet && edet.active === true && edet.originate_calls === true);
                            const exRec = Object.assign({}, existingEx || {}, {
                                campaignId: ecid,
                                campaignName: edet.name || "",
                                filterId: efid,
                                filterName: exName,
                                filterCount: exCount,
                                ignoreTimeZoneCount: exTz,
                                isComplete: Boolean(existingEx && existingEx.passesComplete),
                                dials: dCnt,
                                humanConnects: hCnt,
                                machineConnects: mCnt,
                                connectedTotal: hCnt + mCnt,
                                abandoned: aCnt,
                                observedAt: Date.now(),
                                source: "API_CALLS_LIVE_FILTER"
                            });
                            lftCountsByFilter[efid] = exRec;
                            lftCountsByCampaignFilter[ecfKey] = exRec;
                            lftCampaignFilterByCid[ecid] = {
                                campaignId: ecid,
                                campaignName: edet.name || "",
                                filterId: efid,
                                filterName: exName,
                                filterCount: exCount,
                                ignoreTimeZoneCount: exTz,
                                targetTagIds: (Array.isArray(edLf && edLf.filter_tags) ? edLf.filter_tags : []).map(x => String(x)).filter(Boolean),
                                excludeTagIds: (Array.isArray(edLf && edLf.exclude_tags) ? edLf.exclude_tags : []).map(x => String(x)).filter(Boolean),
                                runningState: exIsActive ? "UNVERIFIED" : "ASSIGNED — NOT RUNNING",
                                runningReason: exIsActive ? "Secondary campaign (tail check pending)" : "Campaign inactive or originate_calls=false",
                                observedAt: Date.now(),
                                source: "API_CAMPAIGNS"
                            };
                        }
                    } catch (eExtra) {
                        if (eExtra && (eExtra.httpStatus === 401 || eExtra.httpStatus === 429 || eExtra.errorCategory === "AUTH" || eExtra.errorCategory === "RATE_LIMIT")) break;
                    }
                }
            }
            const campDetail = await readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/" + encodeURIComponent(cid) + "/");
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
                        const pRes = await readOnlyJsonGet("https://east-3.calltools.io/api/livefilters/" + encodeURIComponent(prevApiState.fid) + "/");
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
                    const remCampLf = {
                        campaignId: cid,
                        campaignName: campDetail.name || "",
                        filterId: null,
                        filterName: null,
                        filterCount: null,
                        ignoreTimeZoneCount: null,
                        runningState: "UNASSIGNED",
                        runningReason: "No live_filter assigned on campaign",
                        snapshotSeq: obsSeq,
                        verificationState: "VERIFIED",
                        observedAt: fastObservedAt,
                        source: "API_CAMPAIGNS"
                    };
                    lftCampaignFilterByCid[cid] = remCampLf;
                    persistSalesFeedPayload({
                        campaignLiveFilterApi: remCampLf,
                        campaignLiveFilterApiByCampaignId: Object.assign({}, lftCampaignFilterByCid),
                        recentApiTransitions: existingRemTrans.slice(-25)
                    }, "api_calls_live_filter_fast");
                }
                return;
            }

            let lfDetail = null;
            try {
                const lfRes = await readOnlyJsonGet("https://east-3.calltools.io/api/livefilters/" + encodeURIComponent(fid) + "/");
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
                        const pRes = await readOnlyJsonGet("https://east-3.calltools.io/api/livefilters/" + encodeURIComponent(prevApiState.fid) + "/");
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
                const earlyCampLf = {
                    campaignId: cid,
                    campaignName: campDetail.name || "",
                    filterId: fid,
                    filterName: fname,
                    filterCount: availCount,
                    ignoreTimeZoneCount: ignoreTzCount,
                    runningState: "UNVERIFIED",
                    runningReason: "Filter transition detected; verifying running tail",
                    observedAt: fastObservedAt,
                    source: "API_CAMPAIGNS"
                };
                lftCampaignFilterByCid[cid] = earlyCampLf;
                persistSalesFeedPayload({
                    campaignLiveFilterApi: earlyCampLf,
                    campaignLiveFilterApiByCampaignId: Object.assign({}, lftCampaignFilterByCid),
                    recentApiTransitions: earlyTransitions.slice(-25)
                }, "api_campaigns_live_filter");
            }

            // Phase 1: Paced authoritative /api/calls/ count queries for Today (scoped by campaign_id + live_filter_id)
            const countBase = "https://east-3.calltools.io/api/calls/?campaign_id=" + encodeURIComponent(cid) + "&live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&page_size=1";
            const floored7dMs = Math.floor((Date.now() - 7 * 86400 * 1000) / 300000) * 300000;
            const since7dIsoCur = new Date(floored7dMs).toISOString().slice(0, 19) + "Z";
            const cachedCur7d = cachedNb7dByFilter[fid];
            const needCur7d = forceRefresh || !cachedCur7d || (Date.now() - Number(cachedCur7d.ts || 0)) >= 300000;
            const nyDateCurCheck = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
            const existingFCache = lftCallsCacheByFilter.get(cid + ":" + fid) || lftCallsCacheByFilter.get(fid);
            let dCountRes = null, hCountRes = null, mCountRes = null, aCountRes = null;
            let prefetchedFirstPage = null;
            let prefetchedCounts = null;
            let p1PartialErr = null;
            lftPriorityCallsInFlight = true;
            try {
                try {
                    dCountRes = await readOnlyJsonGet(countBase, API_CALLS_TIMEOUT_MS);
                } catch (firstCountErr) {
                    if (firstCountErr && firstCountErr.errorCategory === "TIMEOUT" && globalCallsRateLimitUntil <= Date.now()) {
                        await new Promise(r => setTimeout(r, 1200));
                        dCountRes = await readOnlyJsonGet(countBase, API_CALLS_TIMEOUT_MS);
                    } else {
                        throw firstCountErr;
                    }
                }
                const dNowTmp = Number(dCountRes && dCountRes.count ? dCountRes.count : 0);
                const prevCountsRec = lftCountsByFilter[fid];
                const canReuseRecentCounts = Boolean(
                    !forceRefresh &&
                    prevCountsRec &&
                    prevCountsRec.observedAt &&
                    (Date.now() - Number(prevCountsRec.observedAt || 0)) < 90000 &&
                    Number(prevCountsRec.dials || 0) === dNowTmp
                );
                const canReuseCachedDisps = canReuseRecentCounts || Boolean(
                    !forceRefresh &&
                    existingFCache &&
                    existingFCache.nyDate === nyDateCurCheck &&
                    existingFCache.complete &&
                    existingFCache.callsById &&
                    existingFCache.callsById.size === dNowTmp &&
                    lftCountsByFilter[fid] &&
                    (Date.now() - Number(lftCountsByFilter[fid].observedAt || 0)) < 90000
                );
                if (dNowTmp > 0 && !canReuseCachedDisps) {
                    if (dNowTmp <= 1000) {
                        const page1AtomicUrl = "https://east-3.calltools.io/api/calls/?campaign_id=" + encodeURIComponent(cid) + "&live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&page_size=1000&page=1";
                        prefetchedFirstPage = await readOnlyJsonGet(page1AtomicUrl, API_CALLS_TIMEOUT_MS);
                        if (prefetchedFirstPage && !prefetchedFirstPage.next) {
                            const pRows = unwrapApiList(prefetchedFirstPage);
                            let pH = 0, pM = 0, pA = 0;
                            pRows.forEach(c => {
                                if (!c || c.id === undefined || c.id === null) return;
                                const cat = compactApiCallRecord(c).cat;
                                if (cat === "H") pH++;
                                else if (cat === "M") pM++;
                                else if (cat === "A") pA++;
                            });
                            const atomicDials = Number(prefetchedFirstPage.count !== undefined && prefetchedFirstPage.count !== null ? prefetchedFirstPage.count : pRows.length);
                            prefetchedCounts = { dials: Math.max(atomicDials, pRows.length), human: pH, machine: pM, abandoned: pA };
                        }
                    }
                    if (!prefetchedCounts) {
                        hCountRes = await readOnlyJsonGet(countBase + "&system_disposition=Answered+Human+Agentconnect");
                        mCountRes = await readOnlyJsonGet(countBase + "&system_disposition=Answered+Machine");
                        aCountRes = await readOnlyJsonGet(countBase + "&system_disposition=Answered+Human+Abandoned");
                        const dispSum = Number(hCountRes && hCountRes.count ? hCountRes.count : 0) + Number(mCountRes && mCountRes.count ? mCountRes.count : 0) + Number(aCountRes && aCountRes.count ? aCountRes.count : 0);
                        if (dispSum > dNowTmp && globalCallsRateLimitUntil <= Date.now()) {
                            try {
                                const dRefresh = await readOnlyJsonGet(countBase, API_CALLS_TIMEOUT_MS);
                                if (dRefresh && dRefresh.count !== undefined && dRefresh.count !== null) dCountRes = dRefresh;
                            } catch (_) {}
                        }
                    }
                }
            } catch (p1Err) {
                p1PartialErr = p1Err;
                const hasExistingValidCounts = Boolean(lftCountsByFilter[fid] && Number(lftCountsByFilter[fid].dials || 0) > 0);
                if (!dCountRes || dCountRes.count === undefined || dCountRes.count === null) {
                    if (hasExistingValidCounts) {
                        dCountRes = { count: Number(lftCountsByFilter[fid].dials || 0), _fromTimeoutFallback: true };
                    } else {
                        const errStatus = p1Err && p1Err.httpStatus ? Number(p1Err.httpStatus) : null;
                        if (errStatus === 401) {
                            lftAuthRecoveryPending = true;
                            authDegradedSince = authDegradedSince || Date.now();
                            authDegradedReason = "HTTP_401";
                        }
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
            } finally {
                lftPriorityCallsInFlight = false;
            }
            const dials = prefetchedCounts ? Number(prefetchedCounts.dials || 0) : Number(dCountRes && dCountRes.count ? dCountRes.count : 0);
            const cachedPreSum = (existingFCache && existingFCache.complete) ? summarizeCompactCallCache(existingFCache, dials, null, null, null) : null;
            const prevLftRec = lftCountsByFilter[fid];
            const humanConnects = prefetchedCounts ? Number(prefetchedCounts.human || 0) : (hCountRes ? Number(hCountRes.count || 0) : (dials === 0 ? 0 : (cachedPreSum ? Number(cachedPreSum.human || 0) : (prevLftRec && prevLftRec.humanConnects != null ? Number(prevLftRec.humanConnects) : 0))));
            const machineConnects = prefetchedCounts ? Number(prefetchedCounts.machine || 0) : (mCountRes ? Number(mCountRes.count || 0) : (dials === 0 ? 0 : (cachedPreSum ? Number(cachedPreSum.machine || 0) : (prevLftRec && prevLftRec.machineConnects != null ? Number(prevLftRec.machineConnects) : 0))));
            const abandoned = prefetchedCounts ? Number(prefetchedCounts.abandoned || 0) : (aCountRes ? Number(aCountRes.count || 0) : (dials === 0 ? 0 : (cachedPreSum ? Number(cachedPreSum.abandoned || 0) : (prevLftRec && prevLftRec.abandoned != null ? Number(prevLftRec.abandoned) : 0))));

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
            const cacheScopeKey = cid + ":" + fid;
            let fCache = lftCallsCacheByFilter.get(cacheScopeKey);
            if (!fCache || fCache.nyDate !== nyDateStr || (fCache.campaignId && String(fCache.campaignId) !== String(cid))) {
                fCache = {
                    campaignId: String(cid),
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
                lftCallsCacheByFilter.set(cacheScopeKey, fCache);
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

            const tvCacheKey = String(cid) + ":" + String(fid);
            const prevTv = cachedTailVerifByKey[tvCacheKey];
            const canReuseTv = Boolean(!forceRefresh && prevTv && (Date.now() - Number(prevTv.ts || 0)) < 90000);
            const tailVerif = canReuseTv
                ? prevTv.val
                : ((globalCallsRateLimitUntil <= Date.now() && calls429Consecutive === 0 && (Date.now() - lastCalls429At) >= 90000)
                    ? await fetchCampaignCallsTailAndVerifyRunningFilter(cid, fid, campDetail, fastSnapshotAt)
                    : (prevTv ? prevTv.val : { runningState: "UNVERIFIED", runningReason: "Calls API rate-limit cooldown", observedFilterIds: [], matchedEndedCalls: [], tailCalls: [], tailPaginationComplete: false }));
            if (!canReuseTv && tailVerif && globalCallsRateLimitUntil <= Date.now() && calls429Consecutive === 0) {
                cachedTailVerifByKey[tvCacheKey] = { val: tailVerif, ts: Date.now() };
            }
            const tagAttr = await computeTagLevelAttribution(cid, fid, lfDetail, tailVerif.tailCalls, tailVerif.matchedEndedCalls, fastSnapshotAt, tailVerif.runningState);
            const targetTagIds = (Array.isArray(lfDetail.filter_tags) ? lfDetail.filter_tags : []).map(x => String(x)).filter(Boolean);
            const excludeTagIds = (Array.isArray(lfDetail.exclude_tags) ? lfDetail.exclude_tags : []).map(x => String(x)).filter(Boolean);
            const cfKey = cid + ":" + fid;
            const campLfEntry = {
                campaignId: cid,
                campaignName: campDetail.name || "",
                filterId: fid,
                filterName: fname,
                filterCount: availCount,
                ignoreTimeZoneCount: ignoreTzCount,
                targetTagIds: targetTagIds,
                excludeTagIds: excludeTagIds,
                runningState: tailVerif.runningState,
                runningReason: tailVerif.runningReason,
                observedFilterIds: tailVerif.observedFilterIds,
                matchedEndedCallsCount: tailVerif.matchedEndedCalls.length,
                tailPaginationComplete: tailVerif.tailPaginationComplete,
                observedAt: fastSnapshotAt,
                source: "API_CAMPAIGNS"
            };
            lftCampaignFilterByCid[cid] = campLfEntry;
            const prevLfEntry = lftCountsByFilter[fid] || (storedForSales.liveFilterApiByFilterId && storedForSales.liveFilterApiByFilterId[fid]) || null;
            const prevPagTotal = Number(prevLfEntry && prevLfEntry.reconciliation && prevLfEntry.reconciliation.paginatedTotal || 0);
            const preserveActivePagination = Boolean(
                prevLfEntry &&
                prevPagTotal > 0 &&
                (lftPagesInFlight || (fCache.callsById.size === 0 && !fCache._idbChecked)) &&
                String(prevLfEntry.filterId || "") === String(fid) &&
                (prevLfEntry.passesPartial || (prevLfEntry.reconciliation && prevLfEntry.reconciliation.status === "PAGINATING"))
            );
            const mergedFastObj = preserveActivePagination ? Object.assign({}, fastObj, {
                isComplete: false,
                passesComplete: false,
                passesPartial: true,
                passes: (Array.isArray(prevLfEntry.passes) && prevLfEntry.passes.length > 0) ? prevLfEntry.passes : fastObj.passes,
                passSegmentationMethod: prevLfEntry.passSegmentationMethod || fastObj.passSegmentationMethod,
                outcomes: Object.assign({}, fastObj.outcomes, {
                    paginatedTotal: prevPagTotal
                }),
                reconciliation: Object.assign({}, prevLfEntry.reconciliation, {
                    apiDials: dials,
                    delta: prevPagTotal - dials
                })
            }) : fastObj;
            lftCountsByFilter[fid] = mergedFastObj;
            lftCountsByCampaignFilter[cfKey] = mergedFastObj;
            lftTagActivityByCampaignFilter[cfKey] = tagAttr;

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
                campaignLiveFilterApi: campLfEntry,
                campaignLiveFilterApiByCampaignId: Object.assign({}, lftCampaignFilterByCid),
                recentApiTransitions: existingTransitions.slice(-25),
                liveFilterApiTelemetry: lftCountsByFilter[fid],
                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter),
                liveFilterApiByCampaignFilterKey: Object.assign({}, lftCountsByCampaignFilter),
                liveFilterTagActivityByCampaignFilterKey: Object.assign({}, lftTagActivityByCampaignFilter),
                callsRateLimitCooldownUntil: globalCallsRateLimitUntil || 0,
                calls429Consecutive: calls429Consecutive || 0,
                liveFilterApiError: p1PartialErr ? {
                    filterId: fid,
                    campaignId: cid,
                    httpStatus: p1PartialErr.httpStatus ? Number(p1PartialErr.httpStatus) : null,
                    errorCategory: p1PartialErr.errorCategory || "API_ERROR",
                    message: String(p1PartialErr.message || "Partial /api/calls/ live filter counts"),
                    failedAt: Date.now()
                } : null
            }, "api_calls_live_filter_fast");
            if (!p1PartialErr && dCountRes && !dCountRes._fromTimeoutFallback) {
                lftAuthRecoveryPending = false;
            } else if (p1PartialErr && Number(p1PartialErr.httpStatus) === 401) {
                lftAuthRecoveryPending = true;
            }

            // Background Comparable Filter Scan (paused while active filter pagination is incomplete or rate-limited)
            const activeFilterComplete = Boolean((lftCountsByFilter[fid] && lftCountsByFilter[fid].isComplete) || dials === 0);
            if (!lftNbInFlight && activeFilterComplete && calls429Consecutive === 0 && (Date.now() - lastCalls429At) >= 120000 && globalCallsRateLimitUntil <= Date.now() && (needCur7d || !lastNextBestApiAt || (Date.now() - lastNextBestApiAt) >= (forceRefresh ? 30000 : 300000))) {
                lftNbInFlight = true;
                (async function () {
                    try {
                        if (needCur7d && globalCallsRateLimitUntil <= Date.now()) {
                            try {
                                const d7C = await readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__gte=" + encodeURIComponent(since7dIsoCur) + "&page_size=1");
                                const d7TotalCur = Number(d7C && d7C.count ? d7C.count : 0);
                                const h7C = d7TotalCur > 0
                                    ? await readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(fid) + "&start__gte=" + encodeURIComponent(since7dIsoCur) + "&system_disposition=Answered+Human+Agentconnect&page_size=1")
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
                        let invRaw = {};
                        try { invRaw = JSON.parse(localStorage.getItem(LIVE_FILTERS_INVENTORY_KEY) || "{}"); } catch (e) {}
                        if (!invRaw.items || typeof invRaw.items !== "object") invRaw.items = {};
                        try {
                            const lfRows = [];
                            const seenLfIds = new Set();
                            let lfUrl = "https://east-3.calltools.io/api/livefilters/?active=true&page_size=100";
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
                                        const parsedLf = new URL(nextLfUrl, "https://east-3.calltools.io");
                                        if (parsedLf.origin === "https://east-3.calltools.io") {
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
                        const cands = candsRaw.slice().sort((a, b) => Number(b.count || 0) - Number(a.count || 0)).slice(0, 3);
                        const flooredNb7dMs = Math.floor((Date.now() - 7 * 86400 * 1000) / 300000) * 300000;
                        const since7dIso = new Date(flooredNb7dMs).toISOString().slice(0, 19) + "Z";
                        const evalList = [];
                        let nbAbortReason = null;
                        let nbUncachedFetched = 0;
                        for (let i = 0; i < cands.length && !nbAbortReason; i++) {
                            if (globalCallsRateLimitUntil > Date.now()) {
                                nbAbortReason = "RATE_LIMIT";
                                break;
                            }
                            const it = cands[i];
                            const cidKey = String(it.id);
                            try {
                                const cachedToday = cachedNbTodayByFilter[cidKey];
                                const cached7d = cachedNb7dByFilter[cidKey];
                                const hasFreshToday = Boolean(cachedToday && (Date.now() - Number(cachedToday.ts || 0)) < (forceRefresh ? 120000 : 300000));
                                const hasFresh7d = Boolean(cached7d && (Date.now() - Number(cached7d.ts || 0)) < 1800000);
                                if ((!hasFreshToday || !hasFresh7d) && nbUncachedFetched >= 2) {
                                    continue;
                                }
                                if (!hasFreshToday || !hasFresh7d) nbUncachedFetched++;
                                let td = 0, th = 0;
                                if (hasFreshToday) {
                                    td = Number(cachedToday.dials || 0);
                                    th = Number(cachedToday.humanConnects || 0);
                                } else {
                                    const dRes = await readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__date_local_today=true&page_size=1");
                                    td = Number(dRes && dRes.count ? dRes.count : 0);
                                    if (td > 0) {
                                        const hRes = await readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__date_local_today=true&system_disposition=Answered+Human+Agentconnect&page_size=1");
                                        th = Number(hRes && hRes.count ? hRes.count : 0);
                                    }
                                    cachedNbTodayByFilter[cidKey] = { dials: td, humanConnects: th, ts: Date.now() };
                                }
                                const tSales = salesByFid[cidKey] || 0;

                                let d7Dials = 0, d7Human = 0;
                                if (hasFresh7d) {
                                    d7Dials = Number(cached7d.dials || 0);
                                    d7Human = Number(cached7d.humanConnects || 0);
                                } else {
                                    const d7Res = await readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__gte=" + encodeURIComponent(since7dIso) + "&page_size=1");
                                    d7Dials = Number(d7Res && d7Res.count ? d7Res.count : 0);
                                    if (d7Dials > 0) {
                                        const h7Res = await readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=" + encodeURIComponent(cidKey) + "&start__gte=" + encodeURIComponent(since7dIso) + "&system_disposition=Answered+Human+Agentconnect&page_size=1");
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
                            lftCountsByCampaignFilter[cfKey] = lftCountsByFilter[fid];
                            persistSalesFeedPayload({
                                liveFilterApiTelemetry: lftCountsByFilter[fid],
                                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter),
                                liveFilterApiByCampaignFilterKey: Object.assign({}, lftCountsByCampaignFilter)
                            }, "api_next_best_filters");
                        }
                    } catch (eNb) {
                        if (lftCountsByFilter[fid]) {
                            lftCountsByFilter[fid] = Object.assign({}, lftCountsByFilter[fid], {
                                nbError: String(eNb && eNb.message ? eNb.message : eNb)
                            });
                            lftCountsByCampaignFilter[cfKey] = lftCountsByFilter[fid];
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
                        if (fCache.callsById.size === 0 && !fCache._idbChecked) {
                            fCache._idbChecked = true;
                            const idbSnap = await loadLftCallsFromIdb(cacheScopeKey, nyDateStr);
                            if (idbSnap && idbSnap.nyDate === nyDateStr && Array.isArray(idbSnap.rows) && idbSnap.rows.length > 0) {
                                idbSnap.rows.forEach(r => { if (r && r.id !== undefined && r.id !== null) fCache.callsById.set(Number(r.id), r); });
                                fCache.maxId = Number(idbSnap.maxId || 0);
                                fCache.pagesFetched = Number(idbSnap.pagesFetched || 0);
                                fCache.lastPageSize = Number(idbSnap.lastPageSize || 1000);
                                fCache.complete = Boolean(idbSnap.complete);
                                fCache.partial = Boolean(idbSnap.partial);
                                fCache.queryFingerprint = idbSnap.queryFingerprint || null;
                                // Migrate legacy numeric checkpoints: invalidate obsolete numeric page resume when no valid server next URL exists
                                if (!fCache.complete && typeof idbSnap.nextPageUrl === "string" && idbSnap.nextPageUrl.includes("/api/calls/")) {
                                    fCache.nextPageUrl = idbSnap.nextPageUrl;
                                    fCache.nextResumePage = Number(idbSnap.nextResumePage || 2);
                                } else {
                                    fCache.nextPageUrl = null;
                                    fCache.nextResumePage = 2;
                                    fCache.lastSuccessfulPage = fCache.complete ? Number(idbSnap.pagesFetched || 1) : 0;
                                }
                            }
                        }
                        const rebuildBaseUrl = "https://east-3.calltools.io/api/calls/?campaign_id=" + encodeURIComponent(cid) + "&live_filter_id=" + encodeURIComponent(fid) + "&start__date_local_today=true&page_size=1000";
                        const expectedQueryFingerprint = String(cid) + ":" + String(fid) + ":" + String(nyDateStr) + ":ps1000";
                        if (fCache.queryFingerprint && fCache.queryFingerprint !== expectedQueryFingerprint) {
                            fCache.callsById.clear();
                            fCache.maxId = 0;
                            fCache.nextResumePage = 2;
                            fCache.nextPageUrl = null;
                            fCache.lastSuccessfulPage = 0;
                            fCache.pagesFetched = 0;
                            fCache.complete = false;
                        }
                        fCache.queryFingerprint = expectedQueryFingerprint;
                        const MAX_PASS_PAGES = 300;
                        let pagesDone = Number(fCache.pagesFetched || 0);
                        let pagesFetchedInc = 0;
                        let needFullRebuild = !fCache.complete;
                        const curCountCheck = fCache.callsById.size;
                        const overCountThreshold = dials + Math.max(250, Math.ceil(dials * 0.01));
                        if (!needFullRebuild && dials > 0 && (curCountCheck === 0 || curCountCheck < (dials - Math.max(15000, Math.ceil(dials * 0.40))) || curCountCheck > overCountThreshold) && (Date.now() - Number(fCache.lastFullRebuildAt || 0)) > 60000) {
                            needFullRebuild = true;
                            fCache.callsById.clear();
                            fCache.maxId = 0;
                            fCache.nextResumePage = 2;
                            fCache.pagesFetched = 0;
                        }

                        if (needFullRebuild) {
                            if (fCache.callsById.size === 0 || !fCache.generationId) {
                                fCache.generationId = "gen-" + fid + "-" + Date.now();
                                fCache.windowStartedAt = Date.now();
                            }
                            if (!fCache.windowStartedAt) fCache.windowStartedAt = Date.now();
                            fCache.paginationState = "PAGINATING";
                            fCache.lastFullRebuildAt = Date.now();
                            fCache.partial = false;
                            fCache.truncated = false;
                            fCache.pageFailed = false;
                            fCache.loopDetected = false;
                            fCache.errorReason = null;
                            const visitedPassUrls = new Set();
                            const effPageSizeSeed = Math.max(1, Number(fCache.lastPageSize || 1000));
                            const cachedFloorPages = Math.floor(fCache.callsById.size / effPageSizeSeed);
                            if (fCache.callsById.size >= effPageSizeSeed * 2 && Number(fCache.nextResumePage || 2) <= 2) {
                                fCache.nextResumePage = Math.max(2, cachedFloorPages + 1);
                                fCache.pagesFetched = Math.max(Number(fCache.pagesFetched || 0), cachedFloorPages);
                            }
                            const resumeStart = Math.max(2, Number(fCache.nextResumePage || 2));
                            const hasValidNextUrl = Boolean(typeof fCache.nextPageUrl === "string" && fCache.nextPageUrl.includes("/api/calls/"));
                            const skipPage1 = Boolean(fCache.callsById.size > 0 && hasValidNextUrl);
                            let firstPage = null;
                            let p1Rows = [];
                            let totalCount = dials;
                            if (!skipPage1) {
                                const firstPageUrl = rebuildBaseUrl + "&page=1";
                                visitedPassUrls.add(firstPageUrl);
                                firstPage = prefetchedFirstPage || await readOnlyJsonGet(firstPageUrl);
                                p1Rows = unwrapApiList(firstPage);
                                totalCount = Number(firstPage && firstPage.count !== undefined && firstPage.count !== null ? firstPage.count : dials);
                                p1Rows.forEach(c => {
                                    if (!c || c.id === undefined || c.id === null) return;
                                    const compact = compactApiCallRecord(c);
                                    fCache.callsById.set(compact.id, compact);
                                    if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                });
                            }
                            pagesDone = skipPage1 ? Math.max(1, Number(fCache.pagesFetched || 1), cachedFloorPages) : 1;
                            if (p1Rows.length > 0) fCache.lastPageSize = p1Rows.length;
                            if (!skipPage1 && p1Rows.length > 0) {
                                fCache.pagesFetched = pagesDone;
                                fCache.lastSuccessfulPage = Math.max(1, Number(fCache.lastSuccessfulPage || 0));
                                fCache.nextResumePage = Math.max(2, Number(fCache.nextResumePage || 2));
                                if (firstPage && typeof firstPage.next === "string" && firstPage.next) {
                                    fCache.nextPageUrl = firstPage.next;
                                }
                                saveLftCallsToIdb(cacheScopeKey, fCache);
                                const p1Sum = summarizeCompactCallCache(fCache, totalCount || dials, humanConnects, machineConnects, abandoned);
                                const p1Latest = lftCountsByFilter[fid] || fastObj;
                                lftCountsByFilter[fid] = Object.assign({}, p1Latest, {
                                    passesPartial: Boolean(totalCount > p1Rows.length && firstPage && firstPage.next),
                                    isComplete: false,
                                    outcomes: Object.assign({}, (p1Latest && p1Latest.outcomes) || {}, {
                                        total: totalCount || dials,
                                        paginatedTotal: p1Sum.paginatedTotal,
                                        apiDials: totalCount || dials,
                                        human: humanConnects,
                                        machine: machineConnects,
                                        abandoned: abandoned
                                    }),
                                    reconciliation: Object.assign({}, (p1Latest && p1Latest.reconciliation) || {}, {
                                        pagesFetched: pagesDone,
                                        paginatedTotal: p1Sum.paginatedTotal,
                                        reason: "Syncing per-call breakdown (" + p1Sum.paginatedTotal + " of " + (totalCount || dials) + " calls fetched)"
                                    })
                                });
                            }
                            let phase2Aborted = false;
                            let hitCeiling = false;
                            let loopDetected = false;
                            let failErrMsg = null;
                            let lastPageNext = Boolean(firstPage && firstPage.next);

                            if (skipPage1 || (totalCount > p1Rows.length && firstPage && firstPage.next)) {
                                const actualPageSize = Math.max(1, p1Rows.length || Number(fCache.lastPageSize || 1000));
                                let rawTotalPages = Math.max(2, Math.ceil(totalCount / actualPageSize));
                                let totalPages = Math.min(MAX_PASS_PAGES, rawTotalPages);
                                // On a moving live total, always verify at least the tail page when resuming
                                const resumeFromPage = Math.max(2, Math.min(totalPages, Number(fCache.nextResumePage || 2)));
                                const maxPagesThisCycle = MAX_PASS_PAGES;
                                let pagesFetchedThisCycle = 0;
                                let lastProgressFlush = resumeFromPage - 1;
                                lastPageNext = skipPage1 ? (resumeFromPage <= totalPages) : Boolean(firstPage && firstPage.next);
                                for (let p = 2; p <= totalPages; p += 2) {
                                    if (!lastPageNext || phase2Aborted || loopDetected) break;
                                    if ((p + 1) < resumeFromPage) continue;
                                    const batchPages = (p + 1 <= totalPages) ? [p, p + 1] : [p];
                                    for (let bi = 0; bi < batchPages.length && lastPageNext && !phase2Aborted && !loopDetected; bi++) {
                                        if (pagesFetchedThisCycle >= maxPagesThisCycle) {
                                            phase2Aborted = true;
                                            failErrMsg = "Paced incremental pagination (" + Math.min(totalPages, Number(fCache.nextResumePage || 2) - 1) + "/" + totalPages + " pages)";
                                            break;
                                        }
                                        const pgNum = batchPages[bi];
                                        if (pgNum < resumeFromPage) continue;
                                        if (globalCallsRateLimitUntil > Date.now()) {
                                            phase2Aborted = true;
                                            fCache.paginationState = "PAUSED_RATE_LIMIT";
                                            failErrMsg = "HTTP 429 rate-limit cooldown active during pagination";
                                            break;
                                        }
                                        let yieldWaits = 0;
                                        while ((lftPriorityCallsInFlight || liveCallsOnlyInFlight || agentStatusesOnlyInFlight) && yieldWaits < 12) {
                                            yieldWaits++;
                                            await new Promise(r => setTimeout(r, 150));
                                        }
                                        if (!fCache.nextPageUrl || typeof fCache.nextPageUrl !== "string" || !fCache.nextPageUrl.includes("/api/calls/")) {
                                            lastPageNext = false;
                                            break;
                                        }
                                        const pageUrl = fCache.nextPageUrl;
                                        if (Array.isArray(fCache.failedContinuationUrls) && fCache.failedContinuationUrls.includes(pageUrl)) {
                                            phase2Aborted = true;
                                            lastPageNext = false;
                                            failErrMsg = "Skipped previously failed continuation URL (" + fCache.callsById.size + " unique retained)";
                                            break;
                                        }
                                        if (visitedPassUrls.has(pageUrl)) {
                                            loopDetected = true;
                                            break;
                                        }
                                        visitedPassUrls.add(pageUrl);
                                        try {
                                            let pageRes = null;
                                            try {
                                                pageRes = await readOnlyJsonGet(pageUrl);
                                            } catch (firstPgErr) {
                                                if (firstPgErr && Number(firstPgErr.httpStatus) === 401) {
                                                    await waitForFreshSessionToken(getCurrentSessionToken(), null);
                                                    pageRes = await readOnlyJsonGet(pageUrl);
                                                } else {
                                                    throw firstPgErr;
                                                }
                                            }
                                            if (pageRes) {
                                                const livePgCount = Number(pageRes.count);
                                                if (Number.isFinite(livePgCount) && livePgCount > totalCount) {
                                                    totalCount = livePgCount;
                                                    rawTotalPages = Math.max(2, Math.ceil(totalCount / actualPageSize));
                                                    totalPages = Math.min(MAX_PASS_PAGES, rawTotalPages);
                                                }
                                                const pgRows = unwrapApiList(pageRes);
                                                let pgNewCount = 0;
                                                let pgDupCount = 0;
                                                pgRows.forEach(c => {
                                                    if (!c || c.id === undefined || c.id === null) return;
                                                    const compact = compactApiCallRecord(c);
                                                    if (fCache.callsById.has(compact.id)) pgDupCount++;
                                                    else pgNewCount++;
                                                    fCache.callsById.set(compact.id, compact);
                                                    if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                                });
                                                fCache.lastPageRows = pgRows.length;
                                                fCache.lastPageNewIds = pgNewCount;
                                                fCache.lastPageDupIds = pgDupCount;
                                                fCache.duplicatePages = Number(fCache.duplicatePages || 0) + (pgRows.length > 0 && pgNewCount === 0 ? 1 : 0);
                                                fCache.emptyPages = Number(fCache.emptyPages || 0) + (pgRows.length === 0 ? 1 : 0);
                                                if (pgRows.length > 0 && pgRows.length < 1000 && pageRes.next) {
                                                    fCache.lastPageSize = pgRows.length;
                                                }
                                                if (pgRows.length === 0) {
                                                    phase2Aborted = true;
                                                    lastPageNext = false;
                                                    fCache.nextPageUrl = null;
                                                    failErrMsg = "Empty page returned on /api/calls/ page " + pgNum + " (" + fCache.callsById.size + " unique retained)";
                                                    break;
                                                }
                                                pagesDone++;
                                                pagesFetchedThisCycle++;
                                                fCache.nextResumePage = pgNum + 1;
                                                fCache.lastSuccessfulPage = Math.max(Number(fCache.lastSuccessfulPage || 0), pgNum);
                                                fCache.lastPageAt = Date.now();
                                                fCache.nextPageUrl = (typeof pageRes.next === "string" && pageRes.next.includes("/api/calls/")) ? pageRes.next : null;
                                                lastPageNext = Boolean(pageRes.next);
                                                if (!lastPageNext) {
                                                    fCache.nextPageUrl = null;
                                                    fCache.lastProgressNote = "p" + pgNum + " +" + pgNewCount + " new (terminal)";
                                                    break;
                                                }
                                                if (pgNewCount === 0 && pgDupCount > 0) {
                                                    fCache.lastProgressNote = "p" + pgNum + " +" + pgNewCount + " new / " + pgDupCount + " dup";
                                                } else {
                                                    fCache.lastProgressNote = "p" + pgNum + " +" + pgNewCount + " new" + (pgDupCount > 0 ? " / " + pgDupCount + " dup" : "");
                                                }
                                            } else {
                                                phase2Aborted = true;
                                                failErrMsg = "Empty response on /api/calls/ page " + pgNum;
                                                break;
                                            }
                                        } catch (pageErr) {
                                            phase2Aborted = true;
                                            const st = Number(pageErr && pageErr.httpStatus);
                                            if (st === 429 || globalCallsRateLimitUntil > Date.now()) {
                                                fCache.paginationState = "PAUSED_RATE_LIMIT";
                                            } else if (st === 403) {
                                                fCache.paginationState = "PERMISSION_DENIED";
                                            } else if (st === 404) {
                                                fCache.paginationState = "PARTIAL";
                                                if (!Array.isArray(fCache.failedContinuationUrls)) fCache.failedContinuationUrls = [];
                                                if (!fCache.failedContinuationUrls.includes(pageUrl)) fCache.failedContinuationUrls.push(pageUrl);
                                                fCache.nextPageUrl = null;
                                                lastPageNext = false;
                                            } else {
                                                fCache.paginationState = "PARTIAL";
                                            }
                                            failErrMsg = (st === 404)
                                                ? ("HTTP 404 pagination boundary on page " + pgNum + " (" + fCache.callsById.size + " unique retained)")
                                                : (pageErr && pageErr.message ? String(pageErr.message) : ("Failed /api/calls/ page " + pgNum));
                                            break;
                                        }
                                    }
                                    if (phase2Aborted || loopDetected) {
                                        if (pagesFetchedThisCycle > 0 || fCache.callsById.size > 0) {
                                            const abortTs = Date.now();
                                            fCache.pagesFetched = pagesDone;
                                            const abortSum = summarizeCompactCallCache(fCache, totalCount || dials, humanConnects, machineConnects, abandoned);
                                            const abortLatest = lftCountsByFilter[fid] || fastObj;
                                            lftCountsByFilter[fid] = Object.assign({}, abortLatest, {
                                                observedAt: abortTs,
                                                isComplete: false,
                                                passesComplete: false,
                                                passesPartial: true,
                                                reconciliation: Object.assign({}, (abortLatest && abortLatest.reconciliation) || {}, {
                                                    status: "PARTIAL",
                                                    paginationState: fCache.paginationState || (globalCallsRateLimitUntil > abortTs ? "PAUSED_RATE_LIMIT" : "PARTIAL"),
                                                    generationId: fCache.generationId || null,
                                                    reason: failErrMsg || ("Paused at " + abortSum.paginatedTotal + " of " + (totalCount || dials) + " calls (" + pagesDone + "/" + totalPages + " pages)"),
                                                    paginatedTotal: abortSum.paginatedTotal,
                                                    apiDials: totalCount || dials,
                                                    delta: abortSum.paginatedTotal - (totalCount || dials),
                                                    pagesFetched: pagesDone,
                                                    pagesTotal: totalPages,
                                                    lastPageAt: abortTs
                                                })
                                            });
                                            lftCountsByCampaignFilter[cfKey] = lftCountsByFilter[fid];
                                            saveLftCallsToIdb(cacheScopeKey, fCache);
                                        }
                                        break;
                                    }
                                    if (pagesFetchedThisCycle === 1 || (p - lastProgressFlush) >= 2) {
                                        lastProgressFlush = p;
                                        const progPass = computePassesFromCompactCalls(fCache.callsById);
                                        fCache.passes = progPass.passes;
                                        fCache.passMethod = progPass.method;
                                        fCache.pagesFetched = pagesDone;
                                        const progSum = summarizeCompactCallCache(fCache, dials, humanConnects, machineConnects, abandoned);
                                        const midLatest = lftCountsByFilter[fid] || fastObj;
                                            const flushTs = Date.now();
                                            lftCountsByFilter[fid] = Object.assign({}, midLatest, {
                                                observedAt: flushTs,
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
                                                    generationId: fCache.generationId || null,
                                                    reason: "Paginating " + progSum.paginatedTotal + " of " + totalCount + " calls (" + pagesDone + "/" + totalPages + " pages" + (fCache.lastProgressNote ? " · " + fCache.lastProgressNote : "") + ")",
                                                    paginatedTotal: progSum.paginatedTotal,
                                                    apiDials: dials,
                                                    delta: progSum.paginatedTotal - dials,
                                                    pagesFetched: pagesDone,
                                                    pagesTotal: totalPages,
                                                    lastPageAt: flushTs,
                                                    lastPageRows: Number(fCache.lastPageRows || 0),
                                                    lastPageNewIds: Number(fCache.lastPageNewIds || 0),
                                                    lastPageDupIds: Number(fCache.lastPageDupIds || 0),
                                                    duplicatePages: Number(fCache.duplicatePages || 0),
                                                    emptyPages: Number(fCache.emptyPages || 0)
                                                }
                                            });
                                        lftCountsByCampaignFilter[cfKey] = lftCountsByFilter[fid];
                                        if (pagesDone % 4 === 0) saveLftCallsToIdb(cacheScopeKey, fCache);
                                        persistSalesFeedPayload({
                                            liveFilterApiTelemetry: lftCountsByFilter[fid],
                                            liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter),
                                            liveFilterApiByCampaignFilterKey: Object.assign({}, lftCountsByCampaignFilter)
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
                            if (!phase2Aborted && !loopDetected && !hitCeiling && !lastPageNext) fCache.nextResumePage = 2;
                            fCache.loopDetected = loopDetected;
                            fCache.truncated = hitCeiling;
                            fCache.errorReason = failErrMsg || (hitCeiling ? ("Page ceiling reached (" + MAX_PASS_PAGES + ")") : (loopDetected ? "Pagination URL loop detected" : (lastPageNext ? "More pages remain on moving live total" : null)));
                            fCache.complete = !phase2Aborted && !hitCeiling && !loopDetected && !lastPageNext;
                            fCache.partial = !fCache.complete;
                            if (fCache.complete) {
                                fCache.paginationState = "COMPLETE";
                            } else if (fCache.paginationState !== "PAUSED_RATE_LIMIT" && fCache.paginationState !== "PERMISSION_DENIED") {
                                fCache.paginationState = "PARTIAL";
                            }
                        } else {
                            // Incremental tail sync: CallTools /api/calls/ returns ascending order (oldest first), so jump to the tail page where cached records end
                            fCache.paginationState = "PAGINATING";
                            const preSum = summarizeCompactCallCache(fCache, dials, humanConnects, machineConnects, abandoned);
                            const recheckFloorId = preSum.minPendingId !== null ? Math.min(fCache.maxId, preSum.minPendingId) : fCache.maxId;
                            const incPageSize = Math.max(100, Number(fCache.lastPageSize || 1000));
                            const tailByCount = Math.floor(Math.max(0, fCache.callsById.size - Math.floor(incPageSize * 0.5)) / incPageSize) + 1;
                            const startTailPage = Math.max(1, (recheckFloorId > 0 && preSum.minPendingId !== null && fCache.callsById.size > incPageSize) ? Math.max(1, tailByCount - 1) : tailByCount);
                            const maxTailEndPage = startTailPage + 19;
                            let incAborted = false;
                            let incError = null;
                            let incLastNext = true;
                            for (let p = startTailPage; p <= maxTailEndPage; p++) {
                                if (globalCallsRateLimitUntil > Date.now()) {
                                    incAborted = true;
                                    incError = "HTTP 429 rate-limit cooldown during incremental tail sync";
                                    break;
                                }
                                try {
                                    const pageData = await readOnlyJsonGet(rebuildBaseUrl + "&page=" + p);
                                    const rows = unwrapApiList(pageData);
                                    pagesFetchedInc++;
                                    pagesDone = Math.max(pagesDone, p);
                                    if (rows.length > 0 && p === startTailPage && pageData.next) {
                                        fCache.lastPageSize = rows.length;
                                    }
                                    rows.forEach(c => {
                                        if (!c || c.id === undefined || c.id === null) return;
                                        const compact = compactApiCallRecord(c);
                                        fCache.callsById.set(compact.id, compact);
                                        if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                    });
                                    incLastNext = Boolean(pageData && pageData.next);
                                    if (!incLastNext || rows.length === 0) break;
                                } catch (incErr) {
                                    incAborted = true;
                                    incError = incErr && incErr.message ? String(incErr.message) : ("Incremental tail sync failed on page " + p);
                                    break;
                                }
                            }
                            fCache.pagesFetched = pagesDone;
                            if (incAborted || incLastNext) {
                                fCache.complete = false;
                                fCache.partial = true;
                                fCache.pageFailed = incAborted;
                                fCache.paginationState = (globalCallsRateLimitUntil > Date.now()) ? "PAUSED_RATE_LIMIT" : "PARTIAL";
                                fCache.errorReason = incError || "Incremental tail sync incomplete (more pages remaining)";
                            } else {
                                fCache.complete = true;
                                fCache.partial = false;
                                fCache.pageFailed = false;
                                fCache.paginationState = "LIVE";
                                fCache.lastPageAt = Date.now();
                                fCache.errorReason = null;
                            }
                        }

                        let reconciledApiDials = dials;
                        if (((needFullRebuild && pagesDone > 1) || pagesFetchedInc > 0) && globalCallsRateLimitUntil <= Date.now()) {
                            try {
                                const postCountRes = await readOnlyJsonGet(countBase);
                                if (postCountRes && postCountRes.count !== undefined && postCountRes.count !== null) {
                                    reconciledApiDials = Number(postCountRes.count);
                                }
                            } catch (_) {}
                        }
                        if (fCache.complete && fCache.callsById.size < reconciledApiDials && globalCallsRateLimitUntil <= Date.now()) {
                            const catchPgSize = Math.max(100, Number(fCache.lastPageSize || 1000));
                            const catchStartPg = Math.max(1, Math.floor(fCache.callsById.size / catchPgSize));
                            for (let cp = catchStartPg; cp <= catchStartPg + 2; cp++) {
                                if (globalCallsRateLimitUntil > Date.now()) break;
                                try {
                                    const cRes = await readOnlyJsonGet(rebuildBaseUrl + "&page=" + cp);
                                    if (!cRes) break;
                                    unwrapApiList(cRes).forEach(c => {
                                        if (!c || c.id === undefined || c.id === null) return;
                                        const compact = compactApiCallRecord(c);
                                        fCache.callsById.set(compact.id, compact);
                                        if (compact.id > fCache.maxId) fCache.maxId = compact.id;
                                    });
                                    if (!cRes.next) break;
                                } catch (_) { break; }
                            }
                            try {
                                const postCatchRes = await readOnlyJsonGet(countBase);
                                if (postCatchRes && postCatchRes.count !== undefined && postCatchRes.count !== null) {
                                    reconciledApiDials = Number(postCatchRes.count);
                                }
                            } catch (_) {}
                        }
                        const windowGrowth = Math.max(0, reconciledApiDials - dials);
                        const passRes = computePassesFromCompactCalls(fCache.callsById);
                        fCache.passes = passRes.passes;
                        fCache.passMethod = passRes.method;
                        const finalSum = summarizeCompactCallCache(fCache, reconciledApiDials, humanConnects, machineConnects, abandoned, { windowGrowth });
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
                            pitchesOver300Billsec: dials === 0 ? 0 : (finalSum.effectiveComplete ? finalSum.pitchesOver300Billsec : null),
                            pitchesOver300Dur: dials === 0 ? 0 : (finalSum.effectiveComplete ? finalSum.pitchesOver300Dur : null),
                            pitchesOver300BillsecObserved: dials === 0 ? 0 : finalSum.pitchesOver300BillsecObserved,
                            pitchesOver300DurObserved: dials === 0 ? 0 : finalSum.pitchesOver300DurObserved,
                            pitchDurationField: "billsec (>300s talk) / duration (>300s total)",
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
                                paginationState: dials === 0 ? "LIVE" : finalSum.paginationState,
                                snapshotType: "OBSERVATION_WINDOW",
                                requestScope: cacheScopeKey,
                                reason: dials === 0 ? "Matched (0 / 0)" : finalSum.reconReason,
                                paginatedTotal: finalSum.paginatedTotal,
                                apiDials: reconciledApiDials,
                                windowStartDials: dials,
                                windowEndDials: reconciledApiDials,
                                windowGrowth: windowGrowth,
                                delta: finalSum.delta,
                                tolerance: finalSum.tol,
                                pagesFetched: fCache.pagesFetched || 1,
                                lastSuccessfulPage: finalSum.lastSuccessfulPage,
                                windowStartedAt: finalSum.windowStartedAt,
                                windowEndedAt: obsFinalAt,
                                lastPageAt: finalSum.lastPageAt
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
                        lftCountsByCampaignFilter[cfKey] = lftCountsByFilter[fid];
                        saveLftCallsToIdb(cacheScopeKey, fCache);
                        persistSalesFeedPayload({
                            liveFilterApiTelemetry: lftCountsByFilter[fid],
                            liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter),
                            liveFilterApiByCampaignFilterKey: Object.assign({}, lftCountsByCampaignFilter)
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
                            lftCountsByCampaignFilter[cfKey] = lftCountsByFilter[fid];
                            persistSalesFeedPayload({
                                liveFilterApiTelemetry: lftCountsByFilter[fid],
                                liveFilterApiByFilterId: Object.assign({}, lftCountsByFilter),
                                liveFilterApiByCampaignFilterKey: Object.assign({}, lftCountsByCampaignFilter)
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
        document.dispatchEvent(new CustomEvent("CT_EAST_3_UPDATE", {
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
        document.dispatchEvent(new CustomEvent("CT_EAST_3_FEED_STATUS", {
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
                        type: "CT_EAST_3_BG_INBOUND_OBSERVED",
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
        const dashboard = document.getElementById("ct-operations-dashboard-east3");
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
        const dashboard = document.getElementById("ct-operations-dashboard-east3");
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
                return m && m.target && m.target.closest && m.target.closest("#ct-operations-dashboard-east3");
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
        // Watch structural & state attributes only; omit style churn to prevent Angular CSS animation re-parse storms.
        observer.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "aria-label", "title", "data-state", "data-value", "data-ct-east3-app-user", "data-ct-east3-logged-in", "data-ct-east3-live-calls-index", "data-ct-east3-call-id"] });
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
        authRecoveryInstanceGen += 1;
        if (authRecoveryTimerId) {
            try { clearTimeout(authRecoveryTimerId); } catch (_) {}
            authRecoveryTimerId = null;
        }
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
        if (typeof window.__CTOperationsFeedCleanup_EAST3 === "function") {
            try { window.__CTOperationsFeedCleanup_EAST3(); } catch (e) {}
        }
        cleanup();
        if (!isMonitorPage()) return;

        window.__CTOperationsFeedCleanup_EAST3 = cleanup;
        // Proactive interactive edit form event tracking (SPA-safe: checks route on event)
        if (!window.__CT_EDIT_EVENTS_ATTACHED_EAST3) {
            window.__CT_EDIT_EVENTS_ATTACHED_EAST3 = true;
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
            if (window.__CT_SPA_INTERCEPTED_EAST3) return;
            window.__CT_SPA_INTERCEPTED_EAST3 = true;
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
                window.dispatchEvent(new CustomEvent("CT_EAST_3_SALES_FEED_UPDATED", { detail: { route: "storage-sync", observedAt: Date.now() } }));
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
                    window.dispatchEvent(new CustomEvent("CT_EAST_3_SALES_FEED_UPDATED", { detail: { route: "chrome-storage-sync", observedAt: Date.now() } }));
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
            if (message && message.type === "CT_EAST_3_BG_BUILD_INFO") {
                if (message.buildId && message.buildId !== CT_EAST3_BUILD_ID) {
                    handleRuntimeDegradation("BUILD_MISMATCH", "Extension updated to build " + message.buildId + " (tab running " + CT_EAST3_BUILD_ID + ") — refresh tab", { bgBuildId: message.buildId, version: message.version });
                }
                return;
            }
            if (extContextInvalidated || extBuildMismatchInfo) return;
            if (message && message.type === "CT_EAST_3_BG_WAKE_POLL") {
                if (window.top === window && !isCallToolsLoginPage() && !isAppRootEmpty()) {
                    pollReadOnlyWorkforceApi(false).catch(function () {});
                }
                return;
            }
            if (!message || message.type !== "CT_EAST_3_REFRESH_INBOUND_FEED" || !isQueuesPage()) return;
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
        document.dispatchEvent(new CustomEvent("CT_EAST_3_REFRESH_RESULT", { detail: detail }));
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
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_3_BG_CAMPAIGNS_OBSERVED" && Array.isArray(event.data.campaigns)) {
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
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_3_BG_FILTER_OBSERVED" && event.data.entry) {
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
            window.dispatchEvent(new CustomEvent("CT_EAST_3_VERIFIED_FILTER_CHANGED", { detail: entry }));
            document.dispatchEvent(new CustomEvent("CT_EAST_3_VERIFIED_FILTER_CHANGED", { detail: entry }));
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
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_3_BG_INVENTORY_OBSERVED") {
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
            window.dispatchEvent(new CustomEvent("CT_EAST_3_INVENTORY_UPDATED", { detail: { count: event.data.count || 0, observedAt: event.data.observedAt || now } }));
            document.dispatchEvent(new CustomEvent("CT_EAST_3_INVENTORY_UPDATED", { detail: { count: event.data.count || 0, observedAt: event.data.observedAt || now } }));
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
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_3_BG_SALES_OBSERVED") {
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
            window.dispatchEvent(new CustomEvent("CT_EAST_3_SALES_FEED_UPDATED", { detail: { route: obsRoute, observedAt: event.data.observedAt || now } }));
            document.dispatchEvent(new CustomEvent("CT_EAST_3_SALES_FEED_UPDATED", { detail: { route: obsRoute, observedAt: event.data.observedAt || now } }));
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
        if (isTopLevelCampaignsPage() && event.data.type === "CT_EAST_3_BG_INBOUND_OBSERVED") {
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
        if (event.data.type !== "CT_EAST_3_REFRESH_INBOUND_FEED") return;
        lastSourceRefreshAt = Date.now();
        publishFeedStatus("VERIFYING", { reason: "Inbound feed re-check requested from Operations Monitor", route: "queues" });
        readAndPublish("manual-inbound-refresh-check", true);
    });

    document.addEventListener("CT_EAST_3_REQUEST_INBOUND_REFRESH", function (ev) {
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

    document.addEventListener("CT_EAST_3_REQUEST_REFRESH", function (ev) {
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

        document.dispatchEvent(new CustomEvent("CT_EAST_3_REFRESH_RESULT", { detail: detail }));
    });

    init();
})();
