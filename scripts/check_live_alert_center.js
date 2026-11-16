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
                        const alertCenter = document.querySelector('#ct-alert-center, .ct-alert-center, [data-panel="alerts"]');
                        const salesVal = document.querySelector('.ct-exec-bar-sales .ct-exec-bar-val')?.innerText;
                        const persistentContainer = document.querySelector('.ct-persistent-goals-container, [data-container="persistent-goals"]');
                        const pInner = persistentContainer ? persistentContainer.innerHTML : null;
                        const pCards = Array.from(document.querySelectorAll('.ct-persistent-goal-card')).map(c => ({
                            classes: c.className,
                            html: c.innerHTML.slice(0, 300)
                        }));
                        const rawAlerts = localStorage.getItem("ct_east3_persistent_goal_alerts_v1");
                        const rawAck = localStorage.getItem("ct_east3_acknowledged_goal_alerts_v1");

                        return {
                            salesVal,
                            hasAlertCenter: Boolean(alertCenter),
                            alertCenterClasses: alertCenter?.className,
                            persistentContainerFound: Boolean(persistentContainer),
                            pCardsCount: pCards.length,
                            pCards,
                            rawAlertsLen: rawAlerts ? JSON.parse(rawAlerts).length : 0,
                            rawAck: rawAck ? JSON.parse(rawAck) : null
                        };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('LIVE ALERT CENTER EVAL:', JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
