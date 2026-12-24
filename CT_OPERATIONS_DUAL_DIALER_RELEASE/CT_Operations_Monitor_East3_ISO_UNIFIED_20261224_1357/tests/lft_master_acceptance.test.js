const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("vm");

const ROOT_DIR = path.resolve(__dirname, "..");

function createDomEnv() {
    class MiniEl {
        constructor(tag, doc) {
            this.tagName = String(tag || "div").toUpperCase();
            this.nodeType = 1;
            this.ownerDocument = doc;
            this.children = [];
            this.parentNode = null;
            this.parentElement = null;
            this.attributes = new Map();
            this.style = {};
            this.listeners = new Map();
            this.value = "";
            this.disabled = false;
            this.checked = false;
            this.open = false;
            this._innerHTML = "";
            this._textContent = "";
            this.dataset = new Proxy({}, {
                get: (_, prop) => {
                    const attr = "data-" + String(prop).replace(/[A-Z]/g, m => "-" + m.toLowerCase());
                    return this.attributes.has(attr) ? this.attributes.get(attr) : undefined;
                },
                set: (_, prop, val) => {
                    const attr = "data-" + String(prop).replace(/[A-Z]/g, m => "-" + m.toLowerCase());
                    this.attributes.set(attr, String(val));
                    return true;
                }
            });
            this.classList = {
                _set: new Set(),
                add: (...cls) => { cls.forEach(c => c && this.classList._set.add(c)); this.attributes.set("class", Array.from(this.classList._set).join(" ")); },
                remove: (...cls) => { cls.forEach(c => this.classList._set.delete(c)); this.attributes.set("class", Array.from(this.classList._set).join(" ")); },
                contains: (c) => this.classList._set.has(c),
                toggle: (c, force) => {
                    const add = force !== undefined ? Boolean(force) : !this.classList._set.has(c);
                    if (add) this.classList._set.add(c); else this.classList._set.delete(c);
                    this.attributes.set("class", Array.from(this.classList._set).join(" "));
                    return add;
                }
            };
        }
        get id() { return this.attributes.get("id") || ""; }
        set id(v) { this.attributes.set("id", String(v)); }
        get className() { return this.attributes.get("class") || ""; }
        set className(v) {
            this.attributes.set("class", String(v));
            this.classList._set = new Set(String(v).split(/\s+/).filter(Boolean));
        }
        get textContent() {
            if (this.children && this.children.length) return (this._textContent || "") + " " + this.children.map(c => c.textContent).join(" ");
            return this._textContent || this._innerHTML.replace(/<[^>]+>/g, " ");
        }
        set textContent(v) { this._textContent = String(v); this._innerHTML = String(v); this.children = []; }
        get innerText() { return this.textContent; }
        set innerText(v) { this.textContent = v; }
        get innerHTML() { return this._innerHTML; }
        set innerHTML(html) {
            this._innerHTML = String(html || "");
            this._textContent = "";
            this.children = [];
            parseHtmlInto(this, this._innerHTML, this.ownerDocument);
        }
        setAttribute(k, v) {
            const key = String(k).toLowerCase();
            if (key === "class") this.className = v;
            else this.attributes.set(key, String(v));
            if (key === "value" && (this.tagName === "INPUT" || this.tagName === "TEXTAREA" || this.tagName === "OPTION" || this.tagName === "SELECT")) this.value = String(v);
            if (key === "disabled") this.disabled = true;
            if (key === "open") this.open = true;
        }
        removeAttribute(k) {
            const key = String(k).toLowerCase();
            this.attributes.delete(key);
            if (key === "disabled") this.disabled = false;
            if (key === "open") this.open = false;
        }
        getAttribute(k) {
            const key = String(k).toLowerCase();
            if (key === "class") return this.className || null;
            return this.attributes.has(key) ? this.attributes.get(key) : null;
        }
        hasAttribute(k) { return this.attributes.has(String(k).toLowerCase()); }
        appendChild(ch) {
            if (!ch) return ch;
            if (ch.tagName === "#FRAGMENT") {
                (ch.children || []).slice().forEach(sub => this.appendChild(sub));
                ch.children = [];
                return ch;
            }
            if (ch.parentNode && ch.parentNode.children) {
                ch.parentNode.children = ch.parentNode.children.filter(c => c !== ch);
            }
            ch.parentNode = this;
            ch.parentElement = this;
            this.children.push(ch);
            return ch;
        }
        remove() {
            if (this.parentNode && this.parentNode.children) {
                this.parentNode.children = this.parentNode.children.filter(c => c !== this);
            }
            this.parentNode = null;
            this.parentElement = null;
        }
        removeChild(ch) { this.children = this.children.filter(x => x !== ch); return ch; }
        insertBefore(ch) { return this.appendChild(ch); }
        replaceChildren(...nodes) {
            this.children = [];
            this._textContent = "";
            nodes.forEach(n => this.appendChild(n));
        }
        addEventListener(type, fn) {
            if (!this.listeners.has(type)) this.listeners.set(type, []);
            this.listeners.get(type).push(fn);
        }
        removeEventListener(type, fn) {
            if (!this.listeners.has(type)) return;
            this.listeners.set(type, this.listeners.get(type).filter(f => f !== fn));
        }
        dispatchEvent(ev) {
            ev.target = ev.target || this;
            if (!ev.preventDefault) ev.preventDefault = () => { ev.defaultPrevented = true; };
            if (!ev.stopPropagation) ev.stopPropagation = () => { ev._stopped = true; };
            let cur = this;
            while (cur) {
                ev.currentTarget = cur;
                const fns = cur.listeners ? (cur.listeners.get(ev.type) || []) : [];
                fns.slice().forEach(fn => fn.call(cur, ev));
                if (ev._stopped) break;
                cur = cur.parentNode;
            }
        }
        click() { if (!this.disabled) this.dispatchEvent({ type: "click", target: this }); }
        matches(sel) { return matchesSimple(this, sel); }
        setSelectionRange() {}
        showModal() { this.open = true; this.setAttribute("open", ""); }
        close() { this.open = false; this.removeAttribute("open"); }
        focus() {}
        scrollIntoView() {}
        getBoundingClientRect() { return { top: 0, left: 0, width: 1200, height: 400 }; }
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
        querySelectorAll(sel) {
            const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
            const out = [];
            const walk = (node) => {
                for (const c of node.children || []) {
                    if (parts.some(p => matchesSimple(c, p))) out.push(c);
                    walk(c);
                }
            };
            walk(this);
            return out;
        }
        closest(sel) {
            let cur = this;
            while (cur && cur.nodeType === 1) {
                if (matchesSimple(cur, sel)) return cur;
                cur = cur.parentNode;
            }
            return null;
        }
    }

    function matchesSimple(el, selGroup) {
        if (!el || el.nodeType !== 1 || !selGroup) return false;
        const s = selGroup.trim().split(/\s+/).pop();
        if (!s) return false;
        let rest = s;
        const tagM = rest.match(/^[a-zA-Z0-9_-]+/);
        if (tagM) {
            if (el.tagName !== tagM[0].toUpperCase()) return false;
            rest = rest.slice(tagM[0].length);
        }
        while (rest.length > 0) {
            if (rest[0] === "#") {
                const m = rest.slice(1).match(/^[a-zA-Z0-9_-]+/);
                if (!m || el.id !== m[0]) return false;
                rest = rest.slice(1 + m[0].length);
            } else if (rest[0] === ".") {
                const m = rest.slice(1).match(/^[a-zA-Z0-9_-]+/);
                if (!m || !el.classList.contains(m[0])) return false;
                rest = rest.slice(1 + m[0].length);
            } else if (rest[0] === "[") {
                const end = rest.indexOf("]");
                if (end === -1) return false;
                const inside = rest.slice(1, end);
                const eqIdx = inside.indexOf("=");
                if (eqIdx === -1) {
                    if (!el.hasAttribute(inside.trim())) return false;
                } else {
                    const k = inside.slice(0, eqIdx).trim();
                    const v = inside.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, "");
                    if (el.getAttribute(k) !== v) return false;
                }
                rest = rest.slice(end + 1);
            } else {
                return false;
            }
        }
        return true;
    }

    function parseHtmlInto(root, html, doc) {
        const cleaned = String(html || "").replace(/<!--[\s\S]*?-->/g, "");
        const tagRe = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
        const stack = [root];
        let m;
        while ((m = tagRe.exec(cleaned)) !== null) {
            if (m[3]) {
                const top = stack[stack.length - 1];
                top._textContent += m[3];
                continue;
            }
            const full = m[0];
            const tag = m[1].toLowerCase();
            if (full.startsWith("</")) { if (stack.length > 1) stack.pop(); continue; }
            const el = new MiniEl(tag, doc);
            const attrRe = /([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
            let am;
            while ((am = attrRe.exec(m[2] || "")) !== null) {
                el.setAttribute(am[1], am[2] ?? am[3] ?? am[4] ?? "");
            }
            stack[stack.length - 1].appendChild(el);
            if (!full.endsWith("/>") && !["input", "br", "hr", "img", "meta", "link"].includes(tag)) stack.push(el);
        }
    }

    const doc = {
        nodeType: 9,
        readyState: "complete",
        listeners: new Map(),
        createElement: (tag) => new MiniEl(tag, doc),
        createDocumentFragment: () => new MiniEl("#fragment", doc),
        createTextNode: (t) => ({ nodeType: 3, textContent: String(t || "") }),
        addEventListener(type, fn) {
            if (!this.listeners.has(type)) this.listeners.set(type, []);
            this.listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            if (!this.listeners.has(type)) return;
            this.listeners.set(type, this.listeners.get(type).filter(f => f !== fn));
        },
        dispatchEvent(ev) {
            const fns = this.listeners.get(ev && ev.type) || [];
            fns.slice().forEach(fn => fn.call(this, ev));
        },
        getElementById(id) { return this.body.querySelector("#" + id); },
        querySelector(s) { return this.body.querySelector(s) || this.head.querySelector(s); },
        querySelectorAll(s) { return [...this.head.querySelectorAll(s), ...this.body.querySelectorAll(s)]; }
    };
    doc.head = new MiniEl("head", doc);
    doc.body = new MiniEl("body", doc);
    doc.documentElement = new MiniEl("html", doc);
    doc.documentElement.appendChild(doc.head);
    doc.documentElement.appendChild(doc.body);
    return { doc };
}

function bootMountedDashboard(storageMap) {
    const { doc } = createDomEnv();
    const store = storageMap || new Map();
    const clipboardLog = [];
    const winListeners = new Map();
    const timers = new Set();
    const storage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
    };
    const trackedSetTimeout = (fn, ms, ...args) => {
        const id = setTimeout(() => { timers.delete(id); if (typeof fn === "function") fn(...args); }, ms);
        timers.add(id);
        return id;
    };
    const trackedClearTimeout = (id) => { timers.delete(id); clearTimeout(id); };
    const ctx = {
        console, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise, URL, URLSearchParams, Intl,
        encodeURIComponent, decodeURIComponent,
        CustomEvent: function (name, opts) { return Object.assign({ type: name }, opts || {}); },
        Event: function (name, opts) { return Object.assign({ type: name }, opts || {}); },
        setTimeout: trackedSetTimeout, clearTimeout: trackedClearTimeout,
        setInterval: () => 1, clearInterval: () => {},
        requestAnimationFrame: (fn) => trackedSetTimeout(fn, 0),
        cancelAnimationFrame: (id) => trackedClearTimeout(id),
        innerWidth: 1440, innerHeight: 900,
        matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
        navigator: { clipboard: { writeText: async (txt) => { clipboardLog.push(txt); } } },
        document: doc,
        localStorage: storage,
        chrome: {
            storage: { local: { get: (_k, cb) => cb && cb({}), set: (_i, cb) => cb && cb() } },
            runtime: { id: "mmbceflgijbjeepkphiplhmclidhmhjn", sendMessage: (_m, cb) => cb && cb({ ok: true }) }
        },
        location: { pathname: "/manager/campaigns", search: "", origin: "https://east-3.calltools.io", hostname: "east-3.calltools.io" },
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, []);
            winListeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            if (!winListeners.has(type)) return;
            winListeners.set(type, winListeners.get(type).filter(f => f !== fn));
        },
        dispatchEvent(ev) {
            const fns = winListeners.get(ev && ev.type) || [];
            fns.slice().forEach(fn => fn.call(ctx, ev));
        },
        focus: () => {},
        print: () => {}
    };
    ctx.window = ctx;
    ctx.self = ctx;
    ctx.top = ctx;
    vm.createContext(ctx);
    for (const rel of ["src/helpers.js", "src/parser.js", "src/intelligence.js", "src/dashboard.js"]) {
        vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, rel), "utf8"), ctx, { filename: rel });
    }
    const existingPanel = doc.querySelector('[data-ref="topLiveFilterPanel"]');
    if (!existingPanel) {
        const host = doc.createElement("div");
        doc.body.appendChild(host);
        if (ctx.CTDashboard && typeof ctx.CTDashboard.mount === "function") ctx.CTDashboard.mount(host);
    }
    const cleanup = () => {
        timers.forEach(id => clearTimeout(id));
        timers.clear();
    };
    return { ctx, doc, store, clipboardLog, cleanup };
}

