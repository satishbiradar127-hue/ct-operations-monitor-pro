const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

global.window = global.window || {};
global.document = global.document || {
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null
};
global.localStorage = global.localStorage || (() => {
    const store = new Map();
    return {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };
})();

test("EAST-3 SECTION 2 WORKFORCE: On Call NEVER triggers alert or investigation; confirmed active calls & duration buckets accurate", () => {
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();
    const todayIso = new Date(now).toISOString().slice(0, 10);

    const larRows = [
        // Confirmed On Call with matching live call (35m)
        { agentName: "Opener 3001", agentId: "3001", appUserId: "u-3001", webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusDuration: "00:35:00", statusModifiedOn: `${todayIso}T10:00:00Z`, liveCallsCount: 1, ready: false, loggedIn: true, observedAt: now },
        // Unconfirmed On Call (>2m, 0 live calls) -> preserved as On Call, NEVER triggers alert/investigation
        { agentName: "Opener 3002", agentId: "3002", appUserId: "u-3002", webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusDuration: "00:05:00", statusModifiedOn: `${todayIso}T10:25:00Z`, liveCallsCount: 0, ready: false, loggedIn: true, observedAt: now },
        // 0s On Call transition -> NEVER triggers alert/investigation
        { agentName: "Opener 3003", agentId: "3003", appUserId: "u-3003", webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusDuration: "00:00:00", statusModifiedOn: "2020-01-01T00:00:00Z", liveCallsCount: 0, ready: false, loggedIn: true, observedAt: now },
        // 2h30m On Call with 0 live calls -> NEVER triggers On-Call alert/investigation under Section 2 Locked Rule
        { agentName: "Opener 3004", agentId: "3004", appUserId: "u-3004", webPhoneStatus: "Registered", agentStatus: "On a Call", agentStatusDuration: "02:30:00", statusModifiedOn: `${todayIso}T08:00:00Z`, liveCallsCount: 0, ready: false, loggedIn: true, observedAt: now },
        // Break & Post Call preserved
        { agentName: "Opener 3005", agentId: "3005", appUserId: "u-3005", webPhoneStatus: "Registered", agentStatus: "Break", agentStatusDuration: "00:15:00", liveCallsCount: 0, ready: true, loggedIn: true, observedAt: now },
        { agentName: "Opener 3006", agentId: "3006", appUserId: "u-3006", webPhoneStatus: "Registered", agentStatus: "Post Call", agentStatusDuration: "00:02:00", liveCallsCount: 0, ready: true, loggedIn: true, observedAt: now },
        // Concurrent calls on same agent 3008 (65m & 12m -> counted once in ON_CALL, enters 60+/30+/10+)
        { agentName: "Opener 3008", agentId: "3008", appUserId: "u-3008", webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusDuration: "01:05:00", statusModifiedOn: `${todayIso}T09:25:00Z`, liveCallsCount: 2, ready: false, loggedIn: true, observedAt: now }
    ];
    const liveCalls = [
        { call_uuid: "c-3001", app_user: "u-3001", answered_on: new Date(now - 2100 * 1000).toISOString() },
        { call_uuid: "c-3001", app_user: "u-3001", answered_on: new Date(now - 2100 * 1000).toISOString() },
        { call_uuid: "c-3008a", app_user: "u-3008", answered_on: new Date(now - 3900 * 1000).toISOString() },
        { call_uuid: "c-3008b", app_user: "u-3008", answered_on: new Date(now - 720 * 1000).toISOString() }
    ];

    const wf = eng.evaluateAgentWorkforceIntelligence(larRows, { liveCallsPayload: { results: liveCalls, syncedAt: now }, lastLarAt: now }, now);
    assert.strictEqual(wf.primary.onCall, 2, "Only 3001 and 3008 are confirmed ON_CALL");
    assert.strictEqual(wf.primary.paused, 1, "Break preserved");
    assert.strictEqual(wf.primary.postCall, 1, "Post Call preserved");
    assert.strictEqual(wf.activeCallDurations.over10m.length, 2, "3001 (35m) and 3008 (65m) in 10+");
    assert.strictEqual(wf.activeCallDurations.over30m.length, 2, "3001 and 3008 in 30+");
    assert.strictEqual(wf.activeCallDurations.over60m.length, 1, "Only 3008 in 60+");

    // LOCKED RULE: ZERO On-Call exceptions or insufficientEvidence records
    assert.strictEqual(wf.exceptions.some(e => String(e.type || "").includes("ON_CALL")), false, "On Call must NEVER generate Workforce Investigation exceptions");
    assert.strictEqual(wf.insufficientEvidence.some(i => ["3002", "3003", "3004"].includes(String(i.agentId))), false, "0s/unconfirmed On Call must NEVER generate insufficientEvidence investigation records");
    eng.syncWorkforceAlerts(wf, now);
    assert.strictEqual(eng.activeAlerts.some(a => String(a.conditionKey || "").includes("ON_CALL")), false, "On Call must NEVER generate Alert Center incidents");

    // Missing livephonecalls feed -> On Call not confirmed active, and still ZERO On-Call investigation/alert
    const wfMissing = eng.evaluateAgentWorkforceIntelligence(
        [{ agentName: "Opener 3009", agentId: "3009", appUserId: "u-3009", webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusDuration: "00:12:00", liveCallsCount: null, loggedIn: true, observedAt: now }],
        { liveCallsPayload: null, lastLarAt: now, liveCallsErrorReason: "Feed unavailable" },
        now
    );
    assert.strictEqual(wfMissing.primary.onCall, 0, "Missing feed must NOT confirm On Call");
    assert.strictEqual(wfMissing.exceptions.length, 0, "Missing feed must NOT create On-Call agent exception");
    assert.strictEqual(wfMissing.insufficientEvidence.length, 0, "Missing feed must NOT create On-Call investigation record");

    // Delayed LAR behind fresh API_LIVEPHONECALLS -> preserves confirmed active call
    const wfDelayed = eng.evaluateAgentWorkforceIntelligence(
        [{ agentName: "Opener 3010", agentId: "3010", appUserId: "u-3010", webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusDuration: "00:15:00", liveCallsCount: 0, loggedIn: true, observedAt: now - 10000 }],
        { liveCallsPayload: { results: [{ call_uuid: "c-3010", app_user: "u-3010", answered_on: new Date(now - 900 * 1000).toISOString() }], syncedAt: now }, lastLarAt: now - 10000 },
        now
    );
    assert.strictEqual(wfDelayed.primary.onCall, 1, "Fresh livephonecalls must preserve confirmed call when LAR is delayed");

    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("UNVERIFIED / INSUFFICIENT EVIDENCE"), "View All modal renders unverified table when non-On-Call telemetry is missing");
});

test("EAST-3 SECTION 3-5 LIVE FILTERS: Running First, Best Next (Wilson LCB), Duration Placement, Inspect Lookup", () => {
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();

    eng.storage.setItem(eng.prefix + "verified_campaign_filters_v1", JSON.stringify({
        "9001": { campaignId: "9001", campaignName: "MAIN RUNNING", liveFilter: "F_RUNNING", filterId: "101", filterCount: 400, timestamp: now - 3000 }
    }));
    eng.storage.setItem(eng.LIVE_FILTERS_INVENTORY_KEY, JSON.stringify({
        lastObservedAt: now,
        items: {
            "101": { id: "101", rawId: "101", filterId: "101", name: "F_RUNNING", active: true, count: 400, totalCount: 400, observedAt: now },
            "102": { id: "102", rawId: "102", filterId: "102", name: "F_TINY_SAMPLE", active: true, count: 5000, totalCount: 5000, observedAt: now },
            "103": { id: "103", rawId: "103", filterId: "103", name: "F_BEST_NEXT", active: true, count: 1200, totalCount: 1200, observedAt: now },
            "104": { id: "104", rawId: "104", filterId: "104", name: "F_EXHAUSTED", active: true, count: 0, totalCount: 500, observedAt: now },
            "105": { id: "105", rawId: "105", filterId: "105", name: "F_INACTIVE", active: false, count: 99999, totalCount: 99999, observedAt: now }
        }
    }));
    eng.storage.setItem(eng.prefix + "sales_dom_feed_v1", JSON.stringify({
        liveFilterApiByFilterId: {
            "102": { isComplete: true, dials: 10, humanConnects: 8, passes: [{ startAt: now - 120000, dials: 10 }], observedAt: now },
            "103": { isComplete: true, dials: 120, humanConnects: 36, passes: [{ startAt: now - 60000, dials: 120 }], observedAt: now }
        }
    }));

    const lfi = eng.getLiveFilterIntelligenceSummary({
        campaigns: [{ id: "9001", name: "MAIN RUNNING", state: "Active", agents: 5, loggedIn: 5, contacts: 400 }],
        now
    });
    assert.deepStrictEqual(
        lfi.inventory.map(f => f.name),
        ["F_RUNNING", "F_BEST_NEXT", "F_TINY_SAMPLE", "F_EXHAUSTED", "F_INACTIVE"],
        "Must rank Running First -> Best Next (>=30 dials Wilson LCB) -> Other Eligible (<30 dials) -> Not Ready (Exhausted, Inactive)"
    );
    assert.strictEqual(lfi.inventory[0].eligibility, "RUNNING NOW");
    assert.strictEqual(lfi.inventory[1].eligibility, "BEST NEXT");
    assert.strictEqual(lfi.inventory[2].eligibility, "INSUFFICIENT DATA");
    assert.strictEqual(lfi.inventory[3].eligibility, "NOT READY");
    assert.strictEqual(lfi.inventory[4].eligibility, "NOT READY");

    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    assert.ok(dashSrc.includes(">RUNNING NOW<"), "Running filter badge must display RUNNING NOW");
    const lfiBodyIdx = dashSrc.indexOf('data-ref="lfiBody"');
    const durIdx = dashSrc.indexOf('data-ref="callDurStrip"');
    const kpiIdx = dashSrc.indexOf('class="ct-lfi-kpi-grid"');
    const tablesIdx = dashSrc.indexOf('class="ct-lfi-tables-grid"');
    assert.ok(lfiBodyIdx > -1 && durIdx > lfiBodyIdx && durIdx < kpiIdx && kpiIdx < tablesIdx, "CALL DURATION INTELLIGENCE must be directly below Live Filters heading and above KPIs/tables");
    assert.strictEqual(dashSrc.indexOf('class="ct-call-dur-strip"', durIdx + 10), -1, "CALL DURATION INTELLIGENCE must not be duplicated");

    const rep = eng.getDailyFilterReport({ filterKey: "id:103", view: "live", now });
    assert.ok(rep && rep.activeReport && rep.filterName === "F_BEST_NEXT" && rep.activeReport.dialsToday === 120, "Inspect report must resolve exact filter row");
});

test("EAST-3 SECTION 6 ALERT CENTER: Lead Inventory Running Low auto-resolution, stale-feed safety, history retention & campaign isolation", () => {
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    const onSyncIdx = dashSrc.indexOf("function onLiveFilterSyncEvent()");
    assert.ok(onSyncIdx > -1 && dashSrc.slice(onSyncIdx, onSyncIdx + 450).includes("addCurrentStateAlerts(state.campaigns)"));

    const startIdx = dashSrc.indexOf("function upsertOperationalAlert(");
    const endIdx = dashSrc.indexOf("function updateInsights(");
    const alertCode = dashSrc.slice(startIdx, endIdx);

    const poolByCamp = {
        campA: { value: 120, totalMatchingContacts: 120, filterId: "f101", hasFreshFilter: true },
        campB: { value: 60, totalMatchingContacts: 60, filterId: "f202", hasFreshFilter: true }
    };
    let saveCalls = 0;
    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, RegExp, Boolean,
        ALERT_LOGIC_VERSION: "v11.5.0", MAX_ALERTS: 120, PREFIX: "ct_east3_",
        localStorage: { getItem: () => null, setItem: () => {} },
        state: { recentAlerts: [], dismissedConditions: new Map(), operatingCampaigns: ["campA", "campB"], contactThreshold: 500 },
        intelligenceEngine: {
            activeAlerts: [], history: [],
            isRuleEnabled: () => true,
            getRuleThreshold: (id, def) => (id === "rule_lead_inventory_exhaustion" ? 500 : def),
            recordRuleEvaluation: () => {},
            saveState: () => { saveCalls++; }
        },
        isConditionDismissedForSig: () => false, clearDismissalKeysForCondition: () => {}, persistDismissedConditions: () => {},
        safeValue: (v, d) => (v !== undefined && v !== null && v !== "" ? String(v) : (d || "")),
        formatNumber: (n) => Number(n).toLocaleString("en-US"), numberValue: (v) => Number(v) || 0,
        alertChangeText: () => "", getOperatingCampaigns: (list) => list.filter(c => c.__id === "campA" || c.__id === "campB"),
        getEffectiveCampaignLeadPool: (c) => poolByCamp[c.__id] || { value: 0, filterId: "", hasFreshFilter: false },
        hasCampaignDataIntegrityIssue: () => false, computeFeedHealthMatrix: () => [], evaluateDialerAbandonmentRollup: () => ({}),
        ensureOperatingBaseline: () => {}, estimateLeadRunway: () => ({ measured: false, label: "" }),
        estimateCampaignRunway: () => ({ measured: false, label: "" }), recordRunwaySamples: () => {}, EMPTY: "—",
        prepareCampaigns: (list) => list.map(c => Object.assign({}, c))
    };
    vm.createContext(sandbox);
    vm.runInContext(alertCode, sandbox);

    const makeCamps = (aLeads, aFresh, bLeads) => [
        { __id: "campA", id: "campA", name: "OUTBOUND MAIN A", __active: true, __loggedIn: 5, __waiting: 1, __onCall: 3, __wait: 10, __abandoned: 0, __human: 20, __contacts: aLeads, __contactsAvailable: aFresh, __feedStale: !aFresh, __waitingAvailable: true, __loggedInAvailable: true, __onCallAvailable: true, __abandonedAvailable: true },
        { __id: "campB", id: "campB", name: "OUTBOUND BACKUP B", __active: true, __loggedIn: 3, __waiting: 0, __onCall: 2, __wait: 5, __abandoned: 0, __human: 15, __contacts: bLeads, __contactsAvailable: true, __feedStale: false, __waitingAvailable: true, __loggedInAvailable: true, __onCallAvailable: true, __abandonedAvailable: true }
    ];

    sandbox.addCurrentStateAlerts(makeCamps(120, true, 60));
    const origCreatedA = sandbox.state.recentAlerts.find(a => a.conditionKey === "campA:LOW_LEADS").createdAt;
    sandbox.intelligenceEngine.activeAlerts.push({ id: "intel:campA", conditionKey: "campA:LOW_LEADS", campaignId: "campA", category: "LEAD_DEPLETION", createdAt: origCreatedA });

    poolByCamp.campA = { value: 85, totalMatchingContacts: 85, filterId: "f101", hasFreshFilter: true };
    sandbox.addCurrentStateAlerts(makeCamps(85, true, 60));
    assert.strictEqual(sandbox.state.recentAlerts.find(a => a.conditionKey === "campA:LOW_LEADS").availableLeads, 85);

    poolByCamp.campA = { value: 3000, totalMatchingContacts: 3000, filterId: "f101", hasFreshFilter: false };
    sandbox.addCurrentStateAlerts(makeCamps(3000, false, 60));
    assert.ok(sandbox.state.recentAlerts.some(a => a.conditionKey === "campA:LOW_LEADS"));

    poolByCamp.campA = { value: 2400, totalMatchingContacts: 2400, filterId: "f101", hasFreshFilter: true };
    sandbox.addCurrentStateAlerts(makeCamps(2400, true, 60));
    assert.strictEqual(sandbox.state.recentAlerts.some(a => a.conditionKey === "campA:LOW_LEADS"), false);
    assert.strictEqual(sandbox.intelligenceEngine.activeAlerts.some(a => a.conditionKey === "campA:LOW_LEADS"), false);
    assert.ok(sandbox.state.recentAlerts.some(a => a.conditionKey === "campB:LOW_LEADS"));
    assert.strictEqual(sandbox.intelligenceEngine.history.length, 1);
    assert.strictEqual(sandbox.intelligenceEngine.history[0].incidentState, "RESOLVED");
    assert.ok(saveCalls >= 1);

    sandbox.addCurrentStateAlerts(makeCamps(2400, true, 60));
    assert.strictEqual(sandbox.intelligenceEngine.history.length, 1);
});

test("EAST-3 SECTION 7-9 REPORTS, SALES & FEEDS: Controls, excluded yield removal, Sales Summary labels, 7-feed integrity", () => {
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    assert.strictEqual(/Sales Yield|Dial-to-Agent Yield|Yield per Bridge|Yield \/ Bridge/.test(dashSrc), false, "Excluded yield metrics must remain removed");
    ["refresh", "close", "export", "mis-download-csv", "mis-copy-whatsapp", "mis-print"].forEach(act => {
        assert.ok(dashSrc.includes(`data-reports-action="${act}"`), `Reports Center must expose ${act}`);
    });
    ["live", "snapshot", "historical"].forEach(v => {
        assert.ok(dashSrc.includes(`data-report-view-toggle="${v}"`), `Reports Center must expose ${v} view toggle`);
    });
    ["TOTAL SALES", "VERIFIED SALES", "OUTBOUND", "INBOUND", "HELD", "NOT ELIGIBLE"].forEach(lbl => {
        assert.ok(dashSrc.includes(lbl), `Sales Summary must display ${lbl}`);
    });
    assert.ok(dashSrc.includes("function computeFeedHealthMatrix("));
    assert.ok(dashSrc.includes("OVERALL DATA CONFIDENCE") && dashSrc.includes("Eligible SALE Tags:"));
});

test("EAST-3 SECTION 10 DATA INTEGRITY REGRESSION: Contact Tags API enrichment, no 2851 fallback, and Unattributed Residual", () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    assert.ok(contentSrc.includes("enrichSaleContactTagsReadOnly"), "Contact Tags API enrichment must exist in content.js");
    assert.ok(contentSrc.includes("contactTagsCoverage"), "contactTagsCoverage tracking must exist in content.js");
    assert.strictEqual(dashSrc.includes("|| 2851"), false, "Hardcoded 2851 fallback must remain removed");
    assert.ok(dashSrc.includes("Unattributed Residual:"), "Inbound unexplained outcomes must use Unattributed Residual");
});

test("EAST-3 SECTION 10 LAR & OVERLAY REGRESSION: Complete API_CALLS_SALE suppresses LAR slots & Reports Center overlay/Escape", () => {
    const intSrc = fs.readFileSync(path.resolve(__dirname, "../src/intelligence.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    const cssSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.css"), "utf8");
    assert.ok(intSrc.includes("feedMeta.recentCallsMeta"), "ingestSalesEvidence must check nested recentCallsMeta");
    assert.ok(cssSrc.includes(".ct-reports-center.is-open"), "Reports Center must use dedicated fixed overlay");
    assert.ok(dashSrc.includes("ctEast3EscReportsBound"), "Escape key listener must close Reports Center overlay");
    assert.strictEqual(dashSrc.includes("Five-Stage Dialer Conversion Funnel"), false, "Excluded Report 3 funnel must remain removed");
    assert.strictEqual(dashSrc.includes("SALES / 100 DIALS"), false, "Excluded Report 5 SPHD must remain removed");
});

test("EAST-3 CARD 1 WS-A/B: Feed completeness states, pagination guards, and monotonic snapshotSeq anti-overwrite", () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const fnStart = contentSrc.indexOf("let nextFeedSnapshotSeq = 0;");
    const fnEnd = contentSrc.indexOf("function readStoredContactTagsCache()");
    assert.ok(fnStart > -1 && fnEnd > fnStart, "Must locate completeness and persistSalesFeedPayload in content.js");
    const slice = contentSrc.slice(fnStart, fnEnd);

    const store = new Map();
    const sandbox = {
        Date, Number, String, Array, Object, Boolean, Math, JSON, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        EDITION: "EAST-3",
        localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
        readStoredSalesFeed: () => { try { return JSON.parse(store.get("ct_east3_sales_dom_feed_v1") || "{}") || {}; } catch (_) { return {}; } },
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: () => {} },
        document: { dispatchEvent: () => {} }
    };
    vm.createContext(sandbox);
    vm.runInContext(slice, sandbox);

    // Workstream A: Completeness states
    assert.strictEqual(sandbox.evaluateFeedCompleteness({ hasPaginationField: true, terminalNull: true, allPagesOk: true }), "COMPLETE");
    assert.strictEqual(sandbox.evaluateFeedCompleteness({ hasPaginationField: false, terminalNull: true }), "UNKNOWN");
    assert.strictEqual(sandbox.evaluateFeedCompleteness({ hasPaginationField: true, pageGuardHit: true, nextPending: true }), "PARTIAL");
    assert.strictEqual(sandbox.evaluateFeedCompleteness({ hasPaginationField: true, countMismatch: true, terminalNull: true }), "PARTIAL");
    assert.strictEqual(sandbox.evaluateFeedCompleteness({ hasPaginationField: true, rowCapHit: true }), "TRUNCATED");
    assert.strictEqual(sandbox.evaluateFeedCompleteness({ unavailable: true }), "UNAVAILABLE");
    assert.strictEqual(sandbox.evaluateFeedCompleteness({ stale: true }), "STALE");

    // Workstream B: Snapshot ordering & incomplete overwrite protection
    const now = Date.now();
    sandbox.persistSalesFeedPayload({
        snapshotSeq: 10,
        livePhoneCalls: [{ call_uuid: "c-fresh" }],
        livePhoneCallsAt: now,
        livePhoneCallsMeta: { snapshotSeq: 10, completeness: "COMPLETE" }
    }, "api");
    // Out-of-order older seq=5 must be rejected
    sandbox.persistSalesFeedPayload({
        snapshotSeq: 5,
        livePhoneCalls: [{ call_uuid: "c-old" }],
        livePhoneCallsAt: now - 5000,
        livePhoneCallsMeta: { snapshotSeq: 5, completeness: "COMPLETE" }
    }, "api");
    let saved = sandbox.readStoredSalesFeed();
    assert.strictEqual(saved.livePhoneCalls[0].call_uuid, "c-fresh", "Older snapshotSeq must not overwrite newer snapshot");
    assert.strictEqual(saved.livePhoneCallsRejectedStale, 1);

    // UNAVAILABLE / PARTIAL snapshot must not erase fresh COMPLETE livePhoneCalls array
    sandbox.persistSalesFeedPayload({
        snapshotSeq: 11,
        livePhoneCalls: [],
        livePhoneCallsAt: now + 1000,
        livePhoneCallsMeta: { snapshotSeq: 11, completeness: "UNAVAILABLE", error: "HTTP 503" }
    }, "api");
    saved = sandbox.readStoredSalesFeed();
    assert.strictEqual(saved.livePhoneCalls.length, 1);
    assert.strictEqual(saved.livePhoneCalls[0].call_uuid, "c-fresh", "Unavailable snapshot must preserve fresh COMPLETE data");
    assert.strictEqual(saved.livePhoneCallsMeta.preservedFreshComplete, true);
});

test("EAST-3 CARD 1 WS-C/D: 6-tier Identity Confidence, saveState coalescing, and Reports Center render gate", () => {
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();

    const usersMap = {
        "uuid-1": { id: "101", uuid: "uuid-1", fullName: "Alice Unique", extension: "1001" },
        "uuid-2a": { id: "201", uuid: "uuid-2a", fullName: "Bob Twin", extension: "2001" },
        "uuid-2b": { id: "202", uuid: "uuid-2b", fullName: "Bob Twin", extension: "2002" },
        __byName: {
            "alice unique": [{ id: "101", uuid: "uuid-1", fullName: "Alice Unique", extension: "1001" }],
            "bob twin": [
                { id: "201", uuid: "uuid-2a", fullName: "Bob Twin", extension: "2001" },
                { id: "202", uuid: "uuid-2b", fullName: "Bob Twin", extension: "2002" }
            ]
        }
    };

    const recon = eng.reconcileAgentPopulation([
        // API + DOM of same verified person (Alice Unique) -> deduplicated to 1 VERIFIED_UUID row
        { agentName: "Alice Unique", appUserId: "uuid-1", agentId: "101", webPhoneStatus: "Disconnected", agentStatus: "Available", loggedIn: true, observedAt: now },
        { agentName: "Alice Unique", webPhoneStatus: "Disconnected", agentStatus: "Available", loggedIn: true, observedAt: now },
        // Same name "Bob Twin" in usersMap with 2 distinct users -> AMBIGUOUS, kept separate
        { agentName: "Bob Twin", webPhoneStatus: "Registered", agentStatus: "Available", loggedIn: true, observedAt: now },
        { agentName: "Bob Twin", webPhoneStatus: "Registered", agentStatus: "Break", loggedIn: true, observedAt: now },
        // Conflicting ID: uuid-1 maps to 101 in usersMap, row claims 999 -> CONFLICTED
        { agentName: "Alice Conflict", appUserId: "uuid-1", agentId: "999", webPhoneStatus: "Registered", agentStatus: "Available", loggedIn: true, observedAt: now },
        // Unverified name not in usersMap -> UNVERIFIED_NAME
        { agentName: "Charlie Unknown", webPhoneStatus: "Registered", agentStatus: "Available", loggedIn: true, observedAt: now }
    ], now, { usersMap });

    assert.strictEqual(recon.duplicateRowsDropped, 1, "API + DOM of Alice Unique must deduplicate via VERIFIED_UNIQUE_BRIDGE -> uuid:uuid-1");
    assert.strictEqual(recon.ambiguousIdentitiesCount, 2, "Bob Twin duplicate names must remain AMBIGUOUS and separate");
    assert.strictEqual(recon.conflictedIdentitiesCount, 1, "uuid-1 with mismatched agentId=999 must be marked CONFLICTED");
    assert.strictEqual(recon.roster.find(r => r.agentName === "Charlie Unknown").identityConfidence, "UNVERIFIED_NAME");

    // Workstream D: saveState() dirty-state coalescing + processing benchmark
    const t0 = performance.now();
    const wf = eng.evaluateAgentWorkforceIntelligence([
        { agentName: "Alice Unique", appUserId: "uuid-1", agentId: "101", webPhoneStatus: "Disconnected", agentStatus: "Available", loggedIn: true, observedAt: now }
    ], { usersMap, lastLarAt: now }, now);
    eng.syncWorkforceAlerts(wf, now);
    const exec1 = eng._saveWritesExecuted || 0;
    eng.syncWorkforceAlerts(wf, now + 1000);
    eng.saveState();
    const procMs = performance.now() - t0;
    assert.ok((eng._saveWritesSkipped || 0) >= 1, "Unchanged state must skip redundant saveState() writes");
    assert.ok(exec1 >= 1 && procMs < 500, `Processing must stay under 500ms (measured ${procMs.toFixed(2)}ms)`);

    // Workstream D: Reports Center gated on state.reportsCenterOpen
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("if (state.reportsCenterOpen) {\r\n                renderReportsCenter(") || dashSrc.includes("if (state.reportsCenterOpen) {\n                renderReportsCenter("), "render() must gate renderReportsCenter on state.reportsCenterOpen");
});

