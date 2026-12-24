const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function loadListIntelApi() {
    const intelSrc = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, setTimeout, clearTimeout
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(intelSrc, sandbox);
    return (sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence).ListIntelligence;
}

function loadQueryHelper(mockGet) {
    const src = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const start = src.indexOf("let cachedDispositionsMeta = null;");
    const end = src.indexOf("async function ensureTagsCatalogLoaded(");
    assert.ok(start > 0 && end > start, "Must locate queryListIntelligenceReadOnly block in src/content.js");
    const slice = src.slice(start, end);
    const sandbox = {
        window: { CT: {} },
        console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error, URL, encodeURIComponent, Promise,
        setTimeout, clearTimeout,
        readOnlyJsonGet: mockGet
    };
    vm.runInNewContext(slice, sandbox);
    return sandbox.window.CT;
}

test("Master LI: DEDICATED vs SHARED filter ownership & strict non-conflation totals", () => {
    const li = loadListIntelApi();
    const res = li.resolveListSearch("9001", {
        tags: [{ id: "9001", name: "Alpha List", contact_count: 58427 }],
        liveFilters: [
            { id: "101", name: "Dedicated Alpha", filter_tags: [9001], count: 170, ignore_time_zone_count: 3274 },
            { id: "102", name: "Shared Pool", filter_tags: [9001, 9002, 9003], count: 29888, ignore_time_zone_count: 42630 },
            { id: "103", name: "Excluded Filter", exclude_tags: [9001], dials: 500, human_connects: 50 }
        ],
        campaigns: [{ id: "2680", name: "TS FRESH", liveFilterId: "102" }],
        filterCallMetricsById: {
            "101": { filterId: "101", dials: 3000, humanConnects: 90, machineAmd: 2700, abandoned: 0, saleCandidates: 1 },
            "102": { filterId: "102", dials: 91000, humanConnects: 3300, machineAmd: 72000, abandoned: 12, saleCandidates: 2 }
        },
        period: "today",
        periodLabel: "Today (ET)"
    });
    assert.equal(res.status, "FOUND");
    assert.equal(res.dedicatedFiltersCount, 1);
    assert.equal(res.sharedFiltersCount, 1);
    assert.equal(res.selected.campaignName, "TS FRESH");
    const f101 = res.filters.find(f => f.filterId === "101");
    const f102 = res.filters.find(f => f.filterId === "102");
    const f103 = res.filters.find(f => f.filterId === "103");
    assert.equal(f101.filterOwnership, "DEDICATED");
    assert.equal(f102.filterOwnership, "SHARED");
    assert.equal(f102.filterTagsCount, 3);
    assert.equal(f103.relationship, "EXCLUDED");
    // Shared filter MUST NOT leak into list-safe primary totals!
    assert.equal(res.totals.dials, null, "Mixed dedicated+shared must keep list-safe totals null");
    assert.equal(res.totals.totalRowScope, "MIXED-DEDICATED+SHARED (NON-ADDITIVE)");
    // Dedicated-only totals preserved accurately
    assert.equal(res.dedicatedTotals.dials, 3000);
    assert.equal(res.dedicatedTotals.humanConnects, 90);
    assert.equal(res.dedicatedTotals.connectRate, 3);
    // Verified totals reflect ONLY FILTER-VERIFIED (never EXCLUDED #103!)
    assert.equal(res.verifiedTotals.dials, 94000);
    assert.equal(res.verifiedTotals.humanConnects, 3390);
    assert.equal(res.verifiedTotals.connectRate, 3.61, "Aggregate rate must use sum(human)/sum(dials)");
});

test("Master LI: Multiple DEDICATED filters aggregate from numerators/denominators (never avg %)", () => {
    const li = loadListIntelApi();
    const res = li.resolveListSearch("777", {
        tags: [{ id: "777", name: "Beta List", contact_count: 1000 }],
        liveFilters: [
            { id: "201", name: "Beta A", filter_tags: [777] },
            { id: "202", name: "Beta B", filter_tags: [777] }
        ],
        filterCallMetricsById: {
            "201": { filterId: "201", dials: 100, humanConnects: 10, machineAmd: 80, abandoned: 0, saleCandidates: 1 },
            "202": { filterId: "202", dials: 20, humanConnects: 0, machineAmd: 18, abandoned: 0, saleCandidates: 0 }
        }
    });
    assert.equal(res.totals.totalRowScope, "DEDICATED-LIST-ONLY");
    assert.equal(res.totals.dials, 120);
    assert.equal(res.totals.humanConnects, 10);
    assert.equal(res.totals.connectRate, 8.33, "10/120 = 8.33%, NOT avg(10%, 0%) = 5.0%");
    assert.equal(res.totals.saleCandidatesApi, 1);
});

test("Master LI: Contact conservation, provenance metadata, genuine zero vs UNAVAILABLE, and all 6 CSVs", () => {
    const li = loadListIntelApi();
    const inv = {
        tagId: "9001", totalContacts: 58427, readyTrue: 33825, readyFalse: 24602,
        dncTrue: 546, dncFalse: 57881, fdncTrue: 30766, fdncFalse: 27661,
        baseEligiblePreTzSuppress: 16132, neverDialed: 615, attemptedContacts: 57812,
        neverHumanConnected: 53487, everHumanContacts: 4940,
        saleDispContacts: 7, saleDispositionId: "4960",
        readyConserved: true, dncConserved: true, fdncConserved: true,
        source: "/api/contacts/?tags__id=9001", errors: []
    };
    const res = li.resolveListSearch("9001", {
        tags: [{ id: "9001", name: 'List "Quoted", Inc.', contact_count: 58427 }],
        liveFilters: [{ id: "101", name: "Ded 101", filter_tags: [9001], count: 0, ignore_time_zone_count: 10 }],
        filterCallMetricsById: { "101": { filterId: "101", dials: 0, humanConnects: 0, machineAmd: 0, abandoned: 0, saleCandidates: 0 } },
        listContactInventory: inv,
        period: "yesterday",
        periodLabel: "Yesterday (ET)"
    });
    res.searchMeta = { liveFiltersReturned: 10, liveFiltersTotal: 10, liveFiltersComplete: true, liveFiltersDetailMissing: false };
    assert.equal(res.totals.dials, 0, "Genuine complete 0 must remain 0");
    assert.equal(res.totals.connectRate, null, "Divide-by-zero rate must be null (UNAVAILABLE)");
    assert.equal(res.metrics.pitches.value, null);
    assert.equal(res.metrics.verifiedSales.value, null);
    assert.equal(res.metrics.callableBaseEligible.value, 16132);
    assert.equal(res.metrics.listInventory.completeness, "COMPLETE");
    assert.equal(res.reportingPeriodLabel, "Yesterday (ET)");

    for (const mode of ["summary", "filters", "calls", "sales", "inventory", "complete"]) {
        const csv = li.exportListReportToCsvText(res, mode);
        assert.ok(csv.includes('""Quoted""'), `RFC 4180 quote escaping required in ${mode} CSV`);
        assert.ok(!csv.includes("NaN") && !csv.includes("undefined"), `No NaN/undefined in ${mode} CSV`);
        if (mode !== "inventory") assert.ok(csv.includes("Yesterday (ET)"), `Period must appear in ${mode} CSV`);
    }
    assert.ok(li.exportListReportToCsvText(res, "inventory").includes('"EXACT"'));
    assert.ok(li.exportListReportToCsvText(res, "summary").includes('"16132"'));
});

