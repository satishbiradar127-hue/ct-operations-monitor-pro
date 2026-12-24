"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const { CTDataIntelligenceEngine } = require(path.join(ROOT, "src", "intelligence.js"));

function createEngine() {
    const memStore = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    return new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_test_perm_wf_", storage: memStore });
}

const NOW = Date.parse("2026-12-22T15:01:40Z");

test("1-2. Logged-out agent retaining historical Post Call & registered phone", () => {
    const eng = createEngine();
    const rows = [{
        appUserId: "u-7025013", agentName: "Opener 7025013", loggedIn: false,
        webPhoneStatus: "Registered", psEndpointId: "o26598_a26598_p7013",
        webPhoneModifiedOn: "2026-12-18T23:00:07Z", agentStatus: "Post Call", agentStatusId: "2421",
        statusModifiedOnIso: "2026-12-18T23:00:07Z", ready: false, liveCallsCount: 0,
        observedAt: NOW, source: "API_AGENTSTATUSES"
    }];
    const wf = eng.evaluateAgentWorkforceIntelligence(rows, { lastLarAt: NOW, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: NOW } }, NOW);
    assert.equal(wf.primary.loggedIn, 0);
    assert.equal(wf.primary.postCall, 0);
    assert.equal(wf.phoneSummary.totalRegisteredPhones, 1);
    assert.equal(wf.phoneSummary.activeRegisteredPhones, 0);
    assert.equal(wf.phoneSummary.loggedOutRegisteredPhones, 1);
    assert.equal(wf.phoneSummary.staleRegisteredPhones, 1);
    assert.ok(wf.discrepancies.some(d => d.classification === "HISTORICAL_STATUS_ON_LOGGED_OUT"));
    assert.ok(wf.discrepancies.some(d => d.classification === "LOGGED_OUT_REGISTERED_PHONE"));
});