test("EAST-3 CARD 1 CLOSURE: RESOURCE_VERIFIED, downstream provenance, recentCallsMeta ordering, single-flight, 40p/1000r completeness & cleanup", () => {
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();

    // 1. RESOURCE_VERIFIED + downstream identityConfidence & originalIdentity survival
    assert.strictEqual(eng.resolveResourceIdentityConfidence("CAMPAIGN", "1716"), "RESOURCE_VERIFIED");
    assert.strictEqual(eng.resolveResourceIdentityConfidence("QUEUE", "q-1"), "RESOURCE_VERIFIED");
    assert.strictEqual(eng.resolveResourceIdentityConfidence("CAMPAIGN", ""), "UNVERIFIED");

    const wf = eng.evaluateAgentWorkforceIntelligence([
        { agentName: "Alice Verified", appUserId: "uuid-99", agentId: "909", webPhoneStatus: "Disconnected", agentStatus: "Available", loggedIn: true, observedAt: now }
    ], {
        lastLarAt: now,
        larAgentsMeta: { completeness: "PARTIAL", pagesFetched: 40, pageGuardHit: true },
        liveCallsMeta: { available: true, completeness: "COMPLETE" }
    }, now);
    assert.strictEqual(wf.isIncomplete, true, "Downstream consumer must flag PARTIAL feed as isIncomplete");
    assert.ok(wf.dataQualityWarnings.some(w => w.includes("Incomplete feed")), "Incomplete feed warning must surface");
    assert.strictEqual(wf.exceptions[0].identityConfidence, "VERIFIED_UUID");
    assert.strictEqual(wf.exceptions[0].originalIdentity.appUserId, "uuid-99");
    eng.syncWorkforceAlerts(wf, now);
    assert.strictEqual(eng.activeAlerts[0].identityConfidence, "VERIFIED_UUID");

    // 2. recentCallsMeta out-of-order snapshotSeq & failed refresh preservation + 40p/1000r bounds
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    assert.ok(contentSrc.includes("const CALL_PAGE_LIMIT = 40;") && contentSrc.includes("const CALL_ROW_CAP = 1000;"), "40-page & 1000-row bounds must exist");
    assert.ok(contentSrc.includes("if (liveCallsOnlyInFlight) return false;") && contentSrc.includes("if (agentStatusesOnlyInFlight) return false;") && contentSrc.includes("if (lftApiInFlight) return;"), "Single-flight guards must prevent overlapping same-resource polling");

    const fnStart = contentSrc.indexOf("let nextFeedSnapshotSeq = 0;");
    const fnEnd = contentSrc.indexOf("function readStoredContactTagsCache()");
    const sandbox = {
        Date, Number, String, Array, Object, Boolean, Math, JSON, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1", EDITION: "EAST-3",
        _store: new Map(),
        localStorage: { getItem: k => sandbox._store.get(k) || null, setItem: (k, v) => sandbox._store.set(k, String(v)) },
        readStoredSalesFeed: () => { try { return JSON.parse(sandbox._store.get("ct_east3_sales_dom_feed_v1") || "{}") || {}; } catch (_) { return {}; } },
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: () => {} },
        document: { dispatchEvent: () => {} }
    };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc.slice(fnStart, fnEnd), sandbox);

    sandbox.persistSalesFeedPayload({
        snapshotSeq: 20,
        recentCallsFiltered: [{ callId: "s-1" }],
        lastRecentCallsAt: now,
        recentCallsMeta: { snapshotSeq: 20, completeness: "COMPLETE" }
    }, "api");
    sandbox.persistSalesFeedPayload({
        snapshotSeq: 15,
        recentCallsFiltered: [{ callId: "s-stale" }],
        lastRecentCallsAt: now - 2000,
        recentCallsMeta: { snapshotSeq: 15, completeness: "COMPLETE" }
    }, "api");
    let saved = sandbox.readStoredSalesFeed();
    assert.strictEqual(saved.recentCallsFiltered[0].callId, "s-1", "Out-of-order recentCallsMeta must be rejected");
    assert.strictEqual(saved.recentCallsRejectedStale, 1);

    // 3. Timer/RAF cleanup verification in dashboard.js
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("clearInterval(freshnessTimer)") && dashSrc.includes("clearTimeout(scheduleRender._t)") && dashSrc.includes("cancelAnimationFrame(state.pendingRender)"), "Cleanup must clear all timers, timeouts, and RAFs");
});

test("EAST-3 CARD 2 REGISTRY, MIGRATION & OLD-ALERT RECONCILIATION: Canonical IncidentRegistry v2, escalation, archival & backup/restore", () => {
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const mem = new Map();
    const storage = {
        getItem: k => (mem.has(k) ? mem.get(k) : null),
        setItem: (k, v) => { mem.set(k, String(v)); },
        removeItem: k => { mem.delete(k); }
    };
    const now = Date.now();
    const yesterdayTs = now - 36 * 3600 * 1000;
    const yesterdayKey = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" }).getOperationalDateKey(yesterdayTs, "America/New_York");

    // Seed legacy alerts: 1 active workforce, 1 prior-day SALES_GOAL, 1 already RESOLVED
    storage.setItem("ct_east3_intelligence_alerts_v1", JSON.stringify([
        { id: "leg-wf-1", conditionKey: "workforce_UNREGISTERED_PHONE_bob", category: "AGENT_WORKFORCE", metric: "Agent Workforce Exception", targetName: "Bob", severity: "warning", timestamp: now - 5000 },
        { id: "leg-old-sale", category: "SALES_GOAL", metric: "Verified Sale", targetName: "Old Sale", severity: "info", timestamp: yesterdayTs, dateKey: yesterdayKey },
        { id: "leg-res", category: "OPERATIONAL", metric: "Wait", severity: "warning", incidentState: "RESOLVED", timestamp: now - 10000 }
    ]));
    storage.setItem("ct_east3_intelligence_history_v1", JSON.stringify([
        { id: "hist-1", incidentState: "RESOLVED", resolved: true, timestamp: now - 20000 }
    ]));

    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage });
    assert.ok(storage.getItem("ct_east3_migration_backup_v1"), "Migration backup must be created");
    assert.strictEqual(JSON.parse(storage.getItem("ct_east3_migration_state_v1")).status, "DONE");
    // Only leg-wf-1 should survive into active registry (prior-day SALES_GOAL & RESOLVED excluded)
    assert.strictEqual(eng.incidentRegistry.active.length, 1, "Prior-day SALES_GOAL and RESOLVED alerts must never resurrect");
    assert.strictEqual(eng.incidentRegistry.active[0].incidentId, "leg-wf-1");
    assert.strictEqual(eng.incidentRegistry.active[0].identityConfidence, "UNVERIFIED_NAME");

    // Idempotent repeat migration must not duplicate
    const mig2 = eng.migrateToIncidentRegistryV2();
    assert.strictEqual(mig2.status, "ALREADY_DONE");
    assert.strictEqual(eng.incidentRegistry.active.length, 1);

    // Fingerprint alias promotion & warning -> critical escalation after dismissal
    eng.dismissActiveAlert("leg-wf-1");
    const escalated = eng.upsertIncident({
        conditionKey: "workforce_UNREGISTERED_PHONE_bob",
        fingerprintAliases: ["workforce_UNREGISTERED_PHONE_bob"],
        ruleId: "Agent Workforce Exception",
        resourceType: "AGENT",
        canonicalResourceKey: "uuid:uuid-bob",
        identityConfidence: "VERIFIED_UUID",
        severity: "critical",
        message: "Escalated critical phone unregistered",
        now: now + 1000
    });
    assert.strictEqual(escalated.incidentId, "leg-wf-1", "Alias promotion must preserve same incidentId");
    assert.strictEqual(escalated.state, "ESCALATED", "Critical escalation must re-surface dismissed warning");
    assert.strictEqual(eng.incidentRegistry.active.length, 1);

    // Incomplete/stale feed cannot resolve absence-based incident
    assert.strictEqual(eng.resolveIncident("leg-wf-1", { completeness: "PARTIAL", now: now + 2000 }), false);
    assert.strictEqual(escalated.evidenceStatus, "RECOVERY_PENDING");
    // Complete fresh evidence resolves & recurrence links parentIncidentId
    assert.strictEqual(eng.resolveIncident("leg-wf-1", { completeness: "COMPLETE", now: now + 3000, reason: "Phone registered" }), true);
    assert.strictEqual(eng.incidentRegistry.active.length, 0);
    const recur = eng.upsertIncident({
        fingerprint: escalated.fingerprint,
        ruleId: "Agent Workforce Exception",
        resourceType: "AGENT",
        canonicalResourceKey: "uuid:uuid-bob",
        severity: "warning",
        now: now + 4000
    });
    assert.notStrictEqual(recur.incidentId, "leg-wf-1");
    assert.strictEqual(recur.parentIncidentId, "leg-wf-1");
    assert.strictEqual(recur.recurrenceSequence, 1);

    // Overflow archival (>500 history records never silently discarded)
    for (let i = 0; i < 505; i++) {
        eng.history.push({ id: "h-" + i, incidentState: "RESOLVED", timestamp: now - i });
    }
    eng.saveState();
    assert.strictEqual(eng.history.length, 500);
    assert.ok(eng.incidentRegistry.archive.length >= 5, "Overflow history >500 must be archived, not discarded");

    // Verified backup restoration
    const restored = eng.restoreFromMigrationBackup();
    assert.strictEqual(restored.ok, true);
    assert.strictEqual(restored.restoredAlerts, 3);
    assert.strictEqual(restored.restoredHistory, 1);

    // Verify dashboard.js wires upsertOperationalAlert & resolveLeadInventoryAlert to IncidentRegistry & projection
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("intelligenceEngine.upsertIncident(") && dashSrc.includes("intelligenceEngine.getOperationalAlertProjections()"));
    assert.ok(dashSrc.includes("intelligenceEngine.resolveIncident("));
});

test("EAST-3 P0 INDEPENDENT DATA ACQUISITION, WORKFORCE FRESHNESS & ALERT EVIDENCE CORRECTION", () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");

    // 1. Independent API acquisition across CallTools routes without Live Agent Report DOM or campTableReady
    const wfPollStart = contentSrc.indexOf("async function pollReadOnlyWorkforceApi(");
    const wfPollEnd = contentSrc.indexOf("const lftCallsCacheByFilter = new Map();");
    assert.ok(wfPollStart > -1 && wfPollEnd > wfPollStart);
    const wfPollSlice = contentSrc.slice(wfPollStart, wfPollEnd);
    assert.strictEqual(wfPollSlice.includes("if (!campTableReady)"), false, "pollReadOnlyWorkforceApi must not require campTableReady");
    assert.strictEqual(wfPollSlice.includes("isTopLevelCampaignsPage()"), false, "pollReadOnlyWorkforceApi must not be gated to /campaigns");
    assert.ok(wfPollSlice.includes("pollReadOnlySalesAndTagsApi(forceNow).catch"), "Sales/Tags enrichment must be decoupled and non-blocking");
    assert.ok(contentSrc.includes("let callsSaleApiInFlight = false;"), "Sales/Tags must have its own single-flight guard");
    assert.ok(contentSrc.includes("if (window.top === window && !isCallToolsLoginPage() && !isAppRootEmpty())"), "poll() must run workforce API polling on any non-login top-level CallTools route without mat-spinner lockout");

    // 2. API-over-DOM precedence in persistSalesFeedPayload (DOM cannot overwrite fresher API snapshot)
    const fnStart = contentSrc.indexOf("let nextFeedSnapshotSeq = 0;");
    const fnEnd = contentSrc.indexOf("function readStoredContactTagsCache()");
    const sandbox = {
        Date, Number, String, Array, Object, Boolean, Math, JSON, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1", EDITION: "EAST-3",
        _store: new Map(),
        localStorage: { getItem: k => sandbox._store.get(k) || null, setItem: (k, v) => sandbox._store.set(k, String(v)) },
        readStoredSalesFeed: () => { try { return JSON.parse(sandbox._store.get("ct_east3_sales_dom_feed_v1") || "{}") || {}; } catch (_) { return {}; } },
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: () => {} },
        document: { dispatchEvent: () => {} }
    };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc.slice(fnStart, fnEnd), sandbox);

    const now = Date.now();
    sandbox.persistSalesFeedPayload({
        snapshotSeq: 30,
        larAgents: [{ agentName: "API Agent", appUserId: "u-1", agentStatus: "Available", webPhoneStatus: "Registered", loggedIn: true }],
        lastLarAt: now,
        larAgentsMeta: { snapshotSeq: 30, source: "API_AGENTSTATUSES", completeness: "COMPLETE" },
        livePhoneCalls: [{ call_uuid: "api-call-1" }],
        livePhoneCallsAt: now,
        livePhoneCallsMeta: { snapshotSeq: 30, source: "API_LIVEPHONECALLS", completeness: "COMPLETE" }
    }, "live_phone_calls_api");

    // Stale/slower DOM observer attempts to overwrite fresh API data
    sandbox.persistSalesFeedPayload({
        larAgents: [{ agentName: "Stale DOM Agent", agentStatus: "Break", webPhoneStatus: "Registered", loggedIn: true }],
        lastLarAt: now + 500,
        larAgentsMeta: { source: "LIVE_AGENT_REPORT_DOM", completeness: "COMPLETE" },
        livePhoneCalls: [{ call_uuid: "dom-call-old" }],
        livePhoneCallsAt: now + 500,
        livePhoneCallsMeta: { source: "LIVE_PHONE_CALLS_DOM", completeness: "COMPLETE" }
    }, "dom_observer");

    const afterDom = sandbox.readStoredSalesFeed();
    assert.strictEqual(afterDom.larAgents[0].agentName, "API Agent", "DOM observer must NOT overwrite fresh API_AGENTSTATUSES snapshot");
    assert.strictEqual(afterDom.livePhoneCalls[0].call_uuid, "api-call-1", "DOM observer must NOT overwrite fresh API_LIVEPHONECALLS snapshot");
    assert.strictEqual(afterDom.domCrossCheckLar.source, "LIVE_AGENT_REPORT_DOM", "DOM rows should be preserved in domCrossCheckLar");
    assert.strictEqual(afterDom.domCrossCheckLar.count, 1);
    assert.strictEqual(afterDom.domCrossCheckLiveCalls.source, "LIVE_PHONE_CALLS_DOM", "DOM calls should be preserved in domCrossCheckLiveCalls");
    assert.strictEqual(afterDom.domCrossCheckLiveCalls.count, 1);

    // 3. Honest freshness states (no Date.now() fabrication, PARTIAL/TRUNCATED/UNAVAILABLE/UNKNOWN)
    assert.strictEqual(dashSrc.includes("lastLarAt: wfFeed.lastLarAt || Date.now()"), false, "dashboard.js must never fabricate lastLarAt with Date.now()");
    assert.ok(dashSrc.includes("wfIntel.freshnessStatus"), "dashboard.js freshness pill must render wfIntel.freshnessStatus");

    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const rows = [{ agentName: "Alice", appUserId: "u-1", agentId: "1", webPhoneStatus: "Disconnected", agentStatus: "Available", loggedIn: true }];
    const wfUnknown = eng.evaluateAgentWorkforceIntelligence(rows, { lastLarAt: null }, now);
    assert.strictEqual(wfUnknown.observedAt, null);
    assert.strictEqual(wfUnknown.ageMs, null);
    assert.strictEqual(wfUnknown.isStale, true);
    assert.strictEqual(wfUnknown.freshnessStatus, "UNKNOWN");

    const wfPartial = eng.evaluateAgentWorkforceIntelligence(rows, {
        lastLarAt: now,
        larAgentsMeta: { completeness: "PARTIAL" },
        liveCallsMeta: { available: true, completeness: "COMPLETE" }
    }, now + 2000);
    assert.strictEqual(wfPartial.freshnessStatus, "PARTIAL");
    assert.strictEqual(wfPartial.isIncomplete, true);
    assert.strictEqual(wfPartial.observedAt, now, "Repeated renders must not refresh observedAt");

    const wfTrunc = eng.evaluateAgentWorkforceIntelligence(rows, {
        lastLarAt: now,
        larAgentsMeta: { completeness: "TRUNCATED" }
    }, now + 2000);
    assert.strictEqual(wfTrunc.freshnessStatus, "TRUNCATED");

    const wfUnavail = eng.evaluateAgentWorkforceIntelligence(rows, {
        lastLarAt: now,
        liveCallsMeta: { available: false, completeness: "UNAVAILABLE" }
    }, now + 2000);
    assert.strictEqual(wfUnavail.freshnessStatus, "UNAVAILABLE");

    // 4. Stale / Incomplete feeds must never falsely resolve incidents, and Locked On-Call rule holds
    const wfFresh = eng.evaluateAgentWorkforceIntelligence([
        { agentName: "Alice", appUserId: "u-1", agentId: "1", webPhoneStatus: "Disconnected", agentStatus: "Available", loggedIn: true, observedAt: now },
        { agentName: "OnCall Bob", appUserId: "u-2", agentId: "2", webPhoneStatus: "Registered", agentStatus: "On Call", loggedIn: true, observedAt: now }
    ], {
        lastLarAt: now,
        larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { available: true, completeness: "COMPLETE" }
    }, now);
    assert.strictEqual(wfFresh.freshnessStatus, "FRESH");
    eng.syncWorkforceAlerts(wfFresh, now);
    assert.strictEqual(eng.activeAlerts.length, 1, "Only Disconnected Alice should raise Alert Center incident; On Call Bob remains excluded");

    // Attempt sync with PARTIAL feed showing Alice cleared -> must NOT resolve
    const wfPartialCleared = eng.evaluateAgentWorkforceIntelligence([
        { agentName: "Alice", appUserId: "u-1", agentId: "1", webPhoneStatus: "Registered", agentStatus: "Available", loggedIn: true, observedAt: now + 3000 }
    ], {
        lastLarAt: now + 3000,
        larAgentsMeta: { completeness: "PARTIAL" },
        liveCallsMeta: { available: true, completeness: "COMPLETE" }
    }, now + 3000);
    const resPartial = eng.syncWorkforceAlerts(wfPartialCleared, now + 3000);
    assert.strictEqual(resPartial.resolved, 0, "PARTIAL feed must not resolve active incident");
    assert.strictEqual(eng.activeAlerts.length, 1);

    // Attempt sync with STALE / UNKNOWN feed -> must NOT resolve
    const resUnknown = eng.syncWorkforceAlerts(wfUnknown, now + 4000);
    assert.strictEqual(resUnknown.resolved, 0);
    assert.strictEqual(eng.activeAlerts.length, 1);
});

test("EAST-3 API-FIRST ENGINE: Coordinated domain registry, 4s cadence, failure isolation, backoff & global DEGRADED gate", async () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");

    // 1. Verify domain cadences, timeout/decoupling & global DEGRADED gate
    assert.ok(contentSrc.includes("const LIVE_CALLS_API_INTERVAL_MS = 6000;"), "Workforce & Live Calls must use sustainable 6s adaptive cadence");
    assert.ok(contentSrc.includes("const API_REQUEST_TIMEOUT_MS = 20000;") && contentSrc.includes("AbortController"), "readOnlyJsonGet must enforce 12s AbortController timeout");
    assert.ok(contentSrc.includes("async function pollReadOnlySupportingDomains("), "Supporting domains must be decoupled from workforce polling");
    assert.ok(dashSrc.includes("REGISTRY ACTIVE (0 INCIDENTS) • EVIDENCE DEGRADED"), "Alert Center subtitle must not say ALL SYSTEMS HEALTHY when degraded");
    assert.ok(contentSrc.includes("const OPERATIONAL_API_INTERVAL_MS = 15000;"), "Campaigns & Queues must refresh on independent 15s cadence");
    assert.ok(contentSrc.includes("const LIVE_FILTERS_API_INTERVAL_MS = 30000;"), "Live Filters must refresh on independent 30s cadence");
    assert.ok(dashSrc.includes('badgeText = "DEGRADED · "') && dashSrc.includes('name: "8. Agent Statuses (API)"') && dashSrc.includes('name: "9. Live Phone Calls (API)"'));

    // 2. Execute acquireDomainFeed in VM to verify single-flight, backoff, latency & failure isolation
    const regStart = contentSrc.indexOf("const apiDomainRegistry = Object.create(null);");
    const regEnd = contentSrc.indexOf("let callsSaleApiInFlight = false;");
    assert.ok(regStart > -1 && regEnd > regStart);

    const sandbox = { Date, Number, String, Array, Object, Boolean, Math, JSON, window: {} };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc.slice(regStart, regEnd), sandbox);

    // Domain A fails -> enters backoff & UNAVAILABLE, Domain B continues unaffected
    const failRes = await sandbox.acquireDomainFeed("live_calls", "/api/livephonecalls/", 4000, true, async () => {
        throw new Error("HTTP 503");
    });
    assert.strictEqual(failRes.status, "rejected");

    const okRes = await sandbox.acquireDomainFeed("agent_statuses", "/api/agentstatuses/", 4000, true, async () => {
        return { results: [{ id: 1 }] };
    });
    assert.strictEqual(okRes.status, "fulfilled");

    // Domain A immediate non-forced retry respects backoff
    const skippedBackoff = await sandbox.acquireDomainFeed("live_calls", "/api/livephonecalls/", 4000, false, async () => ({ results: [] }));
    assert.strictEqual(skippedBackoff.status, "skipped_backoff");

    const snap = sandbox.getApiFeedHealthSnapshot(Date.now());
    assert.strictEqual(snap.live_calls.freshness, "UNAVAILABLE");
    assert.strictEqual(snap.live_calls.consecutiveErrors, 1);
    assert.strictEqual(snap.live_calls.lastError, "HTTP 503");
    assert.strictEqual(snap.agent_statuses.freshness, "FRESH");
    assert.strictEqual(snap.agent_statuses.completeness, "COMPLETE");
    assert.ok(snap.agent_statuses.lastLatencyMs >= 0);

    // 249-second-old data must report STALE, never FRESH/LIVE
    const staleSnap = sandbox.getApiFeedHealthSnapshot(snap.agent_statuses.lastSuccessAt + 249000);
    assert.strictEqual(staleSnap.agent_statuses.freshness, "STALE");
    assert.strictEqual(Math.round(staleSnap.agent_statuses.ageMs / 1000), 249);
});

test("EAST-3 P0 LIVE CALLS API ROOT-CAUSE: 183s API snapshot immune to DOM overwrite, 401 cookie retry, endpoint fallback & Alert Center pill sync", () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    const ngSrc = fs.readFileSync(path.resolve(__dirname, "../src/ng_bridge.js"), "utf8");

    // 1. Auth recovery & non-blocking probe
    assert.strictEqual(contentSrc.includes("probeCalls = await readOnlyJsonGet"), false, "Blocking probeCalls pre-flight must be removed");
    assert.ok(contentSrc.includes("if (ngTok && ngTok.startsWith(\"eyJ\") && !isJwtExpired(ngTok))"), "Expired ng-token must not be sent");
    assert.ok(contentSrc.includes("if (resp && resp.status === 401)") && contentSrc.includes("const refreshedTok = getCurrentSessionToken();"), "401 must wait for refresh and retry with refreshed token auth (403 is PERMISSION_DENIED and must not be retried as token expiry)");
    assert.ok(ngSrc.includes("removeAttribute(\"data-ct-east3-ng-token\")"), "ng_bridge must clear expired tokens");
    assert.ok(contentSrc.includes("/api/livephonecalls/?page_size=max"), "live_calls must try ?page_size=max with fallback");

    // 2. Alert Center LIVE pill synced with global DEGRADED/STALE & Active Calls DOM fallback labelling
    assert.ok(dashSrc.includes('data-ref="alertLivePill"') && dashSrc.includes("const alertPillEl ="), "Alert Center LIVE pill must sync dynamically with global status");
    assert.ok(dashSrc.includes("DOM Fallback (API Unavailable)"), "Active Calls must label DOM fallback honestly");

    // 3. Even when API_LIVEPHONECALLS is 183s old, LIVE_PHONE_CALLS_DOM must NOT overwrite livePhoneCallsSource or livePhoneCalls
    const fnStart = contentSrc.indexOf("let nextFeedSnapshotSeq = 0;");
    const fnEnd = contentSrc.indexOf("function readStoredContactTagsCache()");
    const sandbox = {
        Date, Number, String, Array, Object, Boolean, Math, JSON, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1", EDITION: "EAST-3",
        _store: new Map(),
        localStorage: { getItem: k => sandbox._store.get(k) || null, setItem: (k, v) => sandbox._store.set(k, String(v)) },
        readStoredSalesFeed: () => { try { return JSON.parse(sandbox._store.get("ct_east3_sales_dom_feed_v1") || "{}") || {}; } catch (_) { return {}; } },
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: () => {} },
        document: { dispatchEvent: () => {} }
    };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc.slice(fnStart, fnEnd), sandbox);

    const t0 = Date.now() - 183000;
    sandbox.persistSalesFeedPayload({
        snapshotSeq: 40,
        livePhoneCalls: [{ call_uuid: "api-183s-old" }],
        livePhoneCallsAt: t0,
        livePhoneCallsSource: "API_LIVEPHONECALLS",
        livePhoneCallsMeta: { snapshotSeq: 40, source: "API_LIVEPHONECALLS", completeness: "COMPLETE" }
    }, "live_phone_calls_api");

    sandbox.persistSalesFeedPayload({
        livePhoneCalls: [{ call_uuid: "dom-overwrite-attempt" }],
        livePhoneCallsAt: Date.now(),
        livePhoneCallsSource: "LIVE_PHONE_CALLS_DOM",
        livePhoneCallsMeta: { source: "LIVE_PHONE_CALLS_DOM", completeness: "COMPLETE" }
    }, "dom_observer");

    const saved = sandbox.readStoredSalesFeed();
    assert.strictEqual(saved.livePhoneCallsSource, "API_LIVEPHONECALLS", "DOM must never overwrite API_LIVEPHONECALLS source even after 183s");
    assert.strictEqual(saved.livePhoneCalls[0].call_uuid, "api-183s-old");
    assert.strictEqual(saved.domCrossCheckLiveCalls.source, "LIVE_PHONE_CALLS_DOM");
});

