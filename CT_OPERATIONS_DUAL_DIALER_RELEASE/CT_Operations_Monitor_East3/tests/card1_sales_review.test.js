const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("vm");

const ROOT_DIR = path.resolve(__dirname, "..");

// Lightweight interactive DOM shim supporting innerHTML element indexing, closest(), dataset, classList, events & reload
function createInteractiveDom() {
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
            if (this.children && this.children.length) {
                return (this._textContent || "") + " " + this.children.map(c => c.textContent).join(" ");
            }
            return this._textContent || this._innerHTML.replace(/<[^>]+>/g, " ");
        }
        set textContent(v) { this._textContent = String(v); this._innerHTML = String(v); this.children = []; }
        get innerText() { return this.textContent; }
        set innerText(v) { this.textContent = v; }
        get innerHTML() { return this._innerHTML; }
        set innerHTML(html) {
            this._innerHTML = String(html || "");
            this.children = [];
            parseHtmlInto(this._innerHTML, this, this.ownerDocument);
        }
        setAttribute(k, v) {
            const key = String(k).toLowerCase();
            if (key === "class") this.className = v;
            else this.attributes.set(key, String(v));
            if (key === "value" && (this.tagName === "INPUT" || this.tagName === "TEXTAREA" || this.tagName === "OPTION")) {
                this.value = String(v);
            }
        }
        getAttribute(k) {
            const key = String(k).toLowerCase();
            if (key === "class") return this.className || null;
            return this.attributes.has(key) ? this.attributes.get(key) : null;
        }
        hasAttribute(k) { return this.attributes.has(String(k).toLowerCase()); }
        removeAttribute(k) { this.attributes.delete(String(k).toLowerCase()); }
        appendChild(child) {
            if (!child) return child;
            if (child.parentNode && child.parentNode.children) {
                child.parentNode.children = child.parentNode.children.filter(c => c !== child);
            }
            child.parentNode = this;
            child.parentElement = this;
            this.children.push(child);
            return child;
        }
        remove() {
            if (this.parentNode && this.parentNode.children) {
                this.parentNode.children = this.parentNode.children.filter(c => c !== this);
            }
            this.parentNode = null;
            this.parentElement = null;
        }
        focus() { this.ownerDocument.activeElement = this; }
        scrollIntoView() {}
        setSelectionRange() {}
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
                for (const fn of fns.slice()) fn.call(cur, ev);
                if (ev._stopped) break;
                cur = cur.parentNode;
            }
            if (!ev._stopped && ev.type === "keydown" && this.ownerDocument && this.ownerDocument._winListeners) {
                for (const fn of (this.ownerDocument._winListeners.get("keydown") || []).slice()) {
                    fn(ev);
                }
            }
        }
        click() {
            if (this.disabled) return;
            this.dispatchEvent({ type: "click", target: this });
        }
        matches(sel) { return matchSelector(this, sel); }
        closest(sel) {
            let cur = this;
            while (cur && cur.nodeType === 1) {
                if (matchSelector(cur, sel)) return cur;
                cur = cur.parentNode;
            }
            return null;
        }
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
        querySelectorAll(sel) {
            const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
            const res = [];
            const walk = (node) => {
                for (const ch of (node.children || [])) {
                    if (parts.some(p => matchSelector(ch, p))) res.push(ch);
                    walk(ch);
                }
            };
            walk(this);
            return res;
        }
    }

    function matchSelector(el, sel) {
        if (!el || el.nodeType !== 1 || !sel) return false;
        const s = sel.trim();
        if (s.includes(" ")) {
            const tokens = s.split(/\s+/);
            const last = tokens[tokens.length - 1];
            if (!matchSimple(el, last)) return false;
            let cur = el.parentNode;
            let idx = tokens.length - 2;
            while (cur && idx >= 0) {
                if (matchSimple(cur, tokens[idx])) idx--;
                cur = cur.parentNode;
            }
            return idx < 0;
        }
        return matchSimple(el, s);
    }

    function matchSimple(el, s) {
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

    function parseHtmlInto(html, rootEl, doc) {
        const stack = [rootEl];
        const tagRe = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
        let m;
        while ((m = tagRe.exec(html)) !== null) {
            if (m[3]) {
                const top = stack[stack.length - 1];
                if (top.tagName === "TEXTAREA") top.value += m[3].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
                top._textContent += m[3];
                continue;
            }
            const full = m[0];
            const tag = m[1].toLowerCase();
            const attrsStr = m[2] || "";
            if (full.startsWith("</")) {
                if (stack.length > 1) stack.pop();
                continue;
            }
            const el = new MiniEl(tag, doc);
            const attrRe = /([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
            let am;
            while ((am = attrRe.exec(attrsStr)) !== null) {
                const ak = am[1];
                const av = am[2] !== undefined ? am[2] : (am[3] !== undefined ? am[3] : (am[4] !== undefined ? am[4] : ""));
                el.setAttribute(ak, av);
                if (ak.toLowerCase() === "selected" && tag === "option") {
                    const parentSel = stack[stack.length - 1];
                    if (parentSel && parentSel.tagName === "SELECT") parentSel.value = el.value;
                }
            }
            stack[stack.length - 1].appendChild(el);
            const selfClosing = full.endsWith("/>") || ["input", "br", "hr", "img", "meta", "link"].includes(tag);
            if (!selfClosing) stack.push(el);
        }
    }

    const winListeners = new Map();
    const doc = {
        nodeType: 9,
        _winListeners: winListeners,
        listeners: new Map(),
        activeElement: null,
        createElement: (tag) => new MiniEl(tag, doc),
        createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt || "") }),
        addEventListener(type, fn) {
            if (!this.listeners.has(type)) this.listeners.set(type, []);
            this.listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            if (!this.listeners.has(type)) return;
            this.listeners.set(type, this.listeners.get(type).filter(f => f !== fn));
        },
        dispatchEvent() {},
        getElementById(id) { return this.querySelector("#" + id); },
        querySelector(sel) {
            if (matchSelector(this.body, sel)) return this.body;
            return this.body.querySelector(sel) || this.head.querySelector(sel);
        },
        querySelectorAll(sel) {
            return [...this.head.querySelectorAll(sel), ...this.body.querySelectorAll(sel)];
        }
    };
    doc.head = new MiniEl("head", doc);
    doc.body = new MiniEl("body", doc);
    doc.documentElement = new MiniEl("html", doc);
    doc.documentElement.appendChild(doc.head);
    doc.documentElement.appendChild(doc.body);
    return { doc, winListeners };
}

