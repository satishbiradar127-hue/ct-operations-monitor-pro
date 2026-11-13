# CT OPERATIONS MONITOR PRO — MASTER PROJECT CONTEXT
**Canonical Repository:** `https://github.com/satishbiradar127-hue/ct-operations-monitor-pro.git`  
**Latest Production Release Baseline:** `v11.4.0` (EAST-3) / `v11.3.9` (EAST-2 Frozen Baseline)  
**Target Environments:**  
- **EAST-3:** CallTools `https://east-3.calltools.io` (Brave Profile 2, Extension ID: `mmbceflgijbjeepkphiplhmclidhmhjn`)  
- **EAST-2:** CallTools `https://east-2.calltools.io` (Chrome Profile 20, Extension ID: `cimaihkehebfcejdkkinilegdlmpaejm` — Strictly Frozen & Untouched)  

---

## 1. Core System Architecture

CT Operations Monitor Pro is an autonomous, real-time command center and operational intelligence browser extension engineered specifically for CallTools call center environments.

### Dialers & Scope Isolation
- **Dual-Dialer Architecture:** Dedicated isolated extensions for East-2 and East-3 with independent storage keys (`ct_east2_` vs `ct_east3_`), separate host permissions (`https://east-2.calltools.io/*` vs `https://east-3.calltools.io/*`), and zero shared in-memory state.
- **Safety Boundary:** Read-only observation. The extension never modifies native CallTools campaigns, aldrig executes synthetic clicks on operational dialing controls, submits forms, or makes unauthorized external network calls.

### Core Modules
1. **`content.js`:** Runs autonomous background observation of campaigns, inbound queues, live filters, contacts, and recent calls via non-invasive hidden IFrames and Angular event tracking.
2. **`parser.js`:** Headless multi-tier DOM extractors for Campaign tables, Queue tables, Recent Calls, Live Filters, and Contact Tags.
3. **`intelligence.js`:** The CT Data Intelligence Engine:
   - Evaluates real-time anomalies and threshold crossings (30s warning / 60s critical hold-time delays).
   - Tracks Daily Usage Ledgers and episode deduplication in `America/New_York` operational boundaries.
   - Calculates Wilson Lower Confidence Bounds (95%) for connect rate rankings.
   - Manages Live Filter Daily Operational Reporting (Live Today, Last Successfully Observed Snapshot, and Historical Daily Reports).
   - Validates Sales Eligibility, Contact Tags enrichment, and Opener Room extraction.
4. **`dashboard.js` & `dashboard.css`:** Real-time shadow-contained command center interface mounted cleanly onto CallTools `/manager/campaigns` without interfering with underlying page controls.
5. **`ng_bridge.js`:** Read-only Angular bridge stamping verified numeric campaign and filter IDs onto DOM rows.
6. **`helpers.js`:** Pure utility functions for metric calculation, date formatting, timezone handling, and verified clipboard reporting.

---

## 2. Permanent Non-Negotiable Operational Rules

1. **ONE-SHOT EXECUTION:** Complete all authorized tasks autonomously without stopping for routine permission prompts.
2. **ZERO ROUTINE USER INVOLVEMENT:** Do not request manual inspections, file editing, test execution, or checksum copying from the operator.
3. **ANALYZE BEFORE ACTING:** Inspect actual source code, commit history, and test output before making implementation decisions.
4. **PRESERVE EXISTING WORK:** Never overwrite or silently discard existing uncommitted or staged work.
5. **STRICT SCOPE:** EAST-3 only for active enhancements and release candidate generation. EAST-2 is frozen.
6. **CALLTOOLS READ-ONLY INTEGRITY:** Never automate dialing, native form submission, or unauthorized CallTools interactions.
7. **DATA ACCURACY:** Never fabricate missing metrics, guess IDs, or convert unavailable states into false zeros.
8. **TEST INTEGRITY:** Assertions must be maintained; tests must prove actual behavior without weakening assertions.
9. **GIT AND STORAGE SAFETY:** Never force-push, perform destructive resets, or silently delete historical reports.
10. **RELEASE HONESTY:** Never claim production deployment without verified evidence.

