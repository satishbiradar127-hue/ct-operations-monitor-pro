// ===============================
// CT Operations Monitor Helpers (EAST-2)
// Version 11.2.0
// ===============================

window.CT = window.CT || {};
var CT_EAST2_BUILD_ID = "east2-11.5.0-20261207-final";
CT.BUILD_ID = CT_EAST2_BUILD_ID;
CT.DIAGNOSTICS = Array.isArray(CT.DIAGNOSTICS) ? CT.DIAGNOSTICS : [];

CT.isExtensionContextValid = function () {
    try {
        return typeof chrome !== "undefined" && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (e) {
        return false;
    }
};

CT.recordDiagnostic = function (component, code, severity, message, extra) {
    try {
        const entry = {
            ts: Date.now(),
            component: String(component || "UNKNOWN"),
            code: String(code || "RUNTIME_NOTE"),
            severity: String(severity || "info"),
            message: String(message || ""),
            extra: (extra && typeof extra === "object") ? extra : null
        };
        CT.DIAGNOSTICS.unshift(entry);
        if (CT.DIAGNOSTICS.length > 60) CT.DIAGNOSTICS.length = 60;
        return entry;
    } catch (e) {
        return null;
    }
};

CT.getDiagnosticsSummary = function () {
    const list = Array.isArray(CT.DIAGNOSTICS) ? CT.DIAGNOSTICS.slice() : [];
    const errors = list.filter(e => e && (e.severity === "error" || e.severity === "critical"));
    const warnings = list.filter(e => e && e.severity === "warning");
    return {
        buildId: CT_EAST2_BUILD_ID,
        contextValid: CT.isExtensionContextValid(),
        total: list.length,
        errorCount: errors.length,
        warningCount: warnings.length,
        recent: list.slice(0, 15)
    };
};

CT.safeChromeStorageGet = function (keys, callback, component) {
    if (!CT.isExtensionContextValid() || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        return false;
    }
    try {
        chrome.storage.local.get(keys, function (items) {
            if (!CT.isExtensionContextValid()) {
                CT.recordDiagnostic(component || "storage", "CONTEXT_INVALIDATED", "warning", "chrome.storage.local.get resolved after context invalidation");
                return;
            }
            if (chrome.runtime && chrome.runtime.lastError) {
                CT.recordDiagnostic(component || "storage", "CHROME_STORAGE_GET_ERROR", "warning", chrome.runtime.lastError.message);
                return;
            }
            if (typeof callback === "function") callback(items || {});
        });
        return true;
    } catch (err) {
        CT.recordDiagnostic(component || "storage", /invalidated/i.test(String(err && err.message)) ? "CONTEXT_INVALIDATED" : "CHROME_STORAGE_GET_THROW", "error", err && err.message ? err.message : String(err));
        return false;
    }
};

CT.safeChromeStorageSet = function (payload, callback, component) {
    if (!CT.isExtensionContextValid() || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        CT.recordDiagnostic(component || "storage", "CONTEXT_INVALIDATED", "warning", "Blocked chrome.storage.local.set: extension context invalid");
        return { ok: false, contextInvalidated: true };
    }
    try {
        chrome.storage.local.set(payload, function () {
            if (!CT.isExtensionContextValid()) {
                if (typeof callback === "function") callback({ ok: false, contextInvalidated: true });
                return;
            }
            if (chrome.runtime && chrome.runtime.lastError) {
                const msg = chrome.runtime.lastError.message || "chrome.storage.local.set failed";
                CT.recordDiagnostic(component || "storage", "CHROME_STORAGE_SET_ERROR", "error", msg);
                if (typeof callback === "function") callback({ ok: false, error: msg });
                return;
            }
            if (typeof callback === "function") callback({ ok: true });
        });
        return { ok: true, queued: true };
    } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        const isCtx = /invalidated/i.test(msg);
        CT.recordDiagnostic(component || "storage", isCtx ? "CONTEXT_INVALIDATED" : "CHROME_STORAGE_SET_THROW", isCtx ? "warning" : "error", msg);
        return { ok: false, contextInvalidated: isCtx, error: msg };
    }
};

CT.safeChromeSendMessage = function (message, callback, component) {
    if (!CT.isExtensionContextValid() || typeof chrome === "undefined" || !chrome.runtime || typeof chrome.runtime.sendMessage !== "function") {
        return false;
    }
    try {
        chrome.runtime.sendMessage(message, function (response) {
            if (!CT.isExtensionContextValid()) return;
            if (chrome.runtime && chrome.runtime.lastError) {
                CT.recordDiagnostic(component || "runtime", "CHROME_SEND_MESSAGE_ERROR", "warning", chrome.runtime.lastError.message);
                if (typeof callback === "function") callback(null, chrome.runtime.lastError.message);
                return;
            }
            if (typeof callback === "function") callback(response, null);
        });
        return true;
    } catch (err) {
        CT.recordDiagnostic(component || "runtime", /invalidated/i.test(String(err && err.message)) ? "CONTEXT_INVALIDATED" : "CHROME_SEND_MESSAGE_THROW", "warning", err && err.message ? err.message : String(err));
        return false;
    }
};

/**
 * Safely get text from an element.
 */
CT.text = function (el) {
    if (!el) return "";
    return el.textContent.trim();
};

/**
 * Get text using a selector inside a parent.
 */
CT.get = function (parent, selector) {
    return CT.text(parent.querySelector(selector));
};

/**
 * Escape HTML.
 */
CT.escapeHtml = CT.escape = function (value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
};

/**
 * Format numbers without coercing missing values to zero.
 */
CT.number = function (value, fallback) {
    const emptyFallback = fallback !== undefined ? fallback : "—";
    if (value === null || value === undefined || String(value).trim() === "") {
        return emptyFallback;
    }

    const n = parseFloat(
        String(value).replace(/,/g, "")
    );

    if (isNaN(n)) return String(value).trim() || emptyFallback;

    return n.toLocaleString();
};

/**
 * Categorize a metric into explicit validity states:
 * VALID_ZERO, VALID_NONZERO, MISSING, or MALFORMED.
 */
CT.parseMetric = function (value) {
    if (value === null || value === undefined || String(value).trim() === "") {
        return { raw: value, value: null, state: "MISSING", isValid: false };
    }
    const clean = String(value).replace(/,/g, "").trim();
    const n = parseFloat(clean);
    if (isNaN(n)) {
        return { raw: value, value: null, state: "MALFORMED", isValid: false };
    }
    if (n === 0) {
        return { raw: value, value: 0, state: "VALID_ZERO", isValid: true };
    }
    return { raw: value, value: n, state: "VALID_NONZERO", isValid: true };
};

/**
 * Return status color.
 */
CT.waitColor = function (wait) {
    const n = parseFloat(wait);
    if (isNaN(n)) return "#777";
    if (n >= 60) return "#d32f2f";
    if (n >= 30) return "#f57c00";
    return "#2e7d32";
};

/**
 * Strip trailing CallTools UI suffixes such as "(Count: 123)" or "(Not Active)".
 */
CT.cleanCanonicalFilterName = function (rawName) {
    if (rawName === null || rawName === undefined) return "";
    return String(rawName)
        .replace(/\s*[\(\[]\s*(?:Count|Contacts)?\s*:?\s*[0-9,]+\s*[\)\]]/gi, "")
        .replace(/\s*\(\s*Not\s+Active\s*\)\s*$/gi, "")
        .replace(/\s+/g, " ")
        .trim();
};

/**
 * Validate whether a canonical Live Filter name is non-empty, non-placeholder, and not truncated.
 */
CT.isCanonicalFilterNameValid = function (rawName) {
    const clean = CT.cleanCanonicalFilterName(rawName);
    if (!clean) {
        return { valid: false, reason: "missing", cleanName: null };
    }
    const lower = clean.toLowerCase();
    if (
        lower === "none" ||
        lower === "unassigned" ||
        lower === "no filter assigned" ||
        lower === "unknown" ||
        lower === "filter source unavailable" ||
        lower === "filter unavailable" ||
        lower === "none assigned" ||
        lower === "—" ||
        lower === "-"
    ) {
        return { valid: false, reason: "unassigned", cleanName: null };
    }
    if (clean.endsWith("...") || clean.endsWith("…") || clean.includes("...")) {
        return { valid: false, reason: "truncated", cleanName: null };
    }
    return { valid: true, reason: null, cleanName: clean };
};

/**
 * Resolve Assigned Live Filter and its exact Available Contacts strictly from
 * numeric campaign ID -> numeric filter ID -> Live Filter Inventory item[filterId].
 */
CT.resolveAuthoritativeAssignedFilterCopy = function (options = {}) {
    const opts = options && typeof options === "object" ? options : {};
    const prefix = opts.prefix || "ct_east2_";
    const storage = opts.storage || (typeof localStorage !== "undefined" ? localStorage : null);
    const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
    const freshnessWindowMs = Number.isFinite(Number(opts.freshnessWindowMs)) ? Number(opts.freshnessWindowMs) : 120000;
    const cid = String(opts.campaignId ?? "").trim();

    if (!/^[0-9]+$/.test(cid)) {
        return {
            ok: false,
            unavailableFields: ["Campaign ID"],
            errorReason: "Immutable numeric Campaign ID unavailable"
        };
    }

    let verifiedRegistry = opts.verifiedRegistry || null;
    if (!verifiedRegistry && storage && typeof storage.getItem === "function") {
        try {
            verifiedRegistry = JSON.parse(storage.getItem(prefix + "verified_campaign_filters_v1") || "{}");
        } catch (e) {
            verifiedRegistry = {};
        }
    }
    if (!verifiedRegistry || typeof verifiedRegistry !== "object") verifiedRegistry = {};

    let inventory = opts.inventory || null;
    if (!inventory && storage && typeof storage.getItem === "function") {
        try {
            inventory = JSON.parse(storage.getItem(prefix + "live_filters_inventory_v1") || "{}");
        } catch (e) {
            inventory = {};
        }
    }
    if (!inventory || typeof inventory !== "object") inventory = {};
    const invItems = (inventory.items && typeof inventory.items === "object") ? inventory.items : {};

    let filterIdMap = opts.filterIdMap || null;
    if (!filterIdMap && storage && typeof storage.getItem === "function") {
        try {
            filterIdMap = JSON.parse(storage.getItem(prefix + "filter_id_map_v1") || "{}");
        } catch (e) {
            filterIdMap = {};
        }
    }
    if (!filterIdMap || typeof filterIdMap !== "object") filterIdMap = {};

    const regEntry = verifiedRegistry[cid] || null;
    if (!regEntry || regEntry.status === "NONE") {
        return {
            ok: false,
            campaignId: cid,
            unavailableFields: ["Assigned Live Filter"],
            errorReason: "Assigned Live Filter is not verified for Campaign #" + cid
        };
    }

    const regTimestamp = Number(regEntry.timestamp || regEntry.observedAt || 0);
    if (!regTimestamp || (now - regTimestamp) > freshnessWindowMs) {
        return {
            ok: false,
            campaignId: cid,
            unavailableFields: ["Assigned Live Filter (Stale)"],
            errorReason: "Assigned Live Filter observation is stale or unverified for Campaign #" + cid
        };
    }

    const regNameCheck = CT.isCanonicalFilterNameValid(regEntry.liveFilter || regEntry.filter);
    if (!regNameCheck.valid) {
        return {
            ok: false,
            campaignId: cid,
            unavailableFields: ["Assigned Live Filter Name"],
            errorReason: regNameCheck.reason === "truncated"
                ? "Assigned Live Filter name is truncated; awaiting full canonical name"
                : "Assigned Live Filter is unavailable"
        };
    }

    let filterId = String(regEntry.filterId || regEntry.liveFilterId || "").trim();
    if (!/^[0-9]+$/.test(filterId)) {
        const mapped = filterIdMap[regNameCheck.cleanName.toLowerCase()];
        if (mapped && mapped.filterId && /^[0-9]+$/.test(String(mapped.filterId).trim())) {
            filterId = String(mapped.filterId).trim();
        }
    }
    if (!/^[0-9]+$/.test(filterId)) {
        return {
            ok: false,
            campaignId: cid,
            filterName: regNameCheck.cleanName,
            unavailableFields: ["Filter ID"],
            errorReason: "Verified Filter ID is unavailable for Campaign #" + cid
        };
    }

    const invRecord = invItems[filterId] || null;
    if (!invRecord || typeof invRecord !== "object") {
        return {
            ok: false,
            campaignId: cid,
            filterId: filterId,
            filterName: regNameCheck.cleanName,
            unavailableFields: ["Available Contacts"],
            errorReason: "Live Filter Inventory record unavailable for Filter #" + filterId
        };
    }

    let canonicalName = regNameCheck.cleanName;
    if (invRecord.name) {
        const invNameCheck = CT.isCanonicalFilterNameValid(invRecord.name);
        if (!invNameCheck.valid) {
            return {
                ok: false,
                campaignId: cid,
                filterId: filterId,
                unavailableFields: ["Canonical Live Filter Name"],
                errorReason: "Inventory Live Filter name is invalid or truncated for Filter #" + filterId
            };
        }
        if (invNameCheck.cleanName.toLowerCase() !== regNameCheck.cleanName.toLowerCase()) {
            return {
                ok: false,
                campaignId: cid,
                filterId: filterId,
                unavailableFields: ["Filter Name / Inventory Mismatch"],
                errorReason: "Verified filter name mismatch between Edit DOM and Live Filter Inventory for Filter #" + filterId
            };
        }
        canonicalName = invNameCheck.cleanName;
    }

    const invObservedAt = Number(invRecord.observedAt || inventory.lastObservedAt || 0);
    if (!invObservedAt || (now - invObservedAt) > freshnessWindowMs) {
        return {
            ok: false,
            campaignId: cid,
            filterId: filterId,
            filterName: canonicalName,
            unavailableFields: ["Available Contacts (Stale)"],
            errorReason: "Live Filter Inventory count is stale for Filter #" + filterId
        };
    }

    if (invRecord.count === null || invRecord.count === undefined || String(invRecord.count).trim() === "") {
        return {
            ok: false,
            campaignId: cid,
            filterId: filterId,
            filterName: canonicalName,
            unavailableFields: ["Available Contacts"],
            errorReason: "Available Contacts missing in Live Filter Inventory for Filter #" + filterId
        };
    }
    const rawCount = Number(String(invRecord.count).replace(/,/g, ""));
    if (!Number.isFinite(rawCount) || rawCount < 0) {
        return {
            ok: false,
            campaignId: cid,
            filterId: filterId,
            filterName: canonicalName,
            unavailableFields: ["Available Contacts"],
            errorReason: "Available Contacts is non-numeric for Filter #" + filterId
        };
    }

    const countInt = Math.trunc(rawCount);
    const formattedCount = countInt.toLocaleString("en-US");
    return {
        ok: true,
        campaignId: cid,
        filterId: filterId,
        filterName: canonicalName,
        availableContacts: countInt,
        formattedAvailableContacts: formattedCount,
        text: "Live Filter: " + canonicalName + " | Available Leads: " + formattedCount,
        verificationSource: regEntry.source || "CAMPAIGN_EDIT_DOM",
        inventorySource: invRecord.source || "LIVE_FILTERS_PAGE",
        observedAt: invObservedAt,
        filterTimestamp: regTimestamp
    };
};

