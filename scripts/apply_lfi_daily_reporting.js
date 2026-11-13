const fs = require('fs');
const path = require('path');

const baseDir = path.resolve(__dirname, '..');
const srcDir = path.join(baseDir, 'CT_OPERATIONS_DUAL_DIALER_RELEASE', 'CT_Operations_Monitor_East3', 'src');

console.log('--- Applying Live Filter Daily Reporting to EAST-3 ---');

// 1. HELPERS.JS
{
    const p = path.join(srcDir, 'helpers.js');
    let src = fs.readFileSync(p, 'utf8');

    const reportFormatterCode = [
        '/**',
        ' * Format a comprehensive 25-point Live Filter Operational Intelligence Report.',
        ' * Supports three distinct operational views:',
        ' *   - "live": Today continuous real-time ledger report',
        ' *   - "snapshot": Last successfully persisted valid observation',
        ' *   - "historical": Saved daily reports for a previous operational date',
        ' */',
        'CT.formatFilterDailyReport = function (reportData) {',
        '    const data = reportData && typeof reportData === "object" ? reportData : {};',
        '    const view = String(data.view || "live").toLowerCase();',
        '    const tz = data.timezone || CT.EAST3_TIMEZONE || "America/New_York";',
        '    const dateKey = data.dateKey || CT.getOperationalDateKey(Date.now(), tz);',
        '    const filterName = String(data.filterName || data.name || "NOT AVAILABLE").trim();',
        '    const filterId = (data.filterId !== null && data.filterId !== undefined && String(data.filterId).trim() !== "" && !/^filter-[0-9]+$/i.test(String(data.filterId)))',
        '        ? String(data.filterId).trim()',
        '        : "NOT AVAILABLE";',
        '',
        '    const fmtNum = function (val) {',
        '        if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "NOT AVAILABLE";',
        '        return Number(val).toLocaleString("en-US");',
        '    };',
        '    const fmtPct = function (val) {',
        '        if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "NOT AVAILABLE";',
        '        return Number(val).toFixed(1) + "%";',
        '    };',
        '',
        '    const dials = (data.dialsToday !== null && data.dialsToday !== undefined) ? Number(data.dialsToday) : null;',
        '    const human = (data.humanConnectsToday !== null && data.humanConnectsToday !== undefined) ? Number(data.humanConnectsToday) : null;',
        '    const agent = (data.agentConnectsToday !== null && data.agentConnectsToday !== undefined) ? Number(data.agentConnectsToday) : null;',
        '',
        '    let humanRate = null;',
        '    if (dials !== null && dials > 0 && human !== null) {',
        '        humanRate = (human / dials) * 100;',
        '    }',
        '    let agentRate = null;',
        '    if (dials !== null && dials > 0 && agent !== null) {',
        '        agentRate = (agent / dials) * 100;',
        '    }',
        '',
        '    const campaignsUsing = Array.isArray(data.campaignsUsing) && data.campaignsUsing.length',
        '        ? data.campaignsUsing.join(", ")',
        '        : (data.runningCampaigns ? data.runningCampaigns : "None currently observed");',
        '',
        '    const firstObsStr = data.firstObservedAt ? CT.formatOperationalTime(data.firstObservedAt, tz) : "NOT AVAILABLE";',
        '    const lastObsStr = data.lastObservedAt ? CT.formatOperationalTime(data.lastObservedAt, tz) : "NOT AVAILABLE";',
        '',
        '    const viewTitle = (view === "snapshot" ? "LAST PERSISTED SNAPSHOT" : (view === "historical" ? "HISTORICAL DAILY REPORT" : "LIVE TODAY"));',
        '',
        '    const lines = [',
        '        "==================================================",',
        '        "LIVE FILTER OPERATIONAL INTELLIGENCE REPORT",',
        '        "==================================================",',
        '        "DIALER: " + (data.dialer || "EAST-3"),',
        '        "REPORT VIEW: " + viewTitle,',
        '        "OPERATIONAL DATE: " + dateKey + " (" + tz + ")",',
        '        "FILTER NAME: " + filterName,',
        '        "FILTER ID: " + filterId,',
        '        "STATUS: " + (data.status || "NOT AVAILABLE"),',
        '        "AVAILABLE LEADS: " + fmtNum(data.availableLeads),',
        '        "TOTAL MATCHING CONTACTS: " + fmtNum(data.totalMatchingContacts),',
        '        "--------------------------------------------------",',
        '        "OPERATIONAL SESSIONS & CAMPAIGNS",',
        '        "--------------------------------------------------",',
        '        "VERIFIED RUN SESSIONS: " + (data.runsToday !== null && data.runsToday !== undefined ? fmtNum(data.runsToday) : "NOT AVAILABLE"),',
        '        "CAMPAIGNS ASSIGNED: " + campaignsUsing,',
        '        "FIRST OBSERVATION TODAY: " + firstObsStr,',
        '        "LAST SUCCESSFUL OBSERVATION: " + lastObsStr,',
        '        "MONITORING COVERAGE: " + (data.monitoringCoverage || (data.partialDayCoverage ? "PARTIAL DAY (Mid-day start; pre-session dials excluded)" : "FULL CONTINUOUS SESSION")),',
        '        "ATTRIBUTION CONFIDENCE: " + (data.attributionConfidence || (dials && dials >= 30 ? "HIGH (>=30 verified dials)" : "PROVISIONAL (<30 dials)")),',
        '        "DATA FRESHNESS: " + (data.freshness || "RECENT"),',
        '        "--------------------------------------------------",',
        '        "DIAL & PERFORMANCE METRICS",',
        '        "--------------------------------------------------",',
        '        "ATTRIBUTABLE OUTBOUND DIALS: " + fmtNum(dials),',
        '        "HUMAN CONNECTS: " + fmtNum(human),',
        '        "AGENT CONNECTS: " + fmtNum(agent),',
        '        "HUMAN CONNECTION RATE: " + fmtPct(humanRate),',
        '        "AGENT BRIDGE RATE: " + fmtPct(agentRate),',
        '        "95% WILSON LCB: " + (data.wilsonLcb !== null && data.wilsonLcb !== undefined ? fmtPct(data.wilsonLcb) : "INSUFFICIENT SAMPLE (<30 dials)"),',
        '        "PERFORMANCE TIER: " + (data.performanceClass || "NOT AVAILABLE"),',
        '        "--------------------------------------------------",',
        '        "DISPOSITION & SALES ATTRIBUTION",',
        '        "--------------------------------------------------",',
        '        "ABANDONED CALLS: " + fmtNum(data.abandonedCalls),',
        '        "NO-ANSWER CALLS: " + fmtNum(data.noAnswerCalls),',
        '        "BUSY CALLS: " + fmtNum(data.busyCalls),',
        '        "FAILED CALLS: " + fmtNum(data.failedCalls),',
        '        "CAMPAIGN GOALS TODAY: " + fmtNum(data.goalsToday),',
        '        "VERIFIED SALES TODAY: " + fmtNum(data.verifiedSalesToday),',
        '        "UNALLOCATED ACTIVITY: " + (data.unallocatedActivity || "0 gap dials excluded from interval"),',
        '        "=================================================="',
        '    ];',
        '',
        '    return {',
        '        ok: true,',
        '        view: view,',
        '        dateKey: dateKey,',
        '        filterName: filterName,',
        '        filterId: filterId,',
        '        text: lines.join("\\n"),',
        '        summary: {',
        '            runsToday: data.runsToday,',
        '            dialsToday: dials,',
        '            humanConnectsToday: human,',
        '            agentConnectsToday: agent,',
        '            humanRate: humanRate,',
        '            agentRate: agentRate,',
        '            wilsonLcb: data.wilsonLcb,',
        '            availableLeads: data.availableLeads,',
        '            performanceClass: data.performanceClass',
        '        }',
        '    };',
        '};'
    ].join('\n');

    const target = 'console.log("Helpers Loaded (EAST-3)");';
    if (!src.includes('CT.formatFilterDailyReport')) {
        src = src.replace(target, reportFormatterCode + '\n' + target);
        fs.writeFileSync(p, src, 'utf8');
        console.log('helpers.js: Injected CT.formatFilterDailyReport');
    }
}

