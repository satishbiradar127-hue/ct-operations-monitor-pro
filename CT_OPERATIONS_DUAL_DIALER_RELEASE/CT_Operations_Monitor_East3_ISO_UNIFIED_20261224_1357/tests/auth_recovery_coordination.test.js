const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const CONTENT_PATH = path.join(ROOT, "src", "content.js");

function mkJwt(expOffsetSec = 3600) {
    const exp = Math.floor(Date.now() / 1000) + expOffsetSec;
    return "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9." +
        Buffer.from(JSON.stringify({ token_type: "access", exp })).toString("base64url") +
        ".sig";
}

function loadRealContentVm(opts = {}) {
    let src = fs.readFileSync(CONTENT_PATH, "utf8");
    const closeIdx = src.lastIndexOf("})();");
    assert.ok(closeIdx > 0, "Expected IIFE closing in src/content.js");

    const exposeSnippet = `
    window.__TEST_EXPORTS__ = {
        readOnlyJsonGet,
        pollLiveFilterCallsTelemetry,
        cleanup,
        init,
        setCachedCampaignRows: (r) => { cachedCampaignRows = r; },
        setExtInvalidated: (v) => { extContextInvalidated = v; },
        setLftPagesInFlight: (v) => { lftPagesInFlight = v; },
        setLftApiInFlight: (v) => { lftApiInFlight = v; },
        setLastNextBestApiAt: (v) => { lastNextBestApiAt = v; },
        setCalls429Consecutive: (v) => { calls429Consecutive = v; },
        setGlobalRateLimitUntil: (v) => { globalCallsRateLimitUntil = v; },
        seedCachedCur7d: (fid, obj) => { cachedNb7dByFilter[fid] = obj; },
        seedLftCount: (fid, cid, obj) => {
            lftCountsByFilter[fid] = obj;
            lftCountsByCampaignFilter[cid + ":" + fid] = obj;
        },
        getState: () => ({
            authDegradedSince,
            authDegradedReason,
            authRecoveryConfirmedAt,
            lftAuthRecoveryPending,
            lastAuthRecoveryTriggerAt,
            authRecoveryTimerId,
            authRecoveryInstanceGen,
            lastLftApiAt,
            lastNextBestApiAt,
            calls429Consecutive,
            globalCallsRateLimitUntil,
            lftApiInFlight,
            lftPagesInFlight
        })
    };
`;
    src = src.slice(0, closeIdx) + exposeSnippet + src.slice(closeIdx);

    let fakeNow = opts.startNow || Date.now();
    const FakeDate = class extends Date {
        constructor(...args) { super(...(args.length ? args : [fakeNow])); }
        static now() { return fakeNow; }
    };

    const lsMap = new Map();
    const ssMap = new Map();
    let activeToken = opts.initialToken || mkJwt(3600);
    ssMap.set("access_token", activeToken);

    const timers = new Map();
    let nextTimerId = 1;
    const clearedTimers = [];

    const setTimeoutFake = (fn, delay = 0) => {
        const id = nextTimerId++;
        if (delay === 50) {
            timers.set(id, { id, fn, delay, cleared: false });
        } else {
            // Auto-advance non-recovery internal timers (e.g., 250ms waitForFreshSessionToken backoff)
            setImmediate(() => { if (!clearedTimers.includes(id)) fn(); });
        }
        return id;
    };
    const clearTimeoutFake = (id) => {
        if (id && timers.has(id)) {
            timers.get(id).cleared = true;
            timers.delete(id);
            clearedTimers.push(id);
        }
    };

    const requests = [];
    const defaultHandler = opts.requestHandler || (async (url) => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ count: 100, results: [] })
    }));

    const sandbox = {
        Date: FakeDate,
        Math, Number, String, Array, Object, Boolean, JSON, Map, Set, RegExp, Error, Promise, URL, URLSearchParams, Intl,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        atob: (s) => Buffer.from(s, "base64").toString("utf8"),
        btoa: (s) => Buffer.from(s, "utf8").toString("base64"),
        AbortController,
        CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        Event: function (t) { this.type = t; },
        setTimeout: setTimeoutFake,
        clearTimeout: clearTimeoutFake,
        setInterval: () => 99999,
        clearInterval: () => {},
        navigator: { userAgent: "Mozilla/5.0 NodeTest" },
        chrome: {
            runtime: { id: "mmbceflgijbjeepkphiplhmclidhmhjn" },
            storage: { local: { get: (_k, cb) => cb && cb({}), set: (_o, cb) => cb && cb() } }
        },
        localStorage: {
            getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
            setItem: (k, v) => lsMap.set(k, String(v)),
            removeItem: (k) => lsMap.delete(k)
        },
        sessionStorage: {
            getItem: (k) => (ssMap.has(k) ? ssMap.get(k) : null),
            setItem: (k, v) => ssMap.set(k, String(v)),
            removeItem: (k) => ssMap.delete(k)
        },
        MutationObserver: function () { return { observe: () => {}, disconnect: () => {} }; },
        document: {
            readyState: "complete",
            body: {},
            documentElement: { getAttribute: () => null, removeAttribute: () => {} },
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => {}
        },
        history: { pushState: () => {}, replaceState: () => {} },
        location: { href: "https://east-3.calltools.io/manager/campaigns", origin: "https://east-3.calltools.io", pathname: "/manager/campaigns" },
        CT: {
            readOnlyRequest: async (url, reqOpts) => {
                requests.push({ url, at: fakeNow, hasAuth: Boolean(reqOpts && reqOpts.headers && reqOpts.headers.Authorization) });
                return await defaultHandler(url, reqOpts);
            }
        }
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.addEventListener = () => {};
    sandbox.removeEventListener = () => {};
    sandbox.dispatchEvent = () => {};
    sandbox.postMessage = () => {};
    sandbox.window.setTimeout = setTimeoutFake;
    sandbox.window.clearTimeout = clearTimeoutFake;
    sandbox.window.setInterval = sandbox.setInterval;
    sandbox.window.clearInterval = sandbox.clearInterval;

    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);

    const api = sandbox.__TEST_EXPORTS__;
    api.setCachedCampaignRows([{ rawId: "2680", id: "2680", name: "TS FRESH", active: true, originate_calls: true, liveFilterId: "5817" }]);

    return {
        api,
        sandbox,
        requests,
        timers,
        clearedTimers,
        lsMap,
        ssMap,
        advanceTime: (ms) => { fakeNow += ms; },
        setToken: (tok) => { activeToken = tok; ssMap.set("access_token", tok); },
        flushRecoveryTimers: async () => {
            const pending = Array.from(timers.values()).filter(t => !t.cleared && t.delay === 50);
            for (const t of pending) {
                timers.delete(t.id);
                await t.fn();
            }
            await new Promise(r => setImmediate(r));
        },
        getStoredFeed: () => JSON.parse(lsMap.get("ct_east3_sales_dom_feed_v1") || "{}")
    };
}

