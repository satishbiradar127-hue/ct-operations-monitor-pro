"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function extractFunctionSource(source, signature) {
    const start = source.indexOf(signature);
    assert.ok(start !== -1, `Could not find function signature: ${signature}`);
    let i = source.indexOf("{", start);
    assert.ok(i !== -1, `Could not find opening brace for: ${signature}`);
    let depth = 0;
    let inSingle = false, inDouble = false, inTemplate = false, inLineComment = false, inBlockComment = false;
    for (; i < source.length; i++) {
        const ch = source[i];
        const prev = source[i - 1];
        const next = source[i + 1];
        if (inLineComment) { if (ch === "\n") inLineComment = false; continue; }
        if (inBlockComment) { if (prev === "*" && ch === "/") inBlockComment = false; continue; }
        if (inSingle) { if (ch === "'" && prev !== "\\") inSingle = false; continue; }
        if (inDouble) { if (ch === '"' && prev !== "\\") inDouble = false; continue; }
        if (inTemplate) { if (ch === "`" && prev !== "\\") inTemplate = false; continue; }
        if (ch === "/" && next === "/") { inLineComment = true; i++; continue; }
        if (ch === "/" && next === "*") { inBlockComment = true; i++; continue; }
        if (ch === "'") { inSingle = true; continue; }
        if (ch === '"') { inDouble = true; continue; }
        if (ch === "`") { inTemplate = true; continue; }
        if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) return source.slice(start, i + 1);
        }
    }
    throw new Error(`Unterminated function body for: ${signature}`);
}

test("Enterprise 1: EAST-3 manifest & source/dist parity", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    assert.strictEqual(manifest.version, "11.5.0");
    assert.deepStrictEqual(manifest.host_permissions, ["https://east-3.calltools.io/*"]);
    for (const rel of ["src/helpers.js", "src/content.js", "src/dashboard.js", "src/dashboard.css"]) {
        const s = fs.readFileSync(path.join(ROOT, rel), "utf8");
        const d = fs.readFileSync(path.join(ROOT, "dist", rel), "utf8");
        assert.strictEqual(s, d, `${rel} must match dist/${rel}`);
    }
});

test("Enterprise 2: Filter-to-call attribution distinguishes RUNNING — VERIFIED vs CAMPAIGN-ASSOCIATED (FILTER UNVERIFIED)", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const fnAttr = extractFunctionSource(contentSrc, "async function computeTagLevelAttribution(cid, fid, lfDetail, tailCalls, matchedEndedCalls, nowTs, runningStateArg)");
    const fnRec = extractFunctionSource(contentSrc, "function recordLftLivePhoneCallsSnapshot(calls, nowTs)");
    const fnTrim = extractFunctionSource(contentSrc, "function trimLftContactCache(nowTs)");
    const now = Date.now();
    const recentIso = new Date(now - 20000).toISOString();

    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, Promise, encodeURIComponent,
        lftContactTagsCache: new Map(),
        lftRecentLpcByCampaign: new Map(),
        lftKnownTargetTagsByFilter: { "6266": ["3204"] },
        lftTagLastActivityByCampaignFilter: {},
        LFT_CONTACT_TTL_MS: 300000,
        LFT_CONTACT_CACHE_MAX: 500,
        LFT_LPC_WINDOW_MS: 300000,
        cachedTagsMetaById: { "3204": { id: "3204", name: "47426020501 63.5k 20261018", contactCount: 55634, lastUsedOn: recentIso } },
        cachedTagsCatalogMap: { "3204": "47426020501 63.5k 20261018" },
        ensureTagsCatalogLoaded: async () => ({ status: "COMPLETE" }),
        readStoredSalesFeed: () => ({
            livePhoneCalls: [{ call_uuid: "uuid-1", campaign: 2680, contact: 9001, start: recentIso }]
        }),
        readOnlyJsonGet: async () => ({ id: 9001, tags: [3204], last_call_outbound: recentIso, calls_outbound: 1 })
    };
    vm.runInNewContext([fnTrim, fnRec, fnAttr].join("\n"), sandbox);

    // When runningState is UNVERIFIED, tag 3204 must NOT be labeled ACTIVE — VERIFIED
    const unvAttr = await sandbox.computeTagLevelAttribution("2680", "6266", { filter_tags: [3204], exclude_tags: [] }, [], [], now, "UNVERIFIED");
    assert.strictEqual(unvAttr.filterToCallAttributionStatus, "UNVERIFIED");
    assert.strictEqual(unvAttr.targetTags[0].status, "CAMPAIGN-ASSOCIATED (FILTER UNVERIFIED)");

    // When runningState is RUNNING — VERIFIED, tag 3204 is ACTIVE — VERIFIED
    const verAttr = await sandbox.computeTagLevelAttribution("2680", "6266", { filter_tags: [3204], exclude_tags: [] }, [], [], now, "RUNNING — VERIFIED");
    assert.strictEqual(verAttr.filterToCallAttributionStatus, "VERIFIED");
    assert.strictEqual(verAttr.targetTags[0].status, "ACTIVE — VERIFIED");
    assert.strictEqual(verAttr.targetTags[0].uniqueContactsDialed, 1);
    assert.strictEqual(verAttr.targetTags[0].callableLeads, null);
});

