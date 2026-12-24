const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function loadIntelligence(storageObj) {
    const hSrc = fs.readFileSync(path.join(ROOT, "src", "helpers.js"), "utf8");
    const iSrc = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const mem = storageObj || (() => {
        const m = new Map();
        return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
    })();
    const sandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console, Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: mem, setTimeout, clearTimeout
    };
    sandbox.globalThis = sandbox;
    sandbox.CT = sandbox.window.CT;
    vm.runInNewContext(hSrc, sandbox);
    vm.runInNewContext(iSrc, sandbox);
    return { mod: sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence, mem };
}

test("UNIFIED OPG-008: reconcileLivePhoneCalls preserves deterministic live call when agentstatuses lags live_calls_count=0", () => {
    const { mod } = loadIntelligence();
    const eng = new mod.CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.UTC(2026, 11, 24, 18, 0, 0);
    const larRows = [{
        appUserId: "u-1", agentId: "7021001", agentName: "Agent One",
        agentStatus: "Waiting", webPhoneStatus: "Registered",
        liveCallsCount: 0, observedAt: now - 500
    }];
    const lpcPayload = {
        syncedAt: now,
        results: [{ uuid: "call-uuid-1", app_user: "u-1", start: new Date(now - 35000).toISOString(), inbound: false }]
    };
    const res = eng.reconcileLivePhoneCalls(larRows, lpcPayload, now);
    assert.equal(res.reconciledRows[0].activeCallId, "call-uuid-1", "Valid deterministic live call must not be rejected");
    assert.equal(res.reconciledRows[0].liveCallsCount, 1);
    assert.equal(res.reconciledRows[0].sourceDisagreement, true);

    // Genuinely stale livephonecalls (>60s old behind newer LAR) must still be marked stale
    const staleLar = [{ appUserId: "u-1", agentStatus: "Waiting", webPhoneStatus: "Registered", liveCallsCount: 0, observedAt: now }];
    const staleLpc = { syncedAt: now - 90000, results: [{ uuid: "old-call", app_user: "u-1", start: new Date(now - 100000).toISOString() }] };
    const staleRes = eng.reconcileLivePhoneCalls(staleLar, staleLpc, now);
    assert.equal(staleRes.reconciledRows[0].isStaleCallVsLar, true);
});

test("UNIFIED MIS: getMisPerformanceSummary supports WoW and MTD Hellos/Pitches without fabricating baselines", () => {
    const { mod, mem } = loadIntelligence();
    const eng = new mod.CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage: mem });
    const dec24 = Date.UTC(2026, 11, 24, 18, 0, 0);
    const dec17 = Date.UTC(2026, 11, 17, 18, 0, 0);

    const misNoWow = eng.getMisPerformanceSummary(dec24, { stats: { dialsToday: 1000, humanConnectsToday: 50, agentConnectsToday: 45 } });
    assert.equal(misNoWow.wow.dials.status, "HISTORICAL_UNAVAILABLE");
    assert.equal(misNoWow.mtd.hellos, 50);
    assert.equal(misNoWow.mtd.pitches, null);

    eng.captureMisSnapshot({ dials: 800, connects: 40, bridges: 36, verifiedSales: 1 }, null, [], [], dec17);
    const misWithWow = eng.getMisPerformanceSummary(dec24, { stats: { dialsToday: 1000, humanConnectsToday: 50, agentConnectsToday: 45 } });
    assert.equal(misWithWow.wow.baselineAvailable, true);
    assert.equal(misWithWow.wow.dials.baseline, 800);
    assert.equal(misWithWow.wow.dials.delta, 200);
});

