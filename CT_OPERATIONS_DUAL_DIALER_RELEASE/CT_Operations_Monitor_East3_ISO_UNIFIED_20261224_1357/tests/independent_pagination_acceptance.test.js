const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function makeCall(id, cat = "O") {
    return {
        id,
        contact: 100000 + id,
        cat,
        isTerminal: true,
        ts: 1798000000000 + id * 10
    };
}

/**
 * Behavioral harness mirroring src/content.js Phase 2 pagination coordinator,
 * cursor persistence, moving-total expansion, shrunk-dataset terminal exit,
 * 401/403/429 handling, and summarizeCompactCallCache semantics.
 */
function runPhase2Harness(opts) {
    const {
        fCache,
        initialDials,
        fetchPage,
        idbStore = null,
        rateLimitUntilRef = { value: 0 },
        refreshToken = async () => true
    } = opts;

    return (async () => {
        const MAX_PASS_PAGES = 300;
        let pagesDone = Number(fCache.pagesFetched || 0);
        let totalCount = initialDials;
        const effPageSizeSeed = Math.max(1, Number(fCache.lastPageSize || 1000));
        const cachedFloorPages = Math.floor(fCache.callsById.size / effPageSizeSeed);
        if (fCache.callsById.size >= effPageSizeSeed * 2 && Number(fCache.nextResumePage || 2) <= 2) {
            fCache.nextResumePage = Math.max(2, cachedFloorPages + 1);
            fCache.pagesFetched = Math.max(Number(fCache.pagesFetched || 0), cachedFloorPages);
        }
        const resumeStart = Math.max(2, Number(fCache.nextResumePage || 2));
        const skipPage1 = Boolean(fCache.callsById.size > 0 && resumeStart > 2);
        let firstPage = null;
        let p1Rows = [];
        let phase2Aborted = false;
        let hitCeiling = false;
        let loopDetected = false;
        let tokenRefreshes = 0;

        fCache.paginationState = "PAGINATING";
        if (!fCache.windowStartedAt) fCache.windowStartedAt = Date.now();
        fCache.partial = false;
        fCache.truncated = false;
        fCache.pageFailed = false;
        fCache.loopDetected = false;
        fCache.errorReason = null;

        if (!skipPage1) {
            firstPage = await fetchPage(1);
            p1Rows = firstPage.results || [];
            totalCount = Number(firstPage.count ?? initialDials);
            for (const c of p1Rows) {
                fCache.callsById.set(c.id, c);
                if (c.id > fCache.maxId) fCache.maxId = c.id;
            }
            if (p1Rows.length > 0) fCache.lastPageSize = p1Rows.length;
            pagesDone = 1;
            fCache.pagesFetched = 1;
            fCache.nextResumePage = 2;
            fCache.lastSuccessfulPage = Math.max(Number(fCache.lastSuccessfulPage || 0), 1);
        } else {
            pagesDone = Math.max(1, Number(fCache.pagesFetched || 1), cachedFloorPages);
        }

        const visited = new Set();
        const actualPageSize = Math.max(1, p1Rows.length || Number(fCache.lastPageSize || 1000));
        let rawTotalPages = Math.max(2, Math.ceil(totalCount / actualPageSize));
        let totalPages = Math.min(MAX_PASS_PAGES, rawTotalPages);
        const resumeFromPage = Math.max(2, Math.min(totalPages, Number(fCache.nextResumePage || 2)));
        let lastPageNext = skipPage1 ? (resumeFromPage <= totalPages) : Boolean(firstPage && firstPage.next);

        if (skipPage1 || (totalCount > p1Rows.length && firstPage && firstPage.next)) {
            for (let p = 2; p <= totalPages && lastPageNext && !phase2Aborted && !loopDetected; p += 2) {
                if ((p + 1) < resumeFromPage) continue;
                const batch = (p + 1 <= totalPages) ? [p, p + 1] : [p];
                for (let bi = 0; bi < batch.length && lastPageNext && !phase2Aborted && !loopDetected; bi++) {
                    const pgNum = batch[bi];
                    if (pgNum < resumeFromPage) continue;
                    if (rateLimitUntilRef.value > Date.now()) {
                        phase2Aborted = true;
                        fCache.paginationState = "PAUSED_RATE_LIMIT";
                        break;
                    }
                    if (visited.has(pgNum)) {
                        loopDetected = true;
                        break;
                    }
                    visited.add(pgNum);
                    try {
                        let pageRes;
                        try {
                            pageRes = await fetchPage(pgNum);
                        } catch (firstErr) {
                            if (Number(firstErr && firstErr.httpStatus) === 401) {
                                tokenRefreshes++;
                                await refreshToken();
                                pageRes = await fetchPage(pgNum);
                            } else {
                                throw firstErr;
                            }
                        }
                        if (!pageRes) {
                            phase2Aborted = true;
                            fCache.paginationState = "PARTIAL";
                            break;
                        }
                        const livePgCount = Number(pageRes.count);
                        if (Number.isFinite(livePgCount) && livePgCount > totalCount) {
                            totalCount = livePgCount;
                            rawTotalPages = Math.max(2, Math.ceil(totalCount / actualPageSize));
                            totalPages = Math.min(MAX_PASS_PAGES, rawTotalPages);
                        }
                        const pgRows = pageRes.results || [];
                        let pgNew = 0;
                        let pgDup = 0;
                        for (const c of pgRows) {
                            if (fCache.callsById.has(c.id)) pgDup++;
                            else pgNew++;
                            fCache.callsById.set(c.id, c);
                            if (c.id > fCache.maxId) fCache.maxId = c.id;
                        }
                        fCache.duplicatePages = Number(fCache.duplicatePages || 0) + (pgRows.length > 0 && pgNew === 0 ? 1 : 0);
                        fCache.emptyPages = Number(fCache.emptyPages || 0) + (pgRows.length === 0 ? 1 : 0);
                        if (pgRows.length === 0) {
                            phase2Aborted = true;
                            lastPageNext = false;
                            fCache.paginationState = "PARTIAL";
                            break;
                        }
                        pagesDone++;
                        fCache.nextResumePage = pgNum + 1;
                        fCache.lastSuccessfulPage = Math.max(Number(fCache.lastSuccessfulPage || 0), pgNum);
                        fCache.lastPageAt = Date.now();
                        lastPageNext = Boolean(pageRes.next);
                        if (!lastPageNext) break;
                    } catch (err) {
                        phase2Aborted = true;
                        const st = Number(err && err.httpStatus);
                        if (st === 429 || rateLimitUntilRef.value > Date.now()) {
                            fCache.paginationState = "PAUSED_RATE_LIMIT";
                        } else if (st === 403) {
                            fCache.paginationState = "PERMISSION_DENIED";
                        } else {
                            fCache.paginationState = "PARTIAL";
                        }
                        break;
                    }
                }
            }
            if (rawTotalPages > MAX_PASS_PAGES) hitCeiling = true;
            let tailPg = totalPages + 1;
            while (lastPageNext && !phase2Aborted && !loopDetected && tailPg <= MAX_PASS_PAGES) {
                if (rateLimitUntilRef.value > Date.now()) {
                    phase2Aborted = true;
                    fCache.paginationState = "PAUSED_RATE_LIMIT";
                    break;
                }
                try {
                    const tailRes = await fetchPage(tailPg);
                    if (!tailRes) { phase2Aborted = true; break; }
                    const tailRows = tailRes.results || [];
                    if (tailRows.length === 0) { phase2Aborted = true; lastPageNext = false; break; }
                    pagesDone++;
                    fCache.nextResumePage = tailPg + 1;
                    fCache.lastSuccessfulPage = Math.max(Number(fCache.lastSuccessfulPage || 0), tailPg);
                    lastPageNext = Boolean(tailRes.next);
                    for (const c of tailRows) {
                        fCache.callsById.set(c.id, c);
                        if (c.id > fCache.maxId) fCache.maxId = c.id;
                    }
                    tailPg++;
                } catch (_) {
                    phase2Aborted = true;
                    break;
                }
            }
        }

        fCache.pagesFetched = pagesDone;
        fCache.pageFailed = phase2Aborted;
        if (!phase2Aborted && !loopDetected && !hitCeiling && !lastPageNext) fCache.nextResumePage = 2;
        fCache.loopDetected = loopDetected;
        fCache.truncated = hitCeiling;
        fCache.complete = !phase2Aborted && !hitCeiling && !loopDetected && !lastPageNext;
        fCache.partial = !fCache.complete;
        if (fCache.complete) {
            fCache.paginationState = "COMPLETE";
        } else if (fCache.paginationState !== "PAUSED_RATE_LIMIT" && fCache.paginationState !== "PERMISSION_DENIED") {
            fCache.paginationState = "PARTIAL";
        }

        if (idbStore) {
            idbStore.saved = {
                rows: Array.from(fCache.callsById.values()),
                maxId: fCache.maxId,
                pagesFetched: fCache.pagesFetched,
                nextResumePage: fCache.nextResumePage,
                lastPageSize: fCache.lastPageSize,
                complete: fCache.complete,
                partial: fCache.partial,
                paginationState: fCache.paginationState
            };
        }

        return {
            uniqueCount: fCache.callsById.size,
            pagesDone: fCache.pagesFetched,
            cursor: fCache.nextResumePage,
            lastSuccessfulPage: fCache.lastSuccessfulPage,
            state: fCache.paginationState,
            complete: fCache.complete,
            partial: fCache.partial,
            tokenRefreshes,
            persisted: idbStore ? idbStore.saved : null
        };
    })();
}