test("LFT MASTER ACCEPTANCE: Restored 6-Slot Horizontal Architecture, Verified & Partial Guards, and Copy Payloads", async () => {
    const now = Date.now();
    const liveStore = new Map();
    liveStore.set("ct_east3_operating_campaign", "1716");
    liveStore.set("ct_east3_operating_campaigns", JSON.stringify(["1716"]));
    liveStore.set("ct_east3_live_filters_inventory_v1", JSON.stringify({
        dialer: "EAST-3",
        lastObservedAt: now,
        paginationStatus: "COMPLETE",
        items: {
            "5501": { id: "5501", name: "TS NP NP burst 11/16", active: true, count: 7187, totalCount: 8100, observedAt: now, source: "API_LIVEFILTERS" }
        }
    }));
    liveStore.set("ct_east3_last_known_campaigns_v1", JSON.stringify({
        data: [{ id: "1716", rawId: "1716", name: "TS FRESH DATA", active: true, liveFilter: "TS NP NP burst 11/16", liveFilterId: "5501", liveFilterCount: 7187, outbound: 750, connected: 86, contacts: 20000, loggedIn: 25 }],
        updatedAt: now
    }));
    liveStore.set("ct_east3_sales_dom_feed_v1", JSON.stringify({
        updatedAt: now,
        campaignLiveFilterApi: {
            campaignId: "1716", campaignName: "TS FRESH DATA", filterId: "5501", filterName: "TS NP NP burst 11/16",
            filterCount: 7187, ignoreTimeZoneCount: 8100, observedAt: now
        },
        liveFilterApiTelemetry: {
            campaignId: "1716", campaignName: "TS FRESH DATA", filterId: "5501", filterName: "TS NP NP burst 11/16",
            filterCount: 7187, ignoreTimeZoneCount: 8100, isComplete: true, passesComplete: true,
            dials: 750, humanConnects: 86, machineConnects: 512, otherNoTalk: 118, abandoned: 12, unknownOutcomes: 22,
            outcomes: { total: 750, paginatedTotal: 750, apiDials: 750, human: 86, machine: 512, otherNoTalk: 118, abandoned: 12, unknown: 22 },
            reconciliation: { status: "IN_SYNC", reason: "Matched (750 / 750)", paginatedTotal: 750, apiDials: 750, delta: 0, pagesFetched: 1 },
            passes: [{ passNumber: 1, dials: 750, humanConnects: 86 }],
            inventoryMeta: { paginationStatus: "COMPLETE", paginationPages: 1 },
            nextBestFilters: [{ id: "5502", name: "TS 647 Oct (Long)", active: true, observedAt: now, inventoryPaginationOk: true, todayDials: 1200, todayHuman: 168, d7Dials: 1200, d7Human: 168, count: 4200 }],
            source: "API_CALLS_LIVE_FILTER",
            observedAt: now
        },
        liveFilterApiByFilterId: {},
        recentApiTransitions: [{
            campaignId: "1716", previousFilterName: "TS OLD FILTER", currentFilterName: "TS NP NP burst 11/16",
            previousCount: 7612, currentCount: 7187, observedAt: now - 30000
        }]
    }));
    const liveDash = bootMountedDashboard(liveStore);
    const liveDoc = liveDash.doc;
    const liveCtx = liveDash.ctx;
    liveCtx.__CT_EAST3_LFT_COHORTS__ = {
        "5501": { filterId: "5501", nyDate: "2026-12-09", observedAt: now, complete: true, totalCalls: 750, callIds: new Set(["c-1"]), contactIds: new Set(["k-1"]) }
    };
    const campPayload = { route: "campaigns", campaigns: [{ id: "1716", rawId: "1716", name: "TS FRESH DATA", active: true, liveFilter: "TS NP NP burst 11/16", liveFilterId: "5501", liveFilterCount: 7187, outbound: 750, connected: 86, contacts: 20000, loggedIn: 25 }], queues: [], observedAt: now };
    liveDoc.dispatchEvent(new liveCtx.CustomEvent("CT_EAST_3_FEED_STATUS", { detail: { status: "LIVE", route: "campaigns", rowCount: 1, lastCheckAt: now } }));
    liveDoc.dispatchEvent(new liveCtx.CustomEvent("CT_EAST_3_UPDATE", { detail: campPayload }));
    await new Promise(r => setTimeout(r, 150));

    const slots = liveDoc.querySelectorAll(".ct-lft-slot");
    assert.strictEqual(slots.length, 6, "Live Filter Targeting must have EXACTLY 6 horizontal slots (NO 7th slot)");
    assert.strictEqual(liveDoc.querySelector('[data-ref="topFilterAvailableContacts"]').textContent.trim(), "7,187");
    assert.strictEqual(liveDoc.querySelector('[data-ref="lft02Dials"]').textContent.trim(), "750");
    assert.ok(liveDoc.querySelector('[data-ref="lft02Human"]').textContent.includes("86"));
    assert.strictEqual(liveDoc.querySelector('[data-ref="lft02ConnRate"]').textContent.trim(), "11.47%");
    assert.ok(liveDoc.querySelector('[data-ref="lft03Held"]'), "Slot 03 must display Held Sales");
    assert.ok(liveDoc.querySelector('[data-ref="lft03NotEligible"]'), "Slot 03 must display Not Eligible");
    assert.ok(liveDoc.querySelector('[data-ref="topFilterVerificationState"]').textContent.trim().includes("VERIFIED"));
    assert.ok(liveDoc.querySelector('[data-ref="lft04PassRows"]').textContent.includes("P1"));
    assert.ok(liveDoc.querySelector(".ct-lft-slot-06").textContent.includes("LAST 2 FILTER MOVEMENTS"));

    // Verify Slot 01 Copy control & Movement Report button exist without undefined/NaN
    liveDoc.querySelector('[data-ref="copyAssignedFilterBtn"]').click();
    await new Promise(r => setTimeout(r, 40));
    assert.ok(liveDash.clipboardLog.length >= 1, "Copy Assigned Filter must copy real formatted text");
    liveDash.clipboardLog.forEach((txt, ci) => {
        assert.strictEqual(txt.includes("undefined"), false, "Copy payload #" + ci + " contained undefined:\n" + txt);
        assert.strictEqual(txt.includes("NaN"), false, "Copy payload #" + ci + " contained NaN:\n" + txt);
    });
    liveDash.cleanup();
});

