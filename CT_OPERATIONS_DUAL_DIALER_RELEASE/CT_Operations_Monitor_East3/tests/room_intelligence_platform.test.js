const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function loadRoomIntelApi() {
    const intelSrc = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console,
        Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        setTimeout, clearTimeout
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(intelSrc, sandbox);
    const mod = sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence;
    assert.ok(mod && mod.RoomIntelligence, "RoomIntelligence API must be exported from src/intelligence.js");
    return mod.RoomIntelligence;
}

test("Room Parser: extracts first 3 consecutive digits, preserves leading zeros, rejects ambiguous/phone/missing IDs", () => {
    const ri = loadRoomIntelApi();
    assert.deepEqual(ri.extractRoomIdFromAgentId("Opener 7025007").roomId, "702");
    assert.equal(ri.extractRoomIdFromAgentId("Opener 7025007").originalAgentId, "Opener 7025007");
    assert.equal(ri.extractRoomIdFromAgentId("Opener 7035008").roomId, "703");
    assert.equal(ri.extractRoomIdFromAgentId("Opener 7045012").roomId, "704");
    assert.equal(ri.extractRoomIdFromAgentId("Opener 7055018").roomId, "705");
    assert.equal(ri.extractRoomIdFromAgentId("Agent 007123").roomId, "007");
    assert.equal(ri.extractRoomIdFromAgentId("Opener 702-5007").roomId, "702");

    // Missing / empty / null
    assert.equal(ri.extractRoomIdFromAgentId("Opener AB").roomId, "UNMAPPED");
    assert.equal(ri.extractRoomIdFromAgentId("Closer 12").roomId, "UNMAPPED");
    assert.equal(ri.extractRoomIdFromAgentId("").roomId, "UNMAPPED");
    assert.equal(ri.extractRoomIdFromAgentId(null).roomId, "UNMAPPED");

    // Ambiguous multiple 3-digit groups
    const amb = ri.extractRoomIdFromAgentId("Room 702 / 703");
    assert.equal(amb.roomId, "UNMAPPED");
    assert.equal(amb.reason, "AMBIGUOUS_IDENTIFIER");

    // Standalone phone numbers must not map to rooms
    const ph1 = ri.extractRoomIdFromAgentId("+1 (555) 123-4567");
    assert.equal(ph1.roomId, "UNMAPPED");
    assert.equal(ph1.reason, "PHONE_NUMBER_EXCLUDED");
    const ph2 = ri.extractRoomIdFromAgentId("5551234567");
    assert.equal(ph2.roomId, "UNMAPPED");
    assert.equal(ph2.reason, "PHONE_NUMBER_EXCLUDED");
});

