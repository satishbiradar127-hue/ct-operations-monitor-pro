"use strict";

const fs = require("fs");
const path = require("path");
const { validateSourceContent, verifyProjectIntegrity } = require("./verify_integrity.js");
const { safeAtomicWrite, recoverFromVerifiedSource, sha256 } = require("./safe_write.js");

const MODULES = [
    "src/background.js",
    "src/helpers.js",
    "src/parser.js",
    "src/intelligence.js",
    "src/dashboard.js",
    "src/content.js",
    "src/ng_bridge.js",
    "src/dashboard.css"
];

function syncAndHealProject(projectRoot, options = {}) {
    const root = path.resolve(projectRoot || path.join(__dirname, ".."));
    const results = [];
    for (const rel of MODULES) {
        const srcAbs = path.join(root, rel);
        const distAbs = path.join(root, "dist", rel);
        const srcExists = fs.existsSync(srcAbs);
        const distExists = fs.existsSync(distAbs);
        const srcText = srcExists ? fs.readFileSync(srcAbs, "utf8") : "";
        const distText = distExists ? fs.readFileSync(distAbs, "utf8") : "";
        const srcVal = srcExists ? validateSourceContent(rel, srcText, { minBytes: 100 }) : { ok: false, errors: ["Missing src"] };
        const distVal = distExists ? validateSourceContent(rel, distText, { minBytes: 100 }) : { ok: false, errors: ["Missing dist"] };

        if (!srcVal.ok && distVal.ok) {
            const rec = recoverFromVerifiedSource(srcAbs, distAbs, {
                actor: options.actor || "SYNC_DIST_AUTO_HEAL",
                relName: rel,
                auditLogPath: options.auditLogPath
            });
            results.push({ rel, action: "RECOVERED_SRC_FROM_DIST", ok: rec.ok, bytes: rec.bytes, sha256: rec.sha256 });
            continue;
        }
        if (!srcVal.ok && !distVal.ok) {
            results.push({ rel, action: "FAILED_BOTH_INVALID", ok: false, errors: srcVal.errors });
            continue;
        }
        const srcSha = sha256(Buffer.from(srcText, "utf8"));
        const distSha = distExists ? sha256(Buffer.from(distText, "utf8")) : null;
        if (srcSha === distSha) {
            results.push({ rel, action: "IN_SYNC", ok: true, bytes: Buffer.byteLength(srcText, "utf8"), sha256: srcSha });
            continue;
        }
        const wr = safeAtomicWrite(distAbs, srcText, {
            actor: options.actor || "SYNC_DIST_BUILD",
            relName: rel,
            allowShrink: true,
            auditLogPath: options.auditLogPath
        });
        results.push({ rel, action: "SYNCED_SRC_TO_DIST", ok: wr.ok, bytes: wr.bytes, sha256: wr.sha256 });
    }
    const integrity = verifyProjectIntegrity(root);
    return { ok: Boolean(results.every(r => r.ok) && integrity.ok), results, integrity };
}

if (require.main === module) {
    const out = syncAndHealProject(path.join(__dirname, ".."));
    out.results.forEach(r => console.log(`${r.rel} | ${r.action} | ok=${r.ok} | bytes=${r.bytes || 0} | sha256=${r.sha256 || "—"}`));
    if (!out.ok) process.exit(1);
}

module.exports = { syncAndHealProject, MODULES };
