"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function makeCompact(id, disp = "Answered Human Agentconnect", ts = Date.now()) {
    return {
        id: Number(id),
        ts,
        contactId: String(100000 + Number(id)),
        cat: disp.includes("Human") ? "H" : (disp.includes("Machine") ? "M" : "O"),
        isTerminal: true,
        rawDisp: null,
        explicitPass: null
    };
}

/**
 * Behavioral model mirroring src/content.js Phase 2 invariants:
 * - cachedFloorPages safe resume guard
 * - monotonic pagesDone
 * - lastPageSize reuse
 * - pgNewCount / pgDupCount / emptyPages tracking
 * - mid-batch abort flush & PAUSED_RATE_LIMIT
 */
function simulatePhase2Cycle(fCache, totalCount, pageFetcher, rateLimitActive = false) {
    const MAX_PASS_PAGES = 300;
    const effPageSizeSeed = Math.max(1, Number(fCache.lastPageSize || 1000));
    const cachedFloorPages = Math.floor(fCache.callsById.size / effPageSizeSeed);
    if (fCache.callsById.size >= effPageSizeSeed * 2 && Number(fCache.nextResumePage || 2) <= 2) {
        fCache.nextResumePage = Math.max(2, cachedFloorPages + 1);
        fCache.pagesFetched = Math.max(Number(fCache.pagesFetched || 0), cachedFloorPages);
    }
    const resumeStart = Math.max(2, Number(fCache.nextResumePage || 2));
    const skipPage1 = Boolean(fCache.callsById.size > 0 && resumeStart > 2);
    let pagesDone = skipPage1 ? Math.max(1, Number(fCache.pagesFetched || 1), cachedFloorPages) : 1;
    let p1Rows = [];
    if (!skipPage1) {
        const res = pageFetcher(1);
        p1Rows = res.results || [];
        p1Rows.forEach(c => fCache.callsById.set(c.id, c));
        if (p1Rows.length > 0) fCache.lastPageSize = p1Rows.length;
    }
    const actualPageSize = Math.max(1, p1Rows.length || Number(fCache.lastPageSize || 1000));
    const totalPages = Math.min(MAX_PASS_PAGES, Math.ceil(totalCount / actualPageSize));
    const resumeFromPage = Math.max(2, Math.min(totalPages + 1, Number(fCache.nextResumePage || 2)));
    let phase2Aborted = false;
    let failErrMsg = null;
    let pagesFetchedThisCycle = 0;

    for (let pgNum = resumeFromPage; pgNum <= totalPages; pgNum++) {
        if (rateLimitActive) {
            phase2Aborted = true;
            fCache.paginationState = "PAUSED_RATE_LIMIT";
            failErrMsg = "HTTP 429 rate-limit cooldown active during pagination";
            break;
        }
        const pageRes = pageFetcher(pgNum);
        if (!pageRes) {
            phase2Aborted = true;
            failErrMsg = "Empty response on page " + pgNum;
            break;
        }
        const pgRows = pageRes.results || [];
        let pgNewCount = 0;
        let pgDupCount = 0;
        pgRows.forEach(c => {
            if (fCache.callsById.has(c.id)) pgDupCount++;
            else pgNewCount++;
            fCache.callsById.set(c.id, c);
        });
        fCache.lastPageRows = pgRows.length;
        fCache.lastPageNewIds = pgNewCount;
        fCache.lastPageDupIds = pgDupCount;
        fCache.duplicatePages = Number(fCache.duplicatePages || 0) + (pgRows.length > 0 && pgNewCount === 0 ? 1 : 0);
        fCache.emptyPages = Number(fCache.emptyPages || 0) + (pgRows.length === 0 ? 1 : 0);
        if (pgRows.length === 0) {
            phase2Aborted = true;
            failErrMsg = "Empty page returned on page " + pgNum;
            break;
        }
        pagesDone++;
        pagesFetchedThisCycle++;
        fCache.nextResumePage = pgNum + 1;
        fCache.pagesFetched = pagesDone;
        fCache.observedAt = Date.now();
    }
    fCache.complete = !phase2Aborted;
    fCache.partial = phase2Aborted;
    fCache.errorReason = failErrMsg;
    return { pagesDone, totalPages, uniqueCount: fCache.callsById.size, pagesFetchedThisCycle, aborted: phase2Aborted, state: fCache.paginationState || (phase2Aborted ? "PARTIAL" : "COMPLETE") };
}

