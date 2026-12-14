const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function createStorage(maxBytes = Infinity, opts = {}) {
    const store = new Map();
    let failAll = Boolean(opts.failAll);
    return {
        _store: store,
        setFailAll(v) { failAll = Boolean(v); },
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) {
            const s = String(v);
            if (failAll || s.length > maxBytes) {
                const err = new Error("QuotaExceededError: exceeded quota");
                err.name = "QuotaExceededError";
                throw err;
            }
            store.set(k, s);
        },
        removeItem(k) { store.delete(k); }
    };
}

function loadEngine(storage, extraSandbox = {}) {
    const code = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = Object.assign({
        console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error, Intl,
        localStorage: storage,
        window: { location: { hostname: "east-3.calltools.io" } },
        globalThis: {}
    }, extraSandbox);
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    return sandbox.CTDataIntelligence.CTDataIntelligenceEngine;
}

function run() {
    const t0 = 1765123000000;

    // 1-6: Normal & active incident persistence, dismissal, reopening, lifecycle append, duplicate polling
    const st1 = createStorage();
    const Engine1 = loadEngine(st1);
    const eng1 = new Engine1({ dialer: "EAST-3", storage: st1 });
    const inc1 = eng1.upsertIncident({
        conditionKey: "2680:LOW_LEADS",
        ruleOwner: "checkCampaignLeadInventory",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "warning",
        label: "LOW LEADS",
        message: "1500 leads remaining.",
        now: t0
    });
    assert.ok(eng1._lastPersistenceStatus && eng1._lastPersistenceStatus.ok === true);
    assert.ok(st1.getItem(eng1.ALERTS_KEY));
    assert.ok(st1.getItem(eng1.INCIDENT_REGISTRY_KEY));

    // Duplicate polling 40 times: inc.history must stay bounded (<= 25)
    for (let i = 1; i <= 40; i++) {
        eng1.upsertIncident({
            conditionKey: "2680:LOW_LEADS",
            ruleOwner: "checkCampaignLeadInventory",
            campaignId: "2680",
            campaignName: "TS FRESH DATA Copy",
            severity: "warning",
            label: "LOW LEADS",
            message: "1500 leads remaining.",
            now: t0 + i * 1000
        });
    }
    const activeInc = eng1.incidentRegistry.active.find(i => i.conditionKey === "2680:LOW_LEADS");
    assert.ok(activeInc.history.length <= 25, "inc.history must be bounded to <= 25");

    // Dismissal + reopening persistence
    eng1.clearAllConfirmedAlerts(ia => ia.conditionKey === "2680:LOW_LEADS");
    const incReopen = eng1.upsertIncident({
        conditionKey: "2680:LOW_LEADS",
        ruleOwner: "checkCampaignLeadInventory",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "LOW LEADS",
        forceRecurrenceOnDismissed: true,
        message: "200 leads remaining.",
        now: t0 + 50000
    });
    assert.strictEqual(incReopen.state, "REOPENED");

    // 13 & 14: Large incident history & reload persistence
    for (let i = 0; i < 60; i++) {
        eng1.history.push({ id: "h_" + i, conditionKey: "c_" + i, message: "msg", timestamp: t0 - i * 1000 });
    }
    eng1.saveState();
    const reloaded1 = new Engine1({ dialer: "EAST-3", storage: st1 });
    assert.ok(reloaded1.incidentRegistry.active.some(i => i.conditionKey === "2680:LOW_LEADS" && i.state === "REOPENED"));
    assert.ok(reloaded1.getAlertLifecycleLog().length >= 3);

    // 7: Storage quota exhaustion on ALERTS_KEY (tight 6000-byte per-key limit with ~24KB extraFields/observations)
    const stTight = createStorage(6000);
    const errorsTight = [];
    const EngineTight = loadEngine(stTight, {
        console: { error: (...a) => errorsTight.push(a.join(" ")), warn: () => {}, log: () => {} }
    });
    const engTight = new EngineTight({ dialer: "EAST-3", storage: stTight });
    engTight.upsertIncident({
        conditionKey: "2680:ABANDON",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "ABANDONED CALLS",
        message: "2 abandoned calls reported · 100.0% FCC.",
        extraFields: {
            observations: Array.from({ length: 100 }, (_, i) => ({ i, pad: "z".repeat(120) })),
            auditTrail: Array.from({ length: 100 }, (_, i) => ({ i, pad: "w".repeat(120) }))
        },
        now: t0
    });
    assert.strictEqual(errorsTight.length, 0, "Compactors must absorb oversized activeAlerts/registry without QuotaExceededError");
    assert.ok(stTight.getItem(engTight.ALERTS_KEY), "Compacted ALERTS_KEY must be persisted");
    assert.strictEqual(engTight._lastPersistenceStatus.localStorageOk, true);

    // 8, 9, 10, 11, 12: All persistence tiers failing -> explicit failure, _lastSaved*Sig NOT advanced, recovery when storage returns
    const stFail = createStorage(Infinity, { failAll: true });
    const errorsFail = [];
    const EngineFail = loadEngine(stFail, {
        console: { error: (...a) => errorsFail.push(a.join(" ")), warn: () => {}, log: () => {} }
    });
    const engFail = new EngineFail({ dialer: "EAST-3", storage: stFail });
    engFail.upsertIncident({
        conditionKey: "2680:FAIL_TEST",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        campaignName: "TS FRESH DATA Copy",
        severity: "critical",
        label: "ABANDONED CALLS",
        message: "Test failure visibility.",
        now: t0
    });
    assert.strictEqual(engFail._lastPersistenceStatus.ok, false);
    assert.strictEqual(engFail._lastPersistenceStatus.localStorageOk, false);
    assert.ok(engFail._lastPersistenceStatus.failedKeys.includes(engFail.ALERTS_KEY));
    assert.ok(errorsFail.length >= 1, "Failed persistence must be visibly logged");
    assert.strictEqual(engFail._lastSavedAlertsSig, undefined, "_lastSavedAlertsSig must NOT advance on failed write");

    // 12: Recovery after storage becomes available again
    stFail.setFailAll(false);
    engFail.saveState();
    assert.strictEqual(engFail._lastPersistenceStatus.ok, true);
    assert.strictEqual(engFail._lastPersistenceStatus.localStorageOk, true);
    assert.ok(stFail.getItem(engFail.ALERTS_KEY));
    assert.ok(engFail._lastSavedAlertsSig);

    // 15 & 16: Chrome storage callback lastError check + partial failure
    let lastErrCbCalled = false;
    const chromeErrors = [];
    const EngineChrome = loadEngine(st1, {
        chrome: {
            runtime: { id: "east3_ext_id", lastError: { message: "QUOTA_BYTES quota exceeded" } },
            storage: {
                local: {
                    set: (_p, cb) => { lastErrCbCalled = true; if (cb) cb(); }
                }
            }
        },
        console: { error: (...a) => chromeErrors.push(a.join(" ")), warn: () => {}, log: () => {} }
    });
    const engChrome = new EngineChrome({ dialer: "EAST-3", storage: st1 });
    engChrome.upsertIncident({
        conditionKey: "2680:CHROME_ERR",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        severity: "warning",
        label: "TEST",
        message: "Chrome callback test",
        now: t0
    });
    assert.strictEqual(lastErrCbCalled, true);
    assert.ok(chromeErrors.some(e => e.includes("QUOTA_BYTES quota exceeded")));

    // 16b: Extension context invalidated before write (chrome.runtime.id undefined) & during write
    const ctxErrors = [];
    const EngineCtx = loadEngine(st1, {
        chrome: {
            runtime: { id: undefined },
            storage: { local: { set: () => { throw new Error("Should not be called when runtime.id is undefined"); } } }
        },
        console: { error: (...a) => ctxErrors.push(a.join(" ")), warn: () => {}, log: () => {} }
    });
    const engCtx = new EngineCtx({ dialer: "EAST-3", storage: st1 });
    engCtx.upsertIncident({
        conditionKey: "2680:CTX_INV",
        ruleOwner: "addCurrentStateAlerts",
        campaignId: "2680",
        severity: "warning",
        label: "TEST",
        message: "Context invalidated guard test",
        now: t0
    });
    assert.strictEqual(ctxErrors.length, 0, "Invalidated context must not throw or log Extension context invalidated");
    assert.strictEqual(engCtx._lastPersistenceStatus.contextInvalidated, true);
    assert.strictEqual(engCtx._lastPersistenceStatus.chromeStorageQueued, false);
    assert.strictEqual(engCtx._lastPersistenceStatus.localStorageOk, true);

    // 17 & 18: End-to-end chain (evaluateOutbound -> processSnapshot -> checkCampaignLeadInventory -> confirmAndTriggerAlert -> pushActiveAlert -> upsertIncident -> saveState)
    const stE2E = createStorage();
    const EngineE2E = loadEngine(stE2E);
    const engE2E = new EngineE2E({ dialer: "EAST-3", storage: stE2E });
    engE2E.processSnapshot({
        campaigns: [{
            id: "2680", name: "TS FRESH DATA Copy", active: true, state: "Active",
            outbound: 100, human: 10, abandoned: 0, contacts: 500, loggedIn: 5
        }],
        queues: [],
        timestamp: t0
    });
    assert.strictEqual(engE2E._lastPersistenceStatus.ok, true);

    console.log("INTELLIGENCE_PERSISTENCE_18_SCENARIO_MATRIX PASSED");
}

run();