function mkRes(status, body = {}, headers = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (k) => headers[k] || null },
        json: async () => body
    };
}

test("1-5. Real src/content.js: 401 -> CallTools refresh -> 200 confirms recovery & polls LFT without forcing 7d, cache-bypass, or NB scan", async () => {
    let phase = "EXPIRED";
    const env = loadRealContentVm({
        requestHandler: async (url) => {
            if (url.includes("/api/campaigns/2680/")) return mkRes(200, { id: 2680, name: "TS FRESH", live_filter: 5817 });
            if (url.includes("/api/livefilters/5817/")) return mkRes(200, { id: 5817, name: "TS 12/14 MAIN", count: 55000 });
            if (phase === "EXPIRED") return mkRes(401, { code: "token_not_valid" });
            if (url.includes("/api/livefilters/")) return mkRes(200, { count: 1, results: [{ id: 5817, name: "TS 12/14 MAIN", count: 55000 }] });
            if (url.includes("/api/calls/")) return mkRes(200, { count: 100, results: [] });
            return mkRes(200, { count: 1, results: [] });
        }
    });

    // Seed fresh 7d cache and recent Next Best Filters scan so non-forced poll must preserve them
    env.api.seedCachedCur7d("5817", { dials: 500, humanConnects: 25, sales: 0, ts: env.sandbox.Date.now() });
    env.api.setLastNextBestApiAt(env.sandbox.Date.now() - 40000); // 40s ago: < 300s normal, > 30s forced!

    // Simultaneous 401s across LFT + other endpoints (with active token)
    await env.api.pollLiveFilterCallsTelemetry(env.sandbox.Date.now(), null, false);
    assert.equal(env.api.getState().lftAuthRecoveryPending, true);
    assert.equal(env.getStoredFeed().liveFilterApiError.httpStatus, 401);

    // 6s later (< 30s cadence), CallTools refreshes token and /api/campaigns/ returns 200
    env.advanceTime(6000);
    phase = "RECOVERED";
    env.setToken(mkJwt(3600));
    env.requests.length = 0;

    await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
    assert.equal(env.api.getState().authDegradedSince, 0);
    assert.ok(env.api.getState().authRecoveryTimerId !== null, "Recovery timer must be queued");

    await env.flushRecoveryTimers();
    assert.equal(env.api.getState().lftAuthRecoveryPending, false, "LFT recovery must clear after real 200");
    assert.equal(env.getStoredFeed().liveFilterApiError, null, "liveFilterApiError must clear after real 200");

    // Must NOT force 7d query or 30s Next Best Filters scan!
    const sevenDayReqs = env.requests.filter(r => r.url.includes("start__date_local_today=false") || r.url.includes("start__gte="));
    const nbListReqs = env.requests.filter(r => r.url.includes("/api/livefilters/?"));
    assert.equal(sevenDayReqs.length, 0, "Recovery trigger must NOT force needCur7d");
    assert.equal(nbListReqs.length, 0, "Recovery trigger must NOT accelerate Next Best Filters from 300s to 30s");
});

