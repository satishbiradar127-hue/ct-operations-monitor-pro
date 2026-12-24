const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function loadContentVm() {
    let src = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const closeIdx = src.lastIndexOf("})();");
    src = src.slice(0, closeIdx) + `
    window.__P0_EXPORTS__ = {
        summarizeCompactCallCache,
        pollLiveFilterCallsTelemetry,
        lftCallsCacheByFilter,
        setCachedCampaignRows: (r) => { cachedCampaignRows = r; },
        getLftCounts: () => lftCountsByFilter
    };
` + src.slice(closeIdx);

    const lsMap = new Map();
    const ssMap = new Map();
    const exp = Math.floor(Date.now() / 1000) + 3600;
    ssMap.set("access_token", "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9." + Buffer.from(JSON.stringify({ token_type: "access", exp })).toString("base64url") + ".sig");

    const sandbox = {
        Date, Math, Number, String, Array, Object, Boolean, JSON, Map, Set, RegExp, Error, Promise, URL, URLSearchParams, Intl,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        atob: (s) => Buffer.from(s, "base64").toString("utf8"),
        btoa: (s) => Buffer.from(s, "utf8").toString("base64"),
        AbortController,
        CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        Event: function (t) { this.type = t; },
        setTimeout: (fn) => { setImmediate(fn); return 1; },
        clearTimeout: () => {},
        setInterval: () => 999,
        clearInterval: () => {},
        navigator: { userAgent: "Mozilla/5.0 NodeTest" },
        MutationObserver: function () { return { observe: () => {}, disconnect: () => {} }; },
        chrome: { runtime: { id: "mmbceflgijbjeepkphiplhmclidhmhjn" }, storage: { local: { get: (_k, cb) => cb && cb({}), set: (_o, cb) => cb && cb() } } },
        localStorage: { getItem: (k) => lsMap.get(k) ?? null, setItem: (k, v) => lsMap.set(k, String(v)), removeItem: (k) => lsMap.delete(k) },
        sessionStorage: { getItem: (k) => ssMap.get(k) ?? null, setItem: (k, v) => ssMap.set(k, String(v)), removeItem: (k) => ssMap.delete(k) },
        document: { readyState: "complete", body: {}, documentElement: { getAttribute: () => null, removeAttribute: () => {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {} },
        history: { pushState: () => {}, replaceState: () => {} },
        location: { href: "https://east-3.calltools.io/manager/campaigns", origin: "https://east-3.calltools.io", pathname: "/manager/campaigns" },
        CT: { readOnlyRequest: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ count: 0, results: [] }) }) }
    };
    sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.addEventListener = () => {}; sandbox.removeEventListener = () => {}; sandbox.dispatchEvent = () => {}; sandbox.postMessage = () => {};
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    return { api: sandbox.__P0_EXPORTS__, sandbox };
}

test("P0-1: summarizeCompactCallCache respects active-window live growth only when isFullyPaginated=true", () => {
    const { api } = loadContentVm();
    const callsById = new Map();
    for (let i = 1; i <= 42178; i++) callsById.set(i, { id: i, contactId: i, cat: "O", isTerminal: true, ts: 1798000000000 });

    // Moving total grew by +98 during traversal (42,178 vs 42,276) with complete traversal
    const fComplete = { callsById, complete: true, partial: false, pageFailed: false, loopDetected: false, truncated: false };
    const sumOk = api.summarizeCompactCallCache(fComplete, 42276, 1000, 30000, 10, { windowGrowth: 98 });
    assert.equal(sumOk.reconStatus, "IN_SYNC");
    assert.equal(sumOk.effectiveComplete, true);

    // Same delta when traversal is NOT complete must remain PAGINATING / PARTIAL (never IN_SYNC)
    const fIncomplete = { callsById, complete: false, partial: true, pageFailed: false, loopDetected: false, truncated: false };
    const sumInc = api.summarizeCompactCallCache(fIncomplete, 42276, 1000, 30000, 10, { windowGrowth: 98 });
    assert.notEqual(sumInc.reconStatus, "IN_SYNC");
    assert.equal(sumInc.effectiveComplete, false);
});

test("P0-2: Over-count discrepancy (+458 excess cached rows, e.g. 28,817 vs 28,359) is flagged DISCREPANCY, never hidden", () => {
    const { api } = loadContentVm();
    const callsById = new Map();
    for (let i = 1; i <= 28817; i++) callsById.set(i, { id: i, contactId: i, cat: "O", isTerminal: true, ts: 1798000000000 });
    const fExcess = { callsById, complete: true, partial: false, pageFailed: false, loopDetected: false, truncated: false };
    const sum = api.summarizeCompactCallCache(fExcess, 28359, 1000, 20000, 5, { windowGrowth: 0 });
    assert.equal(sum.reconStatus, "DISCREPANCY");
    assert.equal(sum.effectiveComplete, false);
    assert.equal(sum.delta, 458);
});

test("P0-3: Cache scope is keyed by campaignId:filterId and overCountThreshold triggers rebuild", () => {
    const src = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(src.includes('const cacheScopeKey = cid + ":" + fid;'));
    assert.ok(src.includes("const overCountThreshold = dials + Math.max(250, Math.ceil(dials * 0.01));"));
    assert.ok(src.includes("curCountCheck > overCountThreshold"));
    assert.ok(src.includes("requestScope: cacheScopeKey"));
});

test("P0-4: dashboard.js separates RECONCILING (live counts, active pagination, 0 errors) from DEGRADED while keeping errors/DISCREPANCY DEGRADED", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashSrc.includes('const isActivelyReconciling = Boolean(isTargetingCurrent && hasPhase1ApiCounts && !lftApiErr && lftReconStat === "PAGINATING");'));
    assert.ok(dashSrc.includes('? "RECONCILING"'));
    assert.ok(dashSrc.includes('CALL LOG: RECONCILING (COUNTS LIVE)'));
    // Ensure UNVERIFIED, STALE, UNAVAILABLE, DEGRADED, PARTIAL still trigger degradedFeeds
    assert.ok(dashSrc.includes('lftStateCur === "UNVERIFIED" || lftStateCur === "STALE" || lftStateCur === "UNAVAILABLE" || lftStateCur === "DEGRADED" || lftStateCur === "PARTIAL"'));
});
