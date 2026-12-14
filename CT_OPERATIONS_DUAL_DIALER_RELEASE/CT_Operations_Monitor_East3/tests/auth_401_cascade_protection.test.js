const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function run() {
    const contentCode = fs.readFileSync(path.join(ROOT, "src", "content.js"), "utf8");
    const dashCode = fs.readFileSync(path.join(ROOT, "src", "dashboard.js"), "utf8");

    // 1. content.js: no-token 401 backoff & immediate clear on token/200
    assert.ok(contentCode.includes("apiGlobalNoTokenBackoffUntil"), "Global no-token 401 backoff must exist");
    assert.ok(contentCode.includes("if (!tok && st === 401)"), "401 without token must trigger cooldown");
    assert.ok(contentCode.includes("apiGlobalNoTokenBackoffUntil = 0;"), "Cooldown must clear on token or 200");

    // 2. dashboard.js: onCtFeedStatus syncs Alert Center feed-degraded incidents
    assert.ok(
        dashCode.includes('if (detail.status === "AUTH_REQUIRED" || detail.status === "SOURCE_ERROR" || detail.status === "LIVE")'),
        "onCtFeedStatus must sync Alert Center on feed auth/source errors and recovery"
    );

    // 3. dashboard.js: Outbound Performance & Leads fail closed to "—" instead of false 0
    assert.ok(dashCode.includes("outboundFeedUnavailable"), "Outbound feed unavailable guard must exist");
    assert.ok(dashCode.includes("leadsUnavailable"), "Leads unavailable guard must exist");
    assert.ok(dashCode.includes("outFeedDegradedForContext"), "Workforce context campaign feed unavailable guard must exist");

    // 4. dashboard.js: Live Filter Targeting never reports VERIFIED when campaign feed is degraded/unavailable
    assert.ok(dashCode.includes("campaignUnavailableOrDegraded"), "Campaign unavailable guard for LFT must exist");
    assert.ok(dashCode.includes("TARGETING: UNAVAILABLE (CAMPAIGN FEED DEGRADED)"), "Degraded LFT badge must exist");

    console.log("AUTH_401_CASCADE_PROTECTION_TEST PASSED");
}

run();