test("Master LI: content.js queryListIntelligenceReadOnly real-function VM test (period windows, tags__id, 429/500 never -> 0)", async () => {
    const requested = [];
    const ct = loadQueryHelper(async (url) => {
        requested.push(url);
        if (url.includes("/api/tags/9001/")) return { id: 9001, name: "Alpha", contact_count: 100 };
        if (url.includes("/api/tagperformance/")) return { "report meta data": { time_zone: "US/Pacific", time_stamp: "2026-12-23T13:30:00-08:00" }, records: [{ "Tag Id": 9001, Calls: 105, "Calls Outbound": 100, "Calls Outbound Human": 10, "Calls Outbound Agent Connect": 12, "Calls Outbound Machine": 70, "Calls Outbound Noanswer": 15, "Calls Inbound": 5, "Calls Inbound Human": 2, "Calls Over 5Min": 3, "Connection Rate": 12.0, Goals: 0, "Call Dispo:Sale": 0 }] };
        if (url.includes("/api/livefilters/")) return { count: 1, next: null, results: [{ id: 101, name: "Ded", filter_tags: [9001], count: 10 }] };
        if (url.includes("/api/calldispositions/")) return { count: 2, results: [{ id: 4960, name: "SALE" }, { id: 5228, name: "No Pitch No Price" }] };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("do_not_contact=true")) {
            const e = new Error("HTTP 429"); e.httpStatus = 429; throw e;
        }
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("ready=true") && url.includes("all_phone_numbers_fdnc=false")) return { count: 40 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("ready=true")) return { count: 60 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("ready=false")) return { count: 40 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("calls_outbound=0")) return { count: 20 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("calls_outbound_human=0")) return { count: 90 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("call_disposition_id=4960")) return { count: 2 };
        if (url.includes("/api/contacts/?tags__id=9001")) return { count: 100 };
        if (url.includes("/api/calls/?live_filter_id=101") && url.includes("system_disposition=Answered+Human+Agentconnect")) return { count: 5 };
        if (url.includes("/api/calls/?live_filter_id=101") && url.includes("system_disposition=")) return { count: 15 };
        if (url.includes("/api/calls/?live_filter_id=101") && url.includes("call_disposition_id=4960")) return { count: 1 };
        if (url.includes("/api/calls/?live_filter_id=101")) return { count: 50 };
        throw new Error("Unexpected URL: " + url);
    });

    // Verify all 4 ET period windows generate valid bounds
    for (const p of ["today", "yesterday", "7d", "30d"]) {
        const w = ct.buildListPeriodWindow(p);
        assert.equal(w.timezone, "America/New_York");
        assert.ok(w.queryParams.includes("start__"));
    }

    const pack = await ct.queryListIntelligenceReadOnly("9001", { period: "7d" });
    assert.equal(pack.listContactInventory.totalContacts, 100);
    assert.equal(pack.listContactInventory.readyConserved, true);
    assert.equal(pack.listContactInventory.dncTrue, null, "HTTP 429 must return null, NEVER 0");
    assert.equal(pack.listContactInventory.baseEligiblePreTzSuppress, null, "Batch 2 must short-circuit to null after HTTP 429 in Batch 1");
    assert.ok(pack.listContactInventory.errors.some(e => e.includes("429")));
    assert.equal(pack.tagPerformance.status, "COMPLETE");
    assert.equal(pack.tagPerformance.record["Calls Over 5Min"], 3);
    assert.equal(pack.filterCallMetricsById["101"].dials, 50);
    assert.equal(pack.filterCallMetricsById["101"].humanConnects, 5);
    assert.equal(pack.filterCallMetricsById["101"].saleCandidates, 1);
    assert.ok(requested.some(u => u.includes("/api/calls/?live_filter_id=101") && u.includes("start__gte=")), "7d period must pass start__gte");
    assert.ok(requested.some(u => u.includes("/api/tagperformance/") && u.includes("range=custom") && u.includes("range_start=") && u.includes("range_end=")), "tagperformance must use custom ET bounds aligned with /api/calls/");
    assert.equal(pack.tagPerformance.requestedTimezone, "America/New_York");

    // Clean run (no 429) populates all derived contact inventory + HTTP 202 async tagperformance polling
    let asyncPolled = 0;
    const ctClean = loadQueryHelper(async (url) => {
        if (url.includes("/api/tags/9001/")) return { id: 9001, name: "Alpha", contact_count: 100 };
        if (url.includes("/api/tagperformance/")) return { task_uuid: "async-uuid-123" };
        if (url.includes("/api/getasyncdata/") && url.includes("async-uuid-123")) {
            asyncPolled++;
            return asyncPolled < 2 ? { status: "PENDING" } : { "report meta data": { time_zone: "US/Pacific" }, records: [{ "Tag Id": 9001, Calls: 40, "Calls Outbound": 40, "Calls Outbound Human": 4, "Calls Outbound Agent Connect": 4, "Calls Over 5Min": 1, Goals: 0, "Call Dispo:Sale": 0 }] };
        }
        if (url.includes("/api/livefilters/")) return { count: 1, next: null, results: [{ id: 101, name: "Ded", filter_tags: [9001], count: 10 }] };
        if (url.includes("/api/calldispositions/")) return { count: 1, results: [{ id: 4960, name: "SALE" }] };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("all_phone_numbers_fdnc=false") && url.includes("ready=true")) return { count: 40 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("ready=true")) return { count: 60 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("ready=false")) return { count: 40 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("calls_outbound=0")) return { count: 20 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("calls_outbound_human=0")) return { count: 90 };
        if (url.includes("/api/contacts/?tags__id=9001") && url.includes("call_disposition_id=4960")) return { count: 2 };
        if (url.includes("/api/contacts/?tags__id=9001")) return { count: 100 };
        return { count: 10 };
    });
    const cleanPack = await ctClean.queryListIntelligenceReadOnly("9001", { period: "today" });
    assert.equal(cleanPack.listContactInventory.baseEligiblePreTzSuppress, 40);
    assert.equal(cleanPack.listContactInventory.attemptedContacts, 80);
    assert.equal(cleanPack.listContactInventory.everHumanContacts, 10);
    assert.equal(cleanPack.listContactInventory.saleDispContacts, 2);
    assert.equal(cleanPack.tagPerformance.status, "COMPLETE");
    assert.equal(cleanPack.tagPerformance.record["Calls Over 5Min"], 1);
    assert.equal(asyncPolled, 2);
});

