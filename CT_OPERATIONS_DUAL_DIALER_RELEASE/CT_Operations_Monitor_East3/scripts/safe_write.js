"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { validateSourceContent } = require("./verify_integrity.js");

function sha256(bufOrStr) {
    return crypto.createHash("sha256").update(bufOrStr).digest("hex").toUpperCase();
}

function appendWriteAudit(auditLogPath, entry) {
    if (!auditLogPath) return;
    fs.mkdirSync(path.dirname(auditLogPath), { recursive: true });
    fs.appendFileSync(auditLogPath, JSON.stringify(entry) + "\n", "utf8");
}

function acquireFileLock(lockPath) {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    try {
        const fd = fs.openSync(lockPath, "wx");
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }), "utf8");
        fs.closeSync(fd);
    } catch (e) {
        if (e && e.code === "EEXIST") {
            throw new Error("Write lock active for target file: " + lockPath);
        }
        throw e;
    }
}

function releaseFileLock(lockPath) {
    try {
        if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    } catch (_) {}
}

/**
 * Safe single-writer atomic file write with:
 * - per-file exclusive lock
 * - stale-buffer conflict check (expectedPrevSha256)
 * - pre-write truncation & syntax validation
 * - atomic .tmp -> rename replacement
 * - post-write hash & byte-size verification
 * - persistent JSONL write audit trail
 */
function safeAtomicWrite(targetAbs, nextContent, options = {}) {
    const lockPath = targetAbs + ".lock";
    const auditLogPath = options.auditLogPath || path.join(path.dirname(targetAbs), "..", "evidence", "write_audit.jsonl");
    const actor = options.actor || "IDE_IMPLEMENTATION_OWNER";
    const relName = options.relName || path.basename(targetAbs);

    acquireFileLock(lockPath);
    try {
        const exists = fs.existsSync(targetAbs);
        const prevBuf = exists ? fs.readFileSync(targetAbs) : null;
        const prevSha = prevBuf ? sha256(prevBuf) : null;
        const prevBytes = prevBuf ? prevBuf.length : 0;

        if (options.expectedPrevSha256 && prevSha && options.expectedPrevSha256 !== prevSha) {
            appendWriteAudit(auditLogPath, { ts: new Date().toISOString(), file: relName, actor, status: "BLOCKED_STALE_BUFFER", prevSha, expectedPrevSha256: options.expectedPrevSha256 });
            return { ok: false, blocked: true, reason: "Stale buffer conflict: on-disk SHA-256 changed (" + prevSha + " !== " + options.expectedPrevSha256 + ")" };
        }

        const val = validateSourceContent(relName, nextContent, {
            previousBytes: options.allowShrink ? undefined : prevBytes,
            minBytes: options.minBytes !== undefined ? options.minBytes : 1,
            allowShrink: Boolean(options.allowShrink)
        });
        if (!val.ok) {
            appendWriteAudit(auditLogPath, { ts: new Date().toISOString(), file: relName, actor, status: "BLOCKED_VALIDATION", errors: val.errors, prevSha });
            return { ok: false, blocked: true, reason: val.errors.join("; ") };
        }

        const tmpPath = targetAbs + ".tmp." + process.pid + "." + Date.now();
        fs.writeFileSync(tmpPath, nextContent, "utf8");
        const writtenBuf = fs.readFileSync(tmpPath);
        const expectedSha = sha256(Buffer.from(nextContent, "utf8"));
        if (sha256(writtenBuf) !== expectedSha) {
            try { fs.unlinkSync(tmpPath); } catch (_) {}
            return { ok: false, blocked: true, reason: "Post-write temp hash mismatch" };
        }
        fs.renameSync(tmpPath, targetAbs);

        const finalBuf = fs.readFileSync(targetAbs);
        const finalSha = sha256(finalBuf);
        if (finalSha !== expectedSha) {
            return { ok: false, blocked: true, reason: "Post-rename hash mismatch" };
        }

        appendWriteAudit(auditLogPath, {
            ts: new Date().toISOString(),
            file: relName,
            actor,
            status: "WRITTEN",
            prevBytes,
            nextBytes: finalBuf.length,
            prevSha,
            nextSha: finalSha
        });

        return { ok: true, bytes: finalBuf.length, sha256: finalSha, prevSha };
    } finally {
        releaseFileLock(lockPath);
    }
}

function recoverFromVerifiedSource(targetAbs, backupAbs, options = {}) {
    if (!fs.existsSync(backupAbs)) {
        return { ok: false, reason: "Missing verified backup: " + backupAbs };
    }
    const content = fs.readFileSync(backupAbs, "utf8");
    return safeAtomicWrite(targetAbs, content, Object.assign({}, options, { allowShrink: true }));
}

module.exports = {
    safeAtomicWrite,
    recoverFromVerifiedSource,
    sha256
};
