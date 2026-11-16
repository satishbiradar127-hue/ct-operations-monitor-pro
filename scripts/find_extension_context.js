const http = require('http');

http.get('http://127.0.0.1:9222/json', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        const tabs = JSON.parse(data);
        const campTab = tabs.find(t => t.url && t.url.includes('east-3.calltools.io/manager/campaigns'));
        const ws = new WebSocket(campTab.webSocketDebuggerUrl);
        const contexts = [];
        ws.onopen = () => {
            ws.send(JSON.stringify({ id: 1, method: 'Runtime.enable' }));
            ws.send(JSON.stringify({ id: 2, method: 'Page.enable' }));
        };
        ws.onmessage = async (event) => {
            const msg = JSON.parse(event.data);
            if (msg.method === 'Runtime.executionContextCreated') {
                contexts.push(msg.params.context);
            }
            if (msg.id === 2) {
                setTimeout(async () => {
                    const extContexts = contexts.filter(c => c.origin && c.origin.includes('mmbceflgijbjeepkphiplhmclidhmhjn'));
                    console.log('Found', extContexts.length, 'extension contexts');
                    
                    for (const ctx of extContexts) {
                        await new Promise((resolve) => {
                            const evalId = 1000 + ctx.id;
                            const handler = (evt) => {
                                const m = JSON.parse(evt.data);
                                if (m.id === evalId) {
                                    ws.removeEventListener('message', handler);
                                    const val = m.result?.result?.value;
                                    if (val && val.hasDashboard) {
                                        console.log('>>> MATCH FOUND in context', ctx.id, ':', JSON.stringify(val, null, 2));
                                    }
                                    resolve();
                                }
                            };
                            ws.addEventListener('message', handler);
                            ws.send(JSON.stringify({
                                id: evalId,
                                method: 'Runtime.evaluate',
                                params: {
                                    contextId: ctx.id,
                                    expression: `(() => {
                                        const dash = document.querySelector('#ct-operations-monitor');
                                        return {
                                            hasDashboard: Boolean(dash),
                                            dashDisplay: dash ? dash.style.display : null,
                                            salesVal: document.querySelector('.ct-exec-bar-sales .ct-exec-bar-val')?.innerText,
                                            goalCards: document.querySelectorAll('.ct-persistent-goal-card').length,
                                            intelCards: document.querySelectorAll('.ct-intelligence-card').length,
                                            reportsTabActive: document.querySelector('.ct-reports-nav-tab.active, .ct-tab-btn.is-active')?.innerText
                                        };
                                    })()`,
                                    returnByValue: true
                                }
                            }));
                        });
                    }
                    ws.close();
                    process.exit(0);
                }, 1200);
            }
        };
    });
});
