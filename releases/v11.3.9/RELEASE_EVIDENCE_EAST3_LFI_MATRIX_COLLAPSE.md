# Release Acceptance & Requirement Matrix — EAST-3 Live Filter Intelligence, Campaign Matrix & Global Collapse (`v11.3.9`)

**Date:** 2026-11-11  
**Target Environment:** **EAST-3 ONLY** (`https://east-3.calltools.io`, Brave Profile 2, Chrome/157.0.8103.39, Extension `mmbceflgijbjeepkphiplhmclidhmhjn` v11.3.9)  
**Baseline Commit / Checkpoint:** `21bb527` (tagged at `checkpoint-pre-east3-master-v11-3-9`)  
**EAST-2 Isolation Status:** Strictly untouched (`SHA-256 f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc` preserved byte-for-byte)

---

## 1. Requirement-to-Test Traceability Matrix (Phase 11 & Phase 12)

| Req ID | Requirement Summary | Test / Live Evidence Reference | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| **REQ-01** | Canonical Data Contract & strict identity/metric separation | `EAST-3 UPGRADE 347`, `348`, `351`; `phase12_live_results.json` (`initAudit`, `lfiSample`) | Never mix Campaign Lead Pool, Available Leads, Total Matching Contacts, Human Connects vs Agent Connects, Inbound vs Outbound; numeric `campaignId` primary key; explicit `NOT AVAILABLE` vs `0` | Verified across `5,429 Callable` vs `5,512 Avail Leads` vs `11,335 Total Matches` live on `#4751`/`#4750`/`#4125`; `NOT AVAILABLE` shown when unobserved | **PASS** |
| **REQ-02** | Operational timezone & daily boundary (`America/New_York`) | `CT.getOperationalDateKey`, `CT.formatOperationalTime`, `EAST-3 UPGRADE 347` step 7; `initAudit.ledgerMeta` | Operational day `YYYY-MM-DD` tracked in `America/New_York`; midnight rollover closes Day 1 `OPEN` episodes without carrying Day 1 runs/dials to Day 2 | Verified `2026-11-11` -> `2026-11-12` rollover test passed; live operational day `2026-11-11` (`America/New_York`) | **PASS** |
| **REQ-03** | Persistent Daily Usage Ledger & episode deduplication | `EAST-3 UPGRADE 347` steps 1–6; live Brave session `phase12_live_results.json` (`Runs Today: 1`) | Poll ticks, rerenders, reloads, extension reloads, temporary DOM gaps, and browser restarts deduplicate into 1 continuous episode; swaps & stops start/close distinct episodes | `1716` stayed at `1` observed run across reloads & `124 -> 854 -> 1,067` dials on `#4751`, then clean swap to `#4750` opened `1` run; pre-obs `3,688` dials excluded | **PASS** |
| **REQ-04** | Historical integrity / no fabricated run counts | `EAST-3 UPGRADE 347` step 8; live `initAudit.lfiSample[1..4]` | Mid-day cold start after prior CallTools activity sets `partialDayCoverage = true`, excludes prior dials from attribution, and labels unobserved filters `NOT AVAILABLE` (never `0`) | Verified `#4125`, `#4584`, `#4721`, `#4619` all display `Runs Today: NOT AVAILABLE` until observed running | **PASS** |
| **REQ-05** | Daily Dial & Human Connect Attribution + Ambiguity Guards | `EAST-3 UPGRADE 348`; `phase12_live_results.json` (`lfiSample[0]` `#4751` -> `854` dials / `58` human, later `#4750` -> `50` dials / `4` human) | Attribute `outbound` & `human` deltas over continuous verified single-filter intervals only; reject swap gaps, stale windows, resets, conflicts, missing human counter, inbound calls | Verified `#4751` reached `1,200 dials / 81 human (6.8%)`, `#4750` attributed `177 dials / 15 human (8.5%)`; unit tests pass resets, swap gaps, stale windows, inbound exclusion | **PASS** |
| **REQ-06** | Conservative Wilson LCB, Connect Rate & 30-Dial Minimum Floor | `CT.computeWilsonLowerBound`, `EAST-3 UPGRADE 348`, `349`; live `E3_LFI_V2_13` | `Connect Rate = Human / Dials * 100`; minimum `>= 30` verified dials before performance classification (`< 30` = `INSUFFICIENT SAMPLE`); transparent `TOP PERFORMER / STRONG / MONITOR / LOW PERFORMANCE / INSUFFICIENT SAMPLE / STALE DATA / NOT AVAILABLE` | `#4751` transitioned live `LOW PERFORMANCE` (`2.8% LCB` @ `124` dials) -> `MONITOR` (`5.5% LCB` @ `1,200` dials); `12` dials @ `75%` stayed `INSUFFICIENT SAMPLE` | **PASS** |
| **REQ-07** | 6-Tier Ranking Hierarchy & stability | `EAST-3 UPGRADE 349`, `344`; live `lfiSample` & `E3_LFI_V2_13` | `1. RUNNING` -> `2. Proven >= 30 dials (Wilson LCB DESC)` -> `3. Active usable leads` -> `4. Recently used` -> `5. Other active` -> `6. Inactive` | When `#1716` swapped `#4751 -> #4750`, `#4750` took `#1` (`RUNNING`), `#4751` (`1,200` dials, `5.5% LCB`) took `#2` ahead of `55,572`-lead unproven `#4125` (`#3`) | **PASS** |
| **REQ-08** | 12-column Live Filter Inventory (DIALER column removed) | `EAST-3 UPGRADE 346`; `phase12_live_results.json` (`initAudit.ths`, `finalHealth.hasDialerCol: false`) | Remove `DIALER`; display exact 12 headers (`RANK`, `LIVE FILTER`, `STATUS`, `AVAILABLE LEADS`, `TOTAL MATCHING CONTACTS`, `RUNS TODAY`, `DIALS TODAY`, `HUMAN CONNECTS`, `CONNECT RATE`, `LAST RUN`, `PERFORMANCE`, `COPY`) | Verified 12 exact headers live; `hasDialerCol: false`; full names wrap cleanly with filter ID & running badge | **PASS** |
| **REQ-09** | Inventory `ACTIVE/ALL/INACTIVE` filter persistence & empty states | `EAST-3 UPGRADE 346`; `phase12_live_results.json` (`invAllAfterReload`, `invInactiveAfterReload`) | Default `ACTIVE`; corrupt falls back to `ACTIVE`; reload/SPA/cross-tab/polling preserve choice; independent of Matrix; explicit empty states | `active` (`20`) -> `all` (`36`, persisted reload) -> `inactive` (`16`, persisted reload) while Matrix remained `active` | **PASS** |
| **REQ-10** | Per-Row Copy Button & Verified Clipboard Readback | `CT.formatInventoryRowCopy`, `EAST-3 UPGRADE 350`; live `copyResults[0..4]` in `phase12_live_results.json` + `E3_LFI_V2_14` | Exact 3 lines `Live Filter / Available Leads / Runs Today`; `NOT AVAILABLE` when unavailable; actual clipboard readback comparison across running, active, zero-lead, unavailable-run, and long-name rows; honest failure feedback | All 5 real CDP click + native `navigator.clipboard.readText()` checks matched 100% verbatim (`exactMatch: true`, `btnText: "✓ COPIED"`, `clipErr: null`); unit mock rejection returns `ok: false` / `COPY FAILED` | **PASS** |
| **REQ-11** | Matrix Decision Panel (Running Priority + Intelligence Recommendation + Remaining) | `EAST-3 UPGRADE 351`; `phase12_live_results.json` (`runningText`, `recoText`, `matAllAfterReload`, `matInactiveAfterReload`) | Independent `ct_east3_lfi_matrix_filter_v1`; Priority 1 Running Campaigns first; Priority 2 Recommendation (`>= 30` dials Wilson LCB) or `NO RELIABLE RECOMMENDATION — INSUFFICIENT VERIFIED DATA`; zero duplicate running IDs in Remaining | Verified `#1716` in Priority 1 only (`0` duplication); Priority 2 showed `NO RELIABLE RECOMMENDATION` initially, then switched live to `RECOMMENDED ALTERNATIVE: #4751 (6.8% / 5.5% LCB @ 1,200 dials)` after campaign swapped to `#4750`; Matrix reload/tab sync left Inventory untouched | **PASS** |
| **REQ-12** | Global Dashboard Collapse & Independent Section Collapse | `EAST-3 UPGRADE 345`; live `collapsedState1`, `collapsedAfterReload`, `expandedState`, `lfiSectionIndependentCollapse` + `E3_LFI_V2_02`, `03` | Hide ENTIRE `.ct-shell` & overlays; compact accessible Expand pill without blocking CallTools controls; persist across reload & `/manager/queues -> /manager/campaigns` nav; restore layout & keep `lfiToggleBtn` independent | `shellRect: 0x0`, `shellDisplay: "none"`, `barRect: 247x37`, `hitUnderlyingNotBlocked: true`, `overlapsNative: false`; persisted across reload + `/manager/queues` nav; Expand restored full dashboard (`2274x1072`) & LFI section toggled independently | **PASS** |
| **REQ-13** | Auto-refresh, Cross-tab Sync & Responsive Layouts (`0` shell overflow) | `phase12_live_results.json` (`autoRefreshCheck`, `crossTabSync`, `responsive[0..4]`) + `E3_LFI_V2_12`, `13` | Plan B updates timestamps automatically without Refresh button; second tab syncs via `storage` events; 0 shell horizontal overflow & 0 card overlaps across wide (`2304×1102`) to narrow (`1024×768`) viewports | `tsAfterWait > tsBeforeWait` (`true`), `crossTabSynced: true`, `shellOverflow: false`, `cardOverlaps: 0`, `invisibleCopyBtns: 0` at all 5 tested viewports; sticky right `COPY` column accessible at narrow width | **PASS** |
| **REQ-14** | Read-Only Security, Regressions & EAST-2 Isolation | `EAST-3 UPGRADE 352`, `337`, `340`, `tests/suite.test.js` (Root 47); live `regressions`, `finalHealth`, `extensionAfterLive` | Zero forbidden APIs/CallTools clicks/forms; preserve Operating selection, Inbound, Plan B, Action Center, top WhatsApp copy; 0 runtime/manifest/page errors; 0 EAST-2 file/storage touches | **352/352 EAST-3 tests pass**, **47/47 Root tests pass**, `runtimeErrors: []`, `manifestErrors: []`, `pageErrors: 0`, `east2Keys: []`, EAST-2 SHA-256 unchanged | **PASS** |

