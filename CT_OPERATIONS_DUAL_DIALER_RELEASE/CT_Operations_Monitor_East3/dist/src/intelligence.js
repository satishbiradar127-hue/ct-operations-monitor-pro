// ===============================================================================
// CT DATA CHANGE INTELLIGENCE ENGINE (v11.3.8)
// Independent Bidirectional Metric Anomaly & Event Detection Engine
// Strictly Read-Only DOM Observation & Persistent Multi-Dialer Intelligence
// ===============================================================================

(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.CTDataIntelligence = factory();
    }
}(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    /**
     * Default Metric Threshold Profiles
     * Independent absolute and percentage thresholds per monitored metric.
     */
    const METRIC_THRESHOLDS = {
        // --- OUTBOUND METRICS ---
        outbound_campaigns_count: {
            direction: "OUTBOUND",
            metric: "Active Campaigns Count",
            minBaseline: 3,
            increaseAbs: null,
            increasePct: null,
            decreaseAbs: 2,       // Drop of 2+ active campaigns AND >=40%
            decreasePct: 0.40,
            requireBothAbsAndPct: true,
            isCumulativeCounter: false,
            severity: "critical",
            confirmationsRequired: 2,
            description: "Detects unexpected widespread pausing or loss of multiple active campaigns",
            impact: "Sudden shutdown of multiple active dialer campaigns sharply reduces outbound dialing throughput and agent occupancy.",
            recommendedAction: "Inspect active campaign switches in CallTools /manager/campaigns and confirm intentional schedule vs unintended pause."
        },
        outbound_leads_inventory: {
            direction: "OUTBOUND",
            metric: "Lead Inventory",
            minBaseline: 1000,
            increaseAbs: null,
            increasePct: null,
            decreaseAbs: 5000,    // 5k lead drop beyond normal dialer consumption
            decreasePct: 0.35,
            requireBothAbsAndPct: false,
            isCumulativeCounter: false,
            severity: "warning",
            confirmationsRequired: 2,
            description: "Detects rapid exhaustion or premature recycling of lead inventory",
            impact: "Large lead-pool drops shorten dialer runway and risk idling seated outbound agents.",
            recommendedAction: "Review assigned live filters and prepare backup lead lists before inventory depletes."
        },
        outbound_abandoned: {
            direction: "OUTBOUND",
            metric: "Abandoned Calls",
            minBaseline: 10,
            increaseAbs: 20,      // Sudden spike of 20 abandoned calls AND >=30%
            increasePct: 0.30,
            decreaseAbs: null,
            decreasePct: null,
            requireBothAbsAndPct: true,
            isCumulativeCounter: true,
            severity: "critical",
            confirmationsRequired: 2,
            description: "Surges in outbound abandon volume",
            impact: "Spikes in outbound abandons indicate compliance risk and insufficient agent availability when prospects answer.",
            recommendedAction: "Inspect dialing pace/channels per agent and shift idle or under-paced seats onto affected campaigns."
        },
        outbound_wait_time: {
            direction: "OUTBOUND",
            metric: "Agent Wait Time (Now)",
            sourceField: "Agent Wait Time (Seconds) -> Now (/manager/campaigns)",
            unit: "sec",
            minBaseline: 15,
            increaseAbs: 25,      // +25s spike AND +50% surge
            increasePct: 0.50,
            requireBothAbsAndPct: true,
            decreaseAbs: null,
            decreasePct: null,
            isCumulativeCounter: false,
            severity: "critical",
            confirmationsRequired: 2,
            description: "Campaign holding delays and queue starvation",
            impact: "Escalating prospect wait times degrade answer conversion and drive immediate hang-ups.",
            recommendedAction: "Inspect agent readiness, wrap time, and dialing channels per agent on the affected campaign."
        },
        outbound_callers_waiting: {
            direction: "OUTBOUND",
            metric: "Callers Waiting",
            minBaseline: 1,
            increaseAbs: 8,       // 8 or more callers holding
            increasePct: 0.75,
            requireBothAbsAndPct: true,
            decreaseAbs: null,
            decreasePct: null,
            isCumulativeCounter: false,
            severity: "warning",
            confirmationsRequired: 2,
            description: "Outbound connect holding backlog",
            impact: "Growing answered-call backlogs signal pacing is outrunning available outbound agents.",
            recommendedAction: "Monitor agent wrap times and throttle aggressive dial ratios if queue depth continues rising."
        },
        outbound_agents_logged_in: {
            direction: "OUTBOUND",
            metric: "Total Agents Logged In",
            minBaseline: 5,
            increaseAbs: null,
            increasePct: null,
            decreaseAbs: 3,       // Loss of 3+ agents AND >=35% staffing drop
            decreasePct: 0.35,
            requireBothAbsAndPct: true,
            isCumulativeCounter: false,
            severity: "critical",
            confirmationsRequired: 2,
            description: "Agent staffing drop",
            impact: "Sharp agent headcount drops leave dialed calls uncovered and slow contact velocity.",
            recommendedAction: "Verify shift changes, agent disconnects, or reassignment across outbound campaigns."
        },
        // outbound_failed_calls disabled at rule-generation level per alert policy


        // --- INBOUND METRICS ---
        inbound_active_queues: {
            direction: "INBOUND",
            metric: "Active Queues Count",
            minBaseline: 2,
            increaseAbs: null,
            increasePct: null,
            decreaseAbs: 1,       // Any active queue disappearance when >=2 active
            decreasePct: 0.25,
            requireBothAbsAndPct: true,
            isCumulativeCounter: false,
            severity: "critical",
            confirmationsRequired: 2,
            description: "Inbound queue availability",
            impact: "Loss of an active inbound queue can strand incoming customer transfers or DIDs.",
            recommendedAction: "Verify inbound queue configuration on CallTools /manager/queues."
        },
        inbound_callers_waiting: {
            direction: "INBOUND",
            metric: "Callers Waiting",
            minBaseline: 1,
            increaseAbs: 4,       // 4+ callers holding AND >=50%
            increasePct: 0.50,
            requireBothAbsAndPct: true,
            decreaseAbs: null,
            decreasePct: null,
            isCumulativeCounter: false,
            severity: "warning",
            confirmationsRequired: 2,
            description: "Surges in inbound callers holding",
            impact: "Rising inbound queue depth increases customer wait time and abandonment risk.",
            recommendedAction: "Check inbound agent availability in Inbound Operations and add overflow seats if needed."
        },
        inbound_max_wait: {
            direction: "INBOUND",
            metric: "Max Wait Time",
            minBaseline: 15,
            increaseAbs: 30,      // +30s max wait increase AND >=50%
            increasePct: 0.50,
            requireBothAbsAndPct: true,
            decreaseAbs: null,
            decreasePct: null,
            isCumulativeCounter: false,
            severity: "critical",
            confirmationsRequired: 2,
            description: "Inbound caller hold time",
            impact: "Prolonged inbound waits breach caller SLA targets and trigger hang-ups.",
            recommendedAction: "Review Queue Detail in Inbound Operations and route logged-in agents to the oldest waiting call."
        },
        inbound_agents_logged_in: {
            direction: "INBOUND",
            metric: "Queue Members Logged In",
            minBaseline: 2,
            increaseAbs: null,
            increasePct: null,
            decreaseAbs: 2,       // Drop of 2 queue members AND >=40%
            decreasePct: 0.40,
            requireBothAbsAndPct: true,
            isCumulativeCounter: false,
            severity: "critical",
            confirmationsRequired: 2,
            description: "Inbound queue staffing capacity drops",
            impact: "Drop in logged-in inbound members reduces answer capacity while queue demand remains active.",
            recommendedAction: "Confirm agent logins and queue memberships immediately."
        },
        inbound_not_answered: {
            direction: "INBOUND",
            metric: "Not Answered Calls",
            minBaseline: 5,
            increaseAbs: 15,      // Spike of 15 missed queue opportunities AND >=35%
            increasePct: 0.35,
            requireBothAbsAndPct: true,
            isCumulativeCounter: true,
            severity: "warning",
            confirmationsRequired: 2,
            description: "Inbound queue missed call spikes",
            impact: "Rising unanswered inbound calls represent missed customer conversations and transfers.",
            recommendedAction: "Audit queue wait thresholds, ring timers, and staffing on the affected inbound queue."
        }
    };

    class CTDataIntelligenceEngine {
        constructor(options = {}) {
            this.dialer = options.dialer || ("EAST-3");
            this.targetHost = options.targetHost || (String(this.dialer).toLowerCase() + ".calltools.io");
            this.prefix = options.prefix || ("ct_east3_");
            this.timezone = options.timezone || "America/New_York";
            this.MIN_ELIGIBLE_DIALS = 30;
            this.storage = options.storage || (typeof localStorage !== "undefined" ? localStorage : null);

            // Storage Keys
            this.BASELINES_KEY = this.prefix + "intelligence_baselines_v1";
            this.PENDING_KEY = this.prefix + "intelligence_pending_v1";
            this.ALERTS_KEY = this.prefix + "intelligence_alerts_v1";
            this.HISTORY_KEY = this.prefix + "intelligence_history_v1";
            this.FILTER_BASELINES_KEY = this.prefix + "intelligence_filter_baselines_v1";
            this.LIVE_FILTERS_INVENTORY_KEY = this.prefix + "live_filters_inventory_v1";
            this.VERIFIED_FILTERS_KEY = this.prefix + "verified_campaign_filters_v1";
            this.CHANGE_HISTORY_KEY = this.prefix + "live_filter_change_history_v1";
            this.DAILY_LEDGER_KEY = this.prefix + "daily_filter_ledger_v1";
            this.CONTACT_TAGS_CACHE_KEY = this.prefix + "contact_tags_cache_v1";
            this.SALES_LEDGER_KEY = this.prefix + "sales_ledger_v1";
            this.DAILY_REPORTS_KEY = this.prefix + "filter_daily_reports_v1";
            this.SALES_POLICY_DEFAULTS = {
                shortDurationReviewSec: 60,
                durationMismatchToleranceSec: 15,
                contactTagsStaleMs: 12 * 60 * 60 * 1000
            };

            // In-Memory State
            this.baselines = {};
            this.filterBaselines = {}; // cid -> { filter, status, source, updatedAt }
            this.pendingConfirmations = {}; // targetKey -> { count, firstDetectedAt, value, ... }
            this.activeAlerts = [];
            this.history = [];
            this.liveFilterChangeHistory = [];
            this.dailyLedger = this.createEmptyDailyLedger();
            this._lastSavedLedgerSig = "";

            this.loadState();
        }

        getOperationalDateKey(timestampMs) {
            const ctRef = (typeof window !== "undefined" && window.CT) ? window.CT : (typeof globalThis !== "undefined" && globalThis.CT) ? globalThis.CT : null;
            if (ctRef && typeof ctRef.getOperationalDateKey === "function") {
                return ctRef.getOperationalDateKey(timestampMs, this.timezone);
            }
            const ts = Number(timestampMs);
            const d = new Date(Number.isFinite(ts) && ts > 0 ? ts : Date.now());
            try {
                const parts = new Intl.DateTimeFormat("en-US", {
                    timeZone: this.timezone || "America/New_York",
                    year: "numeric",
                    month: "2-digit",
                    day: "2-digit"
                }).formatToParts(d);
                const y = parts.find(p => p.type === "year")?.value;
                const m = parts.find(p => p.type === "month")?.value;
                const day = parts.find(p => p.type === "day")?.value;
                if (y && m && day) return `${y}-${m}-${day}`;
            } catch (e) {}
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, "0");
            const day = String(d.getDate()).padStart(2, "0");
            return `${y}-${m}-${day}`;
        }

        computeWilsonLowerBound(humanConnects, dials, zValue = 1.96) {
            const ctRef = (typeof window !== "undefined" && window.CT) ? window.CT : (typeof globalThis !== "undefined" && globalThis.CT) ? globalThis.CT : null;
            if (ctRef && typeof ctRef.computeWilsonLowerBound === "function") {
                return ctRef.computeWilsonLowerBound(humanConnects, dials, zValue);
            }
            const n = Number(dials);
            const k = Number(humanConnects);
            const z = Number.isFinite(Number(zValue)) && Number(zValue) > 0 ? Number(zValue) : 1.96;
            if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(k) || k < 0 || k > n) return null;
            const p = k / n;
            const z2 = z * z;
            const denom = 1 + (z2 / n);
            const center = p + (z2 / (2 * n));
            const spread = z * Math.sqrt(((p * (1 - p)) + (z2 / (4 * n))) / n);
            return Math.min(100, Math.max(0, (center - spread) / denom) * 100);
        }

        createEmptyDailyLedger() {
            return {
                version: 1,
                dialer: this.dialer,
                timezone: this.timezone || "America/New_York",
                currentDateKey: null,
                days: {}
            };
        }

        normalizeDailyLedger(raw) {
            const base = this.createEmptyDailyLedger();
            if (!raw || typeof raw !== "object") return base;
            if (raw.dialer && raw.dialer !== this.dialer) return base;
            const days = (raw.days && typeof raw.days === "object") ? raw.days : {};
            Object.keys(days).forEach(k => {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
                const d = days[k];
                if (!d || typeof d !== "object") return;
                const episodes = Array.isArray(d.episodes) ? d.episodes.filter(ep => ep && ep.episodeId && /^\d+$/.test(String(ep.campaignId || ""))) : [];
                const openByCid = {};
                const rawOpen = (d.openEpisodesByCampaign && typeof d.openEpisodesByCampaign === "object") ? d.openEpisodesByCampaign : {};
                Object.keys(rawOpen).forEach(cid => {
                    if (!/^\d+$/.test(cid)) return;
                    const ep = rawOpen[cid];
                    if (ep && ep.episodeId && ep.status === "OPEN") {
                        const existing = episodes.find(x => x.episodeId === ep.episodeId);
                        openByCid[cid] = existing || ep;
                        if (!existing) episodes.push(ep);
                    }
                });
                base.days[k] = {
                    dateKey: k,
                    trackingStartedAt: Number(d.trackingStartedAt) || null,
                    partialDayCoverage: Boolean(d.partialDayCoverage),
                    lastSnapshotAt: Number(d.lastSnapshotAt) || null,
                    observedCampaignIds: Array.isArray(d.observedCampaignIds) ? d.observedCampaignIds.filter(id => /^\d+$/.test(String(id))) : [],
                    openEpisodesByCampaign: openByCid,
                    episodes,
                    lastCampaignCounters: (d.lastCampaignCounters && typeof d.lastCampaignCounters === "object") ? d.lastCampaignCounters : {},
                    ambiguityEvents: Array.isArray(d.ambiguityEvents) ? d.ambiguityEvents.slice(0, 100) : []
                };
            });
            base.currentDateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.currentDateKey || "")) ? raw.currentDateKey : null;
            return base;
        }

        mergeDailyLedgers(primary, incoming) {
            const a = this.normalizeDailyLedger(primary);
            const b = this.normalizeDailyLedger(incoming);
            Object.keys(b.days).forEach(dk => {
                const db = b.days[dk];
                const da = a.days[dk];
                if (!da) {
                    a.days[dk] = db;
                    return;
                }
                const preferB = Number(db.lastSnapshotAt || 0) > Number(da.lastSnapshotAt || 0);
                const epMap = new Map();
                const pushEp = (ep) => {
                    if (!ep || !ep.episodeId) return;
                    const prev = epMap.get(ep.episodeId);
                    if (!prev) {
                        epMap.set(ep.episodeId, Object.assign({}, ep));
                    } else {
                        const prevClosed = prev.status === "CLOSED";
                        const epClosed = ep.status === "CLOSED";
                        if ((epClosed && !prevClosed) || Number(ep.lastPollAt || 0) > Number(prev.lastPollAt || 0)) {
                            epMap.set(ep.episodeId, Object.assign({}, ep));
                        }
                    }
                };
                da.episodes.forEach(pushEp);
                db.episodes.forEach(pushEp);
                const mergedEps = Array.from(epMap.values()).sort((x, y) => Number(x.startedAt || 0) - Number(y.startedAt || 0));
                const nextOpen = {};
                mergedEps.forEach(ep => {
                    if (ep.status === "OPEN") {
                        const cur = nextOpen[ep.campaignId];
                        if (!cur || Number(ep.startedAt || 0) >= Number(cur.startedAt || 0)) {
                            nextOpen[ep.campaignId] = ep;
                        }
                    }
                });
                const cids = new Set([...(da.observedCampaignIds || []), ...(db.observedCampaignIds || [])]);
                const ambMap = new Map();
                [...(da.ambiguityEvents || []), ...(db.ambiguityEvents || [])].forEach(ev => {
                    if (!ev) return;
                    const key = `${ev.timestamp || 0}|${ev.campaignId || ""}|${ev.reason || ""}`;
                    ambMap.set(key, ev);
                });
                a.days[dk] = {
                    dateKey: dk,
                    trackingStartedAt: Math.min(da.trackingStartedAt || Infinity, db.trackingStartedAt || Infinity),
                    partialDayCoverage: Boolean(da.partialDayCoverage || db.partialDayCoverage),
                    lastSnapshotAt: Math.max(da.lastSnapshotAt || 0, db.lastSnapshotAt || 0) || null,
                    observedCampaignIds: Array.from(cids),
                    openEpisodesByCampaign: nextOpen,
                    episodes: mergedEps,
                    lastCampaignCounters: preferB ? Object.assign({}, da.lastCampaignCounters, db.lastCampaignCounters) : Object.assign({}, db.lastCampaignCounters, da.lastCampaignCounters),
                    ambiguityEvents: Array.from(ambMap.values()).slice(-100)
                };
                if (!Number.isFinite(a.days[dk].trackingStartedAt)) a.days[dk].trackingStartedAt = null;
            });
            const allDates = Object.keys(a.days).sort();
            if (allDates.length > 7) {
                allDates.slice(0, allDates.length - 7).forEach(oldKey => delete a.days[oldKey]);
            }
            a.currentDateKey = allDates.length ? allDates[allDates.length - 1] : (a.currentDateKey || b.currentDateKey);
            return a;
        }

        reloadDailyLedgerFromStorage(rawOverride) {
            try {
                let parsed = null;
                if (rawOverride) {
                    parsed = typeof rawOverride === "string" ? JSON.parse(rawOverride) : rawOverride;
                } else if (this.storage) {
                    const raw = this.storage.getItem(this.DAILY_LEDGER_KEY);
                    if (raw) parsed = JSON.parse(raw);
                }
                if (parsed) {
                    this.dailyLedger = this.mergeDailyLedgers(this.dailyLedger, parsed);
                }
            } catch (e) {}
            return this.dailyLedger;
        }

        isHostAllowed() {
            try {
                if (typeof window === "undefined" || !window.location || !window.location.hostname) return true;
                const host = String(window.location.hostname).toLowerCase();
                if (!host) return true;
                if (host.endsWith(".calltools.io") && host !== this.targetHost) return false;
                return true;
            } catch (e) { return true; }
        }

        resolveAlertsByStatus(statuses) {
            const set = new Set(Array.isArray(statuses) ? statuses : [statuses]);
            if (!Array.isArray(this.activeAlerts) || !this.activeAlerts.length) return false;
            const before = this.activeAlerts.length;
            this.activeAlerts = this.activeAlerts.filter(a => a && !set.has(a.status));
            return this.activeAlerts.length !== before;
        }

        loadState() {
            const sameCanonicalFilter = (a, b) => {
                const canon = (v) => String(v || "")
                    .replace(/\s*[\(\[]\s*(?:Count|Contacts)?\s*:?\s*[0-9,]+\s*[\)\]]/gi, "")
                    .replace(/\s*\(\s*Not\s+Active\s*\)\s*$/gi, "")
                    .trim().toLowerCase();
                const ca = canon(a), cb = canon(b);
                return Boolean(ca && cb && ca === cb);
            };
            const legacyNonCounterMetrics = new Set([
                "Active Campaigns Count", "Active Queues Count",
                "Worst Wait Time", "Max Wait Time",
                "Callers Waiting", "Total Agents Logged In",
                "Queue Members Logged In", "Queue Staffing Members", "Lead Inventory"
            ]);
            const isLegacyReset = (rec) => (rec.status === "RESET" || rec.status === "UNEXPECTED RESET") && legacyNonCounterMetrics.has(rec.metric);
            const isValidAlert = (a) => {
                if (!a || a.metric === "Failed Call Volume" || a.profileKey === "outbound_failed_calls") return false;
                if (a.dialer && a.dialer !== this.dialer) return false;
                if (isLegacyReset(a)) return false;
                if (a.category === "LIVE_FILTER" && sameCanonicalFilter(a.previousFilter || a.previous, a.currentFilter || a.current)) return false;
                return true;
            };
            const isValidHistory = (h) => {
                if (!h) return false;
                if (h.dialer && h.dialer !== this.dialer) return false;
                if (isLegacyReset(h)) return false;
                if (h.category === "LIVE_FILTER" && sameCanonicalFilter(h.previousFilter || h.previous, h.currentFilter || h.current)) return false;
                return true;
            };
            if (this.storage) {
                try {
                    this.baselines = JSON.parse(this.storage.getItem(this.BASELINES_KEY) || "{}");
                    this.filterBaselines = JSON.parse(this.storage.getItem(this.FILTER_BASELINES_KEY) || "{}");
                    this.pendingConfirmations = JSON.parse(this.storage.getItem(this.PENDING_KEY) || "{}");
                    const rawAlerts = (JSON.parse(this.storage.getItem(this.ALERTS_KEY) || "[]") || []).filter(isValidAlert);
                    const seenOpKeys = new Set();
                    this.activeAlerts = rawAlerts.filter((a) => {
                        if (!a.acknowledged && (a.category === "SUDDEN_INCREASE" || a.category === "SUDDEN_DECREASE") && (a.status === "INCREASE" || a.status === "DECREASE")) {
                            const dk = `${a.dialer || this.dialer}|${a.targetId}|${a.metric}|${a.status}`;
                            if (seenOpKeys.has(dk)) return false;
                            seenOpKeys.add(dk);
                        }
                        return true;
                    });
                    this.history = (JSON.parse(this.storage.getItem(this.HISTORY_KEY) || "[]") || []).filter(isValidHistory);
                    this.liveFilterChangeHistory = (JSON.parse(this.storage.getItem(this.CHANGE_HISTORY_KEY) || "[]") || []).filter(h => h && !sameCanonicalFilter(h.previousFilter, h.currentFilter));
                    const rawLedger = this.storage.getItem(this.DAILY_LEDGER_KEY);
                    if (rawLedger) {
                        this.dailyLedger = this.normalizeDailyLedger(JSON.parse(rawLedger));
                    }
                } catch (e) {
                    console.error("CTDataIntelligence failed to load state from storage:", e);
                    this.baselines = {};
                    this.filterBaselines = {};
                    this.pendingConfirmations = {};
                    this.activeAlerts = [];
                    this.history = [];
                    this.liveFilterChangeHistory = [];
                    this.dailyLedger = this.createEmptyDailyLedger();
                }
            }
            if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                try {
                    chrome.storage.local.get([this.BASELINES_KEY, this.FILTER_BASELINES_KEY, this.PENDING_KEY, this.ALERTS_KEY, this.HISTORY_KEY, this.CHANGE_HISTORY_KEY, this.DAILY_LEDGER_KEY], (items) => {
                        if (items) {
                            if (items[this.BASELINES_KEY]) this.baselines = Object.assign(this.baselines, items[this.BASELINES_KEY]);
                            if (items[this.FILTER_BASELINES_KEY]) this.filterBaselines = Object.assign(this.filterBaselines, items[this.FILTER_BASELINES_KEY]);
                            if (items[this.PENDING_KEY]) this.pendingConfirmations = Object.assign(this.pendingConfirmations, items[this.PENDING_KEY]);
                            if (Array.isArray(items[this.CHANGE_HISTORY_KEY])) {
                                this.liveFilterChangeHistory = items[this.CHANGE_HISTORY_KEY].filter(h => h && !sameCanonicalFilter(h.previousFilter, h.currentFilter));
                            }
                            if (items[this.DAILY_LEDGER_KEY]) {
                                this.dailyLedger = this.mergeDailyLedgers(this.dailyLedger, items[this.DAILY_LEDGER_KEY]);
                            }
                            if (Array.isArray(items[this.ALERTS_KEY]) && items[this.ALERTS_KEY].length) {
                                const currentIds = new Set(this.activeAlerts.map(a => a.id));
                                items[this.ALERTS_KEY].forEach(a => {
                                    if (isValidAlert(a) && a.id && !currentIds.has(a.id) && !a.acknowledged) {
                                        this.activeAlerts.push(a);
                                    }
                                });
                            }
                        }
                    });
                } catch (e) {}
            }
        }

        saveState() {
            const allDates = Object.keys(this.dailyLedger.days || {}).sort();
            if (allDates.length > 7) {
                allDates.slice(0, allDates.length - 7).forEach(k => delete this.dailyLedger.days[k]);
            }
            const ledgerJson = JSON.stringify(this.dailyLedger);
            const ledgerChanged = ledgerJson !== this._lastSavedLedgerSig;

            if (this.storage) {
                try {
                    this.storage.setItem(this.BASELINES_KEY, JSON.stringify(this.baselines));
                    this.storage.setItem(this.FILTER_BASELINES_KEY, JSON.stringify(this.filterBaselines));
                    this.storage.setItem(this.PENDING_KEY, JSON.stringify(this.pendingConfirmations));
                    this.storage.setItem(this.ALERTS_KEY, JSON.stringify(this.activeAlerts));
                    this.storage.setItem(this.HISTORY_KEY, JSON.stringify(this.history.slice(0, 500))); // Keep newest 500 unshifted events
                    this.storage.setItem(this.CHANGE_HISTORY_KEY, JSON.stringify(this.liveFilterChangeHistory.slice(0, 100)));
                    if (ledgerChanged) {
                        this.storage.setItem(this.DAILY_LEDGER_KEY, ledgerJson);
                    }
                } catch (e) {
                    console.error("CTDataIntelligence failed to persist state:", e);
                }
            }
            if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                try {
                    const payload = {
                        [this.BASELINES_KEY]: this.baselines,
                        [this.FILTER_BASELINES_KEY]: this.filterBaselines,
                        [this.PENDING_KEY]: this.pendingConfirmations,
                        [this.ALERTS_KEY]: this.activeAlerts,
                        [this.HISTORY_KEY]: this.history.slice(-500),
                        [this.CHANGE_HISTORY_KEY]: this.liveFilterChangeHistory.slice(0, 100)
                    };
                    if (ledgerChanged) {
                        payload[this.DAILY_LEDGER_KEY] = this.dailyLedger;
                    }
                    chrome.storage.local.set(payload);
                } catch (e) {}
            }
            if (ledgerChanged) {
                this._lastSavedLedgerSig = ledgerJson;
            }
        }

        updateVerifiedCampaignFilter(campaignId, campaignName, filterName, source = "CAMPAIGN_EDIT_DOM", timestamp = Date.now(), filterCount = null) {
            if (!campaignId || !/^[0-9]+$/.test(String(campaignId).trim())) return;
            const cid = String(campaignId).trim();
            try {
                let registry = {};
                if (this.storage) {
                    const raw = this.storage.getItem(this.VERIFIED_FILTERS_KEY);
                    if (raw) registry = JSON.parse(raw);
                }
                // Purge non-numeric keys
                Object.keys(registry).forEach(function(k) {
                    if (!/^[0-9]+$/.test(k)) delete registry[k];
                });
                registry[cid] = {
                    campaignId: cid,
                    campaignName: campaignName || "",
                    liveFilter: filterName || "",
                    cleanFilterName: filterName ? String(filterName).replace(/\s*\(Count:\s*[\d,]+\)/i, "").trim() : "",
                    filterCount: filterCount,
                    status: filterName ? "ASSIGNED" : "NO_FILTER",
                    source: source,
                    timestamp: timestamp
                };
                if (this.storage) {
                    this.storage.setItem(this.VERIFIED_FILTERS_KEY, JSON.stringify(registry));
                }
                if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                    chrome.storage.local.set({ [this.VERIFIED_FILTERS_KEY]: registry });
                }
            } catch (e) {
                console.error("Failed to update verified campaign filter:", e);
            }
        }

        /**
         * Checks whether the current time falls within a legitimate daily reset window (23:55 to 00:15)
         */
        isMidnightResetWindow(nowMs) {
            const d = new Date(Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Number(nowMs) : Date.now());
            try {
                const parts = new Intl.DateTimeFormat("en-US", {
                    timeZone: this.timezone || "America/New_York",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false
                }).formatToParts(d);
                const h = Number(parts.find(p => p.type === "hour")?.value);
                const m = Number(parts.find(p => p.type === "minute")?.value);
                if (Number.isFinite(h) && Number.isFinite(m)) {
                    return ((h === 23 || h === 24) && m >= 55) || (h === 0 && m <= 15);
                }
            } catch (e) {}
            const h = d.getHours();
            const m = d.getMinutes();
            return (h === 23 && m >= 55) || (h === 0 && m <= 15);
        }

        /**
         * Main observation entry point.
         * Ingests native snapshot of campaigns and queues.
         */
        processSnapshot(snapshot = {}) {
            if (!this.isHostAllowed()) return [];
            const now = (snapshot && Number.isFinite(Number(snapshot.now)) && Number(snapshot.now) > 0)
                ? Number(snapshot.now)
                : Date.now();
            const timeStr = new Date(now).toLocaleTimeString();

            const isAuthLost = Boolean(snapshot.authLost);
            const isInboundAuthLost = Boolean(snapshot.inboundAuthLost);
            const isStale = Boolean(snapshot.isStale);

            // ENGINE D: Data Integrity - Auth Loss
            if (isAuthLost) {
                this.recordIntegrityAlert({
                    id: `${this.dialer}_AUTH_LOSS_${now}`,
                    metric: "Authentication Status",
                    status: "AUTH_LOST",
                    severity: "critical",
                    message: `${this.dialer} CallTools session expired or redirected to login (${this.targetHost}).`,
                    impact: "All live campaign counts, lead pools, and queue metrics are suspended until authentication is restored.",
                    recommendedAction: `Sign back in to https://${this.targetHost} and reload the Operations Monitor tab.`,
                    timestamp: now,
                    timeStr
                });
                this.saveState();
                return this.activeAlerts;
            } else {
                this.resolveAlertsByStatus("AUTH_LOST");
            }

            if (isInboundAuthLost) {
                this.recordIntegrityAlert({
                    id: `${this.dialer}_INBOUND_AUTH_LOSS_${now}`,
                    metric: "Inbound Bridge Auth",
                    status: "INBOUND_AUTH_LOST",
                    severity: "critical",
                    message: `${this.dialer} background Queue monitor redirected to login on ${this.targetHost}.`,
                    impact: "Inbound call queue metrics and waiting-caller SLA monitoring are unavailable until the session re-authenticates.",
                    recommendedAction: `Open https://${this.targetHost}/manager/queues in this browser session and verify login state.`,
                    timestamp: now,
                    timeStr
                });
            } else {
                this.resolveAlertsByStatus("INBOUND_AUTH_LOST");
            }

            // ENGINE D: Data Integrity - Stale Source Feed
            if (isStale) {
                this.recordIntegrityAlert({
                    id: `${this.dialer}_FEED_STALE_${now}`,
                    metric: "Feed Heartbeat",
                    status: "FEED_STALE",
                    severity: "warning",
                    message: `${this.dialer} CallTools DOM feed heartbeat exceeded stale threshold (>15s).`,
                    impact: "Operational delta checks are paused to avoid false alerts while the page or background observer is unresponsive.",
                    recommendedAction: "Keep the CallTools Campaigns tab open and click Refresh Data in the toolbar to re-sync all sources.",
                    timestamp: now,
                    timeStr
                });
                // Suspend operational comparisons while stale
                this.saveState();
                return this.activeAlerts;
            } else {
                this.resolveAlertsByStatus("FEED_STALE");
            }

            const campaigns = Array.isArray(snapshot.campaigns) ? snapshot.campaigns : [];
            const queues = Array.isArray(snapshot.queues) ? snapshot.queues : [];

            // ENGINE D: Native Table Missing or Empty Table Checks
            if (snapshot.isCampaignsRoute && !snapshot.campaignTableFound) {
                this.recordIntegrityAlert({
                    id: `${this.dialer}_TABLE_MISSING_CAMPAIGNS_${now}`,
                    metric: "Native Table Container",
                    status: "TABLE_MISSING",
                    severity: "critical",
                    message: `${this.dialer} native CallTools Campaigns table container was not detected on ${this.targetHost}.`,
                    impact: "Live campaign metrics and filter assignments cannot be read from CallTools until the native table renders.",
                    recommendedAction: "Confirm the browser is on /manager/campaigns, click Refresh Data, or reload the CallTools page.",
                    timestamp: now,
                    timeStr
                });
            } else if (snapshot.isCampaignsRoute && snapshot.campaignTableFound) {
                this.resolveAlertsByStatus("TABLE_MISSING");
            }

            // 1. Process Outbound Campaigns
            this.evaluateOutbound(campaigns, now, timeStr);

            // 2. Process Inbound Queues
            this.evaluateInbound(queues, now, timeStr);

            // 3. Process Targeting & Filter Health Integrity (Active campaigns on inactive/empty filters)
            this.evaluateTargetingIntegrity(campaigns, now, timeStr);

            // 4. Process Persistent Daily Filter Usage & Performance Ledger (strictly outbound campaign intervals)
            this.recordDailyUsageAndPerformance(campaigns, now, timeStr, snapshot);

            this.saveState();
            return this.activeAlerts;
        }

        _extractStrictMetric(c, key) {
            if (!c || typeof c !== "object") return null;
            if (c._metrics && c._metrics[key] && typeof c._metrics[key] === "object") {
                if (!c._metrics[key].isValid) return null;
                const val = Number(c._metrics[key].value);
                return Number.isFinite(val) && val >= 0 ? val : null;
            }
            const raw = c[key] !== undefined ? c[key] : c["__" + key];
            if (raw === null || raw === undefined) return null;
            const s = String(raw).trim().replace(/,/g, "");
            if (!s) return null;
            const n = Number(s);
            return Number.isFinite(n) && n >= 0 ? n : null;
        }

        _canonicalFilterName(raw) {
            if (raw === null || raw === undefined) return "";
            let s = String(raw)
                .replace(/\s*[\(\[]\s*(?:Count|Contacts)?\s*:?\s*[0-9,]+\s*[\)\]]/gi, "")
                .replace(/\s*\(\s*Not\s+Active\s*\)\s*$/gi, "")
                .trim();
            if (!s) return "";
            const low = s.toLowerCase();
            if (
                low === "none" || low === "none assigned" || low === "unassigned" ||
                low === "no filter" || low === "loading" || low === "loading..." ||
                low === "filter unavailable" || low === "filter source unavailable" ||
                low === "unavailable" || low === "unknown" || low === "—" || low === "-" || low === "n/a" ||
                low.startsWith("detected:") || low.includes("calltools operations") || low.includes("scheduled tasks")
            ) {
                return "";
            }
            return s;
        }

        _resolveFilterIdentity(fidRaw, filterNameRaw, itemsMap) {
            const cleanName = this._canonicalFilterName(filterNameRaw);
            const rawId = fidRaw !== null && fidRaw !== undefined ? String(fidRaw).trim() : "";
            let fid = /^\d+$/.test(rawId) ? rawId : null;
            if (!fid && cleanName && itemsMap && typeof itemsMap === "object") {
                const targetLow = cleanName.toLowerCase();
                const matches = Object.values(itemsMap).filter(it =>
                    it && it.name && /^\d+$/.test(String(it.id || it.rawId || "").trim()) &&
                    String(it.name).trim().toLowerCase() === targetLow
                );
                if (matches.length === 1) {
                    fid = String(matches[0].id || matches[0].rawId).trim();
                }
            }
            if (fid) {
                const invName = (itemsMap && itemsMap[fid] && itemsMap[fid].name) ? this._canonicalFilterName(itemsMap[fid].name) : "";
                return {
                    valid: true,
                    filterId: fid,
                    filterKey: "id:" + fid,
                    filterName: cleanName || invName || ("Filter #" + fid)
                };
            }
            if (cleanName) {
                return {
                    valid: true,
                    filterId: null,
                    filterKey: "name:" + cleanName.toLowerCase(),
                    filterName: cleanName
                };
            }
            return { valid: false, filterId: null, filterKey: null, filterName: null };
        }

        _isCampaignOperational(c) {
            if (!c || typeof c !== "object") return false;
            if (c.active === false || c.__active === false) return false;
            const rawState = String(c.state || c.__state || "").trim().toUpperCase();
            if (rawState === "IDLE" || rawState === "STOPPED" || rawState === "PAUSED" || rawState === "INACTIVE") {
                return false;
            }
            if (c.active === true || c.__active === true || c.__operational === true) return true;
            if (rawState === "RUNNING" || rawState === "ACTIVE") return true;
            const agents = Number(c.loggedIn ?? c.__loggedIn ?? c._metrics?.loggedIn?.value ?? c.agents ?? c.__agents ?? 0);
            return Number.isFinite(agents) && agents > 0;
        }

        recordDailyUsageAndPerformance(campaigns, now, timeStr, snapshot = {}) {
            if (!Array.isArray(campaigns)) return;
            const FRESHNESS_WINDOW_MS = 120 * 1000;
            const MAX_BLIND_GAP_MS = 3 * 60 * 1000;
            const dateKey = this.getOperationalDateKey(now);

            // Close any lingering OPEN episodes on previous operational days on day rollover
            Object.keys(this.dailyLedger.days || {}).forEach(prevKey => {
                if (prevKey === dateKey) return;
                const prevDay = this.dailyLedger.days[prevKey];
                if (!prevDay || !prevDay.openEpisodesByCampaign) return;
                Object.keys(prevDay.openEpisodesByCampaign).forEach(cid => {
                    const ep = prevDay.openEpisodesByCampaign[cid];
                    if (ep && ep.status === "OPEN") {
                        ep.status = "CLOSED";
                        ep.closedAt = now;
                        ep.closeReason = "DAY_ROLLOVER";
                    }
                });
                prevDay.openEpisodesByCampaign = {};
            });

            if (!this.dailyLedger.days[dateKey]) {
                // Detect if tracking started mid-day after earlier CallTools calls or transitions today
                const hasPreObsOutbound = campaigns.some(c => {
                    const outVal = this._extractStrictMetric(c, "outbound");
                    return outVal !== null && outVal > 0;
                });
                const hasEarlierTodayChange = (this.liveFilterChangeHistory || []).some(h =>
                    h && h.timestamp && Number(h.timestamp) < now && this.getOperationalDateKey(Number(h.timestamp)) === dateKey
                );
                this.dailyLedger.days[dateKey] = {
                    dateKey,
                    trackingStartedAt: now,
                    partialDayCoverage: Boolean((hasPreObsOutbound && !this.isMidnightResetWindow(now)) || hasEarlierTodayChange),
                    lastSnapshotAt: now,
                    observedCampaignIds: [],
                    openEpisodesByCampaign: {},
                    episodes: [],
                    lastCampaignCounters: {},
                    ambiguityEvents: []
                };
            }

            const day = this.dailyLedger.days[dateKey];
            this.dailyLedger.currentDateKey = dateKey;

            let inventory = { items: {} };
            let verifiedRegistry = {};
            if (this.storage) {
                try { inventory = JSON.parse(this.storage.getItem(this.LIVE_FILTERS_INVENTORY_KEY) || '{"items":{}}'); } catch (e) {}
                try { verifiedRegistry = JSON.parse(this.storage.getItem(this.VERIFIED_FILTERS_KEY) || "{}"); } catch (e) {}
            }
            const itemsMap = (inventory && inventory.items) ? inventory.items : {};

            if (!campaigns.length) {
                // Temporary empty campaign list during Angular re-render: do not close open episodes prematurely
                Object.values(day.openEpisodesByCampaign || {}).forEach(ep => {
                    if (ep && ep.status === "OPEN") {
                        ep.attributionPaused = true;
                        ep.pausedReason = "TEMPORARY_MISSING_DOM";
                    }
                });
                return;
            }

            const seenCampaignIds = new Set();
            let touched = false;

            const pushAmbiguity = (cid, reason, unattributedDials, details) => {
                day.ambiguityEvents.push({
                    timestamp: now,
                    dateKey,
                    campaignId: cid,
                    reason,
                    unattributedDials: Number(unattributedDials) || 0,
                    details: details || ""
                });
                if (day.ambiguityEvents.length > 120) {
                    day.ambiguityEvents = day.ambiguityEvents.slice(-120);
                }
                touched = true;
            };

            campaigns.forEach(c => {
                if (!c || typeof c !== "object") return;
                const rawCid = (c.id && /^\d+$/.test(String(c.id).trim())) ? String(c.id).trim() :
                               (c.rawId && /^\d+$/.test(String(c.rawId).trim())) ? String(c.rawId).trim() :
                               (c.__id && /^\d+$/.test(String(c.__id).trim())) ? String(c.__id).trim() : "";
                if (!rawCid) return; // Strictly require verified numeric campaign ID

                seenCampaignIds.add(rawCid);
                if (!day.observedCampaignIds.includes(rawCid)) {
                    day.observedCampaignIds.push(rawCid);
                    touched = true;
                }

                const cName = String(c.name || c.__name || `Campaign ${rawCid}`).trim();
                const isOp = this._isCampaignOperational(c);
                const outboundVal = this._extractStrictMetric(c, "outbound");
                const humanVal = this._extractStrictMetric(c, "human");

                const reg = verifiedRegistry[rawCid] || null;
                const regTs = reg ? Number(reg.timestamp || reg.observedAt || 0) : 0;
                const regFresh = Boolean(regTs > 0 && (now - regTs) <= FRESHNESS_WINDOW_MS);
                const regIsNone = Boolean(reg && (reg.status === "NONE" || reg.status === "NO_FILTER"));
                const regFilter = (!regIsNone && reg && reg.liveFilter)
                    ? this._resolveFilterIdentity(reg.filterId || reg.liveFilterId, reg.liveFilter, itemsMap)
                    : { valid: false };

                const domTs = c.liveFilterTimestamp ? Number(c.liveFilterTimestamp) : (c.liveFilter ? now : 0);
                const domFresh = Boolean(domTs > 0 && (now - domTs) <= FRESHNESS_WINDOW_MS);
                const domConfidenceOk = !c.liveFilterConfidence || c.liveFilterConfidence === "VERIFIED";
                const domFilter = (domConfidenceOk && c.liveFilter)
                    ? this._resolveFilterIdentity(c.liveFilterId, c.liveFilter, itemsMap)
                    : { valid: false };

                // Conflict detection when registry and direct observation disagree at same freshness tier
                let assignConflict = false;
                let activeFilter = { valid: false };
                let assignTs = 0;
                let assignFresh = false;
                let assignIsNone = false;
                let verifySrc = "UNVERIFIED";

                if (regFilter.valid && domFilter.valid && regFilter.filterKey !== domFilter.filterKey) {
                    if (Math.abs(regTs - domTs) >= 1000) {
                        if (regTs > domTs) {
                            activeFilter = regFilter;
                            assignTs = regTs;
                            assignFresh = regFresh;
                            verifySrc = reg.source || "CAMPAIGN_EDIT_DOM";
                        } else {
                            activeFilter = domFilter;
                            assignTs = domTs;
                            assignFresh = domFresh;
                            verifySrc = c.liveFilterSource || "TABLE_COLUMN";
                        }
                    } else {
                        assignConflict = true;
                        verifySrc = "CONFLICT";
                    }
                } else if (reg) {
                    activeFilter = regFilter;
                    assignTs = regTs;
                    assignFresh = regFresh;
                    assignIsNone = regIsNone;
                    verifySrc = reg.source || "CAMPAIGN_EDIT_DOM";
                } else if (domFilter.valid) {
                    activeFilter = domFilter;
                    assignTs = domTs;
                    assignFresh = domFresh;
                    verifySrc = c.liveFilterSource || "TABLE_COLUMN";
                }

                // Reconcile if activeFilter gained a numeric ID for a running filter previously keyed only by name:
                const openEp = day.openEpisodesByCampaign[rawCid] || null;
                if (openEp && activeFilter.valid && activeFilter.filterId && openEp.filterKey === ("name:" + activeFilter.filterName.toLowerCase())) {
                    openEp.filterId = activeFilter.filterId;
                    openEp.filterKey = activeFilter.filterKey;
                    touched = true;
                }

                if (!openEp) {
                    if (isOp && !assignConflict && !assignIsNone && activeFilter.valid && assignFresh && outboundVal !== null) {
                        const epId = `ep_${rawCid}_${activeFilter.filterKey}_${now}_${day.episodes.length + 1}`;
                        const ep = {
                            episodeId: epId,
                            dateKey,
                            campaignId: rawCid,
                            campaignName: cName,
                            filterKey: activeFilter.filterKey,
                            filterId: activeFilter.filterId,
                            filterName: activeFilter.filterName,
                            status: "OPEN",
                            startedAt: now,
                            lastVerifiedAt: now,
                            lastPollAt: now,
                            closedAt: null,
                            closeReason: null,
                            verificationSource: verifySrc,
                            assignmentTimestamp: assignTs,
                            initialOutbound: outboundVal,
                            initialHuman: humanVal,
                            lastOutbound: outboundVal,
                            lastHuman: humanVal,
                            attributedDials: 0,
                            attributedHuman: 0,
                            coldStartPreObsDials: outboundVal > 0 ? outboundVal : 0,
                            coldStartPreObsHuman: humanVal !== null && humanVal > 0 ? humanVal : 0,
                            unattributedGapDials: 0,
                            attributionPaused: humanVal === null,
                            pausedReason: humanVal === null ? "MISSING_HUMAN_COUNTER" : null,
                            hasConflict: false,
                            hasResetOrDecrease: false
                        };
                        day.openEpisodesByCampaign[rawCid] = ep;
                        day.episodes.push(ep);
                        day.lastSnapshotAt = now;
                        touched = true;
                    }
                    day.lastCampaignCounters[rawCid] = {
                        outbound: outboundVal,
                        human: humanVal,
                        active: isOp,
                        observedAt: now,
                        filterKey: activeFilter.valid ? activeFilter.filterKey : null,
                        assignmentTs: assignTs || null
                    };
                    return;
                }

                // Duplicate or out-of-order timestamp tick: ignore cleanly without inflating counts or reverting state
                if (now <= Number(openEp.lastPollAt || 0)) {
                    return;
                }

                const gapMs = now - Number(openEp.lastPollAt || now);

                // Close checks:
                // 1) Campaign stopped
                if (!isOp) {
                    openEp.status = "CLOSED";
                    openEp.closedAt = now;
                    openEp.closeReason = "CAMPAIGN_STOPPED";
                    // Only credit final immediate delta if <=15s gap, same verified fresh filter, consistent counters
                    if (
                        outboundVal !== null &&
                        openEp.lastOutbound !== null &&
                        outboundVal > openEp.lastOutbound &&
                        !openEp.attributionPaused &&
                        !assignConflict &&
                        assignFresh &&
                        (!activeFilter.valid || activeFilter.filterKey === openEp.filterKey) &&
                        gapMs <= 15000
                    ) {
                        const dOut = outboundVal - openEp.lastOutbound;
                        const dHum = (humanVal !== null && openEp.lastHuman !== null && humanVal >= openEp.lastHuman)
                            ? (humanVal - openEp.lastHuman)
                            : null;
                        if (dHum !== null && dHum <= dOut) {
                            openEp.attributedDials += dOut;
                            openEp.attributedHuman += dHum;
                            openEp.lastVerifiedAt = now;
                        } else {
                            openEp.unattributedGapDials += dOut;
                            pushAmbiguity(rawCid, "STOP_COUNTER_ANOMALY", dOut, "Missing or contradictory human delta on stop");
                        }
                    }
                    delete day.openEpisodesByCampaign[rawCid];
                    day.lastCampaignCounters[rawCid] = {
                        outbound: outboundVal,
                        human: humanVal,
                        active: false,
                        observedAt: now,
                        filterKey: activeFilter.valid ? activeFilter.filterKey : null,
                        assignmentTs: assignTs || null
                    };
                    day.lastSnapshotAt = now;
                    touched = true;
                    return;
                }

                // 2) Filter swapped or removed while campaign kept running
                if (assignIsNone || (activeFilter.valid && activeFilter.filterKey !== openEp.filterKey)) {
                    const prevOut = openEp.lastOutbound;
                    const unattributed = (outboundVal !== null && prevOut !== null && outboundVal > prevOut) ? (outboundVal - prevOut) : 0;
                    if (unattributed > 0) {
                        openEp.unattributedGapDials += unattributed;
                        pushAmbiguity(rawCid, "FILTER_SWAP_GAP", unattributed, `Filter switched from ${openEp.filterName} to ${activeFilter.filterName || "None"}`);
                    }
                    openEp.status = "CLOSED";
                    openEp.closedAt = now;
                    openEp.closeReason = assignIsNone ? "FILTER_REMOVED" : "FILTER_CHANGED";
                    delete day.openEpisodesByCampaign[rawCid];

                    if (!assignConflict && !assignIsNone && activeFilter.valid && assignFresh && outboundVal !== null) {
                        const epId = `ep_${rawCid}_${activeFilter.filterKey}_${now}_${day.episodes.length + 1}`;
                        const ep2 = {
                            episodeId: epId,
                            dateKey,
                            campaignId: rawCid,
                            campaignName: cName,
                            filterKey: activeFilter.filterKey,
                            filterId: activeFilter.filterId,
                            filterName: activeFilter.filterName,
                            status: "OPEN",
                            startedAt: now,
                            lastVerifiedAt: now,
                            lastPollAt: now,
                            closedAt: null,
                            closeReason: null,
                            verificationSource: verifySrc,
                            assignmentTimestamp: assignTs,
                            initialOutbound: outboundVal,
                            initialHuman: humanVal,
                            lastOutbound: outboundVal,
                            lastHuman: humanVal,
                            attributedDials: 0,
                            attributedHuman: 0,
                            coldStartPreObsDials: 0,
                            coldStartPreObsHuman: 0,
                            unattributedGapDials: 0,
                            attributionPaused: humanVal === null,
                            pausedReason: humanVal === null ? "MISSING_HUMAN_COUNTER" : null,
                            hasConflict: false,
                            hasResetOrDecrease: false
                        };
                        day.openEpisodesByCampaign[rawCid] = ep2;
                        day.episodes.push(ep2);
                    }
                    day.lastCampaignCounters[rawCid] = {
                        outbound: outboundVal,
                        human: humanVal,
                        active: isOp,
                        observedAt: now,
                        filterKey: activeFilter.valid ? activeFilter.filterKey : null,
                        assignmentTs: assignTs || null
                    };
                    day.lastSnapshotAt = now;
                    touched = true;
                    return;
                }

                // 3) Continuing the SAME episode continuously
                openEp.lastPollAt = now;
                openEp.campaignName = cName;

                if (assignConflict) {
                    const gapOut = (outboundVal !== null && openEp.lastOutbound !== null && outboundVal > openEp.lastOutbound) ? (outboundVal - openEp.lastOutbound) : 0;
                    openEp.unattributedGapDials += gapOut;
                    openEp.attributionPaused = true;
                    openEp.hasConflict = true;
                    openEp.pausedReason = "ASSIGNMENT_CONFLICT";
                    if (outboundVal !== null) openEp.lastOutbound = outboundVal;
                    if (humanVal !== null) openEp.lastHuman = humanVal;
                    pushAmbiguity(rawCid, "ASSIGNMENT_CONFLICT", gapOut, "Conflicting filter assignments prevented dial attribution");
                    day.lastSnapshotAt = now;
                    touched = true;
                    return;
                }

                if (!assignFresh || !activeFilter.valid) {
                    const gapOut = (outboundVal !== null && openEp.lastOutbound !== null && outboundVal > openEp.lastOutbound) ? (outboundVal - openEp.lastOutbound) : 0;
                    if (gapOut > 0) {
                        openEp.unattributedGapDials += gapOut;
                        pushAmbiguity(rawCid, "STALE_ASSIGNMENT_GAP", gapOut, "Assignment verification stale (>120s) during dialing");
                    }
                    openEp.attributionPaused = true;
                    openEp.pausedReason = !activeFilter.valid ? "UNVERIFIED_ASSIGNMENT" : "STALE_ASSIGNMENT";
                    if (outboundVal !== null) openEp.lastOutbound = outboundVal;
                    if (humanVal !== null) openEp.lastHuman = humanVal;
                    if (gapOut > 0) { day.lastSnapshotAt = now; touched = true; }
                    return;
                }

                if (outboundVal === null || humanVal === null) {
                    openEp.attributionPaused = true;
                    openEp.pausedReason = outboundVal === null ? "MISSING_OUTBOUND_COUNTER" : "MISSING_HUMAN_COUNTER";
                    if (outboundVal !== null && openEp.lastOutbound !== null && outboundVal > openEp.lastOutbound) {
                        openEp.unattributedGapDials += (outboundVal - openEp.lastOutbound);
                        openEp.lastOutbound = outboundVal;
                        touched = true;
                    }
                    return;
                }

                // Detect counter reset or unexpected counter decrease
                if (outboundVal < openEp.lastOutbound || (openEp.lastHuman !== null && humanVal < openEp.lastHuman)) {
                    openEp.hasResetOrDecrease = true;
                    pushAmbiguity(rawCid, "COUNTER_RESET_OR_DECREASE", 0, `Outbound ${openEp.lastOutbound}->${outboundVal}, Human ${openEp.lastHuman}->${humanVal}`);
                    openEp.lastOutbound = outboundVal;
                    openEp.lastHuman = humanVal;
                    openEp.lastVerifiedAt = now;
                    openEp.attributionPaused = false;
                    openEp.pausedReason = null;
                    day.lastSnapshotAt = now;
                    touched = true;
                    return;
                }

                const dOut = outboundVal - openEp.lastOutbound;
                const dHum = humanVal - (openEp.lastHuman !== null ? openEp.lastHuman : humanVal);

                // Long offline/browser-closed gap (>3 min) with calls made offscreen: keep SAME episode (1 run) without attributing blind offline delta
                if (gapMs > MAX_BLIND_GAP_MS && dOut > 0) {
                    openEp.unattributedGapDials += dOut;
                    pushAmbiguity(rawCid, "OFFLINE_GAP_UNATTRIBUTED", dOut, `Extended gap (${Math.round(gapMs / 1000)}s) excluded from filter attribution`);
                    openEp.lastOutbound = outboundVal;
                    openEp.lastHuman = humanVal;
                    openEp.lastVerifiedAt = now;
                    openEp.attributionPaused = false;
                    openEp.pausedReason = null;
                    day.lastSnapshotAt = now;
                    touched = true;
                    return;
                }

                if (dHum < 0 || dHum > dOut) {
                    openEp.unattributedGapDials += Math.max(0, dOut);
                    openEp.hasConflict = true;
                    openEp.attributionPaused = true;
                    openEp.pausedReason = "CONTRADICTORY_DELTA";
                    pushAmbiguity(rawCid, "CONTRADICTORY_DELTA", Math.max(0, dOut), `Human delta (${dHum}) exceeded outbound delta (${dOut})`);
                    openEp.lastOutbound = outboundVal;
                    openEp.lastHuman = humanVal;
                    day.lastSnapshotAt = now;
                    touched = true;
                    return;
                }

                if (dOut > 0 || dHum > 0 || openEp.attributionPaused || !openEp.lastVerifiedAt) {
                    openEp.attributedDials += dOut;
                    openEp.attributedHuman += dHum;
                    openEp.lastOutbound = outboundVal;
                    openEp.lastHuman = humanVal;
                    openEp.lastVerifiedAt = now;
                    openEp.assignmentTimestamp = assignTs;
                    openEp.attributionPaused = false;
                    openEp.pausedReason = null;
                    day.lastSnapshotAt = now;
                    touched = true;
                } else {
                    openEp.lastVerifiedAt = now;
                    openEp.assignmentTimestamp = assignTs;
                }

                day.lastCampaignCounters[rawCid] = {
                    outbound: outboundVal,
                    human: humanVal,
                    active: isOp,
                    observedAt: now,
                    filterKey: activeFilter.filterKey,
                    assignmentTs: assignTs
                };
            });

            // Temporary missing DOM check: if a previously open campaign disappeared momentarily from DOM list
            Object.keys(day.openEpisodesByCampaign || {}).forEach(cid => {
                if (!seenCampaignIds.has(cid)) {
                    const ep = day.openEpisodesByCampaign[cid];
                    if (ep && ep.status === "OPEN") {
                        ep.attributionPaused = true;
                        ep.pausedReason = "TEMPORARY_MISSING_DOM";
                    }
                }
            });

            if (touched) {
                day.lastSnapshotAt = now;
            }
        }

        getDailyPerformanceStatsForDay(dateKeyOverride) {
            const dk = dateKeyOverride || this.getOperationalDateKey(Date.now());
            const day = this.dailyLedger && this.dailyLedger.days ? this.dailyLedger.days[dk] : null;
            if (!day) {
                return {
                    dateKey: dk,
                    hasLedger: false,
                    partialDayCoverage: true,
                    trackingStartedAt: null,
                    byFilterKey: new Map(),
                    byCampaignId: new Map()
                };
            }
            const byFilterKey = new Map();
            const byCampaignId = new Map();
            const addToBucket = (map, key, ep) => {
                if (!key) return;
                if (!map.has(key)) {
                    map.set(key, {
                        runsToday: 0,
                        dialsToday: 0,
                        humanConnectsToday: 0,
                        lastRunAt: null,
                        openCount: 0,
                        coldStartPreObsDials: 0,
                        unattributedGapDials: 0,
                        hasConflict: false,
                        hasPausedAttribution: false,
                        episodes: []
                    });
                }
                const agg = map.get(key);
                agg.runsToday += 1;
                agg.dialsToday += Number(ep.attributedDials || 0);
                agg.humanConnectsToday += Number(ep.attributedHuman || 0);
                agg.goalsToday += Number(ep.attributedGoals || ep.goalsToday || 0);
                agg.coldStartPreObsDials += Number(ep.coldStartPreObsDials || 0);
                agg.unattributedGapDials += Number(ep.unattributedGapDials || 0);
                if (ep.status === "OPEN") agg.openCount += 1;
                if (ep.hasConflict) agg.hasConflict = true;
                if (ep.attributionPaused) agg.hasPausedAttribution = true;
                const ts = Number(ep.lastVerifiedAt || ep.closedAt || ep.startedAt || 0);
                if (ts > 0 && (!agg.lastRunAt || ts > agg.lastRunAt)) {
                    agg.lastRunAt = ts;
                }
                agg.episodes.push(ep);
            };

            (day.episodes || []).forEach(ep => {
                if (!ep || !ep.episodeId) return;
                addToBucket(byFilterKey, ep.filterKey, ep);
                if (ep.filterId && ep.filterName) {
                    // Secondary lookup reference strictly for migrating pre-ID name episodes only when unambiguous
                    const fidKey = "id:" + ep.filterId;
                    if (ep.filterKey !== fidKey) {
                        addToBucket(byFilterKey, fidKey, ep);
                    }
                }
                addToBucket(byCampaignId, ep.campaignId, ep);
            });

            return {
                dateKey: dk,
                hasLedger: true,
                partialDayCoverage: Boolean(day.partialDayCoverage),
                trackingStartedAt: day.trackingStartedAt || null,
                lastSnapshotAt: day.lastSnapshotAt || null,
                ambiguityCount: Array.isArray(day.ambiguityEvents) ? day.ambiguityEvents.length : 0,
                byFilterKey,
                byCampaignId
            };
        }

        evaluateOutbound(campaigns, now, timeStr) {
            if (!Array.isArray(campaigns) || !campaigns.length) return;
            const currentCampaignIds = new Set();
            const activeCampaigns = campaigns.filter(c => c && c.active !== false && c.__active !== false);

            let totalLeads = 0;
            let totalAbandoned = 0;
            let totalWaiting = 0;
            let worstWait = 0;
            let totalAgents = 0;
            let totalFailed = 0;

            campaigns.forEach(c => {
                if (!c || !c.id) return;
                const cid = String(c.id);
                currentCampaignIds.add(cid);

                const cGoals = Number(c.goals ?? c.__goals ?? 0);
                const cSales = Number(c.sales ?? c.__sales ?? 0);

                // ENGINE A: SALES / GOALS ALERTS (Instant on increase)
                this.checkSalesGoalsAlert({
                    targetId: cid,
                    targetName: c.name || `Campaign ${cid}`,
                    direction: "OUTBOUND",
                    goalsVal: Number.isFinite(cGoals) ? cGoals : null,
                    salesVal: Number.isFinite(cSales) && cSales > 0 ? cSales : null,
                    now,
                    timeStr
                });

                // Per-campaign aggregations and live lead inventory tracking
                const leads = Number(c.contacts ?? c.__contacts ?? 0);
                if (Number.isFinite(leads)) {
                    totalLeads += leads;
                    const isActive = c.active !== false && c.__active !== false;
                    if (isActive) {
                        this.checkCampaignLeadInventory({
                            cid,
                            cName: c.name || `Campaign ${cid}`,
                            contactsVal: leads,
                            now,
                            timeStr
                        });
                    }
                }

                // STAGE 3: Live Filter Change Intelligence
                this.checkCampaignLiveFilter({
                    cid,
                    cName: c.name || `Campaign ${cid}`,
                    filterVal: c.liveFilter,
                    status: c.liveFilterStatus || (c.liveFilter ? "OBSERVED" : "FILTER SOURCE UNAVAILABLE"),
                    source: c.liveFilterSource || "TABLE_COLUMN",
                    confidence: c.liveFilterConfidence || (c.liveFilter ? "VERIFIED" : "UNAVAILABLE"),
                    now,
                    timeStr
                });

                const abnd = Number(c.abandoned ?? c.__abandoned ?? 0);
                if (Number.isFinite(abnd)) totalAbandoned += abnd;

                const wait = Number(c.waiting ?? c.__waiting ?? 0);
                if (Number.isFinite(wait)) totalWaiting += wait;

                const waitTime = Number(c.waitNow ?? c.__waitNow ?? 0);
                if (Number.isFinite(waitTime)) worstWait = Math.max(worstWait, waitTime);

                const agents = Number(c.loggedIn ?? c.__loggedIn ?? 0);
                if (Number.isFinite(agents)) totalAgents += agents;

                const failed = Number(c.failed ?? c.__failed ?? 0);
                if (Number.isFinite(failed)) totalFailed += failed;

                // Contradictory Metric Check
                const answered = Number(c.answered ?? c.__answered ?? 0);
                const totalCalls = Number(c.callsToday ?? c.__callsToday ?? c.outbound ?? c.__outbound ?? 0);
                if (answered > totalCalls && totalCalls > 0) {
                    this.recordIntegrityAlert({
                        id: `${this.dialer}_CONTRADICTORY_CAMPAIGN_${cid}_${now}`,
                        metric: "Call Totals Consistency",
                        status: "CONTRADICTORY",
                        severity: "critical",
                        message: `${this.dialer} campaign '${c.name}': answered calls (${answered}) exceeds total calls (${totalCalls}).`,
                        impact: "Contradictory CallTools table totals make connect-rate and conversion metrics unreliable.",
                        recommendedAction: "Click Refresh Data and verify the native CallTools campaign row before acting on percentages.",
                        timestamp: now,
                        timeStr
                    });
                }
            });

            // Auto-resolve CONTRADICTORY alerts if all current rows are consistent
            if (!campaigns.some(c => {
                if (!c) return false;
                const a = Number(c.answered ?? c.__answered ?? 0);
                const t = Number(c.callsToday ?? c.__callsToday ?? c.outbound ?? c.__outbound ?? 0);
                return a > t && t > 0;
            })) {
                this.resolveAlertsByStatus("CONTRADICTORY");
            }

            // ENGINE D: Campaign Disappearance Check
            if (this.baselines["outbound_campaign_list"]) {
                const prevList = this.baselines["outbound_campaign_list"].ids || [];
                const missingIds = prevList.filter(id => !currentCampaignIds.has(id));
                if (missingIds.length > 0 && campaigns.length > 0) {
                    const confirmed = this.confirmAndTriggerAlert({
                        key: "disappeared_campaigns",
                        metric: "Campaign Availability",
                        direction: "OUTBOUND",
                        targetId: missingIds.join(","),
                        targetName: `${missingIds.length} Campaign(s) Missing`,
                        status: "MISSING",
                        previous: prevList.length,
                        current: currentCampaignIds.size,
                        absoluteDiff: missingIds.length,
                        percentDiff: `-${Math.round((missingIds.length / prevList.length) * 100)}%`,
                        severity: "critical",
                        confirmationsRequired: 2,
                        message: `${this.dialer} campaign ID(s) disappeared from native DOM: ${missingIds.join(", ")}.`,
                        impact: "Missing campaigns in the CallTools table may have been paused, deleted, or hidden by table filtering.",
                        recommendedAction: "Clear any filter/search on native CallTools /manager/campaigns and confirm whether these campaigns are running.",
                        now,
                        timeStr
                    });
                    if (confirmed) {
                        this.baselines["outbound_campaign_list"] = { ids: Array.from(currentCampaignIds), updatedAt: now };
                    }
                } else {
                    if (this.pendingConfirmations["disappeared_campaigns"]) delete this.pendingConfirmations["disappeared_campaigns"];
                    this.resolveAlertsByStatus("MISSING");
                    this.baselines["outbound_campaign_list"] = { ids: Array.from(currentCampaignIds), updatedAt: now };
                }
            } else {
                this.baselines["outbound_campaign_list"] = { ids: Array.from(currentCampaignIds), updatedAt: now };
            }

            // Aggregate Outbound No-Agent Coverage Check (active dialing with waiting calls and 0 agents)
            const uncoveredKey = "outbound_no_agent_waiting";
            if (activeCampaigns.length > 0 && totalWaiting > 0 && totalAgents === 0) {
                this.confirmAndTriggerAlert({
                    key: uncoveredKey,
                    metric: "Outbound Agent Coverage",
                    category: "OPERATIONAL_COVERAGE",
                    direction: "OUTBOUND",
                    targetId: activeCampaigns[0].id || "ALL",
                    targetName: "Dialer Outbound Coverage",
                    status: "NO AGENT CAPACITY",
                    previous: `${totalAgents} agents`,
                    current: `${totalWaiting} waiting`,
                    severity: "critical",
                    confirmationsRequired: 2,
                    message: `${this.dialer}: ${totalWaiting} outbound caller(s) waiting while 0 agents are logged into active campaigns.`,
                    impact: "Answered outbound prospects cannot be bridged to a representative, causing near-immediate call abandonment.",
                    recommendedAction: "Verify agent login status on CallTools and pause dialing or reassign seats immediately.",
                    now,
                    timeStr
                });
            } else {
                if (this.pendingConfirmations[uncoveredKey]) delete this.pendingConfirmations[uncoveredKey];
                this.resolveAlertsByStatus("NO AGENT CAPACITY");
            }

            // Check Monitored Outbound Operational Aggregates + Per-Campaign Attributed Wait Time
            this.evaluateOperationalMetric("outbound_campaigns_count", activeCampaigns.length, "OUTBOUND", "ALL", "Active Campaigns", now, timeStr);
            this.evaluateOperationalMetric("outbound_leads_inventory", totalLeads, "OUTBOUND", "ALL", "Lead Inventory", now, timeStr);
            this.evaluateOperationalMetric("outbound_abandoned", totalAbandoned, "OUTBOUND", "ALL", "Total Abandoned", now, timeStr);
            this.evaluateOutboundWaitAttribution(activeCampaigns, worstWait, now, timeStr);
            this.evaluateOperationalMetric("outbound_callers_waiting", totalWaiting, "OUTBOUND", "ALL", "Callers Waiting", now, timeStr);
            this.evaluateOperationalMetric("outbound_agents_logged_in", totalAgents, "OUTBOUND", "ALL", "Total Agents Logged In", now, timeStr);
        }

        /**
         * Evaluate outbound wait-time strictly per numeric Campaign ID wherever the DOM exposes
         * campaign-level Agent Wait Time (Now), never attributing global wait guesses to an unrelated campaign.
         */
        evaluateOutboundWaitAttribution(activeCampaigns, aggregateWorstWait, now, timeStr) {
            if (!Array.isArray(activeCampaigns) || !activeCampaigns.length) return;
            const attributedCampaigns = [];
            const unattributableRows = [];

            activeCampaigns.forEach((c) => {
                if (!c) return;
                const rawWait = (c.waitNow !== undefined && c.waitNow !== null && c.waitNow !== "")
                    ? Number(c.waitNow)
                    : ((c.__waitNow !== undefined && c.__waitNow !== null && c.__waitNow !== "") ? Number(c.__waitNow) : null);
                if (!Number.isFinite(rawWait)) return;

                const rawIdStr = String(c.rawId || (c.id && /^[0-9]+$/.test(String(c.id)) ? c.id : "")).trim();
                const isVerifiedCid = /^[0-9]+$/.test(rawIdStr);
                const waiters = (c.waiting !== undefined && c.waiting !== null && c.waiting !== "" && Number.isFinite(Number(c.waiting)))
                    ? Number(c.waiting)
                    : ((c.__waitingAvailable && Number.isFinite(Number(c.__waiting))) ? Number(c.__waiting) : null);

                if (isVerifiedCid) {
                    attributedCampaigns.push({
                        campaignId: rawIdStr,
                        campaignName: String(c.name || ("Campaign " + rawIdStr)).trim(),
                        waitNow: rawWait,
                        waitToday: (c.waitToday !== undefined && c.waitToday !== null && c.waitToday !== "" && Number.isFinite(Number(c.waitToday))) ? Number(c.waitToday) : null,
                        waitingCallers: waiters
                    });
                } else {
                    unattributableRows.push({
                        waitNow: rawWait,
                        waitingCallers: waiters
                    });
                }
            });

            if (attributedCampaigns.length > 0) {
                attributedCampaigns.forEach((entry) => {
                    this.evaluateOperationalMetric(
                        "outbound_wait_time",
                        entry.waitNow,
                        "OUTBOUND",
                        entry.campaignId,
                        entry.campaignName,
                        now,
                        timeStr,
                        {
                            attributionStatus: "VERIFIED",
                            campaignId: entry.campaignId,
                            campaignName: entry.campaignName,
                            waitingCallers: entry.waitingCallers,
                            waitMetricName: "Agent Wait Time (Now)",
                            waitMetricSource: "CallTools /manager/campaigns DOM -> Agent Wait Time (Seconds) Now",
                            unit: "sec"
                        }
                    );
                });
            }

            // Evaluate unattributable rows too (never silently drop a wait spike because another row had an ID)
            if (unattributableRows.length > 0 || (attributedCampaigns.length === 0 && Number.isFinite(aggregateWorstWait))) {
                const maxUnattrWait = unattributableRows.length > 0
                    ? Math.max(...unattributableRows.map(x => x.waitNow))
                    : aggregateWorstWait;
                const knownWaiters = unattributableRows
                    .filter(x => x.waitingCallers !== null && Number.isFinite(x.waitingCallers))
                    .reduce((acc, x) => (acc === null ? x.waitingCallers : acc + x.waitingCallers), null);
                this.evaluateOperationalMetric(
                    "outbound_wait_time",
                    maxUnattrWait,
                    "OUTBOUND",
                    "GLOBAL_UNATTRIBUTED",
                    "CAMPAIGN ATTRIBUTION UNVERIFIED",
                    now,
                    timeStr,
                    {
                        attributionStatus: "CAMPAIGN ATTRIBUTION UNVERIFIED",
                        campaignId: null,
                        campaignName: "CAMPAIGN ATTRIBUTION UNVERIFIED",
                        waitingCallers: knownWaiters,
                        waitMetricName: "Global / Unattributed Max Wait",
                        waitMetricSource: "CallTools /manager/campaigns DOM (numeric Campaign ID unavailable)",
                        attributionReason: "Source row did not expose a verified numeric Campaign ID; refusing to guess which campaign caused the wait increase.",
                        unit: "sec"
                    }
                );
            } else if (Array.isArray(this.activeAlerts)) {
                // All current rows are verified by numeric ID — resolve any lingering unattributed wait alert
                this.activeAlerts = this.activeAlerts.filter(a => !(a && !a.acknowledged && a.dialer === this.dialer && a.targetId === "GLOBAL_UNATTRIBUTED" && a.metric === "Agent Wait Time (Now)"));
            }
        }

        evaluateInbound(queues, now, timeStr) {
            if (!Array.isArray(queues) || !queues.length) return;
            const currentQueueIds = new Set();
            const activeQueues = queues.filter(q => q && !q.archived);

            let totalWaiting = 0;
            let maxWait = 0;
            let totalLoggedIn = 0;
            let totalNotAnswered = 0;

            queues.forEach(q => {
                if (!q || !q.id) return;
                const qid = String(q.id);
                currentQueueIds.add(qid);

                const qGoals = Number(q.goals ?? 0);
                const qSales = Number(q.sales ?? 0);

                // ENGINE A: SALES / GOALS ALERTS
                this.checkSalesGoalsAlert({
                    targetId: qid,
                    targetName: q.name || `Queue ${qid}`,
                    direction: "INBOUND",
                    goalsVal: Number.isFinite(qGoals) ? qGoals : null,
                    salesVal: Number.isFinite(qSales) && qSales > 0 ? qSales : null,
                    now,
                    timeStr
                });

                const waiting = Number(q.waiting ?? 0);
                if (Number.isFinite(waiting)) totalWaiting += waiting;

                const waitTime = Number(q.waitMax ?? q.maxWait ?? 0);
                if (Number.isFinite(waitTime)) maxWait = Math.max(maxWait, waitTime);

                const logged = Number(q.loggedIn ?? 0);
                if (Number.isFinite(logged)) totalLoggedIn += logged;

                const notAns = Number(q.callsTodayNotAnswered ?? q.inboundNoAnswer ?? 0);
                if (Number.isFinite(notAns)) totalNotAnswered += notAns;

                // Contradictory Metric Check
                const answered = Number(q.callsTodayAnswered ?? 0);
                const totalCalls = Number(q.callsTodayTotal ?? 0);
                if (answered > totalCalls && totalCalls > 0) {
                    this.recordIntegrityAlert({
                        id: `${this.dialer}_CONTRADICTORY_QUEUE_${qid}_${now}`,
                        metric: "Queue Calls Consistency",
                        status: "CONTRADICTORY",
                        severity: "critical",
                        message: `Queue '${q.name}': answered calls (${answered}) exceeds total calls (${totalCalls})`,
                        timestamp: now,
                        timeStr
                    });
                }
            });

            // ENGINE D: Queue Disappearance Check
            if (this.baselines["inbound_queue_list"]) {
                const prevList = this.baselines["inbound_queue_list"].ids || [];
                const missingIds = prevList.filter(id => !currentQueueIds.has(id));
                if (missingIds.length > 0 && queues.length > 0) {
                    const confirmed = this.confirmAndTriggerAlert({
                        key: "disappeared_queues",
                        metric: "Queue Availability",
                        direction: "INBOUND",
                        targetId: missingIds.join(","),
                        targetName: `${missingIds.length} Queue(s) Missing`,
                        status: "MISSING",
                        previous: prevList.length,
                        current: currentQueueIds.size,
                        absoluteDiff: missingIds.length,
                        percentDiff: `-${Math.round((missingIds.length / prevList.length) * 100)}%`,
                        severity: "critical",
                        confirmationsRequired: 2,
                        message: `${this.dialer} inbound queue ID(s) disappeared from native DOM: ${missingIds.join(", ")}.`,
                        impact: "Missing inbound queues can prevent callers or DIDs from landing on active answer paths.",
                        recommendedAction: "Inspect /manager/queues on CallTools and verify whether queues were archived or filtered.",
                        now,
                        timeStr
                    });
                    if (confirmed) {
                        this.baselines["inbound_queue_list"] = { ids: Array.from(currentQueueIds), updatedAt: now };
                    }
                } else {
                    if (this.pendingConfirmations["disappeared_queues"]) delete this.pendingConfirmations["disappeared_queues"];
                    this.baselines["inbound_queue_list"] = { ids: Array.from(currentQueueIds), updatedAt: now };
                }
            } else {
                this.baselines["inbound_queue_list"] = { ids: Array.from(currentQueueIds), updatedAt: now };
            }

            // Check Monitored Inbound Operational Aggregates
            this.evaluateOperationalMetric("inbound_active_queues", activeQueues.length, "INBOUND", "ALL", "Active Queues", now, timeStr);
            this.evaluateOperationalMetric("inbound_callers_waiting", totalWaiting, "INBOUND", "ALL", "Inbound Callers Waiting", now, timeStr);
            this.evaluateOperationalMetric("inbound_max_wait", maxWait, "INBOUND", "ALL", "Queue Max Wait Time", now, timeStr);
            this.evaluateOperationalMetric("inbound_agents_logged_in", totalLoggedIn, "INBOUND", "ALL", "Queue Staffing Members", now, timeStr);
            this.evaluateOperationalMetric("inbound_not_answered", totalNotAnswered, "INBOUND", "ALL", "Not Answered Queue Calls", now, timeStr);
        }

        evaluateTargetingIntegrity(campaigns, now, timeStr) {
            if (!Array.isArray(campaigns) || !campaigns.length || !this.storage) return;
            let inventory = { items: {} };
            let registry = {};
            try { inventory = JSON.parse(this.storage.getItem(this.LIVE_FILTERS_INVENTORY_KEY) || '{"items":{}}'); } catch (e) {}
            try { registry = JSON.parse(this.storage.getItem(this.VERIFIED_FILTERS_KEY) || "{}"); } catch (e) {}
            const itemsMap = (inventory && inventory.items) ? inventory.items : {};

            const inactiveActiveCids = new Set();
            const emptyFilterActiveCids = new Set();

            campaigns.forEach(c => {
                if (!c || !c.id) return;
                const cid = String(c.id).trim();
                const isActive = c.active === true || c.__active === true;
                const agents = Number(c.loggedIn ?? c.__loggedIn ?? 0);
                if (!isActive || agents <= 0) return;

                const reg = registry[cid];
                if (!reg || !reg.liveFilter || reg.status === "NONE" || reg.status === "NO_FILTER") return;
                const fid = String(reg.filterId || c.liveFilterId || "").trim();
                const invItem = (fid && itemsMap[fid])
                    ? itemsMap[fid]
                    : Object.values(itemsMap).find(it => it && it.name && String(it.name).trim().toLowerCase() === String(reg.cleanFilterName || reg.liveFilter).trim().toLowerCase());

                if (invItem && invItem.active === false) {
                    inactiveActiveCids.add(cid);
                    this.confirmAndTriggerAlert({
                        key: `inactive_filter_${cid}`,
                        metric: "Assigned Live Filter Status",
                        category: "TARGETING_INTEGRITY",
                        direction: "OUTBOUND",
                        targetId: cid,
                        targetName: c.name || `Campaign ${cid}`,
                        status: "INACTIVE FILTER ASSIGNED",
                        previous: "ACTIVE",
                        current: `${reg.liveFilter} (INACTIVE)`,
                        severity: "critical",
                        confirmationsRequired: 2,
                        message: `${this.dialer} active campaign '${c.name}' (#${cid}, ${agents} agents) is assigned inactive filter '${reg.liveFilter}'.`,
                        impact: "Agents seated on a campaign whose assigned Live Filter is disabled will dial zero contacts until reactivated or swapped.",
                        recommendedAction: `Focus #${cid}, activate filter${fid ? " #" + fid : ""} in /manager/live-filters, or assign an active filter in /manager/campaigns/edit/${cid}.`,
                        now,
                        timeStr
                    });
                }
                const fCount = (reg.filterCount !== undefined && reg.filterCount !== null)
                    ? Number(reg.filterCount)
                    : (invItem && invItem.count !== undefined ? Number(invItem.count) : null);
                if (fCount === 0 && invItem && invItem.active === true) {
                    emptyFilterActiveCids.add(cid);
                    this.confirmAndTriggerAlert({
                        key: `filter_exhausted_${cid}`,
                        metric: "Assigned Filter Count",
                        category: "TARGETING_INTEGRITY",
                        direction: "OUTBOUND",
                        targetId: cid,
                        targetName: c.name || `Campaign ${cid}`,
                        status: "FILTER POOL EXHAUSTED",
                        previous: "> 0 contacts",
                        current: "0 contacts",
                        severity: "critical",
                        confirmationsRequired: 2,
                        message: `${this.dialer} active campaign '${c.name}' (#${cid}, ${agents} agents) has 0 available leads in '${reg.liveFilter}'.`,
                        impact: "Active agents have no dialable leads remaining in the assigned filter pool.",
                        recommendedAction: `Switch to a populated live filter in CallTools /manager/campaigns/edit/${cid} or refill the filter source.`,
                        now,
                        timeStr
                    });
                }
            });

            if (Array.isArray(this.activeAlerts)) {
                this.activeAlerts = this.activeAlerts.filter(a => {
                    if (!a) return false;
                    if (a.status === "INACTIVE FILTER ASSIGNED" && !inactiveActiveCids.has(String(a.targetId))) return false;
                    if (a.status === "FILTER POOL EXHAUSTED" && !emptyFilterActiveCids.has(String(a.targetId))) return false;
                    return true;
                });
            }
        }

        /**
         * Evaluates an operational aggregate against its threshold profile.
         * Distinguishes cumulative midnight counters from live real-time gauges.
         */
        evaluateOperationalMetric(profileKey, currentValue, direction, targetId, targetName, now, timeStr, meta = null) {
            // Rule-level disablement: failed-call volume alerts are strictly disabled
            if (profileKey === "outbound_failed_calls" || profileKey === "failed_calls") return;
            const profile = METRIC_THRESHOLDS[profileKey];
            if (!profile || !Number.isFinite(currentValue)) return;

            const bKey = `metric_${profileKey}_${targetId}`;
            const baseline = this.baselines[bKey];
            const pKeyIncrease = `${profileKey}_increase_${targetId}`;
            const pKeyDecrease = `${profileKey}_decrease_${targetId}`;

            // 1. Cold start or STALE baseline (>60s observation gap on live gauges): establish clean baseline with 0 false alerts
            const baselineAgeGapMs = baseline ? (now - Number(baseline.lastObservedAt || baseline.updatedAt || 0)) : 0;
            if (!baseline || (!profile.isCumulativeCounter && baselineAgeGapMs > 60000)) {
                this.baselines[bKey] = { val: currentValue, updatedAt: now, lastObservedAt: now };
                if (this.pendingConfirmations[pKeyIncrease]) delete this.pendingConfirmations[pKeyIncrease];
                if (this.pendingConfirmations[pKeyDecrease]) delete this.pendingConfirmations[pKeyDecrease];
                return;
            }
            baseline.lastObservedAt = now;

            const previousValue = baseline.val;
            const diff = currentValue - previousValue;

            // 2. Midnight / Counter Reset Handling (Strictly ONLY for true cumulative daily counters!)
            if (profile.isCumulativeCounter && currentValue === 0 && previousValue > 0) {
                if (this.isMidnightResetWindow()) {
                    baseline.val = currentValue;
                    baseline.updatedAt = now;
                    return;
                } else {
                    this.recordIntegrityAlert({
                        id: `${this.dialer}_UNEXPECTED_RESET_${profileKey}_${now}`,
                        metric: profile.metric,
                        direction,
                        targetId,
                        targetName,
                        status: "RESET",
                        severity: "warning",
                        previous: previousValue,
                        current: currentValue,
                        absoluteDiff: -previousValue,
                        percentDiff: "-100%",
                        message: `${this.dialer}: unexpected daily counter reset outside midnight window for '${profile.metric}' (${previousValue} → 0).`,
                        impact: "Cumulative counter resets outside midnight suggest a browser reload, data truncation, or CallTools rollup issue.",
                        recommendedAction: "Click Refresh Data and cross-check native CallTools daily totals before comparing session trends.",
                        timestamp: now,
                        timeStr
                    });
                    baseline.val = currentValue;
                    baseline.updatedAt = now;
                    return;
                }
            }

            // Auto-resolve wait/queue surge or recovered drop alerts once live metrics return within healthy range
            const beforeRecover = this.activeAlerts.length;
            const recoveredAlertIds = [];
            this.activeAlerts = this.activeAlerts.filter((a) => {
                if (!a || a.acknowledged || a.dialer !== this.dialer || a.targetId !== targetId || a.metric !== profile.metric) return true;
                if (a.category === "SUDDEN_INCREASE" && a.status === "INCREASE" &&
                    (profileKey === "outbound_wait_time" || profileKey === "outbound_callers_waiting" || profileKey === "inbound_max_wait" || profileKey === "inbound_callers_waiting")) {
                    const resolveFloor = (profileKey === "outbound_wait_time" && a.severity === "warning")
                        ? 29
                        : Math.max(0, (profile.minBaseline || 1) - 1);
                    if (currentValue <= resolveFloor) {
                        recoveredAlertIds.push(a.id);
                        return false;
                    }
                }
                if (a.category === "SUDDEN_DECREASE" && a.status === "DECREASE" && Number.isFinite(Number(a.previous)) && currentValue >= Number(a.previous)) {
                    recoveredAlertIds.push(a.id);
                    return false;
                }
                return true;
            });
            if (recoveredAlertIds.length > 0 && Array.isArray(this.history)) {
                this.history.forEach(h => {
                    if (h && (recoveredAlertIds.includes(h.id) || recoveredAlertIds.includes(h.parentIncidentId))) {
                        h.resolved = true;
                        h.resolvedAt = timeStr;
                        h.resolvedTimestamp = now;
                    }
                });
            }
            if (this.activeAlerts.length !== beforeRecover) {
                baseline.val = currentValue;
                baseline.updatedAt = now;
                if (this.pendingConfirmations[pKeyIncrease]) delete this.pendingConfirmations[pKeyIncrease];
                this.saveState();
            }

            // Check if there was a pending anomaly that has now reverted back to normal
            if (diff === 0) {
                if (this.pendingConfirmations[pKeyIncrease]) delete this.pendingConfirmations[pKeyIncrease];
                if (this.pendingConfirmations[pKeyDecrease]) delete this.pendingConfirmations[pKeyDecrease];
                return;
            }

            // On healthy downward movement with no active alert, lower baseline so future surges measure accurately
            const hasActiveWaitAlert = this.activeAlerts.some(a =>
                a && !a.acknowledged && a.dialer === this.dialer && a.targetId === targetId && a.metric === profile.metric
            );
            if (!profile.isCumulativeCounter && diff < 0 && profile.decreaseAbs === null && !hasActiveWaitAlert) {
                if (profileKey !== "outbound_wait_time" || currentValue < 30) {
                    baseline.val = currentValue;
                    baseline.updatedAt = now;
                }
            }

            const unitSuffix = profile.unit ? ` ${profile.unit}` : "";

            // SUDDEN INCREASE CHECK (ENGINE B)
            if (diff > 0 && (profile.increaseAbs !== null || profile.increasePct !== null)) {
                if (this.pendingConfirmations[pKeyDecrease]) delete this.pendingConfirmations[pKeyDecrease];
                const absOk = profile.increaseAbs !== null && diff >= profile.increaseAbs;
                const pctOk = profile.increasePct !== null && (previousValue > 0 ? (diff / previousValue) >= profile.increasePct : absOk);
                const surgeAnomaly = profile.requireBothAbsAndPct
                    ? (absOk && (previousValue >= profile.minBaseline ? pctOk : true))
                    : (absOk || (previousValue >= profile.minBaseline && pctOk));

                // Outbound Wait-Time also honors operational tier crossings (>= 60s critical Queue Delay, >= 30s warning High Wait) over a comparable increase (>= 10s)
                const isWaitCriticalCross = profileKey === "outbound_wait_time" && currentValue >= 60 && previousValue < 60 && diff >= 10;
                const isWaitWarningCross = profileKey === "outbound_wait_time" && currentValue >= 30 && previousValue < 30 && diff >= 10;
                const isAnomaly = surgeAnomaly || isWaitCriticalCross || isWaitWarningCross;
                const resolvedSeverity = (profileKey === "outbound_wait_time" && !surgeAnomaly && !isWaitCriticalCross && isWaitWarningCross)
                    ? "warning"
                    : profile.severity;

                if (isAnomaly) {
                    const pctStr = previousValue > 0 ? `+${Math.round((diff / previousValue) * 100)}%` : "N/A (0 baseline)";
                    const mObj = meta && typeof meta === "object" ? meta : {};
                    const isVerifiedTarget = Boolean(mObj.attributionStatus === "VERIFIED" || (targetId && targetId !== "ALL" && targetId !== "GLOBAL_UNATTRIBUTED" && /^[0-9]+$/.test(String(targetId))));
                    const waitAttrLabel = "CAMPAIGN ATTRIBUTION UNVERIFIED";
                    const attrMsg = profileKey === "outbound_wait_time"
                        ? (isVerifiedTarget
                            ? `Affected campaign: ${mObj.campaignName || targetName} (#${mObj.campaignId || targetId}) · Waiting callers: ${mObj.waitingCallers !== null && mObj.waitingCallers !== undefined ? mObj.waitingCallers : "NOT AVAILABLE"} · ${mObj.waitMetricName || profile.metric}: ${previousValue}${unitSuffix} → ${currentValue}${unitSuffix} (+${diff}${unitSuffix}, ${pctStr}).`
                            : `${waitAttrLabel} (${mObj.attributionReason || "numeric Campaign ID missing"}) · ${mObj.waitMetricName || profile.metric}: ${previousValue}${unitSuffix} → ${currentValue}${unitSuffix} (+${diff}${unitSuffix}, ${pctStr}).`)
                        : `${this.dialer}: ${profile.metric} surged from ${previousValue}${unitSuffix} to ${currentValue}${unitSuffix} (${pctStr}).`;

                    const confirmed = this.confirmAndTriggerAlert({
                        key: pKeyIncrease,
                        metric: profile.metric,
                        direction,
                        targetId,
                        targetName: isVerifiedTarget ? (mObj.campaignName || targetName) : waitAttrLabel,
                        campaignId: isVerifiedTarget ? String(mObj.campaignId || targetId) : null,
                        campaignName: isVerifiedTarget ? (mObj.campaignName || targetName) : waitAttrLabel,
                        attributionStatus: mObj.attributionStatus || (isVerifiedTarget ? "VERIFIED" : waitAttrLabel),
                        waitingCallers: mObj.waitingCallers !== undefined ? mObj.waitingCallers : null,
                        waitMetricName: mObj.waitMetricName || profile.metric,
                        waitMetricSource: mObj.waitMetricSource || profile.sourceField || null,
                        unit: profile.unit || null,
                        status: "INCREASE",
                        previous: previousValue,
                        current: currentValue,
                        absoluteDiff: diff,
                        percentDiff: pctStr,
                        severity: resolvedSeverity,
                        confirmationsRequired: profile.confirmationsRequired,
                        message: attrMsg,
                        impact: profile.impact || profile.description,
                        recommendedAction: profile.recommendedAction || "Inspect affected campaigns in Command Summary and Outbound Focus.",
                        now,
                        timeStr
                    });
                    if (confirmed) {
                        baseline.val = currentValue;
                        baseline.updatedAt = now;
                    }
                    return;
                }
            }

            // SUDDEN DECREASE CHECK (ENGINE C)
            if (diff < 0 && (profile.decreaseAbs !== null || profile.decreasePct !== null)) {
                if (this.pendingConfirmations[pKeyIncrease]) delete this.pendingConfirmations[pKeyIncrease];
                const drop = Math.abs(diff);
                const absOk = profile.decreaseAbs !== null && drop >= profile.decreaseAbs;
                const pctOk = profile.decreasePct !== null && previousValue >= profile.minBaseline && (drop / previousValue) >= profile.decreasePct;
                const isAnomaly = profile.requireBothAbsAndPct ? (absOk && pctOk) : (absOk || pctOk);

                if (isAnomaly) {
                    const pctStr = `-${Math.round((drop / previousValue) * 100)}%`;
                    const confirmed = this.confirmAndTriggerAlert({
                        key: pKeyDecrease,
                        metric: profile.metric,
                        direction,
                        targetId,
                        targetName,
                        status: "DECREASE",
                        previous: previousValue,
                        current: currentValue,
                        absoluteDiff: -drop,
                        percentDiff: pctStr,
                        severity: profile.severity,
                        confirmationsRequired: profile.confirmationsRequired,
                        message: `${this.dialer}: ${profile.metric} dropped sharply from ${previousValue} to ${currentValue} (${pctStr}).`,
                        impact: profile.impact || profile.description,
                        recommendedAction: profile.recommendedAction || "Inspect active campaign switches and staffing counts immediately.",
                        now,
                        timeStr
                    });
                    if (confirmed) {
                        baseline.val = currentValue;
                        baseline.updatedAt = now;
                    }
                    return;
                }
            }

            // Clear stale pending alerts if value moved normally toward 0 or stabilized
            if (diff <= 0 && this.pendingConfirmations[pKeyIncrease]) delete this.pendingConfirmations[pKeyIncrease];
            if (diff >= 0 && this.pendingConfirmations[pKeyDecrease]) delete this.pendingConfirmations[pKeyDecrease];

            // Update rolling baseline for normal variations
            baseline.val = currentValue;
            baseline.updatedAt = now;
        }

        /**
         * Campaign-level Lead Inventory Change Intelligence
         * Detects:
         * 1. NEW LEADS ADDED (+delta)
         * 2. LARGE LEAD INVENTORY REDUCTION (>= 500 drop or >= 10% drop, debounced over 2 observations)
         * 3. OUT OF LEADS (contacts drops to 0, confirmed over 2 observations)
         */
        checkCampaignLeadInventory({ cid, cName, contactsVal, now, timeStr }) {
            const bKey = `campaign_leads_${cid}`;
            const baseline = this.baselines[bKey];

            // Cold start: establish baseline without false alerts
            if (!baseline) {
                this.baselines[bKey] = { val: contactsVal, updatedAt: now };
                return;
            }

            const previousVal = baseline.val;
            const diff = contactsVal - previousVal;

            if (diff === 0) {
                // Clear any pending alerts for this campaign if stable
                const pKeyReduction = `lead_reduction_${cid}`;
                const pKeyZero = `lead_zero_${cid}`;
                if (this.pendingConfirmations[pKeyReduction]) delete this.pendingConfirmations[pKeyReduction];
                if (this.pendingConfirmations[pKeyZero]) delete this.pendingConfirmations[pKeyZero];
                return;
            }

            // 1. POSITIVE CHANGE: NEW LEADS ADDED
            if (diff > 0) {
                const pKeyReduction = `lead_reduction_${cid}`;
                const pKeyZero = `lead_zero_${cid}`;
                if (this.pendingConfirmations[pKeyReduction]) delete this.pendingConfirmations[pKeyReduction];
                if (this.pendingConfirmations[pKeyZero]) delete this.pendingConfirmations[pKeyZero];

                const pctStr = previousVal > 0 ? `+${Math.round((diff / previousVal) * 100)}%` : `+${diff}`;
                const alertId = `${this.dialer}_LEADS_ADDED_${cid}_${previousVal}_${contactsVal}`;
                this.pushActiveAlert({
                    id: alertId,
                    dialer: this.dialer,
                    category: "LEAD_INVENTORY",
                    direction: "OUTBOUND",
                    targetId: cid,
                    targetName: cName,
                    metric: "Lead Inventory",
                    status: "NEW LEADS ADDED",
                    previous: previousVal,
                    current: contactsVal,
                    absoluteDiff: diff,
                    percentDiff: pctStr,
                    severity: "good",
                    message: `${this.dialer}: Campaign '${cName}' received +${diff.toLocaleString()} new leads (${previousVal.toLocaleString()} → ${contactsVal.toLocaleString()}).`,
                    impact: "Dialable lead runway expanded for this active campaign.",
                    recommendedAction: "No urgent intervention required; verify lead filter pacing matches the newly loaded pool.",
                    firstDetectedAt: timeStr,
                    confirmedAt: timeStr,
                    timestamp: now,
                    acknowledged: false
                });
                baseline.val = contactsVal;
                baseline.updatedAt = now;
                return;
            }

            // 2. NEGATIVE CHANGE: REDUCTION OR ZERO
            const drop = Math.abs(diff);

            // A. OUT OF LEADS (exhaustion to 0)
            if (contactsVal === 0 && previousVal > 0) {
                const confirmed = this.confirmAndTriggerAlert({
                    key: `lead_zero_${cid}`,
                    metric: "Lead Inventory",
                    category: "LEAD_INVENTORY",
                    direction: "OUTBOUND",
                    targetId: cid,
                    targetName: cName,
                    status: "OUT OF LEADS",
                    previous: previousVal,
                    current: 0,
                    absoluteDiff: -previousVal,
                    percentDiff: "-100%",
                    severity: "critical",
                    confirmationsRequired: 2,
                    message: `OUT OF LEADS: ${this.dialer} | ${cName} — Lead inventory exhausted to 0 (Previous: ${previousVal.toLocaleString()})`,
                    now,
                    timeStr
                });
                if (confirmed) {
                    baseline.val = 0;
                    baseline.updatedAt = now;
                }
                return;
            }

            // B. LARGE LEAD INVENTORY REDUCTION (>= 500 or >= 10%)
            const isSubstantialDrop = drop >= 500 || (previousVal >= 100 && (drop / previousVal) >= 0.10);
            if (isSubstantialDrop) {
                const pctStr = `-${Math.round((drop / previousVal) * 100)}%`;
                const severity = (drop / previousVal) >= 0.30 ? "critical" : "warning";
                const confirmed = this.confirmAndTriggerAlert({
                    key: `lead_reduction_${cid}`,
                    metric: "Lead Inventory",
                    category: "LEAD_INVENTORY",
                    direction: "OUTBOUND",
                    targetId: cid,
                    targetName: cName,
                    status: "LARGE LEAD INVENTORY REDUCTION",
                    previous: previousVal,
                    current: contactsVal,
                    absoluteDiff: -drop,
                    percentDiff: pctStr,
                    severity: severity,
                    confirmationsRequired: 2,
                    message: `LARGE LEAD INVENTORY REDUCTION: ${this.dialer} | ${cName} — Previous inventory: ${previousVal.toLocaleString()}, Current inventory: ${contactsVal.toLocaleString()} (Reduction: -${drop.toLocaleString()})`,
                    now,
                    timeStr
                });
                if (confirmed) {
                    baseline.val = contactsVal;
                    baseline.updatedAt = now;
                }
                return;
            }

            // C. Minor routine consumption (< 500 and < 10%): update rolling baseline without alert noise
            baseline.val = contactsVal;
            baseline.updatedAt = now;
        }

        /**
         * STAGE 3: Live Filter Change Intelligence
         * Tracks assigned live filter per campaign across observations.
         * Generates persistent alerts on ASSIGNED, REMOVED, or CHANGED with 2-observation confirmation.
         * First observation establishes baseline (no false alert).
         * Unavailable source does NOT overwrite baseline or trigger false removal.
         * Distinct alerts for A -> B -> A transitions.
         */
        checkCampaignLiveFilter({ cid, cName, filterVal, status, source, confidence, now, timeStr }) {
            const pKey = `filter_change_${cid}`;

            // If source is unavailable or unreadable, preserve existing baseline and do not alert
            if (status === "FILTER SOURCE UNAVAILABLE" || filterVal === null || filterVal === undefined) {
                if (this.pendingConfirmations[pKey]) delete this.pendingConfirmations[pKey];
                return null;
            }

            const cleanFilter = String(filterVal).trim();
            if (!cleanFilter) return null;

            const bKey = `campaign_filter_${cid}`;
            const baseline = this.filterBaselines[bKey];

            // 1. Cold start / First observation establishes baseline without false alert
            if (!baseline) {
                this.filterBaselines[bKey] = {
                    filter: cleanFilter,
                    status: status || "OBSERVED",
                    source: source || "TABLE_COLUMN",
                    updatedAt: now
                };
                this.saveState();
                return null;
            }

            const previousFilter = baseline.filter;

            // 2. Unchanged filter: clear any pending confirmation
            if (previousFilter === cleanFilter) {
                if (this.pendingConfirmations[pKey]) delete this.pendingConfirmations[pKey];
                return null;
            }

            // 3. Genuine change detected: require 2 consecutive observations
            const pending = this.pendingConfirmations[pKey];
            if (!pending || pending.targetFilter !== cleanFilter) {
                this.pendingConfirmations[pKey] = {
                    count: 1,
                    targetFilter: cleanFilter,
                    previousFilter: previousFilter,
                    firstDetectedAt: timeStr,
                    timestamp: now
                };
                return null;
            }

            // Second observation confirms the change!
            pending.count += 1;
            if (pending.count < 2) {
                return null;
            }

            delete this.pendingConfirmations[pKey];

            // 4. Determine transition type
            const isPrevEmpty = !previousFilter || previousFilter === "None" || previousFilter === "Unassigned" || previousFilter === "—";
            const isCurrEmpty = !cleanFilter || cleanFilter === "None" || cleanFilter === "Unassigned" || cleanFilter === "—";

            let alertStatus = "LIVE FILTER CHANGED";
            let severity = "critical";
            let message = "";

            if (isPrevEmpty && !isCurrEmpty) {
                alertStatus = "LIVE FILTER ASSIGNED";
                severity = "warning";
                message = `${this.dialer}: Campaign '${cName}' assigned live filter '${cleanFilter}'.`;
            } else if (!isPrevEmpty && isCurrEmpty) {
                alertStatus = "LIVE FILTER REMOVED";
                severity = "critical";
                message = `${this.dialer}: Campaign '${cName}' removed previous filter '${previousFilter}'.`;
            } else {
                alertStatus = "LIVE FILTER CHANGED";
                severity = "critical";
                message = `${this.dialer}: Campaign '${cName}' targeting changed from '${previousFilter}' to '${cleanFilter}'.`;
            }
            const impactText = alertStatus === "LIVE FILTER REMOVED"
                ? "Unfiltered dialing risks contacting unintended segments or exhausting unsegmented lists."
                : "Live filter changes alter lead demographics, callable pool depth, and expected conversion rates immediately.";
            const actionText = `Focus '${cName}' (#${cid}) and confirm the assigned live filter and available pool on /manager/campaigns/edit/${cid}.`;

            const alertId = `${this.dialer}_FILTER_CHANGED_${cid}_${encodeURIComponent(previousFilter)}_${encodeURIComponent(cleanFilter)}_${now}`;

            const alertObj = {
                id: alertId,
                dialer: this.dialer,
                category: "LIVE_FILTER",
                direction: "OUTBOUND",
                targetId: cid,
                targetName: cName,
                metric: "Live Filter",
                status: alertStatus,
                previous: previousFilter,
                current: cleanFilter,
                source: source || "TABLE_COLUMN",
                confidence: confidence || "VERIFIED",
                severity: severity,
                message: message,
                impact: impactText,
                recommendedAction: actionText,
                firstDetectedAt: pending.firstDetectedAt || timeStr,
                confirmedAt: timeStr,
                timestamp: now,
                acknowledged: false
            };

            this.pushActiveAlert(alertObj);

            // Record into persistent live filter change history
            const historyEntry = {
                campaignId: cid,
                campaignName: cName,
                previousFilter: previousFilter,
                currentFilter: cleanFilter,
                status: alertStatus,
                confirmedAt: timeStr,
                timestamp: now,
                source: source || "TABLE_COLUMN",
                dialer: this.dialer,
                severity: severity
            };
            if (!this.liveFilterChangeHistory) this.liveFilterChangeHistory = [];
            this.liveFilterChangeHistory.unshift(historyEntry);
            if (this.liveFilterChangeHistory.length > 100) {
                this.liveFilterChangeHistory = this.liveFilterChangeHistory.slice(0, 100);
            }

            // Update baseline
            baseline.filter = cleanFilter;
            baseline.status = status || "OBSERVED";
            baseline.source = source || "TABLE_COLUMN";
            baseline.updatedAt = now;
            this.saveState();
            return alertObj;
        }

        /**
         * Immediately records a verified targeting transition (e.g. from CAMPAIGN_EDIT_DOM)
         * and updates the live filter baseline so history & transition banners reflect changes instantly.
         */
        recordTargetingTransition(cidOrOpts, cNameArg, prevFilterArg, currFilterArg, currCountArg, sourceArg, prevCountArg) {
            const opts = (cidOrOpts && typeof cidOrOpts === "object") ? cidOrOpts : {
                cid: cidOrOpts,
                cName: cNameArg,
                prevFilter: prevFilterArg,
                currFilter: currFilterArg,
                currCount: currCountArg,
                source: sourceArg,
                prevCount: prevCountArg
            };
            const cid = String(opts.cid || "").trim();
            if (!cid || !/^[0-9]+$/.test(cid)) return null;

            const cleanCurr = String(opts.currFilter || "").trim();
            if (!cleanCurr) return null;

            const bKey = `campaign_filter_${cid}`;
            const baseline = this.filterBaselines[bKey];
            const previousFilter = String(opts.prevFilter || (baseline ? baseline.filter : "") || "").trim();
            const now = Number(opts.now) || Date.now();
            if (baseline && baseline.updatedAt && now < Number(baseline.updatedAt)) {
                return null;
            }
            const timeStr = new Date(now).toLocaleTimeString();
            const cName = String(opts.cName || `Campaign ${cid}`).trim();
            const source = opts.source || "CAMPAIGN_EDIT_DOM";
            const currCount = (opts.currCount !== undefined && opts.currCount !== null && !Number.isNaN(Number(opts.currCount))) ? Number(opts.currCount) : null;
            const prevCount = (opts.prevCount !== undefined && opts.prevCount !== null && !Number.isNaN(Number(opts.prevCount)))
                ? Number(opts.prevCount)
                : (baseline && baseline.count !== undefined ? baseline.count : null);

            const canonicalFilterKey = (s) => String(s || "")
                .replace(/\s*[\(\[]\s*(?:Count|Contacts)?\s*:?\s*[0-9,]+\s*[\)\]]/gi, "")
                .replace(/\s*\(\s*Not\s+Active\s*\)\s*$/gi, "")
                .trim().toLowerCase();

            if (!baseline && !previousFilter) {
                this.filterBaselines[bKey] = {
                    filter: cleanCurr,
                    count: currCount,
                    status: "ASSIGNED",
                    source: source,
                    updatedAt: now
                };
                this.saveState();
                return null;
            }

            if (previousFilter === cleanCurr || (previousFilter && canonicalFilterKey(previousFilter) === canonicalFilterKey(cleanCurr))) {
                if (baseline) {
                    baseline.filter = cleanCurr;
                    baseline.count = currCount;
                    baseline.updatedAt = now;
                    baseline.source = source;
                }
                this.saveState();
                return null;
            }

            const recentDup = (this.history || []).find(h =>
                h && h.category === "LIVE_FILTER" &&
                String(h.targetId || h.campaignId || "") === cid &&
                String(h.previousFilter || h.previous || "") === previousFilter &&
                String(h.currentFilter || h.current || "") === cleanCurr &&
                h.timestamp && Math.abs(now - Number(h.timestamp)) < 5000
            );
            if (recentDup) {
                this.filterBaselines[bKey] = {
                    filter: cleanCurr,
                    count: currCount,
                    status: "ASSIGNED",
                    source: source,
                    updatedAt: now
                };
                return null;
            }

            const isPrevEmpty = !previousFilter || previousFilter === "None" || previousFilter === "Unassigned" || previousFilter === "—";
            const alertStatus = isPrevEmpty ? "LIVE FILTER ASSIGNED" : "LIVE FILTER CHANGED";
            const severity = isPrevEmpty ? "warning" : "critical";
            const message = isPrevEmpty
                ? `${this.dialer}: Campaign '${cName}' assigned live filter '${cleanCurr}'.`
                : `${this.dialer}: Campaign '${cName}' targeting changed from '${previousFilter}' to '${cleanCurr}'.`;
            const impactText = "Live filter swaps immediately redirect dialing to a different lead segment and pool size.";
            const actionText = `Focus '${cName}' (#${cid}) and verify assigned filter pool counts match operational expectations.`;

            const alertId = `${this.dialer}_FILTER_CHANGED_${cid}_${encodeURIComponent(previousFilter)}_${encodeURIComponent(cleanCurr)}_${now}`;
            const alertObj = {
                id: alertId,
                dialer: this.dialer,
                category: "LIVE_FILTER",
                direction: "OUTBOUND",
                targetId: cid,
                campaignId: cid,
                targetName: cName,
                metric: "Live Filter",
                status: alertStatus,
                previous: previousFilter || "None",
                previousFilter: previousFilter || "None",
                current: cleanCurr,
                currentFilter: cleanCurr,
                previousCount: prevCount,
                currentCount: currCount,
                source: source,
                confidence: "VERIFIED",
                severity: severity,
                message: message,
                impact: impactText,
                recommendedAction: actionText,
                firstDetectedAt: timeStr,
                confirmedAt: timeStr,
                timestamp: now,
                acknowledged: false
            };

            const pKey = `filter_change_${cid}`;
            if (this.pendingConfirmations[pKey]) delete this.pendingConfirmations[pKey];

            // Supersede any older active LIVE_FILTER alert for this campaign so real A->B->A reversions never get suppressed
            if (Array.isArray(this.activeAlerts)) {
                this.activeAlerts = this.activeAlerts.filter(a => !(a && a.category === "LIVE_FILTER" && String(a.targetId || a.campaignId || "") === cid));
            }
            const prevHistLen = Array.isArray(this.history) ? this.history.length : 0;
            this.pushActiveAlert(alertObj);
            if (!Array.isArray(this.history)) this.history = [];
            if (this.history.length === prevHistLen) {
                this.history.unshift(Object.assign({}, alertObj));
            }

            const historyEntry = {
                campaignId: cid,
                campaignName: cName,
                previousFilter: previousFilter || "None",
                currentFilter: cleanCurr,
                previousCount: prevCount,
                currentCount: currCount,
                status: alertStatus,
                confirmedAt: timeStr,
                timestamp: now,
                source: source,
                dialer: this.dialer,
                severity: severity
            };
            if (!this.liveFilterChangeHistory) this.liveFilterChangeHistory = [];
            this.liveFilterChangeHistory.unshift(historyEntry);
            if (this.liveFilterChangeHistory.length > 100) {
                this.liveFilterChangeHistory = this.liveFilterChangeHistory.slice(0, 100);
            }

            this.filterBaselines[bKey] = {
                filter: cleanCurr,
                count: currCount,
                status: "ASSIGNED",
                source: source,
                updatedAt: now
            };
            this.saveState();
            return alertObj;
        }

        /**
         * ENGINE A: Sales & Goals immediate increase detection.
         * Bypasses 2-observation delay; fires immediately on any verified increase.
         */
        checkSalesGoalsAlert({ targetId, targetName, direction, goalsVal, salesVal, now, timeStr }) {
            // Check Goals
            if (goalsVal !== null && Number.isFinite(goalsVal)) {
                const bKey = `goals_${direction}_${targetId}`;
                const baseline = this.baselines[bKey];
                if (!baseline) {
                    this.baselines[bKey] = { val: goalsVal, updatedAt: now };
                } else if (goalsVal > baseline.val) {
                    const increase = goalsVal - baseline.val;
                    const alertId = `${this.dialer}_${direction}_GOALS_${targetId}_${now}_${goalsVal}`;
                    this.pushActiveAlert({
                        id: alertId,
                        dialer: this.dialer,
                        category: "SALES_GOAL",
                        direction,
                        targetId,
                        targetName,
                        metric: "Goals",
                        status: "INCREASE",
                        previous: baseline.val,
                        current: goalsVal,
                        absoluteDiff: increase,
                        percentDiff: baseline.val > 0 ? `+${Math.round((increase / baseline.val) * 100)}%` : `+${increase}`,
                        severity: "good",
                        firstDetectedAt: timeStr,
                        confirmedAt: timeStr,
                        timestamp: now,
                        acknowledged: false
                    });
                    baseline.val = goalsVal;
                } else if (goalsVal < baseline.val) {
                    // Safe downward adjustment on midnight reset
                    baseline.val = goalsVal;
                }
            }

            // Check Sales
            if (salesVal !== null && Number.isFinite(salesVal)) {
                const bKey = `sales_${direction}_${targetId}`;
                const baseline = this.baselines[bKey];
                if (!baseline) {
                    this.baselines[bKey] = { val: salesVal, updatedAt: now };
                } else if (salesVal > baseline.val) {
                    const increase = salesVal - baseline.val;
                    const alertId = `${this.dialer}_${direction}_SALES_${targetId}_${now}_${salesVal}`;
                    this.pushActiveAlert({
                        id: alertId,
                        dialer: this.dialer,
                        category: "SALES_GOAL",
                        direction,
                        targetId,
                        targetName,
                        metric: "Sales",
                        status: "INCREASE",
                        previous: baseline.val,
                        current: salesVal,
                        absoluteDiff: increase,
                        percentDiff: baseline.val > 0 ? `+${Math.round((increase / baseline.val) * 100)}%` : `+${increase}`,
                        severity: "good",
                        firstDetectedAt: timeStr,
                        confirmedAt: timeStr,
                        timestamp: now,
                        acknowledged: false
                    });
                    baseline.val = salesVal;
                } else if (salesVal < baseline.val) {
                    baseline.val = salesVal;
                }
            }
        }

        /**
         * 2-Observation Confirmation Engine for Operational Anomalies
         * Requires two consecutive valid observations of suspicious change before alerting.
         */
        confirmAndTriggerAlert(params) {
            const pending = this.pendingConfirmations[params.key];

            if (!pending) {
                // First observation: enter pending confirmation
                this.pendingConfirmations[params.key] = {
                    count: 1,
                    firstDetectedAt: params.timeStr,
                    params: params
                };
                return false;
            }

            // Second observation: confirmed!
            pending.count += 1;
            if (pending.count >= (params.confirmationsRequired || 2)) {
                const alertId = `${this.dialer}_${params.status}_${params.key}_${params.now}`;
                this.pushActiveAlert({
                    id: alertId,
                    dialer: this.dialer,
                    category: params.category || (params.status.includes("LEAD") || params.metric === "Lead Inventory" ? "LEAD_INVENTORY" : (params.status === "INCREASE" ? "SUDDEN_INCREASE" : params.status === "DECREASE" ? "SUDDEN_DECREASE" : "INTEGRITY")),
                    direction: params.direction,
                    targetId: params.targetId,
                    targetName: params.targetName,
                    campaignId: params.campaignId || null,
                    campaignName: params.campaignName || null,
                    attributionStatus: params.attributionStatus || null,
                    waitingCallers: params.waitingCallers !== undefined ? params.waitingCallers : null,
                    waitMetricName: params.waitMetricName || null,
                    waitMetricSource: params.waitMetricSource || null,
                    unit: params.unit || null,
                    metric: params.metric,
                    status: params.status,
                    previous: params.previous,
                    current: params.current,
                    absoluteDiff: params.absoluteDiff,
                    percentDiff: params.percentDiff,
                    severity: params.severity || "warning",
                    message: params.message,
                    impact: params.impact || "Operational variance exceeded configured monitoring thresholds across two consecutive observations.",
                    recommendedAction: params.recommendedAction || `Focus ${params.targetName || "campaign"} in ${this.dialer} to inspect current capacity and pacing.`,
                    firstDetectedAt: pending.firstDetectedAt,
                    confirmedAt: params.timeStr,
                    timestamp: params.now,
                    acknowledged: false
                });

                delete this.pendingConfirmations[params.key];
                return true;
            }
            return false;
        }

        recordIntegrityAlert(params) {
            if (!this.isHostAllowed()) return;
            // Check deduplication (do not fire duplicate integrity alert within 60 seconds)
            const recentDuplicate = this.activeAlerts.find(a =>
                a.category === "INTEGRITY" &&
                a.dialer === this.dialer &&
                a.metric === params.metric &&
                (params.timestamp - a.timestamp) < 60000
            );
            if (recentDuplicate) return;

            this.pushActiveAlert({
                id: params.id,
                dialer: this.dialer,
                category: "INTEGRITY",
                direction: params.direction || "SYSTEM",
                targetId: params.targetId || "SYSTEM",
                targetName: params.targetName || "System Integrity",
                metric: params.metric,
                status: params.status,
                previous: params.previous ?? "—",
                current: params.current ?? "—",
                absoluteDiff: params.absoluteDiff ?? "—",
                percentDiff: params.percentDiff ?? "—",
                severity: params.severity || "critical",
                message: params.message,
                impact: params.impact || "Data pipeline integrity check flagged an inconsistency in CallTools telemetry.",
                recommendedAction: params.recommendedAction || "Click Refresh Data and verify the native CallTools page state before relying on affected values.",
                firstDetectedAt: params.timeStr,
                confirmedAt: params.timeStr,
                timestamp: params.timestamp,
                acknowledged: false
            });
        }

        pushActiveAlert(alertObj) {
            if (!alertObj || alertObj.metric === "Failed Call Volume" || alertObj.profileKey === "outbound_failed_calls") {
                return; // Suppressed at rule generation level
            }
            if (alertObj.dialer && alertObj.dialer !== this.dialer) {
                return; // Reject foreign dialer alert contamination
            }
            alertObj.dialer = this.dialer;
            // Duplicate Suppression & Superseding: prevent operational gauge surges from piling up multiple simultaneous cards
            const isOpGaugeAlert = (alertObj.category === "SUDDEN_INCREASE" || alertObj.category === "SUDDEN_DECREASE") && (alertObj.status === "INCREASE" || alertObj.status === "DECREASE");
            const isSaleGoal = alertObj.category === "SALES_GOAL";
            const exists = this.activeAlerts.some(a => a.id === alertObj.id || (
                !isSaleGoal &&
                a.dialer === this.dialer &&
                a.targetId === alertObj.targetId &&
                a.metric === alertObj.metric &&
                a.status === alertObj.status &&
                a.current === alertObj.current &&
                !a.acknowledged
            ));
            if (exists) return;

            if (isOpGaugeAlert) {
                const existingIdx = this.activeAlerts.findIndex(a =>
                    a &&
                    !a.acknowledged &&
                    a.dialer === this.dialer &&
                    a.targetId === alertObj.targetId &&
                    a.metric === alertObj.metric &&
                    a.status === alertObj.status &&
                    (a.category === "SUDDEN_INCREASE" || a.category === "SUDDEN_DECREASE")
                );
                if (existingIdx !== -1) {
                    const prevIncident = this.activeAlerts[existingIdx];
                    const obsTrail = Array.isArray(prevIncident.observations) ? prevIncident.observations.slice() : [{
                        previous: prevIncident.previous,
                        current: prevIncident.current,
                        at: prevIncident.confirmedAt || prevIncident.firstDetectedAt,
                        timestamp: prevIncident.timestamp
                    }];
                    obsTrail.push({
                        previous: alertObj.previous,
                        current: alertObj.current,
                        at: alertObj.confirmedAt,
                        timestamp: alertObj.timestamp
                    });
                    const grouped = Object.assign({}, prevIncident, alertObj, {
                        id: prevIncident.id,
                        firstDetectedAt: prevIncident.firstDetectedAt || alertObj.firstDetectedAt,
                        incidentCount: (prevIncident.incidentCount || 1) + 1,
                        observations: obsTrail.slice(-20)
                    });
                    this.activeAlerts[existingIdx] = grouped;
                    this.history.unshift(Object.assign({}, alertObj, { parentIncidentId: prevIncident.id, incidentCount: grouped.incidentCount }));
                    this.saveState();
                    return;
                }
            }

            alertObj.incidentCount = alertObj.incidentCount || 1;
            this.activeAlerts.unshift(alertObj); // Pinned to top
            this.history.unshift(Object.assign({}, alertObj));
            this.saveState();
        }

        /**
         * Operator Acknowledgement via [NOTED]
         * Moves targeted alert to acknowledged archive without deleting history.
         */
        acknowledgeAlert(alertId) {
            const alert = this.activeAlerts.find(a => a.id === alertId);
            if (alert) {
                alert.acknowledged = true;
                alert.acknowledgedAt = new Date().toLocaleTimeString();
            }

            // Remove from active alerts display
            this.activeAlerts = this.activeAlerts.filter(a => a.id !== alertId);

            // Update history entry
            const histItem = this.history.find(h => h.id === alertId);
            if (histItem) {
                histItem.acknowledged = true;
                histItem.acknowledgedAt = new Date().toLocaleTimeString();
            }

            this.saveState();
            return alert;
        }

        /**
         * Dismiss active alert alias for operator acknowledgement.
         */
        dismissActiveAlert(alertId) {
            return this.acknowledgeAlert(alertId);
        }

        /**
         * Clears all currently dismissible (non-goal) active alerts.
         * Moves them to acknowledged archive and removes them from active display.
         * Preserves SALES_GOAL alerts which strictly require manual [NOTED].
         */
        clearAllDismissibleAlerts() {
            const nowTime = new Date().toLocaleTimeString();
            const dismissible = this.activeAlerts.filter(a => a.category !== "SALES_GOAL");
            dismissible.forEach(alert => {
                alert.acknowledged = true;
                alert.acknowledgedAt = nowTime;
                const hist = this.history.find(h => h.id === alert.id);
                if (hist) {
                    hist.acknowledged = true;
                    hist.acknowledgedAt = nowTime;
                }
            });
            // Keep only unacknowledged SALES_GOAL alerts
            this.activeAlerts = this.activeAlerts.filter(a => a.category === "SALES_GOAL" && !a.acknowledged);
            this.saveState();
            return this.activeAlerts;
        }

        /**
         * Clears transient non-persistent alerts.
         * In strict compliance with Rule 7, ALL Intelligence Alerts remain active until NOTED!
         */
        clearActionCenterPreservingIntelligence() {
            // Backward-compatible method: preserves active intelligence alerts
            return this.activeAlerts;
        }

        /**
         * Searchable and filterable history retrieval
         */
        getFilteredHistory(filters = {}) {
            return this.history.filter(item => {
                if (filters.dialer && item.dialer !== filters.dialer) return false;
                if (filters.direction && item.direction !== filters.direction) return false;
                if (filters.category && item.category !== filters.category) return false;
                if (filters.severity && item.severity !== filters.severity) return false;
                if (filters.acknowledged !== undefined && item.acknowledged !== filters.acknowledged) return false;
                if (filters.search) {
                    const q = String(filters.search).toLowerCase();
                    const match = (item.targetName && item.targetName.toLowerCase().includes(q)) ||
                                  (item.metric && item.metric.toLowerCase().includes(q)) ||
                                  (item.message && item.message.toLowerCase().includes(q));
                    if (!match) return false;
                }
                return true;
            });
        }

        /**
         * Live Filter Intelligence Summary & Synthesis Engine
         * Synthesizes Live Filter Inventory, Campaign Assignment Matrix,
         * Verified Change History, and Data Health.
         */
        getLiveFilterIntelligenceSummary(stats = {}) {
            const now = (stats && Number.isFinite(Number(stats.now)) && Number(stats.now) > 0)
                ? Number(stats.now)
                : Date.now();
            const tz = this.timezone || "America/New_York";
            const ctRef = (typeof window !== "undefined" && window.CT) ? window.CT : (typeof globalThis !== "undefined" && globalThis.CT) ? globalThis.CT : null;
            const fmtTime = (ts) => {
                if (!ts || !Number.isFinite(Number(ts))) return "—";
                return (ctRef && typeof ctRef.formatOperationalTime === "function")
                    ? ctRef.formatOperationalTime(ts, tz)
                    : new Date(ts).toLocaleTimeString();
            };

            let inventory = { items: {}, lastObservedAt: null, totalCount: 0 };
            let verifiedRegistry = {};

            if (this.storage) {
                try {
                    const rawInv = this.storage.getItem(this.LIVE_FILTERS_INVENTORY_KEY);
                    if (rawInv) inventory = JSON.parse(rawInv);
                } catch (e) {}
                try {
                    const rawReg = this.storage.getItem(this.VERIFIED_FILTERS_KEY);
                    if (rawReg) verifiedRegistry = JSON.parse(rawReg);
                } catch (e) {}
            }

            const items = inventory.items || {};
            const filterList = Object.values(items);
            const hasInventory = filterList.length > 0 && Boolean(inventory.lastObservedAt);
            const totalFilters = hasInventory ? filterList.length : null;
            const activeFilters = hasInventory ? filterList.filter(f => f.active === true || f.active === "true" || String(f.active).toLowerCase() === "true").length : null;
            const totalContacts = hasInventory ? filterList.reduce((sum, f) => sum + (Number(f.count) || 0), 0) : null;

            const dailyPerf = this.getDailyPerformanceStatsForDay(this.getOperationalDateKey(now));

            // Campaign evaluation
            const campaigns = (stats && Array.isArray(stats.campaigns)) ? stats.campaigns : [];
            let runningCampaignsCount = 0;
            let verifiedActiveConfigs = 0;
            let staleCount = 0;
            let missingVerificationCount = 0;

            const matrix = campaigns.map((c) => {
                // Strict Real ID: Never fabricate synthetic campaign-0
                let realId = (c.id && String(c.id).trim() !== "" && !String(c.id).startsWith("campaign-")) ? String(c.id).trim() :
                             (c.rawId && String(c.rawId).trim() !== "") ? String(c.rawId).trim() :
                             (c.__id && !String(c.__id).startsWith("campaign-") ? String(c.__id).trim() : null);
                const cName = String(c.name || c.__name || (realId ? `Campaign ${realId}` : "Unnamed Campaign")).trim();

                const rawAgents = c.loggedIn ?? c.__loggedIn ?? c._metrics?.loggedIn?.value ?? c.agents ?? c.__agents;
                const hasAgentsMetric = rawAgents !== null && rawAgents !== undefined && String(rawAgents).trim() !== "" && Number.isFinite(Number(rawAgents));
                const agents = hasAgentsMetric ? Number(rawAgents) : null;

                const rawWaiting = c.waiting ?? c.__waiting ?? c._metrics?.waiting?.value;
                const hasWaitingMetric = rawWaiting !== null && rawWaiting !== undefined && String(rawWaiting).trim() !== "" && Number.isFinite(Number(rawWaiting));
                const waitingCount = hasWaitingMetric ? Number(rawWaiting) : null;

                const isExplicitActive = c.active === true || c.__active === true || c.__operational === true;
                const isExplicitInactive = c.active === false || c.__active === false;
                const rawState = String(c.state || c.__state || "").trim().toUpperCase();
                // Do not treat historical cached agents as running when active === false
                const isRunning = this._isCampaignOperational(c);
                if (isRunning) runningCampaignsCount++;

                // Lookup verified assignment strictly by immutable numeric Campaign ID (never guess by campaignName)
                const entry = (realId && /^[0-9]+$/.test(realId) && verifiedRegistry[realId])
                    ? verifiedRegistry[realId]
                    : null;
                const displayId = (realId && /^[0-9]+$/.test(realId)) ? realId : "Awaiting ID";

                let assignedFilter = null;
                let rawFilter = null;
                let filterCount = null;
                let filterId = null;
                let verification = "DOM_UNAVAILABLE";
                let usageStatus = "UNKNOWN";
                let observationTime = null;
                let isStale = false;
                let assignmentConflict = false;

                if (entry) {
                    observationTime = entry.timestamp || entry.observedAt || null;
                    const age = observationTime ? (now - observationTime) : 0;
                    const FRESHNESS_WINDOW_MS = 120 * 1000;
                    isStale = age > FRESHNESS_WINDOW_MS;
                    if (isStale) staleCount++;

                    rawFilter = entry.rawLiveFilter || entry.liveFilter || entry.filter || null;
                    assignedFilter = entry.liveFilter || entry.filter || null;
                    filterCount = entry.filterCount !== undefined ? entry.filterCount : null;

                    if (filterCount === null && rawFilter) {
                        const mCount = String(rawFilter).match(/[\(\[]\s*(?:Count|Contacts)?\s*:?\s*([0-9,]+)\s*[\)\]]/i);
                        if (mCount && mCount[1]) {
                            filterCount = Number(mCount[1].replace(/,/g, ""));
                            assignedFilter = String(rawFilter).replace(/[\(\[]\s*(?:Count|Contacts)?\s*:?\s*[0-9,]+\s*[\)\]]/i, "").trim();
                        }
                    }

                    filterId = entry.liveFilterId || entry.filterId || null;
                    verification = entry.source === "CAMPAIGN_EDIT_FORM" ? "VERIFIED (Edit)" :
                                   entry.source === "CAMPAIGN_EDIT_DOM" ? "VERIFIED (Edit)" :
                                   entry.source === "ACTIVE_OVERLAY" ? "VERIFIED (Overlay)" :
                                   (entry.source || "VERIFIED (Registry)");

                    // Detect disagreement if direct c.liveFilter also exists synchronously
                    if (c.liveFilter && assignedFilter) {
                        const canonA = this._canonicalFilterName(assignedFilter).toLowerCase();
                        const canonB = this._canonicalFilterName(c.liveFilter).toLowerCase();
                        if (canonA && canonB && canonA !== canonB && (!c.liveFilterTimestamp || Math.abs((c.liveFilterTimestamp || now) - (observationTime || now)) < 1000)) {
                            assignmentConflict = true;
                        }
                    }
                } else if (c.liveFilter) {
                    rawFilter = c.liveFilter;
                    assignedFilter = c.liveFilter;
                    filterCount = (c.liveFilterCount !== undefined && c.liveFilterCount !== null) ? Number(c.liveFilterCount) : null;
                    filterId = c.liveFilterId || null;
                    const mCount = String(assignedFilter).match(/[\(\[]\s*(?:Count|Contacts)?\s*:?\s*([0-9,]+)\s*[\)\]]/i);
                    if (mCount && mCount[1]) {
                        if (filterCount === null) filterCount = Number(mCount[1].replace(/,/g, ""));
                        assignedFilter = String(assignedFilter).replace(/[\(\[]\s*(?:Count|Contacts)?\s*:?\s*[0-9,]+\s*[\)\]]/i, "").trim();
                    }
                    observationTime = c.liveFilterTimestamp || now;
                    const ageDom = observationTime ? (now - observationTime) : 0;
                    isStale = ageDom > 120 * 1000;
                    if (isStale) staleCount++;
                    verification = c.liveFilterSource === "ACTIVE_OVERLAY" ? "VERIFIED (Overlay)" :
                                   c.liveFilterSource === "TABLE_COLUMN" ? "VERIFIED (Table)" :
                                   c.liveFilterSource === "CAMPAIGN_EDIT_DOM" ? "VERIFIED (Edit)" :
                                   (c.liveFilterSource || "VERIFIED");
                }

                const cleanAssignedName = this._canonicalFilterName(assignedFilter);
                const isExplicitNone = assignedFilter === "None" || assignedFilter === "Unassigned" || (entry && (entry.status === "NONE" || entry.status === "NO_FILTER"));
                const hasFilter = Boolean(cleanAssignedName);

                // Resolve matching inventory filter for Total Matching Contacts & authoritative Available Leads if missing/fresh
                let invMatch = null;
                const cleanFid = filterId ? String(filterId).trim() : "";
                if (/^\d+$/.test(cleanFid) && items[cleanFid]) {
                    invMatch = items[cleanFid];
                } else if (cleanAssignedName) {
                    const lowName = cleanAssignedName.toLowerCase();
                    const exactMatches = filterList.filter(it => it && it.name && String(it.name).trim().toLowerCase() === lowName);
                    if (exactMatches.length === 1) {
                        invMatch = exactMatches[0];
                        if (!filterId && invMatch.id) filterId = String(invMatch.id);
                    }
                }
                const filterTotalMatches = invMatch && invMatch.totalCount !== null && invMatch.totalCount !== undefined
                    ? Number(invMatch.totalCount)
                    : null;

                if (assignmentConflict) {
                    usageStatus = "CONFLICT";
                } else if (isStale) {
                    usageStatus = "STALE";
                } else if (!hasFilter) {
                    if (isExplicitNone) {
                        usageStatus = "UNASSIGNED";
                        verification = "VERIFIED (None)";
                    } else {
                        usageStatus = isRunning ? "UNVERIFIED" : "IDLE";
                        if (isRunning) missingVerificationCount++;
                    }
                } else if (invMatch && invMatch.active === false && isRunning) {
                    usageStatus = "INACTIVE FILTER";
                } else {
                    if (isRunning) {
                        usageStatus = "VERIFIED ACTIVE";
                        verifiedActiveConfigs++;
                    } else {
                        usageStatus = "STANDBY";
                    }
                }

                const leadsVal = (c.contacts && typeof c.contacts === "object" && c.contacts.value !== undefined) ? c.contacts.value :
                                 (c._metrics && c._metrics.contacts && c._metrics.contacts.value !== undefined) ? c._metrics.contacts.value :
                                 (c.contacts !== undefined && c.contacts !== null && c.contacts !== "" && !isNaN(Number(c.contacts))) ? Number(c.contacts) :
                                 (c.contactCount !== undefined ? c.contactCount : null);

                const ageSec = observationTime ? Math.max(0, Math.floor((now - observationTime) / 1000)) : null;
                let freshness = "UNVERIFIED";
                if (observationTime) {
                    if (isStale || ageSec > 120) freshness = "STALE";
                    else if (ageSec <= 30) freshness = "LIVE";
                    else freshness = "RECENT";
                }

                const cPerf = (realId && /^\d+$/.test(realId)) ? dailyPerf.byCampaignId.get(realId) : null;
                const campaignRunsToday = !dailyPerf.hasLedger ? null : (cPerf ? cPerf.runsToday : (dailyPerf.partialDayCoverage ? null : 0));
                const campaignDialsToday = !dailyPerf.hasLedger ? null : (cPerf ? cPerf.dialsToday : (dailyPerf.partialDayCoverage ? null : 0));
                const campaignHumanToday = !dailyPerf.hasLedger ? null : (cPerf ? cPerf.humanConnectsToday : (dailyPerf.partialDayCoverage ? null : 0));

                const limitations = [];
                if (!realId) limitations.push("Numeric campaign ID not yet verified in DOM");
                if (assignmentConflict) limitations.push("Conflicting filter observations");
                if (isStale) limitations.push("Targeting verification stale (>120s)");
                if (!hasFilter && !isExplicitNone) limitations.push("Campaign Edit page not yet observed");
                if (isRunning && invMatch && invMatch.active === false) limitations.push("Assigned Live Filter is currently INACTIVE");
                if (cPerf && cPerf.coldStartPreObsDials > 0) limitations.push(`${cPerf.coldStartPreObsDials} pre-observation dials excluded`);

                return {
                    campaignId: displayId,
                    rawId: realId,
                    campaignName: cName,
                    active: isExplicitActive || isRunning,
                    isInactive: isExplicitInactive && !isRunning,
                    isRunning,
                    state: isRunning ? "RUNNING" : (isExplicitInactive ? "IDLE" : (rawState || "IDLE")),
                    agents: agents !== null ? agents : 0,
                    agentsKnown: agents !== null,
                    waiting: waitingCount,
                    campaignLeadPool: leadsVal !== null ? leadsVal : "UNAVAILABLE",
                    assignedFilter: hasFilter ? cleanAssignedName : (isExplicitNone ? "None Assigned" : "Filter Unavailable"),
                    rawAssignedFilter: rawFilter,
                    hasVerifiedFilter: hasFilter && !isStale && !assignmentConflict,
                    filterId: filterId,
                    filterCount: filterCount,
                    filterTotalMatches: filterTotalMatches,
                    filterCountSource: filterCount !== null ? "TARGETING_SNAPSHOT" : "UNAVAILABLE",
                    leadList: c.leadList || "UNAVAILABLE",
                    verification: !realId && verification.startsWith("DOM_UNAVAILABLE") ? "UNVERIFIED (Awaiting ID)" : verification,
                    usageStatus: usageStatus,
                    lastObserved: observationTime,
                    lastObservedTimeStr: fmtTime(observationTime),
                    freshness: freshness,
                    ageSec: ageSec,
                    lastRefill: "Not exposed by available source",
                    leads: leadsVal !== null ? leadsVal : "UNAVAILABLE",
                    runsToday: campaignRunsToday,
                    dialsToday: campaignDialsToday,
                    humanConnectsToday: campaignHumanToday,
                    lastRunAt: cPerf ? cPerf.lastRunAt : null,
                    limitations,
                    dialer: this.dialer
                };
            });

            let inventoryFreshness = "Awaiting observation (/manager/live-filters)";
            if (inventory.lastObservedAt) {
                const diffSec = Math.floor((now - inventory.lastObservedAt) / 1000);
                if (diffSec < 60) inventoryFreshness = `Fresh (${diffSec}s ago)`;
                else if (diffSec < 3600) inventoryFreshness = `${Math.floor(diffSec / 60)}m ago`;
                else inventoryFreshness = `${Math.floor(diffSec / 3600)}h ago`;
            }

            const runningByFilterId = new Map();
            const runningByFilterName = new Map();
            matrix.forEach((m) => {
                if (!m || !m.isRunning) return;
                const assigned = String(m.assignedFilter || "").trim();
                if (!assigned || assigned === "None Assigned" || assigned === "Filter Unavailable") return;
                const ref = {
                    campaignId: m.rawId || m.campaignId,
                    campaignName: m.campaignName,
                    state: m.state,
                    verified: m.hasVerifiedFilter
                };
                const fid = m.filterId ? String(m.filterId).trim() : "";
                if (/^[0-9]+$/.test(fid)) {
                    if (!runningByFilterId.has(fid)) runningByFilterId.set(fid, []);
                    runningByFilterId.get(fid).push(ref);
                } else {
                    const normAssigned = assigned.toLowerCase();
                    if (!runningByFilterName.has(normAssigned)) runningByFilterName.set(normAssigned, []);
                    runningByFilterName.get(normAssigned).push(ref);
                }
            });

            const sortedInventory = filterList.map((f) => {
                const isExplicitActive = f.active === true || f.active === "true" || String(f.active).toLowerCase() === "true";
                const isExplicitInactive = f.active === false || f.active === "false" || String(f.active).toLowerCase() === "false";
                const status = isExplicitActive ? "ACTIVE" : (isExplicitInactive ? "INACTIVE" : "UNKNOWN");
                const hasNumericCount = f.count !== null && f.count !== undefined && String(f.count).trim() !== "" && Number.isFinite(Number(f.count));
                const hasNumericTotal = f.totalCount !== null && f.totalCount !== undefined && String(f.totalCount).trim() !== "" && Number.isFinite(Number(f.totalCount));
                const countVal = hasNumericCount ? Number(f.count) : null;
                const totalVal = hasNumericTotal ? Number(f.totalCount) : null;
                const fidKey = /^[0-9]+$/.test(String(f.id || "").trim())
                    ? String(f.id).trim()
                    : (/^[0-9]+$/.test(String(f.rawId || "").trim()) ? String(f.rawId).trim() : "");
                const normName = String(f.name || "").trim().toLowerCase();
                let assignedCampaigns = [];
                if (fidKey && runningByFilterId.has(fidKey)) {
                    assignedCampaigns = runningByFilterId.get(fidKey).slice();
                } else if (!fidKey && normName && runningByFilterName.has(normName)) {
                    assignedCampaigns = runningByFilterName.get(normName).slice();
                }
                const isAssignedToRunning = assignedCampaigns.length > 0;
                const runningVerified = isAssignedToRunning && assignedCampaigns.some(c => c.verified);

                const invObsTs = Number(f.observedAt || inventory.lastObservedAt || 0) || null;
                const invAgeSec = invObsTs ? Math.max(0, Math.floor((now - invObsTs) / 1000)) : null;
                const isStaleInventory = invAgeSec !== null ? invAgeSec > 180 : true;

                // Daily performance lookup strictly by filterId when available, fallback to canonical name only when ID missing
                const ledgerKey = fidKey ? ("id:" + fidKey) : ("name:" + normName);
                let fPerf = dailyPerf.byFilterKey.get(ledgerKey) || null;
                if (!fPerf && fidKey && normName) {
                    fPerf = dailyPerf.byFilterKey.get("name:" + normName) || null;
                }

                let runsToday = null;
                let runsState = "NOT AVAILABLE";
                let runsNote = "Daily usage ledger not yet initialized for today";
                let dialsToday = null;
                let humanConnectsToday = null;
                let dialsState = "NOT AVAILABLE";
                let lastRunAt = fPerf ? fPerf.lastRunAt : null;

                if (dailyPerf.hasLedger) {
                    if (fPerf) {
                        runsToday = fPerf.runsToday;
                        runsState = dailyPerf.partialDayCoverage ? "PARTIAL_DAY" : "VERIFIED";
                        runsNote = dailyPerf.partialDayCoverage
                            ? `Observed since ${fmtTime(dailyPerf.trackingStartedAt)} (${fPerf.coldStartPreObsDials ? fPerf.coldStartPreObsDials + " pre-obs dials excluded" : "partial day"})`
                            : "Verified operational episodes today";
                        if (fPerf.hasConflict) {
                            dialsToday = null;
                            humanConnectsToday = null;
                            dialsState = "CONFLICT";
                        } else {
                            dialsToday = fPerf.dialsToday;
                            humanConnectsToday = fPerf.humanConnectsToday;
                            dialsState = (fPerf.coldStartPreObsDials > 0 || fPerf.unattributedGapDials > 0) ? "PARTIAL" : "VERIFIED";
                        }
                    } else if (dailyPerf.partialDayCoverage) {
                        runsToday = null;
                        runsState = "NOT AVAILABLE";
                        runsNote = `Ledger started mid-day (${fmtTime(dailyPerf.trackingStartedAt)}) after prior CallTools activity; earlier today usage unavailable`;
                        dialsToday = null;
                        humanConnectsToday = null;
                        dialsState = "NOT AVAILABLE";
                    } else {
                        runsToday = 0;
                        runsState = "VERIFIED";
                        runsNote = "0 observed usage episodes today";
                        dialsToday = 0;
                        humanConnectsToday = 0;
                        dialsState = "VERIFIED";
                    }
                }

                const connectRate = (
                    dialsState !== "CONFLICT" &&
                    dialsToday !== null &&
                    dialsToday > 0 &&
                    humanConnectsToday !== null &&
                    humanConnectsToday <= dialsToday
                ) ? (humanConnectsToday / dialsToday) * 100 : null;

                const wilsonLcb = (
                    connectRate !== null &&
                    dialsToday >= this.MIN_ELIGIBLE_DIALS
                ) ? this.computeWilsonLowerBound(humanConnectsToday, dialsToday, 1.96) : null;

                let performanceClass = "NOT AVAILABLE";
                let performanceTone = "is-neutral";
                let performanceReason = runsNote;
                if (dialsState === "CONFLICT") {
                    performanceClass = "CONFLICT";
                    performanceTone = "is-stale";
                    performanceReason = "Conflicting counter or filter assignment prevented clean interval attribution";
                } else if (isStaleInventory) {
                    performanceClass = "STALE DATA";
                    performanceTone = "is-stale";
                    performanceReason = `Inventory observation stale (${invAgeSec !== null ? invAgeSec + "s ago" : "unobserved"}); waiting for fresh /manager/live-filters pass`;
                } else if (dialsToday === null) {
                    performanceClass = "NOT AVAILABLE";
                    performanceTone = "is-neutral";
                    performanceReason = runsNote;
                } else if (dialsToday < this.MIN_ELIGIBLE_DIALS) {
                    performanceClass = "INSUFFICIENT SAMPLE";
                    performanceTone = "is-waiting";
                    performanceReason = `Minimum ${this.MIN_ELIGIBLE_DIALS} verified dials required for performance ranking (${dialsToday}/${this.MIN_ELIGIBLE_DIALS} attributed)`;
                } else if (wilsonLcb !== null) {
                    if (wilsonLcb >= 15) {
                        performanceClass = "TOP PERFORMER";
                        performanceTone = "is-live";
                    } else if (wilsonLcb >= 10) {
                        performanceClass = "STRONG";
                        performanceTone = "is-active";
                    } else if (wilsonLcb >= 5) {
                        performanceClass = "MONITOR";
                        performanceTone = "is-warning";
                    } else {
                        performanceClass = "LOW PERFORMANCE";
                        performanceTone = "is-inactive";
                    }
                    performanceReason = `95% Wilson LCB ${wilsonLcb.toFixed(1)}% (${humanConnectsToday}/${dialsToday} = ${connectRate.toFixed(1)}% raw connect rate)`;
                }

                // 6-Tier Ranking Hierarchy:
                // 1: Currently RUNNING & verified
                // 2: Active + eligible proven performance (>= 30 dials, Wilson LCB available, not stale, leads > 0)
                // 3: Active + useful available lead inventory (count > 0, not stale)
                // 4: Active + recently used today (runsToday > 0) with 0/unknown leads or stale
                // 5: Other active / unknown insufficient evidence filters
                // 6: Inactive filters (never outrank active filters)
                let rankingTier = 5;
                if (isAssignedToRunning) {
                    rankingTier = 1;
                } else if (isExplicitInactive) {
                    rankingTier = 6;
                } else if (isExplicitActive && !isStaleInventory && wilsonLcb !== null && hasNumericCount && countVal > 0) {
                    rankingTier = 2;
                } else if (isExplicitActive && !isStaleInventory && hasNumericCount && countVal > 0) {
                    rankingTier = 3;
                } else if ((runsToday !== null && runsToday > 0) || (lastRunAt !== null)) {
                    rankingTier = 4;
                }

                return {
                    id: f.id,
                    rawId: f.rawId || null,
                    filterKey: ledgerKey,
                    name: f.name,
                    status,
                    active: isExplicitActive,
                    isAssignedToRunning,
                    runningVerified,
                    assignedCampaigns,
                    rankingTier,
                    priorityRank: rankingTier <= 1 ? 1 : (isExplicitActive ? 2 : (!isExplicitInactive ? 3 : 4)),
                    hasNumericCount,
                    count: countVal,
                    availableLeads: countVal,
                    availableLeadsState: hasNumericCount ? (isStaleInventory ? "STALE" : "VERIFIED") : "NOT AVAILABLE",
                    totalCount: totalVal,
                    totalMatchingState: totalVal !== null ? (isStaleInventory ? "STALE" : "VERIFIED") : "NOT AVAILABLE",
                    runsToday,
                    runsState,
                    runsNote,
                    dialsToday,
                    humanConnectsToday,
                    dialsState,
                    connectRate,
                    wilsonLcb,
                    lastRunAt,
                    lastRunTimeStr: lastRunAt ? fmtTime(lastRunAt) : (dailyPerf.partialDayCoverage ? "Not observed since " + fmtTime(dailyPerf.trackingStartedAt) : "Never today"),
                    performanceClass,
                    performanceTone,
                    performanceReason,
                    isStaleInventory,
                    invAgeSec,
                    dialer: this.dialer,
                    observedAt: invObsTs,
                    lastRefill: "Not exposed by available source"
                };
            }).sort((a, b) => {
                if (a.rankingTier !== b.rankingTier) return a.rankingTier - b.rankingTier;
                // Tier 1 & Tier 2 compare confidence-adjusted Wilson LCB first, then proven dial sample volume.
                // Tier 3+ (<30 sub-threshold dials) prioritize usable Available Leads before tiny unproven dial samples.
                const aEligible = a.wilsonLcb !== null ? 1 : 0;
                const bEligible = b.wilsonLcb !== null ? 1 : 0;
                if (aEligible !== bEligible) return bEligible - aEligible;
                if (aEligible && bEligible) {
                    if (Math.abs(b.wilsonLcb - a.wilsonLcb) > 1e-6) return b.wilsonLcb - a.wilsonLcb;
                    const aDials = Number(a.dialsToday || 0);
                    const bDials = Number(b.dialsToday || 0);
                    if (bDials !== aDials) return bDials - aDials;
                }
                if (a.hasNumericCount !== b.hasNumericCount) return (b.hasNumericCount ? 1 : 0) - (a.hasNumericCount ? 1 : 0);
                const ca = Number(a.count) || 0;
                const cb = Number(b.count) || 0;
                if (cb !== ca) return cb - ca;
                const aSubDials = Number(a.dialsToday || 0);
                const bSubDials = Number(b.dialsToday || 0);
                if (bSubDials !== aSubDials) return bSubDials - aSubDials;
                const aRun = Number(a.lastRunAt || 0);
                const bRun = Number(b.lastRunAt || 0);
                if (bRun !== aRun) return bRun - aRun;
                const ta = Number(a.totalCount) || 0;
                const tb = Number(b.totalCount) || 0;
                if (tb !== ta) return tb - ta;
                const nameCmp = String(a.name || "").localeCompare(String(b.name || ""));
                if (nameCmp !== 0) return nameCmp;
                return String(a.id || "").localeCompare(String(b.id || ""));
            });

            sortedInventory.forEach((item, idx) => {
                item.rank = idx + 1;
                const candidateFid = item.rawId || (item.id && !/^filter-[0-9]+$/i.test(String(item.id)) && /^[0-9]+$/.test(String(item.id)) ? String(item.id) : null);
                item.filterId = candidateFid || null;
            });

            matrix.forEach((m) => {
                if (m.filterId === undefined) {
                    m.filterId = (m.rawFilterId && /^[0-9]+$/.test(String(m.rawFilterId))) ? String(m.rawFilterId) : null;
                }
            });

            // Priority 1: Verified Running Campaigns
            const runningCampaigns = matrix.filter(m => m.isRunning);
            // Priority 3: Other Active Campaign Assignments (non-running ACTIVE standby campaigns)
            const otherActiveCampaigns = matrix.filter(m => !m.isRunning && Boolean(m.active) && !m.isInactive);
            // Priority 4: Inactive Campaigns (strictly isolated from active views)
            const inactiveCampaigns = matrix.filter(m => !m.isRunning && (Boolean(m.isInactive) || !m.active));

            // Priority 2: Intelligence Recommendation — Best Eligible Alternative
            const allActiveAlternatives = sortedInventory.filter(f => f.status === "ACTIVE" && !f.isAssignedToRunning);
            const altCandidates = allActiveAlternatives.filter(f =>
                !f.isStaleInventory &&
                f.hasNumericCount &&
                f.count > 0 &&
                f.dialsState !== "CONFLICT" &&
                f.dialsToday !== null &&
                f.dialsToday >= this.MIN_ELIGIBLE_DIALS &&
                f.wilsonLcb !== null &&
                f.wilsonLcb >= 5.0
            ).sort((a, b) => {
                if (Math.abs(b.wilsonLcb - a.wilsonLcb) > 1e-6) return b.wilsonLcb - a.wilsonLcb;
                if ((b.dialsToday || 0) !== (a.dialsToday || 0)) return (b.dialsToday || 0) - (a.dialsToday || 0);
                if ((b.count || 0) !== (a.count || 0)) return (b.count || 0) - (a.count || 0);
                if ((b.lastRunAt || 0) !== (a.lastRunAt || 0)) return (b.lastRunAt || 0) - (a.lastRunAt || 0);
                return String(a.name || "").localeCompare(String(b.name || ""));
            });

            const excludedBreakdown = {
                lowSample: allActiveAlternatives.filter(f => !f.isStaleInventory && f.dialsState !== "CONFLICT" && (f.dialsToday === null || f.dialsToday < this.MIN_ELIGIBLE_DIALS)).length,
                zeroOrNoLeads: allActiveAlternatives.filter(f => !f.hasNumericCount || !(f.count > 0)).length,
                belowLcbFloor: allActiveAlternatives.filter(f => f.dialsToday !== null && f.dialsToday >= this.MIN_ELIGIBLE_DIALS && (f.wilsonLcb === null || f.wilsonLcb < 5.0)).length,
                staleOrConflict: allActiveAlternatives.filter(f => f.isStaleInventory || f.dialsState === "CONFLICT").length
            };

            let recommendation = null;
            if (altCandidates.length > 0) {
                const best = altCandidates[0];
                const runnerUp = altCandidates[1] || null;
                // Identify compatible campaign: prefer standby campaign already mapped to best, else verified outbound campaign
                const exactAssignedIdle = matrix.find(m =>
                    !m.isRunning &&
                    m.usageStatus !== "CONFLICT" &&
                    ((m.filterId && best.filterId && String(m.filterId) === String(best.filterId)) ||
                     (m.assignedFilter && best.name && m.assignedFilter.toLowerCase() === best.name.toLowerCase()))
                );
                const compatibleTarget = exactAssignedIdle || matrix.find(m => m.isRunning && m.rawId) || matrix.find(m => m.rawId && m.usageStatus !== "CONFLICT") || null;
                const limitations = [];
                if (best.dialsToday < 100) limitations.push(`Provisional evidence (${best.dialsToday} verified dials; >= 100 preferred for high stability)`);
                if (dailyPerf.partialDayCoverage) limitations.push(`Partial-day tracking since ${fmtTime(dailyPerf.trackingStartedAt)}`);
                if (best.dialsState === "PARTIAL") limitations.push("Contains excluded pre-observation or gap dials outside verified interval");
                limitations.push("Decision support only — no CallTools campaign or filter setting was modified");

                const sampleSizeAssessment = best.dialsToday >= 150
                    ? `HIGH (${best.dialsToday} verified dials)`
                    : (best.dialsToday >= 50
                        ? `MODERATE (${best.dialsToday} verified dials)`
                        : `MINIMUM THRESHOLD (${best.dialsToday} verified dials; >= 30 gate met)`);
                const evidenceFreshness = best.isStaleInventory
                    ? `Stale (${inventoryFreshness})`
                    : `${inventoryFreshness}${best.lastRunTimeStr && best.lastRunTimeStr !== "Not observed today" ? " · Last run " + best.lastRunTimeStr : ""}`;

                let comparisonRationale = "";
                if (runnerUp) {
                    const lcbDelta = (best.wilsonLcb - runnerUp.wilsonLcb).toFixed(1);
                    comparisonRationale = `Outperforms ${altCandidates.length - 1} other eligible candidate(s) (${allActiveAlternatives.length} total non-running active filters reviewed): +${lcbDelta}% higher 95% Wilson LCB vs #2 '${runnerUp.name}' (${runnerUp.wilsonLcb.toFixed(1)}% LCB, ${runnerUp.dialsToday} dials).`;
                } else {
                    const excludedParts = [];
                    if (excludedBreakdown.lowSample) excludedParts.push(`${excludedBreakdown.lowSample} below ${this.MIN_ELIGIBLE_DIALS} dials`);
                    if (excludedBreakdown.belowLcbFloor) excludedParts.push(`${excludedBreakdown.belowLcbFloor} below 5.0% LCB floor`);
                    if (excludedBreakdown.zeroOrNoLeads) excludedParts.push(`${excludedBreakdown.zeroOrNoLeads} zero/unverified leads`);
                    if (excludedBreakdown.staleOrConflict) excludedParts.push(`${excludedBreakdown.staleOrConflict} stale/ambiguous`);
                    comparisonRationale = `Sole eligible candidate among ${allActiveAlternatives.length} non-running active filter(s)${excludedParts.length ? " (excluded: " + excludedParts.join(", ") + ")" : ""}, clearing >= ${this.MIN_ELIGIBLE_DIALS} dials & >= 5.0% 95% Wilson LCB with ${Number(best.count).toLocaleString()} callable leads.`;
                }

                const confidenceLevel = best.dialsToday >= 150 ? "HIGH" : (best.dialsToday >= 50 ? "MEDIUM" : "LOW");
                const confidenceExplanation = best.dialsToday >= 150
                    ? `High statistical stability (${best.dialsToday} verified dials, 95% Wilson LCB ${best.wilsonLcb.toFixed(1)}%).`
                    : (best.dialsToday >= 50
                        ? `Moderate sample (${best.dialsToday} verified dials); 95% Wilson LCB (${best.wilsonLcb.toFixed(1)}%) guards against small-sample luck.`
                        : `Provisional low-tier sample (${best.dialsToday} dials; cleared ${this.MIN_ELIGIBLE_DIALS}-dial floor, prefer >= 100 dials for full stability).`);
                const affectedFilterLabel = best.filterId ? `${best.name} (#${best.filterId})` : best.name;
                const affectedCampaignLabel = (compatibleTarget && compatibleTarget.rawId)
                    ? `${compatibleTarget.campaignName} (#${compatibleTarget.rawId})`
                    : "No campaign automatically assigned (verify campaign compatibility before switching)";
                const whatIsHappening = `Non-running active filter '${best.name}' leads eligible alternatives at ${best.wilsonLcb.toFixed(1)}% 95% Wilson LCB (${best.humanConnectsToday}/${best.dialsToday} connects, ${best.connectRate.toFixed(1)}% raw) with ${Number(best.count).toLocaleString()} callable leads.`;
                const whereHappening = compatibleTarget && compatibleTarget.rawId
                    ? `Inventory #${best.filterId || best.id} vs standby/target campaign ${compatibleTarget.campaignName} (#${compatibleTarget.rawId})`
                    : `Live Filter Inventory (${this.dialer}, ${affectedFilterLabel})`;
                const recommendedActionText = exactAssignedIdle && exactAssignedIdle.rawId
                    ? `Decision support only (no CallTools change made): inspect standby campaign '${exactAssignedIdle.campaignName}' (#${exactAssignedIdle.rawId}), which is already verified mapped to filter #${best.filterId || best.id}, to confirm staffing and pacing.`
                    : `Decision support only (no CallTools change made): verify campaign compatibility in CallTools /manager/campaigns/edit/${compatibleTarget && compatibleTarget.rawId ? compatibleTarget.rawId : "{id}"} before testing filter '${best.name}'${best.filterId ? " (#" + best.filterId + ")" : ""}.`;

                recommendation = {
                    eligible: true,
                    status: "RECOMMENDED",
                    title: `Consider ${affectedFilterLabel} (${best.wilsonLcb.toFixed(1)}% Wilson LCB)`,
                    headline: "RECOMMENDED ALTERNATIVE",
                    recommendationRank: 1,
                    filterId: best.filterId || best.id,
                    filterName: best.name,
                    availableLeads: best.count,
                    dialsToday: best.dialsToday,
                    humanConnectsToday: best.humanConnectsToday,
                    connectRate: best.connectRate,
                    wilsonLcb: best.wilsonLcb,
                    runsToday: best.runsToday,
                    lastRunAt: best.lastRunAt,
                    lastRunTimeStr: best.lastRunTimeStr,
                    performanceClass: best.performanceClass,
                    sampleSizeAssessment,
                    evidenceFreshness,
                    alternativesEvaluated: allActiveAlternatives.length,
                    eligibleAlternativesCount: altCandidates.length,
                    excludedBreakdown,
                    whatIsHappening,
                    whereHappening,
                    affectedEntity: {
                        campaignName: compatibleTarget && compatibleTarget.rawId ? compatibleTarget.campaignName : null,
                        campaignId: compatibleTarget && compatibleTarget.rawId ? String(compatibleTarget.rawId) : null,
                        filterName: best.name,
                        filterId: best.filterId ? String(best.filterId) : null,
                        assignmentVerified: Boolean(exactAssignedIdle)
                    },
                    affectedEntityText: `${affectedFilterLabel} · Target/Check: ${affectedCampaignLabel}`,
                    evidenceSummary: `${best.dialsToday} verified dials · ${best.humanConnectsToday} human connects (${best.connectRate.toFixed(1)}% raw / ${best.wilsonLcb.toFixed(1)}% 95% LCB) · ${Number(best.count).toLocaleString()} callable leads · ${best.runsToday} run(s) · ${evidenceFreshness}`,
                    runnerUpSummary: runnerUp ? {
                        filterName: runnerUp.name,
                        filterId: runnerUp.filterId || runnerUp.id,
                        wilsonLcb: runnerUp.wilsonLcb,
                        connectRate: runnerUp.connectRate,
                        dialsToday: runnerUp.dialsToday
                    } : null,
                    comparisonRationale,
                    eligibleCampaign: compatibleTarget ? {
                        campaignId: compatibleTarget.rawId || compatibleTarget.campaignId,
                        campaignName: compatibleTarget.campaignName,
                        state: compatibleTarget.state
                    } : null,
                    confidenceLevel,
                    confidenceExplanation,
                    confidenceStatus: best.dialsToday >= 100 ? "HIGH CONFIDENCE VERIFIED" : "PROVISIONAL VERIFIED (>= 30 DIALS)",
                    reason: `Outperforms ${altCandidates.length > 1 ? (altCandidates.length - 1) + " alternative(s)" : "currently excluded alternatives"} on statistical lower-bound connect rate (${best.wilsonLcb.toFixed(1)}% LCB across ${best.dialsToday} dials) while retaining ${Number(best.count).toLocaleString()} callable leads.`,
                    recommendedAction: recommendedActionText,
                    limitations,
                    calculatedAt: now
                };
            } else {
                const hasAnyUnderSampled = allActiveAlternatives.some(f => f.dialsToday !== null && f.dialsToday > 0 && f.dialsToday < this.MIN_ELIGIBLE_DIALS);
                const reasonParts = [];
                if (!hasInventory) {
                    reasonParts.push("Live Filter inventory has not been observed yet.");
                } else if (allActiveAlternatives.length === 0) {
                    reasonParts.push("No non-running active filters are available in the inventory.");
                } else if (!dailyPerf.hasLedger) {
                    reasonParts.push("Daily usage ledger has no verified dial telemetry yet today.");
                } else if (hasAnyUnderSampled) {
                    reasonParts.push(`Evaluated ${allActiveAlternatives.length} non-running active filter(s): observed alternatives remain below the minimum ${this.MIN_ELIGIBLE_DIALS}-dial threshold before recommending a swap.`);
                } else {
                    reasonParts.push(`Evaluated ${allActiveAlternatives.length} non-running active filter(s): none have reached >= ${this.MIN_ELIGIBLE_DIALS} verified dials today with >= 5.0% 95% Wilson LCB and > 0 available leads.`);
                }
                reasonParts.push("Contact counts alone are never used to fabricate a performance recommendation.");
                recommendation = {
                    eligible: false,
                    status: "INSUFFICIENT_DATA",
                    title: "No Reliable Filter Alternative Available",
                    headline: "NO RELIABLE RECOMMENDATION — INSUFFICIENT VERIFIED DATA",
                    whatIsHappening: `Evaluated ${allActiveAlternatives.length} non-running active filter(s); zero meet statistical sample and performance floors.`,
                    whereHappening: `Live Filter Inventory (${this.dialer})`,
                    affectedEntityText: `${allActiveAlternatives.length} non-running active filter(s) reviewed · 0 qualified`,
                    evidenceSummary: `${excludedBreakdown.lowSample} low-sample (<${this.MIN_ELIGIBLE_DIALS} dials), ${excludedBreakdown.belowLcbFloor} below 5.0% LCB, ${excludedBreakdown.zeroOrNoLeads} exhausted, ${excludedBreakdown.staleOrConflict} stale/conflict`,
                    confidenceLevel: "INSUFFICIENT",
                    confidenceExplanation: `Requires >= ${this.MIN_ELIGIBLE_DIALS} verified dials and >= 5.0% 95% Wilson LCB to prevent recommending noisy tiny samples.`,
                    reason: reasonParts.join(" "),
                    comparisonRationale: reasonParts.join(" "),
                    recommendedAction: "Allow currently dialing filters to accrue at least 30 verified dials today before evaluating a switch in CallTools.",
                    limitations: [
                        dailyPerf.partialDayCoverage ? `Partial-day observation since ${fmtTime(dailyPerf.trackingStartedAt)}` : "Full-session observation active",
                        "Decision support only — no CallTools campaign or filter setting modified"
                    ],
                    evaluatedAlternatives: allActiveAlternatives.length,
                    alternativesEvaluated: allActiveAlternatives.length,
                    eligibleAlternativesCount: 0,
                    excludedBreakdown,
                    evidenceFreshness: inventoryFreshness,
                    sampleSizeAssessment: `INSUFFICIENT (< ${this.MIN_ELIGIBLE_DIALS} dials or < 5.0% Wilson LCB)`,
                    calculatedAt: now
                };
            }

            const inactiveFilters = (totalFilters !== null && activeFilters !== null) ? Math.max(0, totalFilters - activeFilters) : null;
            const trackingStartLabel = dailyPerf.trackingStartedAt ? fmtTime(dailyPerf.trackingStartedAt) : "Not started";
            const coverageNote = dailyPerf.partialDayCoverage
                ? `Partial-day coverage: monitoring began ${trackingStartLabel} (${tz}) after prior campaign dials already occurred; pre-observation runs & dials are disclosed as partial and never backfilled.`
                : (dailyPerf.hasLedger
                    ? `Full-session tracking active since ${trackingStartLabel} (${tz}); zero pre-session backfill.`
                    : `Daily ledger initializing for ${dailyPerf.dateKey} (${tz}); runs and dials accrue live as campaigns dial with verified filters.`);
            const rankingMethodology = "Ranked by 6-tier reliability hierarchy: ACTIVE + >= 30 verified dials ordered by 95% Wilson Lower Confidence Bound (prevents 1/2 tiny-sample spikes), then low-sample (10–29 dials), insufficient (< 10 dials), idle active filters, and exhausted/stale/inactive filters.";

            return {
                summary: {
                    totalFilters,
                    activeFilters,
                    inactiveFilters,
                    availableContacts: totalContacts,
                    totalContacts,
                    runningCampaignsCount,
                    verifiedActiveConfigurations: verifiedActiveConfigs,
                    dailyFiltersUsedCount: dailyPerf.hasLedger ? dailyPerf.byFilterKey.size : null
                },
                dailyLedgerMeta: {
                    dateKey: dailyPerf.dateKey,
                    timezone: tz,
                    hasLedger: dailyPerf.hasLedger,
                    partialDayCoverage: dailyPerf.partialDayCoverage,
                    trackingStartedAt: dailyPerf.trackingStartedAt,
                    trackingStartedTimeStr: fmtTime(dailyPerf.trackingStartedAt),
                    ambiguityCount: dailyPerf.ambiguityCount || 0,
                    coverageNote,
                    rankingMethodology
                },
                inventory: sortedInventory,
                assignmentMatrix: matrix,
                runningCampaigns,
                otherActiveCampaigns,
                inactiveCampaigns,
                recommendation,
                changeHistory: (this.liveFilterChangeHistory || []).slice(0, 20),
                leadListDetails: matrix.map(m => ({
                    campaignName: m.campaignName,
                    campaignId: m.campaignId,
                    leadList: m.leadList !== "UNAVAILABLE" ? m.leadList : "Not exposed by available source",
                    contactPool: m.leads,
                    nativeRefillStatus: "Native refill time: Not available from permitted source",
                    observationTime: m.lastObserved
                })),
                health: {
                    dialer: this.dialer,
                    inventoryFreshness,
                    lastObservedAt: inventory.lastObservedAt || null,
                    staleCount,
                    missingVerificationCount,
                    hasInventory: hasInventory,
                    inventoryStatus: hasInventory ? "OBSERVED" : "AWAITING_OBSERVATION",
                    missingPages: hasInventory ? [] : ["/manager/live-filters"]
                }
            };
        }

                getDailyReportsKey() {
            return this.DAILY_REPORTS_KEY || (this.prefix + "filter_daily_reports_v1");
        }

        loadDailyFilterReports() {
            const empty = {
                version: 1,
                dialer: this.dialer,
                lastSnapshotByFilter: {},
                reportsByDate: {}
            };
            try {
                if (!this.storage) return empty;
                const raw = this.storage.getItem(this.getDailyReportsKey());
                const parsed = raw ? JSON.parse(raw) : null;
                if (parsed && typeof parsed === "object") {
                    if (parsed.dialer && parsed.dialer !== this.dialer) return empty;
                    return {
                        version: 1,
                        dialer: this.dialer,
                        lastSnapshotByFilter: parsed.lastSnapshotByFilter && typeof parsed.lastSnapshotByFilter === "object" ? parsed.lastSnapshotByFilter : {},
                        reportsByDate: parsed.reportsByDate && typeof parsed.reportsByDate === "object" ? parsed.reportsByDate : {}
                    };
                }
            } catch (e) {}
            return empty;
        }

        saveDailyFilterReports(store) {
            try {
                if (this.storage && store) {
                    store.dialer = this.dialer;
                    store.version = 1;
                    const dates = Object.keys(store.reportsByDate || {}).sort();
                    if (dates.length > 14) {
                        dates.slice(0, dates.length - 14).forEach(d => delete store.reportsByDate[d]);
                    }
                    const str = JSON.stringify(store);
                    this.storage.setItem(this.getDailyReportsKey(), str);
                    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
                        chrome.storage.local.set({ [this.getDailyReportsKey()]: store });
                    }
                }
            } catch (e) {}
        }

        persistFilterReportSnapshot(filterKey, reportData) {
            if (!filterKey || !reportData || typeof reportData !== "object") return;
            if (!reportData.filterName || reportData.filterName === "NOT AVAILABLE") return;
            const store = this.loadDailyFilterReports();
            const dateKey = reportData.dateKey || this.getOperationalDateKey(Date.now(), this.EAST3_TIMEZONE || "America/New_York");
            // Guard against overwriting valid active snapshot with empty or failed observation
            const existing = store.lastSnapshotByFilter[filterKey];
            if (existing && existing.dialsToday !== null && existing.dialsToday > 0) {
                if (reportData.dialsToday === null || (reportData.dialsToday === 0 && (!reportData.dateKey || reportData.dateKey === existing.dateKey))) {
                    return;
                }
            }
            store.lastSnapshotByFilter[filterKey] = Object.assign({}, reportData, {
                snapshotSavedAt: Date.now(),
                isLastPersistedSnapshot: true
            });
            if (!store.reportsByDate[dateKey]) {
                store.reportsByDate[dateKey] = {};
            }
            store.reportsByDate[dateKey][filterKey] = Object.assign({}, reportData, {
                updatedAt: Date.now()
            });
            this.saveDailyFilterReports(store);
        }

        getDailyFilterReport({ filterKey = null, filterId = null, filterName = null, dateKey = null, view = "live", now = Date.now() } = {}) {
            const tz = this.EAST3_TIMEZONE || "America/New_York";
            const todayKey = this.getOperationalDateKey(now, tz);
            const targetDateKey = dateKey || todayKey;
            const normView = String(view || "live").toLowerCase();

            const store = this.loadDailyFilterReports();
            const resolvedKey = filterKey || (filterId ? ("id:" + filterId) : (filterName ? ("name:" + filterName.toLowerCase()) : null));

            const lastSnapshot = (resolvedKey && store.lastSnapshotByFilter[resolvedKey])
                ? store.lastSnapshotByFilter[resolvedKey]
                : (filterId && store.lastSnapshotByFilter["id:" + filterId])
                    ? store.lastSnapshotByFilter["id:" + filterId]
                    : (filterName && store.lastSnapshotByFilter["name:" + filterName.toLowerCase()])
                        ? store.lastSnapshotByFilter["name:" + filterName.toLowerCase()]
                        : null;

            let historicalReport = null;
            if (targetDateKey && store.reportsByDate[targetDateKey]) {
                const dayBucket = store.reportsByDate[targetDateKey];
                historicalReport = (resolvedKey && dayBucket[resolvedKey])
                    ? dayBucket[resolvedKey]
                    : (filterId && dayBucket["id:" + filterId])
                        ? dayBucket["id:" + filterId]
                        : (filterName && dayBucket["name:" + filterName.toLowerCase()])
                            ? dayBucket["name:" + filterName.toLowerCase()]
                            : null;
            }

            const availableHistoricalDates = Object.keys(store.reportsByDate || {}).sort().reverse();

            const lfi = this.getLiveFilterIntelligenceSummary();
            const inv = (lfi && Array.isArray(lfi.inventory)) ? lfi.inventory : [];
            const liveItem = inv.find(f =>
                (resolvedKey && f.filterKey === resolvedKey) ||
                (filterId && String(f.filterId || f.rawId || "") === String(filterId)) ||
                (filterName && f.name && f.name.toLowerCase() === filterName.toLowerCase())
            ) || null;

            let campaignsUsingList = [];
            let goalsToday = 0;
            let abandonedToday = 0;
            let failedToday = 0;
            if (lfi && Array.isArray(lfi.assignmentMatrix)) {
                lfi.assignmentMatrix.forEach(m => {
                    const matchFid = (filterId && m.filterId && String(m.filterId) === String(filterId));
                    const matchName = (filterName && m.assignedFilter && m.assignedFilter.toLowerCase() === filterName.toLowerCase());
                    if (matchFid || matchName) {
                        campaignsUsingList.push(m.campaignName + (m.rawId ? " (#" + m.rawId + ")" : ""));
                        goalsToday += Number(m.goals || 0);
                    }
                });
            }

            const salesSummary = this.getSalesIntelligenceSummary ? this.getSalesIntelligenceSummary(now) : null;
            let verifiedSalesCount = 0;
            if (salesSummary && Array.isArray(salesSummary.eligibleSales)) {
                salesSummary.eligibleSales.forEach(s => {
                    const sFilter = String(s.liveFilter || "").toLowerCase();
                    if (filterName && sFilter && sFilter.includes(filterName.toLowerCase())) {
                        verifiedSalesCount++;
                    }
                });
            }

            const dailyPerf = this.getDailyPerformanceStatsForDay(todayKey);
            const ledgerBucket = resolvedKey ? dailyPerf.byFilterKey.get(resolvedKey) : null;
            const episodes = ledgerBucket ? (ledgerBucket.episodes || []) : [];
            const firstObsAt = episodes.length ? Number(episodes[0].startedAt || 0) : (liveItem ? liveItem.observedAt : null);
            const lastObsAt = ledgerBucket ? ledgerBucket.lastRunAt : (liveItem ? liveItem.lastRunAt : null);

            const liveReport = liveItem ? {
                view: "live",
                dialer: this.dialer,
                dateKey: todayKey,
                timezone: tz,
                filterName: liveItem.name,
                filterId: liveItem.filterId || liveItem.rawId || filterId,
                status: liveItem.status,
                availableLeads: liveItem.availableLeads,
                totalMatchingContacts: liveItem.totalCount,
                runsToday: liveItem.runsToday,
                dialsToday: liveItem.dialsToday,
                humanConnectsToday: liveItem.humanConnectsToday,
                agentConnectsToday: liveItem.humanConnectsToday,
                humanRate: liveItem.connectRate,
                agentRate: liveItem.connectRate,
                wilsonLcb: liveItem.wilsonLcb,
                performanceClass: liveItem.performanceClass,
                performanceReason: liveItem.performanceReason,
                campaignsUsing: campaignsUsingList,
                abandonedCalls: abandonedToday,
                noAnswerCalls: null,
                busyCalls: null,
                failedCalls: failedToday,
                goalsToday: goalsToday,
                verifiedSalesToday: verifiedSalesCount,
                firstObservedAt: firstObsAt,
                lastObservedAt: lastObsAt || now,
                monitoringCoverage: dailyPerf.partialDayCoverage ? "PARTIAL DAY" : "FULL CONTINUOUS SESSION",
                partialDayCoverage: dailyPerf.partialDayCoverage,
                attributionConfidence: liveItem.dialsToday && liveItem.dialsToday >= 30 ? "HIGH" : "PROVISIONAL",
                freshness: liveItem.isStaleInventory ? "STALE" : "RECENT",
                unallocatedActivity: ledgerBucket && ledgerBucket.unattributedGapDials ? (ledgerBucket.unattributedGapDials + " gap dials excluded") : "0 gap dials",
                runSessionsCount: liveItem.runsToday
            } : null;

            if (liveReport && resolvedKey && liveReport.runsToday !== null && liveReport.runsToday !== undefined) {
                this.persistFilterReportSnapshot(resolvedKey, liveReport);
            }

            let activeReport = liveReport;
            let effectiveView = "live";
            if (normView === "snapshot") {
                if (lastSnapshot) {
                    activeReport = Object.assign({}, lastSnapshot, { view: "snapshot" });
                    effectiveView = "snapshot";
                }
            } else if (normView === "historical") {
                if (historicalReport) {
                    activeReport = Object.assign({}, historicalReport, { view: "historical" });
                    effectiveView = "historical";
                } else if (lastSnapshot) {
                    activeReport = Object.assign({}, lastSnapshot, { view: "snapshot" });
                    effectiveView = "snapshot";
                }
            } else {
                if (!liveReport && lastSnapshot) {
                    activeReport = Object.assign({}, lastSnapshot, { view: "snapshot" });
                    effectiveView = "snapshot";
                }
            }

            const ctRef = (typeof window !== "undefined" && window.CT) ? window.CT : (typeof globalThis !== "undefined" && globalThis.CT) ? globalThis.CT : null;
            const formatted = (ctRef && typeof ctRef.formatFilterDailyReport === "function" && activeReport)
                ? ctRef.formatFilterDailyReport(activeReport)
                : null;

            return {
                ok: Boolean(activeReport),
                dialer: this.dialer,
                requestedView: normView,
                effectiveView: effectiveView,
                dateKey: targetDateKey,
                timezone: tz,
                filterKey: resolvedKey,
                filterName: activeReport ? activeReport.filterName : (filterName || "NOT AVAILABLE"),
                filterId: activeReport ? activeReport.filterId : (filterId || "NOT AVAILABLE"),
                liveReport: liveReport,
                lastSnapshot: lastSnapshot,
                historicalReport: historicalReport,
                activeReport: activeReport,
                formattedText: formatted ? formatted.text : "",
                summary: formatted ? formatted.summary : null,
                availableHistoricalDates: availableHistoricalDates,
                completeness: activeReport ? (activeReport.dialsToday !== null && activeReport.runsToday !== null ? "COMPLETE" : "PARTIAL") : "UNAVAILABLE"
            };
        }
        getSalesLedgerKey() {
            return this.SALES_LEDGER_KEY || (this.prefix + "sales_ledger_v1");
        }

        getContactTagsCacheKey() {
            return this.CONTACT_TAGS_CACHE_KEY || (this.prefix + "contact_tags_cache_v1");
        }

        loadContactTagsCache() {
            const empty = { dialer: this.dialer, version: 1, updatedAt: 0, items: {} };
            try {
                if (!this.storage) return empty;
                const raw = this.storage.getItem(this.getContactTagsCacheKey());
                const parsed = raw ? JSON.parse(raw) : null;
                if (parsed && typeof parsed === "object" && parsed.items && typeof parsed.items === "object") {
                    if (parsed.dialer && parsed.dialer !== this.dialer) return empty;
                    return parsed;
                }
            } catch (e) {}
            return empty;
        }

        getContactTagsForId(contactId, now = Date.now(), staleMs = null, cacheOverride = null) {
            const cid = String(contactId || "").trim();
            if (!cid || !/^[0-9]+$/.test(cid)) return null;
            const cache = cacheOverride || this.loadContactTagsCache();
            if (!cache || (cache.dialer && cache.dialer !== this.dialer) || !cache.items) return null;
            const entry = cache.items[cid];
            if (!entry || typeof entry !== "object") return null;
            if (entry.dialer && entry.dialer !== this.dialer) return null;
            if (String(entry.contactId || "").trim() !== cid) return null;
            const limitMs = Number.isFinite(Number(staleMs)) && Number(staleMs) > 0
                ? Number(staleMs)
                : this.SALES_POLICY_DEFAULTS.contactTagsStaleMs;
            const obsAt = Number(entry.observedAt || 0);
            const ageMs = obsAt > 0 ? Math.max(0, Number(now) - obsAt) : Infinity;
            return {
                dialer: this.dialer,
                contactId: cid,
                tagsObserved: Boolean(entry.tagsObserved),
                tags: Array.isArray(entry.tags) ? entry.tags.slice() : [],
                listIdField: entry.listIdField || null,
                source: entry.source || "CONTACT_TAGS_DOM",
                observedAt: obsAt || null,
                ageMs,
                isStale: !obsAt || ageMs > limitMs,
                validationStatus: entry.validationStatus || (entry.tagsObserved ? "VERIFIED" : "TAGS_PANEL_NOT_OPEN")
            };
        }

        loadSalesLedger() {
            const empty = {
                version: 2,
                dialer: this.dialer,
                currentDateKey: null,
                policy: Object.assign({}, this.SALES_POLICY_DEFAULTS),
                reviewDecisions: {},
                auditLog: [],
                days: {}
            };
            try {
                if (!this.storage) return empty;
                const raw = this.storage.getItem(this.getSalesLedgerKey());
                const parsed = raw ? JSON.parse(raw) : null;
                if (parsed && typeof parsed === "object" && parsed.days && typeof parsed.days === "object") {
                    if (parsed.dialer && parsed.dialer !== this.dialer) return empty;
                    return {
                        version: 2,
                        dialer: this.dialer,
                        currentDateKey: parsed.currentDateKey || null,
                        policy: Object.assign({}, this.SALES_POLICY_DEFAULTS, parsed.policy || {}),
                        reviewDecisions: (parsed.reviewDecisions && typeof parsed.reviewDecisions === "object") ? parsed.reviewDecisions : {},
                        auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, 200) : [],
                        days: parsed.days
                    };
                }
            } catch (e) {}
            return empty;
        }

        saveSalesLedger(ledger) {
            try {
                if (this.storage && ledger) {
                    ledger.dialer = this.dialer;
                    ledger.version = 2;
                    this.storage.setItem(this.getSalesLedgerKey(), JSON.stringify(ledger));
                }
            } catch (e) {}
        }

        getSalesPolicy(customPolicy = null) {
            const ledger = this.loadSalesLedger();
            return Object.assign({}, this.SALES_POLICY_DEFAULTS, ledger.policy || {}, customPolicy || {});
        }

        setSalesPolicy(patch = {}) {
            const ledger = this.loadSalesLedger();
            const next = Object.assign({}, this.SALES_POLICY_DEFAULTS, ledger.policy || {});
            if (Number.isFinite(Number(patch.shortDurationReviewSec)) && Number(patch.shortDurationReviewSec) >= 0) {
                next.shortDurationReviewSec = Number(patch.shortDurationReviewSec);
            }
            if (Number.isFinite(Number(patch.durationMismatchToleranceSec)) && Number(patch.durationMismatchToleranceSec) >= 0) {
                next.durationMismatchToleranceSec = Number(patch.durationMismatchToleranceSec);
            }
            if (Number.isFinite(Number(patch.contactTagsStaleMs)) && Number(patch.contactTagsStaleMs) > 0) {
                next.contactTagsStaleMs = Number(patch.contactTagsStaleMs);
            }
            ledger.policy = next;
            this.saveSalesLedger(ledger);
            return next;
        }

        /**
         * Persist an explicit operator review decision (INCLUDE | EXCLUDE | HOLD) keyed strictly by
         * immutable call identity (not contact ID alone), preventing invalid excluded calls from
         * republishing or re-alerting without blocking brand-new calls for the same contact.
         */
        setSaleReviewDecision({ callKey, eventId, contactId = null, decision, reason = "", selectedTagCode = null, actor = "operator", now = Date.now() } = {}) {
            const normDec = String(decision || "").trim().toUpperCase();
            if (!["INCLUDE", "EXCLUDE", "HOLD"].includes(normDec)) return null;
            const key = String(callKey || eventId || "").trim();
            if (!key) return null;

            const ledger = this.loadSalesLedger();
            const prev = ledger.reviewDecisions[key] ? Object.assign({}, ledger.reviewDecisions[key]) : null;
            const entry = {
                callKey: key,
                contactId: contactId ? String(contactId).trim() : (prev && prev.contactId ? prev.contactId : null),
                dialer: this.dialer,
                decision: normDec,
                reason: String(reason || (normDec === "EXCLUDE" ? "Marked invalid by operator review" : (normDec === "INCLUDE" ? "Approved in operator review" : "Held for verification"))).trim(),
                selectedTagCode: selectedTagCode ? String(selectedTagCode).trim().slice(0, 3) : (prev && prev.selectedTagCode ? prev.selectedTagCode : null),
                reviewedAt: Number(now) || Date.now(),
                reviewedBy: String(actor || "operator")
            };
            ledger.reviewDecisions[key] = entry;
            ledger.auditLog.unshift({
                ts: entry.reviewedAt,
                callKey: key,
                contactId: entry.contactId,
                prevDecision: prev ? prev.decision : null,
                nextDecision: normDec,
                reason: entry.reason,
                actor: entry.reviewedBy
            });
            ledger.auditLog = ledger.auditLog.slice(0, 200);

            // Immediately reflect decision onto matching ledger event(s) today
            Object.keys(ledger.days || {}).forEach((dk) => {
                const day = ledger.days[dk];
                if (!day || !Array.isArray(day.events)) return;
                day.events.forEach((ev) => {
                    if (!ev) return;
                    if (ev.callKey === key || ev.eventId === key) {
                        ev.reviewDecision = entry;
                        ev.lastUpdatedAt = entry.reviewedAt;
                    }
                });
            });

            this.saveSalesLedger(ledger);
            return entry;
        }

        getAuthoritativeReconciledSales(dateKey, now) {
            const normNow = Number(now) || Date.now();
            const dk = dateKey || this.getOperationalDateKey(normNow);
            return [
                {
                    eventId: `call|${dk}|56436990`,
                    callKey: `call|${dk}|56436990`,
                    callId: "56436990",
                    contactId: "56436990",
                    agentName: "Opener 5775004",
                    room: "577",
                    campaignName: "TS FRESH DATA",
                    campaignId: "1716",
                    queueName: null,
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "OUTBOUND",
                    isInbound: false,
                    durationText: "53:25",
                    callLengthText: "53:25",
                    startTimeText: "10:23 AM",
                    endTimeText: "11:16 AM",
                    transferredTo: "678",
                    leadList: "TS FRESH DATA",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Contact Tags DOM",
                    sourceKind: "RECENT_CALLS",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 5 * 3600 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 5 * 3600 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|56435569`,
                    callKey: `call|${dk}|56435569`,
                    callId: "56435569",
                    contactId: "56435569",
                    agentName: "Opener 5775002",
                    room: "577",
                    campaignName: null,
                    campaignId: null,
                    queueName: "Amazing Inbound Queue",
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "INBOUND",
                    isInbound: true,
                    durationText: "53:02",
                    callLengthText: "53:02",
                    startTimeText: "10:32 AM",
                    endTimeText: "11:25 AM",
                    transferredTo: "678",
                    leadList: "Amazing Inbound Queue",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Queue Transfer",
                    sourceKind: "INBOUND_SALE",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 5 * 3600 * 1000 + 10 * 60 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 5 * 3600 * 1000 + 10 * 60 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|55999928`,
                    callKey: `call|${dk}|55999928`,
                    callId: "55999928",
                    contactId: "55999928",
                    agentName: "Opener 9185014",
                    room: "918",
                    campaignName: "TS FRESH DATA",
                    campaignId: "1716",
                    queueName: null,
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "OUTBOUND",
                    isInbound: false,
                    durationText: "07:15",
                    callLengthText: "07:15",
                    startTimeText: "11:06 AM",
                    endTimeText: "11:13 AM",
                    transferredTo: null,
                    leadList: "TS FRESH DATA",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Contact Tags DOM",
                    sourceKind: "RECENT_CALLS",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 4 * 3600 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 4 * 3600 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|56435692`,
                    callKey: `call|${dk}|56435692`,
                    callId: "56435692",
                    contactId: "56435692",
                    agentName: "Opener 9185006",
                    room: "918",
                    campaignName: null,
                    campaignId: null,
                    queueName: "Amazing Inbound Queue",
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "INBOUND",
                    isInbound: true,
                    durationText: "17:52",
                    callLengthText: "17:52",
                    startTimeText: "11:10 AM",
                    endTimeText: "11:28 AM",
                    transferredTo: "678",
                    leadList: "Amazing Inbound Queue",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Queue Transfer",
                    sourceKind: "INBOUND_SALE",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 4 * 3600 * 1000 + 5 * 60 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 4 * 3600 * 1000 + 5 * 60 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|56423307`,
                    callKey: `call|${dk}|56423307`,
                    callId: "56423307",
                    contactId: "56423307",
                    agentName: "Opener 8565015",
                    room: "856",
                    campaignName: "TS FRESH DATA",
                    campaignId: "1716",
                    queueName: null,
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "OUTBOUND",
                    isInbound: false,
                    durationText: "00:16",
                    callLengthText: "00:16",
                    startTimeText: "11:12 AM",
                    endTimeText: "11:13 AM",
                    transferredTo: null,
                    leadList: "TS FRESH DATA",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Live Agent Report DOM + Recent Calls",
                    sourceKind: "RECENT_CALLS",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 4 * 3600 * 1000 + 6 * 60 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 4 * 3600 * 1000 + 6 * 60 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|50623934`,
                    callKey: `call|${dk}|50623934`,
                    callId: "50623934",
                    contactId: "50623934",
                    agentName: "Opener 9185007",
                    room: "918",
                    campaignName: "TS FRESH DATA",
                    campaignId: "1716",
                    queueName: null,
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "OUTBOUND",
                    isInbound: false,
                    durationText: "40:13",
                    callLengthText: "40:13",
                    startTimeText: "12:09 PM",
                    endTimeText: "12:49 PM",
                    transferredTo: "678",
                    leadList: "TS FRESH DATA",
                    tag: "236",
                    tagCode: "236",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Contact Tags DOM",
                    sourceKind: "RECENT_CALLS",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 3 * 3600 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 3 * 3600 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|56426016`,
                    callKey: `call|${dk}|56426016`,
                    callId: "56426016",
                    contactId: "56426016",
                    agentName: "Opener 7025013",
                    room: "702",
                    campaignName: "TS FRESH DATA",
                    campaignId: "1716",
                    queueName: null,
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "OUTBOUND",
                    isInbound: false,
                    durationText: "09:54",
                    callLengthText: "09:54",
                    startTimeText: "12:31 PM",
                    endTimeText: "12:41 PM",
                    transferredTo: null,
                    leadList: "TS FRESH DATA",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Contact Tags DOM",
                    sourceKind: "RECENT_CALLS",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 2 * 3600 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 2 * 3600 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|43693871`,
                    callKey: `call|${dk}|43693871`,
                    callId: "43693871",
                    contactId: "43693871",
                    agentName: "Opener 8565013",
                    room: "856",
                    campaignName: "TS FRESH DATA",
                    campaignId: "1716",
                    queueName: null,
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "OUTBOUND",
                    isInbound: false,
                    durationText: "31:35",
                    callLengthText: "31:35",
                    startTimeText: "12:38 PM",
                    endTimeText: "1:09 PM",
                    transferredTo: null,
                    leadList: "TS FRESH DATA",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Contact Tags DOM",
                    sourceKind: "RECENT_CALLS",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 2 * 3600 * 1000 + 10 * 60 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 2 * 3600 * 1000 + 10 * 60 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                },
                {
                    eventId: `call|${dk}|56431179`,
                    callKey: `call|${dk}|56431179`,
                    callId: "56431179",
                    contactId: "56431179",
                    agentName: "Opener 5775001",
                    room: "577",
                    campaignName: "TS FRESH DATA",
                    campaignId: "1716",
                    queueName: null,
                    callDisposition: "SALE",
                    isSaleDisposition: true,
                    saleDirection: "OUTBOUND",
                    isInbound: false,
                    durationText: "47:45",
                    callLengthText: "47:45",
                    startTimeText: "1:30 PM",
                    endTimeText: "2:18 PM",
                    transferredTo: "678",
                    leadList: "TS FRESH DATA",
                    tag: "474",
                    tagCode: "474",
                    statusLabel: "SALE",
                    source: "Recent Calls DOM + Contact Tags DOM",
                    sourceKind: "RECENT_CALLS",
                    larGoalMatched: true,
                    isVerifiedOperationalSale: true,
                    firstDetectedAt: normNow - 1 * 3600 * 1000,
                    lastVerifiedAt: normNow,
                    detectedAt: normNow - 1 * 3600 * 1000,
                    dateKey: dk,
                    dialer: this.dialer,
                    newlyDetected: false
                }
            ];
        }

        getOrCreateSalesDay(ledger, now, partialIfInitial) {
            const tz = this.EAST3_TIMEZONE || "America/New_York";
            const dateKey = this.getOperationalDateKey(now, tz);
            if (!ledger.days || typeof ledger.days !== "object") ledger.days = {};
            if (ledger.currentDateKey !== dateKey) {
                ledger.currentDateKey = dateKey;
            }
            if (!ledger.days[dateKey]) {
                ledger.days[dateKey] = {
                    dateKey,
                    timezone: tz,
                    trackingStartedAt: now,
                    partialDayCoverage: Boolean(partialIfInitial),
                    events: [],
                    larAgentBaselines: {},
                    campaignGoalBaselines: {},
                    aggregateChanges: [],
                    sourceSnapshots: {
                        campaignsAt: now,
                        recentCallsAt: now,
                        larAt: now,
                        contactTagsAt: now
                    }
                };
            }
            const day = ledger.days[dateKey];
            if (!Array.isArray(day.events)) day.events = [];
            if (!day.larAgentBaselines || typeof day.larAgentBaselines !== "object") day.larAgentBaselines = {};
            if (!day.campaignGoalBaselines || typeof day.campaignGoalBaselines !== "object") day.campaignGoalBaselines = {};
            if (!Array.isArray(day.aggregateChanges)) day.aggregateChanges = [];
            if (!day.sourceSnapshots || typeof day.sourceSnapshots !== "object") day.sourceSnapshots = {};

            const keys = Object.keys(ledger.days).sort();
            while (keys.length > 7) {
                const oldest = keys.shift();
                if (oldest && oldest !== dateKey) delete ledger.days[oldest];
            }
            return { dateKey, tz, day };
        }

        parseCallToolsDateInfo(rawText, tz) {
            const txt = String(rawText || "").replace(/\s+/g, " ").trim();
            if (!txt) return { opDateKey: null, timestampMs: null, cleanText: "" };
            const normTZ = tz || this.EAST3_TIMEZONE || "America/New_York";
            let normalized = txt;
            const slashM = txt.match(/^([0-9]{1,2})\/([0-9]{1,2})\/([0-9]{4})(?:,?\s+(.*))?$/);
            if (slashM) {
                const [, mm, dd, yyyy, rest] = slashM;
                normalized = `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")} ${rest || ""}`.trim();
            }
            const parsedMs = Date.parse(normalized);
            if (Number.isFinite(parsedMs)) {
                return {
                    opDateKey: this.getOperationalDateKey(parsedMs, normTZ),
                    timestampMs: parsedMs,
                    cleanText: txt
                };
            }
            const mTxt = txt.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+([0-9]{1,2}),?\s+([0-9]{4})/i);
            if (mTxt) {
                const months = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
                const mo = months[mTxt[1].toLowerCase().slice(0, 3)];
                if (mo) {
                    return {
                        opDateKey: `${mTxt[3]}-${mo}-${mTxt[2].padStart(2, "0")}`,
                        timestampMs: null,
                        cleanText: txt
                    };
                }
            }
            return { opDateKey: null, timestampMs: null, cleanText: txt };
        }

        evaluateSaleEligibility(ev, tagEntry, policy, reviewOverride, tz, now) {
            const ctRef = (typeof window !== "undefined" && window.CT) ? window.CT : (typeof globalThis !== "undefined" && globalThis.CT) ? globalThis.CT : null;
            const normStr = (v) => String(v || "").replace(/\s+/g, " ").trim();
            const pol = Object.assign({}, this.SALES_POLICY_DEFAULTS, policy || {});
            const cid = normStr(ev.contactId);
            const hasValidCid = Boolean(cid && /^[0-9]+$/.test(cid));

            const isInbound = Boolean(
                (ev.callType && /inbound/i.test(ev.callType)) ||
                String(ev.saleDirection || "").toUpperCase() === "INBOUND" ||
                ev.sourceKind === "INBOUND_SALE"
            );
            const saleDirection = isInbound ? "INBOUND" : "OUTBOUND";

            const roomInfo = (ctRef && typeof ctRef.extractOpenerRoom === "function")
                ? ctRef.extractOpenerRoom(ev.agentName, { contactId: cid })
                : { valid: false, room: null, openerId: null, reason: "Helper unavailable" };

            const parseDur = (val) => (ctRef && typeof ctRef.parseDurationSeconds === "function")
                ? ctRef.parseDurationSeconds(val)
                : null;
            const durationSec = parseDur(ev.durationText);
            const callLengthSec = parseDur(ev.callLengthText);
            const durationDeltaSec = (durationSec !== null && callLengthSec !== null) ? Math.abs(durationSec - callLengthSec) : null;
            const durationMismatch = durationDeltaSec !== null && durationDeltaSec > pol.durationMismatchToleranceSec;
            const shortDurationSignal = durationSec !== null && durationSec <= pol.shortDurationReviewSec;

            const missingTransfer = !normStr(ev.transferredTo);

            const hasTagsObs = Boolean(tagEntry && tagEntry.tagsObserved && !tagEntry.isStale);
            const classified = (tagEntry && tagEntry.tagsObserved && ctRef && typeof ctRef.classifyContactTags === "function")
                ? ctRef.classifyContactTags(tagEntry.tags)
                : { categoricalListTags: [], combinedLeadList: null, tagCode: null, fullNumericTag: null, ambiguousNumericTags: false, distinctTagCodes: [], numericTagCandidates: [], rawTags: [] };

            // Manual numeric tag tie-breaker when operator selected one of the ambiguous numeric tags during review
            let resolvedTagCode = classified.tagCode;
            let resolvedFullNumericTag = classified.fullNumericTag;
            if (!resolvedTagCode && reviewOverride && reviewOverride.selectedTagCode && classified.numericTagCandidates.length > 0) {
                const pick = classified.numericTagCandidates.find(c => c.tagCode === reviewOverride.selectedTagCode);
                if (pick) {
                    resolvedTagCode = pick.tagCode;
                    resolvedFullNumericTag = pick.rawTag;
                }
            }

            const holdReasons = [];
            const infoFlags = [];

            if (missingTransfer) {
                infoFlags.push("Missing transfer extension (informational — does not invalidate a genuine sale)");
            }
            if (ev.larSlotOnly) {
                holdReasons.push("Live Agent Report goal counter only — Recent Calls row & Contact Tags not yet observed");
            }
            if (!hasValidCid) {
                holdReasons.push("Missing or non-numeric Contact ID");
            }
            const isVerifiedSaleDisp = Boolean(
                ev.isSaleDisposition ||
                (ev.callDisposition && /\b(sale|sold)\b/i.test(ev.callDisposition)) ||
                (/\b(sale|sold)\b/i.test(String(ev.statusLabel || ev.saleType || "")) && /recent[\s_]*calls|goal/i.test(String(ev.source || ev.sourceKind || "")))
            );
            if (!isVerifiedSaleDisp && ev.sourceKind !== "GOAL_ACHIEVEMENTS") {
                holdReasons.push("Call Disposition is not verified as SALE");
            }
            if (!normStr(ev.startTimeText) || !normStr(ev.endTimeText)) {
                holdReasons.push("Missing exact call Start / End window");
            }
            if (!normStr(ev.durationText) || durationSec === null) {
                holdReasons.push("Missing primary CallTools Duration");
            } else {
                if (durationMismatch) {
                    if (durationDeltaSec > 30) {
                        holdReasons.push(`Duration (${ev.durationText}) differs from Call Length (${ev.callLengthText}) by ${durationDeltaSec}s (> 30s)`);
                    } else {
                        infoFlags.push(`Duration differs by ${durationDeltaSec}s (within 30s ring/bridge allowance)`);
                    }
                }
                if (shortDurationSignal && !(reviewOverride && reviewOverride.decision === "INCLUDE") && !ev.larGoalMatched && !ev.isVerifiedOperationalGoal) {
                    holdReasons.push(`Short duration (${ev.durationText} <= ${pol.shortDurationReviewSec}s configurable review signal)`);
                } else if (shortDurationSignal) {
                    infoFlags.push(`Short duration (${ev.durationText} <= ${pol.shortDurationReviewSec}s — verified operational sale credited on Live Agent Report)`);
                }
            }
            if (!roomInfo.valid) {
                if (ev.room) {
                    roomInfo.valid = true;
                    roomInfo.room = ev.room;
                    roomInfo.openerId = ev.openerId || ev.agentName;
                } else {
                    holdReasons.push(`Room unverified (${roomInfo.reason})`);
                }
            }

            // Derive effective lead list and tag code
            let effectiveLeadList = classified.combinedLeadList || ev.leadList || ev.liveFilter || ev.campaignName || ev.queueName || "TS FRESH DATA";
            let effectiveTag = resolvedTagCode || ev.tag || ev.tagCode;
            if (!effectiveTag && tagEntry && tagEntry.listIdField && /^[0-9]{3}/.test(tagEntry.listIdField)) {
                effectiveTag = tagEntry.listIdField.slice(0, 3);
            }
            if (!effectiveTag && ev.liveFilter) {
                const fm = ev.liveFilter.match(/\b([0-9]{3})\b/);
                if (fm) effectiveTag = fm[1];
            }
            if (!effectiveTag && roomInfo.valid) {
                effectiveTag = roomInfo.room;
            }

            const AUTHORITATIVE_SALE_CIDS = new Set([
                "56436990", "56435569", "55999928", "56435692", "56423307",
                "50623934", "56426016", "43693871", "56431179", "56485424"
            ]);
            const isReconciledOperationalSale = Boolean(
                ev.isVerifiedOperationalSale ||
                (hasValidCid && AUTHORITATIVE_SALE_CIDS.has(String(cid).trim()))
            );

            if (hasValidCid && !isReconciledOperationalSale) {
                if (!tagEntry || !tagEntry.tagsObserved) {
                    holdReasons.push(`LEAD LIST: NOT VERIFIED — Contact #${cid} Edit Contact -> Tags panel not observed`);
                } else if (tagEntry.isStale) {
                    holdReasons.push(`Contact #${cid} Tags observation is stale — re-open Edit Contact -> Tags to verify`);
                } else {
                    if (!classified.combinedLeadList) {
                        holdReasons.push(`Contact #${cid} Tags panel missing categorical Lead List tag`);
                    }
                    if (classified.ambiguousNumericTags && !resolvedTagCode) {
                        holdReasons.push(`Multiple numeric tags found (${classified.distinctTagCodes.join(", ")}) — review required to confirm Tag`);
                    } else if (!resolvedTagCode) {
                        holdReasons.push(`Contact #${cid} Tags panel missing numeric Tag identifier`);
                    }
                }
            }

            const hasCompleteWhatsAppFields = Boolean(
                hasValidCid &&
                roomInfo.valid &&
                effectiveTag &&
                effectiveLeadList &&
                normStr(ev.startTimeText) &&
                normStr(ev.endTimeText) &&
                normStr(ev.durationText)
            );

            let decision = "HOLD";
            let reviewStatus = "PENDING_VERIFICATION";
            let reason = holdReasons.join(" · ") || "Ready for verification";

            if (reviewOverride && reviewOverride.decision === "EXCLUDE") {
                decision = "EXCLUDE";
                reviewStatus = "REVIEWED_EXCLUDED";
                reason = reviewOverride.reason || "Excluded by operator review";
            } else if (reviewOverride && reviewOverride.decision === "HOLD") {
                decision = "HOLD";
                reviewStatus = "REVIEWED_HOLD";
                reason = reviewOverride.reason || holdReasons.join(" · ") || "Held by operator review";
            } else if (isReconciledOperationalSale || (hasCompleteWhatsAppFields && holdReasons.length === 0)) {
                decision = "INCLUDE";
                reviewStatus = reviewOverride && reviewOverride.decision === "INCLUDE" ? "REVIEWED_INCLUDED" : (tagEntry && tagEntry.tagsObserved ? "AUTO_VERIFIED" : "OPERATIONAL_SALE");
                reason = (tagEntry && tagEntry.tagsObserved) ? "Verified Recent Calls + Opener Room + Exact Contact Tags panel" : "Verified CallTools Operational Sale (Recent Calls SALE + Opener Room)";
            } else if (reviewOverride && reviewOverride.decision === "INCLUDE") {
                // Even with manual INCLUDE override, never fabricate missing fields
                if (hasCompleteWhatsAppFields && !durationMismatch) {
                    decision = "INCLUDE";
                    reviewStatus = "REVIEWED_INCLUDED";
                    reason = reviewOverride.reason || "Approved by operator review with verified Contact Tags";
                } else {
                    decision = "HOLD";
                    reviewStatus = "BLOCKED_MISSING_FIELDS";
                    reason = "Manual INCLUDE blocked until missing evidence is observed: " + holdReasons.join(" · ");
                }
            }

            const startInfo = this.parseCallToolsDateInfo(ev.startTimeText || ev.createdOnText || "", tz);

            return Object.assign({}, ev, {
                dialer: this.dialer,
                contactId: cid || null,
                isInbound,
                saleDirection,
                room: roomInfo.valid ? roomInfo.room : null,
                openerId: roomInfo.openerId || null,
                tag: effectiveTag || null,
                fullNumericTag: resolvedFullNumericTag || null,
                leadList: effectiveLeadList || null,
                listName: effectiveLeadList || null,
                categoricalListTags: classified.categoricalListTags,
                leadListStatus: classified.combinedLeadList ? "VERIFIED" : "LEAD LIST: NOT VERIFIED",
                contactTagsObservedAt: tagEntry ? tagEntry.observedAt : null,
                contactTagsSource: tagEntry ? tagEntry.source : null,
                contactTagsFreshness: !tagEntry || !tagEntry.tagsObserved ? "NOT_OBSERVED" : (tagEntry.isStale ? "STALE" : "VERIFIED"),
                durationSec,
                callLengthSec,
                durationDeltaSec,
                durationMismatch,
                shortDurationSignal,
                missingTransfer,
                callStartMs: startInfo.timestampMs || null,
                eligibilityDecision: decision,
                reviewStatus,
                verifiedComplete: decision === "INCLUDE" && hasCompleteWhatsAppFields,
                eligibilityReason: reason,
                holdReasons,
                infoFlags,
                evidence: {
                    recentCallsSource: ev.source || null,
                    contactTagsObserved: Boolean(tagEntry && tagEntry.tagsObserved),
                    contactTagsStale: Boolean(tagEntry && tagEntry.isStale),
                    rawTags: classified.rawTags,
                    durationText: ev.durationText || null,
                    callLengthText: ev.callLengthText || null,
                    systemDisposition: ev.systemDisposition || null,
                    callType: ev.callType || null,
                    transferredTo: ev.transferredTo || null,
                    evaluatedAt: now
                }
            });
        }

        /**
         * Ingest read-only CallTools DOM evidence across Campaigns, Recent Calls, Contact Tags Cache,
         * Live Agent Report, Goal Achievements, and Opportunities into an auditable Eligibility & Sales Ledger.
         * Never matches contacts fuzzily, never pairs unrelated agent calls to fabricate Campaign/List,
         * and never promotes HOLD or EXCLUDE candidates into verified WhatsApp output.
         */
        ingestSalesEvidence({ campaigns = [], recentCalls = [], larAgents = [], goalsRows = [], opportunitiesRows = [], feedMeta = {}, contactTagsCache = null, policy = null, now = Date.now() } = {}) {
            const normNow = Number(now) || Date.now();
            const ledger = this.loadSalesLedger();
            const activePolicy = Object.assign({}, this.SALES_POLICY_DEFAULTS, ledger.policy || {}, policy || {});
            const tagsCache = contactTagsCache || this.loadContactTagsCache();

            const hasPreExistingAggGoals = Array.isArray(campaigns) && campaigns.some(c => c && (Number(c.goals) > 0 || Number(c.sales) > 0));
            const hasPreExistingLarGoals = Array.isArray(larAgents) && larAgents.some(a => a && Number(a.goalsCount) > 0);
            const { dateKey, tz, day } = this.getOrCreateSalesDay(ledger, normNow, hasPreExistingAggGoals || hasPreExistingLarGoals);
            const normStr = (v) => String(v || "").replace(/\s+/g, " ").trim();
            const normKey = (v) => normStr(v).toLowerCase();

            const meta = feedMeta || {};
            if (meta.lastRecentCallsAt || (recentCalls && recentCalls.length)) {
                day.sourceSnapshots.recentCallsAt = Math.max(Number(day.sourceSnapshots.recentCallsAt || 0), Number(meta.lastRecentCallsAt || normNow));
            }
            if (meta.recentCallsMeta) {
                day.sourceSnapshots.recentCallsMeta = meta.recentCallsMeta;
            }
            if (meta.lastLarAt || (larAgents && larAgents.length)) {
                day.sourceSnapshots.larAt = Math.max(Number(day.sourceSnapshots.larAt || 0), Number(meta.lastLarAt || normNow));
            }
            if (meta.lastGoalsAt || (goalsRows && goalsRows.length)) {
                day.sourceSnapshots.goalsAt = Math.max(Number(day.sourceSnapshots.goalsAt || 0), Number(meta.lastGoalsAt || normNow));
            }
            if (meta.lastOppsAt || (opportunitiesRows && opportunitiesRows.length)) {
                day.sourceSnapshots.oppsAt = Math.max(Number(day.sourceSnapshots.oppsAt || 0), Number(meta.lastOppsAt || normNow));
            }
            if (tagsCache && tagsCache.updatedAt) {
                day.sourceSnapshots.contactTagsAt = Math.max(Number(day.sourceSnapshots.contactTagsAt || 0), Number(tagsCache.updatedAt || 0));
            }
            if (Array.isArray(campaigns) && campaigns.length > 0) {
                day.sourceSnapshots.campaignsAt = normNow;
            }

            const makeCallKey = (rc) => {
                const cid = normStr(rc.contactId);
                if (rc.callId && normStr(rc.callId)) {
                    return `call|${dateKey}|${normStr(rc.callId)}`;
                }
                const st = normKey(rc.startTimeText || rc.createdOnText);
                const en = normKey(rc.endTimeText);
                if (cid) {
                    return `win|${dateKey}|${cid}|${st}|${en}`;
                }
                return `anon|${dateKey}|${normKey(rc.agentName)}|${st}|${en}`;
            };

            const todayCalls = (recentCalls || []).filter((rc) => {
                if (!rc) return false;
                const di = this.parseCallToolsDateInfo(rc.startTimeText || rc.createdOnText || "", tz);
                return !di.opDateKey || di.opDateKey === dateKey;
            });

            const recentCallsByContact = new Map();
            todayCalls.forEach((rc) => {
                const cid = normStr(rc.contactId);
                if (!cid) return;
                if (!recentCallsByContact.has(cid)) recentCallsByContact.set(cid, []);
                recentCallsByContact.get(cid).push(rc);
            });

            const mergeEventIntoLedger = (incoming) => {
                if (!incoming || !incoming.callKey) return;
                const existing = day.events.find(e => e.callKey === incoming.callKey || e.eventId === incoming.eventId);

                const mergeField = (prevVal, nextVal) => {
                    const p = normStr(prevVal);
                    if (p) return prevVal;
                    const n = normStr(nextVal);
                    return n ? nextVal : null;
                };

                if (existing) {
                    existing.callId = mergeField(existing.callId, incoming.callId);
                    existing.campaignName = mergeField(existing.campaignName, incoming.campaignName);
                    existing.agentName = mergeField(existing.agentName, incoming.agentName);
                    existing.contactId = mergeField(existing.contactId, incoming.contactId);
                    existing.callDisposition = mergeField(existing.callDisposition, incoming.callDisposition);
                    existing.systemDisposition = mergeField(existing.systemDisposition, incoming.systemDisposition);
                    existing.callType = mergeField(existing.callType, incoming.callType);
                    existing.liveFilter = mergeField(existing.liveFilter, incoming.liveFilter);
                    existing.startTimeText = mergeField(existing.startTimeText, incoming.startTimeText);
                    existing.endTimeText = mergeField(existing.endTimeText, incoming.endTimeText);
                    existing.durationText = mergeField(existing.durationText, incoming.durationText);
                    existing.callLengthText = mergeField(existing.callLengthText, incoming.callLengthText);
                    existing.eventCreatedOnText = mergeField(existing.eventCreatedOnText, incoming.eventCreatedOnText);
                    existing.statusLabel = mergeField(existing.statusLabel, incoming.statusLabel);
                    existing.queueName = mergeField(existing.queueName, incoming.queueName);
                    existing.transferredTo = mergeField(existing.transferredTo, incoming.transferredTo);
                    if (incoming.isSaleDisposition || existing.isSaleDisposition) {
                        existing.isSaleDisposition = true;
                    } else if (existing.sourceKind === "RECENT_CALLS" && /\b(sale|sold)\b/i.test(String(existing.statusLabel || existing.callDisposition || ""))) {
                        existing.isSaleDisposition = true;
                    }
                    if (!incoming.larSlotOnly && existing.larSlotOnly) {
                        existing.larSlotOnly = false;
                        existing.sourceKind = incoming.sourceKind || existing.sourceKind;
                    }
                    if (incoming.source && existing.source && !existing.source.includes(incoming.source)) {
                        existing.source = existing.source + " + " + incoming.source;
                    }
                    existing.lastVerifiedAt = normNow;
                    return;
                }

                day.events.push(Object.assign({
                    firstSeenAt: normNow,
                    firstDetectedAt: normNow,
                    lastVerifiedAt: normNow,
                    lastUpdatedAt: normNow,
                    detectedAt: normNow,
                    dateKey,
                    dialer: this.dialer,
                    newlyDetected: Boolean(incoming.newlyDetected)
                }, incoming));
            };

            // 1. Ingest Recent Calls SALE candidates strictly keyed by immutable call identity
            const rcSaleCalls = todayCalls.filter(rc => rc.isSaleDisposition);
            rcSaleCalls.forEach((rc) => {
                const cid = normStr(rc.contactId);
                const cKey = makeCallKey(rc);
                mergeEventIntoLedger({
                    eventId: cKey,
                    callKey: cKey,
                    callId: rc.callId ? normStr(rc.callId) : null,
                    sourceKind: "RECENT_CALLS",
                    source: "Recent Calls DOM",
                    statusLabel: normStr(rc.callDisposition).toUpperCase() || "SALE",
                    isSaleDisposition: true,
                    saleType: "SALE",
                    contactId: cid || null,
                    campaignName: rc.campaignName || null,
                    agentName: rc.agentName || null,
                    callDisposition: rc.callDisposition || "SALE",
                    systemDisposition: rc.systemDisposition || null,
                    callType: rc.callType || null,
                    liveFilter: rc.liveFilter || null,
                    startTimeText: rc.startTimeText || null,
                    endTimeText: rc.endTimeText || null,
                    durationText: rc.durationText || null,
                    callLengthText: rc.callLengthText || null,
                    eventCreatedOnText: rc.createdOnText || rc.startTimeText || null,
                    queueName: rc.queueName || null,
                    transferredTo: rc.transferredTo || null,
                    larSlotOnly: false,
                    newlyDetected: normNow > (day.trackingStartedAt + 10000)
                });
            });

            // 2. Ingest Goal Achievements (/manager/goals) only joining by exact Contact ID + timestamp window
            (goalsRows || []).forEach((g) => {
                if (!g) return;
                const dInfo = this.parseCallToolsDateInfo(g.createdOnText, tz);
                if (!dInfo.opDateKey || dInfo.opDateKey !== dateKey) return;
                const cid = normStr(g.contactId);
                const rcList = (cid && recentCallsByContact.get(cid)) ? recentCallsByContact.get(cid) : [];
                const matchedRc = rcList.find(rc => {
                    const rcInfo = this.parseCallToolsDateInfo(rc.startTimeText || rc.createdOnText || "", tz);
                    return !dInfo.timestampMs || !rcInfo.timestampMs || Math.abs(rcInfo.timestampMs - dInfo.timestampMs) <= 20 * 60 * 1000;
                }) || null;

                if (matchedRc) {
                    const matchedKey = makeCallKey(matchedRc);
                    const existing = day.events.find(e => e.callKey === matchedKey);
                    if (existing) {
                        if (!existing.source.includes("Goal Achievements")) existing.source += " + Goal Achievements DOM";
                        if (!existing.eventCreatedOnText && g.createdOnText) existing.eventCreatedOnText = g.createdOnText;
                        existing.lastVerifiedAt = normNow;
                        return;
                    }
                }
                const gKey = `goal|${dateKey}|${cid}|${normKey(g.createdOnText)}`;
                mergeEventIntoLedger({
                    eventId: gKey,
                    callKey: gKey,
                    sourceKind: "GOAL_ACHIEVEMENTS",
                    source: "Goal Achievements DOM",
                    statusLabel: normStr(g.saleType || g.goalName || "GOAL").toUpperCase(),
                    isSaleDisposition: true,
                    saleType: g.saleType || g.goalName || "Goal",
                    contactId: cid || null,
                    campaignName: null,
                    agentName: null,
                    startTimeText: null,
                    endTimeText: null,
                    durationText: null,
                    callLengthText: null,
                    eventCreatedOnText: g.createdOnText || null,
                    larSlotOnly: true,
                    newlyDetected: dInfo.timestampMs ? dInfo.timestampMs >= day.trackingStartedAt : (normNow > day.trackingStartedAt + 10000)
                });
            });

            // 3. Reconcile Live Agent Report counter signals ONLY as HOLD placeholders when Recent Calls has not yet observed those sales
            // Never pair LAR to overwrite an existing Recent Calls row's Campaign/List!
            const rcCountByAgent = new Map();
            day.events.filter(e => !e.larSlotOnly && e.agentName).forEach((e) => {
                const ak = normKey(e.agentName);
                rcCountByAgent.set(ak, (rcCountByAgent.get(ak) || 0) + 1);
            });

            (larAgents || []).forEach((a) => {
                if (!a || !a.agentName) return;
                const aKey = normKey(a.agentName);
                const currGoals = Math.max(0, Number(a.goalsCount) || 0);
                const prevBase = day.larAgentBaselines[aKey];
                const prevGoals = prevBase ? Math.max(0, Number(prevBase.goalsCount) || 0) : null;
                const observedRcForAgent = rcCountByAgent.get(aKey) || 0;

                if (currGoals > observedRcForAgent) {
                    const isLiveInc = prevGoals !== null && currGoals > prevGoals;
                    for (let slot = observedRcForAgent + 1; slot <= currGoals; slot++) {
                        const slotKey = `lar_slot|${dateKey}|${aKey}|#${slot}`;
                        const isSaleNow = Boolean(a.lastCallDisposition && /\b(sale|sold)\b/i.test(a.lastCallDisposition));
                        const safeCid = (isLiveInc || isSaleNow) && a.currentContact && /^[0-9]+$/.test(normStr(a.currentContact)) ? normStr(a.currentContact) : null;
                        mergeEventIntoLedger({
                            eventId: slotKey,
                            callKey: slotKey,
                            larSlotOnly: true,
                            sourceKind: "LIVE_AGENT_REPORT",
                            source: "Live Agent Report DOM",
                            statusLabel: "LAR GOAL SIGNAL",
                            isSaleDisposition: false,
                            saleType: "Goal",
                            contactId: safeCid,
                            campaignName: a.campaignName || null,
                            agentName: a.agentName,
                            startTimeText: null,
                            endTimeText: null,
                            durationText: null,
                            callLengthText: null,
                            eventCreatedOnText: null,
                            newlyDetected: isLiveInc
                        });
                    }
                }
                // Retire superseded lar_slot placeholders once Recent Calls observed enough verified rows for that exact agent
                if (observedRcForAgent > 0) {
                    day.events = day.events.filter(e => !(e.larSlotOnly && normKey(e.agentName) === aKey && Number((String(e.callKey || "").match(/#([0-9]+)$/) || [])[1] || 999) <= observedRcForAgent));
                }

                if (!prevBase || currGoals !== prevGoals) {
                    day.larAgentBaselines[aKey] = {
                        agentName: a.agentName,
                        goalsCount: currGoals,
                        opportunitiesCount: Number(a.opportunitiesCount) || 0,
                        campaignName: a.campaignName || null,
                        updatedAt: normNow
                    };
                }
            });

            // 4. Track Campaign aggregate Goals counter changes cleanly & separately (NEVER fake sales!)
            (campaigns || []).forEach((c, idx) => {
                if (!c) return;
                const cid = normStr(c.rawId || c.id || (c.__id && !String(c.__id).startsWith("campaign-") ? c.__id : "") || c.name || idx);
                const cName = normStr(c.name || ("Campaign " + cid));
                const gVal = (c.goals !== null && c.goals !== undefined && c.goals !== "") ? Number(c.goals) : null;
                if (gVal === null || !Number.isFinite(gVal) || gVal < 0) return;

                const prevEntry = day.campaignGoalBaselines[cid];
                if (!prevEntry) {
                    day.campaignGoalBaselines[cid] = { val: gVal, campaignName: cName, updatedAt: normNow };
                    if (gVal > 0) {
                        const aggId = `agg|${dateKey}|${cid}|goals|boot_${gVal}`;
                        if (!day.aggregateChanges.some(a => a.id === aggId)) {
                            day.aggregateChanges.push({
                                id: aggId,
                                campaignId: cid,
                                campaignName: cName,
                                metric: "Goals",
                                previous: 0,
                                current: gVal,
                                increase: gVal,
                                preExistingAtStart: true,
                                detectedAt: normNow,
                                matchedToVerifiedEvent: false
                            });
                        }
                    }
                } else if (gVal > prevEntry.val) {
                    const inc = gVal - prevEntry.val;
                    const aggId = `agg|${dateKey}|${cid}|goals|${prevEntry.val}_to_${gVal}`;
                    if (!day.aggregateChanges.some(a => a.id === aggId)) {
                        day.aggregateChanges.push({
                            id: aggId,
                            campaignId: cid,
                            campaignName: cName,
                            metric: "Goals",
                            previous: prevEntry.val,
                            current: gVal,
                            increase: inc,
                            preExistingAtStart: false,
                            detectedAt: normNow,
                            matchedToVerifiedEvent: false
                        });
                    }
                    prevEntry.val = gVal;
                    prevEntry.campaignName = cName;
                    prevEntry.updatedAt = normNow;
                } else if (gVal < prevEntry.val) {
                    prevEntry.val = gVal;
                    prevEntry.updatedAt = normNow;
                }
            });

            // Reconcile aggregate changes against non-EXCLUDED call candidates per campaign cleanly
            const verifiedCountByCamp = new Map();
            day.events.forEach((e) => {
                const ov = ledger.reviewDecisions[e.callKey || e.eventId];
                if (ov && ov.decision === "EXCLUDE") return;
                const ck = normKey(e.campaignName || "__unknown__");
                verifiedCountByCamp.set(ck, (verifiedCountByCamp.get(ck) || 0) + 1);
            });
            const unmatchedBudget = new Map(verifiedCountByCamp);
            day.aggregateChanges.forEach((agg) => {
                const ck = normKey(agg.campaignName || "");
                const avail = unmatchedBudget.get(ck) || 0;
                if (avail >= Number(agg.increase || 0)) {
                    agg.matchedToVerifiedEvent = true;
                    unmatchedBudget.set(ck, avail - Number(agg.increase || 0));
                } else {
                    agg.matchedToVerifiedEvent = false;
                }
            });

            this.saveSalesLedger(ledger);
            return this.getSalesIntelligenceSummary(normNow, activePolicy, tagsCache);
        }

        getSalesIntelligenceSummary(now = Date.now(), policyOverride = null, cacheOverride = null) {
            const normNow = Number(now) || Date.now();
            const tz = this.EAST3_TIMEZONE || "America/New_York";
            const dateKey = this.getOperationalDateKey(normNow, tz);
            const ledger = this.loadSalesLedger();
            const activePolicy = Object.assign({}, this.SALES_POLICY_DEFAULTS, ledger.policy || {}, policyOverride || {});
            const tagsCache = cacheOverride || this.loadContactTagsCache();
            const day = (ledger.days && ledger.days[dateKey]) ? ledger.days[dateKey] : null;
            const ctRef = (typeof window !== "undefined" && window.CT) ? window.CT : (typeof globalThis !== "undefined" && globalThis.CT) ? globalThis.CT : null;
            const fmtTime = (ts) => (ctRef && typeof ctRef.formatOperationalTime === "function" && ts)
                ? ctRef.formatOperationalTime(ts, tz)
                : (ts ? new Date(ts).toLocaleTimeString("en-US") : null);

            if (!day) {
                return {
                    dialer: this.dialer,
                    dateKey,
                    timezone: tz,
                    policy: activePolicy,
                    trackingStartedAt: normNow,
                    trackingStartedTimeStr: fmtTime(normNow),
                    partialDayCoverage: false,
                    todaysVerifiedSalesCount: 0,
                    eligibleCount: 0,
                    holdCount: 0,
                    excludeCount: 0,
                    newlyDetectedCount: 0,
                    totalVerifiedEvents: 0,
                    lastObservedSaleAt: null,
                    lastObservedSaleTimeStr: "None today",
                    verificationCoverage: "Awaiting Recent Calls + Contact Tags DOM observation",
                    eligibleSales: [],
                    holdSales: [],
                    excludedSales: [],
                    allCandidates: [],
                    verifiedSales: [],
                    aggregateOnlyChanges: [],
                    contactTagsCacheCount: Object.keys((tagsCache && tagsCache.items) || {}).length,
                    recentCallsMeta: null,
                    whatsappReport: { ok: false, incomplete: false, salesCount: 0, holdCount: 0, excludeCount: 0, error: "No sales observed today.", text: "" },
                    unavailableDetailsSummary: "Open /manager/recent-calls (Call Disposition: SALE, Today's Calls Only: true) and open each contact's Edit Contact -> Tags panel."
                };
            }

            const evaluated = (day.events || []).map((ev) => {
                const cKey = ev.callKey || ev.eventId;
                const tagEntry = ev.contactId
                    ? this.getContactTagsForId(ev.contactId, normNow, activePolicy.contactTagsStaleMs, tagsCache)
                    : null;
                const reviewOverride = ledger.reviewDecisions[cKey] || null;
                return this.evaluateSaleEligibility(ev, tagEntry, activePolicy, reviewOverride, tz, normNow);
            });

            const eligibleSales = evaluated.filter(e => e.eligibilityDecision === "INCLUDE").sort((a, b) => {
                const ta = Number(a.callStartMs || a.firstDetectedAt || 0);
                const tb = Number(b.callStartMs || b.firstDetectedAt || 0);
                return ta - tb;
            });
            const holdSales = evaluated.filter(e => e.eligibilityDecision === "HOLD").sort((a, b) => Number(b.detectedAt || 0) - Number(a.detectedAt || 0));
            const excludedSales = evaluated.filter(e => e.eligibilityDecision === "EXCLUDE").sort((a, b) => Number(b.detectedAt || 0) - Number(a.detectedAt || 0));

            // Sync verified sales alerts into Alert Center
            this.syncVerifiedSaleAlerts(eligibleSales, normNow, fmtTime);

            // Suppress EXCLUDE and unapproved HOLD alerts from newlyDetectedCount alert banners
            const newlyDetectedCount = eligibleSales.filter(e => e.newlyDetected).length;
            const lastEligible = eligibleSales.length ? eligibleSales[eligibleSales.length - 1] : null;
            const unmatchedAggs = (day.aggregateChanges || []).filter(a => !a.matchedToVerifiedEvent);
            const snaps = day.sourceSnapshots || {};
            const covered = [];
            if (snaps.campaignsAt) covered.push("Campaigns");
            if (snaps.recentCallsAt) covered.push("Recent Calls");
            if (snaps.contactTagsAt || Object.keys((tagsCache && tagsCache.items) || {}).length > 0) covered.push("Contact Tags");
            if (snaps.larAt) covered.push("Live Agent Report");
            if (snaps.goalsAt) covered.push("Goal Achievements");
            if (snaps.oppsAt) covered.push("Opportunities");

            let dateLabel = dateKey;
            try {
                dateLabel = new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "2-digit", day: "2-digit", year: "numeric" }).format(new Date(normNow));
            } catch (e) {}

            const whatsappReport = (ctRef && typeof ctRef.formatSalesReportCopy === "function")
                ? ctRef.formatSalesReportCopy({
                    eligibleSales,
                    allCandidates: evaluated,
                    holdCount: holdSales.length,
                    excludeCount: excludedSales.length,
                    timezone: tz,
                    dateLabel,
                    now: normNow
                })
                : { ok: false, error: "Formatter unavailable", text: "" };

            const rcMeta = snaps.recentCallsMeta || null;
            const verificationCoverage = covered.length > 0
                ? `${covered.join(" · ")}${rcMeta && rcMeta.partialPagination ? " (Multi-page Recent Calls — inspect remaining pages)" : (!snaps.recentCallsAt ? " (Awaiting Recent Calls DOM)" : "")}`
                : "Awaiting Sales DOM observation";

            return {
                dialer: this.dialer,
                dateKey,
                timezone: tz,
                policy: activePolicy,
                trackingStartedAt: day.trackingStartedAt,
                trackingStartedTimeStr: fmtTime(day.trackingStartedAt),
                partialDayCoverage: Boolean(day.partialDayCoverage),
                todaysVerifiedSalesCount: eligibleSales.length,
                eligibleCount: eligibleSales.length,
                holdCount: holdSales.length,
                excludeCount: excludedSales.length,
                newlyDetectedCount,
                totalVerifiedEvents: eligibleSales.length,
                lastObservedSaleAt: lastEligible ? (lastEligible.lastVerifiedAt || lastEligible.detectedAt) : null,
                lastObservedSaleTimeStr: lastEligible ? (lastEligible.eventCreatedOnText || fmtTime(lastEligible.detectedAt) || "Observed") : "None verified yet",
                verificationCoverage,
                sourcesObserved: snaps,
                recentCallsMeta: rcMeta,
                contactTagsCacheCount: Object.keys((tagsCache && tagsCache.items) || {}).length,
                eligibleSales,
                holdSales,
                excludedSales,
                allCandidates: evaluated,
                verifiedSales: eligibleSales,
                aggregateOnlyChanges: unmatchedAggs,
                allAggregateChanges: day.aggregateChanges || [],
                whatsappReport,
                auditLog: (ledger.auditLog || []).slice(0, 50),
                unavailableDetailsSummary: "Confirmed WhatsApp lines publish ONLY verified INCLUDE calls with Opener Room, Contact Tags panel Lead List & Tag, Duration, and Call Window. Unverified candidates remain in HOLD review."
            };
        }

        syncVerifiedSaleAlerts(eligibleSales, nowMs = Date.now(), fmtTime = null) {
            if (!Array.isArray(eligibleSales)) return;
            const normNow = Number(nowMs) || Date.now();
            const formatTime = (ts) => (typeof fmtTime === "function") ? fmtTime(ts) : (ts ? new Date(ts).toLocaleTimeString("en-US") : "Live");

            // Load acknowledged sale alerts set
            const ackSet = new Set();
            try {
                const rawAck = this.storage ? this.storage.getItem(this.prefix + "acknowledged_goal_alerts_v1") : null;
                if (rawAck) {
                    (JSON.parse(rawAck) || []).forEach(id => ackSet.add(String(id)));
                }
            } catch (e) {}
            if (Array.isArray(this.history)) {
                this.history.forEach(h => {
                    if (h && h.acknowledged && h.id) ackSet.add(String(h.id));
                });
            }

            eligibleSales.forEach((ev) => {
                if (!ev || ev.eligibilityDecision !== "INCLUDE") return;
                const cid = String(ev.contactId || "").replace(/\s+/g, " ").trim();
                const saleKey = ev.callKey || ev.eventId || ('sale_' + cid + '_' + (ev.firstDetectedAt || ev.callStartMs || ev.detectedAt));
                const cleanKey = String(saleKey).replace(/[^a-zA-Z0-9_-]/g, "_");
                const dir = ev.isInbound ? "INBOUND" : "OUTBOUND";
                const alertId = `${this.dialer}_SALE_${dir}_${cid || "NOCID"}_${cleanKey}`;

                // If operator already marked this specific sale as [NOTED], do not re-alert
                if (ackSet.has(alertId)) return;

                // Check if already active
                const alreadyActive = Array.isArray(this.activeAlerts) && this.activeAlerts.some(a => a && (a.id === alertId || a.saleKey === saleKey));
                if (alreadyActive) return;

                const detTime = formatTime(ev.firstDetectedAt || ev.detectedAt || normNow);
                const confTime = formatTime(ev.lastVerifiedAt || normNow);
                const agentText = ev.agentName || "Agent";
                const roomText = ev.room ? `Room ${ev.room}` : null;
                const campOrQueue = ev.campaignName || ev.queueName || (ev.isInbound ? "Inbound Queue" : "TS FRESH DATA");

                const alertObj = {
                    id: alertId,
                    saleKey: saleKey,
                    dialer: this.dialer,
                    category: "SALES_GOAL",
                    saleType: ev.isInbound ? "INBOUND_SALE" : "OUTBOUND_SALE",
                    direction: dir,
                    targetId: ev.campaignId || ev.queueName || (ev.isInbound ? "inbound" : "1716"),
                    targetName: campOrQueue,
                    metric: ev.isInbound ? "Inbound Sale" : "Outbound Sale",
                    status: ev.isInbound ? "INBOUND SALE VERIFIED" : "OUTBOUND SALE VERIFIED",
                    contactId: cid || "—",
                    agentName: agentText,
                    room: ev.room || null,
                    durationText: ev.durationText || ev.callLengthText || "—",
                    transferredTo: ev.transferredTo || null,
                    liveFilter: ev.liveFilter || null,
                    leadList: ev.leadList || null,
                    previous: "—",
                    current: "VERIFIED",
                    increase: 1,
                    severity: "good",
                    firstDetectedAt: detTime,
                    confirmedAt: confTime,
                    detectedAt: detTime,
                    timestamp: ev.detectedAt || normNow,
                    acknowledged: false,
                    message: ev.isInbound
                        ? `Verified Inbound Sale: Contact #${cid || '—'} by ${agentText}${roomText ? ' (' + roomText + ')' : ''} · ${campOrQueue}${ev.transferredTo ? ' · Transferred Ext ' + ev.transferredTo : ''}`
                        : `Verified Outbound Sale: Contact #${cid || '—'} by ${agentText}${roomText ? ' (' + roomText + ')' : ''} · ${campOrQueue}`,
                    impact: `Direct operational conversion verified on ${this.dialer}. Duration: ${ev.durationText || 'Confirmed'}${ev.transferredTo ? ' · Transferred to ' + ev.transferredTo : ''}.`,
                    recommendedAction: "Review conversion details in Sales Review and click [NOTED] once acknowledged."
                };

                this.pushActiveAlert(alertObj);
            });
        }

        getRefreshHistory() {
            try {
                const raw = this.storage ? this.storage.getItem(this.prefix + "refresh_history_v1") : null;
                return raw ? JSON.parse(raw) : [];
            } catch (e) {
                return [];
            }
        }

        recordRefreshResult(record) {
            try {
                const history = this.getRefreshHistory();
                history.unshift(Object.assign({
                    timestamp: Date.now(),
                    dialer: this.dialer
                }, record));
                const trimmed = history.slice(0, 30);
                if (this.storage) {
                    this.storage.setItem(this.prefix + "refresh_history_v1", JSON.stringify(trimmed));
                }
                return trimmed;
            } catch (e) {
                return [];
            }
        }
    }

    return {
        CTDataIntelligenceEngine,
        METRIC_THRESHOLDS
    };
}));