test("Room Aggregation & Reconciliation: deduplicates agents/sales, separates reg phones, preserves UNMAPPED, exact reconciliation", () => {
    const ri = loadRoomIntelApi();
    const agents = [
        { id: "1", full_name: "Opener 7025007", status: "Available", ready: true, web_phone_status: "Registered", calls_outbound: 100, calls_outbound_connected: 8, calls_outbound_agent_connect: 8 },
        { id: "1", full_name: "Opener 7025007", status: "Available", ready: true, web_phone_status: "Registered", calls_outbound: 100, calls_outbound_connected: 8, calls_outbound_agent_connect: 8 }, // dup
        { id: "2", full_name: "Opener 7025008", status: "On a Call", ready: false, web_phone_status: "On Call", calls_outbound: 80, calls_outbound_connected: 4, calls_outbound_agent_connect: 4 },
        { id: "3", full_name: "Opener 7035010", status: "Available", ready: false, web_phone_status: "Not Registered", calls_outbound: 50, calls_outbound_connected: 2, calls_outbound_agent_connect: 2 },
        { id: "4", full_name: "Supervisor Alex", status: "Break", ready: false, web_phone_status: "Registered" } // unmapped + missing call counts
    ];
    const salesSummary = {
        allCandidates: [
            { callKey: "s1", agentName: "Opener 7025007", eligibilityDecision: "INCLUDE", isInbound: false },
            { callKey: "s1", agentName: "Opener 7025007", eligibilityDecision: "INCLUDE", isInbound: false }, // dup
            { callKey: "s2", agentName: "Opener 7035010", eligibilityDecision: "EXCLUDE", isInbound: false },
            { callKey: "s3", agentName: "Unknown Agent", eligibilityDecision: "HOLD", isInbound: true }
        ]
    };
    const snap = ri.buildRoomIntelligenceSnapshot({ agents, salesSummary, nowMs: Date.now() });
    assert.equal(snap.reconciliation.totalEligibleAgents, 4);
    assert.equal(snap.reconciliation.mappedAgents, 3);
    assert.equal(snap.reconciliation.unmappedAgents, 1);
    assert.equal(snap.reconciliation.workforceReconciled, true);
    assert.equal(snap.reconciliation.totalEligibleSales, 3);
    assert.equal(snap.reconciliation.mappedSales, 2);
    assert.equal(snap.reconciliation.unmappedSales, 1);
    assert.equal(snap.reconciliation.mappedSales + snap.reconciliation.unmappedSales, snap.reconciliation.totalEligibleSales);
    assert.equal(snap.reconciliation.salesReconciled, false, "Must NOT mark salesReconciled=true when unmapped or held sales exist");

    const r702 = snap.rooms.find(r => r.roomId === "702");
    assert.equal(r702.loggedIn, 2);
    assert.equal(r702.registeredPhones, 2);
    assert.equal(r702.dials, 180);
    assert.equal(r702.humanConnects, 12);
    assert.equal(r702.verifiedSales, 1);
    assert.equal(r702.pitches, null, "Unexposed pitches must remain null");
    assert.equal(snap.bestRoom, "702");

    const rUnmapped = snap.rooms.find(r => r.roomId === "UNMAPPED");
    assert.equal(rUnmapped.totalAgents, 1);
    assert.equal(rUnmapped.dials, null, "Missing call counts must remain null, never 0");
    assert.equal(rUnmapped.heldSales, 1);
});

test("Forecasting, Recommendations, and all 5 Room CSV exports", () => {
    const ri = loadRoomIntelApi();
    const agents = [
        { id: "1", full_name: "Opener 7025007", status: "Available", ready: true, web_phone_status: "Registered", calls_outbound: 120, calls_outbound_connected: 4, calls_outbound_agent_connect: 4 },
        { id: "2", full_name: "Opener 7035010", status: "Available", ready: false, web_phone_status: "Not Registered", calls_outbound: 60, calls_outbound_connected: 1, calls_outbound_agent_connect: 1 }
    ];
    const snap = ri.buildRoomIntelligenceSnapshot({ agents, salesSummary: { allCandidates: [] }, nowMs: Date.now() });

    const fcLow = ri.buildForecastingSnapshot({ stats: { dials: 180, connected: 5, loggedIn: 2 }, roomSnapshot: snap, verifiedSales: 1, callableLeads: 1999, nowMs: Date.now() });
    assert.equal(fcLow.leadRunwayForecast.lowLeadRunwayTriggered, true, "1999 must trigger low lead runway");
    assert.equal(fcLow.salesForecast.dailyTarget, null, "dailyTarget must never be invented");

    const fcBoundary = ri.buildForecastingSnapshot({ stats: { dials: 10, connected: 1, loggedIn: 2 }, roomSnapshot: snap, verifiedSales: 0, callableLeads: 2000, nowMs: Date.now() });
    assert.equal(fcBoundary.leadRunwayForecast.lowLeadRunwayTriggered, false, "2000 must NOT trigger low lead runway");
    assert.equal(fcBoundary.salesForecast.confidence, "INSUFFICIENT_DATA");

    const recs = ri.buildRecommendationsSnapshot({ stats: { dials: 180, connected: 5 }, roomSnapshot: snap, forecastSnapshot: fcLow, nowMs: Date.now() });
    assert.ok(recs.recommendations.some(r => r.id === "REC-LOW-RUNWAY"));
    assert.ok(recs.recommendations.some(r => r.id === "REC-LOW-CONN"));
    assert.ok(recs.recommendations.some(r => r.id === "REC-PHONE-REG-GROUPED"));
    assert.ok(!recs.recommendations.some(r => r.id === "REC-API-LIMITATION"), "No call-attribution gap alert when per-agent calls are complete");

    for (const mode of ["summary", "workforce", "calls", "sales", "agents", "complete"]) {
        const csv = ri.exportRoomReportToCsvText(snap, mode);
        const lines = csv.split("\n");
        assert.ok(lines.length >= 2, `Room CSV (${mode}) must contain header + rows`);
        assert.ok(!csv.includes("NaN") && !csv.includes("undefined"), `Room CSV (${mode}) must not contain NaN/undefined`);
    }
});

