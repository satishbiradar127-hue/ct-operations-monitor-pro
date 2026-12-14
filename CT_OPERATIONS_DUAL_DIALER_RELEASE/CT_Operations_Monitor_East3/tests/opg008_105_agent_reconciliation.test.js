const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function loadIntelligence() {
    const code = fs.readFileSync(path.join(ROOT, "src", "intelligence.js"), "utf8");
    const sandbox = {
        console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error, Intl,
        window: { location: { hostname: "east-3.calltools.io" } },
        globalThis: {}
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    return sandbox.CTDataIntelligence.CTDataIntelligenceEngine;
}

function make105AgentDataset(now) {
    const usersMap = {};
    const rows = [];
    // 1..90: verified UUIDs across mutually exclusive states
    for (let i = 1; i <= 90; i++) {
        const uuid = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
        usersMap[uuid] = { id: String(1000 + i), uuid, fullName: `Agent ${i}`, extension: String(2000 + i) };
        let status = "Waiting", webPhone = "Registered", ready = true, liveCalls = 0, dur = "00:02:00", callsToday = 5, loggedIn = true;
        if (i <= 20) { status = "Waiting"; ready = true; }
        else if (i <= 40) { status = "On Call"; webPhone = "On Call"; liveCalls = 1; ready = false; }
        else if (i <= 55) { status = "Post Call"; ready = true; } // ready=true must NOT misclassify into WAITING
        else if (i <= 70) { status = "Break"; ready = true; } // ready=true must NOT misclassify into WAITING
        else if (i <= 75) { status = "On Call"; webPhone = "Registered"; liveCalls = null; ready = false; dur = "00:00:45"; } // ON_CALL_UNVERIFIED
        else if (i <= 80) { status = "Waiting"; webPhone = "Registered"; dur = "13:00:00"; callsToday = 0; } // STALE_SESSION (>12h, 0 calls)
        else { status = "Logged Out"; webPhone = "Not Registered"; loggedIn = false; ready = false; } // LOGGED_OUT
        rows.push({
            appUserId: uuid,
            agentId: String(1000 + i),
            agentName: `Agent ${i}`,
            extension: String(2000 + i),
            agentStatus: status,
            webPhoneStatus: webPhone,
            ready,
            liveCallsCount: liveCalls,
            activeCallDurationSec: liveCalls === 1 ? 45 : null,
            activeCallSource: liveCalls === 1 ? "API_LIVEPHONECALLS" : null,
            agentStatusDuration: dur,
            callsToday,
            loggedIn,
            observedAt: now,
            source: "API_AGENTSTATUSES"
        });
    }
    // 91..95: VERIFIED_AGENT_ID only (no UUID)
    for (let i = 91; i <= 95; i++) {
        rows.push({
            agentId: String(1000 + i),
            agentName: `Agent ${i}`,
            agentStatus: "Waiting",
            webPhoneStatus: "Registered",
            ready: true,
            liveCallsCount: 0,
            agentStatusDuration: "00:01:00",
            callsToday: 2,
            loggedIn: true,
            observedAt: now,
            source: "API_AGENTSTATUSES"
        });
    }
    // 96..98: VERIFIED_UNIQUE_BRIDGE (name matches unique user in usersMap)
    for (let i = 96; i <= 98; i++) {
        const uuid = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
        usersMap[uuid] = { id: String(1000 + i), uuid, fullName: `Bridge Agent ${i}`, extension: String(2000 + i) };
        rows.push({
            agentName: `Bridge Agent ${i}`,
            extension: String(2000 + i),
            agentStatus: "Post Call",
            webPhoneStatus: "Registered",
            ready: false,
            liveCallsCount: 0,
            agentStatusDuration: "00:00:20",
            callsToday: 1,
            loggedIn: true,
            observedAt: now,
            source: "API_AGENTSTATUSES"
        });
    }
    // 99..100: AMBIGUOUS (duplicate fullName in usersMap, must stay isolated)
    usersMap["dup-a"] = { id: "1099", uuid: "dup-a", fullName: "Alex Rivera", extension: "2099" };
    usersMap["dup-b"] = { id: "1100", uuid: "dup-b", fullName: "Alex Rivera", extension: "2100" };
    rows.push({ agentName: "Alex Rivera", agentStatus: "Waiting", webPhoneStatus: "Registered", ready: true, liveCallsCount: 0, loggedIn: true, observedAt: now });
    rows.push({ agentName: "Alex Rivera", agentStatus: "Break", webPhoneStatus: "Registered", ready: false, liveCallsCount: 0, loggedIn: true, observedAt: now });

    // 101..102: CONFLICTED (appUserId maps to different agentId or extension mismatch)
    usersMap["conf-101"] = { id: "9999", uuid: "conf-101", fullName: "Conflict One", extension: "2101" };
    rows.push({ appUserId: "conf-101", agentId: "1101", agentName: "Conflict One", agentStatus: "Waiting", webPhoneStatus: "Registered", ready: true, liveCallsCount: 0, loggedIn: true, observedAt: now });
    usersMap["conf-102"] = { id: "1102", uuid: "conf-102", fullName: "Conflict Two", extension: "2102" };
    rows.push({ agentName: "Conflict Two", extension: "8888", agentStatus: "Waiting", webPhoneStatus: "Registered", ready: true, liveCallsCount: 0, loggedIn: true, observedAt: now });

    // 103..104: UNVERIFIED_NAME (no id/uuid, not in usersMap)
    rows.push({ agentName: "Unknown One", agentStatus: "Logged Out", webPhoneStatus: "Not Registered", loggedIn: false, observedAt: now });
    rows.push({ agentName: "Unknown Two", agentStatus: "Waiting", webPhoneStatus: "Registered", ready: true, liveCallsCount: 0, loggedIn: true, observedAt: now });

    // 105: Duplicate of Agent 1 (same UUID) -> must be dropped as duplicateRowsDropped === 1
    rows.push({
        appUserId: `00000000-0000-4000-8000-${String(1).padStart(12, "0")}`,
        agentId: "1001",
        agentName: "Agent 1",
        agentStatus: "Waiting",
        webPhoneStatus: "Registered",
        ready: true,
        liveCallsCount: 0,
        loggedIn: true,
        observedAt: now
    });

    assert.strictEqual(rows.length, 105, "Fixture must contain exactly 105 raw rows");
    return { rows, usersMap };
}

function run() {
    const CTDataIntelligenceEngine = loadIntelligence();
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3" });
    const now = Date.now();
    const { rows, usersMap } = make105AgentDataset(now);

    const recon = eng.reconcileAgentPopulation(rows, now, { usersMap, liveCallsSyncedAt: now });

    // 1. Population & deduplication denominator check
    assert.strictEqual(recon.totalEvaluated + recon.duplicateRowsDropped, 105, "Evaluated + dropped duplicates must equal 105");
    assert.strictEqual(recon.duplicateRowsDropped, 1, "Duplicate UUID row #105 must be dropped");
    assert.strictEqual(recon.totalEvaluated, 104, "104 unique agents evaluated");

    // 2. Identity confidence checks
    assert.strictEqual(recon.ambiguousIdentitiesCount, 2, "2 ambiguous identities must remain isolated");
    assert.strictEqual(recon.conflictedIdentitiesCount, 2, "2 conflicted identities must be flagged");
    const byConf = (c) => recon.roster.filter(r => r.identityConfidence === c).length;
    assert.strictEqual(byConf("VERIFIED_UUID"), 90);
    assert.strictEqual(byConf("VERIFIED_AGENT_ID"), 5);
    assert.strictEqual(byConf("VERIFIED_UNIQUE_BRIDGE"), 3);
    assert.strictEqual(byConf("AMBIGUOUS"), 2);
    assert.strictEqual(byConf("CONFLICTED"), 2);
    assert.strictEqual(byConf("UNVERIFIED_NAME"), 2);
    assert.strictEqual(byConf("VERIFIED_UUID") + byConf("VERIFIED_AGENT_ID") + byConf("VERIFIED_UNIQUE_BRIDGE") + byConf("AMBIGUOUS") + byConf("CONFLICTED") + byConf("UNVERIFIED_NAME"), 104);

    // 3. Classification exclusivity & denominator reconciliation
    assert.strictEqual(recon.reconcilesExact, true, "Active denominator must reconcile exact");
    assert.strictEqual(recon.staleSessionsCount, 5, "5 stale sessions (>12h, 0 calls) must be excluded from activeLoggedInCount");
    assert.strictEqual(recon.loggedOutCount, 11, "11 logged-out agents must be excluded from activeLoggedInCount");
    assert.strictEqual(recon.activeLoggedInCount + recon.staleSessionsCount + recon.loggedOutCount, recon.totalEvaluated, "Session buckets must partition all 104 evaluated agents");
    const sumBreakdown = recon.breakdown.waiting + recon.breakdown.onCall + recon.breakdown.onCallUnverified + recon.breakdown.postCall + recon.breakdown.paused + recon.breakdown.unknown;
    assert.strictEqual(sumBreakdown, recon.activeLoggedInCount, "Mutually exclusive agentState breakdown must equal activeLoggedInCount");
    assert.strictEqual(recon.breakdown.waiting, 29); // 20 + 5(id) + 1(ambig) + 2(conf) + 1(unverified)
    assert.strictEqual(recon.breakdown.onCall, 20);
    assert.strictEqual(recon.breakdown.postCall, 18); // 15 + 3(bridge)
    assert.strictEqual(recon.breakdown.paused, 16); // 15 + 1(ambig)
    assert.strictEqual(recon.breakdown.onCallUnverified, 5);
    assert.strictEqual(recon.breakdown.unknown, 0);

    // 4. Verify content.js pagination completeness guard for /api/agentstatuses/ (complete vs incomplete)
    const contentCode = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert(contentCode.includes("AGENT_PAGE_LIMIT = 40"), "content.js must enforce 40-page guard for agentstatuses");
    assert(contentCode.includes("rawStatuses.length !== agCountDeclared"), "content.js must detect declared count mismatch");
    assert(contentCode.includes("evaluateFeedCompleteness"), "content.js must evaluate COMPLETE vs INCOMPLETE/PARTIAL before publishing");

    console.log("OPG-008 105-AGENT RECONCILIATION TEST PASSED:", {
        rawInputRows: 105,
        totalEvaluated: recon.totalEvaluated,
        duplicateRowsDropped: recon.duplicateRowsDropped,
        activeLoggedInCount: recon.activeLoggedInCount,
        staleSessionsCount: recon.staleSessionsCount,
        loggedOutCount: recon.loggedOutCount,
        reconcilesExact: recon.reconcilesExact,
        breakdown: recon.breakdown
    });
}

run();