test("3-4. Multiple phones for one agent & duplicate agent rows", () => {
    const eng = createEngine();
    const rows = [
        { appUserId: "u-multi", agentName: "Multi Phone", loggedIn: true, webPhoneStatus: "Registered", psEndpointId: "ep_1", agentStatus: "Available", agentStatusId: "2417", ready: true, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" },
        { appUserId: "u-multi", agentName: "Multi Phone", loggedIn: true, webPhoneStatus: "Registered", psEndpointId: "ep_2", agentStatus: "Available", agentStatusId: "2417", ready: true, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" },
        { appUserId: "u-multi", agentName: "Multi Phone", loggedIn: true, webPhoneStatus: "Registered", psEndpointId: "ep_2", agentStatus: "Available", agentStatusId: "2417", ready: true, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" }
    ];
    const wf = eng.evaluateAgentWorkforceIntelligence(rows, { lastLarAt: NOW, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: NOW } }, NOW);
    assert.equal(wf.primary.loggedIn, 1, "Unique agent must be counted once");
    assert.equal(wf.reconciliation.duplicateRowsDropped, 2);
    assert.equal(wf.phoneSummary.totalRegisteredPhones, 2, "Both distinct ps_endpoint_id phones preserved");
    assert.equal(wf.phoneSummary.duplicatePhoneEndpointsDropped, 1, "Duplicate ps_endpoint_id dropped");
    assert.ok(wf.discrepancies.some(d => d.classification === "DUPLICATE_AGENT_ROW"));
    assert.ok(wf.discrepancies.some(d => d.classification === "DUPLICATE_PHONE_ENDPOINT"));
});

test("5-8. Missing identity, null status in-campaign, Explicit Break, Lunch, Not Available, Lobby Not Ready", () => {
    const eng = createEngine();
    const rows = [
        { agentName: "Ghost Name", loggedIn: true, webPhoneStatus: "Registered", agentStatus: "Break", agentStatusId: "2419", campaignId: "2680", hasExplicitCampaign: true, activeTime: 10, ready: false, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" },
        { appUserId: "u-null-camp", agentName: "Null Camp", loggedIn: true, webPhoneStatus: "Registered", agentStatus: null, agentStatusId: null, campaignId: "2680", hasExplicitCampaign: true, activeTime: 50, ready: false, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" },
        { appUserId: "u-lunch", agentName: "Lunch Agent", loggedIn: true, webPhoneStatus: "Registered", agentStatus: "Lunch", agentStatusId: "2420", campaignId: "2680", hasExplicitCampaign: true, activeTime: 20, ready: false, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" },
        { appUserId: "u-na", agentName: "NA Agent", loggedIn: true, webPhoneStatus: "Registered", agentStatus: "Not Available", agentStatusId: "2418", campaignId: "2680", hasExplicitCampaign: true, activeTime: 20, ready: false, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" },
        { appUserId: "u-lobby", agentName: "Lobby Agent", loggedIn: true, webPhoneStatus: "Registered", agentStatus: null, agentStatusId: null, campaignId: null, hasExplicitCampaign: true, activeTime: 0, ready: false, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" }
    ];
    const wf = eng.evaluateAgentWorkforceIntelligence(rows, { lastLarAt: NOW, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: NOW } }, NOW);
    const sc = wf.canonicalModel.statusCounts;
    assert.equal(sc.loggedIn, 5);
    assert.equal(sc.explicitBreak, 1);
    assert.equal(sc.lunch, 1);
    assert.equal(sc.notAvailable, 1);
    assert.equal(sc.lobbyNotReady, 1);
    assert.equal(sc.unknown, 1);
    assert.equal(wf.canonicalModel.reconcilesExact, true);
    assert.ok(wf.discrepancies.some(d => d.classification === "UNVERIFIED_AGENT_IDENTITY"));
    assert.ok(wf.discrepancies.some(d => d.classification === "NULL_STATUS_LOBBY"));
    assert.ok(wf.discrepancies.some(d => d.classification === "UNKNOWN_STATUS_CLASSIFICATION"));
});

test("9-12. Missing live-call evidence, stale session vs fresh login (29->22 fix), active call with missing timestamp", () => {
    const eng = createEngine();
    const rows = [
        // Fresh login minutes ago, prior-day statusModifiedOnIso, callsToday=0 -> MUST BE ACTIVE (not STALE_SESSION!)
        { appUserId: "u-7025001", agentName: "Opener 7025001", loggedIn: true, loggedInSince: "2026-12-22T14:53:20Z", webPhoneStatus: "Registered", webPhoneModifiedOn: "2026-12-22T14:53:21Z", agentStatus: null, statusModifiedOnIso: "2026-12-17T18:05:20Z", agentStatusDuration: "116:56:20", campaignId: null, hasExplicitCampaign: true, activeTime: 0, callsToday: 0, liveCallsCount: 0, ready: false, observedAt: NOW, source: "API_AGENTSTATUSES" },
        // Old stale session (>24h, NO fresh login) -> MUST BE STALE_SESSION
        { appUserId: "u-stale", agentName: "Stale Agent", loggedIn: true, loggedInSince: "2026-12-18T10:00:00Z", webPhoneStatus: "Registered", webPhoneModifiedOn: "2026-12-18T10:00:00Z", agentStatus: "Post Call", statusModifiedOnIso: "2026-12-18T10:00:00Z", agentStatusDuration: "101:00:00", callsToday: 0, liveCallsCount: 0, ready: false, observedAt: NOW, source: "API_AGENTSTATUSES" },
        // On Call with missing liveCallsCount -> ON_CALL_UNVERIFIED
        { appUserId: "u-unv-oc", agentName: "Unv OnCall", loggedIn: true, webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusId: "2422", liveCallsCount: null, ready: false, observedAt: NOW, source: "API_AGENTSTATUSES" },
        // Active call with missing timestamp -> still CONFIRMED ON_CALL
        { appUserId: "u-active-nots", agentName: "Active NoTs", loggedIn: true, webPhoneStatus: "On Call", agentStatus: "On a Call", agentStatusId: "2422", liveCallsCount: 1, activeCallId: "c-nots", ready: false, observedAt: NOW, source: "API_AGENTSTATUSES" }
    ];
    const wf = eng.evaluateAgentWorkforceIntelligence(rows, { lastLarAt: NOW, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [{ call_uuid: "c-nots", app_user: "u-active-nots" }], syncedAt: NOW } }, NOW);
    assert.equal(wf.canonicalModel.statusCounts.lobbyNotReady, 1, "Freshly logged-in Opener 7025001 must NOT be excluded as stale");
    assert.equal(wf.canonicalModel.statusCounts.staleSession, 1, "Old session without fresh login must remain STALE_SESSION");
    assert.equal(wf.canonicalModel.statusCounts.onCallUnverified, 1);
    assert.equal(wf.canonicalModel.statusCounts.onCall, 1);
    assert.equal(wf.canonicalModel.reconcilesExact, true);
});

test("13-15. Status transition, logout, and phone registration changes across polling cycles", () => {
    const eng = createEngine();
    const t1 = NOW;
    const t2 = NOW + 10000;
    const cycle1 = [{ appUserId: "u-1", agentName: "A1", loggedIn: true, webPhoneStatus: "Registered", psEndpointId: "ep1", agentStatus: "Available", agentStatusId: "2417", ready: true, liveCallsCount: 0, observedAt: t1, source: "API_AGENTSTATUSES" }];
    const cycle2 = [{ appUserId: "u-1", agentName: "A1", loggedIn: true, webPhoneStatus: "On Call", psEndpointId: "ep1", agentStatus: "On a Call", agentStatusId: "2422", ready: false, liveCallsCount: 1, observedAt: t2, source: "API_AGENTSTATUSES" }];
    const cycle3 = [{ appUserId: "u-1", agentName: "A1", loggedIn: false, webPhoneStatus: "Not Registered", agentStatus: "Post Call", agentStatusId: "2421", ready: false, liveCallsCount: 0, observedAt: t2 + 10000, source: "API_AGENTSTATUSES" }];

    const wf1 = eng.evaluateAgentWorkforceIntelligence(cycle1, { lastLarAt: t1, larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 1 }, liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 1 }, liveCallsPayload: { results: [], syncedAt: t1 } }, t1);
    const wf2 = eng.evaluateAgentWorkforceIntelligence(cycle2, { lastLarAt: t2, larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 2 }, liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 2 }, liveCallsPayload: { results: [{ call_uuid: "c1", app_user: "u-1" }], syncedAt: t2 } }, t2);
    const wf3 = eng.evaluateAgentWorkforceIntelligence(cycle3, { lastLarAt: t2 + 10000, larAgentsMeta: { completeness: "COMPLETE", snapshotSeq: 3 }, liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 3 }, liveCallsPayload: { results: [], syncedAt: t2 + 10000 } }, t2 + 10000);

    assert.equal(wf1.canonicalModel.statusCounts.availableReady, 1);
    assert.equal(wf2.canonicalModel.statusCounts.onCall, 1);
    assert.equal(wf3.canonicalModel.statusCounts.loggedIn, 0);
    assert.equal(wf3.phoneSummary.totalRegisteredPhones, 0);
});

