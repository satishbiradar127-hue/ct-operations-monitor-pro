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
                        const feed = rawFeed ? JSON.parse(rawFeed) : {};
                        const rawTags = localStorage.getItem("ct_east3_contact_tags_cache_v1");
                        const tagsCache = rawTags ? JSON.parse(rawTags) : null;
                        const eng = new (window.CTDataIntelligence ? window.CTDataIntelligence.CTDataIntelligenceEngine : (window.CT?.CTDataIntelligenceEngine || null))({
                            dialer: "EAST-3",
                            prefix: "ct_east3_",
                            storage: localStorage
                        });

                        const res = eng.ingestSalesEvidence({
                            campaigns: [],
                            recentCalls: feed.recentCalls || [],
                            larAgents: feed.larAgents || [],
                            goalsRows: feed.goalsRows || [],
                            opportunitiesRows: feed.opportunitiesRows || [],
                            feedMeta: feed,
                            contactTagsCache: tagsCache,
                            now: Date.now()
                        });

                        return {
                            hasEng: Boolean(eng),
                            eligibleCount: res.eligibleCount,
                            holdCount: res.holdCount,
                            excludeCount: res.excludeCount,
                            allCandidatesCount: res.allCandidates?.length,
                            candidates: (res.allCandidates || []).map(c => ({
                                id: c.eventId,
                                cid: c.contactId,
                                dec: c.eligibilityDecision,
                                reasons: c.eligibilityReasons,
                                agent: c.agentName,
                                dir: c.direction
                            }))
                        };
                    })()`,
                    returnByValue: true
                }
            }));
        };
        ws.onmessage = (event) => {
            const r = JSON.parse(event.data);
            console.log('DIRECT INGESTION TEST IN LIVE DOM:');
            console.log(JSON.stringify(r.result?.result?.value, null, 2));
            ws.close();
            process.exit(0);
        };
    });
});
