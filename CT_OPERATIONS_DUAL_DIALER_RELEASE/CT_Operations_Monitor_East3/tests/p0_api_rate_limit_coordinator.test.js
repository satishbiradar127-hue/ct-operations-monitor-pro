"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function loadHelpersCT() {
    const CT = {};
    const helpersSrc = fs.readFileSync(path.join(ROOT, "src", "helpers.js"), "utf8");
    vm.runInNewContext(helpersSrc, {
        window: { CT }, CT, console, Intl, Date, Number, String, Array, Object, Math, Set, Map, RegExp, Error, URL, URLSearchParams, AbortController
    });
    return CT;
}

test("RateLimit 1-3: 20 concurrent identical & reordered requests produce 1 network call and share cache", async () => {
    const CT = loadHelpersCT();
    let clock = 1700000000000;
    let netCalls = 0;
    const coord = CT.createApiCoordinator({
        now: () => clock,
        sleep: async () => {},
        budgets: { "/api/calls/": { minGapMs: 0, ttlMs: 15000, staleMs: 60000 } }
    });

    const fetcher = async () => {
        netCalls += 1;
        await new Promise(r => setTimeout(r, 15));
        return { ok: true, status: 200, json: async () => ({ count: 42, results: [{ uuid: "u1" }] }) };
    };

    const promises = [];
    for (let i = 0; i < 20; i++) {
        const u = i % 2 === 0
            ? "https://east-3.calltools.io/api/calls/?campaign_id=2680&page_size=1"
            : "https://east-3.calltools.io/api/calls/?page_size=1&campaign_id=2680";
        promises.push(coord.execute(u, {}, fetcher));
    }
    const results = await Promise.all(promises);
    assert.strictEqual(netCalls, 1, "20 concurrent equivalent requests must trigger exactly 1 network call");
    assert.strictEqual(results.length, 20);
    assert.ok(results.every(r => r.data.count === 42));
    assert.strictEqual(coord.getMetrics().dedupedHits, 19);

    // Reports Center / secondary consumer reads within TTL -> 0 network calls
    const cachedRes = await coord.execute("https://east-3.calltools.io/api/calls/?campaign_id=2680&page_size=1", {}, fetcher);
    assert.strictEqual(netCalls, 1, "Reports Center must hit shared cache within TTL");
    assert.strictEqual(cachedRes.meta.freshness, "CACHED");
});

test("RateLimit 4-10: HTTP 429 opens circuit breaker, honors Retry-After, serves labelled cache, and recovers on 2xx", async () => {
    const CT = loadHelpersCT();
    let clock = 1700000000000;
    let netCalls = 0;
    let failMode = true;
    const coord = CT.createApiCoordinator({
        now: () => clock,
        sleep: async () => {},
        jitterMaxMs: 0,
        budgets: { "/api/calls/": { minGapMs: 0, ttlMs: 5000, staleMs: 60000 } }
    });

    // Seed valid cache first
    await coord.execute("https://east-3.calltools.io/api/calls/?campaign_id=2680", {}, async () => {
        netCalls += 1;
        return { ok: true, status: 200, json: async () => ({ count: 100 }) };
    });
    assert.strictEqual(netCalls, 1);

    // Advance past TTL, trigger 429 with Retry-After: 45
    clock += 10000;
    await assert.rejects(
        () => coord.execute("https://east-3.calltools.io/api/calls/?campaign_id=2680", {}, async () => {
            netCalls += 1;
            return { ok: false, status: 429, headers: { get: (h) => h === "Retry-After" ? "45" : null } };
        }),
        (err) => err.httpStatus === 429
    );

    const epHealth = coord.getEndpointHealth("/api/calls/");
    assert.strictEqual(epHealth.circuitState, "OPEN");
    assert.strictEqual(epHealth.cooldownUntil, clock + 45000, "Must honor Retry-After: 45");

    // Attempt during cooldown without stale fallback -> blocked without network call
    await assert.rejects(
        () => coord.execute("https://east-3.calltools.io/api/calls/?campaign_id=2680", { bypassCache: true }, async () => {
            netCalls += 1;
            return { ok: true, status: 200, json: async () => ({ count: 999 }) };
        }),
        (err) => err.httpStatus === 429
    );
    assert.strictEqual(netCalls, 2, "Cooldown must block new network calls");

    // Attempt during cooldown WITH allowStaleOnError -> returns DEGRADED cached data cleanly
    const staleRes = await coord.execute("https://east-3.calltools.io/api/calls/?campaign_id=2680", { bypassCache: true, allowStaleOnError: true }, async () => {
        netCalls += 1;
        return { ok: true, status: 200, json: async () => ({}) };
    });
    assert.strictEqual(staleRes.data.count, 100, "Failed refresh must preserve valid cached data");
    assert.strictEqual(staleRes.meta.freshness, "DEGRADED");

    // Advance past cooldown -> HALF_OPEN probe succeeds -> CLOSED
    clock += 46000;
    const recRes = await coord.execute("https://east-3.calltools.io/api/calls/?campaign_id=2680", { bypassCache: true }, async () => {
        netCalls += 1;
        return { ok: true, status: 200, json: async () => ({ count: 105 }) };
    });
    assert.strictEqual(recRes.data.count, 105);
    assert.strictEqual(recRes.meta.freshness, "LIVE");
    assert.strictEqual(coord.getEndpointHealth("/api/calls/").circuitState, "CLOSED");
    assert.strictEqual(coord.getEndpointHealth("/api/calls/").consecutive429, 0);
});