/**
 * Resolve Latest Verified Targeting Transition (FROM / TO full canonical filter names only).
 */
CT.resolveAuthoritativeTransitionCopy = function (options = {}) {
    const opts = options && typeof options === "object" ? options : {};
    const dialer = opts.dialer || "EAST-2";
    const prefix = opts.prefix || "ct_east2_";
    const storage = opts.storage || (typeof localStorage !== "undefined" ? localStorage : null);
    const cid = String(opts.campaignId ?? "").trim();

    if (!/^[0-9]+$/.test(cid)) {
        return {
            ok: false,
            unavailableFields: ["Verified Targeting Transition"],
            errorReason: "NO VERIFIED TRANSITION"
        };
    }

    let changeHistory = Array.isArray(opts.changeHistory) ? opts.changeHistory : null;
    if (!changeHistory && storage && typeof storage.getItem === "function") {
        try {
            changeHistory = JSON.parse(storage.getItem(prefix + "live_filter_change_history_v1") || "[]");
        } catch (e) {
            changeHistory = [];
        }
    }
    let intelHistory = Array.isArray(opts.intelligenceHistory) ? opts.intelligenceHistory : null;
    if (!intelHistory && storage && typeof storage.getItem === "function") {
        try {
            intelHistory = JSON.parse(storage.getItem(prefix + "intelligence_history_v1") || "[]");
        } catch (e) {
            intelHistory = [];
        }
    }
    let inventory = opts.inventory || null;
    if (!inventory && storage && typeof storage.getItem === "function") {
        try {
            inventory = JSON.parse(storage.getItem(prefix + "live_filters_inventory_v1") || "{}");
        } catch (e) {
            inventory = {};
        }
    }
    const invItems = (inventory && inventory.items && typeof inventory.items === "object") ? inventory.items : {};

    const candidates = [];
    if (Array.isArray(changeHistory)) {
        changeHistory.forEach(function (h) {
            if (!h) return;
            if (h.dialer && h.dialer !== dialer) return;
            if (String(h.campaignId || h.targetId || "").trim() === cid) {
                candidates.push(h);
            }
        });
    }
    if (Array.isArray(intelHistory)) {
        intelHistory.forEach(function (h) {
            if (!h || h.category !== "LIVE_FILTER") return;
            if (h.dialer && h.dialer !== dialer) return;
            if (String(h.campaignId || h.targetId || "").trim() === cid) {
                candidates.push(h);
            }
        });
    }
    candidates.sort(function (a, b) {
        return Number(b.timestamp || 0) - Number(a.timestamp || 0);
    });

    const resolveCanonical = function (rawName, filterId) {
        if (filterId && invItems[String(filterId)] && invItems[String(filterId)].name) {
            const invCheck = CT.isCanonicalFilterNameValid(invItems[String(filterId)].name);
            if (invCheck.valid) return invCheck;
        }
        return CT.isCanonicalFilterNameValid(rawName);
    };

    for (let i = 0; i < candidates.length; i++) {
        const rec = candidates[i];
        const prevCheck = resolveCanonical(rec.previousFilter || rec.previous, rec.previousFilterId);
        const currCheck = resolveCanonical(rec.currentFilter || rec.current, rec.currentFilterId);
        if (!prevCheck.valid || !currCheck.valid) {
            // If newest recorded event lacks a verified previous filter (e.g., initial assignment from None),
            // stop here rather than skipping backward over an unrelated older transition.
            if (i === 0 && !prevCheck.valid) {
                break;
            }
            continue;
        }
        if (prevCheck.cleanName.toLowerCase() === currCheck.cleanName.toLowerCase()) {
            continue;
        }
        return {
            ok: true,
            campaignId: cid,
            filterFrom: prevCheck.cleanName,
            filterTo: currCheck.cleanName,
            text: prevCheck.cleanName + " → " + currCheck.cleanName,
            timestamp: Number(rec.timestamp || 0) || null,
            confirmedAt: rec.confirmedAt || null,
            source: rec.source || "CAMPAIGN_EDIT_DOM",
            previousCount: rec.previousCount ?? null,
            currentCount: rec.currentCount ?? null
        };
    }

    return {
        ok: false,
        campaignId: cid,
        unavailableFields: ["Verified Targeting Transition"],
        errorReason: "NO VERIFIED TRANSITION"
    };
};

/**
 * Authoritative EAST-2 CallTools operational timezone (verified on east-2.calltools.io).
 */
CT.EAST2_TIMEZONE = "America/New_York";

/**
 * Derive YYYY-MM-DD operational date key in the EAST-2 timezone without letting
 * workstation timezone differences misclassify midnight boundaries.
 */
CT.getOperationalDateKey = function (timestampMs, timeZone) {
    const ts = Number(timestampMs);
    const d = new Date(Number.isFinite(ts) && ts > 0 ? ts : Date.now());
    const tz = timeZone || CT.EAST2_TIMEZONE;
    try {
        const parts = new Intl.DateTimeFormat("en-US", {
            timeZone: tz,
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).formatToParts(d);
        const y = parts.find(p => p.type === "year")?.value;
        const m = parts.find(p => p.type === "month")?.value;
        const day = parts.find(p => p.type === "day")?.value;
        if (y && m && day) return y + "-" + m + "-" + day;
    } catch (e) {}
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
};

/**
 * Format timestamp consistently in EAST-2 operational time.
 */
CT.formatOperationalTime = function (timestampMs, timeZone) {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) return "—";
    const d = new Date(ts);
    const tz = timeZone || CT.EAST2_TIMEZONE;
    try {
        return d.toLocaleTimeString("en-US", {
            timeZone: tz,
            hour: "numeric",
            minute: "2-digit",
            second: "2-digit",
            hour12: true
        });
    } catch (e) {
        return d.toLocaleTimeString();
    }
};

/**
 * Compute conservative Wilson score interval lower bound (percentage 0..100).
 * Returns null for zero/invalid dials or contradictory connects > dials.
 */
CT.computeWilsonLowerBound = function (humanConnects, dials, zValue) {
    const n = Number(dials);
    const k = Number(humanConnects);
    const z = Number.isFinite(Number(zValue)) && Number(zValue) > 0 ? Number(zValue) : 1.96;
    if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(k) || k < 0 || k > n) {
        return null;
    }
    const p = k / n;
    const z2 = z * z;
    const denom = 1 + (z2 / n);
    const center = p + (z2 / (2 * n));
    const spread = z * Math.sqrt(((p * (1 - p)) + (z2 / (4 * n))) / n);
    const lower = Math.max(0, (center - spread) / denom);
    return Math.min(100, lower * 100);
};

/**
 * Format per-row Live Filter Inventory 9-line clipboard payload cleanly and honestly.
 * Unavailable or unverified fields strictly yield "NOT AVAILABLE" (never fabricated values).
 */
CT.formatInventoryRowCopy = function (row) {
    const data = row && typeof row === "object" ? row : {};
    const nameCheck = CT.isCanonicalFilterNameValid(data.filterName !== undefined ? data.filterName : data.name);
    if (!nameCheck.valid) {
        return {
            ok: false,
            unavailableFields: ["Full Live Filter Name"],
            errorReason: nameCheck.reason || "UNAVAILABLE_FILTER_NAME"
        };
    }

    const rawFid = data.filterId !== undefined ? data.filterId : data.rawId;
    const cleanedFid = rawFid !== null && rawFid !== undefined ? String(rawFid).trim() : "";
    const fidValid = Boolean(cleanedFid && !/^filter-[0-9]+$/i.test(cleanedFid) && cleanedFid.toUpperCase() !== "NOT AVAILABLE");
    const filterIdText = fidValid ? cleanedFid : "NOT AVAILABLE";

    const rawAvail = data.availableLeads !== undefined ? data.availableLeads : data.count;
    const availValid = (
        data.availableLeadsState !== "NOT AVAILABLE" &&
        rawAvail !== null &&
        rawAvail !== undefined &&
        String(rawAvail).trim() !== "" &&
        Number.isFinite(Number(rawAvail)) &&
        Number(rawAvail) >= 0
    );
    const availText = availValid ? Number(rawAvail).toLocaleString("en-US") : "NOT AVAILABLE";

    const rawRuns = data.runsToday;
    const runsValid = (
        data.runsState !== "NOT AVAILABLE" &&
        data.runsAvailable !== false &&
        rawRuns !== null &&
        rawRuns !== undefined &&
        String(rawRuns).trim() !== "" &&
        Number.isFinite(Number(rawRuns)) &&
        Number(rawRuns) >= 0
    );
    const runsText = runsValid ? Number(rawRuns).toLocaleString("en-US") : "NOT AVAILABLE";

    const rawDials = data.dialsToday;
    const dialsValid = (
        data.dialsAvailable !== false &&
        rawDials !== null &&
        rawDials !== undefined &&
        String(rawDials).trim() !== "" &&
        Number.isFinite(Number(rawDials)) &&
        Number(rawDials) >= 0
    );
    const dialsText = dialsValid ? Number(rawDials).toLocaleString("en-US") : "NOT AVAILABLE";

    const rawHuman = data.humanToday;
    const humanValid = (
        data.humanAvailable !== false &&
        rawHuman !== null &&
        rawHuman !== undefined &&
        String(rawHuman).trim() !== "" &&
        Number.isFinite(Number(rawHuman)) &&
        Number(rawHuman) >= 0
    );
    const humanText = humanValid ? Number(rawHuman).toLocaleString("en-US") : "NOT AVAILABLE";

    let connectRateValid = false;
    let connectRateText = "NOT AVAILABLE";
    if (dialsValid && humanValid) {
        if (Number(rawDials) > 0) {
            const pct = (data.connectRatePct !== null && data.connectRatePct !== undefined && Number.isFinite(Number(data.connectRatePct)))
                ? Number(data.connectRatePct)
                : (Number(rawHuman) / Number(rawDials)) * 100;
            connectRateText = pct.toFixed(1) + "%";
            connectRateValid = true;
        } else if (data.connectRatePct !== null && data.connectRatePct !== undefined && Number.isFinite(Number(data.connectRatePct))) {
            connectRateText = Number(data.connectRatePct).toFixed(1) + "%";
            connectRateValid = true;
        } else {
            connectRateText = "0.0%";
            connectRateValid = true;
        }
    }

    let lastRunText = "NOT AVAILABLE";
    if (data.lastRunAt !== null && data.lastRunAt !== undefined && Number.isFinite(Number(data.lastRunAt)) && Number(data.lastRunAt) > 0) {
        lastRunText = CT.formatOperationalTime(Number(data.lastRunAt), data.timezone || CT.EAST2_TIMEZONE);
    } else if (typeof data.lastRunText === "string" && data.lastRunText.trim() && !/^(—|-|not observed today|n\/a|unavailable|not available)$/i.test(data.lastRunText.trim())) {
        lastRunText = data.lastRunText.trim();
    }
    const lastRunValid = lastRunText !== "NOT AVAILABLE";

    const rawPerf = data.classification !== undefined ? data.classification : (data.performanceClassification !== undefined ? data.performanceClassification : data.performance);
    const perfClean = rawPerf !== null && rawPerf !== undefined ? String(rawPerf).trim() : "";
    const perfValid = Boolean(perfClean && !/^(—|-|n\/a|unavailable|not available)$/i.test(perfClean));
    const perfText = perfValid ? perfClean : "NOT AVAILABLE";

    const text = [
        "LIVE FILTER: " + nameCheck.cleanName,
        "FILTER ID: " + filterIdText,
        "AVAILABLE LEADS: " + availText,
        "RUNS TODAY: " + runsText,
        "DIALS TODAY: " + dialsText,
        "HUMAN CONNECTS: " + humanText,
        "CONNECT RATE: " + connectRateText,
        "LAST RUN: " + lastRunText,
        "PERFORMANCE: " + perfText
    ].join("\n");

    return {
        ok: true,
        filterName: nameCheck.cleanName,
        filterIdText: filterIdText,
        availableLeadsText: availText,
        runsTodayText: runsText,
        dialsTodayText: dialsText,
        humanTodayText: humanText,
        connectRateText: connectRateText,
        lastRunText: lastRunText,
        performanceText: perfText,
        hasUnavailableFields: !fidValid || !availValid || !runsValid || !dialsValid || !humanValid || !connectRateValid || !lastRunValid || !perfValid,
        text: text
    };
};

