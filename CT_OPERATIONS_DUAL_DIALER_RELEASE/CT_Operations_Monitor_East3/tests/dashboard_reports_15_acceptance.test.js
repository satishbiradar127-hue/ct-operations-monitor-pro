const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function extractFunctionSource(src, signature) {
    const idx = src.indexOf(signature);
    assert.ok(idx !== -1, `Could not find ${signature}`);
    const braceStart = src.indexOf("{", idx);
    let depth = 0;
    let inSingle = false, inDouble = false, inTick = false, escape = false;
    for (let i = braceStart; i < src.length; i++) {
        const ch = src[i];
        if (escape) { escape = false; continue; }
        if (ch === "\\") { escape = true; continue; }
        if (!inDouble && !inTick && ch === "'") { inSingle = !inSingle; continue; }
        if (!inSingle && !inTick && ch === '"') { inDouble = !inDouble; continue; }
        if (!inSingle && !inDouble && ch === "`") { inTick = !inTick; continue; }
        if (inSingle || inDouble || inTick) continue;
        if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) return src.slice(idx, i + 1);
        }
    }
    throw new Error(`Unbalanced braces for ${signature}`);
}

const PRINCIPAL_TABS = [
    "overview",
    "filter-reports",
    "campaign-performance",
    "sales-review",
    "inbound-outbound",
    "feed-health",
    "mis-reports"
];

const ENTERPRISE_TABS = [
    "lft-attribution",
    "filter-performance",
    "tag-inventory",
    "list-dialing",
    "list-sales",
    "campaign-vs-filter",
    "filter-movement",
    "attribution-audit"
];

test("Phase A/B/C: Dashboard 6 primary cards, Sales Summary NOT ELIGIBLE, LFT 6-card structure, and all 15 Reports Center tabs exist", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");

    // 6 Primary Dashboard Cards
    for (const cardId of [
        "ct-card-agent-workforce",
        "ct-card-outbound-perf",
        "ct-card-inbound-perf",
        "ct-card-lead-inventory",
        "ct-card-queue-wait",
        "ct-card-sales-summary"
    ]) {
        assert.ok(dashSrc.includes(cardId), `Missing primary dashboard card ${cardId}`);
    }

    // Sales Summary uses NOT ELIGIBLE (never Unresolved on card 6)
    const card6Start = dashSrc.indexOf('id="ct-card-sales-summary"');
    const card6End = dashSrc.indexOf("</header>", card6Start);
    const card6Html = dashSrc.slice(card6Start, card6End > card6Start ? card6End : card6Start + 3500);
    assert.ok(card6Html.includes("NOT ELIGIBLE"), "Sales Summary card must display NOT ELIGIBLE");
    assert.ok(!/UNRESOLVED/i.test(card6Html), "Sales Summary card must not display UNRESOLVED");

    // LFT 6 horizontal cards
    for (const lftCard of [
        "01 TARGETING",
        "02 ACTIVITY",
        "03 SALES",
        "04 PASS ANALYSIS",
        "05 NEXT BEST FILTERS",
        "06 LAST 2 FILTER MOVEMENTS"
    ]) {
        assert.ok(dashSrc.includes(lftCard), `Missing LFT card ${lftCard}`);
    }

    // All 15 Reports Center tabs
    for (const tab of [...PRINCIPAL_TABS, ...ENTERPRISE_TABS]) {
        assert.ok(dashSrc.includes(`data-reports-tab="${tab}"`), `Missing Reports Center tab ${tab}`);
    }
});

