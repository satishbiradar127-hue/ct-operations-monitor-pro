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
                        const raw = localStorage.getItem("ct_east3_sales_ledger_v1");
                        const val = raw ? JSON.parse(raw) : null;
                        const day = val?.days?.["2026-11-16"];
                        const sample = day?.events?.find(e => e.contactId === "56436990") || day?.events?.[0];
                        return sample;
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('SAMPLE EVENT IN LEDGER:', JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
