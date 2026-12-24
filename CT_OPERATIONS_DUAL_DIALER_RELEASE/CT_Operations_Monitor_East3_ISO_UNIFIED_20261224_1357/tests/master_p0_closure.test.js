"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const { CTDataIntelligenceEngine } = require(path.join(ROOT, "src", "intelligence.js"));

function createEngine() {
    const memStore = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    return new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_test_p0_closure_", storage: memStore });
}

test("Phase 1: Immediate page-1 progress flush & optional team-scoped /api/agentstatuses/ query", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("if (!skipPage1 && p1Rows.length > 0)"), "Phase 2 must flush page-1 progress immediately to avoid sticking at 0 of N");
    assert.ok(contentSrc.includes("ct_east3_selected_team_id_v1"), "pollAgentStatusesApi must support persisted optional team scope");
    assert.ok(contentSrc.includes('"&team=" + encodeURIComponent(selectedTeamId)'), "pollAgentStatusesApi must apply native server-side ?team=<id>");
    assert.ok(contentSrc.includes('teamScope: selectedTeamId ? "TEAM_FILTERED" : "ALL_TEAMS"'), "larAgentsMeta must tag snapshot teamScope");
});

test("Phase 2: LARGE LEAD INVENTORY REDUCTION blocks PARTIAL/DEGRADED/STALE sources and stale (>2h) baselines", () => {
    const eng = createEngine();
    const t0 = Date.parse("2026-12-22T15:00:00Z");
    const callInv = (val, src, ts) => eng.checkCampaignLeadInventory({
        cid: "2680",
        cName: "TS FRESH",
        contactsVal: val,
        callableVal: val,
        totalContactsVal: val,
        filterId: "6266",
        filterName: "Filter A",
        inventorySource: src,
        now: ts,
        timeStr: "10:00:00 AM"
    });

    // Seed verified baseline
    callInv(14399, "LIVE_FILTER", t0);
    callInv(14399, "LIVE_FILTER", t0 + 10000);

    // PARTIAL / DEGRADED / INCOMPLETE / UNVERIFIED sources must NOT trigger reduction alert
    for (const badSrc of ["LIVE_FILTER_PARTIAL", "LIVE_FILTER_DEGRADED", "API_INCOMPLETE", "UNVERIFIED"]) {
        callInv(13000, badSrc, t0 + 20000);
        callInv(13000, badSrc, t0 + 30000);
        assert.equal(eng.activeAlerts.filter(a => a.status === "LARGE LEAD INVENTORY REDUCTION").length, 0, `${badSrc} must not trigger inventory reduction`);
    }

    // Stale baseline (>2h old) refreshes silently without firing false reduction alert
    callInv(13000, "LIVE_FILTER", t0 + 3 * 3600 * 1000);
    callInv(13000, "LIVE_FILTER", t0 + 3 * 3600 * 1000 + 10000);
    assert.equal(eng.activeAlerts.filter(a => a.status === "LARGE LEAD INVENTORY REDUCTION").length, 0, "Stale >2h baseline must refresh silently");

    // Genuine fresh same-filter verified reduction DOES trigger after 2 confirmations
    callInv(11500, "LIVE_FILTER", t0 + 3 * 3600 * 1000 + 20000);
    callInv(11500, "LIVE_FILTER", t0 + 3 * 3600 * 1000 + 30000);
    assert.equal(eng.activeAlerts.filter(a => a.status === "LARGE LEAD INVENTORY REDUCTION").length, 1, "Fresh verified same-filter reduction must confirm and alert");
});

test("Phase 3: HTTP 401 mid-pagination retry, extended token-refresh window, non-workforce isolation & UI team selector", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(contentSrc.includes("for (let step = 0; step < 30; step++)"), "waitForFreshSessionToken must allow up to 7.5s for CallTools JWT rollover");
    assert.ok(contentSrc.includes("if (firstPgErr && Number(firstPgErr.httpStatus) === 401)"), "Phase 2 must refresh JWT and retry failed 401 page once before aborting");
    assert.ok(contentSrc.includes("const isWfEndpoint = url.includes(\"/api/agentstatuses\") || url.includes(\"/api/livephonecalls\");"), "Non-workforce 401 on /api/calls/ must not poison apiWorkforceConfirmedOk");
    assert.ok(contentSrc.includes('window.addEventListener("ct-east3-team-changed"'), "content.js must refresh immediately on team selector change");
    assert.ok(dashSrc.includes('data-ref="wfTeamSelect"'), "dashboard.js must render compact Team Selector dropdown");
    assert.ok(dashSrc.includes('ct-east3-team-changed'), "dashboard.js must dispatch ct-east3-team-changed when user selects a team");
});

