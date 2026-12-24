const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function createQuotaStorage(maxCharsPerKey) {
    const store = new Map();
    return {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) {
            const s = String(v);
            if (s.length > maxCharsPerKey) {
                const err = new Error(`Setting the value of '${k}' exceeded the quota.`);
                err.name = "QuotaExceededError";
                throw err;
            }
            store.set(k, s);
        },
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
    // 60KB per-key quota: full 150-incident history & lifecycle log exceed 60KB, while compacted localStorage fallback succeeds!
    const storage = createQuotaStorage(60000);
    const Engine = loadIntelligence(storage);
    const eng = new Engine({ dialer: "EAST-3", storage });

    const bigText = "X".repeat(600);
    for (let i = 0; i < 150; i++) {
        const inc = eng.upsertIncident({
            conditionKey: `quota_test_${i}`,
            campaignId: String(3000 + i),
            campaignName: `Campaign ${i}`,
            severity: "warning",
            message: bigText,
            extraFields: { blob: bigText },
            now: 1700000000000 + i * 1000
        });
        if (i < 140) {
            eng.resolveIncident(inc.incidentId, { now: 1700000200000 + i * 1000, resolutionCondition: "Cleared" });
        }
    }

    // Active alerts, history, and lifecycle log must all still be persisted & reloadable without throwing!
    const reloaded = new Engine({ dialer: "EAST-3", storage });
    assert(reloaded.activeAlerts.length === 10, "Active alerts (10 remaining) must survive quota compaction");
    assert(reloaded.history.length > 0, "History must survive quota compaction");
    assert(reloaded.alertLifecycleLog.length > 0, "Lifecycle log must survive quota compaction");
    console.log("SAVE_STATE_PERSISTENCE_QUOTA_RECOVERY PASSED:", {
        active: reloaded.activeAlerts.length,
        history: reloaded.history.length,
        lifecycle: reloaded.alertLifecycleLog.length
    });
}

run();