---

## 2. Package Parity & Checksums
- **EAST-3 Package:** `CT_Operations_Monitor_East3.zip` / `CT_Operations_Monitor_East3_v11.3.9.zip` — **`189,990` bytes**
- **EAST-3 SHA-256:** `ba10b0b1c5e9f65e7e42b340f8a4507849fd294a39ff60736bd14ef8aabd3bbc`
- **EAST-2 SHA-256 (Preserved Untouched):** `f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc`
- **Source <-> Dist <-> ZIP Parity:** Verified byte-for-byte on all 8 packaged entries (`manifest.json`, `src/helpers.js`, `src/parser.js`, `src/intelligence.js`, `src/dashboard.js`, `src/content.js`, `src/ng_bridge.js`, `src/dashboard.css`).

## 3. Genuine Live Verification Artifacts
14 screenshots captured in artifacts directory (`C:\Users\Orange Carrot\.gemini\antigravity\brain\52d34ecd-5e17-4e8d-89ed-9a363ece2070`):
- `E3_LFI_V2_01_FULL_DASHBOARD.png`
- `E3_LFI_V2_02_COLLAPSED.png`
- `E3_LFI_V2_03_EXPANDED.png`
- `E3_LFI_V2_04_INVENTORY_ACTIVE.png`
- `E3_LFI_V2_05_INVENTORY_ALL.png`
- `E3_LFI_V2_06_INVENTORY_INACTIVE.png`
- `E3_LFI_V2_07_RUNNING_CAMPAIGN.png`
- `E3_LFI_V2_08_RECOMMENDATION.png`
- `E3_LFI_V2_09_MATRIX_ACTIVE.png`
- `E3_LFI_V2_10_MATRIX_ALL.png`
- `E3_LFI_V2_11_MATRIX_INACTIVE.png`
- `E3_LFI_V2_12_WIDE_2304.png`
- `E3_LFI_V2_13_NARROW_1024.png`
- `E3_LFI_V2_14_COPY_VERIFIED.png`
