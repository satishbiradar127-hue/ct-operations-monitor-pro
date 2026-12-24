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

function loadIntelligenceClass(storage) {
    const code = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = {
        console,
        Date,
        Math,
        JSON,
        Set,
        Map,
        Array,
        Object,
        Number,
        String,
        Boolean,
        RegExp,
        Error,
        Intl,
        localStorage: storage,
        window: { location: { hostname: "east-3.calltools.io" } },
        globalThis: {}
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    const mod = sandbox.CTDataIntelligence || sandbox.window.CTDataIntelligence;
    return mod.CTDataIntelligenceEngine || mod;
}

function run() {
    let passed = 0;

    // Scenario 1: Trigger -> displayed -> acknowledged -> automatically resolved + reload persistence
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000000000;
        const inc = eng.upsertIncident({
            conditionKey: "aband_high_901",
            campaignId: "901",
            campaignName: "Synthetic Campaign 901",
            category: "THRESHOLD_BREACH",
            metric: "Abandonment Rate",
            label: "HIGH ABANDONMENT",
            severity: "warning",
            threshold: "3.0%",
            current: "3.8%",
            source: "OUTBOUND_MONITOR",
            now: t0
        });
        assert(inc.incidentId && inc.triggerEventId, "Scenario 1: incidentId and triggerEventId must be generated");
        assert(inc.originalTrigger && inc.originalTrigger.triggerEventId === inc.triggerEventId, "Scenario 1: originalTrigger must be preserved");
        assert.strictEqual(inc.deliveryStatus, "PENDING");

        eng.recordAlertDelivery(inc.incidentId, { delivered: true, now: t0 + 1000 });
        assert.strictEqual(inc.deliveryStatus, "DELIVERED");
        assert.strictEqual(inc.deliveredToAlertCenter, true);

        eng.acknowledgeAlert(inc.incidentId, null, null, "Operator reviewed pacing", "SUPERVISOR_JANE");
        const resolved = eng.resolveIncident(inc.incidentId, {
            now: t0 + 65000,
            resolutionCondition: "Abandonment dropped below 3.0% threshold",
            resolutionEvidence: { abandonmentRate: "1.9%", dials: 1200 },
            reason: "Verified recovery in outbound feed"
        });
        assert.strictEqual(resolved, true);

        const engReloaded = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const log = engReloaded.getAlertLifecycleLog({ incidentId: inc.incidentId }).slice().reverse();
        const types = log.map(e => e.eventType);
        assert.deepStrictEqual(types, ["TRIGGERED", "DELIVERED", "ACKNOWLEDGED", "AUTO_RESOLVED"]);
        const ackEvt = log.find(e => e.eventType === "ACKNOWLEDGED");
        assert.strictEqual(ackEvt.actor, "SUPERVISOR_JANE");
        assert.strictEqual(ackEvt.reason, "Operator reviewed pacing");
        const autoEvt = log.find(e => e.eventType === "AUTO_RESOLVED");
        assert.strictEqual(autoEvt.durationMs, 65000);
        assert.strictEqual(autoEvt.resolutionCondition, "Abandonment dropped below 3.0% threshold");
        assert.strictEqual(autoEvt.resolutionEvidence.abandonmentRate, "1.9%");
        passed++;
    }

    // Scenario 2: Trigger -> displayed -> manually dismissed (separate from AUTO_RESOLVED)
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000100000;
        const inc = eng.upsertIncident({
            conditionKey: "lead_low_902",
            campaignId: "902",
            campaignName: "Synthetic Campaign 902",
            category: "LEAD_INVENTORY",
            metric: "Lead Inventory",
            label: "LOW LEADS",
            severity: "warning",
            now: t0
        });
        eng.recordAlertDelivery(inc.incidentId, { delivered: true, now: t0 + 500 });
        eng.dismissActiveAlert(inc.incidentId, "False alarm during list swap", "ADMIN_ALEX");

        const log = eng.getAlertLifecycleLog({ incidentId: inc.incidentId });
        const dismissed = log.find(e => e.eventType === "DISMISSED");
        assert(dismissed, "Scenario 2: DISMISSED event must exist");
        assert.strictEqual(dismissed.actor, "ADMIN_ALEX");
        assert.strictEqual(dismissed.reason, "False alarm during list swap");
        assert(!log.some(e => e.eventType === "AUTO_RESOLVED"), "Scenario 2: manual dismissal must not record AUTO_RESOLVED");
        passed++;
    }

    // Scenario 3: Trigger -> delivery failure
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000200000;
        const inc = eng.upsertIncident({
            conditionKey: "render_fail_903",
            campaignId: "903",
            campaignName: "Synthetic Campaign 903",
            severity: "critical",
            now: t0
        });
        eng.recordAlertDelivery(inc.incidentId, { delivered: false, reason: "Alert Center DOM container missing", now: t0 + 200 });
        assert.strictEqual(inc.deliveryStatus, "DELIVERY_FAILED");
        assert.strictEqual(inc.deliveredToAlertCenter, false);
        assert.strictEqual(inc.deliveryFailureReason, "Alert Center DOM container missing");
        const failEvt = eng.getAlertLifecycleLog({ incidentId: inc.incidentId, eventType: "DELIVERY_FAILED" })[0];
        assert(failEvt && failEvt.deliveryFailureReason === "Alert Center DOM container missing");
        passed++;
    }

    // Scenario 4: Trigger -> deduplication (unique triggerEventId per event, originalTrigger preserved)
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000300000;
        const inc1 = eng.upsertIncident({
            conditionKey: "dedup_904",
            campaignId: "904",
            campaignName: "Synthetic Campaign 904",
            severity: "warning",
            current: "3.2%",
            now: t0
        });
        const origTriggerId = inc1.triggerEventId;
        const inc2 = eng.upsertIncident({
            conditionKey: "dedup_904",
            campaignId: "904",
            campaignName: "Synthetic Campaign 904",
            severity: "warning",
            current: "3.4%",
            now: t0 + 15000
        });
        assert.strictEqual(inc2.incidentId, inc1.incidentId);
        assert.strictEqual(inc2.occurrenceCount, 2);
        assert.strictEqual(inc2.originalTrigger.triggerEventId, origTriggerId, "Scenario 4: originalTrigger must stay immutable");
        const dedupEvts = eng.getAlertLifecycleLog({ incidentId: inc1.incidentId, eventType: "DEDUPLICATED" });
        assert.strictEqual(dedupEvts.length, 1);
        assert.notStrictEqual(dedupEvts[0].triggerEventId, origTriggerId, "Scenario 4: deduplicated event must have its own triggerEventId");
        passed++;
    }

    // Scenario 5: Trigger -> escalation
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000400000;
        const inc = eng.upsertIncident({
            conditionKey: "esc_905",
            campaignId: "905",
            campaignName: "Synthetic Campaign 905",
            severity: "warning",
            current: "3.5%",
            now: t0
        });
        eng.upsertIncident({
            conditionKey: "esc_905",
            campaignId: "905",
            campaignName: "Synthetic Campaign 905",
            severity: "critical",
            current: "5.8%",
            escalationReason: "Breached 5.0% critical threshold",
            now: t0 + 15000
        });
        assert.strictEqual(inc.severity, "critical");
        assert.strictEqual(inc.state, "ESCALATED");
        const escEvt = eng.getAlertLifecycleLog({ incidentId: inc.incidentId, eventType: "ESCALATED" })[0];
        assert(escEvt && escEvt.fromState === "warning" && escEvt.toState === "critical");
        passed++;
    }

    // Scenario 6: Trigger -> stale feed -> recovery (stale feed must NOT silently resolve)
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000500000;
        const inc = eng.upsertIncident({
            conditionKey: "stale_906",
            campaignId: "906",
            campaignName: "Synthetic Campaign 906",
            severity: "critical",
            now: t0
        });
        const staleRes = eng.resolveIncident(inc.incidentId, {
            evidenceStatus: "STALE",
            completeness: "PARTIAL",
            now: t0 + 10000
        });
        assert.strictEqual(staleRes, false, "Scenario 6: stale feed must not resolve incident");
        assert.strictEqual(inc.evidenceStatus, "RECOVERY_PENDING");
        assert.strictEqual(eng.incidentRegistry.active.length, 1);

        const okRes = eng.resolveIncident(inc.incidentId, {
            evidenceStatus: "VERIFIED",
            completeness: "COMPLETE",
            resolutionCondition: "Feed recovered and condition cleared",
            now: t0 + 30000
        });
        assert.strictEqual(okRes, true);
        assert.strictEqual(eng.incidentRegistry.active.length, 0);
        passed++;
    }

    // Scenario 7: Trigger -> condition clears -> automatic resolution (with suppression & expiry checks too)
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000600000;
        const inc = eng.upsertIncident({
            conditionKey: "auto_907",
            campaignId: "907",
            campaignName: "Synthetic Campaign 907",
            severity: "warning",
            now: t0
        });
        const resolved = eng.resolveIncident(inc.incidentId, {
            now: t0 + 42000,
            resolutionCondition: "Queue wait fell below 15s",
            resolutionEvidence: { maxWaitSec: 8 }
        });
        assert.strictEqual(resolved, true);
        assert.strictEqual(inc.resolutionMode, "AUTO_RESOLVED");
        assert.strictEqual(inc.durationMs, 42000);

        // Also verify SUPPRESSED and EXPIRED distinct lifecycle events
        eng.recordAlertSuppressed({ conditionKey: "sup_907", campaignId: "907", severity: "info" }, "Rule muted for maintenance", t0 + 45000);
        assert.strictEqual(eng.getAlertLifecycleLog({ eventType: "SUPPRESSED" }).length, 1);

        const expInc = eng.upsertIncident({ conditionKey: "exp_907", campaignId: "907", severity: "info", now: t0 });
        const expired = eng.expireStaleAlerts({ maxAgeMs: 60000, now: t0 + 120000 });
        assert.strictEqual(expired.length, 1);
        assert.strictEqual(expired[0].incidentId, expInc.incidentId);
        assert.strictEqual(eng.getAlertLifecycleLog({ incidentId: expInc.incidentId, eventType: "EXPIRED" }).length, 1);
        passed++;
    }

    // Scenario 8: Trigger -> reopen after recurrence (preserving originalTrigger & priorOriginalTrigger)
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000700000;
        const first = eng.upsertIncident({
            conditionKey: "reopen_908",
            campaignId: "908",
            campaignName: "Synthetic Campaign 908",
            severity: "critical",
            now: t0
        });
        const firstTriggerId = first.triggerEventId;
        eng.resolveIncident(first.incidentId, { now: t0 + 10000, resolutionCondition: "Cleared temporarily" });

        const reopened = eng.upsertIncident({
            conditionKey: "reopen_908",
            campaignId: "908",
            campaignName: "Synthetic Campaign 908",
            severity: "critical",
            now: t0 + 25000
        });
        assert.strictEqual(reopened.state, "REOPENED");
        assert.strictEqual(reopened.parentIncidentId, first.incidentId);
        assert(reopened.priorOriginalTrigger && reopened.priorOriginalTrigger.triggerEventId === firstTriggerId);
        assert.strictEqual(eng.getAlertLifecycleLog({ incidentId: reopened.incidentId, eventType: "REOPENED" }).length, 1);
        passed++;
    }

    // Scenario 9: Clear All while preserving permanent audit history + LIVE FILTER CHANGED / ASSIGNED lifecycle
    {
        const storage = createMemoryStorage();
        const CTDataIntelligence = loadIntelligenceClass(storage);
        const eng = new CTDataIntelligence({ dialer: "EAST-3", storage });
        const t0 = 1700000800000;
        const inc = eng.upsertIncident({
            conditionKey: "clear_909",
            campaignId: "909",
            campaignName: "Synthetic Campaign 909",
            severity: "warning",
            now: t0
        });
        eng.recordTargetingTransition({
            cid: "909",
            cName: "Synthetic Campaign 909",
            prevFilter: "None",
            currFilter: "Fresh Leads 11/16",
            currFilterId: "101",
            source: "API_CAMPAIGNS",
            now: t0 + 1000
        });
        eng.recordTargetingTransition({
            cid: "909",
            cName: "Synthetic Campaign 909",
            prevFilter: "Fresh Leads 11/16",
            prevFilterId: "101",
            currFilter: "Burst Leads 11/17",
            currFilterId: "102",
            source: "API_CAMPAIGNS",
            now: t0 + 2000
        });
        const beforeCount = eng.getAlertLifecycleLog().length;
        assert(beforeCount >= 3, "Scenario 9: expected operational + LIVE FILTER ASSIGNED + LIVE FILTER CHANGED triggers");
        assert(eng.getAlertLifecycleLog({ search: "LIVE FILTER ASSIGNED" }).length >= 1, "Scenario 9: LIVE FILTER ASSIGNED must be in lifecycle history");
        assert(eng.getAlertLifecycleLog({ search: "LIVE FILTER CHANGED" }).length >= 1, "Scenario 9: LIVE FILTER CHANGED must be in lifecycle history");

        eng.clearAllConfirmedAlerts();
        assert.strictEqual(eng.activeAlerts.length, 0, "Scenario 9: activeAlerts must be cleared");
        const afterLog = eng.getAlertLifecycleLog();
        assert(afterLog.length > beforeCount, "Scenario 9: Clear All must preserve and append DISMISSED to permanent audit history");
        assert(afterLog.some(e => e.incidentId === inc.incidentId && e.eventType === "DISMISSED" && e.actor === "OPERATOR"));

        // Verify reload persistence after Clear All
        const engReloaded = new CTDataIntelligence({ dialer: "EAST-3", storage });
        assert.strictEqual(engReloaded.getAlertLifecycleLog().length, afterLog.length);
        passed++;
    }

    // Verify dashboard.js contains Alert Delivery & Lifecycle modal UI hooks
    const dashCode = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert(dashCode.includes("recordAlertDelivery("), "dashboard.js must call recordAlertDelivery");
    assert(dashCode.includes("getAlertLifecycleLog("), "dashboard.js must query getAlertLifecycleLog");
    assert(dashCode.includes('data-view="LIFECYCLE"'), "dashboard.js Alert Log modal must include Lifecycle Events view");
    assert(dashCode.includes('data-state="AUTO_RESOLVED"'), "dashboard.js Alert Log modal must include AUTO_RESOLVED filter");

    console.log(`ALERT LIFECYCLE AUDIT TESTS: ${passed}/9 scenarios + dashboard UI hooks PASSED`);
}

run();