test("Master LI: Locked Pitch Duration Rule (>300s strict boundaries & unit separation)", () => {
    const li = loadListIntelApi();
    assert.equal(li.classifyCallPitch({ billsec: 299, duration: 315 }).isPitch, false, "299s talk must NOT count as pitch");
    assert.equal(li.classifyCallPitch({ billsec: 300, duration: 320 }).isPitch, false, "Exactly 300s talk must NOT count as pitch");
    assert.equal(li.classifyCallPitch({ billsec: 301, duration: 315 }).isPitch, true, "301s (5m1s) talk MUST count as pitch");
    assert.equal(li.classifyCallPitch({ billsec: 650, duration: 670 }).isPitch, true, ">10m talk MUST count as pitch");
    assert.equal(li.classifyCallPitch({ duration: 301 }, { durationField: "duration" }).isPitch, true, "301s total duration counts when duration mode explicitly chosen");
    assert.equal(li.classifyCallPitch({ duration: 300 }, { durationField: "duration" }).isPitch, false, "Exactly 300s total duration must NOT count");
    const miss = li.classifyCallPitch({ id: 1, billsec: null, duration: 400 });
    assert.equal(miss.isPitch, null, "Missing billsec must return null without fallback unless explicitly allowed");
    assert.equal(miss.status, "MISSING_DURATION");
    const neg = li.classifyCallPitch({ id: 2, billsec: -5 });
    assert.equal(neg.isPitch, null);
    const nanCase = li.classifyCallPitch({ id: 3, billsec: "invalid" });
    assert.equal(nanCase.isPitch, null);
});

test("Master LI: Attributed Calls UUID Deduplication & Strict Attribution", () => {
    const li = loadListIntelApi();
    const agg = li.aggregateAttributedCallsForList([
        { id: 1, uuid: "u-1", billsec: 305, system_disposition: "Answered Human Agentconnect", tag_id: "9001" },
        { id: 1, uuid: "u-1", billsec: 305, system_disposition: "Answered Human Agentconnect", tag_id: "9001" },
        { id: 2, uuid: "u-2", billsec: 300, system_disposition: "Answered Human Agentconnect", tag_id: "9001" },
        { id: 3, uuid: "u-3", billsec: 45, system_disposition: "Answered Human Agentconnect", tag_id: "9001" },
        { id: 4, uuid: "u-4", billsec: 12, system_disposition: "Answered Machine", tag_id: "9001" },
        { id: 5, uuid: "u-5", billsec: 400, system_disposition: "Answered Human Agentconnect", tag_id: "9999" }
    ], { tagId: "9001", requireExplicitAttribution: true });
    assert.equal(agg.duplicatesDropped, 1);
    assert.equal(agg.unattributedSkipped, 1, "Other tag's >5m call must NOT leak into list 9001");
    assert.equal(agg.dials, 4);
    assert.equal(agg.humanConnects, 3);
    assert.equal(agg.pitches, 1);
    assert.equal(agg.pitchRate, 33.33);
    assert.equal(agg.completeness, "COMPLETE");

    // Partial/missing duration sets verified pitches to null (never guesses)
    const aggPartial = li.aggregateAttributedCallsForList([
        { id: 10, uuid: "u-10", billsec: 350, system_disposition: "Answered Human Agentconnect" },
        { id: 11, uuid: "u-11", billsec: null, system_disposition: "Answered Human Agentconnect" }
    ]);
    assert.equal(aggPartial.completeness, "PARTIAL");
    assert.equal(aggPartial.pitches, null);
    assert.equal(aggPartial.pitchesObserved, 1);
});

test("Master LI: Native TagPerformance Integration, Human vs Agent Connect (299 vs 313 / 304 vs 318), TZ & CSV Parity", () => {
    const li = loadListIntelApi();
    const res = li.resolveListSearch("9001", {
        tags: [{ id: "9001", name: "Ops5 List", contact_count: 58427 }],
        liveFilters: [{ id: "501", name: "Main Shared Filter", filter_tags: [9001, 9002] }],
        tagPerformance: {
            tagId: "9001",
            range: "today",
            status: "COMPLETE",
            timeZone: "US/Pacific",
            source: "/api/tagperformance/?tag_ids__in=9001&range=today",
            record: {
                "Tag Id": 9001,
                "Calls": 10077,
                "Calls Outbound": 10004,
                "Calls Outbound Human": 304,
                "Calls Outbound Agent Connect": 318,
                "Calls Outbound Machine": 8320,
                "Calls Outbound Noanswer": 895,
                "Calls Inbound": 73,
                "Calls Inbound Human": 50,
                "Calls Over 5Min": 16,
                "Connection Rate": 3.18,
                "Goals": 0,
                "Call Dispo:Sale": 0
            }
        },
        listContactInventory: {
            tagId: "9001", totalContacts: 58427, readyTrue: 33825, readyFalse: 24602,
            dncTrue: 546, dncFalse: 57881, fdncTrue: 30766, fdncFalse: 27661,
            baseEligiblePreTzSuppress: 16132, neverDialed: 615, attemptedContacts: 57812,
            neverHumanConnected: 53487, everHumanContacts: 4940,
            saleDispContacts: 7, readyConserved: true, dncConserved: true, fdncConserved: true,
            source: "/api/contacts/?tags__id=9001", errors: []
        },
        period: "today",
        periodLabel: "Today (ET)"
    });

    assert.equal(res.status, "FOUND");
    assert.equal(res.metrics.dials.value, 10004);
    assert.equal(res.metrics.humanConnects.value, 304);
    assert.equal(res.metrics.humanAgentConnects.value, 318);
    assert.equal(res.nativeTagPerformance.connectDeltaAgentMinusHuman, 14, "Reconciles 318 Agent Connect vs 304 Human");
    assert.equal(res.metrics.pitches.value, 16);
    assert.equal(res.metrics.pitchRate.value, 4.52, "16 / (304 + 50) * 100 = 4.52%");
    assert.equal(res.metrics.callDispoSaleToday.value, 0);
    assert.equal(res.metrics.saleDispContactsCurrent.value, 7);
    assert.ok(res.reconciliationSummary.timeZoneDifferenceNote.includes("US/Pacific"));
    // Shared filter call table remains UNAVAILABLE for shared pool rather than mixing
    assert.equal(res.totals.totalRowScope, "SHARED-FILTER (NOT LIST-ONLY)");
    assert.equal(res.totals.dials, null);

    // UI/CSV 1:1 parity across summary, calls, sales, complete
    const sumCsv = li.exportListReportToCsvText(res, "summary");
    const callsCsv = li.exportListReportToCsvText(res, "calls");
    const salesCsv = li.exportListReportToCsvText(res, "sales");
    const completeCsv = li.exportListReportToCsvText(res, "complete");
    assert.ok(sumCsv.includes('"10004"') && sumCsv.includes('"16"') && sumCsv.includes('"4.52"'));
    assert.ok(callsCsv.includes('"LIST-NATIVE (TagPerformance)"') && callsCsv.includes('"318"'));
    assert.ok(salesCsv.includes('"LIST-NATIVE (TagPerformance)"') && salesCsv.includes('"7"'));
    assert.ok(completeCsv.includes('"US/Pacific"') && completeCsv.includes('"16"'));
});

test("Master LI: 401/403/timeout on tagperformance & livefilters incomplete never return 0 or fake complete", async () => {
    const li = loadListIntelApi();
    const ctErr = loadQueryHelper(async (url) => {
        if (url.includes("/api/tags/9001/")) return { id: 9001, name: "ErrList", contact_count: 500 };
        if (url.includes("/api/tagperformance/")) {
            const e = new Error("HTTP 403"); e.httpStatus = 403; throw e;
        }
        if (url.includes("/api/livefilters/")) return { count: 10, next: null, results: [{ id: 1, name: "F1" }] }; // omitted filter_tags
        if (url.includes("/api/calldispositions/")) return { count: 0, results: [] };
        return { count: 500 };
    });
    const pack = await ctErr.queryListIntelligenceReadOnly("9001", { period: "today" });
    assert.equal(pack.tagPerformance.status, "ERROR");
    assert.equal(pack.tagPerformance.record, null);
    assert.equal(pack.meta.liveFiltersDetailMissing, true);

    const res = li.resolveListSearch("9001", {
        tags: pack.tags,
        liveFilters: pack.liveFilters,
        tagPerformance: pack.tagPerformance,
        period: "today"
    });
    assert.equal(res.status, "FOUND");
    assert.equal(res.metrics.dials.value, null, "403 tagperformance must keep dials null, NEVER 0");
    assert.equal(res.metrics.pitches.value, null, "403 tagperformance must keep pitches null, NEVER 0");
    assert.equal(res.metrics.verifiedSales.value, null);
});

