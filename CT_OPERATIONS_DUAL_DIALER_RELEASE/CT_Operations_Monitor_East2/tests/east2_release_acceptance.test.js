const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const { CTDataIntelligenceEngine } = require(path.join(root, "src", "intelligence.js"));

test("EAST-2 ISOLATION: manifest and all 8 src modules strictly target east-2.calltools.io with zero EAST-3 leakage", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
    assert.deepStrictEqual(manifest.host_permissions, ["https://east-2.calltools.io/*"]);
    assert.strictEqual(manifest.version, "11.5.0");

    const files = ["background.js", "helpers.js", "parser.js", "intelligence.js", "dashboard.js", "content.js", "ng_bridge.js", "dashboard.css"];
    for (const f of files) {
        const src = fs.readFileSync(path.join(root, "src", f), "utf8");
        assert.strictEqual(/east-3\.calltools\.io|ct_east3_|EAST-3|CT_EAST_3_|CT_EAST3_|ct-operations-dashboard-east3/i.test(src), false, `EAST-3 leakage in ${f}`);
    }
});

test("EAST-2 SCROLL & SERIAL MUTEX: scrollTop preservation, overflow-anchor, and runSerializedCallsRequest present", () => {
    const dashSrc = fs.readFileSync(path.join(root, "src", "dashboard.js"), "utf8");
    const cssSrc = fs.readFileSync(path.join(root, "src", "dashboard.css"), "utf8");
    const contentSrc = fs.readFileSync(path.join(root, "src", "content.js"), "utf8");

    assert.ok(dashSrc.includes("const wasCollapsed = Boolean(state.allCollapsed);"));
    assert.ok(dashSrc.includes("if (wasCollapsed && !collapsed && state.sectionScroll && refs)"));
    assert.ok(dashSrc.includes("preRenderShellTop"));
    assert.ok(cssSrc.includes("overflow-anchor: none !important;"));
    assert.ok(contentSrc.includes("async function runSerializedCallsRequest("));
    assert.ok(contentSrc.includes("ordering=pk&page_size=1000"));
});

test("EAST-2 INTELLIGENCE: cross-day RESET rollover and separate Agent Login/Logout staffing rules work", () => {
    const mem = new Map();
    const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-2", prefix: "ct_east2_", storage });

    const dec11 = Date.parse("2026-12-11T21:00:00.000Z");
    const dec14Morning = Date.parse("2026-12-14T13:35:56.000Z");
    eng.evaluateOperationalMetric("inbound_not_answered", 1065, "INBOUND", "ALL", "Not Answered Queue Calls", dec11, "4:00:00 PM");
    eng.evaluateOperationalMetric("inbound_not_answered", 0, "INBOUND", "ALL", "Not Answered Queue Calls", dec14Morning, "8:35:56 AM");
    assert.strictEqual((eng.activeAlerts || []).filter(a => a && a.status === "RESET").length, 0);

    const rules = eng.getAlertRules();
    const sr = rules.find(r => r.id === "rule_agent_staffing_movement");
    assert.ok(sr);
    sr.loginEnabled = false;
    sr.loginThresholdValue = 7;
    sr.logoutThresholdValue = 4;
    assert.strictEqual(eng.saveAlertRules(rules), true);

    const eng2 = new CTDataIntelligenceEngine({ dialer: "EAST-2", prefix: "ct_east2_", storage });
    assert.strictEqual(eng2.isAgentLoginMovementEnabled(), false);
    assert.strictEqual(eng2.getAgentLoginMovementThreshold(5), 7);
    assert.strictEqual(eng2.getAgentLogoutMovementThreshold(5), 4);
});