test("Phase 4: 401 vs 403 separation and proactive 20s JWT expiry buffer in ng_bridge.js", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const ngSrc = fs.readFileSync(path.join(ROOT, "src", "ng_bridge.js"), "utf8");
    assert.ok(contentSrc.includes("if (resp && resp.status === 401)"), "readOnlyJsonGet must refresh/retry on 401 only");
    assert.ok(contentSrc.includes('PERMISSION_DENIED'), "HTTP 403 must be classified as PERMISSION_DENIED, not AUTH");
    assert.ok(ngSrc.includes("now + 20000"), "ng_bridge.js must proactively skip JWTs expiring within 20s");
});

test("Phase 5: Adaptive post-429 pacing prevents eternal /api/calls/ burst -> 429 loop", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("const CALLS_MIN_GAP_MS = 4500;"), "Base /api/calls/ spacing must be >= 4.5s to stay under CallTools burst limit");
    assert.ok(contentSrc.includes("callsAdaptiveGapMs = Math.min(10000"), "HTTP 429 must adaptively widen /api/calls/ spacing up to 10s");
    assert.ok(contentSrc.includes("if (callsSuccessStreak >= 10)"), "Recovery must require 10 consecutive 2xx successes before stepping spacing back down");
});

test("Phase 6: Phase 1 fast cycle preserves active/IDB pagination progress instead of clobbering to 0", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("const preserveActivePagination = Boolean("), "Phase 1 must guard against clobbering active pagination progress");
    assert.ok(contentSrc.includes("lftPagesInFlight || (fCache.callsById.size === 0 && !fCache._idbChecked)"), "Must preserve progress both while Phase 2 is in flight and before initial IDB load");
    assert.ok(contentSrc.includes("if (pagesFetchedThisCycle === 1 || (p - lastProgressFlush) >= 2)"), "Must flush progress immediately on first resumed batch");
});

test("Phase 7: Phase 2 progress flush updates observedAt and tracks generationId", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("fCache.generationId = \"gen-\" + fid + \"-\" + Date.now();"), "Each rebuild must assign a stable generationId");
    assert.ok(contentSrc.includes("observedAt: flushTs,"), "Phase 2 progress flush must advance observedAt on live HTTP 200 pages so healthy pagination is not falsely marked stale");
    assert.ok(contentSrc.includes("pagesTotal: totalPages,"), "Phase 2 progress flush must expose totalPages and lastPageAt");
});

test("Phase 8: Stale nextResumePage cursor guard, lastPageSize reuse, abort flush, and PAUSED_RATE_LIMIT state", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("const cachedFloorPages = Math.floor(fCache.callsById.size / effPageSizeSeed);"), "Must derive safe floor page count from retained unique call IDs");
    assert.ok(contentSrc.includes("pagesDone = skipPage1 ? Math.max(1, Number(fCache.pagesFetched || 1), cachedFloorPages) : 1;"), "pagesDone must never regress below cachedFloorPages (prevents impossible 11,329 @ 7/21)");
    assert.ok(contentSrc.includes("const actualPageSize = Math.max(1, p1Rows.length || Number(fCache.lastPageSize || 1000));"), "Must reuse persisted lastPageSize when page 1 is skipped");
    assert.ok(contentSrc.includes("fCache.paginationState = \"PAUSED_RATE_LIMIT\";"), "Must tag rate-limit pauses explicitly as PAUSED_RATE_LIMIT");
    assert.ok(contentSrc.includes("if (pagesFetchedThisCycle > 0) {\n                                            const abortTs = Date.now();"), "Must flush and persist completed pages immediately on mid-batch abort");
});

test("Phase 9: Per-page unique/duplicate/empty ID observability prevents silent stall on dup/empty pages", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("if (fCache.callsById.has(compact.id)) pgDupCount++;"), "Must classify every received row as new vs duplicate");
    assert.ok(contentSrc.includes("if (pgRows.length === 0) {"), "Must stop advancing pagesDone on empty page responses");
    assert.ok(contentSrc.includes("lastPageNewIds: Number(fCache.lastPageNewIds || 0),"), "Must expose lastPageNewIds/DupIds/duplicatePages/emptyPages in reconciliation");
});
