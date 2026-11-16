const http = require('http');

http.get('http://127.0.0.1:9222/json', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        const tabs = JSON.parse(data);
        const extTab = tabs.find(t => t.url && t.url.includes('chrome://extensions'));
        const ws = new WebSocket(extTab.webSocketDebuggerUrl);
        ws.onopen = () => {
            ws.send(JSON.stringify({
                id: 1,
                method: 'Runtime.evaluate',
                params: {
                    expression: `new Promise(resolve => {
                        chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true }, infos => {
                            const ext = infos.find(i => i.id === 'mmbceflgijbjeepkphiplhmclidhmhjn');
                            resolve(ext ? { path: ext.path, name: ext.name, version: ext.version } : null);
                        });
                    })`,
                    awaitPromise: true,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('UNPACKED EXTENSION INFO:', JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