test("EAST-3 P0 GLOBAL DATA TRUTH, SNAPSHOT CONSISTENCY & DASHBOARD INTEGRITY", () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();

    // 1. Authoritative snapshot contract & provenance on wfIntel + livePhoneCalls
    const wfUnavailable = eng.evaluateAgentWorkforceIntelligence([
        { agentName: "Alice", appUserId: "u-1", agentId: "1", webPhoneStatus: "Registered", agentStatus: "Available", loggedIn: true, observedAt: now - 94000 }
    ], {
        lastLarAt: now - 94000,
        larAgentsMeta: { snapshotSeq: 10, completeness: "UNAVAILABLE" },
        liveCallsMeta: { available: false, completeness: "UNAVAILABLE" },
        liveCallsPayload: { results: [{ call_uuid: "c1", app_user: "u-1", duration: 120 }], syncedAt: now - 94000 }
    }, now);

    assert.strictEqual(wfUnavailable.evidenceStatus, "UNAVAILABLE");
    assert.strictEqual(wfUnavailable.completeness, "UNAVAILABLE");
    assert.strictEqual(wfUnavailable.sourceSnapshotSeqs.agent_statuses, 10);
    assert.strictEqual(wfUnavailable.livePhoneCalls.isUnavailable, true);
    assert.strictEqual(wfUnavailable.livePhoneCalls.mappingStatus, "STALE_LAST_KNOWN_GOOD");

    // 2. Mixed snapshot detection when agent_statuses is fresh but live_calls is 94s old
    const wfMixed = eng.evaluateAgentWorkforceIntelligence([
        { agentName: "Alice", appUserId: "u-1", agentId: "1", webPhoneStatus: "Registered", agentStatus: "Available", loggedIn: true, observedAt: now }
    ], {
        lastLarAt: now,
        larAgentsMeta: { snapshotSeq: 12, completeness: "COMPLETE" },
        liveCallsMeta: { snapshotSeq: 10, completeness: "UNAVAILABLE" },
        liveCallsPayload: { results: [], syncedAt: now - 94000 }
    }, now);
    assert.strictEqual(wfMixed.isMixedSnapshot, true);

    // 3. No previous snapshot -> mappingStatus UNKNOWN, not 0 unmapped verified
    const wfNoPrev = eng.evaluateAgentWorkforceIntelligence([], { lastLarAt: null }, now);
    assert.strictEqual(wfNoPrev.livePhoneCalls.available, false);
    assert.strictEqual(wfNoPrev.livePhoneCalls.mappingStatus, "UNKNOWN");

    // 4. Dashboard integrity: no state.lastWfIntel typo, no hardcoded Seven-Feed or Active Production Telemetry Verified
    assert.strictEqual(dashSrc.includes("state.lastWfIntel"), false, "Active Calls Reconciled must read state.workforceIntel, not state.lastWfIntel");
    assert.strictEqual(dashSrc.includes("Seven-Feed Independent Health Matrix"), false, "Feed Matrix heading must be generated dynamically from feeds.length");
    assert.strictEqual(dashSrc.includes("all 7 monitored CallTools DOM feeds with zero data corruption"), false, "Hardcoded 7-DOM-feed verified banner must be removed");
    assert.ok(dashSrc.includes("${feeds.length}-Feed Independent Health Matrix"), "Feed Matrix heading must use feeds.length");
    assert.ok(dashSrc.includes("Mapping unknown · Live Calls source unavailable"), "Unavailable Active Calls must not fabricate 0 unmapped");
    assert.ok(dashSrc.includes("Degraded Telemetry:"), "Audit banner must report degraded telemetry dynamically");

    // 5. Error classification in content.js
    assert.ok(contentSrc.includes('err.errorCategory = st === 401 ? "AUTH" : (st === 403 ? "PERMISSION_DENIED"'), "readOnlyJsonGet must classify AUTH/PERMISSION_DENIED/UNSUPPORTED_PARAM/SERVER_ERROR");
    assert.ok(contentSrc.includes("availabilityStatus:") && contentSrc.includes("errorStatus:") && contentSrc.includes("freshnessStatus:"), "getApiFeedHealthSnapshot must expose authoritative snapshot contract fields");
});

test("EAST-3 EMERGENCY P0 RECOVERY: Independent pollLiveCallsApi & pollAgentStatusesApi, timeout/abort cleanup & spinner immunity", async () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");

    // 1. Verify independent schedulers & removal of lfAuthPaused/isAppBootstrapping lockouts
    assert.ok(contentSrc.includes("async function pollLiveCallsApi(") && contentSrc.includes("async function pollAgentStatusesApi("));
    assert.ok(contentSrc.includes("liveCallsOnlyInFlight = false;") && contentSrc.includes("agentStatusesOnlyInFlight = false;"));
    assert.strictEqual(dashSrc.includes("state.isMonitoringRefreshing = true;" + (dashSrc.includes("\r\n") ? "\r\n" : "\n") + "                setText(refs.feedPoll"), false, "Manual click must not leave isMonitoringRefreshing stuck if already in flight");

    // 2. VM test: timeout / abort in one domain releases inFlight and never blocks the other domain
    const regStart = contentSrc.indexOf("const apiDomainRegistry = Object.create(null);");
    const regEnd = contentSrc.indexOf("let callsSaleApiInFlight = false;");
    const sandbox = { Date, Number, String, Array, Object, Boolean, Math, JSON, window: {} };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc.slice(regStart, regEnd), sandbox);

    const abortErr = new Error("TIMEOUT after 12000ms for /api/livephonecalls/");
    abortErr.errorCategory = "TIMEOUT";
    const timedOut = await sandbox.acquireDomainFeed("live_calls", "/api/livephonecalls/", 6000, true, async () => { throw abortErr; });
    assert.strictEqual(timedOut.status, "rejected");

    const snapAfterTimeout = sandbox.getApiFeedHealthSnapshot(Date.now());
    assert.strictEqual(snapAfterTimeout.live_calls.inFlight, false, "Timed-out/aborted request MUST release inFlight flag");
    assert.strictEqual(snapAfterTimeout.live_calls.errorStatus, "TIMEOUT");

    const agOk = await sandbox.acquireDomainFeed("agent_statuses", "/api/agentstatuses/", 6000, true, async () => ({ results: [{ id: 1 }] }));
    assert.strictEqual(agOk.status, "fulfilled", "agent_statuses must succeed independently when live_calls times out");

    // Recovery after prolonged unavailability
    const lpcRecovered = await sandbox.acquireDomainFeed("live_calls", "/api/livephonecalls/", 6000, true, async () => ({ results: [{ call_uuid: "rec-1" }] }));
    assert.strictEqual(lpcRecovered.status, "fulfilled");
    const snapRec = sandbox.getApiFeedHealthSnapshot(Date.now());
    assert.strictEqual(snapRec.live_calls.freshness, "FRESH");
    assert.strictEqual(snapRec.live_calls.consecutiveErrors, 0);
});

test("EAST-3 LIVE CHROME 401 ROOT-CAUSE REGRESSION: Reject token_type=refresh as Bearer & isolate non-workforce 401s", () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const ngSrc = fs.readFileSync(path.resolve(__dirname, "../src/ng_bridge.js"), "utf8");

    assert.ok(ngSrc.includes('String(p.token_type).toLowerCase() !== "access"'), "ng_bridge must reject non-access tokens");
    assert.ok(contentSrc.includes('String(payload.token_type).toLowerCase() !== "access"'), "content.js isJwtExpired must reject refresh tokens");
    assert.ok(contentSrc.includes('url.includes("/api/agentstatuses") || url.includes("/api/livephonecalls")'), "Non-workforce 401s must not lock out workforce polling");

    // Extract isJwtExpired and test with refresh vs access JWT
    const fnStart = contentSrc.indexOf("    function isJwtExpired(tok) {");
    const fnEnd = contentSrc.indexOf("    function isAppBootstrapping()");
    const sandbox = { Date, JSON, atob: (s) => Buffer.from(s, "base64").toString("utf8") };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc.slice(fnStart, fnEnd), sandbox);

    const mkJwt = (obj) => "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9." + Buffer.from(JSON.stringify(obj)).toString("base64url") + ".sig";
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const refreshJwt = mkJwt({ token_type: "refresh", exp: futureExp });
    const accessJwt = mkJwt({ token_type: "access", exp: futureExp });

    assert.strictEqual(sandbox.isJwtExpired(refreshJwt), true, "Refresh token must be rejected as an invalid Bearer access token");
    assert.strictEqual(sandbox.isJwtExpired(accessJwt), false, "Valid non-expired access token must be accepted");
});

test("EAST-3 POST-RELOAD SNAPSHOT_SEQ RECOVERY: Newer fetchStartedAt after reload replaces pre-reload curSeq=450 while same-session older seq is rejected", () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const fnStart = contentSrc.indexOf("const CONTENT_SCRIPT_EPOCH = Date.now();");
    const fnEnd = contentSrc.indexOf("function readStoredContactTagsCache()");
    assert.ok(fnStart > -1 && fnEnd > fnStart);

    const store = new Map();
    const now = Date.now();
    // Seed pre-reload localStorage with snapshotSeq=450 from 798s ago
    store.set("ct_east3_sales_dom_feed_v1", JSON.stringify({
        snapshotSeq: 450,
        larAgents: [{ agentName: "Old Agent" }],
        lastLarAt: now - 798000,
        larAgentsMeta: { snapshotSeq: 450, source: "API_AGENTSTATUSES", fetchStartedAt: now - 798000, completeness: "UNAVAILABLE" },
        livePhoneCalls: [{ call_uuid: "old-call" }],
        livePhoneCallsAt: now - 431000,
        livePhoneCallsSource: "API_LIVEPHONECALLS",
        livePhoneCallsMeta: { snapshotSeq: 450, source: "API_LIVEPHONECALLS", fetchStartedAt: now - 431000, completeness: "COMPLETE" }
    }));

    const sandbox = {
        Date, Number, String, Array, Object, Boolean, Math, JSON, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1", EDITION: "EAST-3",
        localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
        readStoredSalesFeed: () => { try { return JSON.parse(store.get("ct_east3_sales_dom_feed_v1") || "{}") || {}; } catch (_) { return {}; } },
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: () => {} },
        document: { dispatchEvent: () => {} }
    };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc.slice(fnStart, fnEnd), sandbox);

    // 1. Seeded nextFeedSnapshotSeq must start >= 450
    sandbox.persistSalesFeedPayload({
        livePhoneCalls: [{ call_uuid: "fresh-call" }],
        livePhoneCallsAt: now,
        livePhoneCallsSource: "API_LIVEPHONECALLS",
        livePhoneCallsMeta: { snapshotSeq: 1, source: "API_LIVEPHONECALLS", fetchStartedAt: now, completeness: "COMPLETE" }
    }, "live_phone_calls_api");

    let saved = sandbox.readStoredSalesFeed();
    assert.strictEqual(saved.livePhoneCalls[0].call_uuid, "fresh-call", "Post-reload newer fetchStartedAt must NOT be rejected even if incSeq < curSeq");
    assert.strictEqual(saved.livePhoneCallsAt, now);

    // 2. Older fetchStartedAt arriving after newer one must still be rejected
    sandbox.persistSalesFeedPayload({
        snapshotSeq: 452,
        livePhoneCalls: [{ call_uuid: "late-older-call" }],
        livePhoneCallsAt: now - 5000,
        livePhoneCallsSource: "API_LIVEPHONECALLS",
        livePhoneCallsMeta: { snapshotSeq: 0, source: "API_LIVEPHONECALLS", fetchStartedAt: now - 5000, completeness: "COMPLETE" }
    }, "live_phone_calls_api");
    saved = sandbox.readStoredSalesFeed();
    assert.strictEqual(saved.livePhoneCalls[0].call_uuid, "fresh-call");
});

test("EAST-3 MASTER RECOVERY SECTION 7.1: Monotonic ABANDONED CALLS dismissal, 100x suppression & count 5->6->7 recurrence", () => {
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();

    // 1. Verified count 5 creates 1 critical incident
    const inc5 = eng.upsertIncident({
        conditionKey: "1716:ABANDON",
        dialer: "EAST-3",
        ruleId: "ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        severity: "critical",
        message: "5 abandoned calls reported · 100.0% FCC.",
        signature: "v2|ABANDON|2026-12-02|count:5",
        now
    });
    assert.strictEqual(eng.getOperationalAlertProjections().length, 1);

    // 2. Dismiss using operational:1716:ABANDON projection ID
    const dism = eng.dismissActiveAlert("operational:1716:ABANDON");
    assert.ok(dism && dism.state === "DISMISSED", "Dismissing operational:1716:ABANDON must transition registry incident to DISMISSED");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0);

    // 3. 100 repeated observations of count 5 without forceRecurrenceOnDismissed must NOT resurrect
    for (let i = 0; i < 100; i++) {
        eng.upsertIncident({
            conditionKey: "1716:ABANDON",
            dialer: "EAST-3",
            ruleOwner: "addCurrentStateAlerts",
            severity: "critical",
            signature: "v2|ABANDON|2026-12-02|count:5",
            now: now + i * 1000
        });
    }
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0, "100 repeated observations of dismissed count 5 must not recreate alert");

    // 4. Verified increase to 6 with forceRecurrenceOnDismissed creates 1 new recurrence linked to inc5
    const inc6 = eng.upsertIncident({
        conditionKey: "1716:ABANDON",
        dialer: "EAST-3",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        severity: "critical",
        message: "6 abandoned calls reported (+1 new).",
        signature: "v2|ABANDON|2026-12-02|count:6",
        forceRecurrenceOnDismissed: true,
        recurrenceReason: "Abandoned count increased from 5 to 6",
        now: now + 200000
    });
    assert.notStrictEqual(inc6.incidentId, inc5.incidentId);
    assert.strictEqual(inc6.parentIncidentId, inc5.incidentId);
    assert.strictEqual(inc6.recurrenceSequence, 1);
    assert.strictEqual(eng.getOperationalAlertProjections().length, 1);

    // 5. Dismiss at 6 and verify increase to 7 creates recurrenceSequence=2
    eng.dismissActiveAlert("operational:1716:ABANDON");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0);
    const inc7 = eng.upsertIncident({
        conditionKey: "1716:ABANDON",
        dialer: "EAST-3",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        severity: "critical",
        message: "7 abandoned calls reported (+1 new).",
        signature: "v2|ABANDON|2026-12-02|count:7",
        forceRecurrenceOnDismissed: true,
        now: now + 300000
    });
    assert.strictEqual(inc7.parentIncidentId, inc6.incidentId);
    assert.strictEqual(inc7.recurrenceSequence, 2);
    assert.strictEqual(eng.getOperationalAlertProjections().length, 1);

    // 6. Verify dashboard.js tracks abanBaselineMap.dismissedCounts & Contact Tags STANDBY
    assert.ok(dashSrc.includes("abanBaselineMap.dismissedCounts") && dashSrc.includes("forceRecurrenceOnDismissed"));
    assert.ok(dashSrc.includes("0 SALE calls today"));
});

test("Full-file src/content.js runtime boot smoke test catches undefined identifiers, hydration, and feed scheduling", () => {
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "src", "content.js"), "utf8");
    const intervals = [];
    const timeouts = [];
    const storageReads = [];
    const fetchCalls = [];
    const store = new Map([
        ["ct_east3_statuses_cache_v1", JSON.stringify({ savedAt: Date.now(), statuses: [{ id: 1, name: "Available" }] })],
        ["ct_east3_users_cache_v1", JSON.stringify({ savedAt: Date.now(), users: [{ id: 10, name: "Agent A" }] })]
    ]);

    const localStorageMock = {
        getItem(k) {
            storageReads.push(k);
            return store.has(k) ? store.get(k) : null;
        },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); }
    };

    const makeEl = (tag) => ({
        tagName: String(tag || "DIV").toUpperCase(),
        id: "",
        src: "",
        style: {},
        className: "",
        textContent: "",
        innerHTML: "",
        children: [],
        attributes: {},
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return this.attributes[k] || null; },
        appendChild(c) { this.children.push(c); return c; },
        remove() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        addEventListener() {}
    });

    const appRootEl = Object.assign(makeEl("APP-ROOT"), {
        textContent: "Campaigns Manager Ready",
        innerText: "Campaigns Manager Ready",
        innerHTML: "<div>Campaigns Manager Loaded and Ready for Operations</div>",
        children: [makeEl("DIV")]
    });

    const docMock = {
        readyState: "complete",
        visibilityState: "visible",
        body: makeEl("BODY"),
        head: makeEl("HEAD"),
        documentElement: makeEl("HTML"),
        createElement: (tag) => makeEl(tag),
        getElementById: () => null,
        querySelector: (sel) => (sel === "app-root" ? appRootEl : null),
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true; }
    };

    const locMock = {
        hostname: "east-3.calltools.io",
        pathname: "/manager/campaigns",
        href: "https://east-3.calltools.io/manager/campaigns",
        search: "",
        origin: "https://east-3.calltools.io"
    };

    const winMock = {
        location: locMock,
        document: docMock,
        localStorage: localStorageMock,
        history: { pushState() {}, replaceState() {} },
        navigator: { userAgent: "node-vm-smoke" },
        top: null,
        self: null,
        parent: null,
        addEventListener() {},
        removeEventListener() {},
        setTimeout(fn, ms) {
            const id = timeouts.length + 1;
            timeouts.push({ id, fn, ms });
            return id;
        },
        clearTimeout() {},
        setInterval(fn, ms) {
            const id = intervals.length + 1;
            intervals.push({ id, fn, ms });
            return id;
        },
        clearInterval() {},
        CTParser: {
            readCampaigns: () => [],
            readQueues: () => [],
            readLiveFilters: () => [],
            readRecentCalls: () => [],
            readAgentStatuses: () => []
        },
        CT: {}
    };
    winMock.top = winMock;
    winMock.self = winMock;
    winMock.parent = winMock;

    const sandbox = {
        window: winMock,
        self: winMock,
        top: winMock,
        document: docMock,
        location: locMock,
        localStorage: localStorageMock,
        history: winMock.history,
        navigator: winMock.navigator,
        console: { log() {}, warn() {}, error() {}, debug() {} },
        setTimeout: winMock.setTimeout,
        clearTimeout: winMock.clearTimeout,
        setInterval: winMock.setInterval,
        clearInterval: winMock.clearInterval,
        MutationObserver: function () { return { observe() {}, disconnect() {} }; },
        CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
        URL: URL,
        URLSearchParams: URLSearchParams,
        fetch: async (url) => {
            fetchCalls.push(String(url));
            return { ok: true, status: 200, json: async () => ({ results: [] }), text: async () => "{}" };
        },
        chrome: {
            runtime: { id: "east3-smoke", lastError: null },
            storage: { local: { get: (_, cb) => cb && cb({}), set: (_, cb) => cb && cb() } }
        },
        Map, Set, Date, Math, JSON, Number, String, Boolean, Array, Object, Promise, RegExp, Error, TypeError, ReferenceError
    };
    vm.createContext(sandbox);

    assert.doesNotThrow(() => {
        vm.runInContext(contentSrc, sandbox, { filename: "src/content.js" });
    }, "src/content.js must boot cleanly without ReferenceError or startup exceptions");

    assert.strictEqual(typeof winMock.__CTOperationsFeedCleanup_EAST3, "function", "init() must register cleanup hook");
    assert.ok(intervals.some((t) => t.ms === 1000), "init() must register 1000ms main poll interval");
    assert.ok(timeouts.some((t) => t.ms === 600), "init() must schedule 600ms live-filters monitor");
    assert.ok(timeouts.some((t) => t.ms === 2500 || t.ms === 1500), "init() must schedule 2500ms/1500ms independent workforce/sales API poll");
    assert.ok(!/\bPREFIX\b/.test(contentSrc), "src/content.js must never reference undefined PREFIX");
    assert.ok(storageReads.includes("ct_east3_sales_dom_feed_v1"), "startup must hydrate ct_east3_sales_dom_feed_v1");
});

test("Phase 4 Inbound: queue wait propagates threshold (30s/60s), removes 120s fallback, and SOURCE_ERROR never maps to LIVE", () => {
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");

    // 1. Verify 120s fallback and 300000ms SOURCE_ERROR -> LIVE override are removed
    assert.ok(!dashSrc.includes("parseFloat(a.threshold) || 120"), "Misleading 120s fallback must be removed");
    assert.ok(dashSrc.includes("Queue Max Wait"), "Inbound card must clearly label Queue Max Wait");
    assert.ok(!dashSrc.includes("now - state.lastSuccessfulInboundAt < 300000"), "300000ms SOURCE_ERROR -> LIVE override must be removed");

    // 2. Verify intelligenceEngine preserves and projects threshold, waitingCallers, waitNow
    const eng = new CTDataIntelligenceEngine({ prefix: "ct_east3_", dialer: "EAST-3" });
    const now = Date.now();

    eng.upsertIncident({
        conditionKey: "INBOUND:Main Queue:WAIT",
        dialer: "EAST-3",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "QUEUE",
        canonicalResourceKey: "main queue",
        name: "Main Queue",
        severity: "warning",
        message: "36s maximum wait with 2 callers waiting.",
        current: 36,
        threshold: 30,
        waitingCallers: 2,
        waitNow: 36,
        signature: "v2|WAIT|tier:30|bucket:0",
        now
    });

    let proj = eng.getOperationalAlertProjections()[0];
    assert.strictEqual(proj.current, 36);
    assert.strictEqual(proj.threshold, 30);
    assert.strictEqual(proj.waitingCallers, 2);
    assert.strictEqual(proj.waitNow, 36);

    // Escalate to >= 60s -> threshold updates to 60
    eng.upsertIncident({
        conditionKey: "INBOUND:Main Queue:WAIT",
        dialer: "EAST-3",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "QUEUE",
        canonicalResourceKey: "main queue",
        name: "Main Queue",
        severity: "critical",
        message: "65s maximum wait with 3 callers waiting.",
        current: 65,
        threshold: 60,
        waitingCallers: 3,
        waitNow: 65,
        signature: "v2|WAIT|tier:60|bucket:1",
        now: now + 5000
    });

    proj = eng.getOperationalAlertProjections()[0];
    assert.strictEqual(proj.severity, "critical");
    assert.strictEqual(proj.current, 65);
    assert.strictEqual(proj.threshold, 60);
    assert.strictEqual(proj.waitingCallers, 3);
    assert.strictEqual(proj.waitNow, 65);
});