test("Master LI: NOT_FOUND, EMPTY, AMBIGUOUS, SUGGESTIONS & Verified/Held/NE Filter Sales Ledger", () => {
    const li = loadListIntelApi();
    assert.equal(li.resolveListSearch("", {}).status, "EMPTY");
    assert.equal(li.resolveListSearch("does-not-exist-999999", { tags: [] }).status, "NOT_FOUND");
    const sug = li.resolveListSearch("Camp", {
        tags: [{ id: "1", name: "Camp A" }, { id: "2", name: "Camp B" }]
    });
    assert.equal(sug.status, "SUGGESTIONS");
    assert.equal(sug.matches.length, 2);

    const amb = li.resolveListSearch("Exact Dup", {
        tags: [{ id: "1", name: "Exact Dup", campaign_id: "10" }, { id: "2", name: "Exact Dup", campaign_id: "20" }]
    });
    assert.equal(amb.status, "AMBIGUOUS");

    const verRes = li.resolveListSearch("10", {
        tags: [{ id: "10", name: "Verified Sales Filter List", contact_count: 200 }],
        liveFilters: [{ id: "55", name: "Ded 55", filter_tags: [10], dials: 1000, human_connects: 50, verified_sales: 3, held_sales: 1, not_eligible: 2, pitches: 12 }],
        period: "today"
    });
    assert.equal(verRes.totals.verifiedSales, 3);
    assert.equal(verRes.totals.heldSales, 1);
    assert.equal(verRes.totals.notEligible, 2);
    assert.equal(verRes.totals.totalSalesCandidates, 6);
    assert.equal(verRes.totals.salesConversion, 6);
    assert.equal(verRes.totals.salesPer1000Dials, 3);
});

test("Master LI: content.js LFT compactApiCallRecord + summarizeCompactCallCache (>300s pitches complete vs partial)", () => {
    const src = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(src.includes("pitchesOver300Billsec"), "Must expose pitchesOver300Billsec");
    assert.ok(src.includes("pitchesOver300Dur"), "Must expose pitchesOver300Dur");
    const cStart = src.indexOf("function compactApiCallRecord(c)");
    const cEnd = src.indexOf("function publishLftMemoryCohort(");
    assert.ok(cStart > 0 && cEnd > cStart);
    const slice = src.slice(cStart, cEnd);
    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map,
        classifyLftCallOutcome: (c) => ({ cat: c.sys || "M", isTerminal: true, rawDisp: "" })
    };
    vm.runInNewContext(slice, sandbox);

    const callsMap = new Map();
    const rows = [
        { id: 1, uuid: "a1", sys: "H", billsec: 299, duration: 315 }, // <=300s talk -> NOT pitch
        { id: 2, uuid: "a2", sys: "H", billsec: 300, duration: 320 }, // 300s talk -> NOT pitch
        { id: 3, uuid: "a3", sys: "H", billsec: 301, duration: 325 }, // 301s talk -> PITCH
        { id: 4, uuid: "a4", sys: "H", billsec: 610, duration: 630 }, // >10m -> PITCH
        { id: 5, uuid: "a4", sys: "H", billsec: 610, duration: 630 }  // dup UUID -> must not double count!
    ];
    rows.forEach(r => {
        const comp = sandbox.compactApiCallRecord(r);
        callsMap.set(comp.id, comp);
    });
    const fullSum = sandbox.summarizeCompactCallCache({ callsById: callsMap, complete: true, partial: false }, 5, 4, 0, 0);
    assert.equal(fullSum.pitchesOver300Billsec, 2, "Only strictly >300s unique UUID calls (301s & 610s) count as talk pitches");
    assert.equal(fullSum.pitchesOver300Dur, 4, "Total duration >300s tracks separately (299/315, 300/320, 301/325, 610/630)");

    const partSum = sandbox.summarizeCompactCallCache({ callsById: callsMap, complete: false, partial: true }, 100, 4, 0, 0);
    assert.equal(partSum.pitchesOver300Billsec, null, "Incomplete pagination must NOT emit verified pitches");
    assert.equal(partSum.pitchesOver300BillsecObserved, 2);
});

test("Master LI: Clear reset, rapid sequential search race protection & period switch wiring in dashboard.js", () => {
    const dash = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dash.includes("if (state.listSearchSeq !== seq) return;"), "Rapid sequential searches must cancel stale in-flight renders");
    assert.ok(dash.includes('if (act === "clear")') && dash.includes('state.listIntelStatus = "IDLE"'), "Clear action must reset listIntelStatus to IDLE");
    assert.ok(dash.includes("tagPerformance") && dash.includes("NATIVE CALLTOOLS TAG PERFORMANCE"), "UI must render Native TagPerformance breakdown");
    assert.ok(dash.includes("CT_EAST3_list_"), "All 6 List Intelligence CSV download hooks must use CT_EAST3_list_<mode>.csv");
});