test("Enterprise 3: Single-flight GET deduplication & HTTP 429 cooldown protection in content.js", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("const callsInFlightByUrl = new Map();"), "Must have shared single-flight URL map");
    const gapMatch = contentSrc.match(/const CALLS_MIN_GAP_MS = (\d+);/);
    assert.ok(gapMatch && Number(gapMatch[1]) >= 900, "Must enforce >= 900ms gap on /api/calls/");
    assert.ok(contentSrc.includes("callsRateLimitCooldownUntil"), "Must persist API rate-limit cooldown state");
});

test("Enterprise 4: All 8 Reports Center tabs, filters, UNAVAILABLE guards, and CSV export parity", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const expectedTabs = [
        "lft-attribution", "filter-performance", "tag-inventory", "list-dialing",
        "list-sales", "campaign-vs-filter", "filter-movement", "attribution-audit"
    ];
    for (const t of expectedTabs) {
        assert.ok(dashSrc.includes(`data-reports-tab="${t}"`), `Reports Center must include tab button ${t}`);
    }

    const fnStart = dashSrc.indexOf("function buildEnterpriseReportSpec(tab, ctx)");
    const fnEnd = dashSrc.indexOf("function downloadEnterpriseReportCsv()");
    assert.ok(fnStart !== -1 && fnEnd > fnStart, "Could not locate enterprise report functions in dashboard.js");
    const erBundleSrc = dashSrc.slice(fnStart, fnEnd);

    const now = Date.now();
    const mockFeed = {
        callsRateLimitCooldownUntil: 0,
        calls429Consecutive: 0,
        campaignLiveFilterApiByCampaignId: {
            "2680": { campaignId: "2680", campaignName: "TS FRESH", filterId: "6266", filterName: "TS OCT TEST 47426020501 never called", filterCount: 25535, runningState: "RUNNING — VERIFIED", observedAt: now }
        },
        liveFilterApiByCampaignFilterKey: {
            "2680:6266": { campaignId: "2680", filterId: "6266", dials: 20953, humanConnects: 1049, machineConnects: 17333, abandoned: 0, isComplete: true, observedAt: now, reconciliation: { status: "IN_SYNC", reason: "Matched" } }
        },
        liveFilterTagActivityByCampaignFilterKey: {
            "2680:6266": {
                campaignId: "2680", filterId: "6266", totalActiveCalls: 10, resolvedActiveCalls: 10, unresolvedActiveCalls: 0, multiTagOverlapCount: 0, excludeConflictCount: 0,
                filterToCallAttributionStatus: "VERIFIED", observedAt: now,
                targetTags: [{ tagId: "3204", tagName: "47426020501 63.5k 20261018", role: "TARGET", status: "ACTIVE — VERIFIED", totalTagContacts: 55634, activeCalls: 10, uniqueContactsDialed: 10, lastActivityIso: new Date(now).toISOString() }],
                removedTags: [], excludeTags: []
            }
        },
        livePhoneCalls: [{ call_uuid: "u-1", campaign: 2680, contact: 5001, start: new Date(now).toISOString() }],
        recentApiTransitions: [{ campaignId: "2680", campaignName: "TS FRESH", previousFilterName: "OLD", currentFilterName: "TS OCT TEST 47426020501 never called", previousCount: 26467, currentCount: 25535, observedAt: now }]
    };

    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, JSON,
        state: {
            erFilters: { dateRange: "today", campaign: "all", filter: "all", tag: "all", search: "", sortKey: "", sortDir: "desc" },
            salesSummary: { allCandidates: [{ liveFilterId: "6266", liveFilterName: "TS OCT TEST 47426020501 never called", eligibilityDecision: "INCLUDE" }] }
        },
        intelligenceEngine: {
            getLiveFilterIntelligenceSummary: () => ({ inventory: [{ id: "6266", campaignId: "2680", campaignName: "TS FRESH", name: "TS OCT TEST 47426020501 never called", availableLeads: 25535, dialsToday: 20953, humanConnectsToday: 1049 }] }),
            history: []
        },
        getCachedSalesDomFeed: () => mockFeed,
        formatNumber: (n) => Number(n).toLocaleString("en-US"),
        formatDateTime: (d) => d.toISOString(),
        escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    };
    vm.runInNewContext(erBundleSrc, sandbox);

    const ctx = { prepared: [{ id: "2680", rawId: "2680", name: "TS FRESH", __outbound: 81900, __human: 6098, campaignTotalContacts: 230 }], nowMs: now };
    for (const t of expectedTabs) {
        const html = sandbox.renderEnterpriseReportTab(t, ctx);
        const csv = sandbox.exportEnterpriseReportToCsvText(t, ctx);
        assert.ok(html.includes("ct-reports-table"), `Tab ${t} must render report table`);
        assert.ok(csv.split("\n").length >= 2, `Tab ${t} CSV export must include header and data rows`);
    }

    // Report 3 (tag-inventory) must never calculate depletion from 55,634 account-wide contacts
    const tagInvHtml = sandbox.renderEnterpriseReportTab("tag-inventory", ctx);
    assert.ok(tagInvHtml.includes("UNAVAILABLE"), "Depletion rate must be UNAVAILABLE");
});