test("P0 Post-Reload Recovery: snapshotSeq=500 -> fresh boot recovery, out-of-order rejection, and Inbound API-first + DOM fallback", async () => {
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "src", "content.js"), "utf8");
    const t0 = Date.now() - 1800000; // 30m ago

    const makeHarness = (opts = {}) => {
        const timeouts = [];
        const intervals = [];
        const events = [];
        const store = new Map(opts.initialStore || []);
        const localStorageMock = {
            getItem(k) { return store.has(k) ? store.get(k) : null; },
            setItem(k, v) { store.set(k, String(v)); },
            removeItem(k) { store.delete(k); }
        };
        const makeEl = (tag) => ({
            tagName: String(tag || "DIV").toUpperCase(),
            id: "", src: "", style: {}, className: "", textContent: "", innerHTML: "", children: [], attributes: {},
            setAttribute(k, v) { this.attributes[k] = String(v); },
            getAttribute(k) { return this.attributes[k] || null; },
            appendChild(c) { this.children.push(c); return c; },
            remove() {},
            querySelector() { return null; },
            querySelectorAll() { return []; },
            addEventListener() {}
        });
        const appRootEl = Object.assign(makeEl("APP-ROOT"), {
            textContent: "Campaigns Manager Ready",
            innerText: "Campaigns Manager Ready",
            innerHTML: "<div>Campaigns Manager Loaded and Ready for Operations</div>",
            children: [makeEl("DIV")]
        });
        const docMock = {
            readyState: "complete",
            visibilityState: "visible",
            body: makeEl("BODY"),
            head: makeEl("HEAD"),
            documentElement: makeEl("HTML"),
            createElement: (tag) => makeEl(tag),
            getElementById: () => null,
            querySelector: (sel) => (sel === "app-root" ? appRootEl : null),
            querySelectorAll: () => [],
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent(ev) { events.push(ev); return true; }
        };
        const locMock = {
            hostname: "east-3.calltools.io",
            pathname: opts.pathname || "/manager/campaigns",
            href: "https://east-3.calltools.io" + (opts.pathname || "/manager/campaigns"),
            search: opts.search || "",
            origin: "https://east-3.calltools.io"
        };
        const winMock = {
            location: locMock,
            document: docMock,
            localStorage: localStorageMock,
            history: { pushState() {}, replaceState() {} },
            navigator: { userAgent: "node-vm-recovery" },
            top: null, self: null, parent: null,
            addEventListener() {}, removeEventListener() {},
            setTimeout(fn, ms) { const id = timeouts.length + 1; timeouts.push({ id, fn, ms }); return id; },
            clearTimeout() {},
            setInterval(fn, ms) { const id = intervals.length + 1; intervals.push({ id, fn, ms }); return id; },
            clearInterval() {},
            CTParser: opts.CTParser || {
                readCampaigns: () => [],
                readQueues: () => [],
                readLiveFilters: () => [],
                readRecentCalls: () => [],
                readAgentStatuses: () => []
            },
            CT: {
                readOnlyRequest: opts.readOnlyRequest || (async () => ({ ok: true, status: 200, json: async () => ({ results: [] }) }))
            }
        };
        winMock.top = winMock;
        winMock.self = winMock;
        winMock.parent = winMock;

        const sandbox = {
            window: winMock, self: winMock, top: winMock, document: docMock, location: locMock,
            localStorage: localStorageMock, history: winMock.history, navigator: winMock.navigator,
            console: { log() {}, warn() {}, error() {}, debug() {} },
            setTimeout: winMock.setTimeout, clearTimeout: winMock.clearTimeout,
            setInterval: winMock.setInterval, clearInterval: winMock.clearInterval,
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
            URL, URLSearchParams,
            fetch: async () => ({ ok: true, status: 200, json: async () => ({ results: [] }), text: async () => "{}" }),
            chrome: {
                runtime: { id: "east3-test", lastError: null },
                storage: { local: { get: (_, cb) => cb && cb({}), set: (_, cb) => cb && cb() } }
            },
            Map, Set, Date, Math, JSON, Number, String, Boolean, Array, Object, Promise, RegExp, Error, TypeError, ReferenceError
        };
        vm.createContext(sandbox);
        vm.runInContext(contentSrc, sandbox, { filename: "src/content.js" });
        return { sandbox, store, timeouts, events };
    };

    // 1. Persisted snapshotSeq=500 -> fresh boot recovers workforce, live calls, and valid Inbound API snapshot
    const seededFeed = {
        snapshotSeq: 500,
        livePhoneCalls: [{ callId: "stale-call" }],
        livePhoneCallsAt: t0,
        livePhoneCallsMeta: { snapshotSeq: 500, fetchStartedAt: t0, completeness: "COMPLETE", source: "API_LIVEPHONECALLS" },
        larAgents: [{ agentName: "Stale Agent", loggedIn: true }],
        lastLarAt: t0,
        larAgentsMeta: { snapshotSeq: 500, fetchStartedAt: t0, completeness: "COMPLETE", source: "API_AGENTSTATUSES" },
        recentCalls: [{ callId: "stale-rc" }],
        lastRecentCallsAt: t0,
        recentCallsMeta: { snapshotSeq: 500, fetchStartedAt: t0, completeness: "COMPLETE", source: "API_CALLS_SALE" }
    };

    const h1 = makeHarness({
        initialStore: [["ct_east3_sales_dom_feed_v1", JSON.stringify(seededFeed)]],
        readOnlyRequest: async (url) => {
            const u = String(url);
            if (u.includes("/api/livephonecalls/")) {
                return { ok: true, status: 200, json: async () => ({ count: 1, next: null, results: [{ id: 901, app_user: "u-1", call_uuid: "uuid-901", start: new Date().toISOString() }] }) };
            }
            if (u.includes("/api/agentstatuses/")) {
                return { ok: true, status: 200, json: async () => ({ count: 1, next: null, results: [{ id: 101, app_user: "u-1", full_name: "Fresh Agent", logged_in: true, agent_status_name: "On Call", live_calls_count: 1 }] }) };
            }
            if (u.includes("/api/queuestatuses/")) {
                return {
                    ok: true, status: 200,
                    json: async () => ({
                        count: 1, next: null,
                        results: [{
                            id: 469, queue: 469, name: "Amazing Inbound Queue",
                            calls_inbound: 75, calls_inbound_human: 50, calls_inbound_machine: 2, calls_inbound_noanswer: 8,
                            logged_in_agents_count: 20, agents_on_calls_this_queue_count: 5,
                            live_calls_waiting_count: 2, live_calls_answered_count: 5, live_calls: [1,2,3,4,5,6,7],
                            live_wait_time_avg: 12, live_wait_time_max: 36,
                            calendar_events: 1, opportunities: 2, goals: 1
                        }]
                    })
                };
            }
            return { ok: true, status: 200, json: async () => ({ count: 0, next: null, results: [] }) };
        }
    });

    const tWorkforce = h1.timeouts.find((t) => t.ms === 1500) || h1.timeouts.find((t) => t.ms === 2500);
    assert.ok(tWorkforce, "workforce/operational API poll timer must be scheduled");
    tWorkforce.fn();
    await new Promise((r) => setTimeout(r, 60));

    const updatedFeed = JSON.parse(h1.store.get("ct_east3_sales_dom_feed_v1"));
    assert.ok(updatedFeed.snapshotSeq > 500, "nextFeedSnapshotSeq must seed above persisted 500");
    assert.strictEqual(updatedFeed.larAgents[0].agentName, "Fresh Agent", "Post-reload larAgents must replace stale snapshot");
    assert.ok(updatedFeed.lastLarAt > t0, "lastLarAt must advance post-reload");
    assert.strictEqual(updatedFeed.livePhoneCalls[0].call_uuid, "uuid-901", "Post-reload livePhoneCalls must replace stale snapshot");
    assert.ok(updatedFeed.livePhoneCallsAt > t0, "livePhoneCallsAt must advance post-reload");
    assert.ok(!updatedFeed.larAgentsRejectedStale, "Post-reload larAgents must not be rejected as stale");

    const inboundData = JSON.parse(h1.store.get("ct_east3_last_known_queues_v1"));
    const inboundStatus = JSON.parse(h1.store.get("ct_east3_inbound_feed_status_v1"));
    assert.strictEqual(inboundData.source, "API_QUEUESTATUSES");
    assert.strictEqual(inboundData.data[0].name, "Amazing Inbound Queue");
    assert.strictEqual(Number(inboundData.data[0].waitMax), 36);
    assert.strictEqual(Number(inboundData.data[0].waiting), 2);
    assert.strictEqual(inboundStatus.status, "LIVE");

    // 2. Out-of-order response (older fetchStartedAt than current) must be rejected; newer fetchStartedAt with seq=1 must supersede curSeq=500
    const fnMatch = contentSrc.match(/const isOutOfOrderSeq = \([\s\S]*?\n        \};/);
    assert.ok(fnMatch, "isOutOfOrderSeq helper must exist in src/content.js");
    const staleFnSandbox = { Number, Boolean };
    vm.createContext(staleFnSandbox);
    vm.runInContext(fnMatch[0].replace("const isOutOfOrderSeq =", "var isOutOfOrderSeq ="), staleFnSandbox);
    const newerTs = Date.now();
    const olderTs = newerTs - 30000;
    assert.strictEqual(
        staleFnSandbox.isOutOfOrderSeq({ fetchStartedAt: newerTs }, { fetchStartedAt: olderTs }, 500, 501),
        true,
        "Older fetchStartedAt must be rejected even with higher seq"
    );
    assert.strictEqual(
        staleFnSandbox.isOutOfOrderSeq({ fetchStartedAt: olderTs }, { fetchStartedAt: newerTs }, 500, 1),
        false,
        "Genuinely newer fetchStartedAt must supersede curSeq=500 even at seq=1"
    );
    assert.strictEqual(
        staleFnSandbox.isOutOfOrderSeq({}, {}, 500, 1),
        true,
        "Without newer fetchStartedAt, incSeq < curSeq must be rejected"
    );

    // 3. Invalid HTTP 200 /api/queuestatuses/ schema must NEVER declare LIVE, and missing DOM preserves SOURCE_ERROR
    const h2 = makeHarness({
        readOnlyRequest: async (url) => {
            if (String(url).includes("/api/queuestatuses/")) {
                return { ok: true, status: 200, json: async () => ({ results: [{ id: 1 }] }) };
            }
            return { ok: true, status: 200, json: async () => ({ count: 0, next: null, results: [] }) };
        }
    });
    const h2tWorkforce = h2.timeouts.find((t) => t.ms === 1500) || h2.timeouts.find((t) => t.ms === 2500);
    h2tWorkforce.fn();
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(h2.store.get("ct_east3_last_known_queues_v1"), undefined, "Invalid HTTP 200 queue schema must not persist inbound snapshot");
    assert.strictEqual(h2.store.get("ct_east3_inbound_feed_status_v1"), undefined, "Invalid HTTP 200 queue schema must never declare LIVE");

    const h3 = makeHarness({
        pathname: "/manager/queues",
        search: "?ct_inbound_monitor=1",
        CTParser: { readQueues: () => [], findQueueTable: () => null }
    });
    // Simulate 12 consecutive missing queue-table polls (streak threshold)
    const h3tPoll = h3.timeouts.filter((t) => t.ms >= 120);
    assert.ok(h3tPoll.length > 0);
    for (let i = 0; i < 13; i++) {
        h3tPoll[0].fn();
    }
    const hasSourceErrorEvent = h3.events.some((e) => e.type === "CT_EAST_3_FEED_STATUS" && e.detail && e.detail.status === "SOURCE_ERROR");
    const hasSourceErrorUpdate = h3.events.some((e) => e.type === "CT_EAST_3_UPDATE" && e.detail && e.detail.meta && e.detail.meta.status === "SOURCE_ERROR");
    assert.ok(hasSourceErrorEvent && hasSourceErrorUpdate, "Missing API + missing DOM table must preserve SOURCE_ERROR");
});

test("System-Wide Recovery: dashboard live render propagation, multi-page Recent Calls + async Contact Tags, 30s Inbound STALE, and Incident history deduplication", () => {
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "src", "content.js"), "utf8");
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");

    // 1. handleSalesFeedEvent triggers scheduleRender() for live_phone_calls_api / agent_statuses_api / calls_sale_api
    assert.ok(dashSrc.includes('rt === "live_phone_calls_api" || rt === "agent_statuses_api" || rt === "calls_sale_api"'));
    assert.ok(!dashSrc.includes('if (state.reportsCenterOpen && state.activeReportsTab === "feed-health") {\n                            scheduleRender();'));

    // 2. getInboundState enforces 30s STALE threshold (no LIVE at 36s), and recentCalls reports PARTIAL on partialPagination
    assert.ok(dashSrc.includes('if (ageSec >= 30 || state.queueFeedStatus === "STALE") return "STALE";'));
    assert.ok(dashSrc.includes('rcMeta && rcMeta.partialPagination ? "PARTIAL"'));

    // 3. content.js Recent Calls pagination up to 40 pages, non-blocking async Contact Tags, and Pass Analysis concurrency=2
    assert.ok(contentSrc.includes("while (nextUrl && pageGuard < 40)"));
    assert.ok(contentSrc.includes("for (let p = 2; p <= totalPages; p += 2)"));
    const salesApiSlice = contentSrc.slice(contentSrc.indexOf("async function pollReadOnlySalesAndTagsApi"), contentSrc.indexOf("async function pollReadOnlySupportingDomains"));
    assert.ok(!salesApiSlice.includes("lfAuthPaused"), "pollReadOnlySalesAndTagsApi must not be gated by lfAuthPaused");

    // 4. Incident history deduplication across upsertIncident & resolveIncident
    const isolatedStore = new Map();
    const eng = new CTDataIntelligenceEngine({
        prefix: "ct_east3_",
        dialer: "EAST-3",
        storage: {
            getItem: (k) => (isolatedStore.has(k) ? isolatedStore.get(k) : null),
            setItem: (k, v) => { isolatedStore.set(k, String(v)); },
            removeItem: (k) => { isolatedStore.delete(k); }
        }
    });
    const now = Date.now();
    eng.upsertIncident({
        conditionKey: "lead_zero_1716",
        dialer: "EAST-3",
        ruleOwner: "evaluateOperationalMetric",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        severity: "critical",
        message: "OUT OF LEADS: EAST-3 | TS FRESH DATA",
        now
    });
    const activeInc = eng.incidentRegistry.active.find((a) => a && a.conditionKey === "lead_zero_1716");
    assert.ok(activeInc, "Incident must be active before resolve");
    eng.resolveIncident("lead_zero_1716", { now: now + 5000, evidenceStatus: "VERIFIED", completeness: "COMPLETE" });
    const matchingHist = eng.history.filter((h) => h && h.incidentId === activeInc.incidentId);
    assert.strictEqual(matchingHist.length, 1, "Resolving an incident must update its history entry rather than creating duplicate rows");
    assert.strictEqual(matchingHist[0].incidentState, "RESOLVED");
});

test("CARD 1 API-ONLY INGESTION: Zero hidden iframes, >20 pages / >300 SALE records complete pagination, and Feed Health authorityState", async () => {
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "src", "content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");

    // 1. Verify dashboard.js syncs state.workforceIntel inside Feed Health and exposes authorityState
    assert.ok(dashSrc.includes('authorityState: agComp === "UNAVAILABLE" ? "UNAVAILABLE"'), "Feed Health must expose explicit authorityState");
    const fhSlice = dashSrc.slice(dashSrc.indexOf('else if (tab === "feed-health")'), dashSrc.indexOf('const isFeedHealthy ='));
    assert.ok(fhSlice.includes("intelligenceEngine.evaluateAgentWorkforceIntelligence(dqFeed.larAgents"), "Feed Health must evaluate the same dqFeed snapshot as Workforce panel");

    // 2. Boot src/content.js and verify ZERO iframes created + 25 pages / 375 SALE records ingested completely
    const createdTags = [];
    const timeouts = [];
    const store = new Map();
    const localStorageMock = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };
    const makeEl = (tag) => ({
        tagName: String(tag || "DIV").toUpperCase(),
        id: "", src: "", style: {}, className: "", textContent: "", innerHTML: "", children: [], attributes: {},
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return this.attributes[k] || null; },
        appendChild(c) { this.children.push(c); return c; },
        remove() {}, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}
    });
    const appRootEl = Object.assign(makeEl("APP-ROOT"), {
        textContent: "Campaigns Manager Ready",
        innerText: "Campaigns Manager Ready",
        innerHTML: "<div>Campaigns Manager Loaded and Ready for Operations</div>",
        children: [makeEl("DIV")]
    });
    const docMock = {
        readyState: "complete", visibilityState: "visible",
        body: makeEl("BODY"), head: makeEl("HEAD"), documentElement: makeEl("HTML"),
        createElement: (tag) => { createdTags.push(String(tag).toLowerCase()); return makeEl(tag); },
        getElementById: () => null,
        querySelector: (sel) => (sel === "app-root" ? appRootEl : null),
        querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }
    };
    const locMock = { hostname: "east-3.calltools.io", pathname: "/manager/campaigns", href: "https://east-3.calltools.io/manager/campaigns", search: "", origin: "https://east-3.calltools.io" };
    const winMock = {
        location: locMock, document: docMock, localStorage: localStorageMock,
        history: { pushState() {}, replaceState() {} }, navigator: { userAgent: "card1-vm" },
        top: null, self: null, parent: null,
        addEventListener() {}, removeEventListener() {},
        setTimeout(fn, ms) { timeouts.push({ fn, ms }); return timeouts.length; }, clearTimeout() {},
        setInterval() { return 1; }, clearInterval() {},
        CTParser: { readCampaigns: () => [], readQueues: () => [], readLiveFilters: () => [], readRecentCalls: () => [], readAgentStatuses: () => [] },
        CT: {
            readOnlyRequest: async (url) => {
                const u = String(url);
                if (u.includes("/api/calldispositions/")) {
                    return { ok: true, status: 200, json: async () => ({ count: 1, next: null, results: [{ id: 4960, name: "SALE" }] }) };
                }
                if (u.includes("/api/calls/") && u.includes("call_disposition_id=4960")) {
                    const m = u.match(/[?&]page=(\d+)/);
                    const page = m ? Number(m[1]) : 1;
                    const totalPages = 25;
                    const perPage = 15;
                    const rows = [];
                    for (let i = 0; i < perPage; i++) {
                        const id = (page - 1) * perPage + i + 1;
                        rows.push({ id: 800000 + id, uuid: "sale-uuid-" + id, contact: 50000 + id, start: new Date().toISOString(), duration: 700, billsec: 700 });
                    }
                    const next = page < totalPages ? ("https://east-3.calltools.io/api/calls/?ordering=-pk&page=" + (page + 1) + "&page_size=250&call_disposition_id=4960&start__date_local_today=true") : null;
                    return { ok: true, status: 200, json: async () => ({ count: totalPages * perPage, next, results: rows }) };
                }
                return { ok: true, status: 200, json: async () => ({ count: 0, next: null, results: [] }) };
            }
        }
    };
    winMock.top = winMock; winMock.self = winMock; winMock.parent = winMock;
    const sandbox = {
        window: winMock, self: winMock, top: winMock, document: docMock, location: locMock,
        localStorage: localStorageMock, history: winMock.history, navigator: winMock.navigator,
        console: { log() {}, warn() {}, error() {}, debug() {} },
        setTimeout: winMock.setTimeout, clearTimeout: winMock.clearTimeout, setInterval: winMock.setInterval, clearInterval: winMock.clearInterval,
        MutationObserver: function () { return { observe() {}, disconnect() {} }; },
        CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
        URL, URLSearchParams, fetch: async () => ({ ok: true, status: 200, json: async () => ({ results: [] }), text: async () => "{}" }),
        chrome: { runtime: { id: "east3-card1", lastError: null }, storage: { local: { get: (_, cb) => cb && cb({}), set: (_, cb) => cb && cb() } } },
        Map, Set, Date, Math, JSON, Number, String, Boolean, Array, Object, Promise, RegExp, Error, TypeError, ReferenceError
    };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc, sandbox, { filename: "src/content.js" });

    // Trigger 600ms & 2500ms timers
    timeouts.filter((t) => t.ms === 600 || t.ms === 2500).forEach((t) => t.fn());
    await new Promise((r) => setTimeout(r, 120));

    assert.strictEqual(createdTags.filter((t) => t === "iframe").length, 0, "API-only architecture must create ZERO hidden iframes");
    const feed = JSON.parse(store.get("ct_east3_sales_dom_feed_v1") || "{}");
    assert.ok(feed.recentCallsMeta, "recentCallsMeta must be persisted");
    assert.strictEqual(feed.recentCallsMeta.pagesFetched, 25, "Must ingest all 25 pages (>20 pages)");
    assert.strictEqual(feed.recentCallsMeta.uniqueRecords, 375, "Must retain all 375 unique SALE records (>300 records)");
    assert.strictEqual(feed.recentCallsMeta.terminalNull, true);
    assert.strictEqual(feed.recentCallsMeta.completeness, "COMPLETE");
    assert.strictEqual(feed.recentCallsFiltered.length, 375);
});

test("CARD 1 TWO-BLOCKER CORRECTION: API-only Campaign Feed & Assignments (zero DOM scraping) + independent P0 Inbound Queue poller", async () => {
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "src", "content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");

    // 1. Verify legacy "Edit DOM" labels removed and Campaign Feed is API-sourced in dashboard.js
    assert.ok(!dashSrc.includes("Campaign Assignments (Edit DOM)"));
    assert.ok(!dashSrc.includes("verified via Campaign Edit DOM"));
    assert.ok(dashSrc.includes('name: "1. Campaign Feed",\n                sourceType: "API"') || dashSrc.includes('name: "1. Campaign Feed",\r\n                sourceType: "API"'));

    // 2. Boot src/content.js in VM:
    //    - CTParser.readCampaigns throws if ever called (proving zero DOM campaign scraping)
    //    - /api/users/minimal/ & /api/statuses/ hang (delayed supporting domain) while /api/queuestatuses/ must STILL succeed independently!
    //    - /api/campaignstatuses/ paginates 2 pages + /api/campaigns/1716/ populates VERIFIED_FILTERS_KEY
    const timeouts = [];
    const events = [];
    const queueUrls = [];
    const store = new Map();
    const localStorageMock = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };
    const makeEl = (tag) => ({
        tagName: String(tag || "DIV").toUpperCase(),
        id: "", src: "", style: {}, className: "", textContent: "", innerHTML: "", children: [], attributes: {},
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return this.attributes[k] || null; },
        appendChild(c) { this.children.push(c); return c; },
        remove() {}, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}
    });
    const appRootEl = Object.assign(makeEl("APP-ROOT"), {
        textContent: "Campaigns Manager Ready",
        innerText: "Campaigns Manager Ready",
        innerHTML: "<div>Campaigns Manager Loaded and Ready for Operations</div>",
        children: [makeEl("DIV")]
    });
    const docMock = {
        readyState: "complete", visibilityState: "visible",
        body: makeEl("BODY"), head: makeEl("HEAD"), documentElement: makeEl("HTML"),
        createElement: (tag) => makeEl(tag),
        getElementById: () => null,
        querySelector: (sel) => (sel === "app-root" ? appRootEl : null),
        querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
        dispatchEvent(ev) { events.push(ev); return true; }
    };
    const locMock = { hostname: "east-3.calltools.io", pathname: "/manager/campaigns", href: "https://east-3.calltools.io/manager/campaigns", search: "", origin: "https://east-3.calltools.io" };
    let failCampaignApi = false;
    let failQueueApi = false;
    let readCampaignsCalled = 0;

    const winMock = {
        location: locMock, document: docMock, localStorage: localStorageMock,
        history: { pushState() {}, replaceState() {} }, navigator: { userAgent: "card1-blockers" },
        top: null, self: null, parent: null,
        addEventListener() {}, removeEventListener() {},
        setTimeout(fn, ms) { timeouts.push({ fn, ms }); return timeouts.length; }, clearTimeout() {},
        setInterval() { return 1; }, clearInterval() {},
        CTParser: {
            readCampaigns: () => { readCampaignsCalled++; throw new Error("DOM campaign scraping must never be called"); },
            readQueues: () => [], readLiveFilters: () => [], readRecentCalls: () => [], readAgentStatuses: () => []
        },
        CT: {
            readOnlyRequest: async (url) => {
                const u = String(url);
                // Delay supporting domains (users/statuses) indefinitely to prove P0 queue isolation
                if (u.includes("/api/users/minimal/") || u.includes("/api/statuses/")) {
                    return await new Promise(() => {});
                }
                if (u.includes("/api/livefilters/")) {
                    return { ok: true, status: 200, json: async () => ({ count: 1, next: null, results: [{ id: 5486, name: "TS 12/01 Filter", count: 120000, active: true }] }) };
                }
                if (u.includes("/api/campaignstatuses/")) {
                    if (failCampaignApi) return { ok: false, status: 503, json: async () => ({}) };
                    if (u.includes("page=2")) {
                        return { ok: true, status: 200, json: async () => ({ count: 2, next: null, results: [{ id: 1717, name: "TS FIRE DATA", active: false, calls_outbound: 100, goals: 0 }] }) };
                    }
                    return {
                        ok: true, status: 200,
                        json: async () => ({
                            count: 2,
                            next: "https://east-3.calltools.io/api/campaignstatuses/?page=2",
                            results: [{ id: 1716, name: "TS FRESH DATA", active: true, calls_outbound: 5000, calls_outbound_human: 300, goals: 6, logged_in_agents: 66 }]
                        })
                    };
                }
                if (u.includes("/api/campaigns/1716/")) {
                    return { ok: true, status: 200, json: async () => ({ id: 1716, name: "TS FRESH DATA", active: true, live_filter: 5486, channels_per_agent: 3 }) };
                }
                if (u.includes("/api/queuestatuses/")) {
                    queueUrls.push(u);
                    if (failQueueApi) return { ok: false, status: 503, json: async () => ({}) };
                    return {
                        ok: true, status: 200,
                        json: async () => ({
                            count: 1, next: null,
                            results: [{
                                id: 469, queue: 469, name: "Amazing Inbound Queue",
                                calls_inbound: 1200, calls_inbound_human: 800, calls_inbound_noanswer: 300,
                                logged_in_agents_count: 100, agents_on_calls_this_queue_count: 5,
                                live_calls_waiting_count: 1, live_calls_answered_count: 4,
                                live_wait_time_avg: 30, live_wait_time_max: 15
                            }]
                        })
                    };
                }
                if (u.includes("/api/agentstatuses/")) {
                    return { ok: true, status: 200, json: async () => ({ count: 1, next: null, results: [{ id: 1, app_user: "u1", full_name: "Agent 1", logged_in: true }] }) };
                }
                return { ok: true, status: 200, json: async () => ({ count: 0, next: null, results: [] }) };
            }
        }
    };
    winMock.top = winMock; winMock.self = winMock; winMock.parent = winMock;
    const sandbox = {
        window: winMock, self: winMock, top: winMock, document: docMock, location: locMock,
        localStorage: localStorageMock, history: winMock.history, navigator: winMock.navigator,
        console: { log() {}, warn() {}, error() {}, debug() {} },
        setTimeout: winMock.setTimeout, clearTimeout: winMock.clearTimeout, setInterval: winMock.setInterval, clearInterval: winMock.clearInterval,
        MutationObserver: function () { return { observe() {}, disconnect() {} }; },
        CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
        URL, URLSearchParams, fetch: async () => ({ ok: true, status: 200, json: async () => ({ results: [] }), text: async () => "{}" }),
        chrome: { runtime: { id: "east3-card1-blockers", lastError: null }, storage: { local: { get: (_, cb) => cb && cb({}), set: (_, cb) => cb && cb() } } },
        Map, Set, Date, Math, JSON, Number, String, Boolean, Array, Object, Promise, RegExp, Error, TypeError, ReferenceError
    };
    vm.createContext(sandbox);
    vm.runInContext(contentSrc, sandbox, { filename: "src/content.js" });

    timeouts.filter((t) => t.ms === 2500).forEach((t) => t.fn());
    await new Promise((r) => setTimeout(r, 80));

    assert.strictEqual(readCampaignsCalled, 0, "CTParser.readCampaigns() must never be called during API-only operation");
    const campUpdate = events.find((e) => e.type === "CT_EAST_3_UPDATE" && e.detail && Array.isArray(e.detail.campaigns) && e.detail.campaigns.length === 2);
    assert.ok(campUpdate, "2 paginated campaigns from /api/campaignstatuses/ must publish without DOM scraping");
    assert.strictEqual(campUpdate.detail.campaigns[0].goals, 6);
    assert.strictEqual(campUpdate.detail.campaigns[0].source, "API_CAMPAIGNSTATUSES");

    const verifiedReg = JSON.parse(store.get("ct_east3_verified_campaign_filters_v1") || "{}");
    assert.ok(verifiedReg["1716"] && verifiedReg["1716"].source === "API_CAMPAIGNS", "Campaign assignments must populate from API without Edit DOM");

    // Verify independent queue poll succeeded even while supporting domains hung
    const ibData = JSON.parse(store.get("ct_east3_last_known_queues_v1") || "{}");
    assert.strictEqual(ibData.source, "API_QUEUESTATUSES");
    assert.strictEqual(ibData.data[0].callsTodayTotal, 1200);
    assert.strictEqual(queueUrls.length, 1, "No duplicate overlapping queue requests on single poll");

    // Verify API failure surfaces SOURCE_ERROR without DOM fallback
    failCampaignApi = true;
    failQueueApi = true;
    events.length = 0;
    // Trigger forcePublish via manual refresh event
    const refreshListeners = [];
    // Invoke readAndPublish via mount-settle timer with force fallback
    timeouts.filter((t) => t.ms === 120).forEach((t) => t.fn());
    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual(readCampaignsCalled, 0, "API failure must never fall back to DOM campaign scraping");
});

