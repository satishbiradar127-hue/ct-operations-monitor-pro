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
                        const rawFeed = localStorage.getItem("ct_east3_sales_dom_feed_v1");
                        const parsed = rawFeed ? JSON.parse(rawFeed) : null;
                        return {
                            hasFeed: Boolean(parsed),
                            recentCallsCount: parsed?.recentCalls?.length || 0,
                            larAgentsCount: parsed?.larAgents?.length || 0,
                            goalsRowsCount: parsed?.goalsRows?.length || 0
                        };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('FEED IN LOCALSTORAGE:', JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