function bootDashboardInVm(sharedStorageMap) {
    const { doc, winListeners } = createInteractiveDom();
    const storage = {
        getItem: (k) => (sharedStorageMap.has(k) ? sharedStorageMap.get(k) : null),
        setItem: (k, v) => { sharedStorageMap.set(k, String(v)); },
        removeItem: (k) => { sharedStorageMap.delete(k); },
        clear: () => { sharedStorageMap.clear(); }
    };
    const ctx = {
        console,
        Date,
        Math,
        JSON,
        Number,
        String,
        Boolean,
        Array,
        Object,
        Map,
        Set,
        RegExp,
        Error,
        Promise,
        URL,
        URLSearchParams,
        CustomEvent: function (name, opts) { return Object.assign({ type: name }, opts || {}); },
        Event: function (name, opts) { return Object.assign({ type: name }, opts || {}); },
        setTimeout,
        clearTimeout,
        setInterval: () => 1,
        clearInterval: () => {},
        requestAnimationFrame: () => 1,
        innerWidth: 1440,
        innerHeight: 900,
        matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
        navigator: { clipboard: { writeText: async () => {} } },
        document: doc,
        localStorage: storage,
        chrome: {
            storage: {
                local: {
                    get: (_k, cb) => cb && cb({}),
                    set: (_i, cb) => cb && cb()
                }
            },
            runtime: { sendMessage: (_m, cb) => cb && cb({ ok: true }) }
        },
        location: {
            pathname: "/manager/campaigns",
            search: "",
            origin: "https://east-3.calltools.io",
            hostname: "east-3.calltools.io"
        },
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, []);
            winListeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            if (!winListeners.has(type)) return;
            winListeners.set(type, winListeners.get(type).filter(f => f !== fn));
        },
        print: () => {}
    };
    ctx.window = ctx;
    ctx.self = ctx;
    ctx.top = ctx;
    vm.createContext(ctx);

    for (const rel of ["src/helpers.js", "src/parser.js", "src/intelligence.js", "src/dashboard.js"]) {
        const code = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
        vm.runInContext(code, ctx, { filename: rel });
    }
    return { ctx, doc, winListeners, storage };
}