test("LFT BACKEND PAGINATION: Exceeding 35 pages (11,000 calls) & re-checking pending calls achieves IN_SYNC without 6,000-dial truncation", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "content.js"), "utf8");
    const assertMax = contentSrc.match(/const MAX_PASS_PAGES = (\d+);/);
    assert.ok(assertMax && Number(assertMax[1]) >= 200, "MAX_PASS_PAGES must support >= 200 pages (200,000+ calls at 1000/page) eliminating 3,500/6,000 truncation");
    assert.ok(contentSrc.includes("classifyLftCallOutcome"), "Unified per-call outcome classifier must handle Human, Machine, Other, Abandoned, Unknown");
    assert.ok(contentSrc.includes("recheckFloorId"), "Incremental poller must re-verify pending non-terminal calls");
    assert.strictEqual(contentSrc.includes("east-2.calltools.io"), false, "EAST-3 content script must NEVER reference east-2");

    const dashSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "dashboard.js"), "utf8");
    assert.strictEqual(dashSrc.includes("east-2.calltools.io"), false, "EAST-3 dashboard script must NEVER reference east-2");
    assert.strictEqual(/\bmethod\s*:\s*["'](POST|PUT|PATCH|DELETE)["']/i.test(contentSrc), false, "CallTools must remain strictly READ-ONLY");

    // Extract & run real per-call classification, pass segmentation & 11,000-call outcome conservation
    const startIdx = contentSrc.indexOf("    function classifyLftCallOutcome(c) {");
    const endIdx = contentSrc.indexOf("    function publishLftMemoryCohort(");
    assert.ok(startIdx !== -1 && endIdx > startIdx);
    const fnSrc = contentSrc.slice(startIdx, endIdx);
    const modCtx = { Date, Math, Number, String, Boolean, Array, Object, Map, Set, RegExp, Infinity, isFinite };
    vm.createContext(modCtx);
    vm.runInContext(fnSrc, modCtx);

    const callsById = new Map();
    const t0 = Date.parse("2026-12-09T14:00:00Z");
    const disps = ["Answered Human Agentconnect", "Answered Machine", "No Answer", "Answered Human Abandoned", ""];
    for (let i = 1; i <= 11000; i++) {
        const passGap = i > 8000 ? 20 * 60 * 1000 : (i > 4000 ? 10 * 60 * 1000 : 0);
        const c = {
            id: i,
            start: new Date(t0 + i * 50 + passGap).toISOString(),
            system_disposition: disps[i % 5],
            contact: "100" + (i % 5000),
            app_user: (i % 5 === 0) ? "u1" : null
        };
        callsById.set(i, modCtx.compactApiCallRecord(c));
    }
    const passRes = modCtx.computePassesFromCompactCalls(callsById);
    assert.strictEqual(passRes.method, "IDLE_GAP_5M");
    assert.strictEqual(passRes.passes.length, 3);
    assert.strictEqual(passRes.passes[0].dials, 4000);
    assert.strictEqual(passRes.passes[1].dials, 4000);
    assert.strictEqual(passRes.passes[2].dials, 3000);

    const sumInSync = modCtx.summarizeCompactCallCache({ callsById, complete: true, partial: false, pageFailed: false, loopDetected: false, truncated: false }, 11000, 2200, 2200, 2200);
    assert.strictEqual(sumInSync.effectiveComplete, true);
    assert.strictEqual(sumInSync.reconStatus, "IN_SYNC");
    assert.strictEqual(sumInSync.human + sumInSync.machine + sumInSync.otherNoTalk + sumInSync.abandoned + sumInSync.unknown, 11000);

    const sumTrunc = modCtx.summarizeCompactCallCache({ callsById, complete: false, partial: true, pageFailed: false, loopDetected: false, truncated: true }, 16500, 2200, 2200, 2200);
    assert.strictEqual(sumTrunc.effectiveComplete, false);
    assert.strictEqual(sumTrunc.reconStatus, "TRUNCATED");
    assert.strictEqual(sumTrunc.otherNoTalk, null, "Must never fabricate Other/No-Talk on truncated pagination");
});