function makeDatasetPages(totalRecords, pageSize = 1000) {
    const pages = new Map();
    const totalPages = Math.ceil(totalRecords / pageSize);
    for (let p = 1; p <= totalPages; p++) {
        const start = (p - 1) * pageSize + 1;
        const end = Math.min(totalRecords, p * pageSize);
        const results = [];
        for (let id = start; id <= end; id++) results.push(makeCall(id));
        pages.set(p, { count: totalRecords, next: p < totalPages ? `?page=${p + 1}` : null, results });
    }
    return pages;
}

test("1. Stable 22-page dataset completes exactly once with zero duplicates", async () => {
    const pages = makeDatasetPages(21536, 1000);
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const idbStore = {};
    const out = await runPhase2Harness({ fCache, initialDials: 21536, fetchPage: async (p) => pages.get(p), idbStore });
    assert.equal(out.uniqueCount, 21536);
    assert.equal(out.pagesDone, 22);
    assert.equal(out.cursor, 2);
    assert.equal(out.lastSuccessfulPage, 22);
    assert.equal(out.state, "COMPLETE");
    assert.equal(out.complete, true);
    assert.equal(out.persisted.complete, true);
    assert.equal(out.persisted.rows.length, 21536);
});

test("2. Dataset grows during collection (17,489 -> 19,250) and expands totalPages dynamically", async () => {
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const idbStore = {};
    const out = await runPhase2Harness({
        fCache,
        initialDials: 17489,
        idbStore,
        fetchPage: async (p) => {
            const liveTotal = p >= 5 ? 19250 : 17489;
            const totalPages = Math.ceil(liveTotal / 1000);
            const start = (p - 1) * 1000 + 1;
            const end = Math.min(liveTotal, p * 1000);
            const results = [];
            for (let id = start; id <= end; id++) results.push(makeCall(id));
            return { count: liveTotal, next: p < totalPages ? `?page=${p + 1}` : null, results };
        }
    });
    assert.equal(out.uniqueCount, 19250);
    assert.equal(out.pagesDone, 20);
    assert.equal(out.lastSuccessfulPage, 20);
    assert.equal(out.state, "COMPLETE");
    assert.equal(out.persisted.rows.length, 19250);
});

