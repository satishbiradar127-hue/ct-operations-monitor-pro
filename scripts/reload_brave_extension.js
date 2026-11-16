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
                    expression: `new Promise((resolve) => {
                        chrome.developerPrivate.deleteExtensionErrors({ extensionId: 'mmbceflgijbjeepkphiplhmclidhmhjn' }, () => {
                            chrome.developerPrivate.reload('mmbceflgijbjeepkphiplhmclidhmhjn', { failQuietly: false }, () => {
                                setTimeout(() => {
                                    chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true }, (infos) => {
                                        const ext = (infos || []).find(i => i.id === 'mmbceflgijbjeepkphiplhmclidhmhjn');
                                        resolve({
                                            id: ext?.id,
                                            name: ext?.name,
                                            version: ext?.version,
                                            state: ext?.state,
                                            runtimeErrors: ext?.runtimeErrors || [],
                                            manifestErrors: ext?.manifestErrors || []
                                        });
                                    });
                                }, 800);
                            });
                        });
                    })`,
                    awaitPromise: true,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('CLEAN RELOAD RESULT:', JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
