const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("os");

const { safeAtomicWrite, recoverFromVerifiedSource, sha256 } = require("../scripts/safe_write.js");

test("FILE CORRUPTION PREVENTION: Blocks truncated-buffer writes, stale-buffer conflicts, concurrent locks, and verifies atomic recovery + audit log", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ct-e3-safe-write-"));
    try {
        const target = path.join(tmpDir, "synthetic_module.js");
        const backup = path.join(tmpDir, "synthetic_module.js.bak");
        const auditLogPath = path.join(tmpDir, "write_audit.jsonl");

        const validV1 = "\"use strict\";\nfunction hello() { return 1; }\nmodule.exports = { hello };\n";
        fs.writeFileSync(backup, validV1, "utf8");

        // 1. Atomic write succeeds and logs SHA-256
        const w1 = safeAtomicWrite(target, validV1, { auditLogPath, relName: "synthetic_module.js" });
        assert.strictEqual(w1.ok, true);
        assert.strictEqual(w1.sha256, sha256(validV1));

        // 2. Truncated diff-preview buffer write MUST BE BLOCKED without modifying target
        const truncated = "\"use strict\";\nfunction hello() {\n... [truncated for diff preview]\n";
        const wTrunc = safeAtomicWrite(target, truncated, { auditLogPath, relName: "synthetic_module.js", allowShrink: true });
        assert.strictEqual(wTrunc.ok, false);
        assert.strictEqual(wTrunc.blocked, true);
        assert.ok(/truncat/i.test(wTrunc.reason));
        assert.strictEqual(fs.readFileSync(target, "utf8"), validV1, "Blocked write must never alter target file");

        // 3. Stale-buffer conflict MUST BE BLOCKED
        const validV2 = "\"use strict\";\nfunction hello() { return 2; }\nmodule.exports = { hello };\n";
        const wStale = safeAtomicWrite(target, validV2, { auditLogPath, relName: "synthetic_module.js", expectedPrevSha256: "0000_STALE_HASH" });
        assert.strictEqual(wStale.ok, false);
        assert.strictEqual(wStale.blocked, true);
        assert.ok(/stale buffer/i.test(wStale.reason));

        // 4. Concurrent lock MUST BE BLOCKED
        fs.writeFileSync(target + ".lock", "locked", "utf8");
        assert.throws(() => safeAtomicWrite(target, validV2, { auditLogPath, relName: "synthetic_module.js" }), /Write lock active/);
        fs.unlinkSync(target + ".lock");

        // 5. Recovery from verified backup restores valid file & appends audit record
        const rec = recoverFromVerifiedSource(target, backup, { auditLogPath, relName: "synthetic_module.js" });
        assert.strictEqual(rec.ok, true);
        const lines = fs.readFileSync(auditLogPath, "utf8").trim().split("\n").map(l => JSON.parse(l));
        assert.ok(lines.some(l => l.status === "BLOCKED_VALIDATION"));
        assert.ok(lines.some(l => l.status === "BLOCKED_STALE_BUFFER"));
        assert.ok(lines.some(l => l.status === "WRITTEN"));
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
