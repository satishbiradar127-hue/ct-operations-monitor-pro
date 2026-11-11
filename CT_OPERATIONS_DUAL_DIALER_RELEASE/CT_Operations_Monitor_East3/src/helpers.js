// ===============================
// CT Operations Monitor Helpers (EAST-3)
// Version 11.2.0
// ===============================

window.CT = window.CT || {};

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
CT.escape = function (value) {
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
    const prefix = opts.prefix || "ct_east3_";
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
    const dialer = opts.dialer || "EAST-3";
    const prefix = opts.prefix || "ct_east3_";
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
 * Authoritative EAST-3 CallTools operational timezone (verified on east-3.calltools.io).
 */
CT.EAST3_TIMEZONE = "America/New_York";

/**
 * Derive YYYY-MM-DD operational date key in the EAST-3 timezone without letting
 * workstation timezone differences misclassify midnight boundaries.
 */
CT.getOperationalDateKey = function (timestampMs, timeZone) {
    const ts = Number(timestampMs);
    const d = new Date(Number.isFinite(ts) && ts > 0 ? ts : Date.now());
    const tz = timeZone || CT.EAST3_TIMEZONE;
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
 * Format timestamp consistently in EAST-3 operational time.
 */
CT.formatOperationalTime = function (timestampMs, timeZone) {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) return "—";
    const d = new Date(ts);
    const tz = timeZone || CT.EAST3_TIMEZONE;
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
        lastRunText = CT.formatOperationalTime(Number(data.lastRunAt), data.timezone || CT.EAST3_TIMEZONE);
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
 * Format a single verified Sales / Goal record for clipboard copy.
 * Strictly preserves NOT AVAILABLE for any unverified or unexposed field.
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
        : (s.detectedAt && Number.isFinite(Number(s.detectedAt)) ? CT.formatOperationalTime(Number(s.detectedAt), CT.EAST3_TIMEZONE) : "NOT AVAILABLE");
    return [
        "TS DIALER \u2013 VERIFIED SALE RECORD",
        "Campaign: " + valOrNA(s.campaignName),
        "Agent: " + valOrNA(s.agentName),
        "Room: " + valOrNA(s.room),
        "Contact ID: " + valOrNA(s.contactId),
        "Status / Type: " + valOrNA(s.statusLabel || s.saleType || "SALE"),
        "Tag: " + valOrNA(s.tag),
        "List / Lead File: " + valOrNA(s.listName || s.listId),
        "Live Filter: " + valOrNA(s.liveFilter),
        "Start Time: " + valOrNA(s.startTimeText),
        "End Time: " + valOrNA(s.endTimeText),
        "Duration: " + valOrNA(s.durationText),
        "Recorded / Detected: " + recordedText,
        "Source: " + valOrNA(s.source || s.verificationCoverage || "NOT AVAILABLE")
    ].join("\n");
};

/**
 * Format full WhatsApp Sales / Goal Update payload from verified sales & aggregate disclosures.
 */
CT.formatSalesReportCopy = function (opts) {
    const cfg = opts && typeof opts === "object" ? opts : {};
    const tz = cfg.timezone || CT.EAST3_TIMEZONE;
    const now = Number(cfg.now) || Date.now();
    let dateLabel = cfg.dateLabel ? String(cfg.dateLabel).trim() : "";
    if (!dateLabel) {
        try {
            dateLabel = new Intl.DateTimeFormat("en-US", {
                timeZone: tz,
                weekday: "short",
                month: "short",
                day: "numeric",
                year: "numeric"
            }).format(new Date(now));
        } catch (e) {
            dateLabel = CT.getOperationalDateKey(now, tz);
        }
    }
    const valOrNA = function (v) {
        const str = v !== null && v !== undefined ? String(v).trim() : "";
        if (!str || /^(—|-|unknown|unavailable|n\/a)$/i.test(str)) return "NOT AVAILABLE";
        return str;
    };
    const sales = Array.isArray(cfg.sales) ? cfg.sales : [];
    const aggChanges = Array.isArray(cfg.aggregateGoalChanges) ? cfg.aggregateGoalChanges : [];
    const lines = [
        "TS DIALER \u2013 SALES UPDATE",
        "\ud83d\udcc5 " + dateLabel,
        "Verified Sales Today: " + sales.length
    ];
    if (cfg.trackingStartedAt && Number.isFinite(Number(cfg.trackingStartedAt))) {
        lines.push("Tracking Active Since: " + CT.formatOperationalTime(Number(cfg.trackingStartedAt), tz));
    }
    if (cfg.verificationCoverage) {
        lines.push("Verification Coverage: " + String(cfg.verificationCoverage));
    }

    if (sales.length === 0) {
        if (aggChanges.length > 0) {
            const totalAggDelta = aggChanges.reduce(function (acc, item) { return acc + (Number(item && item.increase) || 0); }, 0);
            lines.push("");
            lines.push("Aggregate goal counter increased (+" + totalAggDelta + ") \u2014 individual event details unavailable");
        } else {
            lines.push("");
            lines.push("No verified individual sales detected yet today.");
        }
    } else {
        sales.forEach(function (s, idx) {
            const recordedText = s.eventCreatedOnText
                ? valOrNA(s.eventCreatedOnText)
                : (s.detectedAt && Number.isFinite(Number(s.detectedAt)) ? CT.formatOperationalTime(Number(s.detectedAt), tz) : "NOT AVAILABLE");
            lines.push("");
            lines.push("#" + (idx + 1) + " | " + valOrNA(s.campaignName) + " | Agent: " + valOrNA(s.agentName));
            lines.push("Status: " + valOrNA(s.statusLabel || s.saleType || "SALE") + " | Contact ID: " + valOrNA(s.contactId));
            lines.push("Room: " + valOrNA(s.room) + " | Tag: " + valOrNA(s.tag));
            lines.push("Call Window: " + valOrNA(s.startTimeText) + " \u2013 " + valOrNA(s.endTimeText) + " (" + valOrNA(s.durationText) + ")");
            lines.push("List / Lead File: " + valOrNA(s.listName || s.listId) + " | Live Filter: " + valOrNA(s.liveFilter));
            lines.push("Recorded / Detected: " + recordedText + " [" + valOrNA(s.source) + "]");
        });
        if (aggChanges.length > 0) {
            const unattributed = aggChanges.filter(function (g) { return !g.matchedToVerifiedEvent; });
            if (unattributed.length > 0) {
                const deltaSum = unattributed.reduce(function (acc, item) { return acc + (Number(item && item.increase) || 0); }, 0);
                lines.push("");
                lines.push("Aggregate goal counter increased (+" + deltaSum + ") \u2014 individual event details unavailable");
            }
        }
    }

    return {
        ok: true,
        dateLabel: dateLabel,
        salesCount: sales.length,
        aggregateCount: aggChanges.length,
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

console.log("Helpers Loaded (EAST-3)");
