# ARCHITECTURE & DATA FLOW SPECIFICATION
**System:** CT Operations Monitor Pro (EAST-3 Edition)

```
+-----------------------------------------------------------------------------------------+
|                                CALLTOOLS HOST DOM (Native)                              |
|  /manager/campaigns  |  /manager/live-filters  |  /manager/queues  |  /manager/recent-calls|
+-----------------------------------------------------------------------------------------+
                                             |
                                    (Passive Observation)
                                             v
+-----------------------------------------------------------------------------------------+
|                                CONTENT SCRIPT & NG_BRIDGE                               |
|  - ng_bridge.js: Reads native Angular Scope -> stamps data-ct-east3-* attributes        |
|  - content.js: Background IFrames for periodic background DOM scraping                  |
|  - parser.js: Strict multi-tier DOM tabular and modal parsers                           |
+-----------------------------------------------------------------------------------------+
                                             |
                                 (CustomEvent Dispatches)
                                             v
+-----------------------------------------------------------------------------------------+
|                            CT DATA INTELLIGENCE ENGINE                                  |
|  - Daily Usage Ledger (America/New_York operational episodes)                           |
|  - Wilson 95% LCB Connect Rate & Performance Classifier                                 |
|  - Outbound Wait-Time Attribution (Dual Threshold: 30s Warn / 60s Crit)                  |
|  - Live Filter Daily Reporting (Live Today / Last Snapshot / Historical)                |
|  - Sales Eligibility Engine & Contact Tags Cache                                        |
+-----------------------------------------------------------------------------------------+
                                             |
                                    (Storage & State Sync)
                                             v
+-----------------------------------------------------------------------------------------+
|                                  DASHBOARD COMMAND CENTER                               |
|  - Mounted in DOM under #ct-operations-dashboard-east3                                  |
|  - Outbound Operating Panel & Active Campaigns Summary                                   |
|  - Inbound Real-time Queues Command Strip                                               |
|  - Live Filter Intelligence (14-column Inventory + 4-Priority Decision Matrix)          |
|  - Diagnostic Drawer: Sales Review / 7-Feed Health / Alert Audit / Filter Daily Report  |
|  - Global & Sectional Collapse / Expand state persistence                               |
+-----------------------------------------------------------------------------------------+
```

## Data Lifecycle & Reporting States

### 1. Daily Usage Ledger
- Operational boundaries are locked strictly to `America/New_York`.
- When tracking begins mid-day, `partialDayCoverage = true` ensures pre-observation dials are not retroactively synthesized or falsely attributed.
- Continuous run episodes are grouped by `episodeId` (`ep_<campaignId>_<filterKey>_<timestamp>`). Polling cycles and Angular re-renders deduplicate without incrementing run counts.

### 2. Live Filter Daily Reporting (Three Distinct States)
- **State A: Live Today**
  Active operational report computed continuously from today's running episodes, attributable dials, and human connects.
- **State B: Last Successfully Observed Snapshot**
  The latest fully validated report persisted to storage. If a filter becomes unassigned, stops dialing, or if an observation fails, this snapshot remains accessible and uncorrupted.
- **State C: Historical Daily Reports**
  Historical reports partitioned by `dateKey` (`YYYY-MM-DD`). Retains up to 14 operational days for audit, verification, and performance comparison.

