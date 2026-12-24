const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const { CTDataIntelligenceEngine } = require(path.join(root, "src", "intelligence.js"));

test("P0 SCROLL-JUMP FIX: applyGlobalCollapseState only restores sectionScroll on true collapsed->expanded transition and CSS disables scroll-anchoring", () => {
    const dashSrc = fs.readFileSync(path.join(root, "src", "dashboard.js"), "utf8");
    const cssSrc = fs.readFileSync(path.join(root, "src", "dashboard.css"), "utf8");

    assert.ok(dashSrc.includes("const wasCollapsed = Boolean(state.allCollapsed);"), "must track previous collapsed state");
    assert.ok(dashSrc.includes("if (wasCollapsed && !collapsed && state.sectionScroll && refs)"), "must only restore scroll when expanding from collapsed state");
    assert.ok(cssSrc.includes("overflow-anchor: none !important;"), "must disable browser scroll anchoring on .ct-shell and live containers");
});

test("P3 CROSS-DAY RESET FIX: rollover from previous operational day at 8:35 AM EST does not emit false RESET alert", () => {
    const mem = new Map();
    const storage = {
        getItem: (k) => (mem.has(k) ? mem.get(k) : null),
        setItem: (k, v) => mem.set(k, String(v)),
        removeItem: (k) => mem.delete(k)
    };
    const eng = new CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_", storage });
    const dec11 = Date.parse("2026-12-11T21:00:00.000Z");
    const dec14Morning = Date.parse("2026-12-14T13:35:56.000Z"); // 8:35:56 AM EST

    eng.evaluateOperationalMetric("inbound_not_answered", 1065, "INBOUND", "ALL", "Not Answered Queue Calls", dec11, "4:00:00 PM");
    eng.evaluateOperationalMetric("inbound_not_answered", 0, "INBOUND", "ALL", "Not Answered Queue Calls", dec14Morning, "8:35:56 AM");

    const resets = (eng.activeAlerts || []).filter(a => a && a.status === "RESET");
    assert.strictEqual(resets.length, 0, "Cross-day rollover must not fire false RESET alert outside midnight");
});