test("16-21. Team scope limitation, partial pagination, unavailable feed, temporal skew", () => {
    const eng = createEngine();
    const rows = [{ appUserId: "u-1", agentName: "A1", loggedIn: true, webPhoneStatus: "Registered", agentStatus: "Available", agentStatusId: "2417", ready: true, liveCallsCount: 0, campaignId: "2680", observedAt: NOW, source: "API_AGENTSTATUSES" }];
    const wf = eng.evaluateAgentWorkforceIntelligence(rows, {
        lastLarAt: NOW,
        larAgentsMeta: { completeness: "PARTIAL", snapshotSeq: 10 },
        liveCallsMeta: { completeness: "COMPLETE", snapshotSeq: 10 },
        liveCallsPayload: { results: [], syncedAt: NOW - 60000 }
    }, NOW);
    assert.equal(wf.scopes.teamAttributionAvailable, false);
    assert.equal(wf.temporal.temporalConsistency, "TEMPORALLY_INCONSISTENT");
    assert.ok(wf.discrepancies.some(d => d.classification === "TEAM_ATTRIBUTION_UNAVAILABLE"));
    assert.ok(wf.discrepancies.some(d => d.classification === "TEMPORAL_SKEW"));
    assert.ok(wf.discrepancies.some(d => d.classification === "INCOMPLETE_PAGINATION"));

    // Verified team field partitions cleanly without inventing from campaign
    const teamedRows = [
        { appUserId: "u-t1", agentName: "T1", loggedIn: true, teamId: "702", teamName: "Room 702", webPhoneStatus: "Registered", agentStatus: "Available", agentStatusId: "2417", ready: true, liveCallsCount: 0, observedAt: NOW, source: "API_AGENTSTATUSES" }
    ];
    const wfTeam = eng.evaluateAgentWorkforceIntelligence(teamedRows, { lastLarAt: NOW, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: NOW } }, NOW);
    assert.equal(wfTeam.scopes.teamAttributionAvailable, true);
    assert.equal(wfTeam.scopes.byTeam["702"].loggedIn, 1);
});