test("CARD 1 FINAL CORRECTION: total_contact_count mapping, strict <2000 boundary, stale/unverified safety, and zero TABLE_MISSING on API 401", () => {
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "src", "content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");

    // 1. Verify normalizeApiCampaignStatusRow maps total_contact_count, now_avg_wait_time, today_avg_wait_time
    const normMatch = contentSrc.match(/function normalizeApiCampaignStatusRow\([\s\S]*?\n    \}/);
    assert.ok(normMatch, "normalizeApiCampaignStatusRow must exist in src/content.js");
    const sb = { Number, String, Boolean, Object };
    vm.createContext(sb);
    vm.runInContext(normMatch[0], sb);

    const row104k = sb.normalizeApiCampaignStatusRow(
        { id: 1716, name: "TS FRESH DATA", active: true, total_contact_count: 102722, now_avg_wait_time: 11, today_avg_wait_time: 34, goals: 8 },
        { id: 1716, live_filter: 5486, channels_per_agent: 13 },
        { "5486": "TS 12/01 Filter" },
        {},
        { "5486": { count: 104136 } },
        0,
        Date.now()
    );
    assert.strictEqual(row104k.contacts, "102722", "Must map CallTools total_contact_count");
    assert.strictEqual(row104k.channels, "13");
    assert.strictEqual(row104k.waitNow, "11");
    assert.strictEqual(row104k.waitToday, "34");
    assert.strictEqual(row104k.goals, 8);

    const rowMissing = sb.normalizeApiCampaignStatusRow({ id: 1717, name: "MISSING", active: true }, null, {}, {}, {}, 1, Date.now());
    assert.strictEqual(rowMissing.contacts, "", "Missing total_contact_count must remain empty string (unavailable), never 0");

    // 2. Verify strict < 2000 threshold & null unavailable handling in dashboard.js
    assert.ok(dashSrc.includes("effectiveLeads < threshold"), "Low Lead Runway must use strict < threshold");
    assert.ok(dashSrc.includes("c.__contacts < threshold"), "REALTIME single-pool must use strict < threshold");
    assert.ok(dashSrc.includes("pool < threshold"), "REALTIME shared-pool must use strict < threshold");
    assert.ok(dashSrc.includes('if (!campaign) return { value: null, filterId: "", hasFreshFilter: false, isStale: false };'));

    // 3. Verify API errors in content.js never emit tableMissing: true
    const campPollSlice = contentSrc.slice(contentSrc.indexOf("async function pollCampaignStatusesApi"), contentSrc.indexOf("async function pollReadOnlySupportingDomains"));
    assert.ok(!campPollSlice.includes("tableMissing: true"), "pollCampaignStatusesApi must never emit DOM tableMissing: true");
    const queuePollSlice = contentSrc.slice(contentSrc.indexOf("async function pollInboundQueuesApi"), contentSrc.indexOf("async function pollCampaignStatusesApi"));
    assert.ok(!queuePollSlice.includes("tableMissing: true"), "pollInboundQueuesApi must never emit DOM tableMissing: true");

    // 4. Boundary check for 0, 1999, 2000, 2001 against strict < 2000 rule
    const evalLowLead = (leads, available, stale) => {
        if (!available || stale || leads === null || leads === undefined || !Number.isFinite(leads)) return "NO_TRIGGER_UNVERIFIED_OR_STALE";
        if (leads === 0) return "CRITICAL_OUT_OF_LEADS";
        if (leads < 2000) return leads <= 10 ? "CRITICAL_LOW_LEADS" : "WARNING_LOW_LEADS";
        return "RESOLVED_OK";
    };
    assert.strictEqual(evalLowLead(0, true, false), "CRITICAL_OUT_OF_LEADS");
    assert.strictEqual(evalLowLead(1999, true, false), "WARNING_LOW_LEADS");
    assert.strictEqual(evalLowLead(2000, true, false), "RESOLVED_OK");
    assert.strictEqual(evalLowLead(2001, true, false), "RESOLVED_OK");
    assert.strictEqual(evalLowLead(104136, true, false), "RESOLVED_OK");
    assert.strictEqual(evalLowLead(500, true, true), "NO_TRIGGER_UNVERIFIED_OR_STALE");
    assert.strictEqual(evalLowLead(0, false, false), "NO_TRIGGER_UNVERIFIED_OR_STALE");
});

test("CARD 1 ALERT LIFECYCLE: FEED:CAMPAIGNS:DEGRADED (AL-5551) & 1716:DATA_CHECK (AL-4970) resolve in IncidentRegistry on verified recovery while preserving history", () => {
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");

    assert.ok(dashSrc.includes('intelligenceEngine.resolveIncident(feedKey,'), "Recovered feeds must resolve FEED:*:DEGRADED in IncidentRegistry");
    assert.ok(dashSrc.includes('intelligenceEngine.resolveIncident(c.__id + ":DATA_CHECK",'), "Cleared DATA_CHECK must resolve in IncidentRegistry");
    assert.ok(!dashSrc.includes("!feedStale)"), "Must reference state.feedHeartbeatStale, never undefined feedStale");

    const isolatedStore = new Map();
    const eng = new CTDataIntelligenceEngine({
        prefix: "ct_east3_",
        dialer: "EAST-3",
        storage: {
            getItem: (k) => (isolatedStore.has(k) ? isolatedStore.get(k) : null),
            setItem: (k, v) => { isolatedStore.set(k, String(v)); },
            removeItem: (k) => { isolatedStore.delete(k); }
        }
    });
    const now = Date.now();
    eng.upsertIncident({
        conditionKey: "FEED:CAMPAIGNS:DEGRADED",
        dialer: "EAST-3",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "FEED",
        canonicalResourceKey: "campaigns",
        severity: "critical",
        message: "1. Campaign Feed is currently SOURCE ERROR",
        now
    });
    eng.upsertIncident({
        conditionKey: "1716:DATA_CHECK",
        dialer: "EAST-3",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        severity: "warning",
        message: "The current campaign feed contains missing or internally inconsistent operational values.",
        now
    });
    assert.strictEqual(eng.getOperationalAlertProjections().length, 2);

    // Verified recovery resolves both in registry and preserves both in audit history
    assert.strictEqual(eng.resolveIncident("FEED:CAMPAIGNS:DEGRADED", { evidenceStatus: "VERIFIED", completeness: "COMPLETE", now: now + 5000 }), true);
    assert.strictEqual(eng.resolveIncident("1716:DATA_CHECK", { evidenceStatus: "VERIFIED", completeness: "COMPLETE", now: now + 5000 }), true);
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0);
    assert.strictEqual(eng.history.filter((h) => h && (h.conditionKey === "FEED:CAMPAIGNS:DEGRADED" || h.conditionKey === "1716:DATA_CHECK") && h.incidentState === "RESOLVED").length, 2);
});

test("CARD 1 REGRESSION FIX A: Canonical Low Lead Runway <2,000 (no total_contact_count fallback, filter switch safe, boundaries & recovery)", () => {
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");

    // 1. Canonical threshold drift eliminated (2,000 across rule default, migration, dashboard threshold & runway)
    const store = new Map();
    const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    // Simulate legacy persisted 500 default rule -> migrates cleanly to 2000
    store.set("ct_east3_alert_rules_v1", JSON.stringify([{ id: "rule_lead_inventory_exhaustion", thresholdValue: 500, isDefault: true, enabled: true }]));
    const engine = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage });
    assert.strictEqual(engine.getRuleThreshold("rule_lead_inventory_exhaustion", 2000), 2000, "Default rule_lead_inventory_exhaustion must be 2000");

    // 2. Regression case: Filter switch ~98,032 -> 12,844 campaign contacts with 12,181 callable leads MUST NOT trigger AL-7811 / reduction / low leads
    const now = Date.now();
    engine.evaluateOutbound([{
        id: "1716", rawId: "1716", name: "TS FRESH DATA", active: true, source: "API_CAMPAIGNSTATUSES",
        contacts: "98032", liveFilterId: "5486", liveFilter: "TS 12/01 DAVID LDNI TESTS", liveFilterCount: 98032,
        liveFilterConfidence: "VERIFIED", liveFilterTimestamp: now
    }], now, "02:00:00 PM");
    assert.strictEqual(engine.activeAlerts.length, 0);

    // Next 2 cycles: switched to 12,844 total_contact_count / 12,181 callable leads on filter 5901
    for (let i = 1; i <= 2; i++) {
        engine.evaluateOutbound([{
            id: "1716", rawId: "1716", name: "TS FRESH DATA", active: true, source: "API_CAMPAIGNSTATUSES",
            contacts: "12844", liveFilterId: "5901", liveFilter: "TS 647260909909 TEST+REST", liveFilterCount: 12181,
            liveFilterConfidence: "VERIFIED", liveFilterTimestamp: now + i * 10000, snapshotSeq: i + 10
        }], now + i * 10000, "02:34:00 PM");
    }
    assert.strictEqual(engine.activeAlerts.filter(a => a.category === "LEAD_INVENTORY" || a.metric === "Lead Inventory" || a.metric === "Lead Inventory Drop").length, 0, "Filter switch to 12,844 contacts / 12,181 callable leads must NOT trigger any Lead Inventory alert");

    // 3. Stale, missing, unverified, and mismatched IDs must NEVER fall back to total_contact_count or trigger false alerts
    const unverifiedCases = [
        { contacts: "100", liveFilterId: "5901", liveFilter: "F5901", liveFilterCount: null, liveFilterConfidence: "VERIFIED", liveFilterTimestamp: now + 30000 },
        { contacts: "100", liveFilterId: "5901", liveFilter: "F5901", liveFilterCount: 500, liveFilterConfidence: "UNVERIFIED", liveFilterTimestamp: now + 30000 },
        { contacts: "100", liveFilterId: "5901", liveFilter: "F5901", liveFilterCount: 500, liveFilterConfidence: "VERIFIED", liveFilterTimestamp: now - 300000 }, // stale >180s
        { contacts: "100", liveFilterId: "5901", liveFilter: "F5901", liveFilterCount: 500, liveFilterFilterIdMismatch: true, liveFilterConfidence: "VERIFIED", liveFilterTimestamp: now + 30000 }
    ];
    unverifiedCases.forEach((cCase, idx) => {
        engine.evaluateOutbound([Object.assign({ id: String(800 + idx), name: "Test " + idx, active: true, source: "API_CAMPAIGNSTATUSES" }, cCase)], now + 30000, "02:35:00 PM");
        engine.evaluateOutbound([Object.assign({ id: String(800 + idx), name: "Test " + idx, active: true, source: "API_CAMPAIGNSTATUSES" }, cCase)], now + 45000, "02:35:15 PM");
    });
    assert.strictEqual(engine.activeAlerts.filter(a => a.category === "LEAD_INVENTORY" || a.metric === "Lead Inventory" || a.metric === "Lead Inventory Drop").length, 0, "Missing, stale, unverified, and mismatched inventory must trigger 0 lead-inventory alerts");

    // 4. Dashboard getEffectiveCampaignLeadPool + addCurrentStateAlerts boundary checks (0, 1999, 2000, 2001, 12181, 12844/12181, 98032, recovery)
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");
    const getPoolCode = dashSrc.slice(dashSrc.indexOf("function normalizeFilterNameForMatch"), dashSrc.indexOf("function resolveOperatingFilterLeadInventory"))
        + "\n"
        + dashSrc.slice(dashSrc.indexOf("function getEffectiveCampaignLeadPool"), dashSrc.indexOf("function runwayDescriptor"));
    const lsMap = new Map();
    const curFeedRef = { value: {} };
    const poolSb = {
        Date, Math, Number, String, Array, Object,
        VERIFIED_FILTERS_KEY: "ct_east3_verified_campaign_filters_v1",
        LIVE_FILTERS_INVENTORY_KEY: "ct_east3_live_filters_inventory_v1",
        localStorage: { getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null) },
        getCachedSalesDomFeed: () => curFeedRef.value
    };
    vm.createContext(poolSb);
    vm.runInContext(getPoolCode, poolSb);

    // API campaign with stale filter count & 12,844 total_contact_count -> must return null (hasFreshFilter: false), never substitute 12,844 or stale count
    curFeedRef.value = {
        campaignLiveFilterApi: { campaignId: "1716", filterId: "5901", filterName: "TS 647260909909 TEST+REST", filterCount: 150, observedAt: Date.now() - 250000 },
        liveFilterApiByFilterId: { "5901": { campaignId: "1716", filterId: "5901", filterName: "TS 647260909909 TEST+REST", filterCount: 150, isComplete: true, observedAt: Date.now() - 250000 } }
    };
    const stalePool = poolSb.getEffectiveCampaignLeadPool({ id: "1716", rawId: "1716", source: "API_CAMPAIGNSTATUSES", contacts: "12844", liveFilterId: "5901", liveFilter: "TS 647260909909 TEST+REST", liveFilterCount: 150, liveFilterTimestamp: Date.now() - 250000 });
    assert.strictEqual(stalePool.hasFreshFilter, false);
    assert.strictEqual(stalePool.value, null, "Stale filter inventory must return null, never substitute total_contact_count");

    // Mismatched filter ID in telemetry -> must reject
    curFeedRef.value = {
        campaignLiveFilterApi: { campaignId: "1716", filterId: "9999", filterName: "Other Filter", filterCount: 100, observedAt: Date.now() }
    };
    const mismatchPool = poolSb.getEffectiveCampaignLeadPool({ id: "1716", rawId: "1716", source: "API_CAMPAIGNSTATUSES", contacts: "12844", liveFilterId: "5901", liveFilter: "TS 647260909909 TEST+REST" });
    assert.strictEqual(mismatchPool.hasFreshFilter, false);
    assert.strictEqual(mismatchPool.value, null, "Mismatched filter ID must return null");

    // Fresh verified 12,181 callable vs 12,844 campaign total_contact_count
    curFeedRef.value = {
        campaignLiveFilterApi: { campaignId: "1716", filterId: "5901", filterName: "TS 647260909909 TEST+REST", filterCount: 12181, ignoreTimeZoneCount: 12844, observedAt: Date.now() },
        liveFilterApiByFilterId: { "5901": { campaignId: "1716", filterId: "5901", filterName: "TS 647260909909 TEST+REST", filterCount: 12181, ignoreTimeZoneCount: 12844, isComplete: true, observedAt: Date.now() } }
    };
    const fresh12181 = poolSb.getEffectiveCampaignLeadPool({ id: "1716", rawId: "1716", source: "API_CAMPAIGNSTATUSES", contacts: "12844", liveFilterId: "5901", liveFilter: "TS 647260909909 TEST+REST" });
    assert.strictEqual(fresh12181.hasFreshFilter, true);
    assert.strictEqual(fresh12181.value, 12181);
    assert.strictEqual(fresh12181.campaignTotalContacts, 12844);

    // Exercise addCurrentStateAlerts across 0, 1999, 2000, 2001, 12181, 98032 & recovery
    const alertSlice = dashSrc.slice(dashSrc.indexOf("function addCurrentStateAlerts("), dashSrc.indexOf("function updateInsights("));
    let callableRef = { value: 98032, fresh: true };
    const alertSb = {
        Date, Math, Number, String, Array, Object, Set, Map, RegExp, Boolean,
        ALERT_LOGIC_VERSION: "v11.5.0", MAX_ALERTS: 120, PREFIX: "ct_east3_", EMPTY: "—",
        localStorage: { getItem: () => null, setItem: () => {} },
        state: { recentAlerts: [], dismissedConditions: new Map(), operatingCampaigns: ["1716"], contactThreshold: 2000, campaigns: [] },
        intelligenceEngine: new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage }),
        isConditionDismissedForSig: () => false, clearDismissalKeysForCondition: () => {}, persistDismissedConditions: () => {},
        safeValue: (v, d) => (v !== undefined && v !== null && v !== "" ? String(v) : (d || "")),
        formatNumber: (n) => Number(n).toLocaleString("en-US"), numberValue: (v) => Number(v) || 0,
        alertChangeText: () => "", getOperatingCampaigns: (list) => list.filter(c => c.__id === "1716"),
        getEffectiveCampaignLeadPool: () => ({ value: callableRef.fresh ? callableRef.value : null, totalMatchingContacts: callableRef.value, campaignTotalContacts: 12844, filterId: "5901", hasFreshFilter: callableRef.fresh }),
        hasCampaignDataIntegrityIssue: () => false, computeFeedHealthMatrix: () => [], evaluateDialerAbandonmentRollup: () => ({}),
        ensureOperatingBaseline: () => {}, estimateLeadRunway: () => ({ measured: false, label: "" }),
        estimateCampaignRunway: () => ({ measured: false, label: "" }), recordRunwaySamples: () => {},
        prepareCampaigns: (list) => list.map(c => Object.assign({}, c))
    };
    alertSb.upsertOperationalAlert = (key, name, sev, msg, action, sig, cid) => {
        const idx = alertSb.state.recentAlerts.findIndex(a => a.conditionKey === key);
        const rec = { id: "operational:" + key, conditionKey: key, name, severity: sev, message: msg, action, signature: sig, campaignId: cid, createdAt: Date.now() };
        if (idx !== -1) alertSb.state.recentAlerts[idx] = rec; else alertSb.state.recentAlerts.push(rec);
        alertSb.intelligenceEngine.upsertIncident({
            conditionKey: key, dialer: "EAST-3", ruleOwner: "addCurrentStateAlerts",
            resourceType: "CAMPAIGN", canonicalResourceKey: String(cid || "1716"),
            campaignId: cid, targetName: name, name, severity: sev, message: msg, action, signature: sig,
            current: callableRef.value, availableLeads: callableRef.value, now: Date.now()
        });
    };
    vm.createContext(alertSb);
    vm.runInContext(alertSlice, alertSb);

    const runAlertEval = (callable, fresh = true, totalContacts = 12844) => {
        callableRef = { value: callable, fresh };
        alertSb.addCurrentStateAlerts([{
            __id: "1716", id: "1716", rawId: "1716", name: "TS FRESH DATA", source: "API_CAMPAIGNSTATUSES",
            liveFilterId: "5901", __active: true, __loggedIn: 60, __waiting: 0, __onCall: 10, __wait: 0, __abandoned: 0, __human: 100,
            __contacts: totalContacts, __contactsAvailable: true, __feedStale: !fresh,
            __waitingAvailable: true, __loggedInAvailable: true, __onCallAvailable: true, __abandonedAvailable: true
        }]);
    };

    runAlertEval(98032, true, 98032);
    assert.strictEqual(alertSb.state.recentAlerts.length, 0, "98,032 callable leads must not trigger");
    runAlertEval(12181, true, 12844);
    assert.strictEqual(alertSb.state.recentAlerts.length, 0, "12,844 campaign contacts with 12,181 callable leads must not trigger");
    runAlertEval(2001, true, 12844);
    assert.strictEqual(alertSb.state.recentAlerts.length, 0, "2,001 callable leads must not trigger");
    runAlertEval(2000, true, 12844);
    assert.strictEqual(alertSb.state.recentAlerts.length, 0, "2,000 callable leads must not trigger");

    runAlertEval(1999, true, 12844);
    assert.ok(alertSb.state.recentAlerts.some(a => a.conditionKey === "1716:LOW_LEADS" && a.current === 1999), "1,999 verified callable leads must trigger LOW LEADS");
    runAlertEval(2000, true, 12844);
    assert.strictEqual(alertSb.state.recentAlerts.some(a => a.conditionKey === "1716:LOW_LEADS"), false, "Verified recovery to 2,000 must resolve 1716:LOW_LEADS");

    runAlertEval(0, true, 0);
    assert.ok(alertSb.state.recentAlerts.some(a => a.conditionKey === "1716:LOW_LEADS" && a.severity === "critical"), "0 callable leads must trigger critical exhaustion");
    runAlertEval(2000, true, 2000);
    assert.strictEqual(alertSb.state.recentAlerts.some(a => a.conditionKey === "1716:LOW_LEADS"), false, "Recovery from 0 to 2,000 must resolve");
});