test("Master LI: Dashboard & src static guards (zero fetch(), zero hardcoded 6517, Slot 06 Pitches wired, period change wired)", () => {
    const dash = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const intel = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const content = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.equal(/\bfetch\s*\(/.test(dash), false, "src/dashboard.js must never call fetch()");
    assert.ok(dash.includes('06 · Pitches (>5 min)'), "Executive strip Slot 06 must use duration-based pitch title");
    assert.ok(dash.includes('document.addEventListener("change"'), "listIntelPeriod change listener must be bound on document");
    assert.ok(dash.includes('document.addEventListener("click"'), "Search/Clear/CSV handlers must be bound on document");
    assert.ok(content.includes('pitchesOver300Billsec') && content.includes('readOnlyTagPerformanceGet'), "content.js must integrate tagperformance and duration >300 tracking");
    assert.ok(dash.includes('EXECUTIVE SCOPE: LIST #') && dash.includes('EXECUTIVE SCOPE: LIVE FILTER #'), "dashboard.js executive strip must isolate List vs Filter-Wide scope explicitly");
    for (const src of [dash, intel, content]) {
        assert.equal(/6517|64726122104/.test(src), false, "No hardcoded reference list ID/name allowed in src/");
    }
});

test("Master LI: ET timezone alignment, Outbound & Inventory conservation equations, and CSV parity", () => {
    const li = loadListIntelApi();
    const res = li.resolveListSearch("9001", {
        tags: [{ id: "9001", name: "Aligned ET List", contact_count: 58427 }],
        liveFilters: [{ id: "501", name: "Shared Pool", filter_tags: [9001, 9002], count: 47139, ignore_time_zone_count: 57759 }],
        tagPerformance: {
            tagId: "9001",
            range: "custom",
            periodKey: "today",
            requestedTimezone: "America/New_York",
            windowStartIso: "2026-12-23T05:00:00.000Z",
            windowEndIso: "2026-12-24T04:59:59.999Z",
            status: "COMPLETE",
            timeZone: "UTC",
            source: "/api/tagperformance/?tag_ids__in=9001&range=custom&et_custom=1",
            record: {
                "Tag Id": 9001,
                "Calls": 10086,
                "Calls Outbound": 10011,
                "Calls Outbound Human": 304,
                "Calls Outbound Agent Connect": 318,
                "Calls Outbound Machine": 8326,
                "Calls Outbound Noanswer": 896,
                "Calls Inbound": 75,
                "Calls Inbound Human": 52,
                "Calls Over 5Min": 16,
                "Connection Rate": 3.18,
                "Goals": 0,
                "Call Dispo:Sale": 0
            }
        },
        listContactInventory: {
            tagId: "9001", totalContacts: 58427, readyTrue: 33117, readyFalse: 25310,
            dncTrue: 546, dncFalse: 57881, fdncTrue: 30766, fdncFalse: 27661,
            baseEligiblePreTzSuppress: 15813, neverDialed: 570, attemptedContacts: 57857,
            neverHumanConnected: 53469, everHumanContacts: 4958,
            saleDispContacts: 7, readyConserved: true, dncConserved: true, fdncConserved: true,
            source: "/api/contacts/?tags__id=9001", errors: []
        },
        period: "today",
        periodLabel: "Today (ET)",
        periodWindow: { key: "today", label: "Today (ET)", timezone: "America/New_York" }
    });

    assert.equal(res.reconciliationSummary.timeZoneAligned, true, "ET custom bounds must align Native TagPerf to America/New_York");
    assert.equal(res.nativeTagPerformance.timeZone, "America/New_York");
    assert.equal(res.reconciliationSummary.outboundDialsAccounted.callsTotalEqualsOutPlusIn, true, "10011 + 75 === 10086");
    assert.equal(res.reconciliationSummary.outboundDialsAccounted.callsOutboundOtherNonAdditive, 485, "Remaining non-Human/AMD/NoAns outbound = 10011 - (304+8326+896)");
    assert.equal(res.reconciliationSummary.contactInventoryReconciliation.readyConservedExact, true);
    assert.ok(res.reconciliationSummary.contactInventoryReconciliation.explanation.includes("58427"));
    // Verify unified America/New_York TZ in CSVs
    const callsCsv = li.exportListReportToCsvText(res, "calls");
    const sumCsv = li.exportListReportToCsvText(res, "summary");
    assert.ok(callsCsv.includes('"America/New_York"') && !callsCsv.includes('"US/Pacific"'), "ET-aligned TagPerf must label America/New_York in calls CSV");
    assert.ok(sumCsv.includes('"10011"') && sumCsv.includes('"15813"') && sumCsv.includes('"16"'));
});

test("Master LI: SHARED multi-tag filters skip slow uncached /api/calls/ while DEDICATED filters complete cleanly", async () => {
    const requestedCalls = [];
    const ct = loadQueryHelper(async (url) => {
        if (url.includes("/api/tags/9001/")) return { id: 9001, name: "Alpha", contact_count: 100 };
        if (url.includes("/api/livefilters/")) {
            return {
                count: 2, next: null,
                results: [
                    { id: 101, name: "Ded 101", filter_tags: [9001], count: 10 },
                    { id: 5817, name: "Shared 45", filter_tags: [9001, 9002, 9003], count: 5000 }
                ]
            };
        }
        if (url.includes("/api/calldispositions/")) return { count: 0, results: [] };
        if (url.includes("/api/calls/")) { requestedCalls.push(url); return { count: 25 }; }
        return { count: 10 };
    });
    const pack = await ct.queryListIntelligenceReadOnly("9001", { period: "yesterday", phase: "calls" });
    assert.ok(requestedCalls.some(u => u.includes("live_filter_id=101")), "DEDICATED filter must query /api/calls/");
    assert.equal(requestedCalls.some(u => u.includes("live_filter_id=5817")), false, "SHARED multi-tag filter must skip slow uncached /api/calls/");
    assert.equal(pack.filterCallMetricsById["101"].dials, 25);
    assert.equal(pack.filterCallMetricsById["5817"].dials, null);
});

test("Master LI: 3-phase List search reuses /api/livefilters/ and /api/tags/ TTL caches without duplicate fetches (forceRefresh bypasses)", async () => {
    let lfHits = 0;
    let tagHits = 0;
    let dispHits = 0;
    const ct = loadQueryHelper(async (url) => {
        if (url.includes("/api/tags/9001/")) { tagHits++; return { id: 9001, name: "Alpha Cache", contact_count: 100 }; }
        if (url.includes("/api/livefilters/")) {
            lfHits++;
            return { count: 1, next: null, results: [{ id: 101, name: "Ded 101", filter_tags: [9001], count: 10 }] };
        }
        if (url.includes("/api/calldispositions/")) { dispHits++; return { count: 1, results: [{ id: 11, name: "Sale" }] }; }
        if (url.includes("/api/tagperformance/")) return { records: [] };
        return { count: 10 };
    });
    // Phase 1 -> Phase 2 -> Phase 3 must hit /api/livefilters/, /api/tags/9001/, and /api/calldispositions/ ONLY ONCE
    await ct.queryListIntelligenceReadOnly("9001", { period: "yesterday", skipDeepMetrics: true });
    await ct.queryListIntelligenceReadOnly("9001", { period: "yesterday", phase: "contacts" });
    await ct.queryListIntelligenceReadOnly("9001", { period: "yesterday", phase: "calls" });
    assert.equal(lfHits, 1, "Phase 1->2->3 must reuse cachedListLfPack within 45s TTL");
    assert.equal(tagHits, 1, "Phase 1->2->3 must reuse _cachedListTagQueryMap within 30s TTL");
    assert.equal(dispHits, 1, "Dispositions metadata must be fetched once");

    // forceRefresh: true must bypass both caches cleanly
    await ct.queryListIntelligenceReadOnly("9001", { period: "yesterday", skipDeepMetrics: true, forceRefresh: true });
    assert.equal(lfHits, 2, "forceRefresh must bypass _cachedListLfPack");
    assert.equal(tagHits, 2, "forceRefresh must bypass _cachedListTagQueryMap");
});

test("Master LI: 10-slot Executive Strip slots 01..10, expandable provenance <details>, and setHtmlIfChanged DOM skip", () => {
    const dash = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const css = fs.readFileSync(path.join(ROOT, "src", "dashboard.css"), "utf8");
    for (const slotLabel of [
        "01 · List Inventory", "02 · Callable Leads", "03 · Dials Today", "04 · Human Connects",
        "05 · Connection Rate", "06 · Pitches (>5 min)", "07 · Verified Sales",
        "08 · Sales Candidates", "09 · Sales Conversion", "10 · Sales per 1K Dials"
    ]) {
        assert.ok(dash.includes(slotLabel), "Missing mandated executive strip slot: " + slotLabel);
    }
    assert.ok(dash.includes('<details class="ct-provenance-details">'), "List Intelligence provenance must use collapsible <details>");
    assert.ok(css.includes(".ct-provenance-details"), "dashboard.css must style .ct-provenance-details");

    // Execute setHtmlIfChanged directly from src/dashboard.js in VM to prove DOM write skipping
    const fnStart = dash.indexOf("function setHtmlIfChanged(el, nextHtml)");
    const fnEnd = dash.indexOf("\n    function readCachedLocalJson", fnStart);
    assert.ok(fnStart !== -1 && fnEnd > fnStart, "setHtmlIfChanged must exist in src/dashboard.js");
    const fnSrc = dash.slice(fnStart, fnEnd);
    let innerWrites = 0;
    const fakeEl = {
        _h: "",
        get innerHTML() { return this._h; },
        set innerHTML(v) { innerWrites++; this._h = v; }
    };
    const sandbox = { window: { __CT_EAST3_PERF__: { renderCount: 0, totalRenderMs: 0, maxRenderMs: 0 } }, String };
    vm.runInNewContext(fnSrc + "; this.setHtmlIfChanged = setHtmlIfChanged;", sandbox);
    assert.equal(sandbox.setHtmlIfChanged(fakeEl, "<div>A</div>"), true);
    assert.equal(sandbox.setHtmlIfChanged(fakeEl, "<div>A</div>"), false, "Identical HTML must skip DOM setter");
    assert.equal(sandbox.setHtmlIfChanged(fakeEl, "<div>B</div>"), true);
    assert.equal(innerWrites, 2, "Only distinct HTML writes may hit el.innerHTML");
    assert.equal(sandbox.window.__CT_EAST3_PERF__.htmlWritesSkipped, 1);
    assert.equal(sandbox.window.__CT_EAST3_PERF__.htmlWritesExecuted, 2);
});

test("Master LI: Autocomplete rankListSuggestions handles exact ID, exact name, partial name/ID, duplicates, case-insensitivity, and shared/dedicated ownership", () => {
    const intelSrc = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, setTimeout, clearTimeout
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(intelSrc, sandbox);
    const li = (sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence).ListIntelligence;
    assert.equal(typeof li.rankListSuggestions, "function", "rankListSuggestions must be exported");

    const tags = [
        { id: "6517", name: "64726122104.LDNI 58.5k 10MIN+ ULTIMATE OPS5.DIALER ONLY", contact_count: 58427, campaign_id: "2680" },
        { id: "65170", name: "6517 Prefix Secondary List", contact_count: 1200, campaign_id: "2680" },
        { id: "7001", name: "Duplicate List Name", contact_count: 900, campaign_id: "1" },
        { id: "7002", name: "Duplicate List Name", contact_count: 1500, campaign_id: "2" },
        { id: "8888", name: "LDNI Archive Pool", contact_count: null }
    ];
    const liveFilters = [
        { id: "5817", name: "TS 12/14 MAIN", campaign_id: "2680", filter_tags: [6517, 6518, 6519] },
        { id: "6437", name: "TS 12/24 LDNI ONLY", campaign_id: "2680", filter_tags: [6517] }
    ];
    const campaigns = [{ id: "2680", name: "TS FRESH" }, { id: "1", name: "Camp One" }, { id: "2", name: "Camp Two" }];

    // Exact numeric ID ranks first above prefix ID 65170
    const byId = li.rankListSuggestions("6517", { tags, liveFilters, campaigns });
    assert.equal(byId.suggestions[0].id, "6517");
    assert.equal(byId.suggestions[0].matchType, "EXACT_ID");
    assert.equal(byId.suggestions[0].dedicatedCount, 1);
    assert.equal(byId.suggestions[0].sharedCount, 1);
    assert.equal(byId.suggestions[0].campaignName, "TS FRESH");
    assert.equal(byId.suggestions[1].id, "65170");

    // Case-insensitive partial name query ranks name-prefix match first and preserves explicit missing count label
    const byPart = li.rankListSuggestions("ldni", { tags, liveFilters, campaigns });
    assert.equal(byPart.suggestions.length, 2);
    assert.equal(byPart.suggestions[0].id, "8888");
    assert.equal(byPart.suggestions[0].populationLabel, "Source does not expose count");
    assert.equal(byPart.suggestions[1].id, "6517");
    // Word-level substring query matching larger pool ranks 6517 first above smaller pools
    const bySub = li.rankListSuggestions("58.5k", { tags, liveFilters, campaigns });
    assert.equal(bySub.suggestions[0].id, "6517");

    // Duplicate list names are both returned, sorted by contactCount desc, and flagged isDuplicateName
    const dups = li.rankListSuggestions("duplicate list name", { tags, liveFilters, campaigns });
    assert.equal(dups.suggestions.length, 2);
    assert.equal(dups.suggestions[0].id, "7002");
    assert.equal(dups.suggestions[0].isDuplicateName, true);
    assert.equal(dups.suggestions[1].isDuplicateName, true);

    // Nonexistent query returns 0 suggestions
    const none = li.rankListSuggestions("zzzz-nonexistent-list-99999", { tags, liveFilters, campaigns });
    assert.equal(none.suggestions.length, 0);
});

test("Master LI: UI combobox autocomplete, explicit semantic states, and all-16 Reports download-csv wiring exist", () => {
    const dash = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const content = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    for (const tok of [
        'role="combobox"', 'data-ref="listIntelSuggestions"', 'data-li-suggest-id',
        'function triggerListAutocomplete(', 'function renderListIntelSuggestions(', 'function closeListAutocomplete(',
        'ATTRIBUTION NOT VERIFIED', 'SOURCE DOES NOT EXPOSE THIS METRIC', 'DATA REQUEST FAILED', '0 — VERIFIED',
        'data-reports-action="download-csv"', 'function downloadAnyReportCsv('
    ]) {
        assert.ok(dash.includes(tok), "Missing repaired dashboard token: " + tok);
    }
    assert.ok(content.includes("window.CT.suggestListsReadOnly = suggestListsReadOnly"), "content.js must export suggestListsReadOnly");
    assert.equal(content.includes('attributeFilter: ["class", "style"'), false, "content.js observer must omit style churn from attributeFilter");
    assert.ok(dash.includes("NOT EXPOSED BY SOURCE") && dash.includes("ATTRIBUTION NOT VERIFIED"), "dashboard.js must expose clear semantic attribution states");
});

test("Master LI: TagPerformance LRU cache distinguishes CURRENT/CACHED/STALE, isolates periods, coalesces concurrent requests, and honors forceRefresh", async () => {
    const cSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const iSrc = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const start = cSrc.indexOf("function buildListPeriodWindow(period)");
    const end = cSrc.indexOf("let _inflightDispositionsMetaPromise = null;");
    assert.ok(start !== -1 && end > start, "TagPerf cache block must exist in src/content.js");
    const snippet = cSrc.slice(start, end);

    let tpApiHits = 0;
    let failNext = false;
    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error, Promise, URLSearchParams,
        encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
        readOnlyJsonGet: async (url) => {
            tpApiHits++;
            if (failNext) throw new Error("Simulated transient network error");
            if (url.includes("range=yesterday") || url.includes("2026-12-23")) {
                return {
                    "report meta data": { time_zone: "UTC", time_stamp: "2026-12-24T15:00:00Z" },
                    records: [{ "Tag Id": 6517, Name: "LDNI Test", Calls: 10141, "Calls Outbound": 10045, "Calls Outbound Human": 304, "Calls Outbound Agent Connect": 318, "Connection Rate": 3.17, "Calls Over 5Min": 16, "Tag Added": 5, "Tag Removed": 2, Transfers: 1 }]
                };
            }
            return {
                "report meta data": { time_zone: "US/Pacific", time_stamp: "2026-12-24T15:00:00Z" },
                records: [{ "Tag Id": 6517, Name: "LDNI Test", Calls: 116, "Calls Outbound": 112, "Calls Outbound Human": 4, "Calls Outbound Agent Connect": 3, "Connection Rate": 2.68, "Calls Over 5Min": 0, "Tag Added": 0, "Tag Removed": 0, Transfers: 0 }]
            };
        }
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(snippet + "; this.buildListPeriodWindow = buildListPeriodWindow; this.readOnlyTagPerformanceGet = readOnlyTagPerformanceGet;", sandbox);

    const pwToday = sandbox.buildListPeriodWindow("today");
    const pwYest = sandbox.buildListPeriodWindow("yesterday");

    const [r1, r2] = await Promise.all([
        sandbox.readOnlyTagPerformanceGet("6517", pwToday),
        sandbox.readOnlyTagPerformanceGet("6517", pwToday)
    ]);
    assert.equal(tpApiHits, 1, "Concurrent TagPerf requests for same period must coalesce");
    assert.equal(r1.cacheStatus, "CURRENT");
    assert.equal(r1.record["Calls Outbound"], 112);

    const r3 = await sandbox.readOnlyTagPerformanceGet("6517", pwToday);
    assert.equal(tpApiHits, 1, "Sequential read within TTL must return CACHED");
    assert.equal(r3.cacheStatus, "CACHED");

    const ry = await sandbox.readOnlyTagPerformanceGet("6517", pwYest);
    assert.equal(tpApiHits, 2, "Yesterday range must have distinct cache key from Today");
    assert.equal(ry.cacheStatus, "CURRENT");
    assert.equal(ry.record["Calls Outbound"], 10045);

    const rf = await sandbox.readOnlyTagPerformanceGet("6517", pwToday, { forceRefresh: true });
    assert.equal(tpApiHits, 3, "forceRefresh must bypass cache");
    assert.equal(rf.cacheStatus, "CURRENT");

    failNext = true;
    const rStale = await sandbox.readOnlyTagPerformanceGet("6517", pwToday, { forceRefresh: true });
    assert.equal(rStale.cacheStatus, "STALE");
    assert.equal(rStale.record["Calls Outbound"], 112);

    const iSandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, setTimeout, clearTimeout
    };
    iSandbox.globalThis = iSandbox;
    vm.runInNewContext(iSrc, iSandbox);
    const li = (iSandbox.CTDataIntelligence || iSandbox.window.CTDataIntelligence).ListIntelligence;
    const res = li.resolveListSearch("6517", {
        tags: [{ id: 6517, name: "LDNI Test", contact_count: 58427 }],
        liveFilters: [{ id: 5817, name: "TS MAIN", campaign: 2680, filter_tags: [6517, 1, 2] }],
        tagPerformance: ry,
        period: "yesterday",
        periodLabel: "Yesterday (ET)"
    });
    assert.equal(res.nativeTagPerformance.connectionRateNative, 3.17);
    assert.equal(res.nativeTagPerformance.connectionRateStrictHuman, 3.03);
    assert.equal(res.nativeTagPerformance.tagAdded, 5);
    assert.equal(res.nativeTagPerformance.tagRemoved, 2);
    assert.equal(res.metrics.salesPer1000Dials.denominator, 10045);
});

