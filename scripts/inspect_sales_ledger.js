const http = require('http');

http.get('http://127.0.0.1:9222/json', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        const tabs = JSON.parse(data);
        const campTab = tabs.find(t => t.url && t.url.includes('east-3.calltools.io/manager/campaigns'));
        if (!campTab) {
            console.error('No campaign tab found');
            process.exit(1);
        }
        const ws = new WebSocket(campTab.webSocketDebuggerUrl);
        ws.onopen = () => {
            ws.send(JSON.stringify({
                id: 1,
                method: 'Runtime.evaluate',
                params: {
                    expression: `(() => {
                        const raw = localStorage.getItem("ct_east3_sales_ledger_v1");
                        const val = raw ? JSON.parse(raw) : null;
                        const summary = {};
                        if (val && val.days) {
                            for (const dk of Object.keys(val.days)) {
                                summary[dk] = {
                                    eventsCount: val.days[dk].events ? val.days[dk].events.length : 0,
                                    events: (val.days[dk].events || []).map(e => ({
                                        id: e.eventId,
                                        contactId: e.contactId,
                                        dir: e.direction || e.saleDirection,
                                        agent: e.agentName,
                                        campaign: e.campaignName,
                                        status: e.eligibilityStatus
                                    }))
                                };
                            }
                        }
                        return { currentDateKey: val ? val.currentDateKey : null, summary };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('SALES LEDGER IN LIVE BRAVE:', JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