test("Dashboard Integration: headerRoomIntel, Tab 16 Room Intelligence, drill-down, and 5 CSV export buttons exist", () => {
    const dash = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    for (const token of [
        'data-ref="headerRoomIntel"',
        'data-reports-tab="room-intelligence"',
        '16. Room Intelligence',
        'function renderRoomIntelligenceTab(',
        'function downloadRoomCsv(',
        'data-room-subtab=',
        'data-room-select=',
        'data-room-back=',
        'data-room-export="summary"',
        'data-room-export="workforce"',
        'data-room-export="calls"',
        'data-room-export="sales"',
        'data-room-export="agents"',
        'wfIntel.agents'
    ]) {
        assert.ok(dash.includes(token), `Missing dashboard integration token: ${token}`);
    }
});

test("Evaluated workforceIntel shape: maps displayName, canonicalStatus, readyState, loggedIn, and separate phones[] array", () => {
    const ri = loadRoomIntelApi();
    const evaluatedAgents = [
        { agentKey: "uuid:a1", displayName: "Opener 7025008", loggedIn: true, canonicalStatus: "ON_CALL_UNVERIFIED", rawStatusName: "On a Call", readyState: "FALSE", observedAt: Date.now() },
        { agentKey: "uuid:a2", displayName: "Opener 7025010", loggedIn: true, canonicalStatus: "AVAILABLE", rawStatusName: "Available", readyState: "TRUE", observedAt: Date.now() },
        { agentKey: "uuid:a3", displayName: "Opener 7035001", loggedIn: true, canonicalStatus: "BREAK", rawStatusName: "Break", readyState: "MISSING", observedAt: Date.now() },
        { agentKey: "uuid:a4", displayName: "QA Lead", loggedIn: true, canonicalStatus: "NOT_AVAILABLE", rawStatusName: "Not Available", readyState: "MISSING", observedAt: Date.now() },
        { agentKey: "uuid:a5", displayName: "Opener 7045002", loggedIn: false, canonicalStatus: "LOGGED_OUT", rawStatusName: "Logged Out", readyState: "MISSING", observedAt: Date.now() }
    ];
    const phones = [
        { associatedAgentKey: "uuid:a1", associatedAgentName: "Opener 7025008", registrationState: "REGISTERED" },
        { associatedAgentKey: "uuid:a2", associatedAgentName: "Opener 7025010", registrationState: "REGISTERED" },
        { associatedAgentKey: "uuid:a3", associatedAgentName: "Opener 7035001", registrationState: "NOT_REGISTERED" }
    ];
    const snap = ri.buildRoomIntelligenceSnapshot({ agents: evaluatedAgents, phones, salesSummary: { allCandidates: [] }, nowMs: Date.now() });
    assert.equal(snap.reconciliation.totalEligibleAgents, 5);
    assert.equal(snap.reconciliation.mappedAgents, 4);
    assert.equal(snap.reconciliation.unmappedAgents, 1);
    assert.equal(snap.reconciliation.workforceReconciled, true);

    const r702 = snap.rooms.find(r => r.roomId === "702");
    assert.equal(r702.loggedIn, 2);
    assert.equal(r702.onCall, 1);
    assert.equal(r702.available, 1);
    assert.equal(r702.readyTrue, 1);
    assert.equal(r702.readyFalse, 1);
    assert.equal(r702.registeredPhones, 2);

    const r703 = snap.rooms.find(r => r.roomId === "703");
    assert.equal(r703.loggedIn, 1);
    assert.equal(r703.breakPaused, 1);
    assert.equal(r703.phoneUnregisteredCount, 1);
    assert.equal(r703.exceptionsCount, 1);

    const r704 = snap.rooms.find(r => r.roomId === "704");
    assert.equal(r704.loggedIn, 0, "loggedIn=false agent must not be counted as logged in");
    assert.equal(r704.notAvailable, 1);

    const rUnmapped = snap.rooms.find(r => r.roomId === "UNMAPPED");
    assert.equal(rUnmapped.loggedIn, 1);
    assert.equal(rUnmapped.breakPaused, 1);
});