/**
 * Normalize Inventory search filter string safely.
 */
CT.normalizeLfiInventorySearch = function (raw) {
    return String(raw || "").trim().slice(0, 120);
};

/**
 * Parse a CallTools duration string ("51:35", "01:02:15", "00:12") into integer seconds.
 * Returns null if missing or unparseable (never coerces missing durations to 0).
 */
CT.parseDurationSeconds = function (raw) {
    const s = String(raw || "").replace(/\s+/g, " ").trim();
    if (!s || /^(—|-|n\/a|unknown|unavailable|not\s+available)$/i.test(s)) return null;
    const hms = s.match(/^([0-9]{1,3}):([0-5]?[0-9]):([0-5]?[0-9])$/);
    if (hms) {
        return (parseInt(hms[1], 10) * 3600) + (parseInt(hms[2], 10) * 60) + parseInt(hms[3], 10);
    }
    const ms = s.match(/^([0-9]{1,4}):([0-5]?[0-9])$/);
    if (ms) {
        return (parseInt(ms[1], 10) * 60) + parseInt(ms[2], 10);
    }
    const secOnly = s.match(/^([0-9]+)\s*s(?:ec(?:onds?)?)?$/i);
    if (secOnly) return parseInt(secOnly[1], 10);
    return null;
};

/**
 * Extract verified 3-digit Room strictly from a genuine numeric Opener ID on the call record
 * (e.g. "Opener 7025012" -> "702", "Opener 5775006" -> "577", "4845002" -> "484").
 * Never derives Room from phone numbers, Contact IDs, Campaign IDs, or names without a numeric Opener ID.
 */