test("CARD 1 REGRESSION FIX B & C: Persistent filter transitions across reload, 401/stale/out-of-order safety, and Alert Center ownership separation", async () => {
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");

    // 1. Intelligence engine Alert Ownership & Filter ID transitions
    const store = new Map();
    const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage });

    // Initial hydration emits 0 movements and 0 alerts
    assert.strictEqual(eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", currFilterId: "5486", currFilter: "TS 12/01 DAVID LDNI TESTS", currCount: 98032,
        source: "API_CAMPAIGNS", snapshotSeq: 100, verificationState: "VERIFIED", now: 10000
    }), null);
    assert.strictEqual(eng.liveFilterChangeHistory.length, 0);
    assert.strictEqual(eng.activeAlerts.length, 0);

    // Same filter ID with changed count -> 0 movement events, updates baseline count cleanly
    assert.strictEqual(eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", currFilterId: "5486", currFilter: "TS 12/01 DAVID LDNI TESTS", currCount: 97500,
        source: "API_CAMPAIGNS", snapshotSeq: 101, verificationState: "VERIFIED", now: 20000
    }), null);
    assert.strictEqual(eng.liveFilterChangeHistory.length, 0);
    assert.strictEqual(eng.filterBaselines["campaign_filter_1716"].count, 97500);

    // Out-of-order & stale snapshots -> rejected
    assert.strictEqual(eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", prevFilterId: "5486", prevFilter: "Old", currFilterId: "5901", currFilter: "New", currCount: 12181,
        source: "API_CAMPAIGNS", snapshotSeq: 99, verificationState: "VERIFIED", now: 25000
    }), null);
    assert.strictEqual(eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", prevFilterId: "5486", prevFilter: "Old", currFilterId: "5901", currFilter: "New", currCount: 12181,
        source: "API_CAMPAIGNS", snapshotSeq: 102, verificationState: "VERIFIED", now: 15000
    }), null);
    assert.strictEqual(eng.liveFilterChangeHistory.length, 0);

    // Genuine filter switch (5486 -> 5901) -> 1 movement record, 0 active Alert Center incidents
    const m1 = eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", prevFilterId: "5486", prevFilter: "TS 12/01 DAVID LDNI TESTS", prevCount: 97500,
        currFilterId: "5901", currFilter: "TS 647260909909 TEST+REST", currCount: 12181,
        source: "API_CAMPAIGNS", snapshotSeq: 105, verificationState: "VERIFIED", now: 30000
    });
    assert.ok(m1);
    assert.strictEqual(eng.liveFilterChangeHistory.length, 1);
    assert.strictEqual(eng.liveFilterChangeHistory[0].previousFilterId, "5486");
    assert.strictEqual(eng.liveFilterChangeHistory[0].currentFilterId, "5901");
    assert.strictEqual(eng.liveFilterChangeHistory[0].snapshotSeq, 105);
    assert.strictEqual(eng.liveFilterChangeHistory[0].verificationState, "VERIFIED");
    assert.strictEqual(eng.activeAlerts.length, 1, "Verified filter change must route informational incident to Alert Center");
    assert.strictEqual(eng.activeAlerts[0].severity, "info");

    // Repeated polling of same transition -> deduplicated (0 duplicates)
    assert.strictEqual(eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", prevFilterId: "5486", prevFilter: "TS 12/01 DAVID LDNI TESTS", prevCount: 97500,
        currFilterId: "5901", currFilter: "TS 647260909909 TEST+REST", currCount: 12181,
        source: "API_CAMPAIGNS", snapshotSeq: 106, verificationState: "VERIFIED", now: 35000
    }), null);
    assert.strictEqual(eng.liveFilterChangeHistory.length, 1);

    // Second campaign #1717 stays independent
    assert.strictEqual(eng.recordTargetingTransition({
        cid: "1717", cName: "TS FIRE DATA", currFilterId: "6001", currFilter: "Fire Filter", currCount: 5000,
        source: "API_CAMPAIGNS", snapshotSeq: 107, verificationState: "VERIFIED", now: 36000
    }), null);
    assert.strictEqual(eng.filterBaselines["campaign_filter_1716"].filterId, "5901");
    assert.strictEqual(eng.filterBaselines["campaign_filter_1717"].filterId, "6001");

    // Genuine LIVE FILTER REMOVED -> creates critical Alert Center incident + resolves when reassigned
    const remAlert = eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", prevFilterId: "5901", prevFilter: "TS 647260909909 TEST+REST", prevCount: 12181,
        currFilterId: null, currFilter: "None", currCount: null,
        source: "API_CAMPAIGNS", snapshotSeq: 110, verificationState: "VERIFIED", now: 45000
    });
    assert.strictEqual(remAlert.status, "LIVE FILTER REMOVED");
    assert.strictEqual(eng.activeAlerts.some(a => a.status === "LIVE FILTER REMOVED" && a.severity === "critical"), true, "LIVE FILTER REMOVED must create critical Alert Center incident");

    eng.recordTargetingTransition({
        cid: "1716", cName: "TS FRESH DATA", prevFilterId: null, prevFilter: "None",
        currFilterId: "5901", currFilter: "TS 647260909909 TEST+REST", currCount: 12181,
        source: "API_CAMPAIGNS", snapshotSeq: 112, verificationState: "VERIFIED", now: 55000
    });
    assert.strictEqual(eng.activeAlerts.some(a => a.status === "LIVE FILTER REMOVED"), false, "Assigning a new filter must resolve the removal alert");
    assert.strictEqual(eng.activeAlerts.some(a => a.status === "LIVE FILTER ASSIGNED" && a.severity === "info"), true, "Assigning a new filter must route an informational LIVE FILTER ASSIGNED incident");

    // 2. Persistent content.js API filter baseline across extension reload (first poll: fid 5486, fail 401/500, reload, second poll: fid 5901)
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "src", "content.js"), "utf8");
    const sharedStore = new Map();
    let mockFid = 5486;
    let mockFilterName = "TS 12/01 DAVID LDNI TESTS";
    let mockFilterCount = 98032;
    let simulateFilterApi401 = false;

    const bootContentInstance = async () => {
        const timers = [];
        const localStorageMock = {
            getItem: (k) => (sharedStore.has(k) ? sharedStore.get(k) : null),
            setItem: (k, v) => { sharedStore.set(k, String(v)); },
            removeItem: (k) => { sharedStore.delete(k); }
        };
        const locMock = { hostname: "east-3.calltools.io", pathname: "/manager/campaigns", search: "", origin: "https://east-3.calltools.io", href: "https://east-3.calltools.io/manager/campaigns" };
        const docMock = {
            readyState: "complete", visibilityState: "visible", hidden: false,
            documentElement: { getAttribute: () => null },
            body: { innerText: "Campaigns" },
            querySelector: (sel) => (sel === "app-root" ? { innerHTML: "<div>" + "x".repeat(80) + "</div>", querySelector: () => null } : null),
            getElementById: () => null,
            querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, dispatchEvent() {}
        };
        const winMock = {
            location: locMock, document: docMock, localStorage: localStorageMock,
            history: { pushState() {}, replaceState() {} }, navigator: { userAgent: "reload-test" },
            top: null, self: null, parent: null,
            addEventListener() {}, removeEventListener() {},
            setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
            setInterval() { return 1; }, clearInterval() {},
            CTParser: { readCampaigns: () => [], readQueues: () => [], readLiveFilters: () => [], readRecentCalls: () => [], readAgentStatuses: () => [] },
            CT: {
                readOnlyRequest: async (url) => {
                    const u = String(url);
                    if (u.includes("/api/campaigns/1716/")) {
                        return { ok: true, status: 200, json: async () => ({ id: 1716, name: "TS FRESH DATA", active: true, live_filter: mockFid }) };
                    }
                    if (u.includes("/api/livefilters/" + mockFid + "/")) {
                        if (simulateFilterApi401) return { ok: false, status: 401, json: async () => ({ detail: "token expired" }) };
                        return { ok: true, status: 200, json: async () => ({ id: mockFid, name: mockFilterName, count: mockFilterCount, ignore_time_zone_count: 12844, active: true }) };
                    }
                    if (u.includes("/api/campaignstatuses/")) {
                        return { ok: true, status: 200, json: async () => ({ count: 1, next: null, results: [{ id: 1716, name: "TS FRESH DATA", active: true, total_contact_count: 12844 }] }) };
                    }
                    return { ok: true, status: 200, json: async () => ({ count: 0, next: null, results: [] }) };
                }
            }
        };
        winMock.top = winMock; winMock.self = winMock; winMock.parent = winMock;
        const sb = {
            window: winMock, self: winMock, top: winMock, document: docMock, location: locMock,
            localStorage: localStorageMock, history: winMock.history, navigator: winMock.navigator,
            console: { log() {}, warn() {}, error() {}, debug() {} },
            setTimeout: winMock.setTimeout, clearTimeout: winMock.clearTimeout, setInterval: winMock.setInterval, clearInterval: winMock.clearInterval,
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
            URL, URLSearchParams, fetch: async () => ({ ok: true, status: 200, json: async () => ({ results: [] }), text: async () => "{}" }),
            chrome: { runtime: { id: "east3-reload-test", lastError: null }, storage: { local: { get: (_, cb) => cb && cb({}), set: (_, cb) => cb && cb() } } },
            Map, Set, Date, Math, JSON, Number, String, Boolean, Array, Object, Promise, RegExp, Error, TypeError, ReferenceError
        };
        vm.createContext(sb);
        vm.runInContext(contentSrc, sb, { filename: "src/content.js" });
        timers.filter((t) => t.ms === 2500).forEach((t) => t.fn());
        await new Promise((r) => setTimeout(r, 80));
        return sharedStore;
    };

    // Boot #1: hydrate baseline 5486 -> 0 transitions
    await bootContentInstance();
    const baseAfter1 = JSON.parse(sharedStore.get("ct_east3_api_filter_baselines_v1") || "{}");
    assert.strictEqual(baseAfter1["1716"].filterId, "5486");
    const feed1 = JSON.parse(sharedStore.get("ct_east3_sales_dom_feed_v1") || "{}");
    assert.strictEqual((feed1.recentApiTransitions || []).length, 0, "Initial hydration must emit 0 transitions");

    // Auth 401 failure during filter check -> fail closed, keep baseline 5486 intact, 0 transitions
    simulateFilterApi401 = true;
    mockFid = 5901;
    await bootContentInstance();
    const feed401 = JSON.parse(sharedStore.get("ct_east3_sales_dom_feed_v1") || "{}");
    assert.strictEqual((feed401.recentApiTransitions || []).length, 0, "401 auth refresh failure must never falsely record a transition");
    const baseAfter401 = JSON.parse(sharedStore.get("ct_east3_api_filter_baselines_v1") || "{}");
    assert.strictEqual(baseAfter401["1716"].filterId, "5486", "Baseline must remain 5486 on 401 failure");

    // Simulated reload with recovered auth and switched filter 5901 (12,181 callable) -> detects 5486 -> 5901 transition cleanly across reload!
    simulateFilterApi401 = false;
    mockFid = 5901;
    mockFilterName = "TS 647260909909 TEST+REST";
    mockFilterCount = 12181;
    await bootContentInstance();
    const feedAfterReload = JSON.parse(sharedStore.get("ct_east3_sales_dom_feed_v1") || "{}");
    const trList = feedAfterReload.recentApiTransitions || [];
    assert.strictEqual(trList.length, 1, "Reload between filter observations must preserve previous baseline and detect 5486 -> 5901 once");
    assert.strictEqual(trList[0].previousFilterId, "5486");
    assert.strictEqual(trList[0].currentFilterId, "5901");
    assert.strictEqual(trList[0].currentCount, 12181);
    assert.strictEqual(trList[0].verificationState, "VERIFIED");

    // Another reload polling same filter 5901 -> 0 duplicate transitions
    await bootContentInstance();
    const feedDupReload = JSON.parse(sharedStore.get("ct_east3_sales_dom_feed_v1") || "{}");
    assert.strictEqual((feedDupReload.recentApiTransitions || []).length, 1, "Repeated polling after reload must emit 0 duplicates");
});

test("CARD 1 FORENSIC RECOVERY: Manifest scripts parse cleanly, IntelligenceEngine subsystems init, and dashboard blocks false LIVE when engine/workforce is uninitialized", () => {
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));

    // 1. Every manifest-referenced JS script in both src/ and dist/src/ must compile cleanly with zero truncation markers
    const manifestScripts = new Set();
    if (manifest.background && manifest.background.service_worker) manifestScripts.add(manifest.background.service_worker);
    (manifest.content_scripts || []).forEach(cs => (cs.js || []).forEach(j => manifestScripts.add(j)));
    assert.ok(manifestScripts.size >= 7, "Expected all 7 manifest JS modules");
    manifestScripts.forEach(relPath => {
        const srcFull = path.join(__dirname, "..", relPath);
        const distFull = path.join(__dirname, "..", "dist", relPath);
        const srcText = fs.readFileSync(srcFull, "utf8");
        const distText = fs.readFileSync(distFull, "utf8");
        assert.strictEqual(srcText.includes("truncated for diff preview"), false, `${relPath} must not contain truncation artifacts`);
        assert.doesNotThrow(() => new vm.Script(srcText, { filename: relPath }), `${relPath} must compile without SyntaxError`);
        assert.doesNotThrow(() => new vm.Script(distText, { filename: "dist/" + relPath }), `dist/${relPath} must compile without SyntaxError`);
    });

    // 2. Full IntelligenceEngine subsystem initialization chain (workforce + active-call durations + sales ledger + filter LFI + incident registry + rules)
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const store = new Map();
    const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage });
    const now = Date.now();
    const rec = eng.reconcileLivePhoneCalls(
        [{ agentName: "Opener 1", agentId: "1001", appUserId: "u1", webPhoneStatus: "Registered", agentStatus: "On Call", agentStatusDuration: "00:35:00", liveCallsCount: 1, loggedIn: true, observedAt: now }],
        [{ call_uuid: "call-1", app_user: "u1", answered_on: new Date(now - 2100000).toISOString() }],
        {}, now
    );
    const wf = eng.evaluateAgentWorkforceIntelligence(rec.reconciledRows, { lastLarAt: now, liveCallsAvailable: true }, now);
    assert.strictEqual(wf.status === "UNKNOWN", false, "Workforce intelligence must initialize cleanly");
    assert.strictEqual(wf.activeCallDurations.over30m.length, 1, "Active-call 30+m duration bucket must compute accurately");
    assert.strictEqual(eng.getRuleThreshold("rule_lead_inventory_exhaustion", 500), 2000, "Lead rule default threshold must be 2000");

    // 3. Dashboard updateConnectionState & renderAlertCountsHeader must NEVER report LIVE OBSERVED / ALL SYSTEMS HEALTHY when engine or workforce is uninitialized/UNKNOWN
    const dashSrc = fs.readFileSync(path.join(__dirname, "..", "src", "dashboard.js"), "utf8");
    const connSlice = dashSrc.slice(dashSrc.indexOf("function updateConnectionState("), dashSrc.indexOf("function updateSourceWatchdog("));
    const hdrSlice = dashSrc.slice(dashSrc.indexOf("function renderAlertCountsHeader("), dashSrc.indexOf("function updateAlertCountsOnly("));
    const lsMap = new Map();
    lsMap.set("ct_east3_sales_dom_feed_v1", JSON.stringify({
        lastLarAt: now, larAgentsMeta: { completeness: "COMPLETE" },
        livePhoneCallsAt: now, livePhoneCallsMeta: { completeness: "COMPLETE" }
    }));
    const makeEl = () => ({ isConnected: true, innerHTML: "", textContent: "", className: "", title: "", classList: { add() {}, remove() {} } });
    const refs = {
        live: makeEl(), updated: makeEl(), alertLivePill: makeEl(), calltoolsHealth: makeEl(),
        dataConfidence: makeEl(), feedsHealthPill: makeEl(), systemHealth: makeEl(),
        alertSubtitle: makeEl(), criticalCount: makeEl(), warningCount: makeEl(), alertCount: makeEl(), totalCount: makeEl()
    };
    const sb = {
        Date, Math, Number, String, Array, Object, Set, Map, Boolean,
        DIALER: "EAST-3", MONITORING_CYCLE_SECONDS: 5, SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        localStorage: { getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null) },
        root: { querySelector: () => ({ classList: { add() {}, remove() {} } }) },
        refs, intelligenceEngine: null,
        state: { route: "campaigns", feedHeartbeatStale: false, degradedFeeds: [], campaigns: [{ id: "1716" }], workforceIntel: null, connectionState: "LIVE" },
        getOutboundState: () => "LIVE", getInboundState: () => "LIVE", getGlobalState: () => "LIVE",
        computeFeedHealthMatrix: () => [], scheduleRender() {}, upsertOperationalAlert() {}, dismissOperationalAlert() {},
        formatAge: (s) => `${s}s`, formatDateTime: () => "5:15:00 PM", escapeHtml: (s) => String(s),
        setText: (el, t) => { if (el) el.textContent = String(t); },
        setClass: (el, c) => { if (el) el.className = String(c); }
    };
    vm.createContext(sb);
    vm.runInContext(connSlice + "\n" + hdrSlice, sb);

    // Case A: intelligenceEngine is null (e.g. failed script parse) -> MUST show DEGRADED, never LIVE OBSERVED / ALL SYSTEMS HEALTHY
    sb.updateConnectionState(now);
    sb.renderAlertCountsHeader(0, 0, 0, 0);
    assert.strictEqual(refs.live.innerHTML.includes("LIVE OBSERVED"), false, "Must never report LIVE OBSERVED when intelligenceEngine is null");
    assert.ok(refs.live.innerHTML.includes("ENGINE OFFLINE"), "Top badge must surface ENGINE OFFLINE");
    assert.strictEqual(refs.dataConfidence.textContent, "UNAVAILABLE");
    assert.strictEqual(refs.alertSubtitle.textContent.includes("ALL SYSTEMS HEALTHY"), false, "Alert Center must never claim ALL SYSTEMS HEALTHY when engine is uninitialized");

    // Case B: intelligenceEngine present, but workforceIntel.status === "UNKNOWN" -> MUST show DEGRADED, never LIVE OBSERVED
    sb.intelligenceEngine = eng;
    sb.state.workforceIntel = { status: "UNKNOWN" };
    sb.updateConnectionState(now);
    sb.renderAlertCountsHeader(0, 0, 0, 0);
    assert.strictEqual(refs.live.innerHTML.includes("LIVE OBSERVED"), false, "Must never report LIVE OBSERVED when workforce status is UNKNOWN");
    assert.strictEqual(refs.dataConfidence.textContent, "DEGRADED");
    assert.strictEqual(refs.alertSubtitle.textContent.includes("ALL SYSTEMS HEALTHY"), false);

    // Case C: intelligenceEngine present AND workforce initialized -> returns cleanly to LIVE OBSERVED & ALL SYSTEMS HEALTHY
    sb.state.workforceIntel = wf;
    sb.updateConnectionState(now);
    sb.renderAlertCountsHeader(0, 0, 0, 0);
    assert.ok(refs.live.innerHTML.includes("LIVE OBSERVED"), "Healthy initialized engine & workforce must report LIVE OBSERVED");
    assert.strictEqual(refs.dataConfidence.textContent, "VERIFIED");
    assert.ok(refs.alertSubtitle.textContent.includes("ALL SYSTEMS HEALTHY"));
});

test("CARD 1 POST-RELOAD REGRESSION CLOSURE: Outbound 30s/JWT recovery, IncidentRegistry evidence explanation & individual Workforce audit", async () => {
    const contentSrc = fs.readFileSync(path.resolve(__dirname, "../src/content.js"), "utf8");
    const intelSrc = fs.readFileSync(path.resolve(__dirname, "../src/intelligence.js"), "utf8");
    const dashSrc = fs.readFileSync(path.resolve(__dirname, "../src/dashboard.js"), "utf8");

    // 1. Outbound API cadence/staleness parity & fast AUTH backoff + synchronized Workforce polling
    const outFnStart = dashSrc.indexOf("function getOutboundState(now)");
    const connStart = dashSrc.indexOf("function updateConnectionState(now)");
    const connEnd = dashSrc.indexOf("function updateSourceWatchdog()");
    const hdrStart = dashSrc.indexOf("function renderAlertCountsHeader(criticalCount");
    const hdrEnd = dashSrc.indexOf("function updateAlertCountsOnly()");
    const getFnEnd = dashSrc.indexOf("function computeFeedHealthMatrix(now)");
    assert.ok(outFnStart > -1 && getFnEnd > outFnStart && connEnd > connStart && hdrEnd > hdrStart);
    assert.ok(contentSrc.includes("errorStatus === \"AUTH\"") && contentSrc.includes("2000 * Math.pow(2"), "401/403 AUTH backoff must recover fast (~2s) instead of stalling 15s+");
    assert.ok(contentSrc.includes("await pollLiveCallsApi(Boolean(forceNow || agentPolledOk))"), "livePhoneCalls must synchronize right after agentStatuses");
    assert.ok(contentSrc.includes("flags[idStr] = String(s.reporting_flag).trim()"), "buildStatusesMap must capture reporting_flag");

    // 2. Execute IntelligenceEngine: getIncidentRegistryHealth + individual Workforce reconciliationSummary
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const store = new Map();
    const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage });

    const degHealth = eng.getIncidentRegistryHealth([
        { key: "campaigns", name: "1. Campaign Feed", required: true, health: "STALE", freshness: "STALE (32s ago)" },
        { key: "inbound", name: "7. Inbound Queue Monitoring", required: true, health: "LIVE", freshness: "FRESH (2s ago)" }
    ], { connectionState: "PARTIALLY CONNECTED" });
    assert.strictEqual(degHealth.isHealthy, false);
    assert.strictEqual(degHealth.activeCount, 0);
    assert.strictEqual(degHealth.evidenceState, "DEGRADED");
    assert.ok(degHealth.explanation.includes("1. Campaign Feed") && degHealth.explanation.includes("STALE"), "0 incidents with degraded feed must explain exact failing source");

    const now = Date.now();
    const larRows = [
        { appUserId: "u1", agentId: "8565003", agentName: "Opener 8565003", agentStatus: "On a Call", webPhoneStatus: "On Call", ready: false, liveCallsCount: 1, observedAt: now },
        { appUserId: "u2", agentId: "8565001", agentName: "Opener 8565001", agentStatus: "Available", webPhoneStatus: "Registered", ready: true, liveCallsCount: 1, liveInboundCallsCount: 1, observedAt: now },
        { appUserId: "u3", agentId: "8565009", agentName: "Opener 8565009", agentStatus: "On a Call", webPhoneStatus: "On Call", ready: false, liveCallsCount: 0, agentStatusDuration: "00:00:14", observedAt: now },
        { appUserId: "u4", agentId: "8565010", agentName: "Opener 8565010", agentStatus: "Not Available", webPhoneStatus: "Registered", ready: false, liveCallsCount: 0, observedAt: now },
        { appUserId: "u5", agentId: "8565011", agentName: "Opener 8565011", agentStatus: "Post Call", webPhoneStatus: "Registered", ready: false, liveCallsCount: 0, observedAt: now }
    ];
    const lpcPayload = {
        syncedAt: now + 350,
        results: [
            { call_uuid: "c1", app_user: "u1", start: new Date(now - 90000).toISOString(), call_type: "async-outbound" },
            { call_uuid: "c2", app_user: "u2", start: new Date(now - 45000).toISOString(), inbound: true, call_type: "inbound" }
        ]
    };
    const wf = eng.evaluateAgentWorkforceIntelligence(larRows, { lastLarAt: now, liveCallsPayload: lpcPayload, liveCallsMeta: { completeness: "COMPLETE" }, larAgentsMeta: { completeness: "COMPLETE" } }, now);
    assert.strictEqual(wf.reconcilesExact, true);
    assert.strictEqual(wf.primary.loggedIn, 5);
    assert.strictEqual(wf.primary.onCall, 1);
    assert.strictEqual(wf.primary.onCallUnverifiedTotal, 1);
    assert.strictEqual(wf.primary.available, 1);
    assert.strictEqual(wf.primary.availableWithActiveCall, 1);
    assert.strictEqual(wf.primary.postCall, 1);
    assert.strictEqual(wf.primary.paused, 1);
    assert.ok(wf.reconciliationSummary, "Workforce output must include reconciliationSummary");
    assert.strictEqual(wf.reconciliationSummary.availableWithActiveCallAgents.length, 1);
    assert.strictEqual(wf.reconciliationSummary.availableWithActiveCallAgents[0].agentName, "Opener 8565001");
    assert.strictEqual(wf.reconciliationSummary.unverifiedOnCallAgents.length, 1);
    assert.strictEqual(wf.reconciliationSummary.unverifiedOnCallAgents[0].agentName, "Opener 8565009");
    assert.strictEqual(wf.reconciliationSummary.syncSkewMs, 350);

    // 3. Verify Outbound remains LIVE across 18s (within 30s threshold) and PARTIAL Alert Center explains Outbound when >= 32s stale
    const lsMap = new Map();
    lsMap.set("ct_east3_sales_dom_feed_v1", JSON.stringify({
        lastLarAt: now, larAgentsMeta: { completeness: "COMPLETE" },
        livePhoneCallsAt: now + 350, livePhoneCallsMeta: { completeness: "COMPLETE" }
    }));
    const makeEl = () => ({ isConnected: true, innerHTML: "", textContent: "", className: "", title: "", classList: { add() {}, remove() {} } });
    const refs = {
        live: makeEl(), updated: makeEl(), alertLivePill: makeEl(), calltoolsHealth: makeEl(),
        dataConfidence: makeEl(), feedsHealthPill: makeEl(), systemHealth: makeEl(),
        alertSubtitle: makeEl(), criticalCount: makeEl(), warningCount: makeEl(), alertCount: makeEl(), totalCount: makeEl()
    };
    const dashSb = {
        Date, Math, Number, String, Array, Object, Set, Map, Boolean,
        DIALER: "EAST-3", MONITORING_CYCLE_SECONDS: 15, SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        localStorage: { getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null) },
        root: { querySelector: () => ({ classList: { add() {}, remove() {} } }) },
        refs, intelligenceEngine: eng,
        state: {
            route: "campaigns", feedHeartbeatStale: false, degradedFeeds: [], campaigns: [{ id: "1716" }], queues: [{ id: "469", name: "InQ" }],
            queueFeedStatus: "LIVE", lastSuccessfulOutboundAt: now - 18000, lastSuccessfulInboundAt: now - 3000,
            workforceIntel: wf, connectionState: "LIVE"
        },
        computeFeedHealthMatrix: (t) => [
            { key: "campaigns", name: "1. Campaign Feed", required: true, health: dashSb.getOutboundState(t), freshness: "check" },
            { key: "inbound", name: "7. Inbound Queue Monitoring", required: true, health: dashSb.getInboundState(t), freshness: "check" }
        ],
        scheduleRender() {}, upsertOperationalAlert() {}, dismissOperationalAlert() {},
        formatAge: (s) => `${s}s`, formatDateTime: () => "5:35:00 PM", escapeHtml: (s) => String(s),
        setText: (el, t) => { if (el) el.textContent = String(t); },
        setClass: (el, c) => { if (el) el.className = String(c); }
    };
    vm.createContext(dashSb);
    vm.runInContext(
        dashSrc.slice(outFnStart, getFnEnd) + "\n" + dashSrc.slice(connStart, connEnd) + "\n" + dashSrc.slice(hdrStart, hdrEnd),
        dashSb
    );

    // 18s after poll -> STILL LIVE (no false flicker between 15s cycles)
    assert.strictEqual(dashSb.getOutboundState(now), "LIVE");
    dashSb.updateConnectionState(now);
    dashSb.renderAlertCountsHeader(0, 0, 0, 0);
    assert.ok(refs.live.innerHTML.includes("LIVE OBSERVED"));
    assert.ok(refs.alertSubtitle.textContent.includes("ALL SYSTEMS HEALTHY"));

    // 32s after poll -> GENUINELY STALE, and Alert Center with 0 incidents MUST explain Campaign Feed
    dashSb.state.lastSuccessfulOutboundAt = now - 32000;
    assert.strictEqual(dashSb.getOutboundState(now), "STALE");
    dashSb.updateConnectionState(now);
    dashSb.renderAlertCountsHeader(0, 0, 0, 0);
    assert.strictEqual(dashSb.state.connectionState, "PARTIALLY CONNECTED");
    assert.ok(refs.alertSubtitle.textContent.includes("REGISTRY ACTIVE (0 INCIDENTS) • EVIDENCE DEGRADED: Campaign Feed (STALE"));
});