// =========================================================================
// STAGE B REGRESSION TESTS (DEF-01, DEF-02, DEF-03, DEF-06, DEF-07)
// =========================================================================
test("STAGE B DEF-01/DEF-03: safe style helper and Not Eligible / LAR Slots terminology in dashboard.js", () => {
    const dashSrc = fs.readFileSync(path.join(__dirname, "../src/dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("function setInlineStyleSafe("), "Safe style helper must exist");
    const setPropMatches = dashSrc.match(/\.style\.setProperty\(/g) || [];
    assert.equal(setPropMatches.length, 2, "Only the two branches inside setInlineStyleSafe should call .style.setProperty");
    assert.ok(!dashSrc.includes("histSales.length || 3"), "Hardcoded || 3 sales fallback must be removed");
    assert.ok(!dashSrc.includes("histHeld.length || 1"), "Hardcoded || 1 held fallback must be removed");
    assert.ok(!dashSrc.includes("historical hold #56428906"), "Hardcoded historical hold #56428906 reference must be removed");
    assert.ok(!dashSrc.includes("UNRESOLVED (LAR)"), "Legacy UNRESOLVED (LAR) string must be replaced with Not Eligible");
    assert.ok(dashSrc.includes('data-sales-cat="cat3"'), "cat3 section attribute must be preserved");
    assert.ok(dashSrc.includes("state.didReputationSummary ?"), "Reports cache signature must invalidate when DID reputation resolves");
});

test("STAGE B DEF-02: zero fabricated Nov 17 MIS baseline across missing, partial, zero, and complete ledgers", () => {
    const hSrc = fs.readFileSync(path.join(__dirname, "../src/helpers.js"), "utf8");
    const iSrc = fs.readFileSync(path.join(__dirname, "../src/intelligence.js"), "utf8");
    const store = new Map();
    const memStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };
    const sandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: memStorage, setTimeout, clearTimeout
    };
    sandbox.globalThis = sandbox;
    sandbox.CT = sandbox.window.CT;
    vm.runInNewContext(hSrc, sandbox);
    vm.runInNewContext(iSrc, sandbox);
    const { CTDataIntelligenceEngine } = sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence;
    const engine = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage: memStorage });

    // Calling ensureHistoricalMisBaseline must not seed synthetic 121172 / 2026-11-17 data
    const seeded = engine.ensureHistoricalMisBaseline();
    assert.ok(!seeded.days["2026-11-17"], "Synthetic 2026-11-17 baseline must never be injected");

    // 1. Missing baseline on 2026-12-24
    const nov18 = Date.UTC(2026, 10, 18, 18, 0, 0);
    const misMissing = engine.getMisPerformanceSummary(nov18, { stats: { dialsToday: 0, humanConnectsToday: 0, agentConnectsToday: 0, activeAgents: 0 } });
    assert.equal(misMissing.dod.dials.status, "HISTORICAL_UNAVAILABLE");
    assert.equal(misMissing.dod.dials.baseline, null);

    // 2. Partial today with zero dials and no prior day
    const dec24 = Date.UTC(2026, 11, 24, 15, 0, 0);
    engine.captureMisSnapshot({ dials: 0, connects: 0, bridges: 0, verifiedSales: 0 }, null, [], [], dec24);
    const misZero = engine.getMisPerformanceSummary(dec24, { stats: { dialsToday: 0, humanConnectsToday: 0, agentConnectsToday: 0, activeAgents: 0 } });
    assert.equal(misZero.today.dials, 0);
    assert.equal(misZero.today.connectRate, null);
    assert.equal(misZero.dod.dials.status, "HISTORICAL_UNAVAILABLE");

    // 3. Complete prior working day stored genuinely -> real baseline returned
    const dec23 = Date.UTC(2026, 11, 23, 21, 0, 0);
    engine.captureMisSnapshot({ dials: 5000, connects: 200, bridges: 180, verifiedSales: 2 }, null, [], [], dec23);
    engine.captureMisSnapshot({ dials: 6000, connects: 300, bridges: 270, verifiedSales: 3 }, null, [], [], dec24);
    const misComplete = engine.getMisPerformanceSummary(dec24, { stats: { dialsToday: 6000, humanConnectsToday: 300, agentConnectsToday: 270, activeAgents: 10 } });
    assert.equal(misComplete.dod.dials.baseline, 5000);
    assert.equal(misComplete.dod.dials.delta, 1000);

    // 4. Sales summary on empty/current ledger must not report fake 3 historical verified / 1 held
    const salesEmpty = engine.getSalesIntelligenceSummary(dec24);
    assert.equal(salesEmpty.historicalVerifiedCount, 0);
    assert.equal(salesEmpty.historicalHeldCount, 0);
    assert.equal(salesEmpty.lifetime.verifiedCount, 0);
    assert.equal(salesEmpty.historicalStatus, "HISTORICAL_UNAVAILABLE");
});