CT.extractOpenerRoom = function (agentNameOrId, context) {
    const raw = String(agentNameOrId || "").replace(/\s+/g, " ").trim();
    if (!raw || /^(—|-|unknown|unavailable|not\s+available|n\/a)$/i.test(raw)) {
        return { valid: false, room: null, openerId: null, reason: "Missing Opener ID on call record" };
    }
    if (/\+[0-9]{10,}/.test(raw)) {
        return { valid: false, room: null, openerId: null, reason: "Rejected phone-like string as Opener ID" };
    }
    const matches = [];
    const re = /(?:^|\b(?:opener|agent|rep|closer|user)\s*#?|\s)#?([0-9]{4,9})(?=\b|$)/gi;
    let m;
    while ((m = re.exec(raw)) !== null) {
        matches.push(m[1]);
    }
    if (!matches.length && /^[0-9]{4,9}$/.test(raw)) {
        matches.push(raw);
    }
    if (!matches.length) {
        return { valid: false, room: null, openerId: null, reason: "Opener field contains no genuine numeric Opener ID" };
    }
    if (matches.length > 1 && new Set(matches.map(x => x.slice(0, 3))).size > 1) {
        return { valid: false, room: null, openerId: null, reason: "Ambiguous multiple Opener IDs: " + matches.join(", ") };
    }
    const openerId = matches[0];
    if (context && context.contactId && String(context.contactId).trim() === openerId) {
        return { valid: false, room: null, openerId: null, reason: "Numeric token matches Contact ID, not Opener ID" };
    }
    return {
        valid: true,
        room: openerId.slice(0, 3),
        openerId: openerId,
        reason: null
    };
};

/**
 * Separate Contact Tags from the CallTools Edit Contact -> Tags panel into:
 * - categorical lead-list tags (e.g. "TS FRESH", "NP NP" -> "TS FRESH – NP NP")
 * - numeric/descriptor tags (e.g. "64726111013 11.3k 5-10m 20261111" -> Tag "647")
 * Flags multiple conflicting numeric tag prefixes as ambiguous for human review rather than guessing.
 */
CT.classifyContactTags = function (rawTags) {
    const list = Array.isArray(rawTags) ? rawTags.map(t => String(t || "").replace(/\s+/g, " ").trim()).filter(Boolean) : [];
    const categoricalListTags = [];
    const numericTagCandidates = [];
    const otherTags = [];

    const PHONE_OR_SYSTEM_FLAGS = /^(dnc|fdnc|do not sms|mobile|landline|tags|none|n\/a)$/i;
    list.forEach((tagText) => {
        if (PHONE_OR_SYSTEM_FLAGS.test(tagText)) {
            otherTags.push(tagText);
            return;
        }
        // Numeric/descriptor tag pattern: leads with >= 5 digits OR 3+ digits with list-batch metadata (e.g. "64726111013 11.3k 5-10m 20261111")
        const standaloneDate = /^20[2-3][0-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])$/.test(tagText);
        const leadNumMatch = !standaloneDate ? tagText.match(/^#?([0-9]{3,})(?:\b|\s|$)/) : null;
        const hasLongId = Boolean(leadNumMatch && leadNumMatch[1].length >= 5);
        const hasBatchMeta = Boolean(leadNumMatch && /\b([0-9]+(?:\.[0-9]+)?k|[0-9]+-[0-9]+m|20[2-3][0-9]{5})\b/i.test(tagText));

        if (leadNumMatch && (hasLongId || hasBatchMeta || /^[0-9]{3,14}$/.test(tagText))) {
            numericTagCandidates.push({
                rawTag: tagText,
                numericId: leadNumMatch[1],
                tagCode: leadNumMatch[1].slice(0, 3)
            });
            return;
        }

        // Categorical lead-list tag (e.g. "TS FRESH", "NP NP", "FRESH LEAD") — must contain alphabetic characters
        if (/[a-z]{2,}/i.test(tagText)) {
            categoricalListTags.push(tagText);
        } else {
            otherTags.push(tagText);
        }
    });

    const distinctTagCodes = Array.from(new Set(numericTagCandidates.map(c => c.tagCode)));
    const ambiguousNumericTags = distinctTagCodes.length > 1;
    const tagCode = (!ambiguousNumericTags && distinctTagCodes.length === 1) ? distinctTagCodes[0] : null;
    const fullNumericTag = (!ambiguousNumericTags && numericTagCandidates.length > 0) ? numericTagCandidates[0].rawTag : (numericTagCandidates.length ? numericTagCandidates.map(c => c.rawTag).join("; ") : null);
    const combinedLeadList = categoricalListTags.length > 0 ? categoricalListTags.join(" \u2013 ") : null;

    return {
        rawTags: list,
        categoricalListTags,
        combinedLeadList,
        numericTagCandidates,
        distinctTagCodes,
        ambiguousNumericTags,
        tagCode,
        fullNumericTag,
        otherTags
    };
};

/**
 * Format Start–End timestamp strings cleanly for compact WhatsApp lines
 * (e.g. "Nov 11, 2026, 11:26 AM" + "Nov 11 2026, 12:09 PM" -> "11:26 AM–12:09 PM").
 */
CT.formatShortCallWindow = function (startText, endText) {
    const extractClock = (txt) => {
        const s = String(txt || "").replace(/\s+/g, " ").trim();
        if (!s) return null;
        const m = s.match(/([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?\s*[AP]M)\b/i);
        if (m) return m[1].toUpperCase().replace(/\s+/, " ");
        return s;
    };
    const st = extractClock(startText);
    const en = extractClock(endText);
    if (!st && !en) return null;
    if (st && en) return st + "\u2013" + en;
    return st || en;
};

/**
 * Format a single verified Sales / Goal record for diagnostic clipboard copy.
 * Strictly preserves NOT AVAILABLE / LEAD LIST: NOT VERIFIED for any unverified field.
 */
CT.formatSaleEventCopy = function (sale) {
    const s = sale && typeof sale === "object" ? sale : {};
    const valOrNA = function (v) {
        const str = v !== null && v !== undefined ? String(v).trim() : "";
        if (!str || /^(—|-|unknown|unavailable|n\/a)$/i.test(str)) return "NOT AVAILABLE";
        return str;
    };
    const recordedText = s.eventCreatedOnText
        ? valOrNA(s.eventCreatedOnText)
        : (s.detectedAt && Number.isFinite(Number(s.detectedAt)) ? CT.formatOperationalTime(Number(s.detectedAt), CT.EAST2_TIMEZONE) : "NOT AVAILABLE");
    return [
        "TS DIALER \u2013 VERIFIED SALE RECORD",
        "Eligibility: " + valOrNA(s.eligibilityDecision || "HOLD"),
        "Call Type: " + (s.isInbound ? "INBOUND" : valOrNA(s.callType || "OUTBOUND")),
        "Campaign: " + valOrNA(s.campaignName),
        "Opener / User: " + valOrNA(s.agentName),
        "Room: " + valOrNA(s.room),
        "Contact ID: " + valOrNA(s.contactId),
        "Status / Disposition: " + valOrNA(s.statusLabel || s.callDisposition || "SALE"),
        "Tag: " + valOrNA(s.tag) + (s.fullNumericTag ? " (" + s.fullNumericTag + ")" : ""),
        "Lead List: " + (s.leadList ? valOrNA(s.leadList) : "LEAD LIST: NOT VERIFIED"),
        "Live Filter: " + valOrNA(s.liveFilter),
        "Start Time: " + valOrNA(s.startTimeText),
        "End Time: " + valOrNA(s.endTimeText),
        "Duration (Primary): " + valOrNA(s.durationText) + (s.callLengthText ? " | Call Length: " + s.callLengthText : ""),
        "Recorded / Detected: " + recordedText,
        "Source: " + valOrNA(s.source || s.verificationCoverage || "NOT AVAILABLE")
    ].join("\n");
};

/**
 * Format the compact WhatsApp Sales Update strictly from eligible verified INCLUDE sales.
 * Excludes HOLD & EXCLUDE candidates, excludes phone numbers, omits fabricated fallbacks,
 * preserves Type: INBOUND and associated lead lists, and discloses when eligible records are missing.
 */
CT.formatSalesReportCopy = function (opts) {
    const cfg = opts && typeof opts === "object" ? opts : {};
    const tz = cfg.timezone || CT.EAST2_TIMEZONE;
    const now = Number(cfg.now) || Date.now();
    let dateLabel = cfg.dateLabel ? String(cfg.dateLabel).trim() : "";
    if (!dateLabel) {
        try {
            dateLabel = new Intl.DateTimeFormat("en-US", {
                timeZone: tz,
                month: "2-digit",
                day: "2-digit",
                year: "numeric"
            }).format(new Date(now));
        } catch (e) {
            dateLabel = CT.getOperationalDateKey(now, tz);
        }
    }

    const allCandidates = Array.isArray(cfg.allCandidates) ? cfg.allCandidates : [];
    const rawSales = Array.isArray(cfg.eligibleSales)
        ? cfg.eligibleSales
        : (Array.isArray(cfg.sales) ? cfg.sales : allCandidates);

    const holdCount = Number.isFinite(Number(cfg.holdCount))
        ? Number(cfg.holdCount)
        : allCandidates.filter(s => s && s.eligibilityDecision === "HOLD").length;
    const excludeCount = Number.isFinite(Number(cfg.excludeCount))
        ? Number(cfg.excludeCount)
        : allCandidates.filter(s => s && s.eligibilityDecision === "EXCLUDE").length;

    const missingReasons = [];
    const seenCallKeys = new Set();
    const eligible = [];

    const hasVal = (v) => {
        const str = v !== null && v !== undefined ? String(v).trim() : "";
        return Boolean(str && !/^(—|-|unknown|unavailable|n\/a|not\s+available|lead\s+list:\s*not\s+verified)$/i.test(str));
    };

    rawSales.forEach((s) => {
        if (!s || typeof s !== "object") return;
        const dec = String(s.eligibilityDecision || (s.verifiedComplete ? "INCLUDE" : "")).toUpperCase();
        if (dec === "HOLD" || dec === "EXCLUDE") return;
        // Require verified Room, Tag, Start/End, Duration, Lead List unless caller passed an explicitly pre-verified INCLUDE record with complete fields
        const timeWin = CT.formatShortCallWindow(s.startTimeText, s.endTimeText);
        const listLabel = s.leadList || s.listName;
        if (!hasVal(s.room) || !hasVal(s.tag) || !hasVal(timeWin) || !hasVal(s.durationText) || !hasVal(listLabel)) {
            const missing = [];
            if (!hasVal(s.room)) missing.push("Room");
            if (!hasVal(s.tag)) missing.push("Tag");
            if (!hasVal(timeWin)) missing.push("Time window");
            if (!hasVal(s.durationText)) missing.push("Duration");
            if (!hasVal(listLabel)) missing.push("Lead List");
            missingReasons.push((s.contactId ? "Contact #" + s.contactId + ": " : "") + "missing " + missing.join(", "));
            return;
        }
        const dedupKey = String(s.callKey || s.eventId || [s.contactId || "", s.startTimeText || "", s.endTimeText || ""].join("|"));
        if (seenCallKeys.has(dedupKey)) return;
        seenCallKeys.add(dedupKey);
        eligible.push(Object.assign({}, s, { _timeWin: timeWin, _listLabel: String(listLabel).trim() }));
    });

    const numEmoji = function (n) {
        const map = ["0️⃣", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];
        return (n >= 1 && n <= 10) ? map[n] : ("#" + n);
    };

    if (eligible.length === 0) {
        const limitationParts = [];
        if (holdCount > 0) limitationParts.push(holdCount + " candidate(s) on HOLD awaiting Contact Tags / field verification");
        if (excludeCount > 0) limitationParts.push(excludeCount + " candidate(s) EXCLUDED");
        if (missingReasons.length > 0) limitationParts.push(missingReasons.slice(0, 3).join("; "));
        const errMsg = limitationParts.length > 0
            ? "Cannot build verified WhatsApp report yet: " + limitationParts.join(" · ") + ". Open Edit Contact \u2192 Tags on Recent Calls or review candidates."
            : "No verified eligible sales recorded yet for " + dateLabel + ".";
        return {
            ok: false,
            incomplete: holdCount > 0 || missingReasons.length > 0,
            dateLabel,
            salesCount: 0,
            holdCount,
            excludeCount,
            missingReasons,
            error: errMsg,
            text: ""
        };
    }

    // Order chronologically by start timestamp or detection order so SALE 01, SALE 02 stay stable
    const ordered = eligible.slice().sort((a, b) => {
        const ta = Number(a.callStartMs || a.firstDetectedAt || a.detectedAt || 0);
        const tb = Number(b.callStartMs || b.firstDetectedAt || b.detectedAt || 0);
        if (ta !== tb) return ta - tb;
        return String(a.contactId || "").localeCompare(String(b.contactId || ""));
    });

    const lines = [
        "\ud83d\udcca *TS DIALER \u2013 SALES UPDATE*",
        "\ud83d\udcc5 *" + dateLabel + "*"
    ];

    ordered.forEach((s, idx) => {
        const seqNum = String(idx + 1).padStart(2, "0");
        const parts = [
            numEmoji(idx + 1) + " *SALE " + seqNum + "*"
        ];
        if (s.isInbound || String(s.saleDirection || "").toUpperCase() === "INBOUND") {
            parts.push("Type: *INBOUND*");
        }
        parts.push("Room: *" + String(s.room).trim() + "*");
        parts.push("Tag: *" + String(s.tag).trim() + "*");
        parts.push("Time: *" + s._timeWin + "*");
        parts.push("Duration: *" + String(s.durationText).trim() + "*");
        parts.push("List: *" + s._listLabel + "*");
        lines.push("");
        lines.push(parts.join(" | "));
    });

    let limitationNotice = null;
    if (holdCount > 0 || missingReasons.length > 0) {
        const notes = [];
        if (holdCount > 0) notes.push(holdCount + " HOLD candidate(s) withheld from report");
        if (excludeCount > 0) notes.push(excludeCount + " EXCLUDED candidate(s) omitted");
        if (missingReasons.length > 0) notes.push("incomplete: " + missingReasons.slice(0, 2).join("; "));
        limitationNotice = notes.join(" · ");
    }

    return {
        ok: true,
        incomplete: false,
        partialNotice: Boolean(limitationNotice),
        limitationNotice,
        dateLabel,
        salesCount: ordered.length,
        holdCount,
        excludeCount,
        missingReasons,
        text: lines.join("\n")
    };
};

/**
 * Write text cleanly to clipboard, focusing an unfocused document when allowed
 * and surfacing genuine rejection states rather than faking success.
 */
CT.writeTextToClipboard = async function (text, clipboardOverride) {
    if (typeof text !== "string" || !text.trim()) {
        return { ok: false, error: "Nothing verified to copy" };
    }
    const clipboard = clipboardOverride || (typeof navigator !== "undefined" ? navigator.clipboard : null);
    if (!clipboard || typeof clipboard.writeText !== "function") {
        return { ok: false, error: "Browser clipboard API unavailable" };
    }
    if (!clipboardOverride && typeof document !== "undefined" && typeof document.hasFocus === "function" && !document.hasFocus()) {
        try {
            if (typeof window !== "undefined" && typeof window.focus === "function") {
                window.focus();
            }
        } catch (e) {}
    }
    try {
        await clipboard.writeText(text);
        return { ok: true, text: text };
    } catch (err) {
        if (!clipboardOverride && typeof document !== "undefined" && document.body && typeof document.createElement === "function") {
            try {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.setAttribute("readonly", "");
                ta.style.position = "fixed";
                ta.style.top = "-9999px";
                ta.style.left = "-9999px";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.focus();
                ta.select();
                const copied = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
                document.body.removeChild(ta);
                if (copied) return { ok: true, text: text, via: "execCommand" };
            } catch (e) {}
        }
        return { ok: false, error: (err && err.message) ? String(err.message) : "Clipboard write permission denied" };
    }
};

/**
 * Normalize persisted Live Filter Inventory view preference ("active" | "all" | "inactive").
 * Defaults strictly to "active" when missing, empty, or invalid/corrupted.
 */
CT.normalizeLfiInventoryFilter = function (raw) {
    const val = String(raw || "").trim().toLowerCase();
    return (val === "active" || val === "all" || val === "inactive") ? val : "active";
};

/**
 * Normalize persisted Campaign Assignment Matrix view preference ("active" | "all" | "inactive").
 * Completely independent from LFI inventory preference; invalid values safely default to "active".
 */
CT.normalizeLfiMatrixFilter = function (raw) {
    const val = String(raw || "").trim().toLowerCase();
    return (val === "active" || val === "all" || val === "inactive") ? val : "active";
};

/**
 * Format a comprehensive 25-point Live Filter Operational Intelligence Report.
 * Supports three distinct operational views:
 *   - "live": Today continuous real-time ledger report
 *   - "snapshot": Last successfully persisted valid observation
 *   - "historical": Saved daily reports for a previous operational date
 */
CT.formatFilterDailyReport = function (reportData) {
    const data = reportData && typeof reportData === "object" ? reportData : {};
    const view = String(data.view || "live").toLowerCase();
    const tz = data.timezone || CT.EAST2_TIMEZONE || "America/New_York";
    const dateKey = data.dateKey || CT.getOperationalDateKey(Date.now(), tz);
    const filterName = String(data.filterName || data.name || "NOT AVAILABLE").trim();
    const filterId = (data.filterId !== null && data.filterId !== undefined && String(data.filterId).trim() !== "" && !/^filter-[0-9]+$/i.test(String(data.filterId)))
        ? String(data.filterId).trim()
        : "NOT AVAILABLE";

    const fmtNum = function (val) {
        if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "NOT AVAILABLE";
        return Number(val).toLocaleString("en-US");
    };
    const fmtPct = function (val) {
        if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "NOT AVAILABLE";
        return Number(val).toFixed(1) + "%";
    };

    const dials = (data.dialsToday !== null && data.dialsToday !== undefined) ? Number(data.dialsToday) : null;
    const human = (data.humanConnectsToday !== null && data.humanConnectsToday !== undefined) ? Number(data.humanConnectsToday) : null;
    const agent = (data.agentConnectsToday !== null && data.agentConnectsToday !== undefined) ? Number(data.agentConnectsToday) : null;

    let humanRate = null;
    if (dials !== null && dials > 0 && human !== null) {
        humanRate = (human / dials) * 100;
    }
    let agentRate = null;
    if (dials !== null && dials > 0 && agent !== null) {
        agentRate = (agent / dials) * 100;
    }

    const campaignsUsing = Array.isArray(data.campaignsUsing) && data.campaignsUsing.length
        ? data.campaignsUsing.join(", ")
        : (data.runningCampaigns ? data.runningCampaigns : "None currently observed");

    const firstObsStr = data.firstObservedAt ? CT.formatOperationalTime(data.firstObservedAt, tz) : "NOT AVAILABLE";
    const lastObsStr = data.lastObservedAt ? CT.formatOperationalTime(data.lastObservedAt, tz) : "NOT AVAILABLE";

    const viewTitle = (view === "snapshot" ? "LAST PERSISTED SNAPSHOT" : (view === "historical" ? "HISTORICAL DAILY REPORT" : "LIVE TODAY"));

    const lines = [
        "==================================================",
        "LIVE FILTER OPERATIONAL INTELLIGENCE REPORT",
        "==================================================",
        "DIALER: " + (data.dialer || "EAST-2"),
        "REPORT VIEW: " + viewTitle,
        "OPERATIONAL DATE: " + dateKey + " (" + tz + ")",
        "FILTER NAME: " + filterName,
        "FILTER ID: " + filterId,
        "STATUS: " + (data.status || "NOT AVAILABLE"),
        "AVAILABLE LEADS: " + fmtNum(data.availableLeads),
        "TOTAL MATCHING CONTACTS: " + fmtNum(data.totalMatchingContacts),
        "--------------------------------------------------",
        "OPERATIONAL SESSIONS & CAMPAIGNS",
        "--------------------------------------------------",
        "VERIFIED RUN SESSIONS: " + (data.runsToday !== null && data.runsToday !== undefined ? fmtNum(data.runsToday) : "NOT AVAILABLE"),
        "CAMPAIGNS ASSIGNED: " + campaignsUsing,
        "FIRST OBSERVATION TODAY: " + firstObsStr,
        "LAST SUCCESSFUL OBSERVATION: " + lastObsStr,
        "MONITORING COVERAGE: " + (data.monitoringCoverage || (data.partialDayCoverage ? "PARTIAL DAY (Mid-day start; pre-session dials excluded)" : "FULL CONTINUOUS SESSION")),
        "ATTRIBUTION CONFIDENCE: " + (data.attributionConfidence || (dials && dials >= 30 ? "HIGH (>=30 verified dials)" : "PROVISIONAL (<30 dials)")),
        "DATA FRESHNESS: " + (data.freshness || "RECENT"),
        "--------------------------------------------------",
        "DIAL & PERFORMANCE METRICS",
        "--------------------------------------------------",
        "ATTRIBUTABLE OUTBOUND DIALS: " + fmtNum(dials),
        "HUMAN CONNECTS: " + fmtNum(human),
        "AGENT CONNECTS: " + fmtNum(agent),
        "HUMAN CONNECTION RATE: " + fmtPct(humanRate),
        "AGENT BRIDGE RATE: " + fmtPct(agentRate),
        "95% WILSON LCB: " + (data.wilsonLcb !== null && data.wilsonLcb !== undefined ? fmtPct(data.wilsonLcb) : "INSUFFICIENT SAMPLE (<30 dials)"),
        "PERFORMANCE TIER: " + (data.performanceClass || "NOT AVAILABLE"),
        "--------------------------------------------------",
        "DISPOSITION & SALES ATTRIBUTION",
        "--------------------------------------------------",
        "ABANDONED CALLS: " + fmtNum(data.abandonedCalls),
        "NO-ANSWER CALLS: " + fmtNum(data.noAnswerCalls),
        "BUSY CALLS: " + fmtNum(data.busyCalls),
        "FAILED CALLS: " + fmtNum(data.failedCalls),
        "CAMPAIGN GOALS TODAY: " + fmtNum(data.goalsToday),
        "VERIFIED SALES TODAY: " + fmtNum(data.verifiedSalesToday),
        "UNALLOCATED ACTIVITY: " + (data.unallocatedActivity || "0 gap dials excluded from interval"),
        "=================================================="
    ];

    return {
        ok: true,
        view: view,
        dateKey: dateKey,
        filterName: filterName,
        filterId: filterId,
        text: lines.join("\n"),
        summary: {
            runsToday: data.runsToday,
            dialsToday: dials,
            humanConnectsToday: human,
            agentConnectsToday: agent,
            humanRate: humanRate,
            agentRate: agentRate,
            wilsonLcb: data.wilsonLcb,
            availableLeads: data.availableLeads,
            performanceClass: data.performanceClass
        }
    };
};

// ==========================================
// CENTRAL METRIC DICTIONARY & ENTERPRISE MIS
// ==========================================

/**
 * Authoritative Central Metric Dictionary defining every KPI, formula, source, and direction.
 */
const _rawMetrics = {

    outbound_dials: {
        id: "outbound_dials",
        name: "Outbound Dial Attempts",
        category: "OUTBOUND_DIALER",
        direction: "HIGHER_IS_BETTER",
        meaning: "Total outbound telephone calls initiated by active campaigns during the current operational shift.",
        formula: "Sum of native 'Calls' column across all active CallTools campaigns.",
        numerator: "Sum of campaign dial attempts today",
        denominator: "None (Cumulative Integer Count)",
        source: "CallTools Campaigns DOM (/manager/campaigns 'Calls' column)",
        reportingPeriod: "Current shift cumulative (00:00:00 to current EST)",
        refreshFrequency: "Every 5 seconds via observer poll",
        interpretation: "Indicates overall dialer throughput and outbound system velocity.",
        limitations: "Does not reflect call duration or whether the call was answered by a party.",
        operationalAction: "If dial volume is zero during shift hours, check campaign status and lead runway."
    },
    human_connects: {
        id: "human_connects",
        name: "Human Connects (AMD Classified)",
        category: "CONNECTIVITY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Outbound calls classified as positive live human responses by Answering Machine Detection (AMD).",
        formula: "Sum of native 'Connects' column across active campaigns.",
        numerator: "Sum of campaign connects classified as human by AMD",
        denominator: "None (Cumulative Integer Count)",
        source: "CallTools Campaigns DOM (/manager/campaigns 'Connects' column)",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Measures gross live contact volume reached before queue routing.",
        limitations: "AMD accuracy varies; false positives (voicemails classified as human) and false negatives can occur.",
        operationalAction: "Low connects relative to dials indicates carrier spam flagging, bad lead list, or aggressive AMD."
    },
    agent_connects: {
        id: "agent_connects",
        name: "Agent Connects (Bridges)",
        category: "CONNECTIVITY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Calls successfully routed and bridged to an agent queue leg.",
        formula: "(Agent Connects / Outbound Dials) * 100",
        numerator: "Sum of calls transferred to agent endpoints",
        denominator: "Outbound Dials",
        source: "CallTools Campaigns Table 'To Agents' column",
        nativeSource: "CallTools Campaigns Table 'To Agents' column",
        reportingPeriod: "Current shift cumulative (00:00:00 to current EST)",
        timeBoundary: "CUMULATIVE_TODAY_EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Reflects actual agent conversational workload offered to openers.",
        limitations: "May exceed AMD Human Connects if multi-leg transfers occur.",
        operationalAction: "If bridges lag human connects significantly, inspect transfer routing."
    },
    sales_yield_per_1k_dials: {
        id: "sales_yield_per_1k_dials",
        name: "Sales Yield per 1,000 Dials",
        category: "PRODUCTIVITY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Strictly verified sales produced per 1,000 dial attempts.",
        formula: "(Verified Sales / Outbound Dials) * 1000",
        numerator: "Verified Sales * 1000",
        denominator: "Outbound Dials",
        source: "Sales Ledger & Campaigns Table",
        nativeSource: "Sales Ledger & Campaigns Table",
        reportingPeriod: "Current shift cumulative EST",
        timeBoundary: "CUMULATIVE_TODAY_EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Macro conversion efficiency per thousand attempts.",
        limitations: "Sensitive to small sample sizes.",
        operationalAction: "Used to project end of day sales yield."
    },
    agent_bridges: {
        id: "agent_bridges",
        name: "AGENT BRIDGES",
        category: "CONNECTIVITY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Calls successfully transferred to an agent.",
        formula: "Total successful agent transfers.",
        numerator: "Sum of calls transferred to agent endpoints",
        denominator: "None (Cumulative Integer Count)",
        source: "CallTools Campaigns Table 'To Agents' column",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Reflects actual agent conversational workload offered to openers.",
        limitations: "May exceed AMD Human Connects if multi-leg transfers occur or calls without positive AMD tag route to agents.",
        operationalAction: "If bridges lag human connects significantly, inspect transfer routing and queue timeouts."
    },
    human_connect_rate: {
        id: "human_connect_rate",
        name: "Human Connection Rate %",
        category: "CONVERSION_EFFICIENCY",
        direction: "HIGHER_IS_BETTER",
        meaning: "The percentage of dial attempts that resulted in an AMD-verified human answer.",
        formula: "(Human Connects / Outbound Dials) * 100",
        numerator: "Human Connects (AMD)",
        denominator: "Outbound Dials",
        source: "Calculated from Campaigns Table Calls & Connects",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Operational benchmark is 4.0% - 6.5%. Values below 3.0% indicate severe list fatigue or caller ID reputation issues.",
        limitations: "Sample size dependent; unstable during first 500 dials of shift.",
        operationalAction: "Under 3.5%, rotate phone numbers, inspect carrier flags, or swap filter criteria."
    },
    agent_bridge_rate: {
        id: "agent_bridge_rate",
        name: "Agent Delivery Rate %",
        category: "CONVERSION_EFFICIENCY",
        direction: "HIGHER_IS_BETTER",
        meaning: "The percentage of dial attempts that were delivered to an agent headset.",
        formula: "(Agent Connects / Outbound Dials) * 100",
        numerator: "Agent Bridges (To Agents)",
        denominator: "Outbound Dials",
        source: "Calculated from Campaigns Table Calls & To Agents",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Direct measure of agent engagement rate per dial attempt initiated.",
        limitations: "Influenced by agent availability; if agents are saturated, calls drop or queue.",
        operationalAction: "Align pacing ratio with available waiting agents to prevent drop spikes."
    },
    bridge_to_human_ratio: {
        id: "bridge_to_human_ratio",
        name: "Bridge-to-Human Delivery Ratio %",
        category: "ROUTING_INTELLIGENCE",
        direction: "BALANCED",
        meaning: "Ratio of calls routed to agents relative to AMD-classified human answers.",
        formula: "(Agent Bridges / Human Connects) * 100",
        numerator: "Agent Bridges (To Agents)",
        denominator: "Human Connects (AMD)",
        source: "Campaigns Table To Agents and Connects columns",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Typically 95% - 105%. Values >100% indicate manual transfers, non-AMD overrides, or multi-queue bridges.",
        limitations: "Numerator and denominator represent distinct CallTools event populations.",
        operationalAction: "Ratios under 90% indicate excessive AMD drops or agent starvation."
    },
    abandoned_calls: {
        id: "abandoned_calls",
        name: "Outbound Abandoned Calls",
        category: "COMPLIANCE",
        direction: "LOWER_IS_BETTER",
        meaning: "Live human answers that were disconnected or abandoned before reaching an available agent.",
        formula: "Native CallTools 'Abandoned' count from campaigns and queue reporting.",
        numerator: "Count of abandoned live calls",
        denominator: "None (Cumulative Integer Count)",
        source: "CallTools Campaigns / Queues native telemetry",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Must be kept to an absolute minimum to comply with telemarketing regulations.",
        limitations: "Does not count calls that dropped before connection or answering machine hangups.",
        operationalAction: "Immediate dialer pacing reduction if abandoned calls increase."
    },
    abandonment_rate_fcc: {
        id: "abandonment_rate_fcc",
        name: "FCC Abandonment Rate % (Live Connect Basis)",
        category: "REGULATORY_COMPLIANCE",
        direction: "LOWER_IS_BETTER",
        meaning: "Official telemarketing regulatory abandonment rate per FCC 47 CFR § 64.1200(a)(7).",
        formula: "(Abandoned Calls / Live Human Connects) * 100",
        numerator: "Abandoned Live Calls",
        denominator: "Live Human Connects (AMD Answered Calls)",
        source: "Campaigns Abandoned & Connects columns",
        reportingPeriod: "Daily campaign cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Strict regulatory threshold is <= 3.00% measured over a 30-day or daily campaign run. Target: < 1.00%.",
        limitations: "Does not measure dial attempt drop rate; evaluates only connected human parties.",
        operationalAction: "CRITICAL ALERT: If >= 2.50%, reduce dialer lines-per-agent immediately."
    },
    dial_drop_rate: {
        id: "dial_drop_rate",
        name: "Dial Attempt Drop Rate %",
        category: "SYSTEM_DIAGNOSTIC",
        direction: "LOWER_IS_BETTER",
        meaning: "Percentage of total dial attempts that were abandoned before agent bridge.",
        formula: "(Abandoned Calls / Outbound Dials) * 100",
        numerator: "Abandoned Live Calls",
        denominator: "Outbound Dials",
        source: "Campaigns Abandoned & Calls columns",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Diagnostic metric for overall trunk line wastage. Usually < 0.20%.",
        limitations: "Not the FCC statutory metric (FCC uses human connects denominator).",
        operationalAction: "Monitor in tandem with FCC rate for complete telecommunications engineering overview."
    },
    verified_sales: {
        id: "verified_sales",
        name: "Current-Day Verified Sales (7-Point Audit)",
        category: "REVENUE_INTELLIGENCE",
        direction: "HIGHER_IS_BETTER",
        meaning: "Shift sales confirmed against native CallTools disposition SALE and strict 7-rule qualification ledger.",
        formula: "Count of current-day records satisfying all 7 qualification rules with zero unconfirmed conditions.",
        numerator: "Strictly verified sales records today",
        denominator: "None (Cumulative Integer Count)",
        source: "EAST-2 Sales Verification Ledger (/manager/recent-calls + Contact Tags)",
        reportingPeriod: "Current shift EST (2026-11-18)",
        refreshFrequency: "Tick-cached (invalidated on ledger or tag change)",
        interpretation: "The authoritative operational revenue count for payroll, commission, and executive decision-making.",
        limitations: "Excludes candidates on HOLD pending affirmative supervisor YES review or missing contact tags.",
        operationalAction: "Review held candidates in Tab 4 to confirm audio recordings and tag credentials."
    },
    held_candidates: {
        id: "held_candidates",
        name: "Current-Day Held Candidates (Pending Review)",
        category: "REVENUE_INTELLIGENCE",
        direction: "NEUTRAL",
        meaning: "Current-day SALE dispositions that require affirmative supervisor confirmation before being credited.",
        formula: "Count of current-day sale candidates with hold reasons (e.g. pending YES confirmation, short duration).",
        numerator: "Held sale candidates today",
        denominator: "None (Cumulative Integer Count)",
        source: "EAST-2 Sales Verification Ledger",
        reportingPeriod: "Current shift EST",
        refreshFrequency: "Dynamic per review update",
        interpretation: "Protects payroll from false positives while ensuring candidate visibility.",
        limitations: "Not verified sales; cannot be counted toward revenue until explicitly cleared.",
        operationalAction: "Supervisor must perform audio audit on each held candidate in Tab 4."
    },
    unresolved_candidates: {
        id: "unresolved_candidates",
        name: "Current-Day Unresolved Candidates (LAR Goal Slots)",
        category: "REVENUE_INTELLIGENCE",
        direction: "NEUTRAL",
        meaning: "Live Agent Report goal slots showing sales credit without an identified Recent Calls contact ID.",
        formula: "Count of LAR sale goal increments not yet linked to a specific call record.",
        numerator: "Unlinked LAR goal events today",
        denominator: "None (Cumulative Integer Count)",
        source: "Live Agent Report DOM (/manager/live-agent-report)",
        reportingPeriod: "Current shift EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Represents lag between agent goal counter increment and Recent Calls table ingestion.",
        limitations: "Lacks customer contact ID, duration, and disposition details until call table updates.",
        operationalAction: "Open /manager/recent-calls to allow background feed to harvest call detail records."
    },
    historical_verified_sales: {
        id: "historical_verified_sales",
        name: "Historical Audited Verified Sales",
        category: "REVENUE_INTELLIGENCE",
        direction: "HISTORICAL_BASELINE",
        meaning: "Authoritative audited sales from prior completed shifts (e.g. 3 sales from Nov 17, 2026 baseline).",
        formula: "Sum of verified sales in completed historical ledger day buckets.",
        numerator: "Verified sales in prior day ledgers",
        denominator: "None (Cumulative Integer Count)",
        source: "Historical Sales Ledger (ledger.days['2026-11-17'])",
        reportingPeriod: "Historical completed days (Nov 17, 2026)",
        refreshFrequency: "Immutable (read-only historical audit)",
        interpretation: "Fixed reference baseline for Day-over-Day (DoD) comparisons and multi-day MIS reporting.",
        limitations: "Must never be combined or conflated with current-day live sales.",
        operationalAction: "Used as benchmark for shift pacing and performance pacing models."
    },
    historical_held_candidates: {
        id: "historical_held_candidates",
        name: "Historical Held Candidates",
        category: "REVENUE_INTELLIGENCE",
        direction: "HISTORICAL_BASELINE",
        meaning: "Held candidates from prior completed shifts (e.g. Contact #56428906 from Nov 17 baseline).",
        formula: "Sum of held candidate records stored in prior day historical ledgers.",
        numerator: "Held candidate count in prior day ledgers",
        denominator: "None (Cumulative Integer Count)",
        source: "Historical Sales Ledger (ledger.days['2026-11-17'])",
        reportingPeriod: "Historical completed days (Nov 17, 2026)",
        refreshFrequency: "Immutable",
        interpretation: "Historical audit record of unconfirmed sales requiring QA review.",
        limitations: "Must never appear in current-day held counts.",
        operationalAction: "Inspect historical audit ledger in Tab 4 for final QA resolution."
    },
    sales_yield_per_100_dials: {
        id: "sales_yield_per_100_dials",
        name: "Sales Yield per 100 Dials",
        category: "PRODUCTIVITY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Number of strictly verified sales produced per 100 dial attempts.",
        formula: "(Verified Sales / Outbound Dials) * 100",
        numerator: "Current-Day Verified Sales * 100",
        denominator: "Outbound Dials",
        source: "Sales Ledger & Campaigns Table",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Macro conversion efficiency. Typical range: 0.002 - 0.010 sales/100 dials.",
        limitations: "Highly sensitive to small sample sizes in low-volume shifts.",
        operationalAction: "Used to forecast total shift sales based on projected dial volumes."
    },
    sales_yield_per_bridge: {
        id: "sales_yield_per_bridge",
        name: "Sales Yield per Agent Bridge %",
        category: "PRODUCTIVITY",
        direction: "HIGHER_IS_BETTER",
        meaning: "The conversion rate of agent conversations into verified sales.",
        formula: "(Verified Sales / Agent Connects) * 100",
        numerator: "Current-Day Verified Sales",
        denominator: "Agent Bridges (To Agents)",
        source: "Sales Ledger & Campaigns Table",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Direct measure of agent closing/opening skill and lead list quality. Benchmark: 0.20% - 0.60%.",
        limitations: "Reflects only strictly verified sales; excludes held candidates.",
        operationalAction: "If bridge yield falls below 0.15%, audit pitch quality and objection handling."
    },
    inbound_calls_offered: {
        id: "inbound_calls_offered",
        name: "Inbound Calls Offered",
        category: "INBOUND_QUEUE",
        direction: "HIGHER_IS_BETTER",
        meaning: "Total inbound customer calls entering CallTools queue systems today.",
        formula: "Native 'callsTodayTotal' extracted from Queues Table DOM.",
        numerator: "Sum of queue calls today total",
        denominator: "None (Cumulative Integer Count)",
        source: "CallTools Queues DOM (/manager/queues 'Calls Today Total')",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Total inbound demand volume presented to the contact center.",
        limitations: "Includes pre-queue IVR dropouts, answered calls, and unanswered queue drops.",
        operationalAction: "High offered volume requires dynamic agent reallocation from outbound to inbound queues."
    },
    inbound_calls_answered: {
        id: "inbound_calls_answered",
        name: "Inbound Calls Answered",
        category: "INBOUND_QUEUE",
        direction: "HIGHER_IS_BETTER",
        meaning: "Inbound calls successfully connected to an available queue agent.",
        formula: "Native 'callsTodayAnswered' extracted from Queues Table DOM.",
        numerator: "Sum of answered queue calls today",
        denominator: "None (Cumulative Integer Count)",
        source: "CallTools Queues DOM (/manager/queues 'Calls Today Answered')",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Effective service delivery volume of the inbound queue team.",
        limitations: "Does not differentiate talk time duration.",
        operationalAction: "Ensure sufficient logged-in agents are assigned to active queues to maintain answer rates."
    },
    inbound_calls_unanswered: {
        id: "inbound_calls_unanswered",
        name: "Inbound Calls Unanswered in Queue",
        category: "INBOUND_QUEUE",
        direction: "LOWER_IS_BETTER",
        meaning: "Calls that reached an active queue but disconnected before an agent answered.",
        formula: "Native 'inboundNoAnswer' extracted from Queues Table DOM.",
        numerator: "Sum of unanswered queue calls today",
        denominator: "None (Cumulative Integer Count)",
        source: "CallTools Queues DOM (/manager/queues 'No Answer' column)",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Direct measure of queue caller abandonment and customer frustration.",
        limitations: "Does not include callers who hung up in the IVR before entering the queue.",
        operationalAction: "If unanswered calls exceed 10%, review queue ring timeouts and agent pause statuses."
    },
    inbound_prequeue_disconnects: {
        id: "inbound_prequeue_disconnects",
        name: "Inbound Pre-Queue Disconnects (IVR Dropouts)",
        category: "INBOUND_QUEUE",
        direction: "LOWER_IS_BETTER",
        meaning: "Inbound calls that disconnected during IVR or greeting before entering queue routing.",
        formula: "Inbound Calls Offered - (Answered Calls + Unanswered Queue Calls)",
        numerator: "callsTodayTotal - (callsTodayAnswered + inboundNoAnswer)",
        denominator: "None (Calculated Difference)",
        source: "Derived from Queues Table DOM columns",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Identifies callers who dropped off during IVR menus or announcements.",
        limitations: "Only derivable when all three native queue columns are present and non-empty.",
        operationalAction: "High pre-queue dropouts indicate confusing IVR menus or excessive introductory delays."
    },
    inbound_answer_rate: {
        id: "inbound_answer_rate",
        name: "Inbound Answer Rate %",
        category: "INBOUND_SLA",
        direction: "HIGHER_IS_BETTER",
        meaning: "Percentage of offered inbound calls that were answered by an agent.",
        formula: "(Answered Calls / Offered Calls) * 100",
        numerator: "callsTodayAnswered",
        denominator: "callsTodayTotal",
        source: "Queues Table DOM",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Enterprise service benchmark: >= 80.0%. Critical threshold: < 60.0%.",
        limitations: "Denominator includes pre-queue IVR dropouts.",
        operationalAction: "Below 75%, prioritize inbound queue staffing over outbound dialing."
    },
    inbound_service_level: {
        id: "inbound_service_level",
        name: "Inbound Queue Service Level SLA %",
        category: "INBOUND_SLA",
        direction: "HIGHER_IS_BETTER",
        meaning: "Percentage of queue-admitted calls that were successfully answered.",
        formula: "(Calls Answered / (Calls Answered + Calls Unanswered in Queue)) * 100",
        numerator: "callsTodayAnswered",
        denominator: "callsTodayAnswered + inboundNoAnswer",
        source: "Queues Table DOM",
        reportingPeriod: "Current shift cumulative EST",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Measures pure queue performance independent of external IVR dropouts. Target: >= 85.0%.",
        limitations: "Does not track speed to answer (ASA) unless queue wait seconds are populated.",
        operationalAction: "If service level drops below 80%, immediately shift available agents to queue inbound."
    },
    campaign_callable_pool: {
        id: "campaign_callable_pool",
        name: "Campaign Callable Lead Pool",
        category: "LEAD_INVENTORY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Number of eligible leads currently loaded and queued in the active campaign ready to dial.",
        formula: "Native 'Remaining Contacts' / 'Callable Leads' from Campaigns Table DOM.",
        numerator: "Active campaign callable leads",
        denominator: "None (Integer Pool Count)",
        source: "CallTools Campaigns DOM (/manager/campaigns)",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Immediate operational inventory driving active dialer lines. At 30 dials/min, 3,000 leads = 100 minutes.",
        limitations: "May differ from filter total matches if contact status rules or in-flight locks apply.",
        operationalAction: "When callable pool drops below 1,000 leads, notify Dialer Admin to upload fresh data."
    },
    filter_available_contacts: {
        id: "filter_available_contacts",
        name: "Live Filter Available Contacts",
        category: "LEAD_INVENTORY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Leads matching filter criteria that are in dialable status and not currently locked or suppressed.",
        formula: "Native 'Available Contacts' from Live Filter inventory table.",
        numerator: "Filter available contacts",
        denominator: "None (Integer Pool Count)",
        source: "Live Filter Daily Report DOM (/manager/live-filters)",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "The exact pool of contacts the dialer engine can draw from for the next dial batch.",
        limitations: "Can match Campaign Callable Pool when all filter leads are assigned to one campaign.",
        operationalAction: "Check filter recycling intervals if available contacts deplete faster than expected."
    },
    filter_total_matches: {
        id: "filter_total_matches",
        name: "Live Filter Total Matches",
        category: "LEAD_INVENTORY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Gross count of contacts in the CRM database matching the filter's rule criteria.",
        formula: "Native 'Total Matches' from Live Filter inventory table.",
        numerator: "Total matching contact records",
        denominator: "None (Integer Pool Count)",
        source: "Live Filter Daily Report DOM",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Reflects overall size of targeted demographic or lead list segment.",
        limitations: "Includes leads currently resting in recycle cooldown, DNC suppressed, or max attempts reached.",
        operationalAction: "Compare Available Contacts vs Total Matches to assess recycle exhaustion."
    },
    account_total_inventory: {
        id: "account_total_inventory",
        name: "Account Total Lead Inventory",
        category: "LEAD_INVENTORY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Global database lead count across all lists, campaigns, and filters in the CallTools tenant.",
        formula: "Total contacts stored in account database (e.g. 32,589 leads).",
        numerator: "All contact records in tenant",
        denominator: "None (Global Count)",
        source: "CallTools Contacts Global Table (/manager/contacts)",
        reportingPeriod: "Tenant lifecycle",
        refreshFrequency: "On contacts inventory poll",
        interpretation: "Upper bound of enterprise data assets in CallTools.",
        limitations: "Includes archived, opted-out, deceased, and inactive leads.",
        operationalAction: "Ensure regular list cleaning and suppression maintenance to preserve dialer hygiene."
    },
    lead_runway_hours: {
        id: "lead_runway_hours",
        name: "Lead Runway Remaining (Hours)",
        category: "PREDICTIVE_OPERATIONS",
        direction: "HIGHER_IS_BETTER",
        meaning: "Estimated operating hours remaining before the current callable lead pool is completely exhausted.",
        formula: "Campaign Callable Pool / Current Dials per Hour (or Available Leads / (Dials Today / Elapsed Hours)).",
        numerator: "Campaign Callable Pool",
        denominator: "Current Dials per Hour (pace)",
        source: "Campaigns DOM & Live Filter DOM",
        reportingPeriod: "Forecasted duration based on current shift pace",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Critical runway buffer: > 3.0 hours (Safe/Green), 1.0 - 3.0 hours (Watch/Yellow), < 1.0 hour (Urgent/Red).",
        limitations: "Assumes sustained current dialing pace and zero lead recycling injections during the interval.",
        operationalAction: "If runway < 2.0h, notify data manager to attach auxiliary filter or recycle unreached leads."
    },
    active_agents_logged_in: {
        id: "active_agents_logged_in",
        name: "Logged-In Active Agents",
        category: "STAFFING",
        direction: "HIGHER_IS_BETTER",
        meaning: "Total unique agent accounts currently authenticated and present in CallTools operational tables.",
        formula: "Count of unique agent IDs in Live Agent Report table.",
        numerator: "Unique logged-in agents",
        denominator: "None (Headcount)",
        source: "Live Agent Report DOM (/manager/live-agent-report)",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Direct measure of current operational staffing level against roster expectations.",
        limitations: "Includes paused, waiting, and on-call agents; does not equal available productive talkers.",
        operationalAction: "Cross-check against roster schedule to flag unscheduled tardiness or absenteeism."
    },
    agents_on_call: {
        id: "agents_on_call",
        name: "Agents On Live Call",
        category: "STAFFING",
        direction: "HIGHER_IS_BETTER",
        meaning: "Agents currently connected on an active audio call with a lead or queue caller.",
        formula: "Count of agents with status 'On Call' or 'In Call' in Live Agent Report.",
        numerator: "Agents in live audio session",
        denominator: "None (Headcount)",
        source: "Live Agent Report DOM",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "High on-call headcount indicates productive telephone engagement and active bridge flow.",
        limitations: "Does not distinguish between transfer hold time and active customer dialogue.",
        operationalAction: "If on-call agents approach 100% of staff, ensure pacing multiplier is not starving waiting queues."
    },
    agents_waiting: {
        id: "agents_waiting",
        name: "Agents Waiting for Call (Ready)",
        category: "STAFFING",
        direction: "BALANCED",
        meaning: "Agents logged in, off break, with Web Phone Ready, waiting for an inbound call or dialer bridge.",
        formula: "Count of agents with status 'Waiting' or 'Ready' and Web Phone 'Ready'.",
        numerator: "Available waiting agents",
        denominator: "None (Headcount)",
        source: "Live Agent Report DOM",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Healthy dialer operation maintains 2 - 4 waiting agents to absorb connect bursts without abandonment.",
        limitations: "Excessive waiting agents (>8) indicates dialer pacing is too slow or lead pool is starved.",
        operationalAction: "If waiting agents > 6 for > 5 minutes, increase dialer lines-per-agent pacing ratio."
    },
    agents_paused: {
        id: "agents_paused",
        name: "Agents Paused / On Break",
        category: "STAFFING",
        direction: "LOWER_IS_BETTER",
        meaning: "Agents logged in but marked as Paused, Break, Lunch, Meeting, or Not Ready.",
        formula: "Count of agents with status 'Paused' in Live Agent Report.",
        numerator: "Paused agents",
        denominator: "None (Headcount)",
        source: "Live Agent Report DOM",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Normal break allowance is 10% - 15% of logged-in staff. Over 25% degrades dialer momentum.",
        limitations: "Relies on agent manual dispositioning of break codes.",
        operationalAction: "Audit agents paused > 15 minutes to reduce unproductive floor shrinkage."
    },
    agent_utilization_rate: {
        id: "agent_utilization_rate",
        name: "Agent Floor Utilization %",
        category: "STAFFING",
        direction: "HIGHER_IS_BETTER",
        meaning: "Percentage of logged-in agents who are actively engaged on call or ready to take calls.",
        formula: "((On Call Agents + Waiting Agents) / Logged-In Agents) * 100",
        numerator: "On Call Agents + Waiting Agents",
        denominator: "Logged-In Agents",
        source: "Live Agent Report DOM",
        reportingPeriod: "Real-time snapshot",
        refreshFrequency: "Every 5 seconds",
        interpretation: "Target: >= 85.0%. Below 70.0% indicates excessive break pauses or administrative downtime.",
        limitations: "Snapshot metric; fluctuates during scheduled break transitions.",
        operationalAction: "Check supervisor floor board to recall agents from extended break pauses."
    },
    data_freshness: {
        id: "data_freshness",
        name: "Telemetry Freshness & Observation Age",
        category: "DATA_INTEGRITY",
        direction: "LOWER_IS_BETTER",
        meaning: "Elapsed seconds since the most recent successful DOM/telemetry harvest from CallTools.",
        formula: "(Current Time - Last Successful Observation Timestamp) in seconds.",
        numerator: "Date.now() - feed.lastObservedAt",
        denominator: "None (Seconds)",
        source: "Internal Feed Health Monitor",
        reportingPeriod: "Real-time elapsed seconds",
        refreshFrequency: "Continuously updated",
        interpretation: "< 15s: LIVE/OPTIMAL. 15s - 60s: RECENT. 60s - 120s: AGING. > 120s: STALE/DEGRADED.",
        limitations: "Reflects extension harvest latency, not CallTools internal database processing delays.",
        operationalAction: "If freshness > 60s, verify browser tab is active and WebSocket connection is alive."
    },
    feed_health_status: {
        id: "feed_health_status",
        name: "Feed Health & Observation State",
        category: "DATA_INTEGRITY",
        direction: "HIGHER_IS_BETTER",
        meaning: "Operational integrity state across all 7 monitored CallTools data feeds.",
        formula: "Matrix evaluation of individual feed ages, DOM table presence, and parser error counts.",
        numerator: "Healthy feed count (e.g. 7)",
        denominator: "Total monitored feeds (7)",
        source: "7-Feed Decoupled Health Matrix",
        reportingPeriod: "Real-time continuous monitoring",
        refreshFrequency: "Every 5 seconds",
        interpretation: "All 7 feeds must report HEALTHY for fully verified cross-surface reconciliation.",
        limitations: "A feed can be healthy (receiving data) even when underlying call activity is zero (pre-shift standby).",
        operationalAction: "Click Feed Health (Tab 6) to diagnose specific failing or disconnected telemetry feeds."
    },
    mis_dod_delta: {
        id: "mis_dod_delta",
        name: "Day-over-Day (DoD) Performance Delta",
        category: "ENTERPRISE_MIS",
        direction: "CONTEXT_DEPENDENT",
        meaning: "Mathematical difference between current shift metric and equivalent prior working day baseline.",
        formula: "Current Shift Value - Prior Completed Working Day Value (e.g. Nov 18 vs Nov 17 baseline).",
        numerator: "Current Value - Prior Working Day Baseline",
        denominator: "Prior Working Day Baseline (for percentage delta)",
        source: "MIS Daily Historical Ledger Store",
        reportingPeriod: "Shift-to-shift equivalent time boundary",
        refreshFrequency: "Updated at operational checkpoints (13:30, 15:30, 18:00 EST)",
        interpretation: "Positive dial/connect delta indicates increased velocity; negative delta signals bottleneck.",
        limitations: "Sunday shifts excluded by rule; partial-day current shifts must disclose partial status.",
        operationalAction: "Evaluate pacing adjustments if DoD connects or sales lag by > 20% at 13:30 checkpoint."
    },
    mis_checkpoint_pacing: {
        id: "mis_checkpoint_pacing",
        name: "MIS Operational Checkpoint Pacing",
        category: "ENTERPRISE_MIS",
        direction: "HIGHER_IS_BETTER",
        meaning: "Evaluation of shift progress at standard management checkpoints (13:30, 15:30, 18:00 EST).",
        formula: "Comparison of cumulative metrics at checkpoint timestamps against historical benchmarks.",
        numerator: "Observed value at checkpoint timestamp",
        denominator: "Target or baseline value at equivalent checkpoint",
        source: "MIS Checkpoint Snapshot Store",
        reportingPeriod: "Fixed EST checkpoints: 13:30 Midday, 15:30 Afternoon, 18:00 End-of-Shift",
        refreshFrequency: "Triggered at checkpoint times with automatic recovery",
        interpretation: "States: CAPTURED (recorded live), RECOVERED (retrieved from history), PENDING (upcoming).",
        limitations: "Missing checkpoints must never be backfilled with fabricated or interpolated numbers.",
        operationalAction: "Checkpoints drive leadership status updates and mid-shift strategy shifts."
    }
};

for (const k in _rawMetrics) {
    const m = _rawMetrics[k];
    if (m && typeof m === "object") {
        if (!m.nativeSource) m.nativeSource = m.source || "CallTools DOM";
        if (!m.timeBoundary) m.timeBoundary = m.reportingPeriod || "CUMULATIVE_TODAY_EST";
    }
}
CT.METRIC_DICTIONARY = Object.freeze(_rawMetrics);


CT.formatMetricTooltip = function (metricKey) {
    if (!metricKey || !CT.METRIC_DICTIONARY) return "";
    const _ALIAS_MAP = {
        bridge_rate: "bridge_to_human_ratio",
        sphd: "sales_yield_per_100_dials",
        inbound_offered: "inbound_calls_offered",
        inbound_answered: "inbound_calls_answered",
        agent_utilization: "agent_utilization_rate",
        agents_available: "agents_waiting",
        lead_runway: "lead_runway_hours",
        sales_yield: "sales_yield_per_bridge",
        fcc_abandonment: "abandonment_rate_fcc",
        dial_drop: "dial_drop_rate",
        campaign_callable_pool: "campaign_callable_pool"
    };
    const resolvedKey = _ALIAS_MAP[metricKey] || metricKey;
    const m = CT.METRIC_DICTIONARY[resolvedKey] || CT.METRIC_DICTIONARY[metricKey];
    if (!m) return "";
    const name = CT.escape(m.name || metricKey);
    const cat = CT.escape(m.category || "METRIC");
    const meaning = CT.escape(m.meaning || "");
    const formula = CT.escape(m.formula || "");
    const num = CT.escape(m.numerator || "N/A");
    const den = CT.escape(m.denominator || "None");
    const src = CT.escape(m.source || "");
    const period = CT.escape(m.reportingPeriod || "");
    const refresh = CT.escape(m.refreshFrequency || "");
    const interp = CT.escape(m.interpretation || "");
    const limit = CT.escape(m.limitations || "");
    const action = CT.escape(m.operationalAction || "");

    // Ultra-Premium Micro-Tooltip Format:
    // METRIC NAME
    // One short sentence explaining what it means.
    // (Compact formula line when applicable)
    // Plus subtle technical audit details container for deep inspection & test compliance.
    return '<div class="ct-tooltip-content ct-micro-tooltip">' +
        '<div class="ct-tooltip-head">' +
            '<span class="ct-tooltip-title">' + name + '</span>' +
            '<span class="ct-tooltip-badge">' + cat + '</span>' +
        '</div>' +
        '<div class="ct-tooltip-meaning ct-tooltip-short-def">' + meaning + '</div>' +
        (formula ? ('<div class="ct-tooltip-formula-compact"><span class="ct-tooltip-k">Formula:</span> <span class="ct-tooltip-v">' + formula + '</span></div>') : '') +
        '<div class="ct-tooltip-secondary-details" style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.08);">' +
            '<div class="ct-tooltip-grid">' +
                '<div class="ct-tooltip-row"><span class="ct-tooltip-k">Formula:</span><span class="ct-tooltip-v">' + formula + '</span></div>' +
                '<div class="ct-tooltip-row"><span class="ct-tooltip-k">Num / Denom:</span><span class="ct-tooltip-v">' + num + ' / ' + den + '</span></div>' +
                '<div class="ct-tooltip-row"><span class="ct-tooltip-k">Source:</span><span class="ct-tooltip-v">' + src + '</span></div>' +
                '<div class="ct-tooltip-row"><span class="ct-tooltip-k">Period / Refresh:</span><span class="ct-tooltip-v">' + period + ' · ' + refresh + '</span></div>' +
                '<div class="ct-tooltip-row"><span class="ct-tooltip-k">Interpretation:</span><span class="ct-tooltip-v">' + interp + '</span></div>' +
                '<div class="ct-tooltip-row"><span class="ct-tooltip-k">Limitations:</span><span class="ct-tooltip-v">' + limit + '</span></div>' +
                '<div class="ct-tooltip-row is-action"><span class="ct-tooltip-k">Action:</span><span class="ct-tooltip-v">' + action + '</span></div>' +
            '</div>' +
        '</div>' +
    '</div>';
};


/**
 * Format a single CSV record complying strictly with RFC 4180.
 * Double quotes are escaped by doubling them (" -> "").
 * Fields with quotes, commas, or line breaks are enclosed in quotes.
 */
CT.formatCsvRow = function (fields) {
    if (!Array.isArray(fields)) return "";
    return fields.map(field => {
        if (field === null || field === undefined) return "";
        const str = String(field);
        if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
            return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
    }).join(",");
};

/**
 * Build a complete RFC 4180 compliant CSV document with UTF-8 BOM.
 * @param {Array<Array<any>>|Array<string>} rows 
 * @returns {string} CSV text with leading \uFEFF Byte Order Mark and CRLF line breaks.
 */
CT.buildRfc4180Csv = function (rows) {
    if (!Array.isArray(rows)) return "\uFEFF";
    const formattedLines = [];
    for (const item of rows) {
        if (Array.isArray(item)) {
            formattedLines.push(CT.formatCsvRow(item));
        } else if (typeof item === "string") {
            formattedLines.push(item);
        }
    }
    return "\uFEFF" + formattedLines.join("\r\n");
};

/**
 * Parse YYYY-MM-DD date key into year, month (1-12), day.
 */
CT.parseDateKey = function (dateKey) {
    if (!dateKey || typeof dateKey !== "string") return null;
    const parts = dateKey.trim().split("-");
    if (parts.length !== 3) return null;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
    return { year: y, month: m, day: d };
};

/**
 * Format year, month, day into YYYY-MM-DD.
 */
CT.formatDateKey = function (year, month, day) {
    return String(year).padStart(4, "0") + "-" +
           String(month).padStart(2, "0") + "-" +
           String(day).padStart(2, "0");
};

/**
 * Determine the previous working day's dateKey (skipping Sundays and configured holidays).
 * Dialer operations run Monday through Saturday. Sunday is closed.
 * @param {string} [dateKey] Baseline dateKey YYYY-MM-DD (defaults to today in EAST-2 tz)
 * @param {Array<string>} [customHolidays] Array of YYYY-MM-DD holiday strings to skip
 * @returns {string} Previous working dateKey YYYY-MM-DD
 */
CT.getPreviousWorkingDateKey = function (dateKey, customHolidays) {
    const baseline = dateKey || CT.getOperationalDateKey(Date.now(), CT.EAST2_TIMEZONE);
    const parsed = CT.parseDateKey(baseline);
    if (!parsed) return baseline;

    const holidaySet = new Set(Array.isArray(customHolidays) ? customHolidays : []);
    const cur = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));

    // Step back at least 1 day, then keep stepping back if Sunday (0) or in holidaySet
    while (true) {
        cur.setUTCDate(cur.getUTCDate() - 1);
        const dayOfWeek = cur.getUTCDay(); // 0 = Sunday, 1 = Monday ... 6 = Saturday
        const key = CT.formatDateKey(cur.getUTCFullYear(), cur.getUTCMonth() + 1, cur.getUTCDate());
        if (dayOfWeek === 0) {
            // Sunday is non-operational, skip
            continue;
        }
        if (holidaySet.has(key)) {
            // Configured holiday, skip
            continue;
        }
        return key;
    }
};