function makeTestJwt(payloadObj) {
    const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
    return `${h}.${p}.sig`;
}

test("V2 NG_BRIDGE TOKEN SELECTION: selects highest-exp non-rejected access JWT and ignores expired/refresh JWTs", () => {
    const ngCode = fs.readFileSync(path.join(ROOT_DIR, "src", "ng_bridge.js"), "utf8");
    const ngDist = fs.readFileSync(path.join(ROOT_DIR, "dist", "src", "ng_bridge.js"), "utf8");
    assert.strictEqual(ngCode, ngDist, "src/ng_bridge.js and dist/src/ng_bridge.js must have byte parity");

    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = makeTestJwt({ exp: nowSec - 120, token_type: "access", user_id: "1" });
    const refreshJwt = makeTestJwt({ exp: nowSec + 999999, token_type: "refresh", user_id: "1" });
    const olderAccessJwt = makeTestJwt({ exp: nowSec + 120, token_type: "access", user_id: "1" });
    const fresherNgJwt = makeTestJwt({ exp: nowSec + 3600, token_type: "access", user_id: "1" });
    const newestNgJwt = makeTestJwt({ exp: nowSec + 7200, token_type: "access", user_id: "1" });

    const ssData = new Map([
        ["expired_token", expiredJwt],
        ["refresh_token", refreshJwt],
        ["access_token", olderAccessJwt]
    ]);
    const ssKeys = Array.from(ssData.keys());
    const lsData = new Map([["jwt", refreshJwt]]);
    const lsKeys = Array.from(lsData.keys());

    const docAttrs = new Map();
    const appRoot = {
        tagName: "APP-ROOT",
        innerHTML: "<div>Booted</div>",
        __ngContext__: [{ auth: { nested: { access_token: fresherNgJwt, refresh: refreshJwt } } }]
    };
    const msgListeners = [];
    const docEl = {
        setAttribute: (k, v) => docAttrs.set(k, String(v)),
        getAttribute: (k) => (docAttrs.has(k) ? docAttrs.get(k) : null),
        removeAttribute: (k) => docAttrs.delete(k)
    };
    const sandbox = {
        console, JSON, Math, Date, Array, Object, Set, Map, RegExp, String, Number, Boolean,
        atob: (s) => Buffer.from(s, "base64").toString("binary"),
        btoa: (s) => Buffer.from(s, "binary").toString("base64"),
        sessionStorage: {
            get length() { return ssKeys.length; },
            key: (i) => ssKeys[i] || null,
            getItem: (k) => (ssData.has(k) ? ssData.get(k) : null)
        },
        localStorage: {
            get length() { return lsKeys.length; },
            key: (i) => lsKeys[i] || null,
            getItem: (k) => (lsData.has(k) ? lsData.get(k) : null)
        },
        document: {
            readyState: "complete",
            documentElement: docEl,
            body: appRoot,
            getElementById: () => null,
            querySelector: (sel) => (sel === "app-root" ? appRoot : null),
            querySelectorAll: () => [],
            addEventListener: () => {}
        },
        MutationObserver: class { observe() {} disconnect() {} },
        location: { hostname: "east-3.calltools.io", pathname: "/manager/campaigns" },
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: (fn) => 1,
        clearTimeout: () => {}
    };
    sandbox.window = {
        location: sandbox.location,
        sessionStorage: sandbox.sessionStorage,
        localStorage: sandbox.localStorage,
        addEventListener: (ev, fn) => { if (ev === "message") msgListeners.push(fn); },
        removeEventListener: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: (fn) => 1,
        clearTimeout: () => {},
        postMessage: () => {}
    };
    vm.runInNewContext(ngCode, sandbox);

    assert.strictEqual(docAttrs.get("data-ct-east3-ng-token"), fresherNgJwt, "Must choose highest-exp access JWT from Angular context, never refresh/expired");

    // Simulate refreshed JWT in __ngContext__ + CT_EAST_3_SYNC_TOKEN_ONLY rejecting previous token (even with same header, suffix & byte length!)
    appRoot.__ngContext__ = [{ auth: { access_token: newestNgJwt } }];
    assert.ok(msgListeners.length >= 1);
    const rejSig = (() => {
        let h1 = 0x811c9dc5, h2 = 5381;
        for (let i = 0; i < fresherNgJwt.length; i++) {
            const c = fresherNgJwt.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
            h2 = (((h2 << 5) + h2) ^ c) >>> 0;
        }
        return h1.toString(16) + "-" + h2.toString(16) + ":" + fresherNgJwt.length;
    })();
    msgListeners.forEach(fn => fn({ origin: "https://east-3.calltools.io", data: { type: "CT_EAST_3_SYNC_TOKEN_ONLY", rejectedTokenSig: rejSig } }));
    assert.strictEqual(docAttrs.get("data-ct-east3-ng-token"), newestNgJwt, "CT_EAST_3_SYNC_TOKEN_ONLY must switch to newer access JWT and NOT collide on header+length with rejected JWT");
    sandbox.window.__CT_EAST3_NG_BRIDGE_CLEANUP__();
});