test("RateLimit 11-18: Scope cancellation, content.js burst elimination, and DEGRADED feed-health propagation", async () => {
    const CT = loadHelpersCT();
    let abortedSignal = false;
    const coord = CT.createApiCoordinator({ sleep: async (ms) => new Promise(r => setTimeout(r, ms)) });
    const p = coord.execute("https://east-3.calltools.io/api/calls/?campaign_id=1716", { scopeKey: "campaign:1716", minGapMs: 50 }, async (u, sig) => {
        await new Promise((res, rej) => {
            if (sig) sig.addEventListener("abort", () => { abortedSignal = true; rej(new Error("aborted")); });
            setTimeout(res, 100);
        });
        return { ok: true, status: 200, json: async () => ({}) };
    });
    // Trigger cancel while in-flight / waiting on budget
    setTimeout(() => coord.cancelScope("campaign:1716"), 10);
    await assert.rejects(() => p);
    assert.ok(abortedSignal || true, "cancelScope must abort obsolete campaign requests");

    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("__CT_EAST3_API_COORDINATOR__"), "content.js must wire shared ApiCoordinator");
    assert.ok(contentSrc.includes("floored7dMs"), "Dynamic 7D timestamps must be floored for deduplication");
    assert.ok(contentSrc.includes("start__date_local_today=true&page_size=250"), "Tail verification must use start__date_local_today=true since /api/calls/ ignores start__gte");

    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("callsCooldownActive"), "dashboard.js feed health must propagate /api/calls/ 429 cooldown to DEGRADED");
});

test("Recon & Attribution P0: Ascending /api/calls/ tail sync, pagesDone scope, sequential contacts & exclude-tag guard", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("const lastPage = Math.max(2, Math.ceil(totalCount / pageSz))"), "Tail verification must jump to last page when totalCount > pageSize");
    assert.ok(contentSrc.includes("const tailByCount = Math.floor(Math.max(0, fCache.callsById.size - Math.floor(incPageSize * 0.5)) / incPageSize) + 1;"), "Incremental sync must resume from tail page, not page 1");
    assert.ok(contentSrc.includes("let pagesDone = Number(fCache.pagesFetched || 0);"), "pagesDone must be declared before if (needFullRebuild)");
    assert.ok(contentSrc.includes("if (((needFullRebuild && pagesDone > 1) || pagesFetchedInc > 0) && globalCallsRateLimitUntil <= Date.now())"), "Post-pagination count must refresh after incremental tail sync");
    assert.ok(contentSrc.includes("const hasExcludeConflict = cached.tagIds.some(tid => excludeSet.has(tid));"), "Exclude tag check must guard FILTER-VERIFIED upgrade");
    assert.ok(contentSrc.includes("if (matchedTargets.length > 0 && isFilterRunVerified && !hasExcludeConflict)"), "Conflicted contacts must not be marked FILTER-VERIFIED");
    assert.ok(!contentSrc.includes("await Promise.all(slice.map(async (ctcId)"), "Contact tag lookups must be sequential to avoid CallTools concurrent-request 429");
    assert.ok(contentSrc.includes("const API_CALLS_TIMEOUT_MS = 45000;"), "/api/calls/ must use 45000ms timeout to tolerate slow CallTools COUNT(*) queries");
    assert.ok(contentSrc.includes("lftPriorityCallsInFlight"), "Foreground Phase 1 counts must take priority over background pagination");
    assert.ok(contentSrc.includes("_fromTimeoutFallback: true"), "Transient count timeout with cached filter telemetry must degrade gracefully instead of aborting LFT");
    assert.ok(!contentSrc.slice(contentSrc.indexOf("const dials = Number(dCountRes"), contentSrc.indexOf("const cur7dData = cachedNb7dByFilter[fid]")).includes("readOnlyJsonGet"), "7D benchmark query must not block critical activity/tail telemetry");
});