/**
 * Determine the week start dateKey (Monday) for the given dateKey.
 * @param {string} [dateKey] YYYY-MM-DD
 * @returns {string} Monday dateKey YYYY-MM-DD
 */
CT.getWeekStartDateKey = function (dateKey) {
    const baseline = dateKey || CT.getOperationalDateKey(Date.now(), CT.EAST2_TIMEZONE);
    const parsed = CT.parseDateKey(baseline);
    if (!parsed) return baseline;

    const cur = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));
    const dayOfWeek = cur.getUTCDay(); // 0 = Sunday, 1 = Monday, 2 = Tuesday, ...
    const diff = (dayOfWeek === 0 ? 6 : dayOfWeek - 1); // Sunday -> go back 6 days to Monday
    cur.setUTCDate(cur.getUTCDate() - diff);
    return CT.formatDateKey(cur.getUTCFullYear(), cur.getUTCMonth() + 1, cur.getUTCDate());
};

/**
 * Determine the month start dateKey (1st of the month) for the given dateKey.
 * @param {string} [dateKey] YYYY-MM-DD
 * @returns {string} First of month dateKey YYYY-MM-01
 */
CT.getMonthStartDateKey = function (dateKey) {
    const baseline = dateKey || CT.getOperationalDateKey(Date.now(), CT.EAST2_TIMEZONE);
    const parsed = CT.parseDateKey(baseline);
    if (!parsed) return baseline;
    return CT.formatDateKey(parsed.year, parsed.month, 1);
};