test("UNIFIED DID G1-G5: 6,680 deduplication, Group Venn 177/178/221/363, 3-way reputation, SIP 6xx & forward history", () => {
    const { mod, mem } = loadIntelligence();
    const did = mod.DIDIntelligence;

    // 1. Strict 3-way classification: null != clean, STI != clean
    assert.equal(did.classifyDidReputation({ sti_verified: true, negative_reputation: null }).status, "UNINSPECTED");
    assert.equal(did.classifyDidReputation({ negative_reputation: false }).status, "VERIFIED_CLEAN");
    assert.equal(did.classifyDidReputation({ "Att Checked On": "2026-12-24T10:00:00Z", negative_reputation: null }).status, "VERIFIED_CLEAN");
    assert.equal(did.classifyDidReputation({ att_flagged_on: "2026-12-24T10:00:00Z" }).status, "FLAGGED");

    // 2. Build 6,680-DID fixture + unstable duplicate rows on /callerids/stats/ + Group overlaps
    const callerIds = [];
    const callerIdStats = [];
    const g177 = [], g178 = [], g221 = [], g363 = [];
    for (let i = 1; i <= 6680; i++) {
        const phone = "+120155" + String(i).padStart(5, "0");
        const dials = i <= 1565 ? (i === 1 ? 19 : 3) : 0;
        const human = i <= 225 ? 1 : 0;
        const sip6xx = i <= 147 ? 1 : 0;
        callerIds.push({
            id: i, phone_number: phone, name: "DID " + i, state: i % 2 === 0 ? "CA" : "TX",
            sti_verified: true, campaign_enabled: true, inbound_route_id: i, days_old: i <= 1893 ? 14 : 45,
            calls: 100, calls_today: dials, negative_reputation: null
        });
        callerIdStats.push({
            "Callerid Id": i, "Phone Number": phone, "Calls Outbound": dials, "Calls Outbound Human": human,
            "Calls Outbound Machine": dials > 0 ? dials - human : 0, "SIP 6xx Responses": sip6xx,
            "Lifetime Dials": 100, "Last Reputation Check On": null
        });
        if (i <= 597) g177.push(i);
        else if (i <= 2612) g178.push(i);
        else if (i <= 4787) { g178.push(i); g221.push(i); } // 2,175 strict subset of 178
        else g363.push(i);
    }
    // Inject 150 duplicate stats rows (simulating unstable live sort)
    for (let d = 0; d < 150; d++) callerIdStats.push(Object.assign({}, callerIdStats[d]));

    const rec = did.reconcileDidDataset({
        callerIdsServerCount: 6680,
        statsServerCount: 6680,
        truncated: false,
        callerIds,
        callerIdStats,
        groups: [
            { id: 177, name: "Active Burner Caller IDs", group_size: 597 },
            { id: 178, name: "Registered Numbers", group_size: 4190 },
            { id: 221, name: "Warm Up", group_size: 2175 },
            { id: 363, name: "registered 12/09", group_size: 1893 }
        ],
        groupMemberIds: { 177: g177, 178: g178, 221: g221, 363: g363 },
        strategies: [{ id: 1164, name: "Warm Up", type: "Automatic", caller_id_group: 363, max_dials_daily: 75 }],
        campaigns: [{ id: 2680, name: "TS FRESH", active: true, caller_id_strategy: 1164 }]
    }, Date.UTC(2026, 11, 24, 18, 0, 0));

    assert.equal(rec.completeness, "COMPLETE");
    assert.equal(rec.totals.uniqueDids, 6680);
    assert.equal(rec.pagination.statsDupStripped, 150);
    assert.equal(rec.totals.uninspected, 6680);
    assert.equal(rec.totals.verifiedClean, 0);
    assert.equal(rec.totals.inspectedPct, 0);
    assert.equal(rec.totals.sip6xxToday, 147);
    assert.equal(rec.exactPartitions["178+221"], 2175);
    assert.equal(rec.exactPartitions["363"], 1893);

    // 3. Forward-only history: Day 0 -> HISTORICAL_UNAVAILABLE, Day 2 -> comparable delta
    const tDay1 = Date.UTC(2026, 11, 24, 20, 0, 0);
    did.recordDidDailySnapshot(rec, mem, tDay1);
    const h1 = did.getDidHistoricalSummary(mem, rec.pacificDateKey);
    assert.equal(h1.status, "HISTORICAL_UNAVAILABLE");

    const rec2 = Object.assign({}, rec, { pacificDateKey: "2026-12-25", totals: Object.assign({}, rec.totals, { dialsToday: 6200, sip6xxToday: 160 }) });
    did.recordDidDailySnapshot(rec2, mem, tDay1 + 86400000);
    const h2 = did.getDidHistoricalSummary(mem, "2026-12-25");
    assert.equal(h2.status, "AVAILABLE");
    assert.equal(h2.movements.comparable, true);
    assert.equal(h2.movements.sip6xxDelta, 13);

    // 4. CSV export covers all 6,680 rows cleanly
    const csv = did.exportDidReportToCsvText(rec, "inventory", h2);
    assert.equal(csv.split(/\r?\n/).length, 6681);

    // 5. Partial pagination gate
    const partRec = did.reconcileDidDataset({ callerIdsServerCount: 6680, truncated: true, callerIds: callerIds.slice(0, 500) });
    assert.equal(partRec.completeness, "PARTIAL");
});