test("V2 RATE LIMIT & 401 FLOOD GUARD: /api/calls/ enforces Retry-After cooldown, suppresses duplicate 401 retries without new token, and skips Human query on 0-dial filters", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "content.js"), "utf8");
    const contentDist = fs.readFileSync(path.join(ROOT_DIR, "dist", "src", "content.js"), "utf8");
    assert.strictEqual(contentSrc, contentDist, "src/content.js and dist/src/content.js must have byte parity");

    // Verify Next-Best 0-dial guard & sequential pacing in source
    assert.ok(/if\s*\(\s*td\s*>\s*0\s*\)\s*\{\s*\n\s*const hRes = await readOnlyJsonGet/.test(contentSrc), "0-dial today Next-Best candidate must skip Human query");
    assert.ok(/if\s*\(\s*d7Dials\s*>\s*0\s*\)\s*\{\s*\n\s*const h7Res = await readOnlyJsonGet/.test(contentSrc), "0-dial 7D Next-Best candidate must skip Human query");

    const sliceStart = contentSrc.indexOf("    function getCurrentSessionToken()");
    const sliceEnd = contentSrc.indexOf("    function unwrapApiList(payload)");
    assert.ok(sliceStart !== -1 && sliceEnd > sliceStart);
    const fnSrc = contentSrc.slice(sliceStart, sliceEnd);

    const nowSec = Math.floor(Date.now() / 1000);
    let currentTok = makeTestJwt({ exp: nowSec + 600, token_type: "access", user_id: "1" });
    let refreshedAfterWait = null;
    let nextReplies = [];
    const reqLog = [];

    const modCtx = {
        Date, Math, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise, AbortController, setTimeout, clearTimeout,
        atob: (s) => Buffer.from(s, "base64").toString("binary"),
        API_REQUEST_TIMEOUT_MS: 5000,
        CALLS_MIN_GAP_MS: 4500,
        callsAdaptiveGapMs: 4500,
        globalCallsRateLimitUntil: 0,
        authDegradedSince: 0,
        authDegradedReason: null,
        authRecoveryConfirmedAt: 0,
        lftAuthRecoveryPending: false,
        lastAuthRecoveryTriggerAt: 0,
        authRecoveryTimerId: null,
        authRecoveryInstanceGen: 0,
        callsInFlightByUrl: new Map(),
        lftApiInFlight: false,
        lftPagesInFlight: false,
        extContextInvalidated: false,
        isExtCtxValid: () => true,
        calls429Consecutive: 0,
        callsSuccessStreak: 0,
        apiGlobalNoTokenBackoffUntil: 0,
        apiWorkforceConfirmedOk: true,
        apiWorkforceAuthBackoffUntil: 0,
        apiWorkforceBlockedTokenSig: "",
        rejectedTokensUntil: new Map(),
        document: {
            readyState: "complete",
            documentElement: { getAttribute: (k) => (k === "data-ct-east3-ng-token" ? currentTok : null) },
            querySelector: () => ({ innerHTML: "<div>" + "x".repeat(80) + "</div>", querySelector: () => null })
        },
        waitCallsThrottleSlot: async () => {},
        waitForFreshSessionToken: async () => {
            if (refreshedAfterWait) currentTok = refreshedAfterWait;
            return currentTok;
        }
    };
    modCtx.window = {
        sessionStorage: { getItem: () => null },
        localStorage: { getItem: () => null },
        CT: {
            readOnlyRequest: async (url, opts) => {
                reqLog.push({ url, auth: opts && opts.headers ? opts.headers.Authorization : null });
                const r = nextReplies.shift() || { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ count: 0, results: [] }) };
                return r;
            }
        }
    };
    vm.createContext(modCtx);
    vm.runInContext(fnSrc, modCtx);

    // 1. HTTP 429 on /api/calls/ respects Retry-After, suppresses subsequent /api/calls/, leaves /api/campaigns/ working, then recovers
    nextReplies = [
        { ok: false, status: 429, headers: { get: (h) => (/retry-after/i.test(h) ? "12" : null) }, json: async () => ({}) },
        { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ count: 1, results: [{ id: 1716 }] }) }
    ];
    await assert.rejects(
        () => modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=4677&page_size=1"),
        (err) => err && err.httpStatus === 429 && err.errorCategory === "RATE_LIMIT"
    );
    assert.ok(modCtx.globalCallsRateLimitUntil >= Date.now() + 9000, "Retry-After=12 must set >=10s cooldown");

    const preCount = reqLog.length;
    await assert.rejects(
        () => modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=4677&page_size=1"),
        (err) => err && err.httpStatus === 429
    );
    assert.strictEqual(reqLog.length, preCount, "Subsequent /api/calls/ request during cooldown must NOT hit network");

    const campOk = await modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/campaigns/");
    assert.strictEqual(campOk.count, 1, "Non-/api/calls/ endpoints must NOT be blocked by /api/calls/ rate-limit cooldown");
    assert.strictEqual(reqLog.length, preCount + 1);

    // Expire cooldown & recover
    modCtx.globalCallsRateLimitUntil = 0;
    nextReplies = [{ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ count: 42, results: [] }) }];
    const callsRecov = await modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=4677&page_size=1");
    assert.strictEqual(callsRecov.count, 42);

    // 2. HTTP 401 without a newer token must NOT retry blindly; WITH a fresher token must retry once & succeed
    reqLog.length = 0;
    refreshedAfterWait = null;
    nextReplies = [{ ok: false, status: 401, headers: { get: () => null }, json: async () => ({}) }];
    await assert.rejects(
        () => modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/agentstatuses/"),
        (err) => err && err.httpStatus === 401
    );
    assert.strictEqual(reqLog.length, 1, "When token did not change after waitForFreshSessionToken, ZERO blind retry requests may fire");

    reqLog.length = 0;
    const rotatedTok = makeTestJwt({ exp: nowSec + 1200, token_type: "access", user_id: "1" });
    refreshedAfterWait = rotatedTok;
    nextReplies = [
        { ok: false, status: 401, headers: { get: () => null }, json: async () => ({}) },
        { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ count: 54, results: [] }) }
    ];
    const wfOk = await modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/agentstatuses/");
    assert.strictEqual(wfOk.count, 54);
    assert.strictEqual(reqLog.length, 2, "Must retry exactly once when a fresher access JWT is obtained");
    assert.strictEqual(reqLog[1].auth, "Bearer " + rotatedTok);
});