test("Multi-dimensional reconciliation statuses: never shows FULLY_RECONCILED when calls/sales incomplete", () => {
    const ri = loadRoomIntelApi();

    // Case 1: Workforce present, no per-agent dials, 2 Not Eligible sales (mirrors live EAST-3)
    const snapPartial = ri.buildRoomIntelligenceSnapshot({
        agents: [
            { agentKey: "u1", displayName: "Opener 7035001", loggedIn: true, canonicalStatus: "AVAILABLE", readyState: "TRUE" },
            { agentKey: "u2", displayName: "Opener 4785001", loggedIn: true, canonicalStatus: "BREAK", readyState: "FALSE" }
        ],
        salesSummary: {
            allCandidates: [
                { callKey: "s1", agentName: "Opener 7035001", eligibilityDecision: "EXCLUDE" },
                { callKey: "s2", agentName: "Opener 4785001", eligibilityDecision: "EXCLUDE" }
            ]
        },
        nowMs: Date.now()
    });
    assert.equal(snapPartial.reconciliation.workforceReconciled, true);
    assert.equal(snapPartial.reconciliation.callAttributionIncomplete, true);
    assert.equal(snapPartial.reconciliation.salesCandidateBalanced, true);
    assert.equal(snapPartial.reconciliation.salesReconciled, false, "Must NOT mark salesReconciled=true when 2 candidates are Not Eligible and 0 verified");
    assert.equal(snapPartial.reconciliation.salesReconciliationIncomplete, true);
    assert.equal(snapPartial.reconciliation.fullyReconciled, false, "Must NOT claim FULLY_RECONCILED without per-agent call attribution");
    assert.ok(snapPartial.reconciliation.statusDimensions.includes("WORKFORCE_RECONCILED"));
    assert.ok(snapPartial.reconciliation.statusDimensions.includes("CALL_ATTRIBUTION_INCOMPLETE"));
    assert.ok(snapPartial.reconciliation.statusDimensions.includes("SALES_RECONCILIATION_INCOMPLETE"));
    assert.equal(snapPartial.reconciliation.salesBreakdown.verified, 0);
    assert.equal(snapPartial.reconciliation.salesBreakdown.notEligible, 2);
    assert.ok(snapPartial.reconciliation.salesBreakdown.explanation.includes("Not Eligible"));
    assert.equal(snapPartial.rooms[0].uniqueAgentsDialing, null, "Dialing Agents must be null (UNAVAILABLE), never 0, when per-agent dials are absent");

    const insights = ri.buildExecutiveInsights(snapPartial, {}, {});
    assert.ok(Array.isArray(insights) && insights.length >= 3, "Executive insights must be generated from real data");
    const groupedRecs = ri.buildRecommendationsSnapshot({ roomSnapshot: snapPartial, nowMs: Date.now() });
    assert.ok(groupedRecs.recommendations.some(r => r.id === "REC-SALES-VERIFICATION-GAP"));

    // Case 2: All gates pass (workforce + calls + verified mapped sales)
    const snapFull = ri.buildRoomIntelligenceSnapshot({
        agents: [
            { id: "1", full_name: "Opener 7025007", status: "Available", ready: true, web_phone_status: "Registered", calls_outbound: 50, calls_outbound_connected: 5 }
        ],
        salesSummary: {
            allCandidates: [
                { callKey: "s1", agentName: "Opener 7025007", eligibilityDecision: "INCLUDE" }
            ]
        },
        nowMs: Date.now()
    });
    assert.equal(snapFull.reconciliation.fullyReconciled, true);
    assert.equal(snapFull.reconciliation.overallStatus, "FULLY_RECONCILED");

    // Case 3: Empty feed -> UNAVAILABLE
    const snapEmpty = ri.buildRoomIntelligenceSnapshot({ agents: [], salesSummary: { allCandidates: [] }, nowMs: Date.now() });
    assert.equal(snapEmpty.reconciliation.overallStatus, "UNAVAILABLE");
    assert.deepEqual(Array.from(snapEmpty.reconciliation.statusDimensions), ["UNAVAILABLE"]);
});

