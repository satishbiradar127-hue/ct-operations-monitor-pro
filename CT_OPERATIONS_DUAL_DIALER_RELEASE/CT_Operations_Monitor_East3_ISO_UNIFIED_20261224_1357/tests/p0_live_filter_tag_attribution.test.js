const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const test = require("node:test");
const { MockNode, createCallToolsCampaignsDOM } = require("./mock_dom");

const ROOT = path.resolve(__dirname, "..");

function extractFunctionSource(source, signaturePrefix) {
    const start = source.indexOf(signaturePrefix);
    assert.ok(start !== -1, `Could not find ${signaturePrefix}`);
    const braceIdx = source.indexOf("{", start);
    assert.ok(braceIdx !== -1, `Could not find opening brace for ${signaturePrefix}`);
    let depth = 0;
    for (let i = braceIdx; i < source.length; i++) {
        const ch = source[i];
        if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) return source.slice(start, i + 1);
        }
    }
    throw new Error(`Unclosed brace for ${signaturePrefix}`);
}

test("P0 LFT 1: Campaign isolation & strict campaign/filter pairing (no unsafe scalar fallback)", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const fnLf = extractFunctionSource(dashSrc, "function resolveCampaignLfApi(curFeed, cId)");
    const fnLft = extractFunctionSource(dashSrc, "function resolveCampaignScopedLftApi(curFeed, cId, fId, maxAgeMs, requireComplete)");
    const sandbox = { Date, String, Number, Object };
    vm.runInNewContext(`${fnLf}; ${fnLft}; this.resolveCampaignLfApi = resolveCampaignLfApi; this.resolveCampaignScopedLftApi = resolveCampaignScopedLftApi;`, sandbox);

    const now = Date.now();
    const feed = {
        campaignLiveFilterApi: { campaignId: "1716", filterId: "5501", filterName: "OLD", observedAt: now },
        campaignLiveFilterApiByCampaignId: {
            "2680": { campaignId: "2680", filterId: "6221", filterName: "TS 12/14 LDNI TESTS", runningState: "RUNNING — VERIFIED", observedAt: now },
            "1716": { campaignId: "1716", filterId: "5501", filterName: "OLD", runningState: "ASSIGNED — NOT RUNNING", observedAt: now }
        },
        liveFilterApiTelemetry: { campaignId: "1716", filterId: "5501", dials: 999, isComplete: true, observedAt: now },
        liveFilterApiByFilterId: {
            "5501": { campaignId: "1716", filterId: "5501", dials: 999, isComplete: true, observedAt: now }
        },
        liveFilterApiByCampaignFilterKey: {
            "2680:6221": { campaignId: "2680", filterId: "6221", dials: 7440, isComplete: false, source: "API_CALLS_LIVE_FILTER", observedAt: now }
        }
    };

    const lf2680 = sandbox.resolveCampaignLfApi(feed, "2680");
    assert.strictEqual(lf2680.filterId, "6221");
    assert.strictEqual(lf2680.runningState, "RUNNING — VERIFIED");

    // Campaign 2680 with filter 6221 gets 2680:6221, never 1716:5501
    const lft2680 = sandbox.resolveCampaignScopedLftApi(feed, "2680", "6221", 300000, false);
    assert.strictEqual(lft2680.dials, 7440);

    // Campaign 2680 with missing/unknown filter 9999 must return null (no unsafe fallback to liveFilterApiTelemetry)
    assert.strictEqual(sandbox.resolveCampaignScopedLftApi(feed, "2680", "9999", 300000, false), null);
    assert.strictEqual(sandbox.resolveCampaignScopedLftApi(feed, "2680", "", 300000, false), null);

    // Campaign 9999 asking for filter 5501 must NOT receive campaign 1716's telemetry
    assert.strictEqual(sandbox.resolveCampaignScopedLftApi(feed, "9999", "5501", 300000, false), null);
});

