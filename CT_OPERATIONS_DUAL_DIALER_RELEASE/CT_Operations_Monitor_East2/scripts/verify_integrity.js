"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const vm = require("vm");
const crypto = require("crypto");

const TRUNCATION_PATTERNS = [
    { name: "diff_preview_marker", regex: /\.\.\.\s*\[truncated\b[^\n]*/i },
    { name: "truncated_diff_phrase", regex: /\[\s*truncated\s+for\s+diff\s+preview\s*\]/i },
    { name: "existing_code_omission_comment", regex: /^\s*(?:\/\/|\/\*)\s*\.\.\.\s*(?:existing|remaining|omitted|rest\s+of|truncated)\b/im },
    { name: "bare_ellipsis_line", regex: /^\s*\.\.\.\s*$/m }
];

const MODULE_ANCHORS = {
    "src/background.js": {
        minBytes: 1000,
        anchors: ["chrome.runtime.onMessage.addListener", "initEast2BackgroundKeepalive"]
    },
    "src/helpers.js": {
        minBytes: 20000,
        anchors: ["CTReadOnlySecurityGuard", "readOnlyRequest", "formatSalesReportCopy"]
    },
    "src/parser.js": {
        minBytes: 20000,
        anchors: ["CTParser", "readCampaigns", "readQueues"]
    },
    "src/intelligence.js": {
        minBytes: 300000,
        anchors: [
            "CTDataIntelligenceEngine",
            "evaluateAgentWorkforceIntelligence",
            "ingestSalesEvidence",
            "getLiveFilterIntelligenceSummary",
            "getMisPerformanceSummary",
            "getIncidentRegistryHealth",
            "module.exports"
        ],
        tailAnchor: "CTDataIntelligenceEngine"
    },
    "src/dashboard.js": {
        minBytes: 300000,
        anchors: ["updateConnectionState", "renderAlertCountsHeader", "renderReportsCenter", "addCurrentStateAlerts"]
    },
    "src/content.js": {
        minBytes: 50000,
        anchors: ["pollReadOnlyWorkforceApi", "pollCampaignStatusesApi", "pollInboundQueuesApi", "acquireDomainFeed"]
    },
    "src/ng_bridge.js": {
        minBytes: 2000,
        anchors: ["__CT_NG_BRIDGE_EAST2__", "syncCampaignRowIds"]
    }
};

function sha256(bufOrStr) {
    return crypto.createHash("sha256").update(bufOrStr).digest("hex").toUpperCase();
}

function normalizeRelPath(relPath) {
    return String(relPath || "").replace(/\\/g, "/").replace(/^dist\//, "");
}

function validateSourceContent(relPath, content, options = {}) {
    const normRel = normalizeRelPath(relPath);
    const errors = [];

    if (typeof content !== "string" || content.trim().length === 0) {
        return { ok: false, file: relPath, bytes: 0, errors: ["File is empty or unreadable"] };
    }

    const bytes = Buffer.byteLength(content, "utf8");
    const checkTruncation = options.checkTruncation !== false;
    if (checkTruncation) {
        for (const pat of TRUNCATION_PATTERNS) {
            if (pat.regex.test(content)) {
                errors.push("Contains truncation/omission marker (" + pat.name + ")");
            }
        }
    }

    const spec = options.moduleSpec || MODULE_ANCHORS[normRel] || null;
    const minBytes = options.minBytes !== undefined ? Number(options.minBytes) : (spec ? spec.minBytes : 1);
    if (bytes < minBytes) {
        errors.push("Incomplete file size (" + bytes + " bytes < minimum " + minBytes + " bytes)");
    }

    if (options.previousBytes && Number.isFinite(Number(options.previousBytes)) && !options.allowShrink) {
        const prev = Number(options.previousBytes);
        if (prev > 0 && bytes < Math.floor(prev * 0.7)) {
            errors.push("Unexpected truncation shrink (" + bytes + " bytes vs previous " + prev + " bytes)");
        }
    }

    if (normRel.endsWith(".js")) {
        try {
            new vm.Script(content, { filename: relPath });
        } catch (synErr) {
            errors.push("JavaScript syntax/completeness error: " + (synErr && synErr.message ? synErr.message : String(synErr)));
        }

        if (spec && Array.isArray(spec.anchors)) {
            for (const anchor of spec.anchors) {
                if (!content.includes(anchor)) {
                    errors.push("Missing required structural anchor: " + anchor);
                }
            }
        }
        if (spec && spec.tailAnchor) {
            const tail = content.slice(-2048);
            if (!tail.includes(spec.tailAnchor)) {
                errors.push("Missing required EOF export/tail anchor: " + spec.tailAnchor);
            }
        }
    }

    return {
        ok: errors.length === 0,
        file: relPath,
        bytes,
        sha256: sha256(Buffer.from(content, "utf8")),
        errors
    };
}

function atomicReplaceValidatedSource(targetPath, nextContent, options = {}) {
    const relHint = options.relPath || path.basename(targetPath);
    const hadOriginal = fs.existsSync(targetPath);
    const prevBytes = hadOriginal ? fs.statSync(targetPath).size : null;

    const validation = validateSourceContent(relHint, nextContent, Object.assign({}, options, {
        previousBytes: options.previousBytes !== undefined ? options.previousBytes : prevBytes
    }));
    if (!validation.ok) {
        const err = new Error("Source integrity validation rejected replacement for " + targetPath + ": " + validation.errors.join("; "));
        err.validation = validation;
        throw err;
    }

    let backupPath = null;
    if (hadOriginal) {
        const backupDir = options.backupDir || path.join(os.tmpdir(), "ct_east2_integrity_backups");
        fs.mkdirSync(backupDir, { recursive: true });
        backupPath = path.join(backupDir, path.basename(targetPath) + ".bak." + Date.now());
        fs.copyFileSync(targetPath, backupPath);
    }

    const dir = path.dirname(targetPath);
    const tmpPath = path.join(dir, path.basename(targetPath, ".js") + ".tmp." + process.pid + ".js");
    try {
        fs.writeFileSync(tmpPath, nextContent, "utf8");
        const readBack = fs.readFileSync(tmpPath, "utf8");
        if (sha256(Buffer.from(readBack, "utf8")) !== validation.sha256) {
            throw new Error("Temp file write verification SHA-256 mismatch");
        }
        const recheck = validateSourceContent(relHint, readBack, options);
        if (!recheck.ok) {
            throw new Error("Temp file re-validation failed: " + recheck.errors.join("; "));
        }
        fs.renameSync(tmpPath, targetPath);
    } catch (err) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
        throw err;
    }

    return {
        ok: true,
        targetPath,
        backupPath,
        bytes: validation.bytes,
        sha256: validation.sha256
    };
}

function collectManifestModules(manifestObj) {
    const jsSet = new Set();
    const cssSet = new Set();
    if (manifestObj && manifestObj.background && manifestObj.background.service_worker) {
        jsSet.add(normalizeRelPath(manifestObj.background.service_worker));
    }
    if (manifestObj && Array.isArray(manifestObj.content_scripts)) {
        manifestObj.content_scripts.forEach((cs) => {
            if (cs && Array.isArray(cs.js)) cs.js.forEach((f) => jsSet.add(normalizeRelPath(f)));
            if (cs && Array.isArray(cs.css)) cs.css.forEach((f) => cssSet.add(normalizeRelPath(f)));
        });
    }
    return {
        jsFiles: Array.from(jsSet),
        cssFiles: Array.from(cssSet)
    };
}

function verifyProjectIntegrity(rootDir) {
    const resolvedRoot = path.resolve(rootDir || path.join(__dirname, ".."));
    const failedChecks = [];
    const skippedChecks = [];
    const parity = [];
    let totalChecks = 0;
    let passedChecks = 0;

    const record = (ok, file, scope, reason, extra = {}) => {
        totalChecks += 1;
        if (ok) {
            passedChecks += 1;
        } else {
            failedChecks.push(Object.assign({ file, scope, reason }, extra));
        }
    };

    const srcManifestPath = path.join(resolvedRoot, "manifest.json");
    const distManifestPath = path.join(resolvedRoot, "dist", "manifest.json");
    if (!fs.existsSync(srcManifestPath)) {
        record(false, "manifest.json", "MANIFEST", "Missing manifest.json");
        return { ok: false, totalChecks, passedChecks, failedChecks, skippedChecks, parity };
    }

    let manifestObj = null;
    try {
        const rawMan = fs.readFileSync(srcManifestPath, "utf8");
        manifestObj = JSON.parse(rawMan);
        record(true, "manifest.json", "MANIFEST", "Valid JSON");
    } catch (e) {
        record(false, "manifest.json", "MANIFEST", "Invalid JSON: " + e.message);
        return { ok: false, totalChecks, passedChecks, failedChecks, skippedChecks, parity };
    }

    if (!fs.existsSync(distManifestPath)) {
        record(false, "dist/manifest.json", "PARITY", "Missing dist/manifest.json");
    } else {
        const srcManHash = sha256(fs.readFileSync(srcManifestPath));
        const distManHash = sha256(fs.readFileSync(distManifestPath));
        record(srcManHash === distManHash, "manifest.json", "PARITY", srcManHash === distManHash ? "Exact SHA-256 match" : "manifest.json hash drift between src and dist");
    }

    const { jsFiles, cssFiles } = collectManifestModules(manifestObj);
    const expectedCore = ["src/background.js", "src/helpers.js", "src/parser.js", "src/intelligence.js", "src/dashboard.js", "src/content.js", "src/ng_bridge.js"];
    expectedCore.forEach((reqMod) => {
        if (!jsFiles.includes(reqMod)) {
            record(false, reqMod, "MANIFEST", "Required core module missing from manifest.json");
        }
    });

    for (const rel of jsFiles.concat(cssFiles)) {
        const srcAbs = path.join(resolvedRoot, rel);
        const distAbs = path.join(resolvedRoot, "dist", rel);

        if (!fs.existsSync(srcAbs)) {
            record(false, rel, "SOURCE", "Missing source file");
            continue;
        }
        const srcText = fs.readFileSync(srcAbs, "utf8");
        const srcRes = validateSourceContent(rel, srcText);
        record(srcRes.ok, rel, "SOURCE", srcRes.ok ? "Valid" : srcRes.errors.join("; "), { bytes: srcRes.bytes, sha256: srcRes.sha256 });

        if (!fs.existsSync(distAbs)) {
            record(false, "dist/" + rel, "DIST", "Missing dist file");
            continue;
        }
        const distText = fs.readFileSync(distAbs, "utf8");
        const distRes = validateSourceContent("dist/" + rel, distText);
        record(distRes.ok, "dist/" + rel, "DIST", distRes.ok ? "Valid" : distRes.errors.join("; "), { bytes: distRes.bytes, sha256: distRes.sha256 });

        const hashEq = srcRes.sha256 === distRes.sha256 && srcRes.bytes === distRes.bytes;
        record(hashEq, rel, "PARITY", hashEq ? "Exact parity" : ("Source/dist hash drift (src=" + srcRes.bytes + "B, dist=" + distRes.bytes + "B)"));
        parity.push({ file: rel, bytes: srcRes.bytes, distBytes: distRes.bytes, sha256: srcRes.sha256, distSha256: distRes.sha256, eq: hashEq });
    }

    const testsDir = path.join(resolvedRoot, "tests");
    if (fs.existsSync(testsDir)) {
        const testFiles = fs.readdirSync(testsDir).filter(f => f.endsWith(".js"));
        for (const tf of testFiles) {
            const tfRel = "tests/" + tf;
            const tfAbs = path.join(testsDir, tf);
            const tfText = fs.readFileSync(tfAbs, "utf8");
            const tfRes = validateSourceContent(tfRel, tfText, { minBytes: 100, checkTruncation: false });
            if (tfRes.ok && /\.\.\.\s*\[\s*truncated\s+for\s+diff\s+preview\s*\]\s*$/i.test(tfText)) {
                tfRes.ok = false;
                tfRes.errors.push("Trailing diff_preview truncation marker");
            }
            record(tfRes.ok, tfRel, "TESTS", tfRes.ok ? "Valid" : tfRes.errors.join("; "), { bytes: tfRes.bytes, sha256: tfRes.sha256 });
        }
    }

    const buildStamps = new Map();
    for (const rel of jsFiles) {
        const srcAbs = path.join(resolvedRoot, rel);
        if (!fs.existsSync(srcAbs)) continue;
        const txt = fs.readFileSync(srcAbs, "utf8");
        const m = txt.match(/CT_EAST2_BUILD_ID\s*[:=]\s*["']([^"']+)["']/);
        if (m && m[1]) buildStamps.set(rel, m[1]);
    }
    if (buildStamps.size > 0) {
        const uniqueStamps = Array.from(new Set(buildStamps.values()));
        const missingBuild = jsFiles.filter(rel => !buildStamps.has(rel));
        const buildOk = uniqueStamps.length === 1 && missingBuild.length === 0;
        record(
            buildOk,
            "all_modules",
            "BUILD_PARITY",
            buildOk
                ? ("All " + buildStamps.size + " JS modules match BUILD_ID=" + uniqueStamps[0])
                : ("Build stamp mismatch/missing: stamps=" + JSON.stringify(uniqueStamps) + ", missing=" + JSON.stringify(missingBuild))
        );
    }

    const ok = failedChecks.length === 0 && skippedChecks.length === 0 && totalChecks > 0;
    return { ok, totalChecks, passedChecks, failedChecks, skippedChecks, jsFiles, cssFiles, parity };
}

if (require.main === module) {
    const res = verifyProjectIntegrity(path.join(__dirname, ".."));
    console.log("EAST-2 SOURCE INTEGRITY CHECK | modules=" + (res.jsFiles ? res.jsFiles.length : 0) + " JS + " + (res.cssFiles ? res.cssFiles.length : 0) + " CSS | checks=" + res.passedChecks + "/" + res.totalChecks + " | skipped=" + res.skippedChecks.length);
    if (res.parity) {
        res.parity.forEach((p) => {
            console.log("  " + p.file + " | eq=" + p.eq + " | bytes=" + p.bytes + " | sha256=" + p.sha256);
        });
    }
    if (!res.ok) {
        res.failedChecks.forEach((f) => {
            console.error("FAIL [" + f.scope + "] " + f.file + ": " + f.reason);
        });
        process.exit(1);
    }
}

module.exports = {
    TRUNCATION_PATTERNS,
    MODULE_ANCHORS,
    validateSourceContent,
    atomicReplaceValidatedSource,
    collectManifestModules,
    verifyProjectIntegrity
};