// 2. INTELLIGENCE.JS
{
    const p = path.join(srcDir, 'intelligence.js');
    let src = fs.readFileSync(p, 'utf8');

    const keyTarget = 'this.SALES_LEDGER_KEY = this.prefix + "sales_ledger_v1";';
    const keyReplacement = keyTarget + '\n            this.DAILY_REPORTS_KEY = this.prefix + "filter_daily_reports_v1";';
    if (!src.includes('this.DAILY_REPORTS_KEY')) {
        src = src.replace(keyTarget, keyReplacement);
        console.log('intelligence.js: Added this.DAILY_REPORTS_KEY');
    }

    const methodsCode = [
        '        getDailyReportsKey() {',
        '            return this.DAILY_REPORTS_KEY || (this.prefix + "filter_daily_reports_v1");',
        '        }',
        '',
        '        loadDailyFilterReports() {',
        '            const empty = {',
        '                version: 1,',
        '                dialer: this.dialer,',
        '                lastSnapshotByFilter: {},',
        '                reportsByDate: {}',
        '            };',
        '            try {',
        '                if (!this.storage) return empty;',
        '                const raw = this.storage.getItem(this.getDailyReportsKey());',
        '                const parsed = raw ? JSON.parse(raw) : null;',
        '                if (parsed && typeof parsed === "object") {',
        '                    if (parsed.dialer && parsed.dialer !== this.dialer) return empty;',
        '                    return {',
        '                        version: 1,',
        '                        dialer: this.dialer,',
        '                        lastSnapshotByFilter: parsed.lastSnapshotByFilter && typeof parsed.lastSnapshotByFilter === "object" ? parsed.lastSnapshotByFilter : {},',
        '                        reportsByDate: parsed.reportsByDate && typeof parsed.reportsByDate === "object" ? parsed.reportsByDate : {}',
        '                    };',
        '                }',
        '            } catch (e) {}',
        '            return empty;',
        '        }',
        '',
        '        saveDailyFilterReports(store) {',
        '            try {',
        '                if (this.storage && store) {',
        '                    store.dialer = this.dialer;',
        '                    store.version = 1;',
        '                    const dates = Object.keys(store.reportsByDate || {}).sort();',
        '                    if (dates.length > 14) {',
        '                        dates.slice(0, dates.length - 14).forEach(d => delete store.reportsByDate[d]);',
        '                    }',
        '                    const str = JSON.stringify(store);',
        '                    this.storage.setItem(this.getDailyReportsKey(), str);',
        '                    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {',
        '                        chrome.storage.local.set({ [this.getDailyReportsKey()]: store });',
        '                    }',
        '                }',
        '            } catch (e) {}',
        '        }',
        '',
        '        persistFilterReportSnapshot(filterKey, reportData) {',
        '            if (!filterKey || !reportData || typeof reportData !== "object") return;',
        '            if (!reportData.filterName || reportData.filterName === "NOT AVAILABLE") return;',
        '            const store = this.loadDailyFilterReports();',
        '            const dateKey = reportData.dateKey || this.getOperationalDateKey(Date.now(), this.EAST3_TIMEZONE || "America/New_York");',
        '            store.lastSnapshotByFilter[filterKey] = Object.assign({}, reportData, {',
        '                snapshotSavedAt: Date.now(),',
        '                isLastPersistedSnapshot: true',
        '            });',
        '            if (!store.reportsByDate[dateKey]) {',
        '                store.reportsByDate[dateKey] = {};',
        '            }',
        '            store.reportsByDate[dateKey][filterKey] = Object.assign({}, reportData, {',
        '                updatedAt: Date.now()',
        '            });',
        '            this.saveDailyFilterReports(store);',
        '        }',
        '',
        '        getDailyFilterReport({ filterKey = null, filterId = null, filterName = null, dateKey = null, view = "live", now = Date.now() } = {}) {',
        '            const tz = this.EAST3_TIMEZONE || "America/New_York";',
        '            const todayKey = this.getOperationalDateKey(now, tz);',
        '            const targetDateKey = dateKey || todayKey;',
        '            const normView = String(view || "live").toLowerCase();',
        '',
        '            const store = this.loadDailyFilterReports();',
        '            const resolvedKey = filterKey || (filterId ? ("id:" + filterId) : (filterName ? ("name:" + filterName.toLowerCase()) : null));',
        '',
        '            const lastSnapshot = (resolvedKey && store.lastSnapshotByFilter[resolvedKey])',
        '                ? store.lastSnapshotByFilter[resolvedKey]',
        '                : (filterId && store.lastSnapshotByFilter["id:" + filterId])',
        '                    ? store.lastSnapshotByFilter["id:" + filterId]',
        '                    : (filterName && store.lastSnapshotByFilter["name:" + filterName.toLowerCase()])',
        '                        ? store.lastSnapshotByFilter["name:" + filterName.toLowerCase()]',
        '                        : null;',
        '',
        '            let historicalReport = null;',
        '            if (targetDateKey && store.reportsByDate[targetDateKey]) {',
        '                const dayBucket = store.reportsByDate[targetDateKey];',
        '                historicalReport = (resolvedKey && dayBucket[resolvedKey])',
        '                    ? dayBucket[resolvedKey]',
        '                    : (filterId && dayBucket["id:" + filterId])',
        '                        ? dayBucket["id:" + filterId]',
        '                        : (filterName && dayBucket["name:" + filterName.toLowerCase()])',
        '                            ? dayBucket["name:" + filterName.toLowerCase()]',
        '                            : null;',
        '            }',
        '',
        '            const availableHistoricalDates = Object.keys(store.reportsByDate || {}).sort().reverse();',
        '',
        '            const lfi = this.getLiveFilterIntelligenceSummary();',
        '            const inv = (lfi && Array.isArray(lfi.inventory)) ? lfi.inventory : [];',
        '            const liveItem = inv.find(f =>',
        '                (resolvedKey && f.filterKey === resolvedKey) ||',
        '                (filterId && String(f.filterId || f.rawId || "") === String(filterId)) ||',
        '                (filterName && f.name && f.name.toLowerCase() === filterName.toLowerCase())',
        '            ) || null;',
        '',
        '            let campaignsUsingList = [];',
        '            let goalsToday = 0;',
        '            let abandonedToday = 0;',
        '            let failedToday = 0;',
        '            if (lfi && Array.isArray(lfi.assignmentMatrix)) {',
        '                lfi.assignmentMatrix.forEach(m => {',
        '                    const matchFid = (filterId && m.filterId && String(m.filterId) === String(filterId));',
        '                    const matchName = (filterName && m.assignedFilter && m.assignedFilter.toLowerCase() === filterName.toLowerCase());',
        '                    if (matchFid || matchName) {',
        '                        campaignsUsingList.push(m.campaignName + (m.rawId ? " (#" + m.rawId + ")" : ""));',
        '                        goalsToday += Number(m.goals || 0);',
        '                    }',
        '                });',
        '            }',
        '',
        '            const salesSummary = this.getSalesIntelligenceSummary ? this.getSalesIntelligenceSummary(now) : null;',
        '            let verifiedSalesCount = 0;',
        '            if (salesSummary && Array.isArray(salesSummary.eligibleSales)) {',
        '                salesSummary.eligibleSales.forEach(s => {',
        '                    const sFilter = String(s.liveFilter || "").toLowerCase();',
        '                    if (filterName && sFilter && sFilter.includes(filterName.toLowerCase())) {',
        '                        verifiedSalesCount++;',
        '                    }',
        '                });',
        '            }',
        '',
        '            const dailyPerf = this.getDailyPerformanceStatsForDay(todayKey);',
        '            const ledgerBucket = resolvedKey ? dailyPerf.byFilterKey.get(resolvedKey) : null;',
        '            const episodes = ledgerBucket ? (ledgerBucket.episodes || []) : [];',
        '            const firstObsAt = episodes.length ? Number(episodes[0].startedAt || 0) : (liveItem ? liveItem.observedAt : null);',
        '            const lastObsAt = ledgerBucket ? ledgerBucket.lastRunAt : (liveItem ? liveItem.lastRunAt : null);',
        '',
        '            const liveReport = liveItem ? {',
        '                view: "live",',
        '                dialer: this.dialer,',
        '                dateKey: todayKey,',
        '                timezone: tz,',
        '                filterName: liveItem.name,',
        '                filterId: liveItem.filterId || liveItem.rawId || filterId,',
        '                status: liveItem.status,',
        '                availableLeads: liveItem.availableLeads,',
        '                totalMatchingContacts: liveItem.totalCount,',
        '                runsToday: liveItem.runsToday,',
        '                dialsToday: liveItem.dialsToday,',
        '                humanConnectsToday: liveItem.humanConnectsToday,',
        '                agentConnectsToday: liveItem.humanConnectsToday,',
        '                humanRate: liveItem.connectRate,',
        '                agentRate: liveItem.connectRate,',
        '                wilsonLcb: liveItem.wilsonLcb,',
        '                performanceClass: liveItem.performanceClass,',
        '                performanceReason: liveItem.performanceReason,',
        '                campaignsUsing: campaignsUsingList,',
        '                abandonedCalls: abandonedToday,',
        '                noAnswerCalls: null,',
        '                busyCalls: null,',
        '                failedCalls: failedToday,',
        '                goalsToday: goalsToday,',
        '                verifiedSalesToday: verifiedSalesCount,',
        '                firstObservedAt: firstObsAt,',
        '                lastObservedAt: lastObsAt || now,',
        '                monitoringCoverage: dailyPerf.partialDayCoverage ? "PARTIAL DAY" : "FULL CONTINUOUS SESSION",',
        '                partialDayCoverage: dailyPerf.partialDayCoverage,',
        '                attributionConfidence: liveItem.dialsToday && liveItem.dialsToday >= 30 ? "HIGH" : "PROVISIONAL",',
        '                freshness: liveItem.isStaleInventory ? "STALE" : "RECENT",',
        '                unallocatedActivity: ledgerBucket && ledgerBucket.unattributedGapDials ? (ledgerBucket.unattributedGapDials + " gap dials excluded") : "0 gap dials",',
        '                runSessionsCount: liveItem.runsToday',
        '            } : null;',
        '',
        '            if (liveReport && resolvedKey && liveReport.runsToday !== null && liveReport.runsToday !== undefined) {',
        '                this.persistFilterReportSnapshot(resolvedKey, liveReport);',
        '            }',
        '',
        '            let activeReport = liveReport;',
        '            let effectiveView = "live";',
        '            if (normView === "snapshot") {',
        '                if (lastSnapshot) {',
        '                    activeReport = Object.assign({}, lastSnapshot, { view: "snapshot" });',
        '                    effectiveView = "snapshot";',
        '                }',
        '            } else if (normView === "historical") {',
        '                if (historicalReport) {',
        '                    activeReport = Object.assign({}, historicalReport, { view: "historical" });',
        '                    effectiveView = "historical";',
        '                } else if (lastSnapshot) {',
        '                    activeReport = Object.assign({}, lastSnapshot, { view: "snapshot" });',
        '                    effectiveView = "snapshot";',
        '                }',
        '            } else {',
        '                if (!liveReport && lastSnapshot) {',
        '                    activeReport = Object.assign({}, lastSnapshot, { view: "snapshot" });',
        '                    effectiveView = "snapshot";',
        '                }',
        '            }',
        '',
        '            const ctRef = (typeof window !== "undefined" && window.CT) ? window.CT : (typeof globalThis !== "undefined" && globalThis.CT) ? globalThis.CT : null;',
        '            const formatted = (ctRef && typeof ctRef.formatFilterDailyReport === "function" && activeReport)',
        '                ? ctRef.formatFilterDailyReport(activeReport)',
        '                : null;',
        '',
        '            return {',
        '                ok: Boolean(activeReport),',
        '                dialer: this.dialer,',
        '                requestedView: normView,',
        '                effectiveView: effectiveView,',
        '                dateKey: targetDateKey,',
        '                timezone: tz,',
        '                filterKey: resolvedKey,',
        '                filterName: activeReport ? activeReport.filterName : (filterName || "NOT AVAILABLE"),',
        '                filterId: activeReport ? activeReport.filterId : (filterId || "NOT AVAILABLE"),',
        '                liveReport: liveReport,',
        '                lastSnapshot: lastSnapshot,',
        '                historicalReport: historicalReport,',
        '                activeReport: activeReport,',
        '                formattedText: formatted ? formatted.text : "",',
        '                summary: formatted ? formatted.summary : null,',
        '                availableHistoricalDates: availableHistoricalDates,',
        '                completeness: activeReport ? (activeReport.dialsToday !== null && activeReport.runsToday !== null ? "COMPLETE" : "PARTIAL") : "UNAVAILABLE"',
        '            };',
        '        }'
    ].join('\n');

    const insertTarget = 'getSalesLedgerKey() {';
    if (!src.includes('getDailyFilterReport')) {
        src = src.replace(insertTarget, methodsCode + '\n        ' + insertTarget);
        fs.writeFileSync(p, src, 'utf8');
        console.log('intelligence.js: Injected getDailyFilterReport');
    }
}