test("STAGE B DEF-06: queryDidReputationReadOnly real /api/callerids/ capability, 120s cache, honest trend limitation", async () => {
    const contentSrc = fs.readFileSync(path.join(__dirname, "../src/content.js"), "utf8");
    const sIdx = contentSrc.indexOf("    const DID_REPUTATION_CACHE_TTL_MS = 120000;");
    assert.ok(sIdx !== -1, "DID reputation helper block must exist cleanly");
    const endWindowCt = contentSrc.indexOf("    if (typeof window !== \"undefined\") {", sIdx);
    assert.ok(endWindowCt > sIdx, "DID reputation end block must exist cleanly");
    const fnBlock = contentSrc.slice(sIdx, endWindowCt);
    const reqLog = [];
    const ctx = {
        Date, Math, Number, String, Boolean, Array, Object, Set, Error, Promise,
        readOnlyJsonGet: async (url) => {
            reqLog.push(url);
            if (url.includes("?page_size=10")) {
                return { count: 100, results: [{ id: 1, negative_reputation: false }] };
            }
            if (url.includes("negative_reputation=true&page_size=5")) {
                return { count: 2, results: [{ id: 10, negative_reputation: true }, { id: 11, negative_reputation: true }] };
            }
            if (url.includes("negative_reputation=true&page_size=200")) {
                return {
                    count: 2,
                    next: null,
                    results: [
                        { id: 10, phone_number: "+15551110001", negative_reputation: true, att_flagged_on: "2026-12-20T00:00:00Z", verizon_flagged_on: null, tmobile_flagged_on: "2026-12-21T00:00:00Z", ftc_complaints_on: null, sti_verified: true, calls_today: 4 },
                        { id: 11, phone_number: "+15551110002", negative_reputation: true, att_flagged_on: null, verizon_flagged_on: "2026-12-22T00:00:00Z", tmobile_flagged_on: null, ftc_complaints_on: "2026-12-23T00:00:00Z", sti_verified: false, calls_today: 2 }
                    ]
                };
            }
            throw new Error("Unexpected URL: " + url);
        }
    };
    vm.createContext(ctx);
    vm.runInContext(fnBlock, ctx);
    const r1 = await ctx.queryDidReputationReadOnly();
    assert.equal(r1.totalDids, 100);
    assert.equal(r1.negativeReputationCount, 2);
    assert.equal(r1.negativeReputationPct, 2);
    assert.equal(r1.carrierFlags.att, 1);
    assert.equal(r1.carrierFlags.verizon, 1);
    assert.equal(r1.carrierFlags.tmobile, 1);
    assert.equal(r1.carrierFlags.ftc, 1);
    assert.equal(r1.coverageStatus, "COMPLETE");
    assert.ok(r1.sourceLimitation.includes("not multi-day historical"), "Must disclose snapshot-only limitation");
    const callsBeforeCache = reqLog.length;
    const r2 = await ctx.queryDidReputationReadOnly();
    assert.equal(r2.cacheHit, true);
    assert.equal(reqLog.length, callsBeforeCache, "120s cache must prevent duplicate GET calls");
});

