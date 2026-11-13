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
        : (s.detectedAt && Number.isFinite(Number(s.detectedAt)) ? CT.formatOperationalTime(Number(s.detectedAt), CT.EAST3_TIMEZONE) : "NOT AVAILABLE");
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
    const tz = cfg.timezone || CT.EAST3_TIMEZONE;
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
    const tz = data.timezone || CT.EAST3_TIMEZONE || "America/New_York";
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
        "DIALER: " + (data.dialer || "EAST-3"),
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
console.log("Helpers Loaded (EAST-3)");
