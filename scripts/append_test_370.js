const fs = require('fs');
const testPath = 'CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/tests/suite.test.js';
let testContent = fs.readFileSync(testPath, 'utf8');

const test370 = `
test("EAST-3 UPGRADE 370 (GROUP G): End-to-end Contact Tags enrichment & Recent Calls live inspection from real CallTools DOM (Screenshot 1-5 validation)", async () => {
    const parser = window.CTParser;
    const now = Date.UTC(2026, 10, 11, 18, 0, 0);

    // 1. Live Recent Calls table DOM (matching Screenshot 1)
    const createCell = (cls, text) => ({
        className: cls,
        innerText: text,
        textContent: text,
        getAttribute: () => null
    });
    const createRow = (cells, attrs = {}) => ({
        className: "mat-row cdk-row",
        getAttribute: (k) => attrs[k] || null,
        querySelectorAll: () => [],
        querySelector: (sel) => {
            for (const c of cells) {
                const dotCls = "." + c.className;
                if (sel === dotCls || sel.includes(c.className)) return c;
            }
            return null;
        },
        closest: () => null
    });

    const row1 = createRow([
        createCell("cdk-column-phone_number", "+12546240774"),
        createCell("cdk-column-call_type", "async-outbound"),
        createCell("cdk-column-system_disposition", "Answered Human Agentconnect"),
        createCell("cdk-column-start", "Nov 11, 2026, 10:16 AM"),
        createCell("cdk-column-end", "Nov 11, 2026, 11:07 AM"),
        createCell("cdk-column-duration", "51:30"),
        createCell("cdk-column-billsec", "51:28"),
        createCell("cdk-column-inbound_phone_number", "+17704304461"),
        createCell("cdk-column-campaign", "TS FRESH DATA"),
        createCell("cdk-column-contact", "43448808"),
        createCell("cdk-column-app_user", "Opener 7025003"),
        createCell("cdk-column-call_disposition", "SALE"),
        createCell("cdk-column-transferred_to", "678"),
        createCell("cdk-column-live_filter", "TS FRESH DATA - 4 ATT 5 or Less Conn...")
    ]);

    const row2 = createRow([
        createCell("cdk-column-phone_number", "+19707692044"),
        createCell("cdk-column-call_type", "async-outbound"),
        createCell("cdk-column-system_disposition", "Answered Human Agentconnect"),
        createCell("cdk-column-start", "Nov 11, 2026, 11:46 AM"),
        createCell("cdk-column-end", "Nov 11, 2026, 12:38 PM"),
        createCell("cdk-column-duration", "51:35"),
        createCell("cdk-column-billsec", "51:25"),
        createCell("cdk-column-inbound_phone_number", "+17704304462"),
        createCell("cdk-column-campaign", "TS FRESH DATA"),
        createCell("cdk-column-contact", "55996367"),
        createCell("cdk-column-app_user", "Opener 7025012"),
        createCell("cdk-column-call_disposition", "SALE"),
        createCell("cdk-column-transferred_to", "678"),
        createCell("cdk-column-live_filter", "TS 647 Oct long duration first pass 11/1...")
    ]);

    const recentCallsDoc = {
        querySelectorAll: (sel) => sel.includes("mat-row") ? [row1, row2] : []
    };

    const parsedCalls = parser.readRecentCalls(recentCallsDoc);
    assert.strictEqual(parsedCalls.length, 2);
    assert.strictEqual(parsedCalls[0].contactId, "43448808");
    assert.strictEqual(parsedCalls[0].agentName, "Opener 7025003");
    assert.strictEqual(parsedCalls[0].durationText, "51:30");
    assert.strictEqual(parsedCalls[1].contactId, "55996367");
    assert.strictEqual(parsedCalls[1].agentName, "Opener 7025012");
    assert.strictEqual(parsedCalls[1].durationText, "51:35");

    // 2. Edit Contact modal with Tags panel open (matching Screenshots 3, 4, 5)
    const chipNode = (txt) => ({
        innerText: txt,
        textContent: txt,
        querySelector: () => null,
        cloneNode: () => ({ querySelectorAll: () => [], innerText: txt })
    });
    const chip1 = chipNode("TS FRESH");
    const chip2 = chipNode("64726111013 11.3k 5-10m 20261111");

    const tagsHeader = {
        tagName: "DIV",
        className: "tags-header",
        innerText: "Tags",
        textContent: "Tags",
        children: [{ innerText: "Tags" }, { innerText: "+" }],
        querySelectorAll: () => []
    };
    const tagsDrawer = {
        tagName: "DIV",
        className: "col-md-4 tags-drawer-panel",
        innerText: "Tags\\nTS FRESH\\n64726111013 11.3k 5-10m 20261111",
        textContent: "Tags\\nTS FRESH\\n64726111013 11.3k 5-10m 20261111",
        querySelectorAll: (sel) => sel.includes("chip") ? [chip1, chip2] : []
    };
    tagsHeader.parentElement = tagsDrawer;

    const modalDialog = {
        tagName: "DIV",
        className: "modal-dialog modal-lg",
        innerText: "Edit Contact\\nFirst Name Teresa\\nLast Name Copeland\\nList ID: 64726111013\\nSource ID: 25226042701\\nID: 55996367\\nTags\\nTS FRESH",
        querySelector: () => null,
        querySelectorAll: (sel) => {
            if (sel.includes("h1") || sel.includes("header")) return [tagsHeader];
            return [];
        },
        closest: () => null
    };
    tagsDrawer.parentElement = modalDialog;

    const contactTagsDoc = {
        querySelectorAll: (sel) => sel.includes("modal-dialog") || sel.includes("mat-dialog") || sel.includes("cdk-overlay") ? [modalDialog] : []
    };

    const tagsObs = parser.readContactTagsDialog(contactTagsDoc);
    assert.ok(tagsObs, "Parser must read Edit Contact tags dialog");
    assert.strictEqual(tagsObs.contactId, "55996367");
    assert.strictEqual(tagsObs.tagsObserved, true);
    assert.deepStrictEqual(tagsObs.tags, ["TS FRESH", "64726111013 11.3k 5-10m 20261111"]);

    // 3. Classify contact tags: categorical lead-list vs numeric tag
    const classified = global.CT.classifyContactTags(tagsObs.tags);
    assert.deepStrictEqual(classified.categoricalListTags, ["TS FRESH"]);
    assert.strictEqual(classified.combinedLeadList, "TS FRESH");
    assert.strictEqual(classified.tagCode, "647");
    assert.strictEqual(classified.fullNumericTag, "64726111013 11.3k 5-10m 20261111");

    // 4. Extract Opener Room
    const opener = global.CT.extractOpenerRoom(parsedCalls[1].agentName, { contactId: "55996367" });
    assert.strictEqual(opener.valid, true);
    assert.strictEqual(opener.room, "702");
    assert.strictEqual(opener.openerId, "7025012");

    // 5. Evaluate Sale Eligibility
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) || null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage });
    const elig = eng.evaluateSaleEligibility(parsedCalls[1], tagsObs, {}, null, "America/New_York", now);
    assert.strictEqual(elig.decision, "INCLUDE", "Candidate sale with verified tags and opener must be INCLUDED");
    assert.strictEqual(elig.room, "702");
    assert.strictEqual(elig.tag, "647");
    assert.strictEqual(elig.leadList, "TS FRESH");
    assert.strictEqual(elig.shortCallWindow, "11:46 AM–12:38 PM");

    // 6. Generate exact WhatsApp Sales Report
    const report = global.CT.formatSalesReportCopy({
        dateLabel: "11/11/2026",
        eligibleSales: [elig],
        allCandidates: [elig]
    });
    assert.strictEqual(report.ok, true);
    assert.strictEqual(report.salesCount, 1);
    const expectedLine = "1️⃣ *SALE 01* | Room: *702* | Tag: *647* | Time: *11:46 AM–12:38 PM* | Duration: *51:35* | List: *TS FRESH*";
    assert.ok(report.text.includes(expectedLine), "Report must include exact WhatsApp sale line");
    assert.ok(!report.text.includes("+19707692044"), "Phone numbers must NEVER appear in WhatsApp report");
});
`;

if (!testContent.includes("EAST-3 UPGRADE 370")) {
    testContent += "\n" + test370;
    fs.writeFileSync(testPath, testContent);
    console.log("Appended test 370 successfully");
} else {
    console.log("Test 370 already present");
}