test("22-24. Alert Center health states: DEGRADED, UNVERIFIED, and clean HEALTHY recovery", () => {
    const eng = createEngine();
    const deg = eng.getIncidentRegistryHealth([
        { key: "agentStatusesApi", name: "8. Agent Statuses (API)", required: true, health: "PARTIAL" }
    ], { connectionState: "LIVE" });
    assert.equal(deg.isHealthy, false);
    assert.equal(deg.evidenceState, "DEGRADED");

    const unv = eng.getIncidentRegistryHealth([
        { key: "liveFilterTargeting", name: "11. Live Filter Targeting (/api/calls/)", required: false, health: "UNVERIFIED" }
    ], { connectionState: "LIVE" });
    assert.equal(unv.isHealthy, false);
    assert.equal(unv.evidenceState, "UNVERIFIED");

    const ok = eng.getIncidentRegistryHealth([
        { key: "agentStatusesApi", name: "8. Agent Statuses (API)", required: true, health: "LIVE" },
        { key: "liveCallsApi", name: "9. Live Phone Calls (API)", required: true, health: "LIVE" },
        { key: "liveFilterTargeting", name: "11. Live Filter Targeting (/api/calls/)", required: false, health: "VERIFIED" }
    ], { connectionState: "LIVE" });
    assert.equal(ok.isHealthy, true);
    assert.equal(ok.evidenceState, "HEALTHY");
});

test("25. Invariant property test: 50-agent mixed population reconciles exactly with zero phone leakage", () => {
    const eng = createEngine();
    const rows = [];
    for (let i = 0; i < 50; i++) {
        const loggedIn = i < 30;
        const registered = i < 40;
        rows.push({
            appUserId: `u-inv-${i}`,
            agentName: `Opener ${i}`,
            loggedIn,
            loggedInSince: loggedIn ? new Date(NOW - 600000).toISOString() : null,
            webPhoneStatus: registered ? "Registered" : "Not Registered",
            psEndpointId: registered ? `ep_${i}` : null,
            agentStatus: i % 5 === 0 ? "Break" : (i % 5 === 1 ? "Lunch" : (i % 5 === 2 ? "Available" : (i % 5 === 3 ? "Post Call" : null))),
            agentStatusId: i % 5 === 0 ? "2419" : (i % 5 === 1 ? "2420" : (i % 5 === 2 ? "2417" : (i % 5 === 3 ? "2421" : null))),
            campaignId: i % 5 === 4 ? null : "2680",
            hasExplicitCampaign: true,
            activeTime: 0,
            ready: i % 5 === 2 && i % 2 === 0,
            liveCallsCount: 0,
            observedAt: NOW,
            source: "API_AGENTSTATUSES"
        });
    }
    const wf = eng.evaluateAgentWorkforceIntelligence(rows, { lastLarAt: NOW, larAgentsMeta: { completeness: "COMPLETE" }, liveCallsMeta: { completeness: "COMPLETE" }, liveCallsPayload: { results: [], syncedAt: NOW } }, NOW);
    assert.equal(wf.canonicalModel.agents.length, 50);
    assert.equal(wf.canonicalModel.statusCounts.loggedIn, 30);
    assert.equal(wf.phoneSummary.totalRegisteredPhones, 40);
    assert.equal(wf.phoneSummary.registeredIdlePhones + wf.phoneSummary.onCallPhones, wf.phoneSummary.totalRegisteredPhones);
    assert.equal(wf.phoneSummary.activeRegisteredPhones, 30);
    assert.equal(wf.phoneSummary.loggedOutRegisteredPhones, 10);
    assert.equal(wf.canonicalModel.reconcilesExact, true);
    assert.equal(wf.reconcilesExact, true);
});