test("P0 LFT 2: Exact tag attribution, multi-tag overlap, removed tags, exclude tags, unresolved contacts & no false metrics", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const fnTail = extractFunctionSource(contentSrc, "async function fetchCampaignCallsTailAndVerifyRunningFilter(cid, assignedFid, campDetail, nowTs)");
    const fnAttr = extractFunctionSource(contentSrc, "async function computeTagLevelAttribution(cid, fid, lfDetail, tailCalls, matchedEndedCalls, nowTs, runningStateArg)");
    const fnRec = extractFunctionSource(contentSrc, "function recordLftLivePhoneCallsSnapshot(calls, nowTs)");
    const fnTrim = extractFunctionSource(contentSrc, "function trimLftContactCache(nowTs)");

    const now = Date.now();
    const recentIso = new Date(now - 30000).toISOString();
    const mockFeed = {
        livePhoneCalls: [
            { call_uuid: "uuid-live-1", campaign: 2680, contact: 1001, start: recentIso },
            { call_uuid: "uuid-live-2", campaign: 2680, contact: 1002, start: recentIso }, // overlaps 6065 & 6072 + exclude 2923
            { call_uuid: "uuid-live-3", campaign: 2680, contact: 1003, start: recentIso }  // lookup fails -> unresolved
        ]
    };
    const mockContacts = {
        "1001": { id: 1001, tags: [6065], last_call_outbound: recentIso, calls_outbound: 1 },
        "1002": { id: 1002, tags: [6065, 6072, 2923], last_call_outbound: recentIso, calls_outbound: 2 },
        "1004": { id: 1004, tags: [6069], last_call_outbound: recentIso, calls_outbound: 1 }
    };

    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, Promise, encodeURIComponent,
        lftContactTagsCache: new Map(),
        lftRecentLpcByCampaign: new Map(),
        lftKnownTargetTagsByFilter: { "6221": ["6065", "6067", "6068", "6069", "6072"] },
        lftTagLastActivityByCampaignFilter: {},
        LFT_CONTACT_TTL_MS: 300000,
        LFT_CONTACT_CACHE_MAX: 500,
        LFT_LPC_WINDOW_MS: 300000,
        cachedTagsMetaById: {
            "6065": { id: "6065", name: "64726121402 NOV 2MIN TEST 3K 20261215", contactCount: 2999, lastUsedOn: recentIso },
            "6067": { id: "6067", name: "64726111505 JULSEP24 5M TEST 3K 20261215", contactCount: 2905, lastUsedOn: recentIso },
            "6069": { id: "6069", name: "64726120403 12MIN 2025 TEST 3K 20261215", contactCount: 2998, lastUsedOn: recentIso },
            "6072": { id: "6072", name: "64726120404 12MIN 2026 REST 32.7k 20261215", contactCount: 32654, lastUsedOn: recentIso },
            "2923": { id: "2923", name: "TS FIRE", contactCount: 859971, lastUsedOn: recentIso }
        },
        cachedTagsCatalogMap: { "6065": "64726121402 NOV 2MIN TEST 3K 20261215", "2923": "TS FIRE" },
        ensureTagsCatalogLoaded: async () => ({ status: "COMPLETE" }),
        readStoredSalesFeed: () => mockFeed,
        unwrapApiList: (r) => (r && Array.isArray(r.results)) ? r.results : [],
        readOnlyJsonGet: async (url) => {
            if (url.includes("/api/calls/?campaign_id=2680") && (url.includes("&page=1") || !url.includes("&page="))) {
                return {
                    count: 2,
                    next: null,
                    results: [
                        { uuid: "uuid-ended-1", contact: 1004, campaign: 2680, live_filter: 6221, start: recentIso, end: recentIso },
                        { uuid: "uuid-tail-2", contact: 1001, campaign: 2680, live_filter: 6221, start: recentIso, end: recentIso }
                    ]
                };
            }
            const m = url.match(/\/api\/contacts\/(\d+)\//);
            if (m && mockContacts[m[1]]) return mockContacts[m[1]];
            throw new Error("404 contact");
        }
    };
    vm.runInNewContext(`${fnTrim}; ${fnRec}; ${fnTail}; ${fnAttr}; this.recordLftLivePhoneCallsSnapshot = recordLftLivePhoneCallsSnapshot; this.fetchCampaignCallsTailAndVerifyRunningFilter = fetchCampaignCallsTailAndVerifyRunningFilter; this.computeTagLevelAttribution = computeTagLevelAttribution;`, sandbox);

    // Seed an ended LPC from an earlier poll so uuid-ended-1 correlates
    sandbox.recordLftLivePhoneCallsSnapshot([{ call_uuid: "uuid-ended-1", campaign: 2680, contact: 1004, start: recentIso }], now - 25000);

    const tailRes = await sandbox.fetchCampaignCallsTailAndVerifyRunningFilter("2680", "6221", { active: true, originate_calls: true }, now);
    assert.strictEqual(tailRes.runningState, "RUNNING — VERIFIED");
    assert.strictEqual(tailRes.matchedEndedCalls.length, 1);
    assert.strictEqual(tailRes.matchedEndedCalls[0].uuid, "uuid-ended-1");

    const lfDetail = { filter_tags: [6065, 6069, 6072], exclude_tags: [2923] };
    const attr = await sandbox.computeTagLevelAttribution("2680", "6221", lfDetail, tailRes.tailCalls, tailRes.matchedEndedCalls, now, tailRes.runningState);

    assert.strictEqual(attr.totalActiveCalls, 3);
    assert.strictEqual(attr.resolvedActiveCalls, 2);
    assert.strictEqual(attr.unresolvedActiveCalls, 1);
    assert.strictEqual(attr.multiTagOverlapCount, 1);
    assert.strictEqual(attr.excludeConflictCount, 1);

    const byId = Object.fromEntries(attr.targetTags.map(t => [t.tagId, t]));
    assert.strictEqual(byId["6065"].activeCalls, 2);
    assert.strictEqual(byId["6065"].status, "ACTIVE — VERIFIED");
    assert.strictEqual(byId["6065"].callableLeads, null);
    assert.strictEqual(byId["6065"].callableLeadsStatus, "UNAVAILABLE");
    assert.strictEqual(byId["6065"].dialsToday, null);
    assert.strictEqual(byId["6065"].sales, null);
    assert.strictEqual(byId["6065"].metricsStatus, "UNVERIFIED");

    assert.strictEqual(byId["6072"].activeCalls, 1);
    assert.strictEqual(byId["6072"].status, "ACTIVE — VERIFIED");

    // 6069 had 0 active calls in snapshot, but matched ended UUID call -> RECENTLY DIALED (not INACTIVE)
    assert.strictEqual(byId["6069"].activeCalls, 0);
    assert.strictEqual(byId["6069"].status, "RECENTLY DIALED");

    // 6067 & 6068 were removed from filter_tags -> REMOVED FROM FILTER
    const removedIds = attr.removedTags.map(t => t.tagId);
    assert.deepStrictEqual(removedIds.sort(), ["6067", "6068"]);
    assert.strictEqual(attr.removedTags[0].status, "REMOVED FROM FILTER");

    // 2923 -> EXCLUDED
    assert.strictEqual(attr.excludeTags[0].tagId, "2923");
    assert.strictEqual(attr.excludeTags[0].status, "EXCLUDED");

    // Filter transition check: mixed observed filters -> TRANSITIONING
    const transRes = await sandbox.fetchCampaignCallsTailAndVerifyRunningFilter("2680", "5817", { active: true, originate_calls: true }, now);
    assert.strictEqual(transRes.runningState, "TRANSITIONING");

    // Inactive campaign -> ASSIGNED — NOT RUNNING
    const idleRes = await sandbox.fetchCampaignCallsTailAndVerifyRunningFilter("2680", "6221", { active: false, originate_calls: false }, now);
    assert.strictEqual(idleRes.runningState, "ASSIGNED — NOT RUNNING");
});