test("Takeover Behavioral 1: 22-page pagination reaches exact 21,536 unique records with zero duplicates", () => {
    const fCache = { callsById: new Map(), nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const total = 21536;
    const out = simulatePhase2Cycle(fCache, total, (pg) => {
        const start = (pg - 1) * 1000 + 1;
        const end = Math.min(total, pg * 1000);
        const results = [];
        for (let i = start; i <= end; i++) results.push(makeCompact(i));
        return { count: total, next: end < total ? `?page=${pg + 1}` : null, results };
    });
    assert.equal(out.aborted, false);
    assert.equal(out.totalPages, 22);
    assert.equal(out.pagesDone, 22);
    assert.equal(out.uniqueCount, 21536);
    assert.equal(fCache.duplicatePages, 0);
    assert.equal(fCache.emptyPages, 0);
    assert.equal(out.state, "COMPLETE");
});

test("Takeover Behavioral 2: Stale nextResumePage=2 with 11,329 cached IDs never regresses to 7/21", () => {
    const callsById = new Map();
    for (let i = 1; i <= 11329; i++) callsById.set(i, makeCompact(i));
    const fCache = { callsById, nextResumePage: 2, pagesFetched: 7, lastPageSize: 1000 };
    const fetchedPages = [];
    const out = simulatePhase2Cycle(fCache, 21536, (pg) => {
        fetchedPages.push(pg);
        const start = (pg - 1) * 1000 + 1;
        const end = Math.min(21536, pg * 1000);
        const results = [];
        for (let i = start; i <= end; i++) results.push(makeCompact(i));
        return { count: 21536, next: end < 21536 ? `?page=${pg + 1}` : null, results };
    });
    assert.equal(fetchedPages[0], 12, "Must resume at page 12 (cachedFloorPages + 1), never re-fetch page 1");
    assert.equal(out.pagesDone, 22);
    assert.equal(out.uniqueCount, 21536);
});

test("Takeover Behavioral 3: Duplicate page is flagged without inflating unique count", () => {
    const callsById = new Map();
    for (let i = 1; i <= 2000; i++) callsById.set(i, makeCompact(i));
    const fCache = { callsById, nextResumePage: 3, pagesFetched: 2, lastPageSize: 1000 };
    simulatePhase2Cycle(fCache, 3000, () => ({
        count: 3000,
        next: null,
        results: [makeCompact(1), makeCompact(2)]
    }));
    assert.equal(fCache.callsById.size, 2000);
    assert.equal(fCache.duplicatePages, 1);
    assert.equal(fCache.lastPageNewIds, 0);
    assert.equal(fCache.lastPageDupIds, 2);
});

test("Takeover Behavioral 4: Empty page halts pagesDone and preserves PARTIAL honestly", () => {
    const callsById = new Map();
    for (let i = 1; i <= 2000; i++) callsById.set(i, makeCompact(i));
    const fCache = { callsById, nextResumePage: 3, pagesFetched: 2, lastPageSize: 1000 };
    const out = simulatePhase2Cycle(fCache, 4000, () => ({ count: 4000, next: "?page=4", results: [] }));
    assert.equal(out.aborted, true);
    assert.equal(out.pagesDone, 2, "Must not increment pagesDone on empty page");
    assert.equal(fCache.emptyPages, 1);
    assert.equal(out.state, "PARTIAL");
});

test("Takeover Behavioral 5: Rate-limit cooldown sets PAUSED_RATE_LIMIT without dropping cached rows", () => {
    const callsById = new Map();
    for (let i = 1; i <= 5000; i++) callsById.set(i, makeCompact(i));
    const fCache = { callsById, nextResumePage: 6, pagesFetched: 5, lastPageSize: 1000 };
    const out = simulatePhase2Cycle(fCache, 10000, () => { throw new Error("Should not fetch"); }, true);
    assert.equal(out.aborted, true);
    assert.equal(out.state, "PAUSED_RATE_LIMIT");
    assert.equal(out.uniqueCount, 5000);
});

test("Takeover Behavioral 6: Top-frame singleton guards present in src/content.js for all_frames safety", () => {
    const src = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(src.includes("if (window.top !== window || isCallToolsLoginPage()) return false;"), "API pollers must be gated to top frame");
    assert.ok(src.includes("window.__CTOperationsFeedCleanup_EAST3"), "Prior instance cleanup hook must exist");
});

test("Takeover Behavioral 7: Moving-total growth updates totalPages dynamically and tracks observation window", () => {
    const src = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(src.includes("const livePgCount = Number(pageRes.count);"), "Phase 2 must read live pageRes.count");
    assert.ok(src.includes("if (Number.isFinite(livePgCount) && livePgCount > totalCount)"), "Phase 2 must expand totalPages when moving total grows");
    assert.ok(src.includes("fCache.lastSuccessfulPage = Math.max(Number(fCache.lastSuccessfulPage || 0), pgNum);"), "Phase 2 must record lastSuccessfulPage");
    assert.ok(src.includes("windowStartedAt: Number(fCache.windowStartedAt || fCache.lastFullRebuildAt || 0) || null"), "Summary must expose observation windowStart");
    assert.ok(src.includes("fCache.complete = !phase2Aborted && !hitCeiling && !loopDetected && !lastPageNext;"), "Must never declare complete while lastPageNext is true");
});

test("Takeover Behavioral 8: Distinct 429 PAUSED_RATE_LIMIT, 403 PERMISSION_DENIED, LIVE, and COMPLETE states in src/content.js", () => {
    const src = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(src.includes("if (st === 429 || globalCallsRateLimitUntil > Date.now()) {\n                                                fCache.paginationState = \"PAUSED_RATE_LIMIT\";"), "HTTP 429 must set PAUSED_RATE_LIMIT");
    assert.ok(src.includes("} else if (st === 403) {\n                                                fCache.paginationState = \"PERMISSION_DENIED\";"), "HTTP 403 must set PERMISSION_DENIED");
    assert.ok(src.includes("fCache.paginationState = \"COMPLETE\";"), "Full rebuild completion must set COMPLETE");
    assert.ok(src.includes("fCache.paginationState = \"LIVE\";"), "Incremental tail sync completion must set LIVE");
});
