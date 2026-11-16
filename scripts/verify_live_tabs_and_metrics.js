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
                        const dash = document.querySelector('#ct-operations-dashboard-east3');
                        if (!dash) return { error: "Dashboard not found" };

                        // Alert Center
                        const alertSec = dash.querySelector('.ct-alerts');
                        const critEl = alertSec?.querySelector('[data-ref=\"criticalCount\"]');
                        const warnEl = alertSec?.querySelector('[data-ref=\"warningCount\"]');
                        const actEl = alertSec?.querySelector('[data-ref=\"alertCount\"]');
                        const goalCards = Array.from(alertSec?.querySelectorAll('.ct-persistent-goal-card') || []).map(c => ({
                            headline: c.querySelector('.ct-alert-headline')?.innerText,
                            sev: c.querySelector('.ct-alert-sev-pill')?.innerText,
                            badge: c.querySelector('.ct-goal-badge')?.innerText,
                            direction: c.querySelector('.ct-goal-direction-tag')?.innerText,
                            stat: c.querySelector('.ct-alert-stat-bar')?.innerText,
                            isVerified: c.classList.contains('is-verified-sale')
                        }));
                        const intelCards = Array.from(alertSec?.querySelectorAll('.ct-intelligence-card') || []).map(c => ({
                            headline: c.querySelector('.ct-alert-headline')?.innerText,
                            sev: c.querySelector('.ct-alert-sev-pill')?.innerText,
                            badge: c.querySelector('.ct-intel-badge')?.innerText
                        }));

                        // Reports Center
                        const repSec = dash.querySelector('#ct-reports-center');
                        const statusPill = repSec?.querySelector('[data-ref=\"reportsCenterStatus\"]');
                        const tabs = Array.from(repSec?.querySelectorAll('.ct-reports-tab-btn') || []).map(b => ({
                            id: b.getAttribute('data-reports-tab'),
                            text: b.innerText.trim(),
                            isActive: b.classList.contains('is-active')
                        }));

                        // Executive Bar
                        const execBar = repSec?.querySelector('.ct-exec-bar');
                        const salesCluster = execBar?.querySelector('.ct-exec-bar-sales');
                        const totalSalesVal = salesCluster?.querySelector('.ct-exec-bar-val')?.innerText;
                        const salesSplit = salesCluster?.querySelector('.ct-sales-split')?.innerText;

                        return {
                            alertCenter: {
                                found: Boolean(alertSec),
                                critical: critEl?.innerText,
                                warning: warnEl?.innerText,
                                active: actEl?.innerText,
                                goalCardsCount: goalCards.length,
                                goalCards,
                                intelCardsCount: intelCards.length,
                                intelCards: intelCards.slice(0, 3)
                            },
                            reportsCenter: {
                                found: Boolean(repSec),
                                status: statusPill?.innerText,
                                tabsCount: tabs.length,
                                tabs,
                                totalSales: totalSalesVal,
                                split: salesSplit
                            }
                        };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('REFINED LIVE METRICS & TABS:');
            console.log(JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