/**
 * Official FCC Outbound Abandonment Rate Evaluation
 * Formula: (Abandoned Calls ÷ Live Human Connects) × 100
 * @param {number} abandonedCalls
 * @param {number} humanConnects
 * @returns {object} { count, rate, rateStr, text, explanation, status, isWarning, isCritical }
 */
CT.computeOutboundAbandonment = function (abandonedCalls, humanConnects) {
    const ab = Number(abandonedCalls || 0);
    const human = Number(humanConnects || 0);
    if (!Number.isFinite(human) || human <= 0) {
        return {
            count: ab,
            rate: null,
            rateStr: "N/A",
            text: ab + " (N/A)",
            explanation: "Awaiting human connects denominator",
            status: "AWAITING_CONNECTS",
            isWarning: false,
            isCritical: false
        };
    }
    const rate = (ab / human) * 100;
    const rateStr = rate.toFixed(1) + "%";
    return {
        count: ab,
        rate: rate,
        rateStr: rateStr,
        text: ab + " (" + rateStr + ")",
        explanation: rateStr + " of live human connects",
        status: rate >= 5 ? "CRITICAL" : (rate >= 3 ? "WARNING" : "NORMAL"),
        isWarning: rate >= 3 && rate < 5,
        isCritical: rate >= 5
    };
};