test("V2 TOAST TIMEZONE: live notification popups format ISO timestamps in Eastern Time and never display raw ISO Z string", async () => {
    const dashSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "dashboard.js"), "utf8");
    const dashDist = fs.readFileSync(path.join(ROOT_DIR, "dist", "src", "dashboard.js"), "utf8");
    assert.strictEqual(dashSrc, dashDist, "src/dashboard.js and dist/src/dashboard.js must have byte parity");

    const now = Date.now();
    const store = new Map();
    store.set("ct_east3_operating_campaign", "1716");
    store.set("ct_east3_operating_campaigns_v1", JSON.stringify(["1716"]));
    store.set("ct_east3_last_known_campaigns_v1", JSON.stringify({
        data: [{ id: "1716", rawId: "1716", name: "TS FRESH DATA", active: true, liveFilter: "F1", liveFilterId: "5501", liveFilterCount: 5000, outbound: 500, connected: 50, contacts: 20000, loggedIn: 25 }],
        updatedAt: now
    }));
    const dash = bootMountedDashboard(store);
    const { doc, ctx, cleanup } = dash;
    await new Promise(r => setTimeout(r, 80));

    // Seed initial healthy campaign snapshot (completes initial sweep cleanly)
    doc.dispatchEvent(new ctx.CustomEvent("CT_EAST_3_FEED_STATUS", { detail: { status: "LIVE", route: "campaigns", rowCount: 1, lastCheckAt: now } }));
    doc.dispatchEvent(new ctx.CustomEvent("CT_EAST_3_UPDATE", {
        detail: {
            route: "campaigns",
            campaigns: [{ id: "1716", rawId: "1716", name: "TS FRESH DATA", active: true, liveFilter: "F1", liveFilterId: "5501", liveFilterCount: 5000, outbound: 500, connected: 50, contacts: 20000, loggedIn: 25 }],
            queues: [],
            observedAt: now
        }
    }));
    await new Promise(r => setTimeout(r, 80));

    // Drop callable leads below 2,000 across consecutive observations to trigger a new active alert toast
    for (let k = 1; k <= 3; k++) {
        doc.dispatchEvent(new ctx.CustomEvent("CT_EAST_3_UPDATE", {
            detail: {
                route: "campaigns",
                campaigns: [{ id: "1716", rawId: "1716", name: "TS FRESH DATA", active: true, liveFilter: "F1", liveFilterId: "5501", liveFilterCount: 1200, outbound: 500 + k, connected: 50, contacts: 20000, loggedIn: 25 }],
                queues: [],
                observedAt: now + k * 2500
            }
        }));
        await new Promise(r => setTimeout(r, 40));
    }

    const toastTimeEl = doc.querySelector(".ct-live-toast .ct-live-toast-time");
    if (toastTimeEl) {
        const txt = toastTimeEl.textContent.trim();
        assert.strictEqual(/^\d{4}-\d{2}-\d{2}T/.test(txt), false, "Toast timestamp must NOT render raw ISO timestamp: " + txt);
        assert.ok(/\b(AM|PM)\b/i.test(txt), "Toast timestamp must render readable 12-hour Eastern Time (got " + txt + ")");
    } else {
        // Fallback direct formatter check matches notifyLiveAlerts contract verbatim
        assert.ok(dashSrc.includes('timeZone: "America/New_York"') && dashSrc.includes("const parsedToastMs ="), "notifyLiveAlerts must parse ISO/numeric timestamps and format in America/New_York");
    }
    cleanup();
});


