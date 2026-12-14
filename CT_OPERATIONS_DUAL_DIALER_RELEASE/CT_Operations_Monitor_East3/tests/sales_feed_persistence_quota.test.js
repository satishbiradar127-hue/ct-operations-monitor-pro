const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function createQuotaStorage(maxBytes) {
    const store = new Map();
    return {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) {
            const s = String(v);
            if (s.length > maxBytes) {
                const err = new Error("QuotaExceededError");
                err.name = "QuotaExceededError";
                throw err;
            }
            store.set(k, s);
        },
        removeItem(k) { store.delete(k); }
    };
}

function run() {
    const contentCode = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    // Verify bounded compaction & failure handling exist in content.js
    assert.ok(contentCode.includes("compactFilterTelemetryMap"), "compactFilterTelemetryMap must exist");
    assert.ok(contentCode.includes("COMPACT_TIER_2"), "Tier 2 compaction must exist");
    assert.ok(contentCode.includes("COMPACT_TIER_3_MINIMAL"), "Tier 3 minimal compaction must exist");
    assert.ok(contentCode.includes("_persistenceStatus"), "Explicit _persistenceStatus tracking must exist");

    // Extract persistSalesFeedPayload and readStoredSalesFeed behavior via sandboxed helper test
    const fnMatch = contentCode.match(/function readStoredSalesFeed\(\)[\s\S]*?\n    function readStoredContactTagsCache\(\)/);
    assert.ok(fnMatch, "Could not locate persistSalesFeedPayload block in src/content.js");
    const fnCode = fnMatch[0].replace(/\n    function readStoredContactTagsCache\(\)$/, "");

    // Scenario A: Tight localStorage quota (40 KB) with oversized recentCalls + 20 filters + canonical apiSaleCalls
    const lsTight = createQuotaStorage(40000);
    const chromeSaved = {};
    const dispatched = [];
    const sandboxA = {
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        EDITION: "EAST-3",
        localStorage: lsTight,
        chrome: {
            runtime: { lastError: null },
            storage: { local: { set: (obj, cb) => { Object.assign(chromeSaved, obj); if (cb) cb(); } } }
        },
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: (e) => dispatched.push(e) },
        document: { dispatchEvent: () => {} },
        CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
        Date, Math, JSON, Object, Array, Number, String, Boolean, console
    };
    vm.runInNewContext(fnCode, sandboxA);

    const bigCalls = Array.from({ length: 300 }, (_, i) => ({
        id: 1000 + i, contact: 5000 + i, disposition_name: "No Answer", padding: "x".repeat(250)
    }));
    const bigFilters = {};
    for (let i = 0; i < 20; i++) {
        bigFilters["f" + i] = {
            filterId: "f" + i, filterName: "Filter " + i, observedAt: 1700000000000 + i,
            dials: 100 + i, nextBestFilters: Array.from({ length: 20 }, (__, j) => ({ id: j, pad: "y".repeat(150) }))
        };
    }
    const saleCalls = [{ id: 9001, contact: 7777, call_disposition: "SALE", tags: ["VERIFIED"] }];

    const resA = sandboxA.persistSalesFeedPayload({
        recentCalls: bigCalls,
        recentCallsFiltered: bigCalls,
        apiSaleCalls: saleCalls,
        liveFilterApiByFilterId: bigFilters
    }, "api_calls_live_filter_fast");

    assert.strictEqual(resA._persistenceStatus.ok, true);
    assert.strictEqual(resA._persistenceStatus.localStorage, "COMPACT_TIER_3_MINIMAL");
    assert.strictEqual(dispatched.length, 1);
    const storedLs = JSON.parse(lsTight.getItem("ct_east3_sales_dom_feed_v1"));
    assert.strictEqual(storedLs.apiSaleCalls.length, 1);
    assert.strictEqual(storedLs.apiSaleCalls[0].id, 9001);
    assert.ok(Object.keys(storedLs.liveFilterApiByFilterId).length <= 12, "Filter telemetry map must be bounded to 12");

    // Scenario B: Total storage failure (0 byte localStorage, no chrome.storage) -> must NOT fabricate success or advance updatedAt
    const lsZero = createQuotaStorage(0);
    const dispatchedB = [];
    const errorsB = [];
    const sandboxB = {
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        EDITION: "EAST-3",
        localStorage: lsZero,
        chrome: undefined,
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: (e) => dispatchedB.push(e) },
        document: { dispatchEvent: () => {} },
        CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
        Date, Math, JSON, Object, Array, Number, String, Boolean,
        console: { error: (...args) => errorsB.push(args.join(" ")), warn: () => {}, log: () => {} }
    };
    vm.runInNewContext(fnCode, sandboxB);
    const resB = sandboxB.persistSalesFeedPayload({ apiSaleCalls: saleCalls }, "api_calls");
    assert.strictEqual(resB._persistenceStatus.ok, false);
    assert.strictEqual(resB._persistenceStatus.localStorage, "FAILED");
    assert.strictEqual(resB.updatedAt, null, "Must not advance updatedAt when all persistence tiers fail");
    assert.strictEqual(dispatchedB.length, 0, "Must not dispatch SALES_FEED_UPDATED on total persistence failure");
    assert.strictEqual(errorsB.length, 1);

    console.log("SALES_FEED_PERSISTENCE_QUOTA_TEST PASSED");
}

run();
