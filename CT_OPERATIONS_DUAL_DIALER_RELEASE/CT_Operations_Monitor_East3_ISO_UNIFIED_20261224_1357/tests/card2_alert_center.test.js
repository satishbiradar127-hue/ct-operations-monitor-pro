const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..");

function setupEnv(sharedMap = new Map(), chromeMap = new Map()) {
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
                get: (_k, cb) => cb && cb(Object.fromEntries(chromeMap)),
                set: (items, cb) => {
                    Object.keys(items || {}).forEach(k => chromeMap.set(k, items[k]));
                    if (cb) cb();
                }
            }
        }
    };
}

test("CARD 2 ALERT CENTER: Noted Later removed, Clear All syncs IncidentRegistry v2, Rules Reset, Archive Search & Stale Guard", () => {
    const sharedMap = new Map();
    const chromeMap = new Map();
    setupEnv(sharedMap, chromeMap);

    const dashSrc = fs.readFileSync(path.join(ROOT_DIR, "src/dashboard.js"), "utf8");
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, "src/dashboard.css"), "utf8");

    // 1. Prohibited Noted Later control removed from UI & CSS
    assert.strictEqual(dashSrc.includes("ct-alert-btn-noted"), false, "ct-alert-btn-noted must be removed from dashboard.js");
    assert.strictEqual(dashSrc.includes("data-intel-noted-id"), false, "data-intel-noted-id must be removed from dashboard.js");
    assert.strictEqual(dashSrc.includes('data-alert-action="noted-later"'), false, "noted-later button must be removed from dashboard.js");
    assert.strictEqual(cssSrc.includes(".ct-alert-btn-noted"), false, ".ct-alert-btn-noted must be removed from dashboard.css");

    // 2. IncidentRegistry v2: Clear All syncs incidentRegistry.active -> DISMISSED & survives reload
    const { CTDataIntelligenceEngine } = require(path.join(ROOT_DIR, "src/intelligence.js"));
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const inc = eng.upsertIncident({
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
        message: "Goals increased +1 (4 -> 5)",
        signature: "EAST-3_OUTBOUND_GOALS_1716_5",
        evidenceStatus: "VERIFIED"
    });
    assert.ok(inc && inc.incidentId, "Incident must be created in IncidentRegistry v2");

    // transitionIncidentState matches by signature (for acknowledgePersistentGoalAlert)
    const acked = eng.transitionIncidentState("EAST-3_OUTBOUND_GOALS_1716_5", "ACKNOWLEDGED", "Test ack", "QA");
    assert.ok(acked && acked.state === "ACKNOWLEDGED", "transitionIncidentState must match by signature");

    // Create another active incident and run Clear All
    const inc2 = eng.upsertIncident({
        conditionKey: "EAST-3:LEAD_REDUCTION:1716",
        dialer: "EAST-3",
        ruleId: "LEAD_REDUCTION",
        ruleOwner: "addCurrentStateAlerts",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        campaignId: "1716",
        campaignName: "TS FRESH DATA",
        severity: "warning",
        label: "LEAD REDUCTION",
        message: "Inventory dropped",
        evidenceStatus: "VERIFIED"
    });
    assert.ok(inc2);

    eng.clearAllConfirmedAlerts();
    assert.strictEqual(eng.activeAlerts.length, 0, "activeAlerts must be empty after Clear All");
    const regActiveAfterClear = eng.incidentRegistry.active.filter(i => i.state !== "DISMISSED" && i.state !== "RESOLVED");
    assert.strictEqual(regActiveAfterClear.length, 0, "incidentRegistry.active must have 0 non-dismissed incidents after Clear All");

    // Reload engine from shared storage
    const engReloaded = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    assert.strictEqual(engReloaded.activeAlerts.length, 0, "Cleared alerts must stay cleared after reload");
    assert.ok(engReloaded.history.length >= 1, "Alert history must persist across reload");

    // 3. Stale/incomplete evidence blocks false resolution
    const inc3 = engReloaded.upsertIncident({
        conditionKey: "EAST-3:ABANDON:1716",
        dialer: "EAST-3",
        ruleId: "ABANDON_SPIKE",
        ruleOwner: "evaluateOutbound",
        resourceType: "CAMPAIGN",
        canonicalResourceKey: "1716",
        campaignId: "1716",
        campaignName: "TS FRESH DATA",
        severity: "critical",
        label: "ABANDON > 5%",
        message: "Abandonment spike",
        evidenceStatus: "VERIFIED"
    });
    const staleRes = engReloaded.resolveIncident(inc3.incidentId, { evidenceStatus: "STALE", completeness: "PARTIAL" });
    assert.strictEqual(staleRes, false, "Stale/partial evidence must return false and NOT resolve an active incident");
    const inc3After = engReloaded.incidentRegistry.active.find(i => i.incidentId === inc3.incidentId);
    assert.ok(inc3After && inc3After.evidenceStatus === "RECOVERY_PENDING" && inc3After.state !== "RESOLVED", "Incident must remain active with RECOVERY_PENDING");

    // 4. Alert Rules Reset verifies defaults & clears ruleEvaluations
    engReloaded.ruleEvaluations = { testRule: { hit: true } };
    const rules = engReloaded.resetAlertRulesToDefault();
    assert.ok(Array.isArray(rules) && rules.length > 0, "resetAlertRulesToDefault must return default rules");
    assert.deepStrictEqual(engReloaded.ruleEvaluations, {}, "resetAlertRulesToDefault must clear ruleEvaluations");

    // 5. getFilteredHistory searches incidentRegistry.archive as well
    engReloaded.incidentRegistry.archive.push({
        incidentId: "ARCH-999",
        campaignName: "ARCHIVED CAMPAIGN",
        metric: "Dials",
        message: "Archived test event",
        state: "RESOLVED",
        dialer: "EAST-3"
    });
    const archFound = engReloaded.getFilteredHistory({ search: "ARCH-999" });
    assert.strictEqual(archFound.length, 1, "getFilteredHistory must include incidentRegistry.archive");
});