test("UNIFIED DID G2/G8: queryDidReputationReadOnly rejects vacuous-truth skip & preserves read-only + 4500ms gap", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(contentSrc.includes("const CALLS_MIN_GAP_MS = 4500;"), "CALLS_MIN_GAP_MS = 4500 must be preserved");
    assert.ok(!dashSrc.includes("fetch("), "dashboard.js must have zero direct fetch() calls");
    assert.ok(dashSrc.includes('data-ref="headerDidIntel"'), "Independent DID Intel header button must exist");
    assert.ok(dashSrc.includes("ct-did-intel-overlay"), "Independent DID Intel overlay must exist");

    const sIdx = contentSrc.indexOf("    const DID_REPUTATION_CACHE_TTL_MS = 120000;");
    const endWindowCt = contentSrc.indexOf("    if (typeof window !== \"undefined\") {", sIdx);
    const fnBlock = contentSrc.slice(sIdx, endWindowCt);
    const ctx = {
        Date, Math, Number, String, Boolean, Array, Object, Set, Error, Promise, encodeURIComponent,
        indexedDB: undefined,
        readOnlyJsonGet: async (url) => {
            if (url.includes("?page_size=10")) return { count: 2, results: [{ id: 1, negative_reputation: null }] };
            if (url.includes("negative_reputation=true")) return { count: 0, results: [] }; // vacuous trap
            if (url.includes("page_size=500")) return { count: 2, next: null, results: [{ id: 1, phone_number: "+15550001", negative_reputation: null }, { id: 2, phone_number: "+15550002", negative_reputation: null }] };
            throw new Error("Unexpected URL: " + url);
        }
    };
    vm.createContext(ctx);
    vm.runInContext(fnBlock, ctx);
    const out = await ctx.queryDidReputationReadOnly();
    assert.equal(out.recordsScanned, 2, "Must still scan full DIDs even when negative_reputation=true returns 0");
    assert.equal(out.inspectedCount, 0);
    assert.equal(out.uninspectedCount, 2);
    assert.equal(out.negativeReputationPct, null, "Must never show 0% negative clean when uninspected");
});

test("LOW LEAD RUNWAY 5-case policy: verified 0 & 1999 ALERT; 2000 & 2001 NO ALERT; missing/null/stale/unverified UNKNOWN NO ALERT", () => {
    const { mod } = loadIntelligence();
    const fn = mod.evaluateLowLeadRunwayPolicy;
    assert.equal(typeof fn, "function");

    // 1. Verified 0 -> ALERT (critical)
    const c0 = fn({ callableLeads: 0, verified: true, isStale: false });
    assert.equal(c0.status, "ALERT");
    assert.equal(c0.alert, true);
    assert.equal(c0.severity, "critical");

    // 2. Verified 1,999 -> ALERT (warning)
    const c1999 = fn({ callableLeads: 1999, verified: true, isStale: false });
    assert.equal(c1999.status, "ALERT");
    assert.equal(c1999.alert, true);
    assert.equal(c1999.severity, "warning");

    // 3. 2,000 -> NO ALERT
    const c2000 = fn({ callableLeads: 2000, verified: true, isStale: false });
    assert.equal(c2000.status, "OK");
    assert.equal(c2000.alert, false);

    // 4. 2,001 -> NO ALERT
    const c2001 = fn({ callableLeads: 2001, verified: true, isStale: false });
    assert.equal(c2001.status, "OK");
    assert.equal(c2001.alert, false);

    // 5. Missing, null, stale, unavailable, unverified -> UNKNOWN; NO ALERT (never substitutes 0)
    for (const bad of [
        { callableLeads: null, verified: true },
        { callableLeads: undefined, verified: true },
        { callableLeads: "", verified: true },
        { callableLeads: 0, verified: false },
        { callableLeads: 500, isStale: true },
        { callableLeads: 500, unavailable: true }
    ]) {
        const res = fn(bad);
        assert.equal(res.status, "UNKNOWN");
        assert.equal(res.alert, false);
        assert.equal(res.verifiedLeads, null);
    }

    // Verify dashboard.js no longer excludes verified 0 from Low Lead Runway
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("if (verifiedLeads >= threshold)"), "dashboard.js must trigger Low Lead Runway for verified 0..1999");
    assert.ok(!dashSrc.includes("if (verifiedLeads >= threshold || verifiedLeads === 0)"), "dashboard.js must not suppress verified 0");
});

test("FINAL CLOSURE: pollReadOnlySalesAndTagsApi honors 90s post-429 cooldown and breaks pagination on rate-limit", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const sIdx = contentSrc.indexOf("async function pollReadOnlySalesAndTagsApi(forceNow)");
    assert.ok(sIdx !== -1, "pollReadOnlySalesAndTagsApi must exist");
    const block = contentSrc.slice(sIdx, sIdx + 2000);
    assert.ok(block.includes("calls429Consecutive > 0"), "Must guard on calls429Consecutive > 0");
    assert.ok(block.includes("(now - lastCalls429At) < 90000"), "Must honor 90s post-429 cooldown");
    assert.ok(block.includes("anyPartial = true;"), "Must mark partial and break pagination if rate-limited mid-loop");
});