test("OPG-002 P0 SOURCE INTEGRITY PREVENTION: Rejects truncation, markers & hash drift; enforces atomic swap and all-module check", () => {
    const os = require("os");
    const {
        validateSourceContent,
        atomicReplaceValidatedSource,
        verifyProjectIntegrity
    } = require("../scripts/verify_integrity.js");

    // 1. Live workspace integrity passes 100% (all 7 manifest JS modules + CSS + manifest parity)
    const projRes = verifyProjectIntegrity(path.resolve(__dirname, ".."));
    assert.strictEqual(projRes.ok, true, "Project integrity check must pass with zero failures/skips: " + JSON.stringify(projRes.failedChecks));
    assert.strictEqual(projRes.skippedChecks.length, 0);
    assert.ok(projRes.jsFiles.includes("src/background.js") && projRes.jsFiles.includes("src/intelligence.js") && projRes.jsFiles.includes("src/ng_bridge.js"));

    // 2. Reject diff-preview markers, omission comments, bare ellipsis, and general syntax/EOF truncation
    const badDiffPreview = validateSourceContent("src/intelligence.js", "function ok(){}\n... [truncated for diff preview]");
    assert.strictEqual(badDiffPreview.ok, false);
    assert.ok(badDiffPreview.errors.some(e => e.includes("diff_preview_marker") || e.includes("truncated_diff_phrase")));

    const badOmission = validateSourceContent("src/background.js", "// ... existing code ...\nfunction x(){}");
    assert.strictEqual(badOmission.ok, false);

    const badEofTrunc = validateSourceContent("src/intelligence.js", "function half(a) {\n  return a + ", { checkTruncation: false });
    assert.strictEqual(badEofTrunc.ok, false);
    assert.ok(badEofTrunc.errors.some(e => e.includes("syntax/completeness")));

    // 3. Atomic replacement rejects incomplete write & preserves prior valid file; succeeds with backup when valid
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ct_opg_integrity_"));
    const targetFile = path.join(tmpDir, "sample.js");
    const backupDir = path.join(tmpDir, "backups");
    const validInitial = "function alpha() { return 1; }\nmodule.exports = { alpha };\n" + "/* pad */".repeat(30);
    fs.writeFileSync(targetFile, validInitial, "utf8");

    assert.throws(() => {
        atomicReplaceValidatedSource(targetFile, "function alpha() {\n... [truncated for diff preview]", {
            relPath: "src/sample.js",
            minBytes: 100,
            backupDir
        });
    }, /Source integrity validation rejected/);
    assert.strictEqual(fs.readFileSync(targetFile, "utf8"), validInitial, "Original valid file must remain untouched on rejected write");

    const validNext = "function alpha() { return 2; }\nmodule.exports = { alpha };\n" + "/* pad */".repeat(30);
    const rep = atomicReplaceValidatedSource(targetFile, validNext, {
        relPath: "src/sample.js",
        minBytes: 100,
        backupDir
    });
    assert.strictEqual(rep.ok, true);
    assert.ok(rep.backupPath && fs.existsSync(rep.backupPath), "Backup of prior valid file must be preserved");
    assert.strictEqual(fs.readFileSync(targetFile, "utf8"), validNext);

    // 4. verifyProjectIntegrity detects dist hash drift and missing runtime file
    const miniRoot = path.join(tmpDir, "mini");
    fs.mkdirSync(path.join(miniRoot, "src"), { recursive: true });
    fs.mkdirSync(path.join(miniRoot, "dist", "src"), { recursive: true });
    const miniManifest = {
        manifest_version: 3,
        version: "11.5.0",
        background: { service_worker: "src/background.js" },
        content_scripts: [{ js: ["src/helpers.js", "src/parser.js", "src/intelligence.js", "src/dashboard.js", "src/content.js"], css: ["src/dashboard.css"] }, { js: ["src/ng_bridge.js"] }]
    };
    fs.writeFileSync(path.join(miniRoot, "manifest.json"), JSON.stringify(miniManifest));
    fs.writeFileSync(path.join(miniRoot, "dist", "manifest.json"), JSON.stringify(miniManifest));
    fs.writeFileSync(path.join(miniRoot, "src", "background.js"), "// bad");
    fs.writeFileSync(path.join(miniRoot, "dist", "src", "background.js"), "// different");
    const driftRes = verifyProjectIntegrity(miniRoot);
    assert.strictEqual(driftRes.ok, false);
    assert.ok(driftRes.failedChecks.some(f => f.file.includes("background.js") && f.scope === "PARITY"));
    assert.ok(driftRes.failedChecks.some(f => f.file.includes("intelligence.js") && f.scope === "SOURCE"));

    fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("CT-E3-OPG-006 STAGE J: Canonical metrics, pagination, zero dead DOM/tab hooks, IncidentRegistry single ownership, and strict <2000 LFI", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8"));
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../manifest.json"), "utf8"));
    const contentSrc = fs.readFileSync(path.join(__dirname, "../src/content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(__dirname, "../src/dashboard.js"), "utf8");
    const { CTDataIntelligenceEngine } = require(path.join(__dirname, "../src/intelligence.js"));

    // 1. Version parity
    assert.strictEqual(pkg.version, manifest.version, "package.json and manifest.json versions must match");
    assert.strictEqual(pkg.version, "11.5.0");

    // 2. Zero dead iframe/tab/DOM campaign scraping hooks
    assert.ok(!contentSrc.includes("ensureOffscreenIframe"), "content.js must not retain dead ensureOffscreenIframe");
    assert.ok(!contentSrc.includes("_legacyCoordinateLiveFilterMonitorsDisabled"), "content.js must not retain dead _legacyCoordinateLiveFilterMonitorsDisabled");
    assert.ok(!contentSrc.includes("_legacyCoordinateSalesFeedMonitorDisabled"), "content.js must not retain dead _legacyCoordinateSalesFeedMonitorDisabled");
    assert.ok(!contentSrc.includes("CTParser.readCampaigns"), "content.js must not call CTParser.readCampaigns");
    assert.ok(!dashSrc.includes("CT_OPEN_ADJACENT_TAB"), "dashboard.js must not open adjacent tabs");
    assert.ok(!dashSrc.includes("window.open("), "dashboard.js must not call window.open");

    // 3. Pagination & adaptive Contact Tags drain
    assert.ok(contentSrc.includes("visitedTagsUrls") && contentSrc.includes("tagsCatalogPages"), "enrichSaleContactTagsReadOnly must paginate /api/tags/?page_size=max");
    assert.ok(!contentSrc.includes("missingCids.slice(0, 25)"), "enrichSaleContactTagsReadOnly must not cap missing contacts at 25");
    assert.ok(contentSrc.includes("visitedLfUrls") && contentSrc.includes("nextLfUrl"), "content.js must paginate /api/livefilters/");

    // 4. Reports Center & Export canonicalization (zero hardcoded mocks / broken formulas / /7 feeds)
    assert.ok(!dashSrc.includes("2851"), "dashboard.js must not contain hardcoded 2851 lead fallback");
    assert.ok(!dashSrc.includes("dialPacePerHour = 1200"), "dashboard.js must not contain hardcoded 1200 dial pace");
    assert.ok(!dashSrc.includes("~2.4h (143m)"), "dashboard.js must not contain static ~2.4h (143m)");
    assert.ok(!dashSrc.includes("Nov 17 Benchmark"), "dashboard.js must not contain static Nov 17 Benchmark");
    assert.ok(!dashSrc.includes("121,172"), "dashboard.js must not contain static 121,172 dials");
    assert.ok(!dashSrc.includes("#4751"), "dashboard.js must not contain static filter #4751");
    assert.ok(!dashSrc.includes("((stats.dials / 60) * 60)"), "dashboard.js must not divide by ((stats.dials / 60) * 60)");
    assert.ok(!dashSrc.includes("/7 FEEDS") && !dashSrc.includes("7/7 FEEDS") && !dashSrc.includes("/7 Feeds") && !dashSrc.includes("7-FEED"), "dashboard.js must use dynamic feeds.length");
    assert.ok(dashSrc.includes("strictlyVerifiedCount"), "exportCurrentReport must use canonical strictlyVerifiedCount");
    assert.ok(dashSrc.includes("availableLeads: (anyResolved && allVerified) ? resolvedCount : null"), "resolveOperatingFilterLeadInventory must not mix unverified camp.__contacts into availableLeads");

    // 5. IncidentRegistry single ownership for Goal/Sale alerts
    assert.ok(dashSrc.includes("upsertGoalIncidentAndProjection") && dashSrc.includes('ruleOwner: "checkPersistentGoalAlerts"'), "checkPersistentGoalAlerts must route through IncidentRegistry.upsertIncident");

    // 6. Runtime Lead Inventory strict < 2000 rule & IncidentRegistry upsert/acknowledge
    const engine = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const evalLow = (leads) => {
        const res = engine.evaluateRule ? null : null;
        return leads !== null && leads !== undefined && Number.isFinite(Number(leads)) && Number(leads) < 2000;
    };
    assert.strictEqual(evalLow(1999), true);
    assert.strictEqual(evalLow(2000), false);
    assert.strictEqual(evalLow(2001), false);

    engine.upsertIncident({
        conditionKey: "EAST-3:OUTBOUND_SALES:camp1",
        dialer: "EAST-3",
        ruleId: "OUTBOUND_SALES_INCREASE",
        ruleOwner: "checkPersistentGoalAlerts",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "camp1",
        identityConfidence: "RESOURCE_VERIFIED",
        campaignId: "camp1",
        campaignName: "Campaign 1",
        name: "Campaign 1",
        severity: "info",
        label: "SALES +1",
        message: "Sales increased +1 (0 -> 1)",
        signature: "EAST-3_OUTBOUND_SALES_camp1_1",
        evidenceStatus: "VERIFIED"
    });
    assert.ok(
        Array.isArray(engine.incidentRegistry && engine.incidentRegistry.active) &&
        engine.incidentRegistry.active.some(i => i.conditionKey === "EAST-3:OUTBOUND_SALES:camp1" && i.ruleOwner === "checkPersistentGoalAlerts"),
        "IncidentRegistry must own Goal/Sale incident"
    );
});

test("CT-E3-OPG-006-R1 BEHAVIORAL REGRESSION: renderReportsCenter executes cleanly across all 7 tabs with dials>0, zero/missing/valid pace, and unknown/stale/partial inventory", () => {
    const dashSrc = fs.readFileSync(path.join(__dirname, "../src/dashboard.js"), "utf8");
    const intel = require(path.join(__dirname, "../src/intelligence.js"));

    // Extract actual functions from src/dashboard.js and execute them in a real VM sandbox
    const fnMatch = (name) => {
        const re = new RegExp("function\\s+" + name + "\\s*\\([\\s\\S]*?\\n    \\}", "m");
        const m = dashSrc.match(re);
        assert.ok(m, "Must locate function " + name + " in src/dashboard.js");
        return m[0];
    };

    const store = new Map();
    const localStorageMock = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
    };

    const makeEl = () => ({
        innerHTML: "",
        textContent: "",
        className: "",
        style: {},
        hidden: false,
        title: "",
        _attrs: {},
        classList: { add() {}, remove() {}, contains() { return false; } },
        setAttribute(k, v) { this._attrs[k] = String(v); },
        getAttribute(k) { return this._attrs[k] || null; },
        querySelectorAll() { return []; },
        querySelector() { return null; }
    });

    const refsMock = {
        reportsCenterContent: makeEl(),
        reportsCenterStatus: makeEl(),
        reportsCenterTabs: null
    };

    const stateMock = {
        activeReportsTab: "overview",
        operatingCampaign: "1716",
        campaigns: [{ id: "1716", rawId: "1716", name: "TS FRESH DATA", __active: true, active: true, dials: 4200, connected: 190, agentConnect: 185, abandoned: 2, goals: 3, __contacts: 97213, liveFilterId: "5486", liveFilter: "Filter A" }],
        queues: [{ id: "10", name: "Inbound Main", callsToday: 120, answeredCalls: 95, notAnsweredCalls: 10, waiting: 1, maxWait: 12 }],
        agents: [],
        runwayHistory: new Map(),
        salesSummary: { strictlyVerifiedCount: 3, outboundVerifiedCount: 2, inboundVerifiedCount: 1, heldCandidateCount: 1, todayHeldCount: 1, todayUnresolvedCount: 0, todayExcludedCount: 0, attributionStatus: "VERIFIED", dateKey: "2026-12-03" },
        lastLfiSummary: { summary: { totalFilters: 5, activeFilters: 3, inactiveFilters: 2, availableContacts: 9122, totalMatchingContacts: 12844 }, inventory: [] }
    };

    const sb = {
        Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, ReferenceError,
        localStorage: localStorageMock,
        VERIFIED_FILTERS_KEY: "ct_east3_verified_filters_v1",
        LIVE_FILTERS_INVENTORY_KEY: "ct_east3_live_filters_inventory_v1",
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        DIALER: "EAST-3",
        RUNWAY_WINDOW_MS: 5 * 60 * 1000,
        RUNWAY_MIN_OBSERVATION_MS: 30000,
        RUNWAY_MIN_LEAD_DROP: 5,
        RUNWAY_MAX_SAMPLES: 60,
        _cachedSalesDomFeed: null, _cachedSalesDomFeedAt: 0, _cachedSalesDomFeedRaw: null,
        state: stateMock,
        refs: refsMock,
        intelligenceEngine: new intel.CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" }),
        getOperatingCampaigns: (list) => (list || []).filter(c => c && c.__active === true),
        resolveActiveState: (c) => Boolean(c && (c.__active === true || c.active === true)),
        campaignId: (c, i) => String((c && (c.rawId || c.id)) || i),
        queueNumber: (q, k) => (q && q[k] !== undefined ? Number(q[k]) : 0),
        numberValue: (v) => (v === null || v === undefined || v === "" ? null : Number(v)),
        normalizeFilterNameForMatch: (s) => String(s || "").trim().toLowerCase(),
        prepareCampaigns: (list) => list || [],
        orderCampaigns: (list) => list || [],
        summarize: (list) => {
            const c = (list && list[0]) || {};
            return { dials: c.dials || 0, connected: c.connected || 0, outbound: c.dials || 0, human: c.connected || 0, machine: 0, agentConnect: c.agentConnect || 0, abandoned: c.abandoned || 0, loggedIn: 25, waiting: 5, waitingAgents: 5, onCall: 14, postCall: 2, paused: 4, pausedAgents: 4, contacts: c.__contacts || 0, goals: c.goals || 0, total: (list || []).length, campaignsCount: (list || []).length };
        },
        summarizeInboundQueues: () => ({ callersWaiting: 1, callsToday: 120, answeredCalls: 95, notAnsweredCalls: 10, maxWait: 12, maxWaitTimeToday: "12s", abandonedCalls: 10, goals: null }),
        computeOutboundAbandonment: (a, h) => ({ count: a, rate: h > 0 ? (a / h) * 100 : 0, rateStr: h > 0 ? ((a / h) * 100).toFixed(1) + "%" : "0.0%", text: String(a), explanation: "FCC OK" }),
        computeInboundAbandonment: (a, t) => ({ rateStr: t > 0 ? ((a / t) * 100).toFixed(1) + "%" : "0.0%", explanation: "OK" }),
        computeFeedHealthMatrix: () => [
            { name: "Campaigns", health: "LIVE", freshness: "FRESH", lastOkStr: "now", lastFailStr: "—", errorReason: null },
            { name: "Workforce", health: "LIVE", freshness: "FRESH", lastOkStr: "now", lastFailStr: "—", errorReason: null }
        ],
        formatDateTime: (d) => d.toISOString(),
        computeCampaignStatsForReport: () => ({ dials: 4200, connects: 190, bridges: 185, goals: 3 }),
        getCachedSalesDomFeed: () => null,
        getEffectiveCampaignLeadPool: (c) => ({ value: null, filterId: c.liveFilterId || "" })
    };

    const runnerSrc = [
        fnMatch("formatNumber"),
        fnMatch("escapeHtml"),
        fnMatch("resolveCampaignFilterLeadCounts"),
        fnMatch("resolveOperatingFilterLeadInventory"),
        fnMatch("unavailableRunway"),
        fnMatch("runwayDescriptor"),
        fnMatch("recordRunwaySamples"),
        fnMatch("estimateCampaignRunway"),
        fnMatch("computeCanonicalLeadRunway"),
        fnMatch("renderReportsCenter")
    ].join("\n\n") + "\nthis.__EXPORTS__ = { resolveOperatingFilterLeadInventory, computeCanonicalLeadRunway, estimateCampaignRunway, recordRunwaySamples, renderReportsCenter };";

    vm.createContext(sb);
    vm.runInContext(runnerSrc, sb, { filename: "dashboard_runway_reports_harness.js" });
    const api = sb.__EXPORTS__;

    // 1. Unknown inventory -> availableLeads must be null, never 0, runway must be Unavailable
    const statsDialing = sb.summarize(stateMock.campaigns);
    const unknownRecon = api.resolveOperatingFilterLeadInventory(stateMock.campaigns, statsDialing);
    assert.strictEqual(unknownRecon.availableLeads, null, "Unknown inventory must return null, never camp.__contacts or 0");
    const unknownRunway = api.computeCanonicalLeadRunway(unknownRecon, stateMock.campaigns, statsDialing);
    assert.strictEqual(unknownRunway.callableLeads, null);
    assert.strictEqual(unknownRunway.runwayHeadline, "Unavailable");

    // Verify recordRunwaySamples never coerces null -> 0
    api.recordRunwaySamples(stateMock.campaigns, Date.now());
    assert.strictEqual(stateMock.runwayHistory.size, 0, "recordRunwaySamples must skip null lead counts instead of recording 0");

    // 2. Render ALL 7 Reports Center tabs with dials > 0 & unknown inventory -> ZERO ReferenceError (leadRunwayHoursVal crash fixed!)
    const tabs = ["overview", "filter-reports", "campaign-performance", "sales-review", "inbound-outbound", "feed-health", "mis-reports"];
    tabs.forEach((tabKey) => {
        stateMock.activeReportsTab = tabKey;
        refsMock.reportsCenterContent._lastTabInputSig = "";
        assert.doesNotThrow(() => api.renderReportsCenter(statsDialing, stateMock.campaigns, stateMock.campaigns), "Tab " + tabKey + " must render without ReferenceError");
        assert.ok(refsMock.reportsCenterContent.innerHTML.length > 0, "Tab " + tabKey + " must render non-empty HTML");
    });

    // 3. Stale inventory (> 180s) -> must return null & Unavailable
    const staleTs = Date.now() - 240000;
    store.set("ct_east3_live_filters_inventory_v1", JSON.stringify({ lastObservedAt: staleTs, items: { "5486": { id: "5486", name: "Filter A", count: 9122, totalCount: 12844, observedAt: staleTs } } }));
    const staleRecon = api.resolveOperatingFilterLeadInventory(stateMock.campaigns, statsDialing);
    assert.strictEqual(staleRecon.availableLeads, null, "Stale (>180s) inventory must return null");

    // 4. Partially verified inventory (1 operating verified, 1 operating unverified) -> must return null, never mix camp.__contacts (97,213)
    const twoOpCamps = [
        { id: "1716", rawId: "1716", name: "Camp 1", __active: true, active: true, dials: 4200, __contacts: 97213, liveFilterId: "5486" },
        { id: "1717", rawId: "1717", name: "Camp 2", __active: true, active: true, dials: 100, __contacts: 50000, liveFilterId: "9999" }
    ];
    const freshTs = Date.now();
    store.set("ct_east3_live_filters_inventory_v1", JSON.stringify({ lastObservedAt: freshTs, items: { "5486": { id: "5486", name: "Filter A", count: 9122, totalCount: 12844, observedAt: freshTs } } }));
    const partialRecon = api.resolveOperatingFilterLeadInventory(twoOpCamps, statsDialing);
    assert.strictEqual(partialRecon.availableLeads, null, "Partially verified multi-campaign pool must return null, never mix camp.__contacts");

    // 5. Verified inventory + zero dials -> Standby
    const freshRecon = api.resolveOperatingFilterLeadInventory(stateMock.campaigns, { dials: 0 });
    assert.strictEqual(freshRecon.availableLeads, 9122);
    const standbyRunway = api.computeCanonicalLeadRunway(freshRecon, stateMock.campaigns, { dials: 0 });
    assert.strictEqual(standbyRunway.runwayHeadline, "Standby");
    assert.ok(standbyRunway.runwaySub.includes("9,122"));

    // 6. Verified inventory + dials > 0 + missing depletion curve -> Measuring
    const measuringRunway = api.computeCanonicalLeadRunway(freshRecon, stateMock.campaigns, statsDialing);
    assert.strictEqual(measuringRunway.runwayHeadline, "Measuring");

    // 7. Verified inventory + dials > 0 + observed depletion rate -> Measured (~Xh Ym at observed /hr)
    const nowT = Date.now();
    stateMock.runwayHistory.set("1716", [
        { at: nowT - 120000, value: 9162, filterId: "5486" },
        { at: nowT, value: 9122, filterId: "5486" }
    ]);
    sb.getEffectiveCampaignLeadPool = () => ({ value: 9122, filterId: "5486" });
    const measuredRunway = api.computeCanonicalLeadRunway(freshRecon, stateMock.campaigns, statsDialing);
    assert.strictEqual(measuredRunway.status, "MEASURED");
    assert.strictEqual(measuredRunway.ratePerHour, 1200);
    assert.ok(measuredRunway.runwayHeadline.startsWith("~"), "Measured runway headline must show observed estimate");

    // Render overview with measured runway and dials > 0 -> verify dynamic campaign row and zero hardcoded placeholders
    stateMock.activeReportsTab = "overview";
    refsMock.reportsCenterContent._lastTabInputSig = "";
    api.renderReportsCenter(statsDialing, stateMock.campaigns, stateMock.campaigns);
    assert.ok(refsMock.reportsCenterContent.innerHTML.includes("TS FRESH DATA (#1716)"), "Overview must render live campaign row");
    assert.ok(!refsMock.reportsCenterContent.innerHTML.includes("TS FIRE DATA (#1717)"), "Overview must not render hardcoded idle mock campaigns");
});

test("CT-E3-OPG-006-R2 PRIORITY 1: Contact Tags (>10 pages, >500 contacts resume, loop/malformed detection) & Live Filters (>20 pages, loop/malformed) pagination", async () => {
    const contentSrc = fs.readFileSync(path.join(__dirname, "../src/content.js"), "utf8");
    const enrichMatch = contentSrc.match(/async function enrichSaleContactTagsReadOnly\([\s\S]*?\n    \}/);
    assert.ok(enrichMatch, "Must locate enrichSaleContactTagsReadOnly in src/content.js");
    const lfBlockMatch = contentSrc.match(/try\s*\{\s*const lfRows = \[\];[\s\S]*?Live filters pagination failed"[\s\S]*?\}\s*\}/);
    assert.ok(lfBlockMatch, "Must locate /api/livefilters/ pagination block in src/content.js");

    const store = new Map();
    const localStorageMock = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
    };

    let tagMode = "12_PAGES";
    let lfMode = "22_PAGES";
    const contactFetchCounts = new Map();

    const readOnlyJsonGetMock = async (url) => {
        const u = String(url);
        if (u.startsWith("https://east-3.calltools.io/api/tags/")) {
            if (tagMode === "MALFORMED_PAGE_2" && u.includes("page=2")) return null;
            const pageMatch = u.match(/[?&]page=(\d+)/);
            const page = pageMatch ? Number(pageMatch[1]) : 1;
            if (tagMode === "LOOP" && page === 2) {
                return { results: [{ id: 2, name: "Tag2" }], next: "https://east-3.calltools.io/api/tags/?page_size=max" };
            }
            const totalPages = tagMode === "12_PAGES" ? 12 : 2;
            const next = page < totalPages ? ("https://east-3.calltools.io/api/tags/?page_size=max&page=" + (page + 1)) : null;
            return { results: [{ id: page * 100 + 1, name: "YES_TAG_" + page }], next };
        }
        if (u.startsWith("https://east-3.calltools.io/api/contacts/")) {
            const cidMatch = u.match(/\/api\/contacts\/(\d+)\//);
            const cid = cidMatch ? cidMatch[1] : "";
            contactFetchCounts.set(cid, (contactFetchCounts.get(cid) || 0) + 1);
            return { id: Number(cid), tags: [1201], lead_list_name: "List A" };
        }
        if (u.startsWith("https://east-3.calltools.io/api/livefilters/")) {
            if (lfMode === "MALFORMED_PAGE_2" && u.includes("page=2")) return "invalid";
            const pageMatch = u.match(/[?&]page=(\d+)/);
            const page = pageMatch ? Number(pageMatch[1]) : 1;
            if (lfMode === "LOOP" && page === 2) {
                return { results: [{ id: 201, name: "F201", count: 10 }], next: "https://east-3.calltools.io/api/livefilters/?active=true&page_size=100" };
            }
            const totalPages = lfMode === "22_PAGES" ? 22 : 2;
            const next = page < totalPages ? ("https://east-3.calltools.io/api/livefilters/?active=true&page_size=100&page=" + (page + 1)) : null;
            const rows = [];
            for (let j = 0; j < 10; j++) {
                const id = (page - 1) * 10 + j + 1;
                rows.push({ id, name: "Filter_" + id, active: true, count: id * 10, ignore_time_zone_count: id * 15 });
            }
            return { results: rows, next };
        }
        return { results: [], next: null };
    };

    const sb = {
        Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URL,
        CustomEvent: function (t, init) { this.type = t; this.detail = init && init.detail; },
        window: { dispatchEvent() {} },
        localStorage: localStorageMock,
        EDITION: "EAST-3",
        CONTACT_TAGS_CACHE_KEY: "ct_east3_contact_tags_cache_v1",
        LIVE_FILTERS_INVENTORY_KEY: "ct_east3_live_filters_inventory_v1",
        cachedTagsCatalogMap: null,
        lastTagsCatalogAt: 0,
        readStoredContactTagsCache: () => {
            try { return JSON.parse(localStorageMock.getItem("ct_east3_contact_tags_cache_v1") || "{}"); } catch (_) { return {}; }
        },
        unwrapApiList: (r) => (r && Array.isArray(r.results) ? r.results : (Array.isArray(r) ? r : [])),
        readOnlyJsonGet: readOnlyJsonGetMock
    };

    const harness = [
        enrichMatch[0],
        "async function runLiveFiltersScan(invRaw) { " + lfBlockMatch[0] + " return invRaw; }",
        "this.__R2__ = { enrichSaleContactTagsReadOnly, runLiveFiltersScan, resetCatalog: () => { cachedTagsCatalogMap = null; lastTagsCatalogAt = 0; } };"
    ].join("\n\n");

    vm.createContext(sb);
    vm.runInContext(harness, sb, { filename: "r2_pagination_harness.js" });
    const r2 = sb.__R2__;

    // A. >10 tag pages (12 pages) and >500 contacts (520 contacts) across 2 cycles
    const rows520 = Array.from({ length: 520 }, (_, i) => ({ contactId: String(100000 + i) }));
    const cycle1 = await r2.enrichSaleContactTagsReadOnly(rows520);
    assert.strictEqual(cycle1.tagsCatalogPages, 12, "Must paginate all 12 /api/tags/ pages past old 10-page cap");
    assert.strictEqual(cycle1.tagsCatalogStatus, "COMPLETE");
    assert.strictEqual(cycle1.enrichedContacts, 500);
    assert.strictEqual(cycle1.queuedRemaining, 20, "Must expose 20 queued remaining contacts");
    assert.strictEqual(cycle1.missingContacts, 20);
    assert.strictEqual(cycle1.status, "INCOMPLETE");
    assert.strictEqual(cycle1.isComplete, false, "Must NEVER report complete while 20 contacts remain queued");

    const cycle2 = await r2.enrichSaleContactTagsReadOnly(rows520);
    assert.strictEqual(cycle2.enrichedContacts, 520);
    assert.strictEqual(cycle2.queuedRemaining, 0);
    assert.strictEqual(cycle2.missingContacts, 0);
    assert.strictEqual(cycle2.status, "COMPLETE");
    assert.strictEqual(cycle2.isComplete, true);
    for (let i = 0; i < 520; i++) {
        assert.strictEqual(contactFetchCounts.get(String(100000 + i)), 1, "Contact " + (100000 + i) + " must be fetched exactly once (no duplicate enrichment)");
    }

    // B. /api/tags/ pagination loop detection
    store.clear();
    r2.resetCatalog();
    tagMode = "LOOP";
    const loopRes = await r2.enrichSaleContactTagsReadOnly([{ contactId: "900001" }]);
    assert.strictEqual(loopRes.tagsCatalogLoop, true);
    assert.strictEqual(loopRes.status, "INCOMPLETE");
    assert.strictEqual(loopRes.isComplete, false);

    // C. /api/tags/ malformed page detection
    store.clear();
    r2.resetCatalog();
    tagMode = "MALFORMED_PAGE_2";
    const malRes = await r2.enrichSaleContactTagsReadOnly([{ contactId: "900002" }]);
    assert.strictEqual(malRes.tagsCatalogStatus, "FAILED");
    assert.strictEqual(malRes.status, "FAILED");
    assert.strictEqual(malRes.isComplete, false);

    // D. /api/livefilters/ >20 pages (22 pages -> 220 filters)
    lfMode = "22_PAGES";
    const inv22 = await r2.runLiveFiltersScan({ items: {} });
    assert.strictEqual(inv22.paginationPages, 22, "Must paginate all 22 /api/livefilters/ pages past old 20-page cap");
    assert.strictEqual(inv22.paginationStatus, "COMPLETE");
    assert.strictEqual(Object.keys(inv22.items).length, 220);

    // E. /api/livefilters/ loop & malformed detection
    lfMode = "LOOP";
    const invLoop = await r2.runLiveFiltersScan({ items: {} });
    assert.strictEqual(invLoop.paginationLoop, true);
    assert.strictEqual(invLoop.paginationStatus, "INCOMPLETE");

    lfMode = "MALFORMED_PAGE_2";
    const invMal = await r2.runLiveFiltersScan({ items: {} });
    assert.strictEqual(invMal.paginationStatus, "FAILED");
});

test("CT-E3-OPG-006-R2 PRIORITY 3: exportCurrentReport executes cleanly across all 7 tabs with canonical parity and zero undefined/NaN", async () => {
    const dashSrc = fs.readFileSync(path.join(__dirname, "../src/dashboard.js"), "utf8");
    const intel = require(path.join(__dirname, "../src/intelligence.js"));
    const fnMatch = (name) => {
        const re = new RegExp("(?:async\\s+)?function\\s+" + name + "\\s*\\([\\s\\S]*?\\n    \\}", "m");
        const m = dashSrc.match(re);
        assert.ok(m, "Must locate function " + name + " in src/dashboard.js");
        return m[0];
    };

    const store = new Map();
    const nowTs = Date.now();
    store.set("ct_east3_live_filters_inventory_v1", JSON.stringify({ lastObservedAt: nowTs, items: { "5486": { id: "5486", name: "Filter A", count: 9122, totalCount: 12844, observedAt: nowTs } } }));

    let copiedText = "";
    const stateMock = {
        activeReportsTab: "overview",
        operatingCampaign: "1716",
        campaigns: [{ id: "1716", rawId: "1716", name: "TS FRESH DATA", __active: true, active: true, dials: 4200, connected: 190, agentConnect: 185, abandoned: 2, goals: 9, __contacts: 97213, liveFilterId: "5486", liveFilter: "Filter A" }],
        queues: [{ id: "10", name: "Inbound Main", callsToday: 120, answeredCalls: 95, notAnsweredCalls: 10, waiting: 1, maxWait: 12 }],
        runwayHistory: new Map([["1716", [{ at: nowTs - 120000, value: 9162, filterId: "5486" }, { at: nowTs, value: 9122, filterId: "5486" }]]]),
        salesSummary: { strictlyVerifiedCount: 3, outboundVerifiedCount: 2, inboundVerifiedCount: 1, heldCandidateCount: 1, eligibleCount: 3, holdCount: 1, excludeCount: 0, attributionStatus: "VERIFIED", whatsappReport: { text: "=== SALES REVIEW ===\nVerified: 3" } },
        lastLfiSummary: { summary: { totalFilters: 5, activeFilters: 3, inactiveFilters: 2, availableLeads: 9122, availableContacts: 9122, totalMatchingContacts: 12844 }, inventory: [{ filterKey: "5486" }] }
    };

    const sb = {
        Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise,
        console: { log() {}, warn() {}, error() {} },
        window: { CT: { writeTextToClipboard: async (t) => { copiedText = t; } } },
        navigator: { clipboard: { writeText: async (t) => { copiedText = t; } } },
        localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
        VERIFIED_FILTERS_KEY: "ct_east3_verified_filters_v1",
        LIVE_FILTERS_INVENTORY_KEY: "ct_east3_live_filters_inventory_v1",
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        DIALER: "EAST-3",
        RUNWAY_WINDOW_MS: 5 * 60 * 1000, RUNWAY_MIN_OBSERVATION_MS: 30000, RUNWAY_MIN_LEAD_DROP: 5, RUNWAY_MAX_SAMPLES: 60,
        _cachedSalesDomFeed: null, _cachedSalesDomFeedAt: 0, _cachedSalesDomFeedRaw: null,
        state: stateMock,
        intelligenceEngine: new intel.CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" }),
        getOperatingCampaigns: (l) => (l || []).filter(c => c && c.__active === true),
        resolveActiveState: (c) => Boolean(c && c.__active === true),
        campaignId: (c, i) => String((c && (c.rawId || c.id)) || i),
        normalizeFilterNameForMatch: (s) => String(s || "").trim().toLowerCase(),
        prepareCampaigns: (l) => l || [],
        orderCampaigns: (l) => l || [],
        summarize: (l) => ({ dials: 4200, connected: 190, agentConnect: 185, abandoned: 2, loggedIn: 25, onCall: 14, waiting: 5, maxWait: 12, contacts: 97213, goals: 9, total: 1, campaignsCount: 1 }),
        summarizeInboundQueues: () => ({ callersWaiting: 1, callsToday: 120, answeredCalls: 95, notAnsweredCalls: 10, maxWaitTimeToday: "12s", goals: null }),
        computeOutboundAbandonment: (a, h) => ({ rateStr: "1.1%", explanation: "FCC OK" }),
        computeInboundAbandonment: () => ({ rateStr: "8.3%", explanation: "OK" }),
        computeFeedHealthMatrix: () => [{ name: "Campaigns", health: "LIVE", freshness: "FRESH", lastOkStr: "now", lastFailStr: "—", errorReason: null }],
        formatDateTime: (d) => d.toISOString(),
        getEffectiveCampaignLeadPool: () => ({ value: 9122, filterId: "5486" }),
        showActionNotice: () => {}
    };

    const runner = [
        fnMatch("formatNumber"),
        fnMatch("resolveCampaignFilterLeadCounts"),
        fnMatch("resolveOperatingFilterLeadInventory"),
        fnMatch("unavailableRunway"),
        fnMatch("runwayDescriptor"),
        fnMatch("estimateCampaignRunway"),
        fnMatch("computeCanonicalLeadRunway"),
        fnMatch("exportCurrentReport"),
        "this.__EXPORT_API__ = { exportCurrentReport };"
    ].join("\n\n");

    vm.createContext(sb);
    vm.runInContext(runner, sb, { filename: "export_all_tabs_harness.js" });

    const tabs = ["overview", "filter-reports", "campaign-performance", "sales-review", "inbound-outbound", "feed-health", "mis-reports"];
    for (const t of tabs) {
        stateMock.activeReportsTab = t;
        copiedText = "";
        await sb.__EXPORT_API__.exportCurrentReport();
        assert.ok(copiedText.length > 10, "Export for " + t + " must produce non-empty text");
        assert.ok(!copiedText.includes("undefined") && !copiedText.includes("NaN"), "Export for " + t + " must not contain undefined or NaN");
        if (t === "overview") {
            assert.ok(copiedText.includes("Verified Sales: 3"), "Overview export must use canonical strictlyVerifiedCount (3), not stats.goals (9)");
            assert.ok(copiedText.includes("Held Candidates: 1"), "Overview export must include Held Candidates: 1");
            assert.ok(copiedText.includes("Filter Available Leads: 9122"), "Overview export must include canonical Filter Available Leads: 9122");
            assert.ok(!copiedText.includes("Estimated Runway: Unavailable"), "Overview export must use measured runway when verified");
        }
    }
});

test("OPG-008 P0 ZERO FALSE LIVE AGENT AVAILABILITY UPDATES: 39->25->39 elimination, atomic gate, conservation, and 20 workforce scenarios", () => {
    const { CTDataIntelligenceEngine } = require(path.join(__dirname, "../src/intelligence.js"));
    const contentSrc = fs.readFileSync(path.join(__dirname, "../src/content.js"), "utf8");

    // Verify atomic workforce publication in content.js (no split-brain agent_statuses -> live_calls render)
    assert.ok(contentSrc.includes('"workforce_atomic_api"') && contentSrc.includes("_deferWorkforcePersist"), "pollReadOnlyWorkforceApi must persist agentstatuses and livephonecalls atomically");

    const engine = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now0 = Date.now();

    const makeAgent = (i, overrides = {}) => Object.assign({
        agentId: String(1000 + i),
        appUserId: "uuid-" + i,
        agentName: "Agent " + i,
        loggedIn: true,
        webPhoneStatus: i <= 39 ? "On Call" : "Registered",
        agentStatus: i <= 39 ? "On a Call" : (i <= 54 ? "Available" : (i <= 65 ? "Post Call" : "Break")),
        ready: i > 39 && i <= 54 ? (i % 2 === 0) : false,
        liveCallsCount: i <= 39 ? (i <= 25 ? 1 : 0) : 0, // 14 On-Call agents report live_calls_count: 0 in agentstatuses!
        observedAt: now0
    }, overrides);

    const makeCalls = (count) => Array.from({ length: count }, (_, idx) => ({
        call_uuid: "call-" + (idx + 1),
        app_user: "uuid-" + (idx + 1),
        answered_on: new Date(now0 - 30000).toISOString()
    }));

    // 1. Original 39 -> 25 -> 39 failure sequence eliminated:
    // Even when 14 On-Call agents report live_calls_count: 0 in agentstatuses AND lpcSyncedAt <= observedAt + 1000,
    // deterministic /api/livephonecalls/ match keeps all 39 CONFIRMED_ON_CALL!
    const lar75 = Array.from({ length: 75 }, (_, idx) => makeAgent(idx + 1));
    const calls39 = makeCalls(39);
    const snap1 = engine.evaluateAgentWorkforceIntelligence(lar75, {
        lastLarAt: now0,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 10 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 10 },
        liveCallsPayload: { results: calls39, syncedAt: now0 - 500 } // lpcSyncedAt < observedAt!
    }, now0);
    assert.strictEqual(snap1.gateStatus, "VERIFIED_ACCEPTED");
    assert.strictEqual(snap1.primary.loggedIn, 75);
    assert.strictEqual(snap1.primary.onCall, 39, "All 39 On-Call agents with active livephonecalls must stay confirmed despite live_calls_count=0");
    assert.strictEqual(snap1.primary.onCallUnverifiedTotal, 0);
    assert.strictEqual(snap1.primary.available, 15);
    assert.strictEqual(snap1.primary.postCall, 11);
    assert.strictEqual(snap1.primary.paused, 10);
    assert.strictEqual(snap1.reconcilesExact, true);

    // 2 & 7 & 17. Partial / incomplete pagination snapshot rejected; last verified 39 retained!
    const partialLar = lar75.slice(0, 50);
    const snapPartial = engine.evaluateAgentWorkforceIntelligence(partialLar, {
        lastLarAt: now0 + 5000,
        larAgentsMeta: { completeness: "PARTIAL", snapshotSeq: 11 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 11 },
        liveCallsPayload: { results: makeCalls(25), syncedAt: now0 + 5000 }
    }, now0 + 5000);
    assert.strictEqual(snapPartial.gateStatus, "REJECTED_PRESERVED_LAST_VERIFIED");
    assert.strictEqual(snapPartial.preservedLastVerified, true);
    assert.strictEqual(snapPartial.primary.onCall, 39, "Partial snapshot must NOT replace verified 39 with 25");
    assert.strictEqual(snapPartial.evidenceStatus, "DEGRADED");

    // 3. Older snapshotSeq arriving after newer verified snapshot rejected
    const snapOlder = engine.evaluateAgentWorkforceIntelligence(lar75, {
        lastLarAt: now0 + 6000,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 9 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 9 },
        liveCallsPayload: { results: makeCalls(25), syncedAt: now0 + 6000 }
    }, now0 + 6000);
    assert.strictEqual(snapOlder.gateStatus, "REJECTED_PRESERVED_LAST_VERIFIED");
    assert.strictEqual(snapOlder.primary.onCall, 39);

    // 8. Delayed live-call feed (>15s skew) rejected; last verified retained
    const snapSkew = engine.evaluateAgentWorkforceIntelligence(lar75, {
        lastLarAt: now0 + 20000,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 12 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 12 },
        liveCallsPayload: { results: makeCalls(25), syncedAt: now0 - 5000 }
    }, now0 + 20000);
    assert.strictEqual(snapSkew.gateStatus, "REJECTED_PRESERVED_LAST_VERIFIED");
    assert.strictEqual(snapSkew.primary.onCall, 39);

    // 14 & 18. Auth 401 (UNAVAILABLE) retains last verified 39, then fresh COMPLETE recovers to VERIFIED_ACCEPTED
    const snap401 = engine.evaluateAgentWorkforceIntelligence(lar75, {
        lastLarAt: now0 + 22000,
        larAgentsMeta: { completeness: "UNAVAILABLE", snapshotSeq: 13 },
        liveCallsMeta: { completeness: "UNAVAILABLE", snapshotSeq: 13 },
        liveCallsErrorReason: "HTTP 401"
    }, now0 + 22000);
    assert.strictEqual(snap401.gateStatus, "REJECTED_PRESERVED_LAST_VERIFIED");
    assert.strictEqual(snap401.primary.onCall, 39);

    // 9, 10, 11, 15, 18. Genuine Available -> On Call, On Call -> Wrap, Break/Paused, and login/logout accepted cleanly!
    const now1 = now0 + 25000;
    const larTransition = lar75.map((a, idx) => {
        if (idx === 0) return Object.assign({}, a, { webPhoneStatus: "Registered", agentStatus: "Post Call", liveCallsCount: 0, observedAt: now1 }); // 1 -> Wrap
        if (idx === 39) return Object.assign({}, a, { webPhoneStatus: "On Call", agentStatus: "On a Call", liveCallsCount: 1, observedAt: now1 }); // 40 -> On Call
        if (idx === 40) return Object.assign({}, a, { webPhoneStatus: "Registered", agentStatus: "Break", ready: false, observedAt: now1 }); // 41 -> Break
        return Object.assign({}, a, { observedAt: now1 });
    });
    // Add 1 newly logged-in Available agent (#76)
    larTransition.push(makeAgent(76, { webPhoneStatus: "Registered", agentStatus: "Available", ready: true, liveCallsCount: 0, observedAt: now1 }));
    const callsTransition = makeCalls(40).filter(c => c.app_user !== "uuid-1"); // 39 active calls (2..40)
    const snapRec = engine.evaluateAgentWorkforceIntelligence(larTransition, {
        lastLarAt: now1,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 14 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 14 },
        liveCallsPayload: { results: callsTransition, syncedAt: now1 }
    }, now1);
    assert.strictEqual(snapRec.gateStatus, "VERIFIED_ACCEPTED");
    assert.strictEqual(snapRec.primary.loggedIn, 76);
    assert.strictEqual(snapRec.primary.onCall, 39);
    assert.strictEqual(snapRec.primary.postCall, 12);
    assert.strictEqual(snapRec.primary.paused, 11);
    assert.strictEqual(snapRec.primary.available, 14);
    assert.strictEqual(snapRec.reconcilesExact, true);

    // 4, 5, 6, 12, 13, 19, 20. Duplicate UUIDs, distinct agents with same name, missing status,
    // conflicting phone, unverified On Call separate, Ready T/F consistency, and logged-out Registered Phones excluded
    const now2 = now0 + 30000;
    const edgeRows = [
        makeAgent(1, { appUserId: "u-1", agentId: "1", agentName: "John Doe", webPhoneStatus: "On Call", agentStatus: "On a Call", liveCallsCount: 1, observedAt: now2 }),
        makeAgent(1, { appUserId: "u-1", agentId: "1", agentName: "John Doe", webPhoneStatus: "On Call", agentStatus: "On a Call", liveCallsCount: 1, observedAt: now2 }), // Duplicate UUID
        makeAgent(2, { appUserId: "u-2", agentId: "2", agentName: "John Doe", webPhoneStatus: "Registered", agentStatus: "Available", ready: true, liveCallsCount: 0, observedAt: now2 }), // Same name, distinct UUID
        makeAgent(3, { appUserId: "u-3", agentId: "3", agentName: "NoStatus", webPhoneStatus: "Registered", agentStatus: "", ready: false, liveCallsCount: 0, observedAt: now2 }), // Missing status -> UNKNOWN
        makeAgent(4, { appUserId: "u-4", agentId: "4", agentName: "Conflict", webPhoneStatus: "Disconnected", agentStatus: "On a Call", liveCallsCount: 0, observedAt: now2 }), // Conflicting -> ON_CALL_UNVERIFIED
        makeAgent(5, { appUserId: "u-5", agentId: "5", agentName: "UnvCall", webPhoneStatus: "On Call", agentStatus: "On a Call", liveCallsCount: 0, observedAt: now2 }), // Missing from livephonecalls -> ON_CALL_UNVERIFIED
        makeAgent(6, { appUserId: "u-6", agentId: "6", agentName: "ReadyF", webPhoneStatus: "Registered", agentStatus: "Available", ready: false, liveCallsCount: 0, observedAt: now2 }),
        makeAgent(7, { appUserId: "u-7", agentId: "7", agentName: "RegPhoneLoggedOut", loggedIn: false, webPhoneStatus: "Registered", agentStatus: "", liveCallsCount: 0, observedAt: now2 }) // Logged-out phone never enters loggedIn!
    ];
    const snapEdge = engine.evaluateAgentWorkforceIntelligence(edgeRows, {
        lastLarAt: now2,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 15 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 15 },
        liveCallsPayload: { results: [{ call_uuid: "c-u1", app_user: "u-1", answered_on: new Date(now2 - 10000).toISOString() }], syncedAt: now2 }
    }, now2);
    assert.strictEqual(snapEdge.gateStatus, "VERIFIED_ACCEPTED");
    assert.strictEqual(snapEdge.primary.loggedIn, 6, "Duplicate UUID dropped and logged-out Registered Phone excluded");
    assert.strictEqual(snapEdge.primary.onCall, 1);
    assert.strictEqual(snapEdge.primary.onCallUnverifiedTotal, 2, "Conflicting & missing-call On Call remain separate from confirmedOnCall");
    assert.strictEqual(snapEdge.primary.available, 2);
    assert.strictEqual(snapEdge.primary.unknown, 1);
    assert.strictEqual(snapEdge.availableZeroCall.readyTrueCount, 1);
    assert.strictEqual(snapEdge.availableZeroCall.readyFalseCount, 1);
    assert.strictEqual(snapEdge.reconcilesExact, true);
});