test("Premium Redesign UI & CSS design system tokens exist", () => {
    const dash = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const css = fs.readFileSync(path.join(ROOT, "src", "dashboard.css"), "utf8");
    for (const tok of [
        "ri-shell", "ri-header", "ri-status-banner", "ri-kpi-grid", "ri-nav-bar",
        "ri-chart-grid", "ri-table-card", "ri-rec-grid", "ri-drill-bar",
        "data-room-sort=", "data-room-refresh=", "data-room-export=\"complete\"", "Executive Overview",
        "Workforce & Login", "Data Quality & Reconciliation", "Room Performance Leaderboard",
        "Total Cand.", "ri-insights-grid"
    ]) {
        assert.ok(dash.includes(tok), `Missing dashboard redesign token: ${tok}`);
    }
    for (const ctok of [".ri-shell", ".ri-kpi-grid", ".ri-nav-tab", ".ri-table", ".ri-rec-card", ".ri-stacked-bar", ".ri-empty-state", ".ri-total-row", ".ct-lft-cmd-grid"]) {
        assert.ok(css.includes(ctok), `Missing CSS design system token: ${ctok}`);
    }
});

test("Master Upgrade: snapshotId, aggregate totals, TOTAL CSV rows, and 10-card Live Filter Command Center Strip", () => {
    const ri = loadRoomIntelApi();
    const snap = ri.buildRoomIntelligenceSnapshot({
        agents: [
            { id: "1", full_name: "Opener 7025007", status: "Available", ready: true, web_phone_status: "Registered", calls_outbound: 100, calls_outbound_connected: 10 },
            { id: "2", full_name: "Opener 7035001", status: "On a Call", ready: false, web_phone_status: "On Call", calls_outbound: 20, calls_outbound_connected: 0 }
        ],
        salesSummary: { allCandidates: [{ callKey: "s1", agentName: "Opener 7025007", eligibilityDecision: "INCLUDE" }] },
        nowMs: 1700000000000
    });
    assert.equal(snap.snapshotId, "ri-1700000000000");
    assert.equal(snap.totals.loggedIn, 2);
    assert.equal(snap.totals.dials, 120);
    assert.equal(snap.totals.humanConnects, 10);
    // Aggregate connect rate MUST be 10/120 = 8.33%, NOT avg(10%, 0%) = 5.0%!
    assert.equal(snap.totals.connectRate, 8.33, "Aggregate connectRate must use sum(human)/sum(dials)");
    assert.equal(snap.totals.verifiedSales, 1);

    for (const mode of ["summary", "workforce", "calls", "sales", "agents", "complete"]) {
        const csv = ri.exportRoomReportToCsvText(snap, mode);
        assert.ok(csv.includes('"TOTAL"'), `CSV (${mode}) must include TOTAL row`);
    }

    const dash = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    for (const tok of [
        "ct-lf10-strip", "01 · List Inventory", "02 · Callable Leads", "03 · Dials Today",
        "04 · Human Connects", "05 · Connection Rate", "06 · Pitches",
        "07 · Verified Sales", "08 · Sales Candidates", "09 · Sales Conversion", "10 · Sales per 1K Dials",
        "ct-provenance-details", "setHtmlIfChanged",
        "listIntelInput", "listIntelPeriod", "List Intelligence Search",
        'data-li-export="summary"', 'data-li-export="filters"', 'data-li-export="calls"',
        'data-li-export="sales"', 'data-li-export="inventory"', 'data-li-export="complete"'
    ]) {
        assert.ok(dash.includes(tok), `Missing List Intelligence / 10-slot strip token: ${tok}`);
    }
});