// 3. DASHBOARD.JS
{
    const p = path.join(srcDir, 'dashboard.js');
    let src = fs.readFileSync(p, 'utf8');

    // Add state variables
    const stateTarget = 'matrixStatusFilter: "active",';
    if (!src.includes('activeFilterReportKey:')) {
        src = src.replace(stateTarget, stateTarget + '\n        activeFilterReportKey: null,\n        activeFilterReportView: "live",\n        activeFilterReportDate: null,');
        console.log('dashboard.js: Added report state variables');
    }

    // Add REPORT column header
    const thTarget = '<th>COPY</th>';
    const thReplacement = '<th>REPORT</th>\n                                                    <th>COPY</th>';
    if (!src.includes('<th>REPORT</th>')) {
        src = src.replace(thTarget, thReplacement);
        console.log('dashboard.js: Added REPORT header');
    }

    // Add Show Report button in row rendering
    const tdTarget = '<td class="ct-lfi-nowrap"><button type="button" class="ct-lfi-row-copy-btn\' + btnCls + \'" data-lfi-copy-id="\' + escapeHtml(rowKey) + \'" title="Copy 9-line Live Filter intelligence summary"><span class="ct-copy-label">\' + escapeHtml(btnLabel) + \'</span></button></td>';
    const tdReplacement = '<td class="ct-lfi-nowrap"><button type="button" class="ct-btn ct-btn-text ct-lfi-report-btn" data-lfi-report-key="\' + escapeHtml(rowKey) + \'" title="Open 25-point Live Filter Operational Report">Show Report</button></td>\n                        ' + tdTarget;
    if (!src.includes('ct-lfi-report-btn')) {
        src = src.replace(tdTarget, tdReplacement);
        console.log('dashboard.js: Added Show Report button');
    }

    // Add diag tab button
    const diagTabTarget = '<button type="button" class="ct-diag-tab is-selected" data-diag-tab="sales">Sales &amp; Contact Tags Review</button>';
    const diagTabReplacement = '<button type="button" class="ct-diag-tab" data-diag-tab="filter-report">Live Filter Daily Report</button>\n                            ' + diagTabTarget;
    if (!src.includes('data-diag-tab="filter-report"')) {
        src = src.replace(diagTabTarget, diagTabReplacement);
        console.log('dashboard.js: Added filter-report diag tab button');
    }

    // Add filter-report tab rendering inside renderDiagnosticDrawer()
    const diagRenderTabTarget = 'const tab = state.diagTab || "sales";';
    const filterReportTabRenderCode = [
        '        if (tab === "filter-report") {',
        '            const fKey = state.activeFilterReportKey || (state.lastLfiSummary && state.lastLfiSummary.inventory && state.lastLfiSummary.inventory[0] ? state.lastLfiSummary.inventory[0].filterKey : null);',
        '            const rView = state.activeFilterReportView || "live";',
        '            const rDate = state.activeFilterReportDate || null;',
        '            const rep = (intelligenceEngine && typeof intelligenceEngine.getDailyFilterReport === "function")',
        '                ? intelligenceEngine.getDailyFilterReport({ filterKey: fKey, view: rView, dateKey: rDate, now: nowMs })',
        '                : null;',
        '',
        '            if (!rep || !rep.activeReport) {',
        '                refs.diagDrawerBody.innerHTML = \'<div class="ct-diag-meta-bar">Select a Live Filter from the table below and click <strong>Show Report</strong> to inspect real-time, last snapshot, and historical operational intelligence.</div>\';',
        '                return;',
        '            }',
        '',
        '            const ar = rep.activeReport;',
        '            const dateOptions = (rep.availableHistoricalDates || []).map(function (d) {',
        '                return \'<option value="\' + escapeHtml(d) + \'"\' + (d === rep.dateKey ? \' selected\' : \'\') + \'>\' + escapeHtml(d) + \'</option>\';',
        '            }).join("");',
        '',
        '            refs.diagDrawerBody.innerHTML =',
        '                \'<div class="ct-diag-meta-bar">\' +',
        '                    \'<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">\' +',
        '                        \'<div>\' +',
        '                            \'<strong>Live Filter Daily Operational Report: \' + escapeHtml(rep.filterName) + \'</strong> (\' + escapeHtml(rep.filterId) + \') · <span class="ct-lfi-badge is-live">\' + escapeHtml(rep.effectiveView.toUpperCase()) + \'</span>\' +',
        '                        \'</div>\' +',
        '                        \'<div style="display:flex;gap:8px;align-items:center;">\' +',
        '                            \'<button type="button" class="ct-btn ct-btn-text\' + (rView === "live" ? " is-active" : "") + \'" data-report-view-toggle="live">Live Today</button>\' +',
        '                            \'<button type="button" class="ct-btn ct-btn-text\' + (rView === "snapshot" ? " is-active" : "") + \'" data-report-view-toggle="snapshot">Last Snapshot</button>\' +',
        '                            \'<button type="button" class="ct-btn ct-btn-text\' + (rView === "historical" ? " is-active" : "") + \'" data-report-view-toggle="historical">Historical</button>\' +',
        '                            (dateOptions ? (\'<select class="ct-report-date-select" data-ref="reportDateSelect">\' + dateOptions + \'</select>\') : \'\') +',
        '                            \'<button type="button" class="ct-btn ct-btn-primary" data-report-copy-btn="1">Copy Report</button>\' +',
        '                        \'</div>\' +',
        '                    \'</div>\' +',
        '                \'</div>\' +',
        '                \'<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(200px, 1fr));gap:10px;margin-bottom:12px;">\' +',
        '                    \'<div class="ct-lfi-kpi-card"><div class="ct-lfi-kpi-label">AVAILABLE LEADS</div><div class="ct-lfi-kpi-value">\' + (ar.availableLeads !== null && ar.availableLeads !== undefined ? Number(ar.availableLeads).toLocaleString() : "NOT AVAILABLE") + \'</div></div>\' +',
        '                    \'<div class="ct-lfi-kpi-card"><div class="ct-lfi-kpi-label">VERIFIED RUN SESSIONS</div><div class="ct-lfi-kpi-value">\' + (ar.runsToday !== null && ar.runsToday !== undefined ? ar.runsToday : "NOT AVAILABLE") + \'</div></div>\' +',
        '                    \'<div class="ct-lfi-kpi-card"><div class="ct-lfi-kpi-label">ATTRIBUTED DIALS</div><div class="ct-lfi-kpi-value">\' + (ar.dialsToday !== null && ar.dialsToday !== undefined ? Number(ar.dialsToday).toLocaleString() : "NOT AVAILABLE") + \'</div></div>\' +',
        '                    \'<div class="ct-lfi-kpi-card"><div class="ct-lfi-kpi-label">HUMAN CONNECTS</div><div class="ct-lfi-kpi-value">\' + (ar.humanConnectsToday !== null && ar.humanConnectsToday !== undefined ? Number(ar.humanConnectsToday).toLocaleString() : "NOT AVAILABLE") + \'</div></div>\' +',
        '                    \'<div class="ct-lfi-kpi-card"><div class="ct-lfi-kpi-label">CONNECT RATE</div><div class="ct-lfi-kpi-value">\' + (ar.humanRate !== null && ar.humanRate !== undefined ? Number(ar.humanRate).toFixed(1) + "%" : "NOT AVAILABLE") + \'</div></div>\' +',
        '                    \'<div class="ct-lfi-kpi-card"><div class="ct-lfi-kpi-label">PERFORMANCE ASSESSMENT</div><div class="ct-lfi-kpi-value"><span class="ct-lfi-badge is-live">\' + escapeHtml(ar.performanceClass || "NOT AVAILABLE") + \'</span></div></div>\' +',
        '                \'</div>\' +',
        '                \'<div class="ct-diag-meta-bar"><strong>Formatted Clean Operational Report Preview:</strong>\' +',
        '                    \'<pre style="margin:8px 0 0;padding:12px;background:rgba(15,23,42,0.95);border:1px solid rgba(148,163,184,0.2);border-radius:6px;white-space:pre-wrap;font-family:monospace;font-size:11px;color:#cbd5e1;max-height:360px;overflow-y:auto;">\' +',
        '                        escapeHtml(rep.formattedText) +',
        '                    \'</pre>\' +',
        '                \'</div>\';',
        '            return;',
        '        }'
    ].join('\n');

    if (!src.includes('tab === "filter-report"')) {
        src = src.replace(diagRenderTabTarget, diagRenderTabTarget + '\n' + filterReportTabRenderCode);
        console.log('dashboard.js: Added filter-report tab rendering');
    }

    // In inventory table click listener:
    const invClickTarget = 'const btn = event.target.closest("[data-lfi-copy-id]");';
    const invClickReplacement = [
        'const repBtn = event.target.closest("[data-lfi-report-key]");',
        '                if (repBtn) {',
        '                    event.preventDefault();',
        '                    event.stopPropagation();',
        '                    const key = String(repBtn.dataset.lfiReportKey || "");',
        '                    state.activeFilterReportKey = key;',
        '                    state.activeFilterReportView = "live";',
        '                    openDiagnosticDrawer("filter-report");',
        '                    return;',
        '                }',
        '                const btn = event.target.closest("[data-lfi-copy-id]");'
    ].join('\n');

    if (!src.includes('const repBtn = event.target.closest("[data-lfi-report-key]");')) {
        src = src.replace(invClickTarget, invClickReplacement);
        console.log('dashboard.js: Added Show Report button click handler');
    }

    // In drawer click listener:
    const drawerClickTarget = 'const copyBtn = event.target.closest("[data-sale-copy-key]");';
    const drawerClickReplacement = [
        'const viewBtn = event.target.closest("[data-report-view-toggle]");',
        '                if (viewBtn) {',
        '                    event.preventDefault();',
        '                    state.activeFilterReportView = viewBtn.dataset.reportViewToggle || "live";',
        '                    renderDiagnosticDrawer();',
        '                    return;',
        '                }',
        '                const repCopyBtn = event.target.closest("[data-report-copy-btn]");',
        '                if (repCopyBtn) {',
        '                    event.preventDefault();',
        '                    const fKey = state.activeFilterReportKey;',
        '                    const rView = state.activeFilterReportView || "live";',
        '                    const rDate = state.activeFilterReportDate || null;',
        '                    const rep = (intelligenceEngine && typeof intelligenceEngine.getDailyFilterReport === "function")',
        '                        ? intelligenceEngine.getDailyFilterReport({ filterKey: fKey, view: rView, dateKey: rDate, now: Date.now() })',
        '                        : null;',
        '                    if (!rep || !rep.formattedText) {',
        '                        setCopyButtonFeedback(repCopyBtn, "is-error", "COPY FAILED", "Copy Report");',
        '                        showActionNotice("Cannot generate report for selected filter.");',
        '                        return;',
        '                    }',
        '                    const writeRes = (window.CT && window.CT.writeTextToClipboard)',
        '                        ? await window.CT.writeTextToClipboard(rep.formattedText)',
        '                        : { ok: false, error: "Clipboard API unavailable" };',
        '                    if (!writeRes.ok) {',
        '                        setCopyButtonFeedback(repCopyBtn, "is-error", "COPY FAILED", "Copy Report");',
        '                        showActionNotice("Clipboard copy failed: " + (writeRes.error || "Permission denied"));',
        '                        return;',
        '                    }',
        '                    setCopyButtonFeedback(repCopyBtn, "is-copied", "\\u2713 COPIED", "Copy Report");',
        '                    showActionNotice("Copied 25-point Live Filter Operational Report for " + rep.filterName + " (" + rep.effectiveView.toUpperCase() + ").");',
        '                    return;',
        '                }',
        '                const copyBtn = event.target.closest("[data-sale-copy-key]");'
    ].join('\n');

    if (!src.includes('const viewBtn = event.target.closest("[data-report-view-toggle]");')) {
        src = src.replace(drawerClickTarget, drawerClickReplacement);
        console.log('dashboard.js: Added drawer report controls');
    }

    fs.writeFileSync(p, src, 'utf8');
}