function mkLftCallsStatusHandler(getPhase) {
    return async (url) => {
        if (url.includes("/api/campaigns/2680/")) return mkRes(200, { id: 2680, name: "TS FRESH", live_filter: 5817 });
        if (url.includes("/api/livefilters/5817/")) return mkRes(200, { id: 5817, name: "TS 12/14 MAIN", count: 55000 });
        const st = getPhase(url);
        return mkRes(st, { count: 10, results: [] });
    };
}

test("6. Queued recovery callback does NOT poll while lftPagesInFlight is true", async () => {
    let phase = "EXPIRED";
    const env = loadRealContentVm({
        requestHandler: mkLftCallsStatusHandler(() => phase === "EXPIRED" ? 401 : 200)
    });
    await env.api.pollLiveFilterCallsTelemetry(env.sandbox.Date.now(), null, false);
    env.advanceTime(6000);
    phase = "RECOVERED";
    await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
    env.api.setLftPagesInFlight(true);
    env.requests.length = 0;
    await env.flushRecoveryTimers();
    assert.equal(env.requests.length, 0, "Queued callback must abort when lftPagesInFlight becomes true");
    assert.equal(env.api.getState().lftAuthRecoveryPending, true, "Pending flag must be preserved when skipped");
});

test("7. extContextInvalidated prevents queued recovery callback from polling", async () => {
    let phase = "EXPIRED";
    const env = loadRealContentVm({
        requestHandler: mkLftCallsStatusHandler(() => phase === "EXPIRED" ? 401 : 200)
    });
    await env.api.pollLiveFilterCallsTelemetry(env.sandbox.Date.now(), null, false);
    env.advanceTime(6000);
    phase = "RECOVERED";
    await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
    env.api.setExtInvalidated(true);
    env.requests.length = 0;
    await env.flushRecoveryTimers();
    assert.equal(env.requests.length, 0, "extContextInvalidated must block queued recovery callback");
});