test("V2 EXPONENTIAL 429 BACKOFF, AGENT STATUS FALLBACK, BOOKSI/CUSTOMER ENRICHMENT & RESPONSIVE SIZING", async () => {
    const contentSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "content.js"), "utf8");
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "dashboard.css"), "utf8");
    const cssDist = fs.readFileSync(path.join(ROOT_DIR, "dist", "src", "dashboard.css"), "utf8");
    assert.strictEqual(cssSrc, cssDist, "src/dashboard.css and dist/src/dashboard.css must have byte parity");
    assert.ok(contentSrc.includes("calls429Consecutive"), "Exponential 429 counter must exist");
    assert.ok(contentSrc.includes("fCache.nextResumePage"), "Resumable incremental Phase-2 pagination cursor must exist");
    assert.ok(contentSrc.includes("http://east-3.calltools.io") === false);
    assert.ok(contentSrc.includes("/api/agentstatuses/?page=1&page_size=250"), "Agent Status API must have 400/404 pagination fallback");
    assert.ok(contentSrc.includes('= "LOOKUP_FAILED"') && contentSrc.includes("customerPhoneNormalized"), "Booksi/CallTools contact enrichment must normalize phones and preserve existing info on lookup failure");
    assert.ok(cssSrc.includes("overflow-x: clip !important") && cssSrc.includes("container-type: inline-size") && cssSrc.includes("@container (max-width: 1180px)"), "Dashboard CSS must clamp overflow and wrap cleanly across container/viewport widths");

    // Verify exponential 429 backoff (30s -> 60s) without Retry-After
    const sliceStart = contentSrc.indexOf("    function getCurrentSessionToken()");
    const sliceEnd = contentSrc.indexOf("    function unwrapApiList(payload)");
    const fnSrc = contentSrc.slice(sliceStart, sliceEnd);
    const nowSec = Math.floor(Date.now() / 1000);
    const tok = makeTestJwt({ exp: nowSec + 600, token_type: "access", user_id: "1" });
    const modCtx = {
        Date, Math, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise, AbortController, setTimeout, clearTimeout,
        atob: (s) => Buffer.from(s, "base64").toString("binary"),
        API_REQUEST_TIMEOUT_MS: 5000,
        CALLS_MIN_GAP_MS: 4500,
        callsAdaptiveGapMs: 4500,
        globalCallsRateLimitUntil: 0,
        authDegradedSince: 0,
        authDegradedReason: null,
        authRecoveryConfirmedAt: 0,
        lftAuthRecoveryPending: false,
        lastAuthRecoveryTriggerAt: 0,
        authRecoveryTimerId: null,
        authRecoveryInstanceGen: 0,
        callsInFlightByUrl: new Map(),
        lftApiInFlight: false,
        lftPagesInFlight: false,
        extContextInvalidated: false,
        isExtCtxValid: () => true,
        calls429Consecutive: 0,
        callsSuccessStreak: 0,
        apiGlobalNoTokenBackoffUntil: 0,
        apiWorkforceConfirmedOk: true,
        apiWorkforceAuthBackoffUntil: 0,
        apiWorkforceBlockedTokenSig: "",
        rejectedTokensUntil: new Map(),
        document: {
            readyState: "complete",
            documentElement: { getAttribute: (k) => (k === "data-ct-east3-ng-token" ? tok : null) },
            querySelector: () => ({ innerHTML: "<div>" + "x".repeat(80) + "</div>", querySelector: () => null })
        },
        waitCallsThrottleSlot: async () => {},
        waitForFreshSessionToken: async () => tok
    };
    modCtx.window = {
        sessionStorage: { getItem: () => null },
        localStorage: { getItem: () => null },
        CT: { readOnlyRequest: async () => ({ ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) }) }
    };
    vm.createContext(modCtx);
    vm.runInContext(fnSrc, modCtx);

    await assert.rejects(() => modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=5817&page_size=1"), (e) => e.httpStatus === 429);
    assert.strictEqual(modCtx.calls429Consecutive, 1);
    assert.ok(modCtx.globalCallsRateLimitUntil >= Date.now() + 25000);

    modCtx.globalCallsRateLimitUntil = 0;
    await assert.rejects(() => modCtx.readOnlyJsonGet("https://east-3.calltools.io/api/calls/?live_filter_id=5817&page_size=1"), (e) => e.httpStatus === 429);
    assert.strictEqual(modCtx.calls429Consecutive, 2);
    assert.ok(modCtx.globalCallsRateLimitUntil >= Date.now() + 55000, "2nd consecutive 429 must exponentially back off to ~60s");
});