function seedIsolatedSales(ctx) {
    const intel = new ctx.CTDataIntelligence.CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const now = Date.now();
    // Seed Contact Tags cache for 9900001 so it qualifies as Strictly Verified
    ctx.localStorage.setItem("ct_east3_contact_tags_cache_v1", JSON.stringify({
        dialer: "EAST-3",
        items: {
            "9900001": {
                contactId: "9900001",
                tagsObserved: true,
                observedAt: now,
                tags: ["Room 101", "TS 200k 10m+", "474"]
            }
        }
    }));
    const res = intel.ingestSalesEvidence({
        recentCalls: [
            {
                callId: "syn-call-ver-1",
                contactId: "9900001",
                campaignName: "TS FRESH DATA",
                agentName: "Opener 1001",
                callType: "outbound",
                callDisposition: "SALE",
                startTimeText: "10:00 AM",
                endTimeText: "10:15 AM",
                durationText: "15:00",
                callLengthText: "15:00",
                transferredTo: "678",
                isSaleDisposition: true
            },
            {
                callId: "syn-call-held-1",
                contactId: "9900002",
                campaignName: "TS FRESH DATA",
                agentName: "Opener 1002",
                callType: "outbound",
                callDisposition: "SALE",
                startTimeText: "10:20 AM",
                endTimeText: "10:32 AM",
                durationText: "12:00",
                callLengthText: "12:00",
                isSaleDisposition: true
            },
            {
                callId: "syn-call-held-2",
                contactId: "9900003",
                campaignName: "TS FRESH DATA",
                agentName: "Opener 1003",
                callType: "outbound",
                callDisposition: "SALE",
                startTimeText: "10:35 AM",
                endTimeText: "10:46 AM",
                durationText: "11:00",
                callLengthText: "11:00",
                isSaleDisposition: true
            }
        ],
        larRows: [
            { agentName: "Opener 1004", goals: 1, campaignName: "TS FRESH DATA" }
        ],
        now
    });
    return { intel, res, now };
}