test("Phase C/D: All 8 Enterprise Reports + CSV exports preserve scope, filters, sorting, zero NaN/undefined, and zero silent truncation", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const fnStart = dashSrc.indexOf("const ENTERPRISE_REPORT_TABS = new Set([");
    const fnEnd = dashSrc.indexOf("function downloadEnterpriseReportCsv()");
    assert.ok(fnStart !== -1 && fnEnd > fnStart, "Could not locate enterprise report block");
    const erBundleSrc = dashSrc.slice(fnStart, fnEnd);

    const now = Date.now();
    const mockFeed = {
        callsRateLimitCooldownUntil: 0,
        calls429Consecutive: 0,
        campaignLiveFilterApiByCampaignId: {
            "2680": { campaignId: "2680", campaignName: "TS FRESH", filterId: "5817", filterName: "TS 12/14 MAIN", filterCount: 44162, runningState: "RUNNING — VERIFIED", observedAt: now },
            "2679": { campaignId: "2679", campaignName: "TS 10/19", filterId: "5486", filterName: "TS 12/08", filterCount: 1500, runningState: "RUNNING — VERIFIED", observedAt: now }
        },
        liveFilterApiByCampaignFilterKey: {
            "2680:5817": {
                campaignId: "2680", filterId: "5817", dials: 1200, humanConnects: 80, machineConnects: 900, abandoned: 1,
                isComplete: false, observedAt: now, reconciliation: { status: "UNVERIFIED", reason: "No per-call filter_id" },
                currentFilter7d: { dials: 5000, humanConnects: undefined } // tests undefined humanConnects guard!
            },
            "2679:5486": {
                campaignId: "2679", filterId: "5486", dials: 36723, humanConnects: 2100, machineConnects: 25000, abandoned: 3,
                isComplete: true, observedAt: now, reconciliation: { status: "IN_SYNC", reason: "Matched 36,723 / 36,723" },
                currentFilter7d: { dials: 40000, humanConnects: 2400 }
            }
        },
        liveFilterTagActivityByCampaignFilterKey: {
            "2680:5817": {
                campaignId: "2680", filterId: "5817", totalActiveCalls: 4, resolvedActiveCalls: 3, unresolvedActiveCalls: 1,
                multiTagOverlapCount: 1, excludeConflictCount: 0, filterToCallAttributionStatus: "PARTIAL", observedAt: now,
                targetTags: [{ tagId: "3208", tagName: "List, \"Alpha\"", role: "TARGET", status: "ACTIVE", totalTagContacts: 12000, activeCalls: 3, uniqueContactsDialed: null, lastActivityIso: new Date(now).toISOString() }],
                removedTags: [], excludeTags: []
            }
        },
        livePhoneCalls: [{ call_uuid: "u-1", campaign: 2680, contact: 5001, start: new Date(now).toISOString() }],
        recentApiTransitions: [{ campaignId: "2680", campaignName: "TS FRESH", previousFilterName: "OLD", currentFilterName: "TS 12/14 MAIN", previousCount: 45000, currentCount: 44162, observedAt: now }]
    };

    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, JSON,
        state: {
            erFilters: { dateRange: "today", campaign: "all", filter: "all", tag: "all", search: "", sortKey: "", sortDir: "desc" },
            salesSummary: {
                allCandidates: [
                    { liveFilterId: "5817", liveFilterName: "TS 12/14 MAIN", eligibilityDecision: "INCLUDE" },
                    { liveFilterId: "5817", liveFilterName: "TS 12/14 MAIN", eligibilityDecision: "HOLD" },
                    { liveFilterId: "5486", liveFilterName: "TS 12/08", eligibilityDecision: "EXCLUDE" }
                ]
            }
        },
        intelligenceEngine: {
            getLiveFilterIntelligenceSummary: () => ({
                inventory: [
                    { id: "5817", campaignId: "2680", campaignName: "TS FRESH", name: "TS 12/14 MAIN", availableLeads: 44162, dialsToday: 1200, humanConnectsToday: 80 },
                    { id: "5486", campaignId: "2679", campaignName: "TS 10/19", name: "TS 12/08", availableLeads: 1500, dialsToday: 36723, humanConnectsToday: 2100 }
                ]
            }),
            history: []
        },
        getCachedSalesDomFeed: () => mockFeed,
        formatNumber: (n) => Number(n).toLocaleString("en-US"),
        formatDateTime: (d) => d.toISOString(),
        escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    };
    vm.runInNewContext(erBundleSrc, sandbox);

    const ctx = {
        prepared: [
            { id: "2680", rawId: "2680", name: "TS FRESH", __outbound: 81900, __human: 6098, campaignTotalContacts: 230 },
            { id: "2679", rawId: "2679", name: "TS 10/19", __outbound: 36723, __human: 2100, campaignTotalContacts: 1500 }
        ],
        nowMs: now
    };

    for (const tab of ENTERPRISE_TABS) {
        const spec = sandbox.buildEnterpriseReportSpec(tab, ctx);
        const csv = sandbox.exportEnterpriseReportToCsvText(tab, ctx);
        const lines = csv.split("\n");
        assert.strictEqual(lines.length, spec.rows.length + 1, `${tab}: CSV row count must exactly equal displayed rows + header (no truncation)`);
        assert.ok(!csv.includes("NaN") && !csv.includes("undefined"), `${tab}: CSV must not contain NaN or undefined`);
    }

    // Verify 7d undefined humanConnects guard (would be NaN% before fix)
    sandbox.state.erFilters.dateRange = "7d";
    const spec7d = sandbox.buildEnterpriseReportSpec("filter-performance", ctx);
    const row5817 = spec7d.rows.find(r => r.filter.includes("#5817"));
    assert.strictEqual(row5817.connRate, "UNAVAILABLE", "Undefined 7d humanConnects must yield UNAVAILABLE, never NaN%");

    // Verify campaign filter isolation
    sandbox.state.erFilters.dateRange = "today";
    sandbox.state.erFilters.campaign = "2679";
    const filteredSpec = sandbox.buildEnterpriseReportSpec("filter-performance", ctx);
    assert.strictEqual(filteredSpec.rows.length, 1);
    assert.ok(filteredSpec.rows[0].filter.includes("#5486"));
    const filteredCsv = sandbox.exportEnterpriseReportToCsvText("filter-performance", ctx);
    assert.strictEqual(filteredCsv.split("\n").length, 2);
});