test("3. Dataset shrinks during collection and terminates cleanly on pageRes.next === null", async () => {
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const idbStore = {};
    const out = await runPhase2Harness({
        fCache,
        initialDials: 6000,
        idbStore,
        fetchPage: async (p) => {
            if (p === 1) {
                return { count: 6000, next: "?page=2", results: Array.from({ length: 1000 }, (_, i) => makeCall(i + 1)) };
            }
            const liveTotal = 3500;
            if (p > 4) return { count: liveTotal, next: null, results: [] };
            const start = (p - 1) * 1000 + 1;
            const end = Math.min(liveTotal, p * 1000);
            const results = [];
            for (let id = start; id <= end; id++) results.push(makeCall(id));
            return { count: liveTotal, next: p < 4 ? `?page=${p + 1}` : null, results };
        }
    });
    assert.equal(out.uniqueCount, 3500);
    assert.equal(out.pagesDone, 4);
    assert.equal(out.lastSuccessfulPage, 4);
    assert.equal(out.state, "COMPLETE");
    assert.equal(out.persisted.complete, true);
});

test("4. New records arrive while final page (page 5) is fetched -> tail loop fetches page 6", async () => {
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const idbStore = {};
    const out = await runPhase2Harness({
        fCache,
        initialDials: 5000,
        idbStore,
        fetchPage: async (p) => {
            const liveTotal = p >= 5 ? 5120 : 5000;
            const totalPages = Math.ceil(liveTotal / 1000);
            const start = (p - 1) * 1000 + 1;
            const end = Math.min(liveTotal, p * 1000);
            const results = [];
            for (let id = start; id <= end; id++) results.push(makeCall(id));
            return { count: liveTotal, next: p < totalPages ? `?page=${p + 1}` : null, results };
        }
    });
    assert.equal(out.uniqueCount, 5120);
    assert.equal(out.pagesDone, 6);
    assert.equal(out.lastSuccessfulPage, 6);
    assert.equal(out.state, "COMPLETE");
});