test("P0 LFT 3: Dashboard renders tag attribution, UNAVAILABLE/UNVERIFIED guards, stale -> UNVERIFIED, byte parity & EAST-2 isolation", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const statusStart = dashSrc.indexOf("// Canonical Running State & Tag Attribution");
    const statusEnd = dashSrc.indexOf("// 3. Slots 01-06 & Today's Filter Summary");
    assert.ok(statusStart !== -1 && statusEnd > statusStart, "Could not locate Canonical Running State & lftTagsBody block in dashboard.js");
    const renderSnippet = dashSrc.slice(statusStart, statusEnd);

    const now = Date.now();
    const makeEl = () => ({ textContent: "", className: "", title: "", innerHTML: "" });
    const statusEl = makeEl();
    const tagsMetaEl = makeEl();
    const tagsBodyEl = makeEl();

    const runRender = (curFeed, targetCamp) => {
        const sandbox = {
            Date, Number, String, Array, Object, Math,
            cId: "2680", cName: "TS FRESH", fId: "6221", fName: "TS 12/14 LDNI TESTS",
            fAvailContacts: 9389, fTotalMatches: 10462,
            targetCamp,
            campLfApi: (curFeed.campaignLiveFilterApiByCampaignId && curFeed.campaignLiveFilterApiByCampaignId["2680"]) || null,
            curFeed,
            root: null,
            refs: { topFilterStatus: statusEl, lftTagsMeta: tagsMetaEl, lftTagsBody: tagsBodyEl },
            setText: (el, txt) => { el.textContent = String(txt); },
            setClass: (el, cls) => { el.className = String(cls); },
            formatNumber: (n) => Number(n).toLocaleString("en-US"),
            escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        };
        vm.runInNewContext(renderSnippet, sandbox);
    };

    const freshFeed = {
        campaignLiveFilterApiByCampaignId: {
            "2680": { campaignId: "2680", campaignName: "TS FRESH", filterId: "6221", filterName: "TS 12/14 LDNI TESTS", filterCount: 9389, ignoreTimeZoneCount: 10462, runningState: "RUNNING — VERIFIED", runningReason: "Verified via 8 UUID matches", observedAt: now }
        },
        liveFilterTagActivityByCampaignFilterKey: {
            "2680:6221": {
                campaignId: "2680", filterId: "6221", totalActiveCalls: 15, resolvedActiveCalls: 15, unresolvedActiveCalls: 0, multiTagOverlapCount: 0, excludeConflictCount: 0, observedAt: now,
                targetTags: [
                    { tagId: "6072", tagName: "64726120404 12MIN 2026 REST 32.7k 20261215", role: "TARGET", status: "ACTIVE — VERIFIED", totalTagContacts: 32654, callableLeads: null, activeCalls: 10, recentSampledCalls: 3, lastActivityIso: new Date(now).toISOString() },
                    { tagId: "6069", tagName: "64726120403 12MIN 2025 TEST 3K 20261215", role: "TARGET", status: "RECENTLY DIALED", totalTagContacts: 2998, callableLeads: null, activeCalls: 0, recentSampledCalls: 1, lastActivityIso: new Date(now).toISOString() }
                ],
                removedTags: [{ tagId: "6067", tagName: "64726111505 JULSEP24 5M TEST 3K 20261215", role: "REMOVED", status: "REMOVED FROM FILTER", totalTagContacts: 2905, callableLeads: null, activeCalls: 0, recentSampledCalls: 0, lastActivityIso: null }],
                excludeTags: [{ tagId: "2923", tagName: "TS FIRE", role: "EXCLUDE", status: "EXCLUDED", totalTagContacts: 859971, callableLeads: null, activeCalls: null, recentSampledCalls: null, lastActivityIso: null }]
            }
        }
    };

    runRender(freshFeed, { id: "2680", active: true });
    assert.strictEqual(statusEl.textContent, "RUNNING — VERIFIED");
    assert.ok(tagsBodyEl.innerHTML.includes("6072"), "Must render active tag 6072");
    assert.ok(tagsBodyEl.innerHTML.includes("ACTIVE — VERIFIED"), "Must render ACTIVE — VERIFIED status");
    assert.ok(tagsBodyEl.innerHTML.includes("RECENTLY DIALED"), "Must render RECENTLY DIALED status");
    assert.ok(tagsBodyEl.innerHTML.includes("REMOVED FROM FILTER"), "Must render REMOVED FROM FILTER status");
    assert.ok(tagsBodyEl.innerHTML.includes("TS FIRE"), "Must render Exclude Tag TS FIRE");
    assert.ok(tagsBodyEl.innerHTML.includes("UNAVAILABLE"), "Must show UNAVAILABLE for per-tag callable leads");
    assert.ok(tagsBodyEl.innerHTML.includes("UNVERIFIED"), "Must show UNVERIFIED for per-tag dials/sales");

    // Stale tag attribution (> 180s) must fail closed to UNVERIFIED
    freshFeed.liveFilterTagActivityByCampaignFilterKey["2680:6221"].observedAt = now - 250000;
    runRender(freshFeed, { id: "2680", active: true });
    assert.ok(tagsBodyEl.innerHTML.includes("UNVERIFIED"), "Stale tag attribution must render UNVERIFIED");
    assert.ok(!tagsBodyEl.innerHTML.includes("ACTIVE — VERIFIED"), "Stale tag attribution must not render ACTIVE — VERIFIED");

    // Byte parity and EAST-2 isolation
    for (const rel of ["src/helpers.js", "src/content.js", "src/dashboard.js", "src/dashboard.css"]) {
        const s = fs.readFileSync(path.join(ROOT, rel), "utf8");
        const d = fs.readFileSync(path.join(ROOT, "dist", rel), "utf8");
        assert.strictEqual(s, d, `${rel} and dist/${rel} must have byte parity`);
        assert.strictEqual(/east-2\.calltools\.io|ct_east2_|EAST-2|CT_EAST_2_|CT_EAST2_/i.test(s), false, `EAST-2 leakage in ${rel}`);
    }
});

