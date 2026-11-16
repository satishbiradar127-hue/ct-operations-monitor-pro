const http = require('http');

http.get('http://127.0.0.1:9222/json', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        const tabs = JSON.parse(data);
        const campTab = tabs.find(t => t.url && t.url.includes('east-3.calltools.io/manager/campaigns'));
        const ws = new WebSocket(campTab.webSocketDebuggerUrl);
        ws.onopen = () => {
            ws.send(JSON.stringify({
                id: 1,
                method: 'Runtime.evaluate',
                params: {
                    expression: `(() => {
                        const eng = window.intelligenceEngine;
                        if (!eng) return { error: "No window.intelligenceEngine" };
                        const ledger = eng.loadSalesLedger();
                        const now = Date.now();
                        const { day, dateKey } = eng.getOrCreateSalesDay(ledger, now);
                        const policy = eng.SALES_POLICY_DEFAULTS;
                        const tagsCache = eng.loadContactTagsCache();
                        
                        const evals = (day.events || []).map(ev => {
                            const tagEntry = ev.contactId ? eng.getContactTagsForId(ev.contactId, now, policy.contactTagsStaleMs, tagsCache) : null;
                            const res = eng.evaluateSaleEligibility(ev, tagEntry, policy, null, eng.EAST3_TIMEZONE, now);
                            return {
                                eventId: ev.eventId,
                                contactId: ev.contactId,
                                agentName: ev.agentName,
                                decision: res.eligibilityDecision,
                                reasons: res.eligibilityReasons,
                                isOutbound: !ev.isInbound,
                                isInbound: ev.isInbound
                            };
                        });

                        return {
                            dateKey,
                            totalEvents: day.events?.length,
                            evals,
                            activeAlertsCount: eng.activeAlerts?.length,
                            activeAlerts: eng.activeAlerts?.map(a => ({ id: a.id, cat: a.category, cid: a.contactId, headline: a.headline }))
                        };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('DEBUG LIVE SALES EVAL:');
            console.log(JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