test("5. Duplicate records across pages never inflate unique count", async () => {
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const out = await runPhase2Harness({
        fCache,
        initialDials: 2500,
        fetchPage: async (p) => {
            if (p === 1) return { count: 2500, next: "?page=2", results: Array.from({ length: 1000 }, (_, i) => makeCall(i + 1)) };
            if (p === 2) return { count: 2500, next: "?page=3", results: Array.from({ length: 1000 }, (_, i) => makeCall(i + 1)) }; // 100% dup
            return { count: 2500, next: null, results: Array.from({ length: 500 }, (_, i) => makeCall(2001 + i)) };
        }
    });
    assert.equal(out.uniqueCount, 1500);
    assert.equal(fCache.duplicatePages, 1);
    assert.equal(out.pagesDone, 3);
    assert.equal(out.state, "COMPLETE");
});

test("6. Empty page before expected terminal page halts and marks PARTIAL", async () => {
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const idbStore = {};
    const out = await runPhase2Harness({
        fCache,
        initialDials: 4000,
        idbStore,
        fetchPage: async (p) => {
            if (p === 1) return { count: 4000, next: "?page=2", results: Array.from({ length: 1000 }, (_, i) => makeCall(i + 1)) };
            return { count: 4000, next: "?page=3", results: [] };
        }
    });
    assert.equal(out.uniqueCount, 1000);
    assert.equal(out.pagesDone, 1);
    assert.equal(fCache.emptyPages, 1);
    assert.equal(out.state, "PARTIAL");
    assert.equal(out.complete, false);
    assert.equal(out.persisted.complete, false);
});

test("7. HTTP 429 during pagination sets PAUSED_RATE_LIMIT, preserves cursor, and resumes to COMPLETE", async () => {
    const pages = makeDatasetPages(5000, 1000);
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const idbStore = {};
    const out1 = await runPhase2Harness({
        fCache,
        initialDials: 5000,
        idbStore,
        fetchPage: async (p) => {
            if (p === 4) { const e = new Error("HTTP 429"); e.httpStatus = 429; throw e; }
            return pages.get(p);
        }
    });
    assert.equal(out1.state, "PAUSED_RATE_LIMIT");
    assert.equal(out1.complete, false);
    assert.equal(out1.uniqueCount, 3000);
    assert.equal(out1.cursor, 4);
    assert.equal(out1.persisted.paginationState, "PAUSED_RATE_LIMIT");

    const out2 = await runPhase2Harness({
        fCache,
        initialDials: 5000,
        idbStore,
        fetchPage: async (p) => pages.get(p)
    });
    assert.equal(out2.state, "COMPLETE");
    assert.equal(out2.complete, true);
    assert.equal(out2.uniqueCount, 5000);
    assert.equal(out2.cursor, 2);
});

test("8. HTTP 403 sets PERMISSION_DENIED without calling token refresh", async () => {
    const pages = makeDatasetPages(3000, 1000);
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    let refreshed = 0;
    const out = await runPhase2Harness({
        fCache,
        initialDials: 3000,
        refreshToken: async () => { refreshed++; },
        fetchPage: async (p) => {
            if (p === 2) { const e = new Error("HTTP 403"); e.httpStatus = 403; throw e; }
            return pages.get(p);
        }
    });
    assert.equal(refreshed, 0);
    assert.equal(out.tokenRefreshes, 0);
    assert.equal(out.state, "PERMISSION_DENIED");
    assert.equal(out.complete, false);
});

test("9. HTTP 401 triggers one token refresh and retries exact page to COMPLETE", async () => {
    const pages = makeDatasetPages(3000, 1000);
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    let failedOnce = false;
    const out = await runPhase2Harness({
        fCache,
        initialDials: 3000,
        fetchPage: async (p) => {
            if (p === 2 && !failedOnce) {
                failedOnce = true;
                const e = new Error("HTTP 401");
                e.httpStatus = 401;
                throw e;
            }
            return pages.get(p);
        }
    });
    assert.equal(out.tokenRefreshes, 1);
    assert.equal(out.uniqueCount, 3000);
    assert.equal(out.pagesDone, 3);
    assert.equal(out.state, "COMPLETE");
});