test("P0 LFT 4: Canonical Activity & Sales reconciliation (14,034 dials, excluded sales breakdown, Pass Analysis & Movement isolation)", () => {
    const helpersSrc = fs.readFileSync(path.join(ROOT, "src", "helpers.js"), "utf8");
    const now = Date.now();
    const ctObj = {};
    const winObj = { CT: ctObj, location: { hostname: "east-3.calltools.io", origin: "https://east-3.calltools.io", pathname: "/manager/campaigns" }, addEventListener: () => {} };
    const ctx = { window: winObj, CT: ctObj, document: { querySelectorAll: () => [], addEventListener: () => {} }, console, Math, Date, JSON, Array, Object, String, Number, Boolean, Set, Map, RegExp, Error };
    vm.runInNewContext(helpersSrc, ctx);

    // 1. Activity reconciliation: 14,034 dials = 1,410 H + 11,701 M + 13 A + 910 other/unclassified
    const actPhase1 = ctObj.reconcileLftActivityMetrics({
        source: "API_CALLS_LIVE_FILTER", dials: 14034, humanConnects: 1410, machineConnects: 11701, abandoned: 13,
        reconciliation: { status: "PAGINATING", reason: "Syncing" }, observedAt: now
    }, null, now);
    assert.strictEqual(actPhase1.dials, 14034);
    assert.strictEqual(actPhase1.residualOther, 910);
    assert.strictEqual(actPhase1.accountedTotal, 14034);
    assert.strictEqual(actPhase1.reconciliationDelta, 0);
    assert.strictEqual(actPhase1.reconciled, true);
    assert.ok(Math.abs(actPhase1.humanConnectRate - (1410 / 14034) * 100) < 0.001);
    assert.ok(Math.abs(actPhase1.abandonmentRate - (13 / 1410) * 100) < 0.001);

    // Discrepancy + Unknown outcomes + Stale -> warnings emitted
    const actWarn = ctObj.reconcileLftActivityMetrics({
        source: "API_CALLS_LIVE_FILTER", dials: 100, humanConnects: 10, machineConnects: 50, abandoned: 2,
        otherNoTalk: 30, unknownOutcomes: 3, reconciliation: { status: "DISCREPANCY", reason: "Mismatch" }, observedAt: now - 250000
    }, null, now);
    assert.strictEqual(actWarn.reconciliationDelta, -5);
    assert.strictEqual(actWarn.reconciled, false);
    assert.ok(actWarn.warnings.length >= 3, "Must emit delta, unknown, discrepancy, and stale warnings");

    // 2. Sales reconciliation: 0 filter sales + 12 excluded broken down into other-filter, inbound, unattributed
    const cands = [
        ...Array.from({ length: 5 }, (_, i) => ({ id: "o" + i, liveFilterId: "5817", liveFilterName: "OLD", eligibilityDecision: "ELIGIBLE" })),
        ...Array.from({ length: 4 }, (_, i) => ({ id: "i" + i, isInbound: true, eligibilityDecision: "ELIGIBLE" })),
        ...Array.from({ length: 3 }, (_, i) => ({ id: "u" + i, liveFilterId: null, liveFilterName: "Unattributed", eligibilityDecision: "ELIGIBLE" }))
    ];
    const salesRecon = ctObj.reconcileLftSalesMetrics({ allCandidates: cands, eligibleSales: cands }, "2680", "6221", "TS 12/14 LDNI TESTS");
    assert.strictEqual(salesRecon.available, true);
    assert.strictEqual(salesRecon.filterTotalSale, 0);
    assert.strictEqual(salesRecon.otherFilterSales, 5);
    assert.strictEqual(salesRecon.inboundSales, 4);
    assert.strictEqual(salesRecon.unattributedSales, 3);
    assert.strictEqual(salesRecon.excludedFromFilterTotal, 12);
    assert.strictEqual(salesRecon.globalTotalSale, 12);
    assert.strictEqual(salesRecon.reconciled, true);

    // Missing sales summary -> available: false (never fabricated 0)
    const missingSales = ctObj.reconcileLftSalesMetrics(null, "2680", "6221", "TS");
    assert.strictEqual(missingSales.available, false);
    assert.strictEqual(missingSales.filterTotalSale, null);
});