test("STAGE B DEF-07: CT Guardian state checks, bounded recovery limit, and IncidentRegistry escalation", () => {
    const iSrc = fs.readFileSync(path.join(__dirname, "../src/intelligence.js"), "utf8");
    const store = new Map();
    const memStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };
    const sandbox = {
        window: { location: { origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" }, CT: {}, CT_EAST3_BUILD_ID: "test" },
        console, Date, Math, Number, String, Array, Object, Set, Map, JSON, RegExp, Intl, Error,
        localStorage: memStorage, setTimeout, clearTimeout
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(iSrc, sandbox);
    const { CTDataIntelligenceEngine, CTGuardian } = sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence;
    assert.ok(CTGuardian && CTGuardian.AUDIT_STORAGE_KEY === "ct_east3_guardian_audit_v1");

    const engine = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage: memStorage });
    const t0 = Date.UTC(2026, 11, 24, 17, 0, 0);

    // 1. Healthy state
    const healthy = engine.evaluateGuardianHealth({ host: "east-3.calltools.io" }, t0);
    assert.equal(healthy.guardianStatus, "HEALTHY");
    assert.equal(healthy.environmentLocked, true);

    // 2. Host mismatch -> CRITICAL (unrecoverable automatically)
    const wrongHost = engine.evaluateGuardianHealth({ host: "east-2.calltools.io" }, t0);
    assert.equal(wrongHost.guardianStatus, "CRITICAL");
    assert.equal(wrongHost.environmentLocked, false);

    // 3. Degraded rollup/UI -> DEGRADED & recoverable
    const uiState = { inFlight: true, startedAt: t0 - 200000 };
    const degraded = engine.evaluateGuardianHealth({ host: "east-3.calltools.io", uiState, rollupInputs: { loggedIn: 10, bucketSum: 8 } }, t0);
    assert.equal(degraded.guardianStatus, "DEGRADED");

    // 4. Bounded recovery (max 3 attempts / 10m, 4th escalates to IncidentRegistry)
    const rec1 = engine.executeGuardianRecovery("RESET_STUCK_UI_STATE", { uiState }, t0 + 1000);
    assert.equal(rec1.ok, true);
    assert.equal(uiState.inFlight, false);
    const rec2 = engine.executeGuardianRecovery("RESET_STUCK_UI_STATE", { uiState }, t0 + 2000);
    const rec3 = engine.executeGuardianRecovery("RESET_STUCK_UI_STATE", { uiState }, t0 + 3000);
    assert.equal(rec2.ok, true);
    assert.equal(rec3.ok, true);
    const rec4 = engine.executeGuardianRecovery("RESET_STUCK_UI_STATE", { uiState }, t0 + 4000);
    assert.equal(rec4.ok, false);
    assert.equal(rec4.escalated, true);
    assert.equal(rec4.outcome, "ESCALATED_RETRY_CAP_EXCEEDED");
    assert.ok(engine.incidentRegistry.active.some(i => i.guardianEscalated === true), "Escalated alert must appear in IncidentRegistry");

    const auditRaw = JSON.parse(memStorage.getItem("ct_east3_guardian_audit_v1"));
    assert.ok(Array.isArray(auditRaw.entries) && auditRaw.entries.length >= 4, "Recovery attempts and escalation must be audited");
});