test("8-10. Cleanup clears recovery timer, is idempotent when called twice, and blocks queued callback", async () => {
    let phase = "EXPIRED";
    const env = loadRealContentVm({
        requestHandler: mkLftCallsStatusHandler(() => phase === "EXPIRED" ? 401 : 200)
    });
    await env.api.pollLiveFilterCallsTelemetry(env.sandbox.Date.now(), null, false);
    env.advanceTime(6000);
    phase = "RECOVERED";
    await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
    const tid = env.api.getState().authRecoveryTimerId;
    assert.ok(tid !== null, "Timer must exist before cleanup");

    const genBefore = env.api.getState().authRecoveryInstanceGen;
    env.api.cleanup();
    assert.equal(env.api.getState().authRecoveryTimerId, null, "Cleanup must null authRecoveryTimerId");
    assert.ok(env.clearedTimers.includes(tid), "Cleanup must call clearTimeout(authRecoveryTimerId)");
    assert.ok(env.api.getState().authRecoveryInstanceGen > genBefore, "Cleanup must advance instance generation");

    // Calling cleanup a second time must be safe
    env.api.cleanup();
    env.requests.length = 0;
    await env.flushRecoveryTimers();
    assert.equal(env.requests.length, 0, "Queued callback must never fire after cleanup");
});

test("11. Failed LFT retry (still 401) keeps DEGRADED and lftAuthRecoveryPending", async () => {
    let mode = "ALL_401";
    const env = loadRealContentVm({
        requestHandler: mkLftCallsStatusHandler((url) => {
            if (mode === "ALL_401") return 401;
            if (url.includes("/api/calls/")) return 401;
            return 200;
        })
    });
    await env.api.pollLiveFilterCallsTelemetry(env.sandbox.Date.now(), null, false);
    env.advanceTime(6000);
    mode = "CALLS_STILL_401";
    await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
    await env.flushRecoveryTimers();
    assert.equal(env.api.getState().lftAuthRecoveryPending, true);
    assert.equal(env.getStoredFeed().liveFilterApiError.httpStatus, 401);
});

test("12-14. 403, 429, and 5xx remain strictly isolated and never trigger auth recovery", async () => {
    for (const status of [403, 429, 503]) {
        let retStatus = status;
        const env = loadRealContentVm({
            requestHandler: mkLftCallsStatusHandler(() => retStatus)
        });
        await env.api.pollLiveFilterCallsTelemetry(env.sandbox.Date.now(), null, false);
        assert.equal(env.api.getState().authDegradedSince, 0, `HTTP ${status} must not set authDegradedSince`);
        assert.equal(env.api.getState().lftAuthRecoveryPending, false, `HTTP ${status} must not set lftAuthRecoveryPending`);
        env.advanceTime(6000);
        retStatus = 200;
        await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
        assert.equal(env.api.getState().authRecoveryTimerId, null, `HTTP ${status} must not schedule auth recovery`);
    }
});

test("15-16. Repeated 200s do not cause duplicate recovery polls and normal poll respects in-flight guard", async () => {
    let phase = "EXPIRED";
    const env = loadRealContentVm({
        requestHandler: mkLftCallsStatusHandler(() => phase === "EXPIRED" ? 401 : 200)
    });
    await env.api.pollLiveFilterCallsTelemetry(env.sandbox.Date.now(), null, false);
    env.advanceTime(6000);
    phase = "RECOVERED";
    await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
    const tid1 = env.api.getState().authRecoveryTimerId;
    await env.api.readOnlyJsonGet("https://east-3.calltools.io/api/agentstatuses/");
    assert.equal(env.api.getState().authRecoveryTimerId, tid1, "Second 200 must not schedule duplicate timer");

    // Simulate overlapping normal poll in flight
    env.api.setLftApiInFlight(true);
    env.requests.length = 0;
    await env.flushRecoveryTimers();
    assert.equal(env.requests.length, 0, "Recovery callback must not overlap active lftApiInFlight");
});
