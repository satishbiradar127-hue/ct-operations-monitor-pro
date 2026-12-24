"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const { CTDataIntelligenceEngine } = require(path.join(ROOT, "src", "intelligence.js"));

function createEngine() {
    const memStore = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    return new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_test_dec22_", storage: memStore });
}

test("DEC-22 Workforce: Room 702 logged-out Registered + Post Call phones are excluded from active agents and tracked separately", () => {
    const engine = createEngine();
    const nowMs = Date.parse("2026-12-22T14:54:52Z");
    const rows = [
        // Stale logged-out Registered + historical Post Call (Dec 21)
        {
            appUserId: "f334ebe7-0000-0000-0000-000000000012",
            agentName: "Opener 7025012",
            loggedIn: false,
            webPhoneStatus: "Registered",
            webPhoneModifiedOn: "2026-12-21T19:40:29Z",
            agentStatus: "Post Call",
            agentStatusId: "2421",
            statusModifiedOnIso: "2026-12-21T19:40:29Z",
            ready: false,
            campaignId: null,
            hasExplicitCampaign: true,
            activeTime: 0,
            liveCallsCount: 0,
            callsToday: 0,
            observedAt: nowMs,
            source: "API_AGENTSTATUSES"
        },
        // Stale logged-out Registered + historical Post Call (Dec 18)
        {
            appUserId: "2df894d6-0000-0000-0000-000000000013",
            agentName: "Opener 7025013",
            loggedIn: false,
            webPhoneStatus: "Registered",
            webPhoneModifiedOn: "2026-12-18T23:00:07Z",
            agentStatus: "Post Call",
            agentStatusId: "2421",
            statusModifiedOnIso: "2026-12-18T23:00:07Z",
            ready: false,
            campaignId: null,
            hasExplicitCampaign: true,
            activeTime: 0,
            liveCallsCount: 0,
            callsToday: 0,
            observedAt: nowMs,
            source: "API_AGENTSTATUSES"
        },
        // Currently logged-in Post Call on TS FRESH (#2680)
        {
            appUserId: "7fcf1f5b-0000-0000-0000-000000000018",
            agentName: "Opener 7025018",
            loggedIn: true,
            webPhoneStatus: "Registered",
            webPhoneModifiedOn: "2026-12-22T14:54:03Z",
            agentStatus: "Post Call",
            agentStatusId: "2421",
            statusModifiedOnIso: "2026-12-22T14:54:03Z",
            ready: false,
            campaignId: "2680",
            campaignName: "TS FRESH",
            hasExplicitCampaign: true,
            activeTime: 153,
            liveCallsCount: 0,
            callsToday: 2,
            observedAt: nowMs,
            source: "API_AGENTSTATUSES"
        }
    ];

    const wf = engine.evaluateAgentWorkforceIntelligence(rows, {
        lastLarAt: nowMs,
        larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" },
        liveCallsPayload: { results: [], syncedAt: nowMs }
    }, nowMs);

    assert.strictEqual(wf.primary.loggedIn, 1);
    assert.strictEqual(wf.primary.postCall, 1);
    assert.strictEqual(wf.registeredPhonesCount, 3);
    assert.strictEqual(wf.activeRegisteredPhonesCount, 1);
    assert.strictEqual(wf.loggedOutRegisteredPhonesCount, 2);
    assert.strictEqual(wf.staleSessionRegisteredPhonesCount, 0);
    assert.strictEqual(wf.reconciliationSummary.loggedOutRegisteredPhonesCount, 2);
    assert.strictEqual(wf.reconcilesExact, true);
});

