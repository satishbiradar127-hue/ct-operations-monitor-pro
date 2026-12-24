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

function run() {
    const storage = createMemoryStorage();
    const Engine = loadIntelligence(storage);
    const eng = new Engine({ dialer: "EAST-3", storage });
    const t0 = 1700000000000;

    // 1-4: Warning (3%) & Critical (5%) FCC crossing + label preservation
    const incWarn = eng.upsertIncident({
        conditionKey: "2680:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "warning",
        label: "ABANDONED CALLS",
        threshold: "3.0%",
        current: "3.2%",
        message: "16 abandoned calls reported (+1 new) · 3.2% FCC.",
        source: "OUTBOUND_ABANDONMENT",
        now: t0
    });
    assert.strictEqual(incWarn.label, "ABANDONED CALLS");
    assert.strictEqual(incWarn.severity, "warning");
    const origTrigId = incWarn.triggerEventId;

    // 5: Alert Center delivery + Deduplication + Escalation to Critical (5%)
    eng.recordAlertDelivery(incWarn.incidentId, { delivered: true, now: t0 + 500 });
    const incCrit = eng.upsertIncident({
        conditionKey: "2680:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "ABANDONED CALLS",
        threshold: "5.0%",
        current: "5.4%",
        message: "27 abandoned calls reported (+11 new) · 5.4% FCC.",
        source: "OUTBOUND_ABANDONMENT",
        now: t0 + 15000
    });
    assert.strictEqual(incCrit.incidentId, incWarn.incidentId);
    assert.strictEqual(incCrit.severity, "critical");
    assert.strictEqual(incCrit.originalTrigger.triggerEventId, origTrigId);

    // 6: Dismissal followed by new qualifying trigger (forceRecurrenceOnDismissed: true)
    eng.dismissActiveAlert(incCrit.incidentId, "Operator reviewed initial spike", "OPERATOR");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 0, "Dismissed alert must be hidden until new count");
    const incReopen = eng.upsertIncident({
        conditionKey: "2680:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "ABANDONED CALLS",
        threshold: "5.0%",
        current: "5.6%",
        message: "28 abandoned calls reported (+1 new) · 5.6% FCC.",
        forceRecurrenceOnDismissed: true,
        recurrenceReason: "Abandoned count increased from 27 to 28",
        now: t0 + 30000
    });
    assert.notStrictEqual(incReopen.incidentId, incCrit.incidentId, "New qualifying event after dismissal must create active recurring incident");
    assert.strictEqual(incReopen.label, "ABANDONED CALLS");
    assert.strictEqual(eng.getOperationalAlertProjections().length, 1, "Reopened abandonment alert must reach Alert Center");

    // 7-9: Stale/partial feed blocks resolution; verified recovery resolves; survives reload
    assert.strictEqual(eng.resolveIncident(incReopen.incidentId, { evidenceStatus: "STALE", completeness: "PARTIAL", now: t0 + 40000 }), false);
    assert.strictEqual(incReopen.evidenceStatus, "RECOVERY_PENDING");
    assert.strictEqual(eng.resolveIncident(incReopen.incidentId, { evidenceStatus: "VERIFIED", completeness: "COMPLETE", resolutionCondition: "Abandonment < 3%", now: t0 + 50000 }), true);

    const reloaded = new Engine({ dialer: "EAST-3", storage });
    assert(reloaded.getAlertLifecycleLog({ incidentId: incWarn.incidentId }).some(e => e.eventType === "DISMISSED"));
    assert(reloaded.getAlertLifecycleLog({ incidentId: incReopen.incidentId }).some(e => e.eventType === "AUTO_RESOLVED"));

    // 10-12: Verify dashboard.js forwards extraOpts + label, and implements Configured & Actual Channels/Agent
    const dashCode = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert(dashCode.includes("function (key, name, severity, label, message, action, campaignIdOverride, signatureOverride, extraOpts)"), "upsert must accept 9th arg extraOpts");
    assert(dashCode.includes("Object.assign({ label: label }, extraOpts || {})"), "upsert must forward extraOpts and label to upsertOperationalAlert");
    assert(dashCode.includes('data-ref="topOpChannelsConfigured"'), "dashboard must render Configured Channels/Agent");
    assert(dashCode.includes('data-ref="topOpChannelsActual"'), "dashboard must render Actual Channels/Agent");

    const contentCode = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert(contentCode.includes("channelsPerAgentConfigured: channelsVal"), "content.js must preserve channelsPerAgentConfigured");

    console.log("OUTBOUND_ABANDONMENT_AND_CHANNELS_TEST PASSED");
}

run();