test("Phase D: exportCurrentReport executes cleanly for all 15 Reports Center tabs", async () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const erStart = dashSrc.indexOf("const ENTERPRISE_REPORT_TABS = new Set([");
    const erEnd = dashSrc.indexOf("function downloadEnterpriseReportCsv()");
    const erBundleSrc = dashSrc.slice(erStart, erEnd);
    const fnExport = extractFunctionSource(dashSrc, "async function exportCurrentReport()");
    const fnAbanOut = extractFunctionSource(dashSrc, "function computeOutboundAbandonment(");
    const fnAbanIn = extractFunctionSource(dashSrc, "function computeInboundAbandonment(");

    let copied = "";
    const now = Date.now();
    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, JSON, Promise,
        state: {
            activeReportsTab: "overview",
            operatingCampaign: "2680",
            campaigns: [{ id: "2680", rawId: "2680", name: "TS FRESH", dials: 1000, connected: 100 }],
            queues: [{ id: "1", callsTodayTotal: 50, answeredCalls: 40, notAnsweredCalls: 5, callersWaiting: 1, maxWaitTimeToday: 12 }],
            agents: [],
            salesSummary: { strictlyVerifiedCount: 5, heldCandidateCount: 2, eligibleCount: 5, holdCount: 2, excludeCount: 1, allCandidates: [], whatsappReport: { text: "WA REPORT OK" } },
            erFilters: { dateRange: "today", campaign: "all", filter: "all", tag: "all", search: "", sortKey: "", sortDir: "desc" }
        },
        window: { CT: { writeTextToClipboard: async (txt) => { copied = txt; return true; } } },
        navigator: {},
        intelligenceEngine: {
            getLiveFilterIntelligenceSummary: () => ({ inventory: [{ id: "5817", filterKey: "2680:5817", campaignId: "2680", campaignName: "TS FRESH", name: "TS 12/14 MAIN", availableLeads: 44162 }], summary: { availableLeads: 44162, totalMatchingContacts: 44162 } }),
            getDailyFilterReport: () => ({ formattedText: "DAILY FILTER REPORT OK" }),
            getMisPerformanceSummary: () => ({ dateKey: "2026-12-22" }),
            exportMisReportToCsv: () => "Date,Dials\n2026-12-22,1000",
            history: []
        },
        getCachedSalesDomFeed: () => ({ campaignLiveFilterApiByCampaignId: {}, liveFilterApiByCampaignFilterKey: {}, liveFilterTagActivityByCampaignFilterKey: {}, livePhoneCalls: [], recentApiTransitions: [] }),
        prepareCampaigns: (c) => c,
        orderCampaigns: (c) => c,
        summarize: () => ({ dials: 1000, connected: 100, agentConnect: 80, abandoned: 2, loggedIn: 39, waiting: 10, onCall: 20, postCall: 3, paused: 6, contacts: 44162, goals: 5, maxWait: 12, campaignsCount: 1, total: 1 }),
        resolveOperatingFilterLeadInventory: () => ({ availableLeads: 44162 }),
        computeCanonicalLeadRunway: () => ({ runwayHeadline: "44,162 leads" }),
        summarizeInboundQueues: () => ({ callersWaiting: 1, callsToday: 50, answeredCalls: 40, notAnsweredCalls: 5, maxWaitTimeToday: 12, goals: 0 }),
        computeFeedHealthMatrix: () => [{ name: "Campaigns", health: "LIVE", freshness: "2s", lastOkStr: "now", lastFailStr: "—", errorReason: "" }],
        formatDateTime: (d) => d.toISOString(),
        formatNumber: (n) => Number(n).toLocaleString("en-US"),
        escapeHtml: (s) => String(s),
        showActionNotice: () => {}
    };
    vm.runInNewContext([erBundleSrc, fnAbanOut, fnAbanIn, fnExport].join("\n;\n"), sandbox);

    for (const tab of [...PRINCIPAL_TABS, ...ENTERPRISE_TABS]) {
        copied = "";
        sandbox.state.activeReportsTab = tab;
        await sandbox.exportCurrentReport();
        assert.ok(copied.length > 0, `${tab}: exportCurrentReport must produce non-empty export`);
        assert.ok(!copied.includes("NaN") && !copied.includes("undefined"), `${tab}: exportCurrentReport must not leak NaN/undefined`);
    }
});