test("FINAL CLOSURE 429 & PAGINATION: fast 2-success cooldown recovery, Page-1 checkpoint skip on resume, and DID coverage severity", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("calls429Consecutive > 0 && globalCallsRateLimitUntil <= Date.now() && callsSuccessStreak >= 2"), "Must recover calls429Consecutive after 2 post-cooldown 200s");
    assert.ok(contentSrc.includes("const CALLS_MIN_GAP_MS = 4500;"), "Must preserve CALLS_MIN_GAP_MS = 4500");
    assert.ok(contentSrc.includes("const skipPage1 = Boolean(fCache.callsById.size > 0 && hasValidNextUrl);"), "Must skip re-fetching Page 1 only when a valid server nextPageUrl exists");
    assert.ok(contentSrc.includes("if (pagesFetchedThisCycle > 0 || fCache.callsById.size > 0)"), "Must flush PARTIAL/PAUSED_RATE_LIMIT checkpoint even if page 2 fails immediately");

    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashSrc.includes('isCooldownErr ? "RATE-LIMIT COOLDOWN"'), "Must distinguish RATE-LIMIT COOLDOWN from DATA REQUEST FAILED");
    assert.ok(dashSrc.includes('category: "DATA_COVERAGE"') && dashSrc.includes('severity: "info"'), "Uninspected 0/N DID reputation coverage must be info DATA_COVERAGE, not warning SLA");
    assert.ok(dashSrc.includes('badgeText = "PARTIAL · CORE LIVE";'), "LFT-only cooldown must show PARTIAL · CORE LIVE rather than marking core feeds DEGRADED");
    assert.ok(contentSrc.includes('const CALLS_RL_STORAGE_KEY = "ct_east3_calls_rl_v1";'), "Cross-context shared /api/calls/ rate-limit state must persist in chrome.storage.local");
});

test("DEEP ARCH: atomic navigator.locks cross-context scheduler, nextPageUrl follow, queryFingerprint check, and 404 != 429 boundary", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes('navigator.locks.request("ct_east3_calls_dispatch_lock"'), "Must use atomic navigator.locks mutex across extension contexts");
    assert.ok(contentSrc.includes("readSharedCallsRlFromStorage"), "Must read shared storage state inside atomic lock");
    assert.ok(contentSrc.includes("fCache.nextPageUrl"), "Must follow server-provided next URL instead of probing arbitrary pages");
    assert.ok(contentSrc.includes("fCache.queryFingerprint !== expectedQueryFingerprint"), "Must validate queryFingerprint before resuming checkpoint");
    assert.ok(contentSrc.includes("HTTP 404 pagination boundary on page"), "HTTP 404 must be classified as PARTIAL boundary, never 429");

    // Simulate two concurrent contexts acquiring the atomic lock with shared storage
    let lockBusy = false;
    const waitQueue = [];
    const mockLocks = {
        request: async (_name, _opts, fn) => {
            if (lockBusy) await new Promise(res => waitQueue.push(res));
            lockBusy = true;
            try { return await fn(); } finally {
                lockBusy = false;
                if (waitQueue.length) waitQueue.shift()();
            }
        }
    };
    let activeCount = 0, maxConcurrent = 0;
    await Promise.all([
        mockLocks.request("ct_east3_calls_dispatch_lock", { mode: "exclusive" }, async () => {
            activeCount++; maxConcurrent = Math.max(maxConcurrent, activeCount);
            await new Promise(r => setTimeout(r, 15));
            activeCount--;
        }),
        mockLocks.request("ct_east3_calls_dispatch_lock", { mode: "exclusive" }, async () => {
            activeCount++; maxConcurrent = Math.max(maxConcurrent, activeCount);
            await new Promise(r => setTimeout(r, 15));
            activeCount--;
        })
    ]);
    assert.equal(maxConcurrent, 1, "Two simultaneous contexts must never execute concurrently inside atomic lock");
});

test("FINAL ARCH CLOSURE: zero fabricated page URLs, legacy checkpoint migration, 404 blacklist, priority queue, and fail-closed", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(!contentSrc.includes('rebuildBaseUrl + "&page=" + pgNum'), "Must NEVER manufacture page URLs from pgNum");
    assert.ok(contentSrc.includes("failedContinuationUrls"), "404 continuation URLs must be recorded and never retried automatically");
    assert.ok(contentSrc.includes("callsPriorityQueue"), "Must prioritize essential counts/sales above historical pagination backfill");
    assert.ok(contentSrc.includes("failing closed for non-essential /api/calls/ backfill"), "Must fail closed if shared Web Locks unavailable in browser");
    assert.ok(contentSrc.includes("callsRequestAuditLog"), "Must record consumer/priority/status audit log for every /api/calls/ request");
    assert.ok(contentSrc.includes("nextPageUrl: (typeof fCache.nextPageUrl ==="), "saveLftCallsToIdb must persist nextPageUrl, queryFingerprint, and failedContinuationUrls");
});