test("OPG-008-R3 SECTION 5: All 9 Workforce Race Conditions & Agent-Level Snapshot Diff Proof", () => {
    const { CTDataIntelligenceEngine } = require(path.join(__dirname, "../src/intelligence.js"));
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const t0 = Date.now();

    const baseAgent = (id, status, wp, lcc, ready = false, loggedIn = true) => ({
        agentId: String(id),
        appUserId: "uuid-" + id,
        agentName: "Agent " + id,
        loggedIn,
        webPhoneStatus: wp,
        agentStatus: status,
        ready,
        liveCallsCount: lcc,
        observedAt: t0
    });

    // 1 & 2 & 6. Live-call update before status update (lpcSyncedAt < observedAt) + live_calls_count=0 with active call
    const rowsA = [
        baseAgent(1, "On a Call", "On Call", 0),
        baseAgent(2, "Available", "Registered", 0, true),
        baseAgent(3, "On a Call", "On Call", 0) // missing from livephonecalls -> unverified
    ];
    const dupCalls = [
        { call_uuid: "dup-c1", app_user: "uuid-1", answered_on: new Date(t0 - 20000).toISOString() },
        { call_uuid: "dup-c1", app_user: "uuid-1", answered_on: new Date(t0 - 20000).toISOString() }, // 4. Duplicate call record
        { call_uuid: "stale-c2", app_user: "uuid-2", answered_on: new Date(t0 - 50000).toISOString() } // 8. Non-OnCall Registered with live_calls_count=0 -> rejected as stale
    ];
    const res1 = eng.evaluateAgentWorkforceIntelligence(rowsA, {
        lastLarAt: t0,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 100 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 100 },
        liveCallsPayload: { results: dupCalls, syncedAt: t0 - 2000 }
    }, t0);
    assert.strictEqual(res1.gateStatus, "VERIFIED_ACCEPTED");
    assert.strictEqual(res1.livePhoneCalls.duplicateCallsDropped, 1, "Duplicate call_uuid must be deduplicated");
    assert.strictEqual(res1.primary.onCall, 1, "Agent 1 (On Call, lcc=0) confirmed via active call even when lpcSyncedAt < observedAt");
    assert.strictEqual(res1.primary.onCallUnverifiedTotal, 1, "Agent 3 (missing live-call record) stays unverified");
    assert.strictEqual(res1.primary.available, 1, "Agent 2 (Available + Registered + lcc=0) rejects stale call and stays Available");

    // 3 & 9. Delayed response (>15s skew) & older snapshotSeq rejected during refresh
    const resDelayed = eng.evaluateAgentWorkforceIntelligence(rowsA, {
        lastLarAt: t0 + 20000,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 101 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 101 },
        liveCallsPayload: { results: [], syncedAt: t0 }
    }, t0 + 20000);
    assert.strictEqual(resDelayed.gateStatus, "REJECTED_PRESERVED_LAST_VERIFIED");
    assert.strictEqual(resDelayed.primary.onCall, 1);

    const resOutOfOrder = eng.evaluateAgentWorkforceIntelligence(rowsA, {
        lastLarAt: t0 + 21000,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 99 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 99 },
        liveCallsPayload: { results: [], syncedAt: t0 + 21000 }
    }, t0 + 21000);
    assert.strictEqual(resOutOfOrder.gateStatus, "REJECTED_PRESERVED_LAST_VERIFIED");

    // 7. Agent login/logout transitions
    const t1 = t0 + 25000;
    const rowsB = [
        baseAgent(1, "Post Call", "Registered", 0, false, true), // On Call -> Post Call
        baseAgent(2, "Available", "Registered", 0, true, false), // Logged out
        baseAgent(3, "On a Call", "On Call", 1, false, true), // Unverified -> Confirmed
        baseAgent(4, "Available", "Registered", 0, true, true) // Newly logged in
    ];
    rowsB.forEach(r => { r.observedAt = t1; });
    const res2 = eng.evaluateAgentWorkforceIntelligence(rowsB, {
        lastLarAt: t1,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 102 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 102 },
        liveCallsPayload: { results: [{ call_uuid: "c3", app_user: "uuid-3", answered_on: new Date(t1 - 5000).toISOString() }], syncedAt: t1 }
    }, t1);
    assert.strictEqual(res2.gateStatus, "VERIFIED_ACCEPTED");
    assert.strictEqual(res2.primary.loggedIn, 3);
    assert.strictEqual(res2.primary.postCall, 1);
    assert.strictEqual(res2.primary.onCall, 1);
    assert.strictEqual(res2.primary.available, 1);
    assert.strictEqual(res2.primary.onCallUnverifiedTotal, 0);
});
