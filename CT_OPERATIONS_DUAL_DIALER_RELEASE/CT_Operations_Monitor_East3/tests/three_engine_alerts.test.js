const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..");

function setupEnv(sharedMap = new Map()) {
    global.window = global;
    global.window.location = {
        pathname: "/manager/campaigns",
        search: "",
        origin: "https://east-3.calltools.io",
        hostname: "east-3.calltools.io"
    };
    global.document = {
        addEventListener: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => null
    };
    global.localStorage = {
        getItem: (k) => (sharedMap.has(k) ? sharedMap.get(k) : null),
        setItem: (k, v) => { sharedMap.set(k, String(v)); },
        removeItem: (k) => { sharedMap.delete(k); },
        clear: () => { sharedMap.clear(); }
    };
    global.chrome = {
        storage: {
            local: {
                get: (_k, cb) => cb && cb({}),
                set: (_i, cb) => cb && cb()
            }
        }
    };
}

test("THREE-ENGINE ACCEPTANCE: Goal Alerts + Live Filter Alerts + Abandonment Detection + Reload Persistence", () => {
    const sharedMap = new Map();
    setupEnv(sharedMap);

    const dashSrc = fs.readFileSync(path.join(ROOT_DIR, "src/dashboard.js"), "utf8");
    const { CTDataIntelligenceEngine } = require(path.join(ROOT_DIR, "src/intelligence.js"));

    // 1. ISSUE-GOAL-ALERT-RUNTIME-001: checkPersistentGoalAlerts & hoisted upsertGoalIncidentAndProjection
    const goalBlockMatch = dashSrc.match(/function checkPersistentGoalAlerts\(campaigns, queues\) \{[\s\S]*?\n    \}/);
    assert.ok(goalBlockMatch, "checkPersistentGoalAlerts must exist in src/dashboard.js");
    assert.ok(goalBlockMatch[0].includes("function upsertGoalIncidentAndProjection("), "upsertGoalIncidentAndProjection must be hoisted inside checkPersistentGoalAlerts");

    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();

    const goalInc = eng.upsertIncident({
        conditionKey: "EAST-3:OUTBOUND_GOALS:1716",
        dialer: "EAST-3",
        category: "SALES_GOAL",
        ruleId: "OUTBOUND_GOALS_INCREASE",
        ruleOwner: "checkPersistentGoalAlerts",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        campaignId: "1716",
        campaignName: "TS FRESH DATA",
        severity: "info",
        label: "GOALS +1",
        message: "Goals increased +1 (8 -> 9)",
        signature: "EAST-3_OUTBOUND_GOALS_1716_9",
        evidenceStatus: "VERIFIED"
    });
    assert.ok(goalInc && goalInc.incidentId, "Goal alert must enter IncidentRegistry");

    // 2. ISSUE-LIVE-FILTER-ALERT-001: Verified LIVE FILTER CHANGED & ASSIGNED route to IncidentRegistry & Alert Center (info)
    // Baseline on #1716
    eng.checkCampaignLiveFilter({ cid: "1716", cName: "TS FRESH DATA", filterVal: "TS 64726072802 TEST+REST", filterId: "5328", filterCount: 53942, now, status: "ASSIGNED", confidence: "VERIFIED" });
    assert.strictEqual(eng.activeAlerts.filter(a => a.category === "LIVE_FILTER").length, 0, "Cold-start baseline must not emit filter alert");

    // Change filter (2 consecutive polls) -> routes info incident to IncidentRegistry & Alert Center + preserves liveFilterChangeHistory
    eng.checkCampaignLiveFilter({ cid: "1716", cName: "TS FRESH DATA", filterVal: "TS NP NP burst 11/16", filterId: "4677", filterCount: 2555, now: now + 15000, status: "ASSIGNED", confidence: "VERIFIED", snapshotSeq: 201 });
    eng.checkCampaignLiveFilter({ cid: "1716", cName: "TS FRESH DATA", filterVal: "TS NP NP burst 11/16", filterId: "4677", filterCount: 2555, now: now + 30000, status: "ASSIGNED", confidence: "VERIFIED", snapshotSeq: 202 });

    const lfAlerts = eng.activeAlerts.filter(a => a.category === "LIVE_FILTER");
    assert.strictEqual(lfAlerts.length, 1, "Verified LIVE FILTER CHANGED must route to Alert Center");
    assert.strictEqual(lfAlerts[0].severity, "info", "Ordinary filter change must have informational severity");
    assert.strictEqual(lfAlerts[0].status, "LIVE FILTER CHANGED");
    assert.strictEqual(eng.liveFilterChangeHistory.length, 1, "Movement history must be preserved");
    assert.ok(eng.incidentRegistry.active.some(i => i.category === "LIVE_FILTER" && i.state !== "DISMISSED"), "Filter change must enter canonical IncidentRegistry");

    // Repeated poll of same transition -> deduplicated (no duplicate)
    eng.checkCampaignLiveFilter({ cid: "1716", cName: "TS FRESH DATA", filterVal: "TS NP NP burst 11/16", filterId: "4677", filterCount: 2555, now: now + 45000, status: "ASSIGNED", confidence: "VERIFIED", snapshotSeq: 203 });
    assert.strictEqual(eng.activeAlerts.filter(a => a.category === "LIVE_FILTER").length, 1, "Repeated poll must not duplicate filter alert");

    // Second campaign #1717 isolated + LIVE FILTER ASSIGNED
    eng.recordTargetingTransition({
        cid: "1717", cName: "TS FIRE DATA", prevFilterId: null, prevFilter: "None",
        currFilterId: "6001", currFilter: "Fire Filter", currCount: 5000,
        source: "API_CAMPAIGNS", snapshotSeq: 204, verificationState: "VERIFIED", now: now + 46000
    });
    assert.strictEqual(eng.activeAlerts.filter(a => a.category === "LIVE_FILTER" && a.targetId === "1717" && a.status === "LIVE FILTER ASSIGNED" && a.severity === "info").length, 1, "LIVE FILTER ASSIGNED must route info incident for #1717");

    // 3. ISSUE-ABANDONMENT-DETECTION-001: 3%/5% thresholds, genuine 0 -> 63 increase, transient 0 & stale guard
    eng.evaluateOutbound([{ id: "1716", name: "TS FRESH DATA", active: true, dials: 19000, human: 3400, abandoned: 0 }], now + 50000, "16:00:00");
    assert.strictEqual(eng.activeAlerts.filter(a => String(a.metric || "").toLowerCase().includes("abandon")).length, 0, "Baseline at 0 abandoned must emit 0 alerts");

    eng.evaluateOutbound([{ id: "1716", name: "TS FRESH DATA", active: true, dials: 19970, human: 3481, abandoned: 63 }], now + 65000, "16:00:15");
    eng.evaluateOutbound([{ id: "1716", name: "TS FRESH DATA", active: true, dials: 19970, human: 3481, abandoned: 63 }], now + 80000, "16:00:30");
    const abanAlerts = eng.activeAlerts.filter(a => String(a.metric || "").toLowerCase().includes("abandon"));
    assert.strictEqual(abanAlerts.length, 1, "Genuine 0 -> 63 jump after baseline must trigger abandonment incident");
    assert.strictEqual(abanAlerts[0].severity, "critical");

    // Stale/incomplete feed cannot falsely resolve active incidents
    const abanReg = eng.incidentRegistry.active.find(i => i.category === "SUDDEN_INCREASE" || String(i.metric || "").toLowerCase().includes("abandon"));
    assert.ok(abanReg, "Abandonment incident must be in IncidentRegistry");
    assert.strictEqual(eng.resolveIncident(abanReg.incidentId, { evidenceStatus: "STALE", completeness: "PARTIAL" }), false, "Stale feed must NOT resolve active incident");

    // 4. Reload persistence across all 3 engines
    const engReloaded = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    assert.ok(engReloaded.incidentRegistry.active.some(i => i.category === "SALES_GOAL"), "Goal alert must persist across reload");
    assert.ok(engReloaded.activeAlerts.some(a => a.category === "LIVE_FILTER" && a.status === "LIVE FILTER CHANGED"), "Live Filter alert must persist across reload");
    assert.ok(engReloaded.activeAlerts.some(a => String(a.metric || "").toLowerCase().includes("abandon")), "Abandonment alert must persist across reload");
});