test("Enterprise 5: Dashboard non-empty integrity, idempotent mount guard, and SPA recovery hooks", () => {
    for (const rel of ["src/helpers.js", "src/parser.js", "src/intelligence.js", "src/dashboard.js", "src/content.js", "src/dashboard.css"]) {
        const s = fs.readFileSync(path.join(ROOT, rel), "utf8");
        const d = fs.readFileSync(path.join(ROOT, "dist", rel), "utf8");
        assert.ok(s.length > 10000, `${rel} must be non-empty`);
        assert.strictEqual(s, d, `${rel} must have byte parity with dist/${rel}`);
    }
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(dashSrc.includes("ct-operations-dashboard-east3"), "dashboard.js must define root mount ID");
    assert.ok(contentSrc.includes("interceptSpa"), "content.js must handle SPA navigation");
    assert.ok(contentSrc.includes("CT_EAST_3_SALES_FEED_UPDATED"), "content.js must dispatch feed update events");
});

test("Enterprise 6: Reproduce TS FRESH (#2680) / Filter #5817 / #3208 & #6068 — 5-level attribution, zero multi-tag double counting, and Report 3 exact tag/filter relationship", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const fnAttr = extractFunctionSource(contentSrc, "async function computeTagLevelAttribution(cid, fid, lfDetail, tailCalls, matchedEndedCalls, nowTs, runningStateArg)");
    const fnRec = extractFunctionSource(contentSrc, "function recordLftLivePhoneCallsSnapshot(calls, nowTs)");
    const fnTrim = extractFunctionSource(contentSrc, "function trimLftContactCache(nowTs)");
    const now = Date.now();
    const recentIso = new Date(now - 15000).toISOString();

    // 4 active calls on TS FRESH (#2680): 1 multi-tag (#3208 + #6068), 1 #3208, 2 #6068
    const sandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, Promise, encodeURIComponent,
        lftContactTagsCache: new Map(),
        lftRecentLpcByCampaign: new Map(),
        lftKnownTargetTagsByFilter: { "5817": ["3208", "6068"] },
        lftTagLastActivityByCampaignFilter: {},
        LFT_CONTACT_TTL_MS: 300000,
        LFT_CONTACT_CACHE_MAX: 500,
        LFT_LPC_WINDOW_MS: 300000,
        cachedTagsMetaById: {
            "3208": { id: "3208", name: "47426031907 76.0k 20261018", contactCount: 76000, lastUsedOn: recentIso },
            "6068": { id: "6068", name: "64726111505 JULSEP24 5M REST 17.2k 20261215", contactCount: 17200, lastUsedOn: recentIso },
            "2923": { id: "2923", name: "TS FIRE", contactCount: 859971, lastUsedOn: recentIso }
        },
        cachedTagsCatalogMap: { "3208": "47426031907 76.0k 20261018", "6068": "64726111505 JULSEP24 5M REST 17.2k 20261215", "2923": "TS FIRE" },
        ensureTagsCatalogLoaded: async () => ({ status: "COMPLETE" }),
        readStoredSalesFeed: () => ({
            livePhoneCalls: [
                { call_uuid: "c1", campaign: 2680, contact: 101, start: recentIso },
                { call_uuid: "c2", campaign: 2680, contact: 102, start: recentIso },
                { call_uuid: "c3", campaign: 2680, contact: 103, start: recentIso },
                { call_uuid: "c4", campaign: 2680, contact: 104, start: recentIso }
            ]
        }),
        readOnlyJsonGet: async (url) => {
            if (url.includes("/101/")) return { id: 101, tags: [3208, 6068], last_call_outbound: recentIso, calls_outbound: 1 };
            if (url.includes("/102/")) return { id: 102, tags: [3208], last_call_outbound: recentIso, calls_outbound: 1 };
            return { id: 103, tags: [6068], last_call_outbound: recentIso, calls_outbound: 1 };
        }
    };
    vm.runInNewContext([fnTrim, fnRec, fnAttr].join("\n"), sandbox);

    const attr = await sandbox.computeTagLevelAttribution("2680", "5817", { filter_tags: [3208, 6068], exclude_tags: [2923] }, [], [], now, "UNVERIFIED");
    // 4/4 contacts resolved, but runningState=UNVERIFIED => 0 filterVerifiedCalls, 4 campaignAssociatedCalls, 0 double-counting
    assert.strictEqual(attr.totalActiveCalls, 4);
    assert.strictEqual(attr.resolvedActiveCalls, 4);
    assert.strictEqual(attr.filterVerifiedCalls, 0);
    assert.strictEqual(attr.campaignAssociatedCalls, 4);
    assert.strictEqual(attr.activeCallRecords.length, 4, "Every active call must appear exactly once");
    assert.strictEqual(attr.multiTagOverlapCount, 1);
    assert.strictEqual(attr.filterToCallAttributionStatus, "UNVERIFIED");
    assert.strictEqual(attr.targetTags[0].attributionLevel, "CAMPAIGN-ASSOCIATED");
    assert.strictEqual(attr.excludeTags[0].filterRelationship, "EXCLUDED_IN_FILTER");

    // Verify Report 3 renders configured filter relationship, excluded role, and report header bar
    const fnStart = dashSrc.indexOf("function buildEnterpriseReportSpec(tab, ctx)");
    const fnEnd = dashSrc.indexOf("function downloadEnterpriseReportCsv()");
    const erSandbox = {
        Date, Math, Number, String, Array, Object, Set, Map, JSON,
        state: { erFilters: { dateRange: "today", campaign: "all", filter: "all", tag: "all", search: "", sortKey: "", sortDir: "desc" }, salesSummary: null },
        intelligenceEngine: { getLiveFilterIntelligenceSummary: () => ({ inventory: [{ id: "5817", campaignId: "2680", campaignName: "TS FRESH", name: "TS 12/14 MAIN" }] }), history: [] },
        getCachedSalesDomFeed: () => ({
            campaignLiveFilterApiByCampaignId: { "2680": { campaignId: "2680", campaignName: "TS FRESH", filterId: "5817", filterName: "TS 12/14 MAIN", runningState: "UNVERIFIED", observedAt: now } },
            liveFilterTagActivityByCampaignFilterKey: { "2680:5817": attr }
        }),
        formatNumber: (n) => Number(n).toLocaleString("en-US"),
        formatDateTime: (d) => d.toISOString(),
        escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    };
    vm.runInNewContext(dashSrc.slice(fnStart, fnEnd), erSandbox);
    const rep3Html = erSandbox.renderEnterpriseReportTab("tag-inventory", { prepared: [{ id: "2680", rawId: "2680", name: "TS FRESH" }], nowMs: now });
    assert.ok(rep3Html.includes("ct-er-header-bar"), "Must render Report Header Bar");
    assert.ok(rep3Html.includes("ct-er-kpi-strip"), "Must render KPI summary strip");
    assert.ok(rep3Html.includes("CONFIGURED_IN_FILTER"), "Must show CONFIGURED_IN_FILTER relationship");
    assert.ok(rep3Html.includes("EXCLUDED_IN_FILTER"), "Must show EXCLUDED_IN_FILTER relationship for #2923");
});

