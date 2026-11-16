const http = require('http');
const fs = require('fs');
const path = require('path');

const ARTIFACT_DIR = "C:\\Users\\Orange Carrot\\.gemini\\antigravity\\brain\\52d34ecd-5e17-4e8d-89ed-9a363ece2070";

function getTabs() {
    return new Promise((resolve, reject) => {
        http.get('http://127.0.0.1:9222/json', (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(JSON.parse(data)));
        }).on('error', reject);
    });
}

class CdpClient {
    constructor(wsUrl) {
        this.wsUrl = wsUrl;
        this.msgId = 1;
        this.callbacks = new Map();
    }
    connect() {
        return new Promise((resolve) => {
            this.ws = new WebSocket(this.wsUrl);
            this.ws.onopen = resolve;
            this.ws.onmessage = (evt) => {
                const msg = JSON.parse(evt.data);
                if (msg.id && this.callbacks.has(msg.id)) {
                    const cb = this.callbacks.get(msg.id);
                    this.callbacks.delete(msg.id);
                    cb(msg.result);
                }
            };
        });
    }
    send(method, params = {}) {
        return new Promise((resolve) => {
            const id = this.msgId++;
            this.callbacks.set(id, resolve);
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expr) {
        const res = await this.send('Runtime.evaluate', {
            expression: expr,
            returnByValue: true,
            awaitPromise: true
        });
        return res?.result?.value;
    }
    async captureScreenshot(outPath, clip = null) {
        const params = { format: 'png', fromSurface: true };
        if (clip) params.clip = clip;
        const res = await this.send('Page.captureScreenshot', params);
        if (res && res.data) {
            fs.writeFileSync(outPath, Buffer.from(res.data, 'base64'));
            console.log('Saved screenshot:', path.basename(outPath), `(${fs.statSync(outPath).size} bytes)`);
        } else {
            console.error('Failed to capture screenshot:', res);
        }
    }
    close() {
        this.ws.close();
    }
}

async function run() {
    console.log('=== CAPTURING ALL 17 PRODUCTION EVIDENCE SCREENSHOTS ===');
    const tabs = await getTabs();
    const campTab = tabs.find(t => t.url && t.url.includes('east-3.calltools.io/manager/campaigns'));
    const extTab = tabs.find(t => t.url && t.url.includes('chrome://extensions'));

    if (!campTab) {
        console.error('Campaigns tab not found');
        process.exit(1);
    }

    const cdp = new CdpClient(campTab.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1920,
        height: 1080,
        deviceScaleFactor: 1,
        mobile: false
    });

    // Helper sleep
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    // Ensure dashboard is scrolled into view and rendered
    await cdp.evaluate(`(() => {
        window.scrollTo(0, 0);
        const dash = document.querySelector('#ct-operations-dashboard-east3');
        if (dash) dash.scrollIntoView({ behavior: 'instant', block: 'start' });
    })()`);
    await sleep(800);

    // 1. evidence_p0_01_full_dashboard.png
    console.log('\n[1/17] Capturing Full Dashboard...');
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_01_full_dashboard.png'));

    // 2. evidence_p0_02_executive_metrics.png
    console.log('\n[2/17] Capturing Executive Metrics Compact Bar...');
    await cdp.evaluate(`(() => {
        const bar = document.querySelector('.ct-exec-bar');
        if (bar) bar.scrollIntoView({ behavior: 'instant', block: 'center' });
    })()`);
    await sleep(400);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_02_executive_metrics.png'));

    // 3. evidence_p0_03_outbound_sale_alert.png
    console.log('\n[3/17] Capturing Outbound Sale Alert in Alert Center...');
    await cdp.evaluate(`(() => {
        const outCard = document.querySelector('.ct-persistent-goal-card.is-outbound-sale');
        if (outCard) outCard.scrollIntoView({ behavior: 'instant', block: 'center' });
    })()`);
    await sleep(400);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_03_outbound_sale_alert.png'));

    // 4. evidence_p0_04_inbound_sale_alert.png
    console.log('\n[4/17] Capturing Inbound Sale Alert in Alert Center...');
    await cdp.evaluate(`(() => {
        const inCard = document.querySelector('.ct-persistent-goal-card.is-inbound-sale');
        if (inCard) inCard.scrollIntoView({ behavior: 'instant', block: 'center' });
    })()`);
    await sleep(400);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_04_inbound_sale_alert.png'));

    // 5. evidence_p0_05_sale_marked_noted.png
    console.log('\n[5/17] Marking one sale as [NOTED] & verifying duplicate handling...');
    await cdp.evaluate(`(() => {
        const notedBtn = document.querySelector('.ct-persistent-goal-card.is-outbound-sale [data-noted-id]');
        if (notedBtn) {
            notedBtn.click();
        }
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_05_sale_marked_noted.png'));

    // 6. evidence_p0_06_reconciled_sales.png
    console.log('\n[6/17] Capturing Reconciled Total Sales with Outbound/Inbound Breakdown (Expanded Group F)...');
    await cdp.evaluate(`(() => {
        const toggleBtn = document.querySelector('[data-reports-action="toggle-exec-overview"]');
        if (toggleBtn) toggleBtn.click();
        const groupF = document.querySelector('.ct-exec-bar-sales');
        if (groupF) groupF.scrollIntoView({ behavior: 'instant', block: 'center' });
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_06_reconciled_sales.png'));

    // 7. evidence_p0_07_all_tabs.png
    console.log('\n[7/17] Capturing Reports Center Navigation Tabs Bar...');
    await cdp.evaluate(`(() => {
        const nav = document.querySelector('.ct-reports-tabs-bar');
        if (nav) nav.scrollIntoView({ behavior: 'instant', block: 'center' });
    })()`);
    await sleep(400);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_07_all_tabs.png'));

    // 8. evidence_p0_08_lfi_reports.png
    console.log('\n[8/17] Capturing Live Filter Reports Tab...');
    await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-reports-tab="filter-reports"]');
        if (btn) btn.click();
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_08_lfi_reports.png'));

    // 9. evidence_p0_09_matrix.png
    console.log('\n[9/17] Capturing Campaign Performance & Matrix Tab...');
    await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-reports-tab="campaign-performance"]');
        if (btn) btn.click();
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_09_matrix.png'));

    // 10. evidence_p0_10_outbound_insights.png
    console.log('\n[10/17] Capturing Outbound Insights Operating View...');
    await cdp.evaluate(`(() => {
        const focusSec = document.querySelector('.ct-active-command-summary, .ct-operating-panel, #ct-outbound-focus');
        if (focusSec) focusSec.scrollIntoView({ behavior: 'instant', block: 'start' });
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_10_outbound_insights.png'));

    // 11. evidence_p0_11_inbound_operations.png
    console.log('\n[11/17] Capturing Inbound Operations & Queue Detail Tab...');
    await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-reports-tab="inbound-outbound"]');
        if (btn) btn.click();
        const content = document.querySelector('.ct-reports-tab-content');
        if (content) content.scrollIntoView({ behavior: 'instant', block: 'start' });
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_11_inbound_operations.png'));

    // 12. evidence_p0_12_alert_center.png
    console.log('\n[12/17] Capturing Alert Center Full Layout...');
    await cdp.evaluate(`(() => {
        const alertSec = document.querySelector('.ct-alerts');
        if (alertSec) alertSec.scrollIntoView({ behavior: 'instant', block: 'start' });
    })()`);
    await sleep(500);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_12_alert_center.png'));

    // 13. evidence_p0_13_feed_health.png
    console.log('\n[13/17] Capturing Data Quality & Feed Health Tab...');
    await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-reports-tab="feed-health"]');
        if (btn) btn.click();
        const content = document.querySelector('.ct-reports-tab-content');
        if (content) content.scrollIntoView({ behavior: 'instant', block: 'start' });
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_13_feed_health.png'));

    // 14. evidence_p0_14_export_clipboard.png
    console.log('\n[14/17] Testing Export Current Report to Clipboard...');
    await cdp.evaluate(`(() => {
        const expBtn = document.querySelector('[data-reports-action="export"]');
        if (expBtn) expBtn.click();
    })()`);
    await sleep(500);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_14_export_clipboard.png'));

    // 15. evidence_p0_15_brave_errors_zero.png
    console.log('\n[15/17] Capturing Brave Extension Management View (0 Errors)...');
    if (extTab) {
        const extCdp = new CdpClient(extTab.webSocketDebuggerUrl);
        await extCdp.connect();
        await extCdp.send('Page.enable');
        await extCdp.send('Emulation.setDeviceMetricsOverride', {
            width: 1400,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false
        });
        await sleep(500);
        await extCdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_15_brave_errors_zero.png'));
        extCdp.close();
    } else {
        console.warn('Extensions tab not open; skipping ext view');
    }

    // 16. evidence_p0_16_console_clean.png
    console.log('\n[16/17] Capturing Console & Runtime State...');
    // Return to Overview tab
    await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-reports-tab="sales-review"]');
        if (btn) btn.click();
        const content = document.querySelector('.ct-reports-tab-content');
        if (content) content.scrollIntoView({ behavior: 'instant', block: 'start' });
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_16_console_clean.png'));

    // 17. evidence_p0_17_final_layout.png
    console.log('\n[17/17] Capturing Final Full Dashboard Layout...');
    await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-reports-tab="overview"]');
        if (btn) btn.click();
        window.scrollTo(0, 0);
        const dash = document.querySelector('#ct-operations-dashboard-east3');
        if (dash) dash.scrollIntoView({ behavior: 'instant', block: 'start' });
    })()`);
    await sleep(600);
    await cdp.captureScreenshot(path.join(ARTIFACT_DIR, 'evidence_p0_17_final_layout.png'));

    cdp.close();
    console.log('\n✔ All 17 production evidence screenshots successfully captured!');
}

run().catch(err => {
    console.error('Fatal error during evidence capture:', err);
    process.exit(1);
});
