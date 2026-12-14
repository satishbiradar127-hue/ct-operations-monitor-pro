const { MockNode, createCallToolsCampaignsDOM } = require('./mock_dom');

global.window = global;
global.window.location = {
    pathname: "/manager/campaigns",
    search: "",
    origin: "https://east-3.calltools.io",
    hostname: "east-3.calltools.io"
};
global.document = new MockNode("document");

require('../src/helpers');
const CTParser = require('../src/parser');

// Generate 42 mock campaigns matching live CallTools campaigns page
const mockData = [];
for (let i = 0; i < 42; i++) {
    mockData.push({
        id: String(1700 + i),
        name: 'Campaign ' + i + (i === 0 ? ' (TS FRESH DATA)' : ''),
        active: i % 2 === 0,
        contacts: 1000 + i * 250,
        channels: 3,
        waitNow: i * 2,
        waitToday: 25,
        outbound: 5000 + i * 100,
        human: 300 + i * 10,
        machine: 200 + i * 5,
        agentConnect: 290 + i * 10,
        abandoned: i * 2,
        noAnswer: 1000,
        busy: 500,
        failed: 10,
        loggedIn: 15,
        waiting: 3,
        onCall: 10,
        postCall: 2,
        sales: 1,
        goals: 1
    });
}

const { document: doc } = createCallToolsCampaignsDOM(mockData);
global.document = doc;

// 1. Current Baseline readCampaigns
const t0 = performance.now();
for (let i = 0; i < 200; i++) {
    CTParser.readCampaigns();
}
const t1 = performance.now();
const baselineTotal = t1 - t0;
const baselineAvg = baselineTotal / 200;

console.log('Mock DOM 42 rows - 200 readCampaigns calls:');
console.log('Baseline Total:', baselineTotal.toFixed(2), 'ms');
console.log('Baseline Avg:', baselineAvg.toFixed(4), 'ms/call');
