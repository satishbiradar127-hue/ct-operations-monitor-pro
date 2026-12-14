const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function extractFunctionSource(source, signaturePrefix) {
    const start = source.indexOf(signaturePrefix);
    assert.ok(start !== -1, `Could not find ${signaturePrefix}`);
    let braceIdx = source.indexOf("{", start);
    assert.ok(braceIdx !== -1, `Could not find opening brace for ${signaturePrefix}`);
    let depth = 0;
    for (let i = braceIdx; i < source.length; i++) {
        const ch = source[i];
        if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) {
                return source.slice(start, i + 1);
            }
        }
    }
    throw new Error(`Unclosed brace for ${signaturePrefix}`);
}

test("P0 Channel Mapping & Strict EAST-2 Isolation", () => {
    const contentSrc = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const dashSrc = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));

    // 1. Strict EAST-2 dialer isolation
    assert.deepStrictEqual(manifest.host_permissions, ["https://east-2.calltools.io/*"]);
    assert.strictEqual(/east-3\.calltools\.io|ct_east3_|EAST-3|CT_EAST_3_|CT_EAST3_/i.test(contentSrc), false, "EAST-3 leakage in content.js");
    assert.strictEqual(/east-3\.calltools\.io|ct_east3_|EAST-3|CT_EAST_3_|CT_EAST3_/i.test(dashSrc), false, "EAST-3 leakage in dashboard.js");

    // 2. Verify content.js channelsVal precedence: campDetail.channels_per_agent (API_CAMPAIGNS) beats c.channels_per_agent / c.channels
    const channelsIdx = contentSrc.indexOf("const channelsVal = numOrNull(");
    assert.ok(channelsIdx !== -1, "channelsVal definition missing in content.js");
    const channelsBlock = contentSrc.slice(channelsIdx, channelsIdx + 500);
    assert.ok(
        channelsBlock.indexOf("campDetail.channels_per_agent") < channelsBlock.indexOf("c.channels_per_agent"),
        "campDetail.channels_per_agent must take precedence over c.channels_per_agent"
    );
    assert.ok(
        channelsBlock.indexOf("c.channels_per_agent !== undefined") < channelsBlock.indexOf("c.channels !== undefined"),
        "c.channels_per_agent must take precedence over c.channels"
    );

    const numOrNull = v => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
    const evalChannelsVal = (c, campDetail) => {
        const fn = new Function("c", "campDetail", "numOrNull", `
            ${channelsBlock.split(";")[0]};
            return channelsVal;
        `);
        return fn(c, campDetail, numOrNull);
    };
    assert.strictEqual(
        evalChannelsVal({ channels_per_agent: 1, channels: 1 }, { channels_per_agent: 11 }),
        11,
        "API_CAMPAIGNS (11) must override stale API_CAMPAIGNSTATUSES (1)"
    );
    assert.strictEqual(
        evalChannelsVal({ channels_per_agent: 14, channels: 1 }, null),
        14,
        "Falls back to c.channels_per_agent when campDetail is absent"
    );
    assert.strictEqual(
        evalChannelsVal({}, null),
        null,
        "Missing channel data must remain null (never fabricated)"
    );

    // 3. Verify dashboard.js getSelectedOperatingCampaign & UNVERIFIED fallback
    const fnText = extractFunctionSource(dashSrc, "const getSelectedOperatingCampaign = (prepList, ordList) =>");
    assert.ok(dashSrc.includes('"UNVERIFIED"'), "dashboard.js must render UNVERIFIED when channels are unavailable");

    const sandbox = { state: { operatingCampaigns: ["59874"], focusedCampaignId: "" }, Map, Array, Number, String, Boolean };
    vm.runInNewContext(`${fnText}; this.getSelectedOperatingCampaign = getSelectedOperatingCampaign;`, sandbox);

    const webUpgrade = { id: "60327", __id: "60327", name: "WEB UPGRADE", __active: true, __loggedIn: 5, __outbound: 100, channelsPerAgentConfigured: 1, channelsSource: "API_CAMPAIGNS" };
    const resCredMain = { id: "59874", __id: "59874", name: "RES CRED MAIN", __active: true, __loggedIn: 20, __outbound: 5000, channelsPerAgentConfigured: 11, channelsSource: "API_CAMPAIGNS" };
    const missingChanCamp = { id: "70001", __id: "70001", name: "NO CHAN CAMP", __active: true, __loggedIn: 10, __outbound: 200, channelsPerAgentConfigured: null, channels: null };

    const picked = sandbox.getSelectedOperatingCampaign([webUpgrade, resCredMain], [webUpgrade, resCredMain]);
    assert.strictEqual(picked.id, "59874", "state.operatingCampaigns (59874 RES CRED MAIN) must beat 60327 WEB UPGRADE");
    assert.strictEqual(picked.channelsPerAgentConfigured, 11);

    // When selected campaign has missing channels, it must still be selected (not substituted with webUpgrade's 1 channel)
    sandbox.state.operatingCampaigns = ["70001"];
    const pickedMissing = sandbox.getSelectedOperatingCampaign([webUpgrade, missingChanCamp], [webUpgrade, missingChanCamp]);
    assert.strictEqual(pickedMissing.id, "70001", "Must not substitute another campaign when selected campaign lacks channel data");
    const cfgChan = pickedMissing && Number.isFinite(Number(pickedMissing.channelsPerAgentConfigured)) && pickedMissing.channelsPerAgentConfigured !== null
        ? Number(pickedMissing.channelsPerAgentConfigured)
        : null;
    assert.strictEqual(cfgChan === null ? "UNVERIFIED" : String(cfgChan), "UNVERIFIED");
});