test("ListIntelligence: exact name/ID, duplicates, relationship classification, aggregate totals, and all 6 CSV exports", () => {
    const intelSrc = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, setTimeout, clearTimeout
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(intelSrc, sandbox);
    const li = (sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence).ListIntelligence;
    assert.ok(li, "ListIntelligence must be exported from src/intelligence.js");

    const tags = [
        { id: "9001", name: "Sample Alpha List", contact_count: 15000, campaign_id: "2680" },
        { id: "9002", name: "Dup Name List", contact_count: 500, campaign_id: "1" },
        { id: "9003", name: "Dup Name List", contact_count: 700, campaign_id: "2" }
    ];
    const liveFilters = [
        { id: "5817", name: "Main Filter", campaign_id: "2680", include_tags: [9001], dials: 100, human_connects: 10, verified_sales: 2, held_sales: 1, not_eligible: 0 },
        { id: "5818", name: "Secondary Filter", campaign_id: "2680", dials: 20, human_connects: 0, verified_sales: 0, held_sales: 0, not_eligible: 1 }
    ];
    const campaigns = [{ id: "2680", name: "TS FRESH" }];

    // Exact name match (case + whitespace insensitive)
    const rFound = li.resolveListSearch("  sample   alpha list ", { tags, liveFilters, campaigns });
    assert.equal(rFound.status, "FOUND");
    assert.equal(rFound.selected.id, "9001");
    assert.equal(rFound.filters.find(f => f.filterId === "5817").relationship, "FILTER-VERIFIED");
    assert.equal(rFound.filters.find(f => f.filterId === "5818").relationship, "CAMPAIGN-ASSOCIATED");
    assert.equal(rFound.verifiedFiltersCount, 1);
    assert.equal(rFound.dedicatedFiltersCount, 1);
    assert.equal(rFound.sharedFiltersCount, 0);
    // Strict non-conflation: CAMPAIGN-ASSOCIATED filter #5818 MUST NOT be summed into list-safe totals!
    assert.equal(rFound.totals.dials, 100);
    assert.equal(rFound.totals.humanConnects, 10);
    assert.equal(rFound.totals.connectRate, 10);
    assert.equal(rFound.totals.verifiedSales, 2);
    assert.equal(rFound.totals.totalSalesCandidates, 3);
    assert.equal(rFound.totals.totalRowScope, "DEDICATED-LIST-ONLY");

    // Exact ID match
    const rById = li.resolveListSearch("9001", { tags, liveFilters, campaigns });
    assert.equal(rById.status, "FOUND");
    assert.equal(rById.matchMode, "EXACT_ID");

    // Duplicate names -> AMBIGUOUS (never silently pick wrong list)
    const rDup = li.resolveListSearch("Dup Name List", { tags, liveFilters, campaigns });
    assert.equal(rDup.status, "AMBIGUOUS");
    assert.equal(rDup.matches.length, 2);

    // Not found -> NOT_FOUND
    const rNone = li.resolveListSearch("Nonexistent List XYZ", { tags, liveFilters, campaigns });
    assert.equal(rNone.status, "NOT_FOUND");

    // All 6 List Intelligence CSV modes
    for (const mode of ["summary", "filters", "calls", "sales", "inventory", "complete"]) {
        const csv = li.exportListReportToCsvText(rFound, mode);
        assert.ok(csv.split("\n").length >= 2, `List CSV (${mode}) must have header + rows`);
        assert.ok(!csv.includes("NaN") && !csv.includes("undefined"), `List CSV (${mode}) must not have NaN/undefined`);
    }

    // Real CallTools schema: filter_tags + exclude_tags + campaign lookup from state.campaigns (no campaign_id on livefilter)
    const rRealSchema = li.resolveListSearch("9001", {
        tags: [{ id: "9001", name: "Sample Alpha List", contact_count: 58427 }],
        liveFilters: [
            { id: "5817", name: "TS 12/14 MAIN", filter_tags: [9001] },
            { id: "5899", name: "Exclude Filter", exclude_tags: [9001] }
        ],
        campaigns: [{ id: "2680", name: "TS FRESH", liveFilterId: "5817", liveFilter: "TS 12/14 MAIN" }]
    });
    assert.equal(rRealSchema.status, "FOUND");
    const f5817 = rRealSchema.filters.find(f => f.filterId === "5817");
    assert.equal(f5817.relationship, "FILTER-VERIFIED");
    assert.equal(f5817.campaignName, "TS FRESH", "Must resolve campaign name via state.campaigns.liveFilterId");
    const f5899 = rRealSchema.filters.find(f => f.filterId === "5899");
    assert.equal(f5899.relationship, "EXCLUDED", "Must classify exclude_tags matches as EXCLUDED");
});
