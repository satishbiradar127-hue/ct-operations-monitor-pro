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
                        const rawHistory = localStorage.getItem("ct_east3_intelligence_history_v1");
                        const parsed = rawHistory ? JSON.parse(rawHistory) : [];
                        const salesHist = parsed.filter(h => h.category === "SALES_GOAL" || h.id?.includes("SALE"));
                        return {
                            total: parsed.length,
                            salesHistoryCount: salesHist.length,
                            salesHistory: salesHist.map(h => ({ id: h.id, ack: h.acknowledged, cid: h.contactId, dir: h.direction }))
                        };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('SALES HISTORY IN STORAGE:', JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