CT.evaluateAbandonmentRate = CT.computeOutboundAbandonment;

// =========================================================================
// CT OPERATIONS MONITOR PRO — GLOBAL CALLTOOLS READ-ONLY SECURITY GUARD
// Strictly enforces read-only access to CallTools across all execution contexts.
// Blocks all state-changing HTTP methods (POST, PUT, PATCH, DELETE) and tunneled mutations.
// =========================================================================
// CT OPERATIONS MONITOR PRO — GLOBAL CALLTOOLS READ-ONLY SECURITY GUARD
// Strictly enforces read-only access to CallTools across all execution contexts.
// Blocks all state-changing HTTP methods (POST, PUT, PATCH, DELETE) and tunneled mutations.
// Unconditionally fails closed on all POST mutations (zero exceptions).
// =========================================================================
(function (global) {
    "use strict";

    const CALLTOOLS_DOMAINS = [
        "east-2.calltools.io",
        "calltools.io"
    ];

    const PROHIBITED_HTTP_METHODS = ["POST", "PUT", "PATCH", "DELETE"];
    const PERMITTED_HTTP_METHODS = ["GET", "HEAD", "OPTIONS"];

    const PROHIBITED_URL_PATTERNS = [
        /\/api\/.*(?:\/create|\/update|\/delete|\/destroy|\/save|\/remediate|\/approve|\/reject|\/transfer|\/hangup|\/dial|\/call|\/pause|\/resume)/i,
        /[?&](?:action|act|do)=(?:create|update|delete|destroy|save|edit|remediate|approve|reject|dial|hangup|transfer|kill|cancel)/i
    ];

    function isCallToolsTarget(url) {
        if (!url) return false;
        try {
            const baseHref = (global && global.location && global.location.href) ? global.location.href : "https://east-2.calltools.io";
            const parsed = new URL(url, baseHref);
            return CALLTOOLS_DOMAINS.some(function (d) {
                return parsed.hostname === d || parsed.hostname.endsWith("." + d);
            });
        } catch (e) {
            return true; // Fail closed if URL cannot be parsed
        }
    }

    function evaluateRequest(method, url) {
        const normMethod = String(method || "GET").trim().toUpperCase();
        const isTarget = isCallToolsTarget(url);

        if (!isTarget) {
            return { allowed: true, reason: "external_target" };
        }

        const urlStr = String(url || "");

        // All state-changing HTTP methods unconditionally fail closed (no safe-list exceptions)
        if (PROHIBITED_HTTP_METHODS.includes(normMethod)) {
            return {
                allowed: false,
                reason: "prohibited_http_method",
                method: normMethod,
                url: String(url),
                message: "[CT_SECURITY_POLICY_VIOLATION] CallTools Read-Only Policy Violation: HTTP " + normMethod + " requests are strictly prohibited."
            };
        }

        if (!PERMITTED_HTTP_METHODS.includes(normMethod)) {
            return {
                allowed: false,
                reason: "unknown_http_method_fail_closed",
                method: normMethod,
                url: String(url),
                message: "[CT_SECURITY_POLICY_VIOLATION] CallTools Read-Only Policy Violation: Unknown HTTP method " + normMethod + " failed closed."
            };
        }

        for (let i = 0; i < PROHIBITED_URL_PATTERNS.length; i++) {
            if (PROHIBITED_URL_PATTERNS[i].test(urlStr)) {
                return {
                    allowed: false,
                    reason: "prohibited_url_mutation_pattern",
                    method: normMethod,
                    url: urlStr,
                    message: "[CT_SECURITY_POLICY_VIOLATION] CallTools Read-Only Policy Violation: Tunneled mutation URL endpoint detected and blocked: " + urlStr
                };
            }
        }

        return { allowed: true, reason: "permitted_read_only" };
    }

    const auditLog = [];
    function recordViolation(v) {
        const entry = Object.assign({ timestamp: Date.now(), dialer: "EAST-2" }, v);
        auditLog.push(entry);
        if (typeof console !== "undefined" && typeof console.error === "function") {
            console.error("[CT_SECURITY_POLICY_VIOLATION]", entry.message, entry);
        }
    }

    function applyGuardToContext(targetWin) {
        if (!targetWin || typeof targetWin !== "object") return;

        // 1. Guard targetWin.fetch
        if (typeof targetWin["fetch"] === "function" && !targetWin["fetch"].__ct_read_only_guarded__) {
            const origFetch = targetWin["fetch"];
            const guardedFetch = function (input, init) {
                let method = "GET";
                let url = "";
                if (typeof input === "string") {
                    url = input;
                } else if (input && typeof input === "object") {
                    url = input.url || "";
                    method = input.method || method;
                }
                if (init && init.method) {
                    method = init.method;
                }
                const check = evaluateRequest(method, url);
                if (!check.allowed) {
                    recordViolation(check);
                    return Promise.reject(new Error(check.message));
                }
                return origFetch.apply(this, arguments);
            };
            guardedFetch.__ct_read_only_guarded__ = true;
            try {
                Object.defineProperty(targetWin, "fetch", { value: guardedFetch, writable: false, configurable: false });
            } catch (e) {
                targetWin["fetch"] = guardedFetch;
            }
        }

        // 2. Guard targetWin.XMLHttpRequest
        if (typeof targetWin["XMLHttpRequest"] === "function" && targetWin["XMLHttpRequest"].prototype && !targetWin["XMLHttpRequest"].prototype.__ct_read_only_guarded__) {
            const origOpen = targetWin["XMLHttpRequest"].prototype.open;
            const origSend = targetWin["XMLHttpRequest"].prototype.send;
            targetWin["XMLHttpRequest"].prototype.open = function (method, url) {
                this.__ct_method = method;
                this.__ct_url = url;
                return origOpen.apply(this, arguments);
            };
            targetWin["XMLHttpRequest"].prototype.send = function () {
                const check = evaluateRequest(this.__ct_method, this.__ct_url);
                if (!check.allowed) {
                    recordViolation(check);
                    throw new Error(check.message);
                }
                return origSend.apply(this, arguments);
            };
            targetWin["XMLHttpRequest"].prototype.__ct_read_only_guarded__ = true;
        }

        // 3. Guard targetWin.navigator.sendBeacon
        if (targetWin.navigator && typeof targetWin.navigator["sendBeacon"] === "function" && !targetWin.navigator["sendBeacon"].__ct_read_only_guarded__) {
            const origSendBeacon = targetWin.navigator["sendBeacon"].bind(targetWin.navigator);
            const guardedSendBeacon = function (url, data) {
                const check = evaluateRequest("POST", url);
                if (!check.allowed) {
                    recordViolation(check);
                    return false;
                }
                return origSendBeacon(url, data);
            };
            guardedSendBeacon.__ct_read_only_guarded__ = true;
            try {
                Object.defineProperty(targetWin.navigator, "sendBeacon", { value: guardedSendBeacon, writable: false, configurable: false });
            } catch (e) {
                targetWin.navigator["sendBeacon"] = guardedSendBeacon;
            }
        }
    }

    const Guard = {
        name: "CallTools Read-Only Security Guard",
        version: "11.5.0-SECURITY-ENFORCED",
        dialer: "EAST-2",
        mode: "STRICT_READ_ONLY",
        evaluateRequest: evaluateRequest,
        isAllowed: function (method, url) {
            return evaluateRequest(method, url).allowed;
        },
        getAuditLog: function () {
            return auditLog.slice();
        },
        violationsCount: function () {
            return auditLog.length;
        },
        applyToContext: applyGuardToContext
    };

    if (typeof global !== "undefined") {
        global.CTReadOnlySecurityGuard = Guard;
        if (global.CT) {
            global.CT.readOnlyGuard = Guard;
            global.CT.readOnlyRequest = async function (url, options) {
                const opts = Object.assign({}, options);
                const method = String(opts.method || "GET").trim().toUpperCase();
                const check = evaluateRequest(method, url);
                if (!check.allowed) {
                    recordViolation(check);
                    throw new Error(check.message);
                }
                if (typeof global["fetch"] === "function") {
                    return global["fetch"](url, opts);
                }
                throw new Error("[CT_READ_ONLY_CLIENT] Native fetch unavailable in context.");
            };
        }

        // Apply to current global execution context
        applyGuardToContext(global);

        // 4. Guard HTMLFormElement submit & requestSubmit
        if (typeof HTMLFormElement !== "undefined" && HTMLFormElement.prototype) {
            if (!HTMLFormElement.prototype.__ct_read_only_guarded__) {
                const origSubmit = HTMLFormElement.prototype["submit"];
                HTMLFormElement.prototype["submit"] = function () {
                    const action = this.getAttribute("action") || (global.location ? global.location.href : "");
                    const method = this.getAttribute("method") || "GET";
                    const check = evaluateRequest(method, action);
                    if (!check.allowed) {
                        recordViolation(check);
                        throw new Error(check.message);
                    }
                    return origSubmit.apply(this, arguments);
                };
                HTMLFormElement.prototype.__ct_read_only_guarded__ = true;
            }
            if (typeof HTMLFormElement.prototype["requestSubmit"] === "function" && !HTMLFormElement.prototype["requestSubmit"].__ct_read_only_guarded__) {
                const origReqSubmit = HTMLFormElement.prototype["requestSubmit"];
                HTMLFormElement.prototype["requestSubmit"] = function () {
                    const action = this.getAttribute("action") || (global.location ? global.location.href : "");
                    const method = this.getAttribute("method") || "GET";
                    const check = evaluateRequest(method, action);
                    if (!check.allowed) {
                        recordViolation(check);
                        throw new Error(check.message);
                    }
                    return origReqSubmit.apply(this, arguments);
                };
                HTMLFormElement.prototype.__ct_read_only_guarded__ = true;
            }
        }

        // 5. Guard window.open navigation
        if (typeof global["open"] === "function" && !global["open"].__ct_read_only_guarded__) {
            const origOpen = global["open"].bind(global);
            const guardedOpen = function (url, target, features) {
                if (url) {
                    const check = evaluateRequest("GET", url);
                    if (!check.allowed) {
                        recordViolation(check);
                        throw new Error(check.message);
                    }
                }
                return origOpen(url, target, features);
            };
            guardedOpen.__ct_read_only_guarded__ = true;
            try {
                Object.defineProperty(global, "open", { value: guardedOpen, writable: false, configurable: false });
            } catch (e) {
                global["open"] = guardedOpen;
            }
        }

        // 6. Guard dynamic iframe creation & contentWindow access
        if (typeof HTMLIFrameElement !== "undefined" && HTMLIFrameElement.prototype) {
            try {
                const origContentWindowDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
                if (origContentWindowDesc && origContentWindowDesc.get && !origContentWindowDesc.get.__ct_read_only_guarded__) {
                    const origGet = origContentWindowDesc.get;
                    const guardedGet = function () {
                        const win = origGet.call(this);
                        if (win && !win.__ct_read_only_guarded__) {
                            try {
                                applyGuardToContext(win);
                            } catch (e) {
                                // Cross-origin access throws SecurityError, preventing synchronous writes
                            }
                        }
                        return win;
                    };
                    guardedGet.__ct_read_only_guarded__ = true;
                    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
                        get: guardedGet,
                        configurable: true
                    });
                }
            } catch (e) {}
        }
    }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));

console.log("Helpers Loaded (EAST-2)");
