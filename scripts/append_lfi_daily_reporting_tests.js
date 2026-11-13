const fs = require('fs');
const path = require('path');

const baseDir = path.resolve(__dirname, '..');
const suitePath = path.join(baseDir, 'CT_OPERATIONS_DUAL_DIALER_RELEASE', 'CT_Operations_Monitor_East3', 'tests', 'suite.test.js');

let suiteSrc = fs.readFileSync(suitePath, 'utf8');

const newTestsCode = `
test("EAST-3 UPGRADE 368: Live Filter Daily Reporting (Live Today, Last Successfully Observed Snapshot & Historical Reports)", () => {
    const { CTDataIntelligenceEngine } = require("../src/intelligence.js");
    const helpers = require("../src/helpers.js");
    const mockStorage = {
        _data: {},
        getItem(k) { return this._data[k] || null; },
        setItem(k, v) { this._data[k] = String(v); },
        removeItem(k) { delete this._data[k]; }
    };

    const engine = new CTDataIntelligenceEngine({
        dialer: "EAST-3",
        storage: mockStorage
    });

    assert.ok(typeof engine.getDailyFilterReport === "function", "getDailyFilterReport function must be defined");
    assert.ok(typeof engine.persistFilterReportSnapshot === "function", "persistFilterReportSnapshot function must be defined");
    assert.ok(typeof CT.formatFilterDailyReport === "function", "CT.formatFilterDailyReport must be defined in helpers");

    // Test A: Persist valid snapshot
    engine.persistFilterReportSnapshot("id:4584", {
        filterName: "TS BLEND 11/11 Hilton TNB",
        filterId: "4584",
        status: "ACTIVE",
        availableLeads: 25000,
        totalMatchingContacts: 33000,
        runsToday: 2,
        dialsToday: 450,
        humanConnectsToday: 38,
        agentConnectsToday: 38,
        dateKey: "2026-11-13"
    });

    // Test B: Verify snapshot retrieval
    const snapRep = engine.getDailyFilterReport({ filterKey: "id:4584", view: "snapshot" });
    assert.ok(snapRep.ok, "Snapshot report must return ok: true");
    assert.strictEqual(snapRep.filterName, "TS BLEND 11/11 Hilton TNB");
    assert.strictEqual(snapRep.filterId, "4584");
    assert.strictEqual(snapRep.activeReport.runsToday, 2);
    assert.strictEqual(snapRep.activeReport.dialsToday, 450);
    assert.strictEqual(snapRep.activeReport.humanConnectsToday, 38);

    // Test C: Verify historical daily report retrieval by dateKey
    const histRep = engine.getDailyFilterReport({ filterKey: "id:4584", dateKey: "2026-11-13", view: "historical" });
    assert.ok(histRep.ok, "Historical report must return ok: true");
    assert.strictEqual(histRep.dateKey, "2026-11-13");
    assert.strictEqual(histRep.effectiveView, "historical");

    // Test D: Failsafe — corrupt or empty observation must NEVER overwrite valid snapshot
    engine.persistFilterReportSnapshot("id:4584", { filterName: "NOT AVAILABLE" });
    const snapRep2 = engine.getDailyFilterReport({ filterKey: "id:4584", view: "snapshot" });
    assert.strictEqual(snapRep2.activeReport.runsToday, 2, "Valid snapshot must be preserved after invalid attempt");

    // Test E: Formatted 25-point report output structure
    assert.ok(snapRep.formattedText.includes("LIVE FILTER OPERATIONAL INTELLIGENCE REPORT"), "Report must include title");
    assert.ok(snapRep.formattedText.includes("FILTER NAME: TS BLEND 11/11 Hilton TNB"), "Report must include Filter Name");
    assert.ok(snapRep.formattedText.includes("FILTER ID: 4584"), "Report must include numeric Filter ID");
    assert.ok(snapRep.formattedText.includes("ATTRIBUTABLE OUTBOUND DIALS: 450"), "Report must include dials");
    assert.ok(snapRep.formattedText.includes("HUMAN CONNECTS: 38"), "Report must include human connects");
});

test("EAST-3 UPGRADE 369: Live Filter Daily Reporting UI controls, table action button, and 14-column layout", () => {
    const fs = require("fs");
    const path = require("path");
    const dashSrc = fs.readFileSync(path.join(__dirname, "../src/dashboard.js"), "utf8");
    const cssSrc = fs.readFileSync(path.join(__dirname, "../src/dashboard.css"), "utf8");

    // Verify 14th column header REPORT
    assert.ok(dashSrc.includes("<th>REPORT</th>"), "Dashboard must include REPORT column header in table");
    // Verify Show Report action button
    assert.ok(dashSrc.includes("ct-lfi-report-btn"), "Dashboard must include ct-lfi-report-btn for Show Report");
    assert.ok(dashSrc.includes("data-lfi-report-key"), "Dashboard must stamp data-lfi-report-key for row targeting");
    // Verify Diagnostics Drawer Report Tab
    assert.ok(dashSrc.includes('data-diag-tab="filter-report"'), "Dashboard must include filter-report diagnostic tab");
    assert.ok(dashSrc.includes('data-report-view-toggle="live"'), "Dashboard must include Live Today toggle");
    assert.ok(dashSrc.includes('data-report-view-toggle="snapshot"'), "Dashboard must include Last Snapshot toggle");
    assert.ok(dashSrc.includes('data-report-view-toggle="historical"'), "Dashboard must include Historical toggle");
    assert.ok(dashSrc.includes('data-report-copy-btn="1"'), "Dashboard must include Copy Report button");
    // Verify CSS styles
    assert.ok(cssSrc.includes(".ct-lfi-report-btn"), "CSS must include styling for .ct-lfi-report-btn");
    assert.ok(cssSrc.includes("[data-report-view-toggle]"), "CSS must include styling for [data-report-view-toggle]");
    assert.ok(cssSrc.includes("[data-report-copy-btn]"), "CSS must include styling for [data-report-copy-btn]");
});
`;

if (!suiteSrc.includes("EAST-3 UPGRADE 368")) {
    suiteSrc += '\n' + newTestsCode;
    fs.writeFileSync(suitePath, suiteSrc, 'utf8');
    console.log('Successfully appended UPGRADE 368 and 369 to EAST-3 test suite');
} else {
    console.log('UPGRADE 368 already present');
}