test("Enterprise 7: safeAtomicWrite blocks zero-byte truncation & stale-buffer conflicts on dashboard.js", () => {
    const os = require("node:os");
    const { safeAtomicWrite, sha256 } = require(path.join(ROOT, "scripts", "safe_write.js"));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ct-east3-safe-write-"));
    const target = path.join(tmpDir, "dashboard.js");
    const auditLog = path.join(tmpDir, "write_audit.jsonl");
    const initial = "console.log('EAST-3 dashboard baseline');\n".repeat(10);
    fs.writeFileSync(target, initial, "utf8");
    const prevSha = sha256(Buffer.from(initial, "utf8"));

    // 1. Zero-byte write must be blocked
    const zeroRes = safeAtomicWrite(target, "", { relName: "src/dashboard.js", auditLogPath: auditLog });
    assert.strictEqual(zeroRes.ok, false);
    assert.strictEqual(zeroRes.blocked, true);
    assert.strictEqual(fs.readFileSync(target, "utf8"), initial, "Target must remain intact after zero-byte block");

    // 2. Stale-buffer expectedPrevSha256 mismatch must be blocked
    const staleRes = safeAtomicWrite(target, initial + "// new\n", { relName: "src/dashboard.js", expectedPrevSha256: "DEAD_SHA", auditLogPath: auditLog });
    assert.strictEqual(staleRes.ok, false);
    assert.strictEqual(staleRes.blocked, true);
    assert.strictEqual(fs.readFileSync(target, "utf8"), initial, "Target must remain intact after stale-buffer block");

    // 3. Valid atomic write with matching expectedPrevSha256 succeeds
    const validRes = safeAtomicWrite(target, initial + "// valid\n", { relName: "custom_module.js", expectedPrevSha256: prevSha, auditLogPath: auditLog });
    assert.strictEqual(validRes.ok, true);
    assert.ok(validRes.bytes > initial.length);
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("Enterprise 8: Running Lists & Tag Attribution replacement renders 6 sections (A-F), 6 KPI cards, and isolates Campaign-Associated from Currently Supplying", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const statusStart = dashSrc.indexOf("// Canonical Running State & Tag Attribution");
    const statusEnd = dashSrc.indexOf("// 3. Slots 01-06 & Today's Filter Summary");
    assert.ok(statusStart !== -1 && statusEnd > statusStart, "Could not locate Running Lists block in dashboard.js");
    const renderSnippet = dashSrc.slice(statusStart, statusEnd);

    const now = Date.now();
    const makeEl = () => ({ textContent: "", className: "", title: "", innerHTML: "" });
    const statusEl = makeEl();
    const tagsMetaEl = makeEl();
    const tagsBodyEl = makeEl();

    const sandbox = {
        Date, Number, String, Array, Object, Math,
        cId: "2680", cName: "TS FRESH", fId: "5817", fName: "TS 12/14 MAIN",
        fAvailContacts: 26612, fTotalMatches: 28000,
        targetCamp: { id: "2680", active: true },
        campLfApi: { campaignId: "2680", filterId: "5817", filterName: "TS 12/14 MAIN", runningState: "UNVERIFIED", observedAt: now },
        curFeed: {
            liveFilterTagActivityByCampaignFilterKey: {
                "2680:5817": {
                    campaignId: "2680", filterId: "5817",
                    totalActiveCalls: 8, resolvedActiveCalls: 8, unresolvedActiveCalls: 0,
                    filterVerifiedCalls: 0, campaignAssociatedCalls: 8,
                    multiTagOverlapCount: 0, excludeConflictCount: 0,
                    filterToCallAttributionStatus: "UNVERIFIED",
                    observedAt: now,
                    targetTags: [
                        { tagId: "3208", tagName: "47426031907 76.0k 20261018", role: "TARGET", status: "CAMPAIGN-ASSOCIATED (FILTER UNVERIFIED)", totalTagContacts: 62827, activeCalls: 8, lastActivityIso: new Date(now).toISOString() },
                        { tagId: "6068", tagName: "64726111505 JULSEP24 5M REST 17.2k 20261215", role: "TARGET", status: "INACTIVE IN OBSERVATION WINDOW", totalTagContacts: 17200, activeCalls: 0, lastActivityIso: null }
                    ],
                    removedTags: [],
                    excludeTags: [{ tagId: "2923", tagName: "TS FIRE", role: "EXCLUDE", status: "EXCLUDED", totalTagContacts: 859971 }]
                }
            }
        },
        root: null,
        refs: { topFilterStatus: statusEl, lftTagsMeta: tagsMetaEl, lftTagsBody: tagsBodyEl },
        setText: (el, txt) => { el.textContent = String(txt); },
        setClass: (el, cls) => { el.className = String(cls); },
        formatNumber: (n) => Number(n).toLocaleString("en-US"),
        escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    };
    vm.runInNewContext(renderSnippet, sandbox);

    const html = tagsBodyEl.innerHTML;
    assert.ok(html.includes("ct-rl-context-bar"), "Must render Context Bar");
    assert.ok(html.includes("ct-rl-kpi-grid"), "Must render 6-KPI Attribution Summary Grid");
    assert.ok(html.includes("FILTER-TO-CALL ATTRIBUTION: UNVERIFIED"), "8/8 resolved with UNVERIFIED runningState must preserve UNVERIFIED attribution status");
    assert.ok(html.includes("Formula: 0 / 8 filter-verified"), "Must show explicit 0 / 8 denominator for Attribution Coverage %");
    assert.ok(html.includes("VIEW LIST INTELLIGENCE") && html.includes("OPEN FILTER PERFORMANCE") && html.includes("VIEW ATTRIBUTION REPORT"), "Must render Reports Center launcher buttons instead of inline reporting tables");
    assert.ok(!html.includes("E. List Inventory &amp; Performance"), "Detailed reporting tables must live in Reports Center, not on the main dashboard");
});

test("Enterprise 9: syncAndHealProject recovers zero-byte src/dashboard.js from dist without corrupting dist", () => {
    const os = require("node:os");
    const { syncAndHealProject } = require(path.join(ROOT, "scripts", "sync_dist.js"));
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ct-east3-sync-heal-"));
    fs.mkdirSync(path.join(tmpRoot, "src"), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, "dist", "src"), { recursive: true });
    fs.copyFileSync(path.join(ROOT, "manifest.json"), path.join(tmpRoot, "manifest.json"));
    fs.copyFileSync(path.join(ROOT, "dist", "manifest.json"), path.join(tmpRoot, "dist", "manifest.json"));
    for (const rel of ["src/background.js", "src/helpers.js", "src/parser.js", "src/intelligence.js", "src/dashboard.js", "src/content.js", "src/ng_bridge.js", "src/dashboard.css"]) {
        const buf = fs.readFileSync(path.join(ROOT, rel));
        fs.writeFileSync(path.join(tmpRoot, rel), buf);
        fs.writeFileSync(path.join(tmpRoot, "dist", rel), buf);
    }
    // Simulate 0-byte IDE flush on src/dashboard.js
    fs.writeFileSync(path.join(tmpRoot, "src", "dashboard.js"), "");
    const res = syncAndHealProject(tmpRoot, { auditLogPath: path.join(tmpRoot, "write_audit.jsonl") });
    assert.strictEqual(res.ok, true, "syncAndHealProject must self-heal and pass integrity");
    const dashRec = res.results.find(r => r.rel === "src/dashboard.js");
    assert.strictEqual(dashRec.action, "RECOVERED_SRC_FROM_DIST");
    assert.strictEqual(fs.readFileSync(path.join(tmpRoot, "src", "dashboard.js")).length, fs.readFileSync(path.join(tmpRoot, "dist", "src", "dashboard.js")).length);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test("Enterprise 10: dashboard.js routeTimer recovers from detached root or wiped shell without duplicating roots", () => {
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    assert.ok(dashSrc.includes("root.isConnected === false"), "Must detect detached dashboard root");
    assert.ok(dashSrc.includes('!root.querySelector(".ct-shell")'), "Must detect wiped dashboard shell");
    assert.ok(dashSrc.includes("if (!existing.isConnected && document.body)"), "ensureRoot must re-attach detached root");
    assert.ok(dashSrc.includes("if (!document.body) return null;"), "ensureRoot must guard against null document.body during early boot");
});

test("Enterprise 11: Workforce state-transition tracker & Operational Decision Support advisory engine", () => {
    const CT = {};
    const helpersSrc = fs.readFileSync(path.join(ROOT, "src", "helpers.js"), "utf8");
    vm.runInNewContext(helpersSrc, { window: { CT }, CT, console, Intl, Date, Number, String, Array, Object, Math, Set, Map, RegExp, Error, URL, URLSearchParams });
    assert.strictEqual(typeof CT.recordWorkforceTransitions, "function");
    assert.strictEqual(typeof CT.buildOperationalAdvisories, "function");

    const t0 = 1700000000000;
    const tr1 = CT.recordWorkforceTransitions(null, [
        { agentId: "101", agentName: "Alice", agentStatus: "Available", readyState: "TRUE", webPhoneStatus: "Registered", liveCallsCount: 0 },
        { agentId: "102", agentName: "Bob", agentStatus: "On a Call", readyState: "TRUE", webPhoneStatus: "Registered", liveCallsCount: 0 }
    ], t0);
    assert.strictEqual(tr1.longWaitingAvailable.length, 0);
    assert.strictEqual(tr1.conflictingStates.length, 1, "Bob On a Call with 0 live calls must be flagged conflicting");

    const tr2 = CT.recordWorkforceTransitions(tr1, [
        { agentId: "101", agentName: "Alice", agentStatus: "Available", readyState: "TRUE", webPhoneStatus: "Registered", liveCallsCount: 0 },
        { agentId: "102", agentName: "Bob", agentStatus: "Post Call", readyState: "FALSE", webPhoneStatus: "Registered", liveCallsCount: 0 }
    ], t0 + 135000);
    assert.strictEqual(tr2.longWaitingAvailable.length, 1, "Alice Available+Ready >=120s must be detected");
    assert.strictEqual(tr2.log.length, 1, "Bob transition On a Call -> Post Call must be recorded");
    assert.strictEqual(tr2.log[0].fromStatus, "On a Call");
    assert.strictEqual(tr2.log[0].toStatus, "Post Call");

    const advs = CT.buildOperationalAdvisories({
        dials: 500, humanConnects: 15, filterCallable: 1400, maxWaitSec: 45, waitingCallers: 2,
        longWaitingAvailableCount: 1, unverifiedOnCallCount: 1, activeLiveCalls: 4, filterVerifiedCalls: 0, unattributedSales: 2
    });
    const ids = advs.map(a => a.id);
    assert.ok(ids.includes("ADV_LOW_CONN_RATE"));
    assert.ok(ids.includes("ADV_LOW_RUNWAY"));
    assert.ok(ids.includes("ADV_WORKFORCE_BOTTLENECK"));
    assert.ok(ids.includes("ADV_ATTRIBUTION_GAP"));
    assert.ok(advs.every(a => /Advisory:/i.test(a.recommendedAction)), "All recommendations must remain strictly advisory");
});