test("P0 LFT 5: Canonical Campaign Metric Model — TS FRESH vs TS OCT TEST, Filter 6266, Tag 4825, Inventory 698 vs 230, Dials 9225 vs 71171, and scalar leak prevention", () => {
    const helpersSrc = fs.readFileSync(path.join(ROOT, "src", "helpers.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const now = Date.now();
    const ctObj = {};
    const winObj = { CT: ctObj, location: { hostname: "east-3.calltools.io", origin: "https://east-3.calltools.io", pathname: "/manager/campaigns" }, addEventListener: () => {} };
    const ctx = { window: winObj, CT: ctObj, document: { querySelectorAll: () => [], addEventListener: () => {} }, console, Math, Date, JSON, Array, Object, String, Number, Boolean, Set, Map, RegExp, Error };
    vm.runInNewContext(helpersSrc, ctx);

    const actRecon = ctObj.reconcileLftActivityMetrics({
        source: "API_CALLS_LIVE_FILTER",
        dials: 9225,
        humanConnects: 482,
        machineConnects: 4100,
        abandoned: 5,
        otherNoTalk: 4638,
        unknownOutcomes: 0,
        isComplete: true,
        observedAt: now,
        reconciliation: { status: "IN_SYNC", reason: "Matched (9,225 / 9,225)" }
    }, null, now);

    const model = ctObj.buildCanonicalCampaignMetricModel({
        nowMs: now,
        campaignId: "2680",
        campaignName: "TS OCT TEST",
        filterId: "6266",
        filterName: "TS OCT TEST 47426020501 never called",
        campaign: { id: "2680", name: "TS OCT TEST", active: true, __outbound: 71171, __human: 5596, campaignTotalContacts: 230, observedAt: now, source: "API_CAMPAIGNSTATUSES" },
        campLfApi: { campaignId: "2680", filterId: "6266", filterName: "TS OCT TEST 47426020501 never called", runningState: "RUNNING — VERIFIED", observedAt: now },
        actRecon,
        salesRecon: { available: true, filterTotalSale: 3, filterVerified: 2, filterHeld: 1, filterNotEligible: 0, unattributedSales: 0, reconciled: true },
        tagAttr: {
            totalActiveCalls: 4, resolvedActiveCalls: 4, unresolvedActiveCalls: 0, observedAt: now,
            targetTags: [{ tagId: "4825", tagName: "64726112028 REST 97.0k 20261123", totalTagContacts: 96980, totalTagContactsSource: "API_TAGS", activeCalls: 4 }]
        },
        filterCallableLeads: 698,
        filterIgnoreTzCount: 1120,
        filterInventoryObservedAt: now,
        filterInventorySource: "API_LIVEFILTERS"
    });

    assert.strictEqual(model.campaignId, "2680");
    assert.strictEqual(model.campaignName, "TS OCT TEST");
    assert.strictEqual(model.filterId, "6266");
    assert.strictEqual(model.canonicalRunningState, "RUNNING — VERIFIED");
    assert.strictEqual(model.metrics.totalDials.value, 9225);
    assert.strictEqual(model.metrics.humanConnects.value, 482);
    assert.strictEqual(model.metrics.filterCallableLeads.value, 698);
    assert.strictEqual(model.metrics.campaignLiveLeads.value, 230);
    assert.strictEqual(model.metrics.liveCalls.value, 4);
    assert.strictEqual(model.metrics.liveCalls.verificationStatus, "VERIFIED");
    assert.strictEqual(model.metrics.tagTotalContacts["4825"].value, 96980);
    assert.strictEqual(model.metrics.perTagActiveCalls["4825"].value, 4);
    assert.ok(model.scopeDiscrepancies.length >= 3, "Must surface scope discrepancies between filter today, campaign counters, and inventory pools");

    // Verify no scalar liveFilterApiTelemetry leaks remain in dashboard.js tabs/health
    assert.strictEqual(dashSrc.includes("cpFeed.liveFilterApiTelemetry"), false, "campaign-performance must not read scalar liveFilterApiTelemetry");
    assert.strictEqual(dashSrc.includes("dqFeed.liveFilterApiTelemetry"), false, "feed-health must not read scalar liveFilterApiTelemetry");
    assert.strictEqual(dashSrc.includes("wfFeed.liveFilterApiTelemetry"), false, "computeFeedHealthMatrix must not read scalar liveFilterApiTelemetry");
});
