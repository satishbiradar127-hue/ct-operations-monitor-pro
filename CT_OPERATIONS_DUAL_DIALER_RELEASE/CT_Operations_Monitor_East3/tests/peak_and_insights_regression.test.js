const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function createMemoryStorage() {
    const store = new Map();
    return {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); },
        clear() { store.clear(); }
    };
}

function loadIntelligence(storage) {
    const code = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = {
        console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error, Intl,
        localStorage: storage,
        window: { location: { hostname: "east-3.calltools.io" } },
        globalThis: {}
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    return sandbox.CTDataIntelligence.CTDataIntelligenceEngine;
}

function run() {
    // 1. Regression: Peak Agent Logins must never remain below reconciled Logged In (39 -> 47)
    const storage = createMemoryStorage();
    const Engine = loadIntelligence(storage);
    const eng = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage });
    const t0 = Date.now();
    const r1 = eng.recordLoggedInPeak(39, t0, { source: "CAMPAIGN_FALLBACK" });
    assert.strictEqual(r1.peakCount, 39);
    const r2 = eng.recordLoggedInPeak(47, t0 + 5000, { source: "RECONCILED_WORKFORCE" });
    assert.strictEqual(r2.peakCount, 47, "Peak must update to 47 when reconciled loggedIn is 47");
    const r3 = eng.recordLoggedInPeak(41, t0 + 10000, { source: "RECONCILED_WORKFORCE" });
    assert.strictEqual(r3.peakCount, 47, "Peak must stay at 47 when current drops to 41");
    assert(storage.getItem("ct_east3_logged_in_peak_v1"), "Peak must persist under this.prefix");

    // 2. Regression: getPeakAgentLoginIntelligence feed fallback must include Paused agents via reconcileAgentPopulation
    const larAgents = [];
    for (let i = 1; i <= 40; i++) {
        larAgents.push({ appUserId: `u-${i}`, agentId: String(i), agentName: `A${i}`, agentStatus: "Waiting", webPhoneStatus: "Registered", ready: true, loggedIn: true });
    }
    for (let i = 41; i <= 47; i++) {
        larAgents.push({ appUserId: `u-${i}`, agentId: String(i), agentName: `A${i}`, agentStatus: "Break", webPhoneStatus: "Registered", ready: false, loggedIn: true });
    }
    storage.setItem("ct_east3_sales_dom_feed_v1", JSON.stringify({ larAgents }));
    const peakIntel = eng.getPeakAgentLoginIntelligence({});
    assert.strictEqual(peakIntel.currentCount, 47, "Peak fallback must count all 47 active logged-in agents including 7 paused");
    assert.strictEqual(peakIntel.peakCount, 47);

    // 3. Verify dashboard.js passes reconciled `state.reconciledLoggedIn` to recordLoggedInPeak & `prepared` to updateInsights
    const dashCode = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert(dashCode.includes("recordLoggedInPeak(reconciledPeakInput,"), "dashboard.js must pass reconciled loggedIn to recordLoggedInPeak");
    assert(dashCode.includes("updateInsights(stats, prepared)"), "dashboard.js must pass prepared campaigns to updateInsights");
    assert(dashCode.includes("function updateInsights(stats, preparedCampaigns)"), "updateInsights must accept preparedCampaigns");

    console.log("PEAK_AND_INSIGHTS_REGRESSION PASSED");
}

run();
