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
                        if (!dash) return { error: "Dashboard element not found" };

                        // 1. Alert Center
                        const alertCenter = dash.querySelector('.ct-action-center-container, .ct-intelligence-banner-container, #ct-alert-center, [data-panel=\"alerts\"]');
                        const critEl = dash.querySelector('.ct-alert-counter-critical, .ct-action-counter.is-critical');
                        const warnEl = dash.querySelector('.ct-alert-counter-warning, .ct-action-counter.is-warning');
                        const goalCards = Array.from(dash.querySelectorAll('.ct-persistent-goal-card')).map(c => ({
                            headline: c.querySelector('.ct-alert-headline')?.innerText,
                            sev: c.querySelector('.ct-alert-sev-pill')?.innerText,
                            badge: c.querySelector('.ct-goal-badge')?.innerText,
                            stat: c.querySelector('.ct-alert-stat-bar')?.innerText,
                            isVerified: c.classList.contains('is-verified-sale')
                        }));
                        const intelCards = Array.from(dash.querySelectorAll('.ct-intelligence-card')).map(c => ({
                            headline: c.querySelector('.ct-alert-headline')?.innerText,
                            sev: c.querySelector('.ct-alert-sev-pill')?.innerText,
                            badge: c.querySelector('.ct-intel-badge')?.innerText
                        }));

                        // 2. Executive Overview
                        const execBar = dash.querySelector('.ct-exec-bar');
                        const execSalesItem = dash.querySelector('.ct-exec-bar-sales');
                        const salesVal = execSalesItem?.querySelector('.ct-exec-bar-val')?.innerText;
                        const splitText = execSalesItem?.querySelector('.ct-sales-split')?.innerText;
                        const outText = execSalesItem?.querySelector('.ct-sales-out')?.innerText;
                        const inText = execSalesItem?.querySelector('.ct-sales-in')?.innerText;
                        const execExpanded = dash.querySelector('.ct-exec-groups-container');

                        // 3. Reports Center Tabs
                        const navTabs = Array.from(dash.querySelectorAll('.ct-reports-nav-tab, .ct-tab-btn')).map(t => ({
                            text: t.innerText.trim(),
                            active: t.classList.contains('active') || t.classList.contains('is-active')
                        }));

                        // 4. Matrix & Operating Panel
                        const matrix = dash.querySelector('.ct-campaign-assignment-matrix, .ct-matrix-container, [data-panel=\"matrix\"]');
                        const outboundInsights = dash.querySelector('.ct-outbound-insights, .ct-operating-panel, #ct-outbound-focus');
                        const inboundOps = dash.querySelector('.ct-inbound-operations, #ct-inbound-queues');

                        return {
                            dashId: dash.id,
                            alertCenterPresent: Boolean(alertCenter),
                            critCount: critEl?.innerText,
                            warnCount: warnEl?.innerText,
                            goalCardsCount: goalCards.length,
                            goalCards,
                            intelCardsCount: intelCards.length,
                            intelCards: intelCards.slice(0, 3),
                            salesVal,
                            splitText,
                            outText,
                            inText,
                            execExpandedPresent: Boolean(execExpanded),
                            execExpandedDisplay: execExpanded?.style.display,
                            navTabs,
                            hasMatrix: Boolean(matrix),
                            hasOutboundInsights: Boolean(outboundInsights),
                            hasInboundOps: Boolean(inboundOps)
                        };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('LIVE FULL STATE:');
            console.log(JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
