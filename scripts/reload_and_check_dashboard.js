const http = require('http');

http.get('http://127.0.0.1:9222/json', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        const tabs = JSON.parse(data);
        const campTab = tabs.find(t => t.url && t.url.includes('east-3.calltools.io/manager/campaigns'));
        if (!campTab) {
            console.error('No campaigns tab found');
            process.exit(1);
        }
        const ws = new WebSocket(campTab.webSocketDebuggerUrl);
        ws.onopen = () => {
            console.log('Connected to campaigns tab. Reloading...');
            ws.send(JSON.stringify({ id: 1, method: 'Page.reload' }));
        };
        ws.onmessage = (event) => {
            const msg = JSON.parse(event.data);
            if (msg.id === 1) {
                console.log('Reload triggered. Waiting 5s for dashboard initialization...');
                setTimeout(() => {
                    ws.send(JSON.stringify({
                        id: 2,
                        method: 'Runtime.evaluate',
                        params: {
                            expression: `(() => {
                                const dash = document.querySelector('.ct-dashboard');
                                const totalSalesEl = document.querySelector('.ct-exec-bar-val.is-success');
                                const splitEl = document.querySelector('.ct-sales-split');
                                const outEl = document.querySelector('.ct-sales-out');
                                const inEl = document.querySelector('.ct-sales-in');
                                const alertCards = Array.from(document.querySelectorAll('.ct-persistent-goal-card')).map(c => ({
                                    classes: c.className,
                                    headline: c.querySelector('.ct-alert-headline')?.innerText,
                                    sev: c.querySelector('.ct-alert-sev-pill')?.innerText,
                                    badge: c.querySelector('.ct-goal-badge')?.innerText,
                                    stat: c.querySelector('.ct-alert-stat-bar')?.innerText
                                }));
                                const reportsTabs = Array.from(document.querySelectorAll('.ct-tab-btn, .ct-reports-nav-tab')).map(t => t.innerText.trim());
                                const groupF = document.querySelector('.ct-exec-bar-sales')?.getAttribute('title');

                                return {
                                    dashboardPresent: Boolean(dash),
                                    totalSales: totalSalesEl?.innerText,
                                    split: splitEl?.innerText,
                                    outSales: outEl?.innerText,
                                    inSales: inEl?.innerText,
                                    alertCardsCount: alertCards.length,
                                    alertCards: alertCards.slice(0, 5),
                                    reportsTabs,
                                    groupFTitle: groupF
                                };
                            })()`,
                            returnByValue: true
                        }
                    }));
                }, 5000);
            } else if (msg.id === 2) {
                console.log('LIVE DASHBOARD EVALUATION:');
                console.log(JSON.stringify(msg.result?.result?.value, null, 2));
                ws.close();
                process.exit(0);
            }
        };
    });
});