// 4. DASHBOARD.CSS
{
    const p = path.join(srcDir, 'dashboard.css');
    let css = fs.readFileSync(p, 'utf8');

    const reportStyles = [
        '/* Live Filter Daily Operational Reporting Controls & Drawer View */',
        '#ct-operations-dashboard-east3 .ct-lfi-report-btn {',
        '    font-size: 11px;',
        '    padding: 3px 8px;',
        '    border-radius: 4px;',
        '    background: rgba(56, 189, 248, 0.15);',
        '    border: 1px solid rgba(56, 189, 248, 0.4);',
        '    color: #38bdf8;',
        '    cursor: pointer;',
        '    white-space: nowrap;',
        '    transition: all 0.15s ease;',
        '}',
        '#ct-operations-dashboard-east3 .ct-lfi-report-btn:hover {',
        '    background: rgba(56, 189, 248, 0.3);',
        '    border-color: #38bdf8;',
        '    color: #ffffff;',
        '}',
        '#ct-operations-dashboard-east3 [data-report-view-toggle] {',
        '    font-size: 11px;',
        '    padding: 4px 10px;',
        '    border-radius: 4px;',
        '    background: rgba(148, 163, 184, 0.12);',
        '    border: 1px solid rgba(148, 163, 184, 0.25);',
        '    color: #cbd5e1;',
        '    cursor: pointer;',
        '}',
        '#ct-operations-dashboard-east3 [data-report-view-toggle].is-active {',
        '    background: rgba(56, 189, 248, 0.25);',
        '    border-color: #38bdf8;',
        '    color: #38bdf8;',
        '    font-weight: 700;',
        '}',
        '#ct-operations-dashboard-east3 .ct-report-date-select {',
        '    font-size: 11px;',
        '    background: #0f172a;',
        '    border: 1px solid rgba(148, 163, 184, 0.3);',
        '    color: #e2e8f0;',
        '    padding: 3px 8px;',
        '    border-radius: 4px;',
        '}',
        '#ct-operations-dashboard-east3 [data-report-copy-btn] {',
        '    font-size: 11px;',
        '    font-weight: 700;',
        '    padding: 4px 12px;',
        '    background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);',
        '    border: 1px solid rgba(56, 189, 248, 0.5);',
        '    color: #ffffff;',
        '    border-radius: 4px;',
        '    cursor: pointer;',
        '}',
        '#ct-operations-dashboard-east3 [data-report-copy-btn]:hover {',
        '    background: linear-gradient(135deg, #0369a1 0%, #075985 100%);',
        '}'
    ].join('\n');

    if (!css.includes('.ct-lfi-report-btn')) {
        css += '\n' + reportStyles + '\n';
        fs.writeFileSync(p, css, 'utf8');
        console.log('dashboard.css: Added report styles');
    }
}

console.log('All files updated safely without shell encoding issues.');

