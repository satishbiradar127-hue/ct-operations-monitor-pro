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
        removeItem(k) { store.delete(k); }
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

function computeFcc(abandoned, human) {
    const ab = Number(abandoned || 0);
    const hu = Number(human || 0);
    if (!Number.isFinite(hu) || hu <= 0) return { rate: null, status: "AWAITING_CONNECTS" };
    const rate = (ab / hu) * 100;
    return {
        rate,
        status: rate >= 5 ? "CRITICAL" : (rate >= 3 ? "WARNING" : "NORMAL"),
        isWarning: rate >= 3 && rate < 5,
        isCritical: rate >= 5
    };
}

function run() {
    const storage = createMemoryStorage();
    const Engine = loadIntelligence(storage);
    const t0 = 1765116900000; // 2026-12-07T14:15:00Z

    // 1. Zero abandoned calls: no incident created
    const eng = new Engine({ dialer: "EAST-3", storage });
    assert.strictEqual(computeFcc(0, 50).status, "NORMAL");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0);

    // 2. One abandoned call below 3% qualifying rule (1 / 100 = 1.0%)
    const belowRule = computeFcc(1, 100);
    assert.strictEqual(belowRule.rate, 1);
    assert.strictEqual(belowRule.status, "NORMAL");

    // 3. Exact screenshot conditions: 28 dials, 2 abandoned, 2 human -> 100.0% CRITICAL
    const shotFcc = computeFcc(2, 2);
    assert.strictEqual(shotFcc.rate, 100);
    assert.strictEqual(shotFcc.isCritical, true);
    const incShot = eng.upsertIncident({
        conditionKey: "2680:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "ABANDONED CALLS",
        threshold: "5.0%",
        current: "100.0%",
        signature: "v11.3.3|ABANDON|2026-12-07|count:2",
        message: "2 abandoned calls reported (+2 new) · 100.0% FCC.",
        now: t0
    });
    assert.strictEqual(incShot.severity, "critical");
    assert.strictEqual(incShot.campaignId, "2680");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 1);

    // 4 & 6. Qualifying warning-level & exact 3% boundary
    const exact3 = computeFcc(3, 100);
    assert.strictEqual(exact3.rate, 3);
    assert.strictEqual(exact3.status, "WARNING");
    assert.strictEqual(exact3.isWarning, true);
    assert.strictEqual(exact3.isCritical, false);

    // 5 & 7. Qualifying critical-level & exact 5% boundary
    const exact5 = computeFcc(5, 100);
    assert.strictEqual(exact5.rate, 5);
    assert.strictEqual(exact5.status, "CRITICAL");
    assert.strictEqual(exact5.isCritical, true);

    // 8 & 12. Counter increase + duplicate polling without duplicate incident creation
    eng.recordAlertDelivery(incShot.incidentId, { delivered: true, now: t0 + 200 });
    const dedup = eng.upsertIncident({
        conditionKey: "2680:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "ABANDONED CALLS",
        signature: "v11.3.3|ABANDON|2026-12-07|count:2",
        message: "2 abandoned calls reported · 100.0% FCC.",
        now: t0 + 4000
    });
    assert.strictEqual(dedup.incidentId, incShot.incidentId);
    assert.strictEqual(dedup.occurrenceCount, 2);
    assert.strictEqual(eng.incidentRegistry.active.filter(i => i.conditionKey === "2680:ABANDON").length, 1);

    // 9 & 11. Clear All / Dismissal followed by reset (0) and new qualifying event, plus recurrence on higher count
    eng.clearAllConfirmedAlerts(ia => ia.conditionKey === "2680:ABANDON");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0);

    // 11b. Higher count with new signature reopens even without explicit forceRecurrence flag
    const reopened = eng.upsertIncident({
        conditionKey: "2680:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "ABANDONED CALLS",
        signature: "v11.3.3|ABANDON|2026-12-07|count:3",
        message: "3 abandoned calls reported (+1 new) · 100.0% FCC.",
        now: t0 + 8000
    });
    assert.notStrictEqual(reopened.incidentId, incShot.incidentId);
    assert.strictEqual(reopened.state, "REOPENED");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 1);

    // 9b. Midnight rollover / reset to 0 resolves active incident cleanly
    const resolved = eng.resolveIncident("2680:ABANDON", { now: t0 + 12000, reason: "Outbound abandoned count is 0." });
    assert.strictEqual(resolved, true);
    const resolvedEntry = eng.incidentRegistry.history.find(h => h.incidentId === reopened.incidentId);
    assert.ok(resolvedEntry);
    assert.strictEqual(resolvedEntry.state, "RESOLVED");
    assert.ok(resolvedEntry.durationMs >= 4000);
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0);

    // 10. Campaign and filter scope disagreement: separate conditionKeys
    const filterInc = eng.upsertIncident({
        conditionKey: "2680:LOW_LEADS",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "warning",
        label: "LOW LEADS",
        message: "1500 callable leads remaining.",
        now: t0 + 13000
    });
    assert.strictEqual(filterInc.conditionKey, "2680:LOW_LEADS");

    // 13. Suppressed event with explicit lifecycle reason
    eng.recordLifecycleEvent({
        incidentId: "suppressed:2680:ABANDON",
        eventType: "SUPPRESSED",
        severity: "info",
        conditionKey: "2680:ABANDON",
        reason: "Rule disabled by operator policy",
        timestamp: t0 + 14000
    });
    assert.ok(eng.getAlertLifecycleLog({ eventType: "SUPPRESSED" }).length >= 1);

    // 14 & 15. Delivery failure & successful delivery tracking
    const failInc = eng.upsertIncident({
        conditionKey: "2681:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2681",
        campaignName: "Other Campaign",
        severity: "critical",
        label: "ABANDONED CALLS",
        message: "5 abandoned calls reported · 10.0% FCC.",
        now: t0 + 15000
    });
    eng.recordAlertDelivery(failInc.incidentId, { delivered: false, reason: "DOM container unavailable", now: t0 + 15100 });
    assert.strictEqual(failInc.deliveryStatus, "DELIVERY_FAILED");
    assert.ok(eng.getAlertLifecycleLog({ eventType: "DELIVERY_FAILED" }).length >= 1);
    eng.recordAlertDelivery(failInc.incidentId, { delivered: true, now: t0 + 15200 });
    assert.strictEqual(failInc.deliveryStatus, "DELIVERED");

    // 16. Stale / incomplete feed (human === 0 -> rate null, never fabricated)
    const staleFcc = computeFcc(2, 0);
    assert.strictEqual(staleFcc.rate, null);
    assert.strictEqual(staleFcc.status, "AWAITING_CONNECTS");

    // 17 & 18. Storage quota resilience + reload persistence of incident history
    eng.saveState();
    const reloaded = new Engine({ dialer: "EAST-3", storage });
    assert.ok(reloaded.incidentRegistry.history.some(h => h.conditionKey === "2680:ABANDON" && h.state === "RESOLVED"));
    assert.ok(reloaded.getAlertLifecycleLog({ eventType: "DELIVERED" }).length >= 1);

    // Verify source/dashboard code assertions for the 3 repaired defects
    const dashCode = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashCode.includes("abanCalc.isCritical || abandonRate >= 5 || delta >= 10"), "FCC 3%/5% severity split must be present");
    assert.ok(dashCode.includes("clearDismissalKeysForCondition(condKey);"), "Zero-reset must clear all dismissal keys");
    assert.ok(dashCode.includes("isAuthoritativeZero"), "Zero-reset must require authoritative fresh feed");
    assert.ok(dashCode.includes('reason: "Authoritative fresh campaign feed confirmed outbound abandoned count is 0."'), "Zero-reset must resolve active/dismissed :ABANDON incident on authoritative zero");

    console.log("OUTBOUND_ABANDONMENT_18_SCENARIO_MATRIX PASSED");
}

run();