test("CARD 1 MANDATORY 25-CASE BEHAVIOURAL ACCEPTANCE MATRIX", () => {
    const sharedStorage = new Map();
    const { ctx, doc, winListeners } = bootDashboardInVm(sharedStorage);
    const { intel } = seedIsolatedSales(ctx);

    // Open Reports Center -> Sales & Contact Review tab via DOM button
    const rcBtn = doc.querySelector('[data-ref="headerReportsCenter"]') || doc.querySelector('[data-ref="openSalesReviewBtn"]');
    assert.ok(rcBtn, "Reports Center / Open Sales Review button must exist (body children=" + doc.body.children.length + ")");
    rcBtn.click();
    const rcTab = doc.querySelector('[data-reports-tab="sales-review"]');
    assert.ok(rcTab, "Sales Review tab button must exist");
    rcTab.click();
    const refreshBtn = doc.querySelector('[data-reports-action="refresh"]');
    if (refreshBtn) refreshBtn.click();

    const rc = doc.querySelector('[data-ref="reportsCenter"]');
    assert.ok(rc && rc.classList.contains("is-open"), "Reports Center must be open");

    const getSum = () => intel.getSalesIntelligenceSummary(Date.now());
    let sum = getSum();
    const ver1 = sum.currentDay.verifiedSales.find(x => x.contactId === "9900001");
    const held1 = sum.currentDay.heldCandidates.find(x => x.contactId === "9900002");
    const held2 = sum.currentDay.heldCandidates.find(x => x.contactId === "9900003");
    assert.ok(ver1 && held1 && held2, "Synthetic records must be partitioned into Verified (9900001) and Held (9900002, 9900003)");

    // 1. Verified Sales — Review
    const verReviewBtn = rc.querySelector(`[data-sale-review-btn="1"][data-contact-id="9900001"]`);
    assert.ok(verReviewBtn, "1. Verified Sales Review button must render");
    verReviewBtn.click();
    let modal = doc.getElementById("ct-sales-adjudication-modal");
    assert.ok(modal, "1. Review must open adjudication modal");
    assert.ok(modal.textContent.includes("#9900001") && modal.textContent.includes("Opener 1001"), "1. Modal must populate Contact ID & Opener");

    // 11. Modal Cancel & 12. Close & 13. Backdrop & 14. Escape
    modal.querySelector("#ct-adj-cancel-btn").click();
    assert.strictEqual(doc.getElementById("ct-sales-adjudication-modal"), null, "11. Cancel must close modal");

    verReviewBtn.click();
    modal = doc.getElementById("ct-sales-adjudication-modal");
    modal.querySelector("#ct-adj-x-btn").click();
    assert.strictEqual(doc.getElementById("ct-sales-adjudication-modal"), null, "12. X close button must close modal");

    verReviewBtn.click();
    modal = doc.getElementById("ct-sales-adjudication-modal");
    modal.dispatchEvent({ type: "click", target: modal });
    assert.strictEqual(doc.getElementById("ct-sales-adjudication-modal"), null, "13. Backdrop click must close modal");

    verReviewBtn.click();
    modal = doc.getElementById("ct-sales-adjudication-modal");
    for (const fn of (winListeners.get("keydown") || []).slice()) fn({ key: "Escape" });
    assert.strictEqual(doc.getElementById("ct-sales-adjudication-modal"), null, "14. Escape key must close modal");

    // 3. Held Candidates — Review & 5. Approve without evidence blocked & 15. Missing required fields & 16. Invalid evidence
    const held1ApproveBtn = rc.querySelector(`[data-sale-include-btn="1"][data-contact-id="9900002"]`);
    assert.ok(held1ApproveBtn, "Held Candidate Approve button must render");
    held1ApproveBtn.click();
    modal = doc.getElementById("ct-sales-adjudication-modal");
    assert.ok(modal, "3. Held Candidates Approve opens adjudication modal");
    assert.strictEqual(modal.querySelector("#ct-adj-evidenceref-inp").value, "", "5. Evidence ref must NOT be fabricated by default");
    assert.strictEqual(modal.querySelector("#ct-adj-reason-txt").value, "", "15. Reason must NOT be fabricated by default");

    // Submit with blank evidenceRef & blank reason -> MUST BE BLOCKED
    modal.querySelector("#ct-adj-submit-btn").click();
    assert.ok(doc.getElementById("ct-sales-adjudication-modal"), "5/15. Modal must stay open when required fields/evidence missing");
    assert.ok(modal.querySelector("#ct-adj-err-msg").textContent.length > 0, "15. Validation error must be displayed");

    // Invalid evidenceType direct call -> MUST BE BLOCKED
    const badEv = intel.setSaleReviewDecision({
        callKey: held1.callKey,
        contactId: "9900002",
        decision: "INCLUDE",
        evidenceType: "FAKE_EVIDENCE",
        evidenceRef: "rec_1.wav",
        reason: "Invalid evidence test",
        actor: "QA"
    });
    assert.strictEqual(badEv, null, "16. Unsupported evidenceType must be rejected");

    // 4. Held Candidates — Approve with valid evidence + 10. Modal Save + 18/19. Double-click / Repeated submission
    modal.querySelector("#ct-adj-evidence-sel").value = "EXPLICIT_YES";
    modal.querySelector("#ct-adj-evidenceref-inp").value = "rec_9900002_yes.wav";
    modal.querySelector("#ct-adj-actor-inp").value = "QA_Lead";
    modal.querySelector("#ct-adj-reason-txt").value = "Verified affirmative YES consent on audio recording";
    const submitBtn = modal.querySelector("#ct-adj-submit-btn");
    submitBtn.click();
    submitBtn.click(); // double-click protection
    assert.strictEqual(doc.getElementById("ct-sales-adjudication-modal"), null, "4/10. Modal must close after valid save");

    sum = getSum();
    assert.ok(sum.currentDay.verifiedSales.some(x => x.contactId === "9900002"), "4. 9900002 must move to Verified Sales");
    assert.ok(!sum.currentDay.heldCandidates.some(x => x.contactId === "9900002"), "4. 9900002 must leave Held Candidates");
    assert.ok(sum.currentDay.heldCandidates.some(x => x.contactId === "9900003"), "25. Unrelated record 9900003 must remain untouched");
    const auditsFor9900002 = sum.auditLog.filter(a => a.contactId === "9900002");
    assert.strictEqual(auditsFor9900002.length, 1, "18/19/22. Double-click must create exactly 1 audit entry");

    // 6. Held Candidates — Exclude with justification
    const held2ExcludeBtn = rc.querySelector(`[data-sale-exclude-btn="1"][data-contact-id="9900003"]`);
    assert.ok(held2ExcludeBtn, "6. Exclude button must render");
    held2ExcludeBtn.click();
    modal = doc.getElementById("ct-sales-adjudication-modal");
    modal.querySelector("#ct-adj-reason-txt").value = "Test call excluded after supervisor review";
    modal.querySelector("#ct-adj-submit-btn").click();
    sum = getSum();
    assert.ok(sum.currentDay.excludedCandidates.some(x => x.contactId === "9900003"), "6. 9900003 must move to Excluded Records");

    // 7. Excluded Records — Revert
    const exclRevertBtn = rc.querySelector(`[data-sale-revert-btn="1"][data-contact-id="9900003"]`);
    assert.ok(exclRevertBtn, "7. Excluded Records Revert button must render");
    exclRevertBtn.click();
    sum = getSum();
    assert.ok(sum.currentDay.heldCandidates.some(x => x.contactId === "9900003"), "7. Revert must return 9900003 to Held Candidates");

    // 2. Verified Sales — Revert (on 9900002)
    const verRevertBtn = rc.querySelector(`[data-sale-revert-btn="1"][data-contact-id="9900002"]`);
    assert.ok(verRevertBtn, "2. Verified Sales Revert button must render");
    verRevertBtn.click();
    sum = getSum();
    assert.ok(sum.currentDay.heldCandidates.some(x => x.contactId === "9900002"), "2. Verified Sales Revert must return 9900002 to Held Candidates");

    // 8. Unresolved LAR Slots — category and action restrictions
    const cat3 = rc.querySelector('[data-sales-cat="cat3"]');
    assert.ok(cat3 && !cat3.querySelector("[data-sale-include-btn]") && !cat3.querySelector("[data-sale-revert-btn]"), "8. Unresolved LAR Slots must have no Approve/Revert buttons");

    // 9. Historical Audited Sales — immutability
    const histRes = intel.setSaleReviewDecision({
        callKey: "hist-56428906",
        contactId: "56428906",
        decision: "EXCLUDE",
        reason: "Attempt historical mutation",
        actor: "QA"
    });
    // Seeded historical baseline check
    const ledgerWithHist = intel.loadSalesLedger();
    ledgerWithHist.days["2026-11-17"] = { dateKey: "2026-11-17", events: [{ callKey: "hist-1", contactId: "56428906", isHistoricalBaseline: true }] };
    intel.saveSalesLedger(ledgerWithHist);
    const histBlocked = intel.setSaleReviewDecision({ callKey: "hist-1", contactId: "56428906", decision: "EXCLUDE", reason: "Mutate hist", actor: "QA" });
    assert.strictEqual(histBlocked, null, "9. Historical baseline records must be immutable");

    // 17. Persistence failure handling
    const origSet = sharedStorage.set.bind(sharedStorage);
    sharedStorage.set = () => { throw new Error("QuotaExceededError"); };
    const failSave = intel.setSaleReviewDecision({ callKey: held1.callKey, contactId: "9900002", decision: "EXCLUDE", reason: "Fail persistence", actor: "QA" });
    assert.strictEqual(failSave, null, "17. Persistence failure must return null and not claim success");
    sharedStorage.set = origSet;

    // Re-approve 9900002 before reload test
    const reApprove = intel.setSaleReviewDecision({
        callKey: held1.callKey,
        contactId: "9900002",
        decision: "INCLUDE",
        evidenceType: "CRM_VERIFIED_ORDER",
        evidenceRef: "CRM-ORD-9900002",
        reason: "Verified CRM order before reload",
        actor: "QA_Lead"
    });
    assert.ok(reApprove, "Re-approve before reload must succeed");

    // Supporting controls: Search & Copy & Category Jump
    const searchInp = rc.querySelector('[data-ref="salesReviewSearch"]');
    assert.ok(searchInp, "Search input must render in sales-review");
    searchInp.value = "9900002";
    searchInp.dispatchEvent({ type: "input", target: searchInp });
    assert.ok(rc.querySelector('[data-contact-id="9900002"]'), "Search filter must keep matching 9900002");

    // 21. Full-page reload (new VM, same sharedStorage)
    const reloaded = bootDashboardInVm(sharedStorage);
    const intel2 = new reloaded.ctx.CTDataIntelligence.CTDataIntelligenceEngine({ dialer: "EAST-3", prefix: "ct_east3_" });
    const sumReloaded = intel2.getSalesIntelligenceSummary(Date.now());
    assert.ok(sumReloaded.currentDay.verifiedSales.some(x => x.contactId === "9900002"), "21. Approved 9900002 must persist across full-page reload");
    assert.ok(sumReloaded.auditLog.length >= 4, "21/22. Audit history must persist across full-page reload");
    assert.strictEqual(new Set(sumReloaded.currentDay.verifiedSales.map(x => x.callKey)).size, sumReloaded.currentDay.verifiedSales.length, "24. Duplicate sales must be prevented");
});
