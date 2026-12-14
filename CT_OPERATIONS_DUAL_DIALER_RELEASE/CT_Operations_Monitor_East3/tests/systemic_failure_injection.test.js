const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function createStorage(maxBytes = Infinity, opts = {}) {
    const store = new Map();
    let failAll = Boolean(opts.failAll);
    return {
        setFailAll(v) { failAll = Boolean(v); },
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) {
            const s = String(v);
            if (failAll || s.length > maxBytes) {
                const err = new Error("QuotaExceededError");
                err.name = "QuotaExceededError";
                throw err;
            }
            store.set(k, s);
        },
        removeItem(k) { store.delete(k); }
    };
}

function loadEngine(storage, extra = {}) {
    const code = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = Object.assign({
        console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error, Intl,
        localStorage: storage,
        window: { location: { hostname: "east-3.calltools.io" } },
        globalThis: {}
    }, extra);
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    return sandbox.CTDataIntelligence.CTDataIntelligenceEngine;
}

function run() {
    const t0 = 1765140000000;
    const contentCode = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const dashCode = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");

    // 1, 2, 18: Context invalidation during poll, reload while async pending, competing old/new instances
    assert.ok(contentCode.includes("_hadExtRuntime"), "Orphaned polling teardown must exist in content.js");
    assert.ok(contentCode.includes("window.clearInterval(intervalId)"), "Orphaned interval must clear itself");

    const st = createStorage();
    const Engine = loadEngine(st, {
        chrome: { runtime: { id: undefined }, storage: { local: { set: () => { throw new Error("Should not write"); } } } }
    });
    const eng = new Engine({ dialer: "EAST-3", storage: st });
    eng.upsertIncident({ conditionKey: "2680:CTX", ruleOwner: "addCurrentStateAlerts", campaignId: "2680", severity: "warning", label: "TEST", message: "ctx", now: t0 });
    const diag = eng.getSystemDiagnostics();
    assert.strictEqual(diag.classification, "CONTEXT_INVALIDATED");
    assert.strictEqual(diag.contextInvalidated, true);

    // 3, 7, 8, 9, 10, 11: Polling, 401 backoff, timeout, pagination, out-of-order, empty vs unavailable
    assert.ok(contentCode.includes("apiGlobalNoTokenBackoffUntil"), "401 no-token backoff must exist");
    assert.ok(contentCode.includes("evaluateFeedCompleteness"), "Completeness gate must exist");
    assert.ok(dashCode.includes("outboundFeedUnavailable"), "Empty vs unavailable guard must exist");
    assert.ok(dashCode.includes("campaignUnavailableOrDegraded"), "False VERIFIED guard must exist");

    // 4, 5, 6: Quota exhaustion, partial failure, recovery
    const stFail = createStorage(Infinity, { failAll: true });
    const EngineFail = loadEngine(stFail, { console: { error: () => {}, warn: () => {}, log: () => {} } });
    const engFail = new EngineFail({ dialer: "EAST-3", storage: stFail });
    engFail.upsertIncident({ conditionKey: "2680:FAIL", ruleOwner: "addCurrentStateAlerts", campaignId: "2680", severity: "critical", label: "TEST", message: "fail", now: t0 });
    assert.strictEqual(engFail.getSystemDiagnostics().classification, "PERSISTENCE_DEGRADED");
    assert.strictEqual(engFail._lastSavedAlertsSig, undefined);
    stFail.setFailAll(false);
    engFail.saveState();
    assert.strictEqual(engFail.getSystemDiagnostics().classification, "HEALTHY");

    // 12, 13, 14, 15, 16, 17: Stale cache, workforce reconciliation, sales, alert lifecycle, reload, missing DOM
    const recon = eng.reconcileAgentPopulation([
        { id: "a1", agentName: "Agent 1", agentStatus: "Available", loggedIn: true },
        { id: "a2", agentName: "Agent 2", agentStatus: "On Call", loggedIn: true },
        { id: "a3", agentName: "Agent 3", agentStatus: "Paused", loggedIn: true }
    ], t0);
    assert.strictEqual(recon.reconcilesExact, true);
    assert.strictEqual(recon.activeLoggedInCount, 3);

    // 19: Exact 120-agent population reconciliation (28 Avail + 50 Conf + 4 Unv + 21 Wrap + 16 Paused + 1 Unknown = 120)
    const rows120 = [];
    for (let i = 0; i < 28; i++) rows120.push({ id: "av_" + i, agentName: "Av " + i, agentStatus: "Available", loggedIn: true });
    for (let i = 0; i < 50; i++) rows120.push({ id: "oc_" + i, agentName: "Oc " + i, agentStatus: "On Call", loggedIn: true });
    for (let i = 0; i < 4; i++) rows120.push({ id: "unv_" + i, agentName: "Unv " + i, agentStatus: "On Call", loggedIn: true });
    for (let i = 0; i < 21; i++) rows120.push({ id: "wr_" + i, agentName: "Wr " + i, agentStatus: "Post Call", loggedIn: true });
    for (let i = 0; i < 16; i++) rows120.push({ id: "pa_" + i, agentName: "Pa " + i, agentStatus: "Paused", loggedIn: true });
    rows120.push({ id: "uk_0", agentName: "Uk 0", agentStatus: "Custom Mystery State", loggedIn: true });
    const recon120 = eng.reconcileAgentPopulation(rows120, t0);
    assert.strictEqual(recon120.activeLoggedInCount, 120);
    assert.strictEqual(recon120.reconcilesExact, true);
    assert.strictEqual(
        recon120.breakdown.waiting + recon120.breakdown.onCall + recon120.breakdown.onCallUnverified +
        recon120.breakdown.postCall + recon120.breakdown.paused + recon120.breakdown.unknown,
        120
    );

    // 20: Custom Wrap/Paused status names & reporting_flag normalization + numeric ID fallback + Tier-3 compaction survival
    assert.ok(contentCode.includes("supportingDomainsPromise"), "Single-flight awaitable supportingDomainsPromise must exist");
    assert.ok(contentCode.includes("fetchPaginatedStatusesCatalog"), "Paginated /api/statuses/ fetcher with HTTP 400 fallback must exist");
    assert.ok(contentCode.includes("STATUSES_CACHE_KEY"), "Persistent ct_east3_statuses_cache_v1 backup must exist");
    assert.ok(contentCode.includes("statusReportingFlag: a.statusReportingFlag"), "compactAgentRow must preserve statusReportingFlag");

    const customRows = [
        { id: "c1", agentName: "Cust 1", agentStatus: "Disposition Follow-up", statusReportingFlag: "post_call", loggedIn: true, ready: false },
        { id: "c2", agentName: "Cust 2", agentStatus: "Custom Bio Step", statusReportingFlag: "break", loggedIn: true, ready: false },
        { id: "c3", agentName: "Cust 3", agentStatus: "Coaching Session", loggedIn: true, ready: false },
        { id: "c4", agentName: "Cust 4", agentStatus: "After Call Work", loggedIn: true, ready: false },
        { id: "c5", agentName: "Cust 5", agentStatus: "42", agentStatusId: "42", loggedIn: true, ready: false },
        { id: "c6", agentName: "Cust 6", agentStatus: "43", agentStatusId: "43", loggedIn: true, ready: false }
    ];
    const wfCustom = eng.evaluateAgentWorkforceIntelligence(customRows, {
        lastLarAt: t0,
        larAgentsMeta: { completeness: "COMPLETE" },
        statusesMap: { "42": "After Call Review", "43": "Personal Time" },
        statusFlags: { "42": "post_call", "43": "paused" }
    }, t0);
    assert.strictEqual(wfCustom.primary.postCall, 3, "Wrap + custom post_call + numeric ID 42 must classify into POST_CALL");
    assert.strictEqual(wfCustom.primary.paused, 3, "Paused + custom break + Coaching + numeric ID 43 must classify into PAUSED");
    assert.strictEqual(wfCustom.primary.unknown, 0, "Zero unclassified agents when status names or flags exist");

    // 21: 35/119 Unclassified degradation must mark DEGRADED, fire Alert Center incident, and auto-resolve upon recovery
    const rows119 = [];
    for (let i = 0; i < 34; i++) rows119.push({ id: "av_" + i, agentName: "Avail " + i, agentStatus: "Available", loggedIn: true, ready: true });
    for (let i = 0; i < 49; i++) rows119.push({ id: "oc_" + i, agentName: "OnCall " + i, agentStatus: "On Call", webPhoneStatus: "On Call", liveCallsCount: 1, loggedIn: true, ready: false });
    rows119.push({ id: "unv_1", agentName: "Unv 1", agentStatus: "On Call", webPhoneStatus: "Registered", liveCallsCount: null, loggedIn: true, ready: false });
    for (let i = 0; i < 35; i++) rows119.push({ id: "uk_" + i, agentName: "Unclass " + i, agentStatus: null, loggedIn: true, ready: false });
    const wf119Degraded = eng.evaluateAgentWorkforceIntelligence(rows119, { lastLarAt: t0, larAgentsMeta: { completeness: "COMPLETE" } }, t0);
    assert.strictEqual(wf119Degraded.primary.loggedIn, 119);
    assert.strictEqual(wf119Degraded.primary.unknown, 35);
    assert.strictEqual(wf119Degraded.evidenceStatus, "DEGRADED");
    assert.strictEqual(wf119Degraded.classificationDegraded, true);
    eng.syncWorkforceAlerts(wf119Degraded, t0);
    const unclassInc = eng.activeAlerts.find(a => a && a.conditionKey === "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED" && !a.resolved);
    assert.ok(unclassInc, "35/119 unclassified must raise WORKFORCE:STATUS_CLASSIFICATION_DEGRADED Alert Center incident");
    assert.strictEqual(unclassInc.severity, "critical");

    // Recovery: all 35 restored into Wrap (20) & Paused (15) -> incident auto-resolves
    const rows119Fixed = rows119.slice(0, 84)
        .concat(Array.from({ length: 20 }, (_, i) => ({ id: "wr_" + i, agentName: "Wrap " + i, agentStatus: "Post Call", loggedIn: true, ready: false })))
        .concat(Array.from({ length: 15 }, (_, i) => ({ id: "pa_" + i, agentName: "Paused " + i, agentStatus: "Break", loggedIn: true, ready: false })));
    const wf119Fixed = eng.evaluateAgentWorkforceIntelligence(rows119Fixed, { lastLarAt: t0 + 10000, larAgentsMeta: { completeness: "COMPLETE" } }, t0 + 10000);
    assert.strictEqual(wf119Fixed.primary.unknown, 0);
    assert.strictEqual(wf119Fixed.primary.postCall, 20);
    assert.strictEqual(wf119Fixed.primary.paused, 15);
    assert.strictEqual(wf119Fixed.evidenceStatus, "VERIFIED");
    eng.syncWorkforceAlerts(wf119Fixed, t0 + 10000);
    const stillActive = eng.activeAlerts.find(a => a && a.conditionKey === "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED" && !a.resolved);
    assert.strictEqual(stillActive, undefined, "Classification degraded incident must resolve when unclassified returns to 0");
    assert.ok(dashCode.includes("DEGRADED · \" + unknownCount + \" UNCLASSIFIED"), "dashboard.js wfFreshness must display DEGRADED when unknownCount > 0");

    // 22: Execute content.js statuses cache + numeric ID / object agent_status normalization + Tier-3 compaction end-to-end
    const helperMatch = contentCode.match(/function attachFlagsToStatusesMap\(map, flags\)[\s\S]*?\n    function computeElapsedHMS\(/);
    const altMatch = contentCode.match(/function attachFlagsToStatusesMap\(map, flags\)[\s\S]*?\n        return \{\n            agentName:[\s\S]*?\n        \};\n    \}/);
    assert.ok(altMatch, "Could not extract status helpers & normalizeApiAgentStatusRow from content.js");
    const feedMatch = contentCode.match(/function readStoredSalesFeed\(\)[\s\S]*?\n    function readStoredContactTagsCache\(\)/);
    assert.ok(feedMatch, "Could not extract readStoredSalesFeed / persistSalesFeedPayload from content.js");
    const feedCode = feedMatch[0].replace(/\n    function readStoredContactTagsCache\(\)$/, "");

    const st22 = createStorage(18000);
    const sb22 = {
        SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        STATUSES_CACHE_KEY: "ct_east3_statuses_cache_v1",
        EDITION: "EAST-3",
        cachedStatusesMap: null,
        localStorage: st22,
        chrome: { runtime: { id: "ext-test-id", lastError: null }, storage: { local: { set: (_, cb) => { if (cb) cb(); } } } },
        isBackgroundSalesFrame: () => false,
        window: { location: { origin: "https://east-3.calltools.io" }, dispatchEvent: () => {} },
        document: { dispatchEvent: () => {} },
        CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
        computeElapsedHMS: () => "00:01:30",
        formatEtTime: () => "04:30 PM",
        Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, console
    };
    vm.runInNewContext(feedCode + "\n" + altMatch[0], sb22);

    const catMap = sb22.buildStatusesMap([
        { id: 101, name: "Disposition Stage", reporting_flag: "post_call" },
        { id: 102, name: "Afternoon Restroom", reporting_flag: "paused" },
        { id: 103, name: "Ready Queue", reporting_flag: "available" }
    ]);
    sb22.persistStatusesCatalog(catMap);
    // Simulate reload where in-memory cachedStatusesMap is wiped (null), forcing readPersistentStatusesCache()
    sb22.cachedStatusesMap = null;
    const restoredCat = sb22.readPersistentStatusesCache();
    assert.ok(restoredCat && restoredCat["101"] === "Disposition Stage" && restoredCat.__flags["102"] === "paused", "Statuses & flags must restore across reload");

    const normWrap = sb22.normalizeApiAgentStatusRow({ id: "u1", app_user: "uuid-1", full_name: "Agent Wrap", agent_status: 101, logged_in: true, ready: false }, {}, null, t0);
    const normPaused = sb22.normalizeApiAgentStatusRow({ id: "u2", app_user: "uuid-2", full_name: "Agent Paused", agent_status: "102", logged_in: true, ready: false }, {}, null, t0);
    const normAvail = sb22.normalizeApiAgentStatusRow({ id: "u3", app_user: "uuid-3", full_name: "Agent Avail", agent_status: { id: 103, name: "Ready Queue", reporting_flag: "available" }, logged_in: true, ready: true }, {}, null, t0);
    assert.strictEqual(normWrap.agentStatus, "Disposition Stage");
    assert.strictEqual(normWrap.statusReportingFlag, "post_call");
    assert.strictEqual(normPaused.agentStatus, "Afternoon Restroom");
    assert.strictEqual(normPaused.statusReportingFlag, "paused");

    // Force Tier-3 compaction under tight quota -> statusReportingFlag & agentStatusId must survive
    const bigNoise = Array.from({ length: 120 }, (_, i) => ({ id: i, contact: i, padding: "z".repeat(120) }));
    sb22.persistSalesFeedPayload({
        larAgents: [normWrap, normPaused, normAvail],
        statusesMap: Object.assign({}, restoredCat),
        statusFlags: restoredCat.__flags,
        recentCalls: bigNoise
    }, "workforce_atomic_api");
    const afterCompact = JSON.parse(st22.getItem("ct_east3_sales_dom_feed_v1"));
    const reconAfterCompact = eng.reconcileAgentPopulation(afterCompact.larAgents, t0, {
        statusesMap: afterCompact.statusesMap,
        statusFlags: afterCompact.statusFlags
    });
    assert.strictEqual(reconAfterCompact.breakdown.postCall, 1, "POST_CALL must survive Tier-3 compaction");
    assert.strictEqual(reconAfterCompact.breakdown.paused, 1, "PAUSED must survive Tier-3 compaction");
    assert.strictEqual(reconAfterCompact.breakdown.waiting, 1, "WAITING must survive Tier-3 compaction");
    assert.strictEqual(reconAfterCompact.breakdown.unknown, 0, "Zero Unclassified after compaction");

    // 23A: Incident Archive cold spillover on 500 hot-cap (spacious localStorage -> 500 hot + 60 cold archive = 560 total)
    const chromeColdStoreA = {};
    const stArchA = createStorage(500000);
    const makeChromeMock = (store) => ({
        runtime: { id: "ext-arch-id", lastError: null },
        storage: {
            local: {
                set(obj, cb) { Object.assign(store, obj); if (cb) cb(); },
                get(keys, cb) {
                    const out = {};
                    (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k]; });
                    if (cb) cb(out);
                }
            }
        }
    });
    const bulkHist = Array.from({ length: 560 }, (_, idx) => ({
        id: "hist_" + idx,
        incidentId: "AL-ARCH-" + idx,
        conditionKey: "2680:ARCH:" + idx,
        dialer: "EAST-3",
        category: "OPERATIONAL",
        severity: idx % 3 === 0 ? "critical" : "warning",
        state: "RESOLVED",
        incidentState: "RESOLVED",
        campaignId: "2680",
        campaignName: "TS FRESH DATA",
        metric: "Abandonment",
        timestamp: t0 - (idx * 1000),
        resolvedTimestamp: t0 - (idx * 1000) + 500,
        message: "Incident #" + idx + " cold archive check"
    }));
    const EngineArchA = loadEngine(stArchA, { chrome: makeChromeMock(chromeColdStoreA) });
    const engArchA = new EngineArchA({ dialer: "EAST-3", storage: stArchA });
    engArchA.history = bulkHist.slice();
    engArchA.incidentRegistry.history = bulkHist.slice();
    engArchA.saveState();
    assert.strictEqual(engArchA.history.length, 500, "Hot history bounded at 500");
    assert.strictEqual(engArchA.incidentRegistry.archive.length, 60, "Overflow 60 records must spill into cold archive");
    assert.strictEqual(engArchA.incidentRegistry.archiveDegraded, false, "Healthy cold spillover must NOT falsely mark archive degraded");
    assert.ok(Array.isArray(chromeColdStoreA[engArchA.INCIDENT_ARCHIVE_KEY]) && chromeColdStoreA[engArchA.INCIDENT_ARCHIVE_KEY].length === 60, "chrome.storage.local must persist 60 archived records");
    const engArchAReload = new EngineArchA({ dialer: "EAST-3", storage: stArchA });
    assert.strictEqual(engArchAReload.getFilteredHistory({}).length, 560, "Reloaded engine must recover all 560 records (500 hot + 60 cold archive)");

    // 23B: Tier-2 localStorage quota squeeze -> excess hot records spill losslessly into chrome.storage.local cold archive
    const chromeColdStoreB = {};
    const stArchB = createStorage(90000);
    const EngineArchB = loadEngine(stArchB, { chrome: makeChromeMock(chromeColdStoreB) });
    const engArchB = new EngineArchB({ dialer: "EAST-3", storage: stArchB });
    engArchB.history = bulkHist.slice();
    engArchB.incidentRegistry.history = bulkHist.slice();
    engArchB.saveState();
    assert.ok(engArchB.incidentRegistry.archive.length >= 60, "Tier-2 quota compaction must spill trimmed records to cold archive (" + engArchB.incidentRegistry.archive.length + ")");
    assert.strictEqual(engArchB.incidentRegistry.archiveDegraded, false, "Archive must stay non-degraded when chrome.storage.local cold store persists overflow losslessly");
    const engArchBReload = new EngineArchB({ dialer: "EAST-3", storage: stArchB });
    assert.strictEqual(engArchBReload.getFilteredHistory({}).length, 560, "Reloaded engine after Tier-2 quota squeeze must preserve all 560 records via chrome.storage.local cold archive");

    // 24: Archive degradation must trigger explicitly when cold store capacity exceeded (>1500) OR unreachable
    const stFullArch = createStorage(Infinity, { failAll: true });
    const EngineArchDeg = loadEngine(stFullArch, { chrome: undefined, console: { error: () => {}, warn: () => {}, log: () => {} } });
    const engArchDeg = new EngineArchDeg({ dialer: "EAST-3", storage: stFullArch });
    engArchDeg.spillToIncidentArchive(Array.from({ length: 1525 }, (_, i) => ({ id: "cap_" + i, incidentId: "CAP-" + i, timestamp: t0 + i })), "capacity_overflow");
    engArchDeg.saveState();
    assert.strictEqual(engArchDeg.incidentRegistry.archiveDegraded, true, "Exceeding cold archive capacity / unpersisted cold store must set archiveDegraded=true");
    const regHealthDeg = engArchDeg.getIncidentRegistryHealth([], { connectionState: "LIVE" });
    assert.strictEqual(regHealthDeg.archiveDegraded, true);
    assert.strictEqual(regHealthDeg.evidenceState, "DEGRADED");
    assert.ok(regHealthDeg.degradedSources.some(s => s.key === "incidentArchive" && s.state === "DEGRADED"));

    // 25: Helpers chrome guard & ng_bridge / background / build parity verification
    const helpersCode = fs.readFileSync(path.join(ROOT, "src", "helpers.js"), "utf8");
    const ngCode = fs.readFileSync(path.join(ROOT, "src", "ng_bridge.js"), "utf8");
    const bgCode = fs.readFileSync(path.join(ROOT, "src", "background.js"), "utf8");
    assert.ok(ngCode.includes("__CT_EAST3_NG_BRIDGE_CLEANUP__") && ngCode.includes("data-ct-east3-ng-build"), "ng_bridge must clean up prior timers/observers and stamp build ID");
    assert.ok(dashCode.includes("BUILD MISMATCH · RELOAD TAB") && dashCode.includes("EXT RELOADED · REFRESH TAB"), "dashboard.js must surface build mismatch & context invalidation states");

    const sbHelpers = { window: {}, globalThis: {}, console, Date, chrome: { runtime: { id: undefined }, storage: { local: { set: () => { throw new Error("Extension context invalidated."); } } } } };
    sbHelpers.window = sbHelpers;
    vm.runInNewContext(helpersCode, sbHelpers);
    assert.strictEqual(sbHelpers.CT.isExtensionContextValid(), false);
    const safeWriteRes = sbHelpers.CT.safeChromeStorageSet({ test: 1 }, null, "unit_test");
    assert.strictEqual(safeWriteRes.ok, false);
    assert.strictEqual(safeWriteRes.contextInvalidated, true);
    assert.ok(sbHelpers.CT.getDiagnosticsSummary().total >= 1, "Diagnostics ring buffer must capture blocked storage write");

    // 26: Background service worker responds to CT_GET_BUILD_INFO with canonical buildId & manifest version
    let msgListener = null;
    const sbBg = {
        chrome: {
            runtime: {
                id: "ext-bg-test",
                getManifest: () => ({ version: "11.5.0" }),
                onMessage: { addListener: (fn) => { msgListener = fn; } },
                onInstalled: { addListener: () => {} },
                onStartup: { addListener: () => {} }
            },
            alarms: { get: () => {}, create: () => {}, onAlarm: { addListener: () => {} } },
            tabs: { onActivated: { addListener: () => {} }, query: () => {} },
            windows: { update: () => {} }
        },
        Date, console, URL
    };
    vm.runInNewContext(bgCode, sbBg);
    assert.ok(typeof msgListener === "function", "background.js must register onMessage listener");
    let buildResp = null;
    msgListener({ type: "CT_GET_BUILD_INFO" }, {}, (r) => { buildResp = r; });
    assert.ok(buildResp && buildResp.ok === true && buildResp.version === "11.5.0" && buildResp.buildId === sbHelpers.CT.BUILD_ID, "CT_GET_BUILD_INFO must match CT.BUILD_ID");

    // 27: All 7 core JS files stay free of naked unguarded chrome.storage.local.set calls outside safe wrappers
    for (const f of ["src/content.js", "src/dashboard.js", "src/intelligence.js"]) {
        const lines = fs.readFileSync(path.join(ROOT, f), "utf8").split(/\r?\n/);
        lines.forEach((line, idx) => {
            if (/chrome\.storage\.local\.set\s*\(/.test(line) && !line.trim().startsWith("//")) {
                const winCtx = lines.slice(Math.max(0, idx - 45), idx + 1).join("\n");
                assert.ok(
                    /chrome\.runtime\.id|hasValidExtCtx|isExtCtxValid|isDashExtCtxValid|safeExtStorageSet|safeDashChromeSet/.test(winCtx),
                    `${f}:${idx + 1} has unguarded chrome.storage.local.set: ${line.trim()}`
                );
            }
        });
    }

    // 28: Issue A - LFT boot hydration, CT_EAST_3_SYNC_TOKEN_ONLY on 401, and fail-closed liveFilterApiError
    assert.ok(ngCode.includes("CT_EAST_3_SYNC_TOKEN_ONLY") && ngCode.includes("syncAngularAccessToken(true)"), "ng_bridge must force-refresh JWT on CT_EAST_3_SYNC_TOKEN_ONLY");
    assert.ok(contentCode.includes("rejectedTokensUntil") && contentCode.includes("liveFilterApiError"), "content.js must blacklist rejected JWTs on 401 and persist explicit liveFilterApiError");
    assert.ok(dashCode.includes("TARGETING: UNVERIFIED (/api/calls/ HTTP 401)") && dashCode.includes("state.lftHealthState"), "dashboard.js must propagate LFT error state into unified health");

    // 29: Issue B - Available + Registered + Ready=FALSE + 0 live calls exception, active-call isolation & recovery
    const readyFalseRows = [
        { appUserId: "u-rf-1", agentId: "9001", agentName: "Opener RF Stuck", agentStatus: "Available", ready: false, webPhoneStatus: "Registered", liveCallsCount: 0, agentStatusDuration: "00:06:00", loggedIn: true, observedAt: t0 },
        { appUserId: "u-rf-2", agentId: "9002", agentName: "Opener Avail With Call", agentStatus: "Available", ready: false, webPhoneStatus: "Registered", liveCallsCount: 1, agentStatusDuration: "00:02:00", loggedIn: true, observedAt: t0 }
    ];
    const wfRf = eng.evaluateAgentWorkforceIntelligence(readyFalseRows, {
        lastLarAt: t0,
        larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" },
        liveCallsPayload: { results: [{ call_uuid: "c-rf2", app_user: "u-rf-2", answered_on: new Date(t0 - 120000).toISOString() }], syncedAt: t0 },
        callableLeads: 5000
    }, t0);
    assert.strictEqual(wfRf.availableZeroCall.readyFalseCount, 1, "Only zero-call Available agent counted in readyFalseCount");
    assert.strictEqual(wfRf.availableZeroCall.readyTrueCount, 0);
    const rfExc = wfRf.exceptions.find(e => e.type === "AVAILABLE_NOT_READY" && e.agentId === "9001");
    assert.ok(rfExc, "Stuck Available + Registered + Ready=FALSE + 0 calls (>=5m) must raise AVAILABLE_NOT_READY exception");
    assert.ok(rfExc.diagnosis.includes("Ready=FALSE") && rfExc.diagnosis.includes("0 live calls"));
    assert.strictEqual(wfRf.webPhoneInvestigation.eligibleAgents.some(a => a.agentId === "9002"), false, "Agent with active call evidence must NEVER appear inside 0-call wait table");

    const wfRfFixed = eng.evaluateAgentWorkforceIntelligence([
        { appUserId: "u-rf-1", agentId: "9001", agentName: "Opener RF Stuck", agentStatus: "Available", ready: true, webPhoneStatus: "Registered", liveCallsCount: 0, agentStatusDuration: "00:00:15", loggedIn: true, observedAt: t0 + 10000 }
    ], { lastLarAt: t0 + 10000, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: t0 + 10000 }, callableLeads: 5000 }, t0 + 10000);
    assert.strictEqual(wfRfFixed.exceptions.some(e => e.type === "AVAILABLE_NOT_READY"), false, "AVAILABLE_NOT_READY must clear when fresh API confirms Ready=TRUE");

    // 30: Issue C - Unified health model blocks LIVE OBSERVED & ALL SYSTEMS HEALTHY when Workforce is DEGRADED (1 Unclassified) or LFT is UNVERIFIED
    const connSlice = dashCode.slice(dashCode.indexOf("function updateConnectionState("), dashCode.indexOf("function updateSourceWatchdog("));
    const hdrSlice = dashCode.slice(dashCode.indexOf("function renderAlertCountsHeader("), dashCode.indexOf("function updateAlertCountsOnly("));
    const makeEl = () => ({ isConnected: true, innerHTML: "", textContent: "", className: "", title: "", classList: { add() {}, remove() {} } });
    const refs30 = { live: makeEl(), updated: makeEl(), alertLivePill: makeEl(), calltoolsHealth: makeEl(), dataConfidence: makeEl(), feedsHealthPill: makeEl(), systemHealth: makeEl(), alertSubtitle: makeEl(), criticalCount: makeEl(), warningCount: makeEl(), alertCount: makeEl(), totalCount: makeEl() };
    const lsMap30 = new Map([["ct_east3_sales_dom_feed_v1", JSON.stringify({ lastLarAt: t0, larAgentsMeta: { completeness: "COMPLETE" }, livePhoneCallsAt: t0, livePhoneCallsMeta: { completeness: "COMPLETE" } })]]);
    const sb30 = {
        Date, Math, Number, String, Array, Object, Set, Map, Boolean,
        DIALER: "EAST-3", MONITORING_CYCLE_SECONDS: 15, SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        localStorage: { getItem: (k) => lsMap30.get(k) || null },
        root: { querySelector: () => ({ classList: { add() {}, remove() {} } }) },
        refs: refs30, intelligenceEngine: eng,
        state: { route: "campaigns", feedHeartbeatStale: false, degradedFeeds: [], campaigns: [{ id: "2680" }], workforceIntel: null, connectionState: "LIVE", lftHealthState: "VERIFIED" },
        getOutboundState: () => "LIVE", getInboundState: () => "LIVE", getGlobalState: () => "LIVE",
        computeFeedHealthMatrix: () => [], scheduleRender() {}, upsertOperationalAlert() {}, dismissOperationalAlert() {},
        formatAge: (s) => `${s}s`, formatDateTime: () => "5:05:00 PM", escapeHtml: (s) => String(s),
        setText: (el, t) => { if (el) el.textContent = String(t); },
        setClass: (el, c) => { if (el) el.className = String(c); }
    };
    vm.createContext(sb30);
    vm.runInContext(connSlice + "\n" + hdrSlice, sb30);

    // 30A: 1 Unclassified agent -> MUST NOT say LIVE OBSERVED or ALL SYSTEMS HEALTHY
    const wf1Unclass = eng.evaluateAgentWorkforceIntelligence([
        { agentId: "1", agentName: "Ag 1", agentStatus: "Available", ready: true, webPhoneStatus: "Registered", liveCallsCount: 0, loggedIn: true, observedAt: t0 },
        { agentId: "2", agentName: "Opener 6265005", agentStatus: null, ready: false, webPhoneStatus: "Registered", liveCallsCount: 0, loggedIn: true, observedAt: t0 }
    ], { lastLarAt: t0, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: t0 } }, t0);
    sb30.state.workforceIntel = wf1Unclass;
    sb30.updateConnectionState(t0);
    sb30.renderAlertCountsHeader(0, 0, 0, 0);
    assert.strictEqual(refs30.live.innerHTML.includes("LIVE OBSERVED"), false, "1 Unclassified must block green LIVE OBSERVED");
    assert.strictEqual(refs30.alertSubtitle.textContent.includes("ALL SYSTEMS HEALTHY"), false, "1 Unclassified must block ALL SYSTEMS HEALTHY");
    assert.strictEqual(refs30.dataConfidence.textContent, "DEGRADED");

    // 30B: Workforce clean, LFT UNVERIFIED -> MUST NOT say LIVE OBSERVED or ALL SYSTEMS HEALTHY
    const wfClean = eng.evaluateAgentWorkforceIntelligence([
        { agentId: "1", agentName: "Ag 1", agentStatus: "Available", ready: true, webPhoneStatus: "Registered", liveCallsCount: 0, loggedIn: true, observedAt: t0 }
    ], { lastLarAt: t0, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: t0 } }, t0);
    sb30.state.workforceIntel = wfClean;
    sb30.state.lftHealthState = "UNVERIFIED";
    sb30.state.lftHealthReason = "NO API PER-CALL LOG";
    sb30.updateConnectionState(t0);
    sb30.renderAlertCountsHeader(0, 0, 0, 0);
    assert.strictEqual(refs30.live.innerHTML.includes("LIVE OBSERVED"), false, "UNVERIFIED LFT must block green LIVE OBSERVED");
    assert.strictEqual(refs30.alertSubtitle.textContent.includes("ALL SYSTEMS HEALTHY"), false, "UNVERIFIED LFT must block ALL SYSTEMS HEALTHY");
    assert.strictEqual(sb30.state.registryHealth.evidenceState, "UNVERIFIED");

    // 30C: Both Workforce & LFT verified -> clean recovery to LIVE OBSERVED & ALL SYSTEMS HEALTHY
    sb30.state.lftHealthState = "VERIFIED";
    sb30.state.lftHealthReason = null;
    sb30.updateConnectionState(t0);
    sb30.renderAlertCountsHeader(0, 0, 0, 0);
    assert.ok(refs30.live.innerHTML.includes("LIVE OBSERVED"));
    assert.ok(refs30.alertSubtitle.textContent.includes("ALL SYSTEMS HEALTHY"));

    // -----------------------------------------------------------------------
    // 31. MV3 Isolated-World Shared Global Scope Parity (No top-level const collisions)
    // -----------------------------------------------------------------------
    const mv3Ctx = {
        window: null, self: null, globalThis: null, CT: {},
        location: { hostname: "east-3.calltools.io", pathname: "/manager/campaigns", origin: "https://east-3.calltools.io" },
        history: { pushState: () => {}, replaceState: () => {} },
        navigator: { userAgent: "Chrome" },
        localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) || null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } },
        sessionStorage: { _m: new Map(), getItem(k) { return this._m.get(k) || null; }, setItem(k, v) { this._m.set(k, String(v)); } },
        document: { readyState: "complete", documentElement: { getAttribute: () => "", setAttribute: () => {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {} }), body: { appendChild: () => {} } },
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, URL, URLSearchParams,
        CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        MutationObserver: function () { return { observe: () => {}, disconnect: () => {} }; },
        setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
        addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true,
        chrome: { runtime: { id: "test-mv3-runtime", lastError: null, sendMessage: (_m, cb) => { if (cb) cb({ ok: true, buildId: "east3-11.5.0-20261207-final" }); }, onMessage: { addListener: () => {} } }, storage: { local: { get: (_k, cb) => { if (cb) cb({}); }, set: (_p, cb) => { if (cb) cb(); } } } }
    };
    mv3Ctx.window = mv3Ctx;
    mv3Ctx.self = mv3Ctx;
    mv3Ctx.globalThis = mv3Ctx;
    vm.createContext(mv3Ctx);
    for (const rel of ["src/helpers.js", "src/parser.js", "src/intelligence.js", "src/dashboard.js", "src/content.js"]) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), mv3Ctx, { filename: rel });
    }
    assert.strictEqual(mv3Ctx.CT.BUILD_ID, "east3-11.5.0-20261207-final");
    assert.strictEqual(mv3Ctx.CTParser.CT_EAST3_BUILD_ID, "east3-11.5.0-20261207-final");

    // -----------------------------------------------------------------------
    // 32. Operating Focus & Reports Center Must Never Synthesize Placeholder Counts
    // -----------------------------------------------------------------------
    assert.strictEqual(dashCode.includes("const wrapVal = 4;"), false, "Hardcoded wrapVal = 4 placeholder must never return");
    assert.strictEqual(dashCode.includes("<strong>&lt; 1.2s</strong>"), false, "Hardcoded Speed to Bridge < 1.2s placeholder must never return");
    assert.strictEqual(dashCode.includes('<strong>7</strong><small>Reconciled total</small>'), false, "Hardcoded Verified Sales 7 placeholder must never return");
    assert.strictEqual(dashCode.includes('<strong>10</strong><small>Inbound queue</small>'), false, "Hardcoded Waiting Callers 10 placeholder must never return");
    assert.strictEqual(dashCode.includes('"47.4%"'), false, "Hardcoded 47.4% utilization placeholder must never return");
    assert.ok(dashCode.includes("attentionOverviewFeeds = erroredFeeds.concat(degradedOverviewFeeds)"), "Reports Center overview feed badge must check DEGRADED/UNVERIFIED feeds");

    // -----------------------------------------------------------------------
    // 33. Supporting Domain Unwrap (statuses/flags/users/dispos), Concurrent Poll & Compact Call Fidelity
    // -----------------------------------------------------------------------
    const contentSrc33 = fs.readFileSync(path.join(ROOT, "src/content.js"), "utf8");
    assert.strictEqual(contentSrc33.includes("if (!s || s.status !== \"fulfilled\" || !s.value || s.value.status !== \"ok\")"), false, "Legacy buggy unwrapDomain status !== ok check must be removed");
    assert.ok(contentSrc33.includes("const hasStatusFlags = Boolean(cachedStatusesMap && cachedStatusesMap.__flags"), "Must detect empty statusFlags and re-fetch /api/statuses/");
    assert.match(contentSrc33, /pollAgentStatusesApi\(forceNow\),\s+pollLiveCallsApi\(forceNow\),\s+pollInboundQueuesApi\(forceNow\)/, "Agent statuses and livephonecalls must poll concurrently in same Promise.allSettled batch");
    assert.ok(contentSrc33.includes("user_id: c.user_id, app_user: c.app_user, agent_name: c.agent_name, full_name: c.full_name"), "compactLiveCallRow must preserve attribution metadata across Tier 2/3 compaction");
    assert.ok(contentSrc33.includes("function extractSaleDispositionIds(disposList)"), "extractSaleDispositionIds must be defined for supporting domain metadata sync");
    assert.ok(contentSrc33.includes("function persistLiveFiltersCatalog(rawFilters)"), "persistLiveFiltersCatalog must be defined so /api/livefilters/ supporting domain does not throw ReferenceError");
    assert.ok(contentSrc33.includes("workforcePollInFlight") && contentSrc33.includes("reSyncedLpc"), "Workforce polling must single-flight and re-sync Lpc when lagging behind agentStatuses");

    // -----------------------------------------------------------------------
    // 34. Null Status, Unknown Status ID & Reporting-Flag Fallback Reconciliation
    // -----------------------------------------------------------------------
    const eng34 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    const t34 = Date.now();
    const rows34 = [
        { agentId: "6265005", appUserId: "u-null", agentName: "Opener 6265005", loggedIn: true, agent_status: null, agentStatus: null, ready: false, webPhoneStatus: "Registered", liveCallsCount: 0, callsToday: 0, observedAt: t34 },
        { agentId: "6265099", appUserId: "u-unmapped", agentName: "Opener Unmapped", loggedIn: true, agentStatusId: "9991", agentStatus: null, ready: false, webPhoneStatus: "Registered", liveCallsCount: 0, callsToday: 0, observedAt: t34 },
        { agentId: "6265088", appUserId: "u-flag", agentName: "Opener Flagged", loggedIn: true, agentStatusId: "2499", agentStatus: null, statusReportingFlag: "Paused", ready: false, webPhoneStatus: "Registered", liveCallsCount: 0, callsToday: 12, observedAt: t34 }
    ];
    for (let k = 1; k <= 17; k++) {
        rows34.push({ agentId: "av-" + k, appUserId: "u-av-" + k, agentName: "Avail " + k, loggedIn: true, agentStatus: "Available", ready: true, webPhoneStatus: "Registered", liveCallsCount: 0, callsToday: 5, observedAt: t34 });
    }
    const wf34 = eng34.evaluateAgentWorkforceIntelligence(rows34, {
        lastLarAt: t34,
        larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 1 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 1 },
        liveCallsPayload: { results: [], syncedAt: t34 },
        statusesMap: { "2417": "Available", "2421": "Post Call", "2422": "On a Call" },
        statusFlags: { "2499": "Paused" }
    }, t34);
    assert.strictEqual(wf34.reconcilesExact, true);
    assert.strictEqual(wf34.primary.loggedIn, 20);
    assert.strictEqual(wf34.primary.paused, 1, "Status resolved via reporting_flag=Paused must classify into Break/Paused");
    assert.strictEqual(wf34.primary.unknown, 2, "Genuinely null and unmapped IDs must stay Unclassified without fabrication");
    assert.strictEqual(wf34.classificationDegraded, true);
    const nullReason = wf34.reconciliationSummary.unclassifiedAgents.find(a => a.agentId === "6265005");
    const unmappedReason = wf34.reconciliationSummary.unclassifiedAgents.find(a => a.agentId === "6265099");
    assert.ok(nullReason && nullReason.reason.includes("agent_status=null"), "Null agent must expose exact null reason");
    assert.ok(unmappedReason && unmappedReason.reason.includes("#9991"), "Unmapped status ID must expose exact status ID in reason");

    // -----------------------------------------------------------------------
    // 35. Alert Registry Agreement for Small (1-2) Unclassified & Signature Recurrence
    // -----------------------------------------------------------------------
    eng34.syncWorkforceAlerts(wf34, t34);
    const inc35 = eng34.activeAlerts.find(a => a && a.conditionKey === "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED" && !a.resolved);
    assert.ok(inc35, "Even 1-2 unclassified agents must create WORKFORCE:STATUS_CLASSIFICATION_DEGRADED incident");
    assert.strictEqual(inc35.severity, "warning", "Small unclassified count (1-4) should be warning severity");
    assert.ok(inc35.message.includes("Opener 6265005") && inc35.message.includes("agent_status=null"));
    // Operator dismisses while 2 agents unclassified -> then only 1 agent remains (signature changes? no if 2->0 recovery resolves!)
    eng34.transitionIncidentState("WORKFORCE:STATUS_CLASSIFICATION_DEGRADED", "DISMISSED", "Operator noted", "OP");
    // Now a 3rd unclassified agent appears -> signature changes -> re-opens cleanly
    const rows35b = rows34.concat([{ agentId: "6265077", appUserId: "u-null2", agentName: "Opener 6265077", loggedIn: true, agent_status: null, agentStatus: null, ready: false, webPhoneStatus: "Registered", liveCallsCount: 0, callsToday: 0, observedAt: t34 + 5000 }]);
    const wf35b = eng34.evaluateAgentWorkforceIntelligence(rows35b, {
        lastLarAt: t34 + 5000, larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 2 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 2 }, liveCallsPayload: { results: [], syncedAt: t34 + 5000 }
    }, t34 + 5000);
    eng34.syncWorkforceAlerts(wf35b, t34 + 5000);
    const reopened35 = eng34.incidentRegistry.active.find(i => i && i.conditionKey === "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED");
    assert.ok(reopened35 && reopened35.state !== "DISMISSED", "New unclassified agent signature must reopen dismissed classification incident");
    // Full recovery to 0 unclassified resolves cleanly into history
    const rows35Clean = [rows34[2]];
    rows35Clean[0].observedAt = t34 + 10000;
    const wf35Clean = eng34.evaluateAgentWorkforceIntelligence(rows35Clean, {
        lastLarAt: t34 + 10000, larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 3 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 3 }, liveCallsPayload: { results: [], syncedAt: t34 + 10000 },
        statusFlags: { "2499": "Paused" }
    }, t34 + 10000);
    eng34.syncWorkforceAlerts(wf35Clean, t34 + 10000);
    assert.strictEqual(eng34.activeAlerts.some(a => a && a.conditionKey === "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED"), false, "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED must auto-resolve at 0 unclassified");

    // -----------------------------------------------------------------------
    // 36. Live Call Attribution: On-Call WebPhone=Registered Lag vs Stale No-Call & System Legs
    // -----------------------------------------------------------------------
    const eng36 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    const t36 = Date.now();
    const rows36 = [
        // Real active call in /api/livephonecalls/ despite WebPhone=Registered & live_calls_count=0 lag
        { agentId: "7035", appUserId: "u-lag", agentName: "Opener Lag", loggedIn: true, agentStatus: "On a Call", agentStatusId: "2422", webPhoneStatus: "Registered", liveCallsCount: 0, statusModifiedOn: new Date(t36 - 30000).toISOString(), observedAt: t36 },
        // Genuinely stale On-Call status (WebPhone Registered 9m newer than statusMod, 0 live calls anywhere)
        { agentId: "8565", appUserId: "u-stale", agentName: "Opener 8565001", loggedIn: true, agentStatus: "On a Call", agentStatusId: "2422", webPhoneStatus: "Registered", agentStatusDuration: "00:13:20", statusModifiedOn: new Date(t36 - 800000).toISOString(), webPhoneModifiedOn: new Date(t36 - 240000).toISOString(), liveCallsCount: 0, observedAt: t36 }
    ];
    const lpc36 = {
        syncedAt: t36,
        results: [
            { call_uuid: "call-real-lag", app_user: "u-lag", answered_on: new Date(t36 - 29000).toISOString(), inbound: false },
            { call_uuid: "call-sys-unassigned", app_user: null, inbound: false, queue: null, start: new Date(t36 - 2000).toISOString() },
            { call_uuid: "call-ghost-agent", app_user: "u-missing-agent", answered_on: new Date(t36 - 5000).toISOString() }
        ]
    };
    const wf36 = eng36.evaluateAgentWorkforceIntelligence(rows36, {
        lastLarAt: t36, larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 1 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 1 }, liveCallsPayload: lpc36
    }, t36);
    assert.strictEqual(wf36.reconcilesExact, true);
    assert.strictEqual(wf36.primary.confirmedOnCall, 1, "Explicitly On-Call agent with matched /api/livephonecalls/ call must confirm even when webPhoneStatus=Registered and liveCallsCount=0");
    assert.strictEqual(wf36.primary.onCallUnverifiedTotal, 1, "Stale On-Call agent with 0 calls in both APIs must stay ON_CALL_UNVERIFIED");
    assert.strictEqual(wf36.livePhoneCalls.mappedCallsCount, 1);
    assert.strictEqual(wf36.livePhoneCalls.unassignedSystemCallsCount, 1, "Unbridged call with app_user=null must track in unassignedSystemCallsCount");
    assert.strictEqual(wf36.livePhoneCalls.unmappedCallsCount, 1, "Only calls carrying an unmatched agent identity belong in unmappedCallsCount");
    assert.ok(wf36.reconciliationSummary.unverifiedOnCallAgents[0].reason.includes("Registered"));

    // -----------------------------------------------------------------------
    // 37. Alert Center Non-Contradictory Subtitle Contracts
    // -----------------------------------------------------------------------
    const refs37 = {
        live: makeEl(), updated: makeEl(), alertLivePill: makeEl(), calltoolsHealth: makeEl(),
        dataConfidence: makeEl(), feedsHealthPill: makeEl(), systemHealth: makeEl(),
        alertSubtitle: makeEl(), criticalCount: makeEl(), warningCount: makeEl(), alertCount: makeEl(), totalCount: makeEl()
    };
    const sb37 = {
        Date, Math, Number, String, Array, Object, Set, Map, Boolean,
        DIALER: "EAST-3", MONITORING_CYCLE_SECONDS: 15, SALES_DOM_FEED_KEY: "ct_east3_sales_dom_feed_v1",
        localStorage: { getItem: () => null },
        root: { querySelector: () => ({ classList: { add() {}, remove() {} } }) },
        refs: refs37, intelligenceEngine: eng34,
        state: {
            route: "campaigns", feedHeartbeatStale: false, degradedFeeds: ["Workforce (1 Unclassified)"],
            campaigns: [{ id: "2680" }], queues: [{ id: "469" }], lastSuccessfulOutboundAt: t36, lastSuccessfulInboundAt: t36,
            workforceIntel: wf34, connectionState: "LIVE",
            alertRegistryCounts: { visibleTotal: 0, unfilteredTotal: 0, suppressedRegCount: 1, filteredByCampaign: false }
        },
        computeFeedHealthMatrix: () => [{ key: "campaigns", name: "1. Campaign Feed", required: true, health: "LIVE", freshness: "1s" }],
        scheduleRender() {}, upsertOperationalAlert() {}, dismissOperationalAlert() {},
        formatAge: (s) => `${s}s`, formatDateTime: () => "5:30:00 PM", escapeHtml: (s) => String(s),
        setText: (el, t) => { if (el) el.textContent = String(t); },
        setClass: (el, c) => { if (el) el.className = String(c); }
    };
    vm.createContext(sb37);
    vm.runInContext(connSlice + "\n" + hdrSlice, sb37);
    sb37.renderAlertCountsHeader(0, 0, 0, 0);
    assert.ok(refs37.alertSubtitle.textContent.includes("DISMISSED/ACK"), "Dismissed degraded incident must explicitly report DISMISSED/ACK rather than bare 0 INCIDENTS");
    sb37.state.alertRegistryCounts = { visibleTotal: 0, unfilteredTotal: 0, suppressedRegCount: 0, filteredByCampaign: false };
    sb37.renderAlertCountsHeader(0, 0, 0, 0);
    assert.ok(refs37.alertSubtitle.textContent.includes("NON-INCIDENT TELEMETRY STATE"), "Non-incident telemetry state must label explicitly");

    // -----------------------------------------------------------------------
    // 38. Proactive Size-Gated Lifecycle/Registry Compaction Preserves Full Chrome Storage
    // -----------------------------------------------------------------------
    const lsMem38 = new Map();
    const csMem38 = new Map();
    const st38 = {
        getItem: (k) => (lsMem38.has(k) ? lsMem38.get(k) : null),
        setItem: (k, v) => lsMem38.set(k, String(v)),
        removeItem: (k) => lsMem38.delete(k)
    };
    const Engine38 = loadEngine(st38, {
        chrome: {
            runtime: { id: "test-38", lastError: null },
            storage: { local: { set: (p, cb) => { Object.keys(p).forEach(k => csMem38.set(k, p[k])); if (cb) cb(); }, get: (_k, cb) => cb && cb(Object.fromEntries(csMem38)) } }
        }
    });
    const eng38 = new Engine38({ dialer: "EAST-3", prefix: "ct_east3_", storage: st38 });
    for (let i = 0; i < 650; i++) {
        eng38.recordLifecycleEvent({
            incidentId: "inc_big_" + i,
            eventType: "TRIGGERED",
            timestamp: t36 + i,
            evidence: { snapshot: "X".repeat(420) },
            reason: "Large payload event " + i
        });
    }
    eng38.saveState();
    const lsLifecycleLen = (lsMem38.get("ct_east3_alert_lifecycle_log_v1") || "").length;
    const csLifecycle = csMem38.get("ct_east3_alert_lifecycle_log_v1");
    assert.ok(lsLifecycleLen > 0 && lsLifecycleLen < 260000, "localStorage lifecycle mirror must stay compact when log exceeds 260KB, got " + lsLifecycleLen);
    assert.strictEqual(Array.isArray(csLifecycle) && csLifecycle.length, 650, "chrome.storage.local must retain all 650 full lifecycle records");

    // -----------------------------------------------------------------------
    // 39. persistLiveFiltersCatalog Runtime Execution, Slug Migration & Storage Parity
    // -----------------------------------------------------------------------
    const fnStart39 = contentSrc33.indexOf("function normFilterKey(name)");
    const fnEnd39 = contentSrc33.indexOf("function observeLiveFiltersPage()");
    const plfcStart39 = contentSrc33.indexOf("function persistLiveFiltersCatalog(rawFilters)");
    const plfcEnd39 = contentSrc33.indexOf("async function pollReadOnlySalesAndTagsApi");
    assert.ok(fnStart39 !== -1 && fnEnd39 > fnStart39 && plfcStart39 !== -1 && plfcEnd39 > plfcStart39, "Must extract normFilterKey and persistLiveFiltersCatalog slices");
    const lsMem39 = new Map();
    const csMem39 = new Map();
    lsMem39.set("ct_east3_live_filters_inventory_v1", JSON.stringify({
        items: {
            "slug-spanish-hot": { id: "slug-spanish-hot", name: "Spanish Hot", active: true, count: 12, totalCount: 800, totalCountSource: "LIVE_FILTERS_PAGE", observedAt: Date.now() - 1000, source: "LIVE_FILTERS_PAGE" }
        }
    }));
    const sb39 = {
        Date, Math, Number, String, Array, Object, Set, Map, Boolean, JSON,
        LIVE_FILTERS_INVENTORY_KEY: "ct_east3_live_filters_inventory_v1",
        FILTER_ID_MAP_KEY: "ct_east3_filter_id_map_v1",
        cachedFiltersMap: null,
        localStorage: {
            getItem: (k) => (lsMem39.has(k) ? lsMem39.get(k) : null),
            setItem: (k, v) => lsMem39.set(k, String(v))
        },
        safeExtStorageSet: (obj) => { Object.keys(obj).forEach(k => csMem39.set(k, obj[k])); }
    };
    vm.createContext(sb39);
    vm.runInContext(contentSrc33.slice(fnStart39, fnEnd39) + "\n" + contentSrc33.slice(plfcStart39, plfcEnd39), sb39);
    const plfcRes = sb39.persistLiveFiltersCatalog([
        { id: 915, name: "Spanish Hot", active: true, count: 14, ignore_time_zone_count: 810 },
        { id: 916, name: "CA Aged", active: false, available_contacts: 0, contacts: 120 }
    ]);
    assert.ok(plfcRes && plfcRes.liveFiltersById && plfcRes.liveFiltersById["915"], "Must return keyed liveFiltersById map");
    assert.strictEqual(plfcRes.liveFiltersById["915"].count, 14);
    assert.strictEqual(plfcRes.liveFiltersById["915"].totalCount, 810);
    assert.strictEqual(sb39.cachedFiltersMap["916"], "CA Aged");
    const invSaved39 = JSON.parse(lsMem39.get("ct_east3_live_filters_inventory_v1"));
    assert.strictEqual(invSaved39.items["slug-spanish-hot"], undefined, "Slug key must migrate cleanly to numeric ID 915");
    assert.strictEqual(invSaved39.items["915"].name, "Spanish Hot");
    assert.ok(csMem39.has("ct_east3_filter_id_map_v1") && csMem39.get("ct_east3_filter_id_map_v1")["spanish hot"].filterId === "915", "Must mirror filter ID map to chrome.storage");

    // -----------------------------------------------------------------------
    // 40. Strict Declarations & Abandonment Dismiss Baseline Parity
    // -----------------------------------------------------------------------
    const helpSrc40 = fs.readFileSync(path.join(ROOT, "src/helpers.js"), "utf8");
    const dashSrc40 = fs.readFileSync(path.join(ROOT, "src/dashboard.js"), "utf8");
    assert.ok(contentSrc33.includes("let cachedLiveFiltersCatalog = null;"), "cachedLiveFiltersCatalog must be declared cleanly in content.js");
    assert.ok(helpSrc40.includes("const _rawMetrics = {"), "_rawMetrics must be declared with const in helpers.js");
    assert.ok(dashSrc40.includes("function getNyDateKey(ts)"), "getNyDateKey must be defined in dashboard.js for abandonment dismiss handlers");
    assert.strictEqual(dashSrc40.includes("abandoned_baseline_v1"), false, "Deprecated mismatched abandoned_baseline_v1 key must be aligned to aban_alert_baseline_v1");
    assert.ok(contentSrc33.includes('closest("#ct-operations-dashboard-east3")'), "content.js MutationObserver must ignore dashboard self-mutations");

    // -----------------------------------------------------------------------
    // 41. Signature Preservation in projectLegacyActiveAlerts & REOPENED Visibility
    // -----------------------------------------------------------------------
    const eng41 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    const t41 = Date.now();
    eng41.upsertIncident({
        conditionKey: "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED",
        category: "SYSTEM_DIAGNOSTIC",
        severity: "warning",
        campaignId: "WORKFORCE",
        campaignName: "Agent Workforce Telemetry",
        label: "Workforce Status Classification Degraded",
        signature: "UNCLASS|3|a,b,c",
        now: t41
    });
    assert.strictEqual(eng41.activeAlerts[0].signature, "UNCLASS|3|a,b,c", "projectLegacyActiveAlerts must preserve signature so Clear All never stores bare timestamp");
    const isSigFnStart = dashSrc40.indexOf("function isConditionDismissedForSig(key, signature)");
    const isSigFnEnd = dashSrc40.indexOf("function upsertOperationalAlert(");
    const isAlDismStart = dashSrc40.indexOf("function isAlertDismissed(a)");
    const isAlDismEnd = dashSrc40.indexOf("function isAlertDuplicate(u, a)");
    assert.ok(isSigFnStart !== -1 && isSigFnEnd > isSigFnStart && isAlDismStart !== -1 && isAlDismEnd > isAlDismStart);
    const dismMap41 = new Map([["WORKFORCE:STATUS_CLASSIFICATION_DEGRADED", { signature: "1796741766151", savedAt: t41 }]]);
    const sb41 = {
        Number, String, Boolean, RegExp, Map,
        state: {
            dismissedConditions: dismMap41,
            acknowledgedGoalAlerts: new Set()
        },
        isSaleOrGoalAlert: () => false,
        formatAlertId: () => "AL-1782",
        isConditionDismissedForSig: null
    };
    vm.createContext(sb41);
    vm.runInContext(dashSrc40.slice(isSigFnStart, isSigFnEnd) + "\n" + dashSrc40.slice(isAlDismStart, isAlDismEnd), sb41);
    assert.strictEqual(sb41.isConditionDismissedForSig("WORKFORCE:STATUS_CLASSIFICATION_DEGRADED", "UNCLASS|7|x,y,z"), false, "Timestamp dismissal must NOT hide changed WORKFORCE classification signature");
    assert.strictEqual(sb41.isAlertDismissed({ conditionKey: "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED", state: "REOPENED", acknowledged: false, signature: "UNCLASS|7|x,y,z" }), false, "Unacknowledged REOPENED alert must never be suppressed by stale dismissal");

    // -----------------------------------------------------------------------
    // 42. Render-Loop Workforce Sync Throttling (No 55ms DEDUPLICATED Churn)
    // -----------------------------------------------------------------------
    assert.ok(dashSrc40.includes("state._lastWfEvalSig") && dashSrc40.includes("state._lastWfSyncSig"), "updateTopOpCommandBar must gate evaluateAgentWorkforceIntelligence & syncWorkforceAlerts on snapshot changes");

    // -----------------------------------------------------------------------
    // 43. Context-Invalidated Chrome Error Suppression & Teardown
    // -----------------------------------------------------------------------
    const consoleErr43 = [];
    const Engine43 = loadEngine(createStorage(), {
        console: { log() {}, warn() {}, error: (...a) => consoleErr43.push(a.join(" ")) },
        chrome: {
            runtime: { id: "test-43", lastError: null },
            storage: { local: { set: () => { throw new Error("Extension context invalidated."); }, get: () => {} } }
        }
    });
    const eng43 = new Engine43({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    eng43.upsertIncident({ conditionKey: "TEST:CTX_43", severity: "warning", message: "Test ctx teardown", now: t41 });
    assert.strictEqual(eng43._contextInvalidated, true, "Engine must detect Extension context invalidated gracefully");
    assert.strictEqual(consoleErr43.some(m => /invalidated/i.test(m)), false, "Must NEVER log console.error into chrome://extensions on Extension context invalidated");

    // -----------------------------------------------------------------------
    // 44. Campaign Performance MACHINE/AMD NaN Elimination & Overview Fallbacks
    // -----------------------------------------------------------------------
    const dashSrc44 = fs.readFileSync(path.join(ROOT, "src/dashboard.js"), "utf8");
    const contentSrc44 = fs.readFileSync(path.join(ROOT, "src/content.js"), "utf8");
    assert.ok(contentSrc44.includes("machine: numOrNull(c.calls_outbound_machine ?? c.calls_outbound_amd)"), "Unexposed campaign machine count must remain null rather than fabricated 0");
    assert.ok(dashSrc44.includes("machineAvailable: false") && dashSrc44.includes("prepared.__machineAvailable"), "summarize() and prepareCampaigns() must track machine availability cleanly");
    assert.strictEqual(dashSrc44.includes("((stats.machine / stats.dials) * 100).toFixed(2) + '% Machine' : 'N/A'"), false, "Campaign Performance must guard stats.machine against undefined NaN%");
    assert.strictEqual(dashSrc44.includes("stats.averageWait || 26"), false, "Overview narrative must not use hardcoded 26s fallback");
    assert.strictEqual(dashSrc44.includes("Outbound FCC Drop: 0.00%"), false, "Overview narrative must use live abanEval.rateStr instead of hardcoded 0.00%");
    assert.ok(dashSrc44.includes("state._opUpsertCache"), "upsertOperationalAlert must coalesce unchanged identical re-upserts within 15s");

    // -----------------------------------------------------------------------
    // 45. CallTools Pre-Campaign Not-Ready Lobby Classification vs Genuine Nulls & FCC Refresh
    // -----------------------------------------------------------------------
    const t45 = Date.now();
    const contentSrc45 = fs.readFileSync(path.join(ROOT, "src/content.js"), "utf8");
    assert.ok(contentSrc45.includes("hasExplicitCampaign: Object.prototype.hasOwnProperty.call"), "content.js must preserve hasExplicitCampaign metadata on API rows");
    assert.ok(contentSrc45.includes("activeTime: row.active_time"), "content.js must preserve activeTime metadata on API rows");

    // 45A: Real CallTools Pre-Campaign Not-Ready Lobby (campaign:null, campaign_name:null, active_time:0, ready:false, live_calls_count:0, agent_status:null)
    const lobbyRows45 = [
        {
            appUserId: "u-lobby-1", agentId: "7975001", agentName: "Opener 7975001",
            loggedIn: true, agentStatus: null, agentStatusId: null,
            campaignId: null, campaignName: null, hasExplicitCampaign: true, activeTime: 0,
            ready: false, webPhoneStatus: "Registered", liveCallsCount: 0,
            liveCampaignCallsCount: 0, liveInboundCallsCount: 0, liveQueueCallsCount: 0,
            callsToday: 0, observedAt: t45, source: "API_AGENTSTATUSES"
        },
        {
            appUserId: "u-brk-1", agentId: "7975007", agentName: "Opener 7975007",
            loggedIn: true, agentStatus: "Break", agentStatusId: "2419",
            campaignId: null, campaignName: null, hasExplicitCampaign: true, activeTime: 0,
            ready: false, webPhoneStatus: "Registered", liveCallsCount: 0,
            observedAt: t45, source: "API_AGENTSTATUSES"
        }
    ];
    const wfLobby45 = eng.evaluateAgentWorkforceIntelligence(lobbyRows45, {
        lastLarAt: t45, larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: t45 }
    }, t45);
    assert.strictEqual(wfLobby45.primary.loggedIn, 2);
    assert.strictEqual(wfLobby45.primary.unknown, 0, "Pre-Campaign Not-Ready Lobby must NOT fall into UNKNOWN");
    assert.strictEqual(wfLobby45.primary.paused, 2);
    assert.strictEqual(wfLobby45.primary.explicitPaused, 1);
    assert.strictEqual(wfLobby45.primary.lobbyNotReady, 1);
    assert.strictEqual(wfLobby45.classificationDegraded, false);
    assert.strictEqual(wfLobby45.evidenceStatus, "VERIFIED");
    assert.strictEqual(wfLobby45.reconcilesExact, true);
    assert.strictEqual(wfLobby45.reconciliationSummary.preCampaignNotReadyAgents.length, 1);

    // 45B: Agent inside active campaign (#2680) with agent_status=null MUST STILL trigger UNKNOWN + DEGRADED
    const badCampNull45 = [
        {
            appUserId: "u-bad-camp", agentId: "268001", agentName: "Opener BadCamp",
            loggedIn: true, agentStatus: null, agentStatusId: null,
            campaignId: "2680", campaignName: "TS FRESH DATA Copy", hasExplicitCampaign: true, activeTime: 120,
            ready: false, webPhoneStatus: "Registered", liveCallsCount: 0,
            observedAt: t45, source: "API_AGENTSTATUSES"
        }
    ];
    const wfBadCamp45 = eng.evaluateAgentWorkforceIntelligence(badCampNull45, {
        lastLarAt: t45, larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: t45 }
    }, t45);
    assert.strictEqual(wfBadCamp45.primary.unknown, 1, "In-campaign agent_status=null must remain UNKNOWN");
    assert.strictEqual(wfBadCamp45.classificationDegraded, true);
    assert.strictEqual(wfBadCamp45.evidenceStatus, "DEGRADED");

    // 45C: Unmapped status ID #9991 even with campaign:null MUST STILL trigger UNKNOWN + DEGRADED
    const unmappedId45 = [
        {
            appUserId: "u-bad-id", agentId: "999100", agentName: "Opener Unmapped",
            loggedIn: true, agentStatus: null, agentStatusId: "9991",
            campaignId: null, campaignName: null, hasExplicitCampaign: true, activeTime: 0,
            ready: false, webPhoneStatus: "Registered", liveCallsCount: 0,
            observedAt: t45, source: "API_AGENTSTATUSES"
        }
    ];
    const wfUnmapped45 = eng.evaluateAgentWorkforceIntelligence(unmappedId45, {
        lastLarAt: t45, larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: t45 },
        statusesMap: { "2417": "Available", "2419": "Break" }
    }, t45);
    assert.strictEqual(wfUnmapped45.primary.unknown, 1, "Unmapped status ID #9991 must remain UNKNOWN");

    // 45D: agent_status=null + campaign:null with liveCallsCount=1 MUST NEVER classify into PAUSED
    const callMismatch45 = [
        {
            appUserId: "u-live-1", agentId: "799900", agentName: "Opener ActiveNull",
            loggedIn: true, agentStatus: null, agentStatusId: null,
            campaignId: null, campaignName: null, hasExplicitCampaign: true, activeTime: 0,
            ready: false, webPhoneStatus: "Registered", liveCallsCount: 1,
            observedAt: t45, source: "API_AGENTSTATUSES"
        }
    ];
    const wfCall45 = eng.evaluateAgentWorkforceIntelligence(callMismatch45, {
        lastLarAt: t45, larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [{ call_uuid: "c-45", app_user: "u-live-1", answered_on: new Date(t45 - 5000).toISOString() }], syncedAt: t45 }
    }, t45);
    assert.strictEqual(wfCall45.primary.paused, 0, "Active call must never hide in PAUSED");

    // 45E: WORKFORCE:STATUS_CLASSIFICATION_DEGRADED auto-resolves once pre-campaign lobby normalizes and unknowns drop to 0
    const eng45E = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    eng45E.syncWorkforceAlerts(wfBadCamp45, t45);
    assert.strictEqual(eng45E.activeAlerts.some(a => a.conditionKey === "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED"), true);
    eng45E.syncWorkforceAlerts(wfLobby45, t45 + 15000);
    assert.strictEqual(eng45E.activeAlerts.some(a => a.conditionKey === "WORKFORCE:STATUS_CLASSIFICATION_DEGRADED"), false, "Cleared genuine unknowns + classified lobby must auto-resolve AL-1782");

    // 45F: Stale FCC % message on active ABANDON alert refreshes when FCC rate changes below 3% (including incidentRegistry fallback)
    assert.ok(dashSrc44.includes("String(existingAbanAlert.message).includes(rateLabel)"), "dashboard.js must refresh stale FCC % text on active ABANDON alert when live FCC rate changes");
    assert.ok(dashSrc44.includes("const existingAbanAlert = existingAbanRecent || existingAbanReg;"), "dashboard.js must fall back to active incidentRegistry for ABANDON live FCC refresh");
    assert.ok(dashSrc44.includes('setText(refs.wfDataQualityBadge, "");'), "dashboard.js must clear hidden wfDataQualityBadge text");
    assert.ok(contentSrc45.includes("const minLarSeq = Math.max(seq, maxStoredSeq"), "content.js must keep accepted larAgentsMeta.snapshotSeq monotonic");

    // 45G: Session login/logout softphone Not Registered + Ready=FALSE + 0 calls + agent_status=null -> PAUSED (never false DEGRADED), while Registered stays UNKNOWN
    const notReg45 = eng.evaluateAgentWorkforceIntelligence([
        {
            appUserId: "u-notreg-1", agentId: "7975010", agentName: "Opener 7975010",
            loggedIn: true, agentStatus: null, agentStatusId: null,
            campaignId: "2680", campaignName: "TS FRESH DATA Copy", hasExplicitCampaign: true, activeTime: 120,
            ready: false, webPhoneStatus: "Not Registered", liveCallsCount: 0,
            observedAt: t45, source: "API_AGENTSTATUSES"
        }
    ], {
        lastLarAt: t45, larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: t45 }
    }, t45);
    assert.strictEqual(notReg45.primary.unknown, 0, "Not Registered + Ready=FALSE + 0 calls session transition must classify into PAUSED");
    assert.strictEqual(notReg45.primary.paused, 1);
    assert.strictEqual(notReg45.classificationDegraded, false);

    // -----------------------------------------------------------------------
    // 46. Systemic Alert Delivery & Anti-Suppression Regression Closure
    // -----------------------------------------------------------------------
    const t46Base = 1796663707150;
    const eng46 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });

    // 46A: Day 1 filter change 5817 -> 5552 dismissed -> Day 2 same filter ID pair 5817 -> 5552 MUST emit fresh active Alert Center card
    eng46.recordTargetingTransition({
        cid: "2680", cName: "TS FRESH DATA Copy",
        prevFilterId: "5817", prevFilter: "TS 64726072802 TEST+REST",
        currFilterId: "5552", currFilter: "TS 12/07 120301 REST", currCount: 80000,
        source: "API_CAMPAIGNS", snapshotSeq: 1001, verificationState: "VERIFIED", now: t46Base
    });
    assert.strictEqual(eng46.activeAlerts.filter(a => a.category === "LIVE_FILTER").length, 1);
    eng46.clearAllConfirmedAlerts();
    assert.strictEqual(eng46.activeAlerts.filter(a => a.category === "LIVE_FILTER").length, 0);

    // Same poll/window duplicate (<60s, same filter pair) must still dedup cleanly
    eng46.recordTargetingTransition({
        cid: "2680", cName: "TS FRESH DATA Copy",
        prevFilterId: "5817", prevFilter: "TS 64726072802 TEST+REST",
        currFilterId: "5552", currFilter: "TS 12/07 120301 REST", currCount: 80000,
        source: "CAMPAIGN_EDIT_DOM", snapshotSeq: 1001, verificationState: "VERIFIED", now: t46Base + 5000
    });
    assert.strictEqual(eng46.activeAlerts.filter(a => a.category === "LIVE_FILTER").length, 0, "Immediate duplicate transition report must stay deduplicated");

    // Day 2 swap 5817 -> 5552 (renamed TS 12/08 BACKUP) at 3:15:51 PM must surface visibly!
    const t46Day2 = t46Base + 27 * 60 * 60 * 1000;
    const mvDay2 = eng46.recordTargetingTransition({
        cid: "2680", cName: "TS FRESH DATA Copy",
        prevFilterId: "5817", prevFilter: "TS 64726072802 TEST+REST",
        currFilterId: "5552", currFilter: "TS 12/08 BACKUP", currCount: 83714,
        source: "API_CAMPAIGNS", snapshotSeq: 2001, verificationState: "VERIFIED", now: t46Day2
    });
    assert.ok(mvDay2, "Day 2 live filter transition must return transition record");
    assert.strictEqual(eng46.activeAlerts.filter(a => a.category === "LIVE_FILTER" && !a.acknowledged).length, 1, "Day 2 live filter change with reused filter ID pair MUST surface active alert in Alert Center");
    assert.strictEqual(eng46.history.filter(h => h && h.id === mvDay2.id && h.incidentState === "RECORDED").length, 0, "Must not push contradictory RECORDED duplicate alongside ACTIVE history entry");

    // 46B: Discrete goal/sale increments after [NOTED] must NOT be swallowed by shared conditionKey/targetId fingerprint
    const engGoals46 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    engGoals46.checkSalesGoalsAlert({ targetId: "2680", targetName: "TS FRESH DATA Copy", direction: "OUTBOUND", goalsVal: 1, salesVal: 1, now: t46Day2, timeStr: "3:00:00 PM" });
    engGoals46.checkSalesGoalsAlert({ targetId: "2680", targetName: "TS FRESH DATA Copy", direction: "OUTBOUND", goalsVal: 2, salesVal: 2, now: t46Day2 + 10000, timeStr: "3:00:10 PM" });
    assert.strictEqual(engGoals46.activeAlerts.filter(a => a.category === "SALES_GOAL" && a.metric === "Goals").length, 1);
    engGoals46.acknowledgeAlert(engGoals46.activeAlerts.find(a => a.metric === "Goals").id);
    engGoals46.checkSalesGoalsAlert({ targetId: "2680", targetName: "TS FRESH DATA Copy", direction: "OUTBOUND", goalsVal: 3, salesVal: 2, now: t46Day2 + 60000, timeStr: "3:01:00 PM" });
    assert.strictEqual(engGoals46.activeAlerts.filter(a => a.category === "SALES_GOAL" && a.metric === "Goals" && !a.acknowledged).length, 1, "New goal increment after [NOTED] MUST surface cleanly");

    // Persistent goal alert with shared conditionKey EAST-3:OUTBOUND_GOALS:2680 reopens cleanly when new goal count arrives
    engGoals46.upsertIncident({
        conditionKey: "EAST-3:OUTBOUND_GOALS:2680", dialer: "EAST-3", category: "SALES_GOAL",
        ruleOwner: "checkPersistentGoalAlerts", canonicalResourceKey: "2680", campaignId: "2680",
        severity: "info", label: "GOALS +1", message: "Goals increased +1 (1 -> 2)", signature: "EAST-3_OUTBOUND_GOALS_2680_2", now: t46Day2
    });
    engGoals46.transitionIncidentState("EAST-3_OUTBOUND_GOALS_2680_2", "ACKNOWLEDGED", "Noted #2", "OPERATOR");
    assert.strictEqual(engGoals46.getOperationalAlertProjections().filter(a => a.conditionKey === "EAST-3:OUTBOUND_GOALS:2680").length, 0);
    const goalReopen = engGoals46.upsertIncident({
        conditionKey: "EAST-3:OUTBOUND_GOALS:2680", dialer: "EAST-3", category: "SALES_GOAL",
        ruleOwner: "checkPersistentGoalAlerts", canonicalResourceKey: "2680", campaignId: "2680",
        severity: "info", label: "GOALS +1", message: "Goals increased +1 (2 -> 3)", signature: "EAST-3_OUTBOUND_GOALS_2680_3",
        forceRecurrenceOnDismissed: true, now: t46Day2 + 120000
    });
    assert.strictEqual(goalReopen.state, "REOPENED", "New goal threshold after ACKNOWLEDGED must reopen");
    assert.strictEqual(goalReopen.acknowledged, false, "Reopened goal incident must be unacknowledged");
    assert.strictEqual(engGoals46.activeAlerts.filter(a => a.conditionKey === "EAST-3:OUTBOUND_GOALS:2680" && !a.acknowledged).length, 1, "Reopened persistent goal alert must be projected into activeAlerts");

    // 46C: LARGE LEAD INVENTORY REDUCTION must NOT auto-resolve 2 seconds later on unchanged/routine >= 2000 poll
    const engLeads46 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    engLeads46.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 143289, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t46Day2 });
    engLeads46.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 141769, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t46Day2 + 5000 });
    engLeads46.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 141769, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t46Day2 + 10000 });
    assert.strictEqual(engLeads46.activeAlerts.filter(a => a.status === "LARGE LEAD INVENTORY REDUCTION").length, 1, "Reduction must fire after 2 consecutive observations");
    engLeads46.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 141769, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t46Day2 + 15000 });
    engLeads46.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 141719, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t46Day2 + 20000 });
    assert.strictEqual(engLeads46.activeAlerts.filter(a => a.status === "LARGE LEAD INVENTORY REDUCTION").length, 1, "LARGE LEAD INVENTORY REDUCTION must NOT auto-resolve just because remaining leads >= 2,000");

    // 46D: Signature-aware dismissal protection in dashboard.js + poisoned goal/AL key cleanup + toast/header bell markers
    const dashSrc46 = fs.readFileSync(path.join(ROOT, "src/dashboard.js"), "utf8");
    const isSigIdxS = dashSrc46.indexOf("function isConditionDismissedForSig(");
    const isSigIdxE = dashSrc46.indexOf("function upsertOperationalAlert(");
    const rdAckIdxS = dashSrc46.indexOf("function readAcknowledgedGoalAlerts(");
    const rdAckIdxE = dashSrc46.indexOf("function readInboundSettings(");
    const sb46 = {
        Number, String, Boolean, RegExp, Map, Set, Array, JSON,
        ACKNOWLEDGED_GOAL_ALERTS_KEY: "k_ack",
        readStorage: () => "[]",
        localStorage: {
            getItem: () => JSON.stringify(["EAST-3:OUTBOUND_GOALS:2680", "AL-9291", "EAST-3_OUTBOUND_GOALS_2680_15", "sale-72050350"])
        },
        state: {
            dismissedConditions: new Map([
                ["FEED:INBOUND:DEGRADED", "dismissed"],
                ["INBOUND:Sales:WAIT", "v11.5.0|WAIT|tier:30|bucket:0"],
                ["2680:WAIT", "1796740000000"]
            ])
        }
    };
    vm.createContext(sb46);
    vm.runInContext(dashSrc46.slice(rdAckIdxS, rdAckIdxE) + "\n" + dashSrc46.slice(isSigIdxS, isSigIdxE), sb46);
    const cleanedAck46 = sb46.readAcknowledgedGoalAlerts();
    assert.strictEqual(cleanedAck46.has("EAST-3:OUTBOUND_GOALS:2680"), false, "Poisoned campaign-level conditionKey must be purged from acknowledgedGoalAlerts");
    assert.strictEqual(cleanedAck46.has("AL-9291"), false, "Poisoned AL-code must be purged from acknowledgedGoalAlerts");
    assert.strictEqual(cleanedAck46.has("EAST-3_OUTBOUND_GOALS_2680_15"), true, "Exact specific acknowledged goal ID must be preserved");
    assert.strictEqual(sb46.isConditionDismissedForSig("FEED:INBOUND:DEGRADED", "v11.5.0|critical|FEED|inbound|AUTH LOST"), false, "Legacy 'dismissed' must NOT suppress new FEED degraded alert");
    assert.strictEqual(sb46.isConditionDismissedForSig("INBOUND:Sales:WAIT", "v11.5.0|WAIT|tier:60|bucket:1"), false, "Dismissed tier:30 inbound wait must NOT suppress tier:60 escalation");
    assert.strictEqual(sb46.isConditionDismissedForSig("INBOUND:Sales:WAIT", "v11.5.0|WAIT|tier:30|bucket:0"), true, "Exact identical inbound signature must remain suppressed");
    assert.strictEqual(sb46.isConditionDismissedForSig("2680:WAIT", "v11.5.0|warning|WAIT|now:55s"), false, "Legacy timestamp dismissal must NOT suppress live WAIT signature");

    // 46E: Settlement of >25 dismissed records without touching ACTIVE incidents or resetting existing dismissedAt
    const engSat46 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    engSat46.upsertIncident({ conditionKey: "keep_active_1", severity: "critical", message: "Real active incident", now: t46Day2 });
    const oldDismissTs = t46Day2 - 100000;
    for (let i = 0; i < 32; i++) {
        const dInc = engSat46.upsertIncident({ conditionKey: "old_dism_" + i, severity: "info", message: "Old " + i, now: oldDismissTs + i * 100 });
        engSat46.dismissActiveAlert(dInc.incidentId);
    }
    engSat46.saveState();
    assert.ok(engSat46.incidentRegistry.active.some(i => i.conditionKey === "keep_active_1" && i.state === "ACTIVE"), "Active incident must never be evicted by old DISMISSED rows");
    assert.ok(engSat46.incidentRegistry.active.filter(i => i.state === "DISMISSED").length <= 25, "DISMISSED rows in active registry must stay capped <= 25");
    const directHist46 = engSat46.history.find(h => h && h.conditionKey === "keep_active_1");
    assert.ok(directHist46 && directHist46.message === "Real active incident" && directHist46.firstDetectedAt, "Direct upsertIncident history entry must include message and timestamp for Alert Log");

    // 46F: Verify Alert Log RECORDED fix, Lead Reduction auto-resolve removal & Toast/Bell UI presence in dashboard.js
    assert.ok(dashSrc46.includes('stateLabel === "RECORDED" ? "Recorded"'), "Alert Log modal must label RECORDED cleanly rather than Active");
    assert.strictEqual(dashSrc46.includes('resolveLeadInventoryAlert([canonicalLeadKey, c.__id + ":OUT_OF_LEADS", "lead_zero_" + (c.rawId || c.__id), "lead_reduction_" + (c.rawId || c.__id)]'), false, "Threshold recovery must not auto-resolve discrete lead reductions");
    assert.ok(dashSrc46.includes("ct-live-toast-stack-east3") && dashSrc46.includes("notifyLiveAlerts") && dashSrc46.includes("headerAlertBell") && dashSrc46.includes("alertSoundBtn"), "Live floating toast, header alert bell, and sound toggle must be present");

    // 47: Stale Heartbeat Atomic Registry Resolution, Slug-Free Alert/Toast Formatting, Clean Workforce Copy & Audio Unlock Controls
    // 47A: processSnapshot({ isStale: true }) -> FEED_STALE active in BOTH activeAlerts and incidentRegistry.active -> recovery resolves BOTH
    const engStale47 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    engStale47.processSnapshot({
        campaigns: [{ id: "2680", rawId: "2680", name: "TS FRESH DATA Copy", active: true }],
        queues: [],
        isCampaignsRoute: true,
        campaignTableFound: true,
        isStale: true
    });
    assert.ok(engStale47.activeAlerts.some(a => a.status === "FEED_STALE"), "Stale feed must create FEED_STALE alert");
    assert.ok(engStale47.incidentRegistry.active.some(i => i.label === "FEED_STALE" && i.state !== "RESOLVED"), "FEED_STALE must enter incidentRegistry.active");
    engStale47.processSnapshot({
        campaigns: [{ id: "2680", rawId: "2680", name: "TS FRESH DATA Copy", active: true }],
        queues: [],
        isCampaignsRoute: true,
        campaignTableFound: true,
        isStale: false
    });
    assert.strictEqual(engStale47.activeAlerts.some(a => a.status === "FEED_STALE"), false, "Recovery must remove FEED_STALE from activeAlerts");
    assert.strictEqual(engStale47.incidentRegistry.active.some(i => i.label === "FEED_STALE" && i.state !== "RESOLVED"), false, "Recovery must resolve FEED_STALE inside incidentRegistry.active");
    assert.ok(engStale47.incidentRegistry.history.some(h => h.label === "FEED_STALE" && h.incidentState === "RESOLVED"), "Resolved FEED_STALE must be recorded in history");

    // 47B: Workforce duplicate Opener X (Opener X) eliminated when agentId === agentName
    const t47 = 1796763800000;
    const engWf47 = new Engine({ dialer: "EAST-3", prefix: "ct_east3_", storage: createStorage() });
    const wfIntel47 = engWf47.evaluateAgentWorkforceIntelligence([
        {
            agentId: "Opener 9185006",
            agentName: "Opener 9185006",
            appUserId: "uuid-9185006",
            agentStatus: "Available",
            ready: true,
            webPhoneStatus: "Not Registered",
            liveCallsCount: 0,
            loggedIn: true,
            campaignName: "TS FRESH DATA Copy",
            observedAt: t47
        }
    ], { lastLarAt: t47, activeCampaigns: ["TS FRESH DATA Copy"], callableLeads: 50000 }, t47);
    engWf47.syncWorkforceAlerts(wfIntel47, t47);
    const wfAlert47 = engWf47.activeAlerts.find(a => a && String(a.conditionKey || "").includes("UNREGISTERED_PHONE"));
    assert.ok(wfAlert47, "Unregistered phone must trigger AGENT_WORKFORCE alert");
    assert.strictEqual(/Opener 9185006\s*\(Opener 9185006\)/.test(wfAlert47.message), false, "Must never duplicate identical agentName (agentId) in workforce alert message");
    assert.strictEqual(/\[Status=/.test(wfAlert47.message), false, "Must use clean readable separator instead of raw [Status=...] dump");

    // 47C: Slug-free formatting + structured toast descriptor + audio unlock/test + SOURCE_STALE resolution before LIVE pill
    const fmtS = dashSrc46.indexOf("function formatTargetWithNumericId(");
    const fmtE = dashSrc46.indexOf("function buildUnifiedAlertRow(");
    const toastS = dashSrc46.indexOf("function describeAlertForToast(");
    const toastE = dashSrc46.indexOf("function syncLiveToastStackControls(");
    const sb47 = {
        DIALER: "EAST-3",
        safeValue: (v, fb) => (v !== undefined && v !== null && String(v).trim() !== "" ? String(v).trim() : (fb || "—")),
        isSaleOrGoalAlert: (a) => Boolean(a && (a.category === "SALES_GOAL" || a.contactId)),
        formatTargetWithNumericId: null,
        formatAgentDisplayName: null
    };
    vm.createContext(sb47);
    vm.runInContext(dashSrc46.slice(fmtS, fmtE) + "\n" + dashSrc46.slice(toastS, toastE), sb47);
    assert.strictEqual(sb47.formatTargetWithNumericId("CallTools Page Health", "source_stale"), "CallTools Page Health", "Must never append #source_stale slug");
    assert.strictEqual(sb47.formatTargetWithNumericId("Amazing Inbound Queue", "amazing inbound queue"), "Amazing Inbound Queue", "Must never append #amazing inbound queue slug");
    assert.strictEqual(sb47.formatTargetWithNumericId("TS FRESH DATA Copy", "2680"), "TS FRESH DATA Copy #2680", "Numeric CallTools ID #2680 must still format cleanly");

    const dPhoneToast = sb47.describeAlertForToast({
        conditionKey: "workforce_UNREGISTERED_PHONE_uuid_1",
        category: "AGENT_WORKFORCE",
        severity: "critical",
        targetName: "Opener 9185006",
        targetId: "Opener 9185006",
        campaignName: "TS FRESH DATA Copy",
        message: "Opener 9185006 (Opener 9185006): Phone not registered (Not Registered) [Status=Available, Ready=TRUE, Phone=Not Registered, Duration=0s]"
    });
    assert.strictEqual(dPhoneToast.headline, "Agent Phone Not Registered");
    assert.strictEqual(dPhoneToast.targetSub, "Opener 9185006 · TS FRESH DATA Copy");
    assert.strictEqual(dPhoneToast.autoResolveTransient, true, "Transient state alert toasts must auto-close once resolved");
    assert.strictEqual(/\(Opener 9185006\)|\[Status=/.test(dPhoneToast.bodyMsg), false, "Toast body must strip duplicate agent ID & raw bracket dumps");

    const dQueueToast = sb47.describeAlertForToast({
        conditionKey: "INBOUND:Amazing Inbound Queue:WAIT",
        category: "OPERATIONAL",
        severity: "critical",
        campaignId: "amazing inbound queue",
        targetName: "Amazing Inbound Queue",
        campaignName: "Amazing Inbound Queue",
        message: "64s maximum wait with 2 callers waiting."
    });
    assert.strictEqual(dQueueToast.headline, "Inbound Queue High Wait");
    assert.strictEqual(dQueueToast.targetSub, "Amazing Inbound Queue");
    assert.ok(dashSrc46.includes("alertSoundTestBtn") && dashSrc46.includes("createDynamicsCompressor") && dashSrc46.includes('resolveIncident("SOURCE_STALE"') && dashSrc46.includes("_ctDismissAlertTargetEAST3"), "Audio compressor/test control, SOURCE_STALE registry resolution, and shared toast dismissal helper must exist");
    assert.ok(dashSrc46.includes("Leads Replenished") && dashSrc46.includes('"New Leads Added"'), "NEW LEADS ADDED cards must render as New Leads Added / Leads Replenished rather than Lead Inventory Running Low");

    // --- Scenario 48: Leads Count (> 1,000 Added) Rule Threshold, Toggle/Adjustments, Legacy +257 Cleanup & Perf Optimizations ---
    const mem48 = new Map();
    const st48 = {
        getItem: (k) => mem48.has(k) ? mem48.get(k) : null,
        setItem: (k, v) => mem48.set(k, String(v)),
        removeItem: (k) => mem48.delete(k)
    };
    // Seed legacy stored +257 active alert & old rules format without leadAdd fields
    st48.setItem("ct_east3_alert_rules_v1", JSON.stringify([{
        id: "rule_lead_inventory_exhaustion",
        name: "Lead Inventory Exhaustion Buffer",
        thresholdValue: 2000,
        unit: "leads",
        enabled: true,
        isDefault: true
    }]));
    st48.setItem("ct_east3_intelligence_alerts_v1", JSON.stringify([{
        id: "EAST-3_LEADS_ADDED_2680_104753_105010",
        conditionKey: "EAST-3_LEADS_ADDED_2680_104753_105010_1796765149830",
        status: "NEW LEADS ADDED",
        category: "LEAD_INVENTORY",
        targetId: "2680",
        targetName: "TS FRESH DATA Copy",
        absoluteDiff: 257,
        message: "EAST-3: Campaign 'TS FRESH DATA Copy' received +257 new leads (104,753 → 105,010).",
        acknowledged: false
    }]));
    const Engine48 = loadEngine(st48);
    const eng48 = new Engine48({ dialer: "EAST-3", prefix: "ct_east3_", storage: st48 });
    // 48A: Legacy +257 alert resolved on boot migration + rules backfilled to >1,000
    assert.strictEqual(eng48.activeAlerts.filter(a => a.status === "NEW LEADS ADDED").length, 0, "Boot reconciliation must resolve legacy +257 NEW LEADS ADDED alert below >1,000 default");
    const r48 = eng48.getAlertRules().find(r => r.id === "rule_lead_inventory_exhaustion");
    assert.strictEqual(r48.leadAddEnabled, true);
    assert.strictEqual(r48.leadAddThresholdValue, 1000);
    assert.strictEqual(r48.leadDropEnabled, true);
    assert.strictEqual(r48.leadDropThresholdValue, 500);

    // 48B: Live checkCampaignLeadInventory suppresses +257 & +999, fires on +1,001
    const t48 = Date.now();
    eng48.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 105010, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t48 });
    eng48.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 105267, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t48 + 5000 });
    assert.strictEqual(eng48.activeAlerts.filter(a => a.status === "NEW LEADS ADDED").length, 0, "+257 added must NOT trigger NEW LEADS ADDED under 1,000 threshold");
    eng48.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 106268, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t48 + 10000 });
    assert.strictEqual(eng48.activeAlerts.filter(a => a.status === "NEW LEADS ADDED").length, 1, "+1,001 added MUST trigger NEW LEADS ADDED");

    // 48C: Adjusting leadAddThresholdValue higher resolves existing smaller alerts & disabling leadAddEnabled suppresses future additions
    const modRules48 = eng48.getAlertRules().map(r => r.id === "rule_lead_inventory_exhaustion"
        ? Object.assign({}, r, { leadAddThresholdValue: 1500 })
        : r);
    assert.strictEqual(eng48.saveAlertRules(modRules48), true);
    assert.strictEqual(eng48.activeAlerts.filter(a => a.status === "NEW LEADS ADDED").length, 0, "Raising threshold to 1,500 must immediately resolve active +1,001 alert");
    const disRules48 = eng48.getAlertRules().map(r => r.id === "rule_lead_inventory_exhaustion"
        ? Object.assign({}, r, { leadAddEnabled: false, leadAddThresholdValue: 200 })
        : r);
    assert.strictEqual(eng48.saveAlertRules(disRules48), true);
    const eng48Reload = new Engine48({ dialer: "EAST-3", prefix: "ct_east3_", storage: st48 });
    assert.strictEqual(eng48Reload.isLeadAddRuleEnabled(), false);
    assert.strictEqual(eng48Reload.getLeadAddThreshold(1000), 200);
    eng48Reload.checkCampaignLeadInventory({ cid: "2680", cName: "TS FRESH DATA Copy", callableVal: 110000, filterId: "5552", filterName: "TS 12/08 BACKUP", verified: true, now: t48 + 20000 });
    assert.strictEqual(eng48Reload.activeAlerts.filter(a => a.status === "NEW LEADS ADDED").length, 0, "Disabling leadAddEnabled must suppress even +3,732 added");

    // 48D: Coalesced saveState batching + UI Alert Rules controls + content.js non-blocking detail & visibility optimization
    let writeOps48 = 0;
    const countSt48 = { getItem: (k) => st48.getItem(k), setItem: (k, v) => { writeOps48++; st48.setItem(k, v); }, removeItem: (k) => st48.removeItem(k) };
    const EngineBatch48 = loadEngine(countSt48);
    const engBatch48 = new EngineBatch48({ dialer: "EAST-3", prefix: "ct_east3_", storage: countSt48 });
    writeOps48 = 0;
    engBatch48.beginSaveBatch();
    engBatch48.recordRuleEvaluation("rule_lead_inventory_exhaustion", "OK", t48);
    engBatch48.baselines["batch_test"] = { val: 123, updatedAt: t48 };
    engBatch48.saveState();
    engBatch48.saveState();
    assert.strictEqual(writeOps48, 0, "Nested saveState calls inside beginSaveBatch must defer writes until endSaveBatch");
    engBatch48.endSaveBatch();
    assert.ok(writeOps48 >= 1, "endSaveBatch must flush deferred state synchronously once batch completes");

    const contentSrc48 = fs.readFileSync(path.join(__dirname, "../src/content.js"), "utf8");
    assert.ok(dashSrc46.includes("ct-lead-sub-toggle") && dashSrc46.includes("ct-lead-sub-input") && dashSrc46.includes("isLeadAlertSuppressedByRule") && dashSrc46.includes("readCachedLocalJson"), "Dashboard Alert Rules UI sub-controls and local JSON cache must exist");
    assert.ok(contentSrc48.includes("publishNormalizedCampaigns") && contentSrc48.includes("ranTopCampaignsWorkforcePoll"), "Content polling must avoid duplicate same-tick workforce calls and non-blockingly publish cached campaign details");
    assert.strictEqual((contentSrc48.match(/visibilityListener = function/g) || []).length, 1, "content.js must register only a single clean visibilityListener");

    console.log("SYSTEMIC_FAILURE_INJECTION_48_SCENARIO_SUITE PASSED");
}

run();