test("10. Reload during pagination restores IDB snapshot and resumes without losing rows", async () => {
    const pages = makeDatasetPages(6000, 1000);
    const idbStore = {};
    const fCache1 = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const out1 = await runPhase2Harness({
        fCache: fCache1,
        initialDials: 6000,
        idbStore,
        fetchPage: async (p) => {
            if (p === 4) { const e = new Error("Network reload"); throw e; }
            return pages.get(p);
        }
    });
    assert.equal(out1.state, "PARTIAL");
    assert.equal(out1.cursor, 4);

    // Simulate fresh reload hydrating from idbStore.saved
    const snap = idbStore.saved;
    const fCache2 = {
        callsById: new Map(snap.rows.map(r => [r.id, r])),
        maxId: snap.maxId,
        nextResumePage: snap.nextResumePage,
        pagesFetched: snap.pagesFetched,
        lastPageSize: snap.lastPageSize
    };
    const out2 = await runPhase2Harness({
        fCache: fCache2,
        initialDials: 6000,
        idbStore,
        fetchPage: async (p) => pages.get(p)
    });
    assert.equal(out2.uniqueCount, 6000);
    assert.equal(out2.pagesDone, 6);
    assert.equal(out2.state, "COMPLETE");
});

test("11. Cursor cannot regress when stale nextResumePage=2 arrives with 11,329 cached IDs", async () => {
    const pages = makeDatasetPages(13000, 1000);
    const callsById = new Map();
    for (let id = 1; id <= 11329; id++) callsById.set(id, makeCall(id));
    const fCache = { callsById, maxId: 11329, nextResumePage: 2, pagesFetched: 7, lastPageSize: 1000 };
    const fetched = [];
    const out = await runPhase2Harness({
        fCache,
        initialDials: 13000,
        fetchPage: async (p) => { fetched.push(p); return pages.get(p); }
    });
    assert.equal(fetched[0], 12, "Cursor must advance to cachedFloorPages+1 (12), never regress to 2");
    assert.equal(out.uniqueCount, 13000);
    assert.equal(out.state, "COMPLETE");
});

test("12. No false COMPLETE after an incomplete or failed page", async () => {
    const pages = makeDatasetPages(4000, 1000);
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const out = await runPhase2Harness({
        fCache,
        initialDials: 4000,
        fetchPage: async (p) => {
            if (p === 4) return null;
            return pages.get(p);
        }
    });
    assert.equal(out.complete, false);
    assert.equal(out.partial, true);
    assert.equal(out.state, "PARTIAL");
    assert.equal(out.uniqueCount, 3000);
    assert.equal(out.cursor, 4);
});


test("13. Single-page dataset (21 dials, next=null) completes cleanly without ReferenceError: lastPageNext is not defined", async () => {
    const pages = makeDatasetPages(21, 1000);
    const fCache = { callsById: new Map(), maxId: 0, nextResumePage: 2, pagesFetched: 0, lastPageSize: 1000 };
    const idbStore = {};
    const out = await runPhase2Harness({
        fCache,
        initialDials: 21,
        idbStore,
        fetchPage: async (p) => pages.get(p)
    });
    assert.equal(out.uniqueCount, 21);
    assert.equal(out.pagesDone, 1);
    assert.equal(out.complete, true);
    assert.equal(out.partial, false);
    assert.equal(out.state, "COMPLETE");
    assert.equal(out.cursor, 2);
});


test("14. Exact dial match required for disposition reuse & <=1000 dials uses atomic single-page counts (never Machine > Dials)", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    assert.ok(contentSrc.includes("Number(prevCountsRec.dials || 0) === dNowTmp"), "canReuseRecentCounts must require exact dial match");
    assert.ok(!contentSrc.includes("Math.max(50, Math.ceil(dNowTmp * 0.05))"), "Must not allow 50-dial stale disposition mismatch");
    assert.ok(contentSrc.includes("if (dNowTmp <= 1000)"), "Single-page <=1000 dials must use atomic page_size=1000 prefetch");
    assert.ok(contentSrc.includes("firstPage = prefetchedFirstPage || await readOnlyJsonGet(firstPageUrl)"), "Phase 2 must reuse prefetchedFirstPage");
});