test("DEC-22 Workforce: Explicit Break (2419) and Pre-Campaign Not-Ready Lobby (agent_status=null) remain separated", () => {
    const engine = createEngine();
    const nowMs = Date.parse("2026-12-22T14:54:52Z");
    const rows = [];
    for (let i = 1; i <= 8; i++) {
        rows.push({
            appUserId: `brk-577500${i}`,
            agentName: `Opener 577500${i}`,
            loggedIn: true,
            webPhoneStatus: "Registered",
            agentStatus: "Break",
            agentStatusId: "2419",
            ready: false,
            campaignId: "2680",
            hasExplicitCampaign: true,
            activeTime: 5,
            liveCallsCount: 0,
            observedAt: nowMs,
            source: "API_AGENTSTATUSES"
        });
    }
    for (let i = 1; i <= 10; i++) {
        rows.push({
            appUserId: `lobby-${i}`,
            agentName: `Opener Lobby ${i}`,
            loggedIn: true,
            webPhoneStatus: "Registered",
            agentStatus: null,
            agentStatusId: null,
            ready: false,
            campaignId: null,
            campaignName: null,
            hasExplicitCampaign: true,
            activeTime: 0,
            liveCallsCount: 0,
            observedAt: nowMs,
            source: "API_AGENTSTATUSES"
        });
    }

    const wf = engine.evaluateAgentWorkforceIntelligence(rows, {
        lastLarAt: nowMs,
        larAgentsMeta: { completeness: "COMPLETE" },
        liveCallsMeta: { completeness: "COMPLETE" },
        liveCallsPayload: { results: [], syncedAt: nowMs }
    }, nowMs);

    assert.strictEqual(wf.primary.loggedIn, 18);
    assert.strictEqual(wf.primary.paused, 18);
    assert.strictEqual(wf.primary.explicitPaused, 8);
    assert.strictEqual(wf.primary.lobbyNotReady, 10);
    assert.strictEqual(wf.primary.unknown, 0);
    assert.strictEqual(wf.reconcilesExact, true);
});

test("DEC-22 Alert Center Health: Live Filter Targeting UNVERIFIED/DEGRADED/PARTIAL/STALE prevents HEALTHY status", () => {
    const engine = createEngine();
    for (const badState of ["UNVERIFIED", "DEGRADED", "PARTIAL", "STALE", "UNAVAILABLE"]) {
        const health = engine.getIncidentRegistryHealth([
            { key: "liveFilterTargeting", name: "11. Live Filter Targeting (/api/calls/)", required: false, health: badState, errorReason: "test " + badState }
        ], { connectionState: "LIVE" });
        assert.strictEqual(health.isHealthy, false, `${badState} must not report isHealthy=true`);
        assert.strictEqual(health.evidenceState, "UNVERIFIED", `${badState} LFT state must surface in unverifiedSources without fabricating critical outage`);
        assert.ok(health.unverifiedSources.some(s => s.key === "liveFilterTargeting" && s.state === badState));
    }

    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashSrc.includes('lftStateCur === "DEGRADED" || lftStateCur === "PARTIAL"'), "updateConnectionState must catch DEGRADED and PARTIAL LFT states");
    assert.ok(dashSrc.includes('lftStateHdr === "PARTIAL" || lftStateHdr === "DEGRADED"'), "renderAlertCountsHeader must catch DEGRADED and PARTIAL LFT states");
    assert.ok(dashSrc.includes("logged out"), "dashboard.js must label logged-out registered phones separately");
    assert.ok(dashSrc.includes(" brk") && dashSrc.includes(" lobby") && dashSrc.includes(" lunch"), "dashboard.js must distinguish explicit Break, Lunch, and lobby Not Ready");
});

test("DEC-22 Ready TRUE/FALSE TDZ regression: availWithCallCnt declared before use in dashboard.js", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const marker = "// Available / Zero-Live-Call Intelligence (Ready TRUE vs Ready FALSE)";
    const start = dashSrc.indexOf(marker);
    assert.ok(start >= 0, "Available/Ready block must exist");
    const block = dashSrc.slice(start, start + 1400);
    const declIdx = block.indexOf("const availWithCallCnt");
    const useIdx = block.indexOf("availWithCallCnt > 0");
    assert.ok(declIdx >= 0 && useIdx >= 0 && declIdx < useIdx, "availWithCallCnt must be declared before use to prevent TDZ ReferenceError leaving Ready TRUE/FALSE stuck at 0");
});