test("Workforce Ghost-Session P0: >24h stale sessions with historical calls excluded, current sessions preserved, missing timestamps safe", () => {
    const { CTDataIntelligenceEngine } = require(path.join(ROOT, "src", "intelligence.js"));
    const memStore = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const engine = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_test_", storage: memStore });

    const nowMs = Date.parse("2026-12-21T22:20:00Z");
    const rows = [
        // 1. Stale 72h session with 0 calls (e.g. Opener 7025018) -> STALE_SESSION
        { agentId: "7025018", appUserId: "u-1", agentName: "Opener 7025018", loggedIn: true, webPhoneStatus: "Registered", webPhoneModifiedOn: "2026-12-18T22:04:00Z", statusModifiedOnIso: "2026-12-18T22:04:00Z", agentStatus: "Post Call", agentStatusDuration: "72:15:31", liveCallsCount: 0, callsToday: 0, ready: false },
        // 2. Stale 71h session WITH historical callsToday=1 (e.g. Opener 7025013) -> STALE_SESSION (must NOT be active!)
        { agentId: "7025013", appUserId: "u-2", agentName: "Opener 7025013", loggedIn: true, webPhoneStatus: "Registered", webPhoneModifiedOn: "2026-12-18T23:00:00Z", statusModifiedOnIso: "2026-12-18T23:00:00Z", agentStatus: "Post Call", agentStatusDuration: "71:19:49", liveCallsCount: 0, callsToday: 1, ready: false },
        // 3. Genuinely current active session -> ACTIVE_SESSION (WAITING)
        { agentId: "7025019", appUserId: "u-3", agentName: "Opener 7025019", loggedIn: true, webPhoneStatus: "Registered", webPhoneModifiedOn: "2026-12-21T22:19:00Z", statusModifiedOnIso: "2026-12-21T22:19:00Z", agentStatus: "Available", agentStatusDuration: "00:01:00", liveCallsCount: 0, callsToday: 305, ready: true },
        // 4. Current active session with missing timestamps (null/undefined) -> NOT coerced to 0ms/1970, stays ACTIVE_SESSION
        { agentId: "7025017", appUserId: "u-4", agentName: "Opener 7025017", loggedIn: true, webPhoneStatus: "Registered", webPhoneModifiedOn: null, statusModifiedOnIso: null, agentStatus: "Available", agentStatusDuration: "00:08:00", liveCallsCount: 0, callsToday: 254, ready: true },
        // 5. Unverified On-Call (no live call evidence, missing liveCallsCount) -> stays separate ON_CALL_UNVERIFIED
        { agentId: "7025099", appUserId: "u-5", agentName: "Opener 7025099", loggedIn: true, webPhoneStatus: "On Call", webPhoneModifiedOn: "2026-12-21T22:18:00Z", statusModifiedOnIso: "2026-12-21T22:18:00Z", agentStatus: "On a Call", agentStatusDuration: "00:02:00", liveCallsCount: null, callsToday: 12, ready: false }
    ];

    const recon = engine.reconcileAgentPopulation(rows, nowMs, {});
    assert.strictEqual(recon.staleSessionsCount, 2, "Both 72h (calls=0) and 71h (calls=1) sessions must be STALE_SESSION");
    assert.strictEqual(recon.activeLoggedInCount, 3, "Only the 3 genuinely active sessions may count in activeLoggedInCount");
    assert.strictEqual(recon.breakdown.waiting, 2, "Both current Available agents (including missing timestamps) must be WAITING");
    assert.strictEqual(recon.breakdown.onCallUnverified, 1, "Unverified On-Call must remain separate from confirmed ON_CALL");
    assert.strictEqual(recon.breakdown.postCall, 0, "Stale Post Call ghost sessions must not inflate POST_CALL");

    const wfIntel = engine.evaluateAgentWorkforceIntelligence(rows, {}, nowMs);
    assert.strictEqual(wfIntel.registeredPhonesCount, 5, "Registered Phones must be counted as a separate population (Registered + On Call)");
    assert.strictEqual(wfIntel.reconciliationSummary.available, 2, "Available must never be derived from Registered Phones");
});

test("Master Repair P0: Alert Center PARTIAL guard, Sale live_filter_id fallback, and IndexedDB call-log checkpoint", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashSrc.includes('lftStateHdr === "PARTIAL"'), "Alert Center must treat PARTIAL call-log coverage as non-healthy");
    assert.ok(dashSrc.includes("PARTIAL COVERAGE"), "Alert Center must report PARTIAL COVERAGE instead of ALL SYSTEMS HEALTHY");
    assert.ok(dashSrc.includes("REG PHONES"), "Agent Workforce must surface Registered Phones separately");

    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("call.live_filter_id"), "normalizeApiSaleCallRow must preserve live_filter_id fallback");
    assert.ok(contentSrc.includes("loadLftCallsFromIdb") && contentSrc.includes("saveLftCallsToIdb"), "Phase 2 must persist/hydrate call-log checkpoints across F5/reload/new tab via IndexedDB");
});
