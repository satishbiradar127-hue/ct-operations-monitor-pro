# EAST-3 Production Release Evidence (v11.3.9 — Sales Intelligence, Contact Tags Enrichment, Wait Attribution, 7-Feed Health & LFI Analytics)

- **Target Dialer / Host:** `EAST-3` ONLY (`https://east-3.calltools.io`)
- **Extension Runtime Verified (Brave Profile 2):** `mmbceflgijbjeepkphiplhmclidhmhjn` (`CT Operations Monitor — East-3`, `v11.3.9`, `ENABLED`, `runtimeErrors: []`, `manifestErrors: []`)
- **Canonical Git Repository & Branch:** `https://github.com/satishbiradar127-hue/ct-operations-monitor-pro.git` (`main`)
- **Baseline Prior Commit:** `3aa43b70fb1b3b619e701b8b2a252430f5707ac4`
- **EAST-3 Release Package:** `CT_OPERATIONS_DUAL_DIALER_RELEASE/RELEASE_PACKAGES/CT_Operations_Monitor_East3.zip` & `CT_Operations_Monitor_East3_v11.3.9.zip` (`230,880` bytes)
- **EAST-3 ZIP SHA-256:** `6a73a971324770a82222f2b8f41a4c9acfca45e844a288307256f410bcf0dde4`
- **EAST-2 Preservation Confirmed:** `CT_Operations_Monitor_East2` strictly untouched (`CT_Operations_Monitor_East2.zip`: `169,600` bytes, SHA-256 `f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc`, `git status` clean, `east2FoundInBrave: false`, `0` `east-2` references in `EAST-3/src/*`)

---

## 1. Root-Cause Investigation Report

1. **False Sales Attribution, Missing Room & Missing Eligibility Gate (`intelligence.js`):**
   - Previous sales ingestion (`mergeEventIntoLedger` + `larSlotOnly` pairing) matched strictly on agent name without checking matching Campaign, Call Duration validity, or Contact Tags verification. On live EAST-3 `/manager/recent-calls`, `Contact 44133385` (`Opener 5775002`, `SALE`, `00:12` duration, empty `Campaign`, empty `Transferred To`, empty `Live Filter`) inherited `TS FRESH DATA` from an unrelated Live Agent Report slot and was published as a valid sale.
   - `room` was hardcoded `null` instead of extracting the 3-digit prefix from exposed numeric Opener IDs (`Opener 7025003` -> `702`, `Opener 7025012` -> `702`, `Opener 5775002` -> `577`, `Opener 5775006` -> `577`).
   - `Duration` (primary) and `Call Length` (comparison) were collapsed (`durationText: rc.durationText || rc.callLengthText`) without checking material discrepancy, and pagination / filter chips (`Call Disposition: SALE`, `Today's Calls Only: true`) were not tracked for partial-coverage honesty.

2. **Contact Tags Enrichment Absent & Phone Numbers Drawer Risk (`parser.js`, `content.js`, `manifest.json`):**
   - Categorical lead lists (`TS FRESH`, `NP NP`) and numeric/descriptor tags (`64726111013 11.3k 5-10m 20261111` -> numeric tag prefix `647`) live inside CallTools' **Edit Contact -> Tags** pane on `/manager/recent-calls` or `/manager/contacts*`, whereas default `Edit Contact` opens to the **Phone Numbers** pane containing status badges (`DNC`, `FDNC`, `DO NOT SMS`, `MOBILE`).
   - Prior parser/manifest lacked `/manager/contacts*` permission and lacked a dedicated heading-verified `readContactTagsDialog` extractor and `ct_east3_contact_tags_cache_v1` keyed strictly by `(dialer="EAST-3", contactId)`.

3. **Obtrusive Standalone Sales Table & Wrong WhatsApp Schema (`dashboard.js`, `helpers.js`):**
   - `[data-ref="salesReportSection"]` injected a large 15-column sales table directly into `<main class="ct-content">`.
   - `TOTAL GOALS` KPI card lacked quick copy and review controls, and `CT.formatSalesReportCopy` output a verbose `[SALE #N]` multiline block instead of the compact WhatsApp format (`📊 *TS DIALER – SALES UPDATE*`).

4. **Unattributed Outbound Wait-Time Alerts & Zero-Baseline Risk (`intelligence.js`, `dashboard.js`):**
   - `evaluateOutbound()` passed `worstWait` into `evaluateOperationalMetric("outbound_wait_time", worstWait, "OUTBOUND", "ALL", "Worst Wait Delay", ...)` with `targetId: "ALL"`, discarding exact numeric Campaign ID attribution even though `/manager/campaigns` rows expose per-campaign `Agent Wait Time (Seconds) -> Now`, `Today`, and `Waiting`.
   - Percentage delta calculations lacked `0`-baseline protection and repeated observations polluted active incident arrays instead of grouping in place while retaining audit history.

5. **Header `SOURCE ERROR` vs Green `LIVE` Contradiction (`dashboard.js`):**
   - `getGlobalState()` returned `"SOURCE ERROR"` when secondary inbound state errored even while Outbound Campaigns were `LIVE`, producing a red `SOURCE ERROR` badge beside green `LIVE` badges without per-feed health isolation.

6. **LFI Search Placeholder, Column Ordering & 7-Question Recommendation (`dashboard.js`, `intelligence.js`):**
   - `lfiInventorySearch` placeholder read `"Search filter, ID, status, campaign…"` instead of `"Search filter name, ID, campaign, status..."`.
   - Inventory columns `#11` and `#12` were swapped (`LAST RUN` before `PERFORMANCE ASSESSMENT`) instead of `#11 PERFORMANCE ASSESSMENT`, `#12 LAST RUN`, `#13 COPY`.
   - Recommendation card needed explicit structured answers to all 7 operational questions (`whatIsHappening`, `whereHappening`, `affectedEntityText`, `evidenceSummary`, `confidenceExplanation`, `comparisonRationale`, `recommendedAction`, `limitations`).

---

## 2. Source-to-Output Dependency Map

| Output Field | Actual CallTools DOM Source | Extraction Method | Join Key | Freshness Field | Validation Rule |
|---|---|---|---|---|---|
| **Campaign** | `/manager/campaigns` table row | Visible `td` cells + `a[href*="/manager/campaigns/edit/"]` | Numeric `campaignId` (`^[0-9]+$`) | `outboundObservedAt` | Numeric ID match; row active visual state |
| **Assigned Live Filter** | `/manager/campaigns/edit/{id}` Targeting | Visible select text + Inventory match | `campaignId` -> `filterId` | `assignmentObservedAt` | Numeric Filter ID or exact Inventory name match |
| **Live Filter Inventory** | `/manager/live-filters` table | Visible Filter rows (`id`, `name`, `active`, `count`, `ignore_time_zone_count`) | Numeric `filterId` | `inventoryObservedAt` | `count` (callable) vs `totalCount` (`Total`); never synthesize `Total` from Edit `<select>` |
| **Sale Candidate** | `/manager/recent-calls` visible table + filter chips | `readRecentCalls(doc)` + `readRecentCallsMeta(doc)` | Immutable `callId` (else `contactId\|start\|end\|agent`) | `recentCallsObservedAt` | Eligibility Engine (`INCLUDE` / `HOLD` / `EXCLUDE`), `Duration` primary vs `Call Length` compare, pagination coverage disclosure |
| **Room** | Call `User` column (`Opener 7025012`) | `CT.extractOpenerRoom` (`\b([0-9]{3})[0-9]{2,}\b`) | Call identity `callKey` | `recentCallsObservedAt` | First 3 digits of numeric Opener ID only; blank if absent |
| **Contact Tag (Numeric)** | `Edit Contact` dialog / `/manager/contacts` -> `Tags` pane | `readContactTagsDialog` -> `CT.classifyContactTags` (`64726111013 11.3k ...` -> `647`) | `(dialer="EAST-3", exact contactId)` | `contactTagsObservedAt` | Unambiguous numeric tag prefix; conflicting numeric prefixes -> `HOLD` |
| **Lead List (Categorical)** | `Edit Contact` dialog / `/manager/contacts` -> `Tags` pane | Categorical chips (`TS FRESH`, `NP NP`) excluding Phone badges | `(dialer="EAST-3", exact contactId)` | `contactTagsObservedAt` | Multi-list join `TS FRESH – NP NP`; un-observed -> `LEAD LIST: NOT VERIFIED` -> `HOLD` |
| **Outbound Wait Time** | `/manager/campaigns` row -> `Agent Wait Time (Seconds)` `Now` & `Today` | Per-row visible seconds + `Waiting` + numeric `campaignId` | Numeric `campaignId` (`^[0-9]+$`) | `outboundObservedAt` | `Agent Wait Time (Now)` in `sec`, `0`-baseline `N/A (0 baseline)`, global fallback `"NOT VERIFIED"` |
| **Source Health (7 Feeds)** | Per-feed observers (`content.js` + `dashboard.js`) | `computeFeedHealthMatrix()` tracking `lastOkAt`, `lastFailAt`, `errorReason` | Feed key (`1..7`) | Per-feed `observedAt` | Secondary failure produces `PARTIALLY CONNECTED` (`5/7 Feeds OK`), never red `SOURCE ERROR` over healthy `LIVE` Outbound |

---

## 3. Implemented EAST-3 Release Artifacts

- `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/manifest.json` (added `https://east-3.calltools.io/manager/contacts*`).
- `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/src/helpers.js` (added `CT.parseDurationSeconds`, `CT.extractOpenerRoom`, `CT.classifyContactTags`, `CT.formatShortCallWindow`, exact Section 4 `CT.formatSalesReportCopy`).
- `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/src/parser.js` (enhanced `readRecentCalls` with `callId` and separate `durationText`/`callLengthText`; added `readRecentCallsMeta` & heading-verified `readContactTagsDialog`).
- `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/src/content.js` (added `contacts` route, `CONTACT_TAGS_CACHE_KEY = "ct_east3_contact_tags_cache_v1"`, passive `observeContactTagsDom`, filtered-foreground vs unfiltered-iframe protection, pagination coverage tracking).
- `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/src/intelligence.js` (Sales Eligibility Engine `INCLUDE`/`HOLD`/`EXCLUDE`, cross-agent bleed removal, Contact Tags cache join by `(dialer="EAST-3", contactId)`, `evaluateOutboundWaitAttribution` per numeric `campaignId` with `NOT VERIFIED` fallback and `0`-baseline safety, in-place incident grouping preserving audit history, 7-question Priority 2 Recommendation).
- `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/src/dashboard.js` & `src/dashboard.css` (removed standalone `salesReportSection`; added `Copy WhatsApp` + `Review (N Hold)` inside `TOTAL GOALS` KPI card + collapsible 3-tab diagnostic drawer `[data-ref="salesReviewDrawer"]`; `computeFeedHealthMatrix()` & `feedsHealthPill`; decoupled `getGlobalState()`; exact Inventory Search placeholder `"Search filter name, ID, campaign, status..."` and columns `#11 PERFORMANCE ASSESSMENT`, `#12 LAST RUN`, `#13 COPY`; structured Wait-Time Action Center alerts & archive on dismiss; 7-question Recommendation grid).
- `scripts/package_east3_only.js` (syncs `manifest.json` + `src/*` -> `dist/` prior to creating `CT_Operations_Monitor_East3.zip` / `_v11.3.9.zip` without modifying EAST-2).
- `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/tests/suite.test.js` (updated `UPGRADE 344/346/355` and added Groups `A–F` in `UPGRADE 357–361`).

---

## 4. Automated Test Report (Re-Run After Final Code Edit)

- `node --test CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3/tests/suite.test.js`:
  - **Result:** `361` tests, **361 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`4947.4167ms`).
  - Covers Groups A–F (`UPGRADE 344`–`361`), including Recent Calls SALE/TODAY filter + >100 multi-page pagination meta (`357`), Contact Tags vs Phone Numbers drawer isolation (`358`), compact multi-list/inbound WhatsApp generation + clipboard failure handling (`359`), Wait-Time exact campaign attribution + `0`-baseline + `NOT VERIFIED` global fallback + stale suppression (`360`), repeated alert grouping + Dismiss/Clear All audit history + 7-feed decoupling + read-only security scan (`361`), and packaged `dist/` VM runtime parity (`356`).
- `node --test tests/suite.test.js`:
  - **Result:** `47` tests, **47 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`870.8521ms`).

---

## 5. Authenticated Browser Acceptance Evidence (Brave Profile 2)

- **Extension State (`chrome://extensions` via `chrome.developerPrivate`):**
  - ID: `mmbceflgijbjeepkphiplhmclidhmhjn` | Name: `CT Operations Monitor — East-3` | Version: `11.3.9` | State: `ENABLED` | Path: `~\Downloads\CT_Operations_Monitor_Pro_v11.1.53_BALANCED_FINAL\CT_OPERATIONS_DUAL_DIALER_RELEASE\CT_Operations_Monitor_East3` | `runtimeErrors: []` | `manifestErrors: []` | `east2FoundInBrave: false`.
- **Live `/manager/campaigns` Page (`https://east-3.calltools.io/manager/campaigns`):**
  - `PAGE RUNTIME ERRORS`: `[]` (`0` exceptions).
  - Top Header: `● LIVE OBSERVED`, `5/7 Feeds OK` pill, `TARGETING: VERIFIED` (`Edit Page DOM`, `TS 359 Vegas buyers first pass 11/11` `#4751` on `TS FRESH DATA` `#1716`).
  - `TOTAL GOALS` KPI Card: Value `3`, Note `Outbound: 2 · Inbound: 1`, `Copy WhatsApp` (`[data-ref="copyTotalGoalsWhatsappBtn"]`) and `Review (4 Hold)` (`[data-ref="openSalesReviewBtn"]`) present; standalone `salesReportSection` removed (`hasStandaloneSalesSection: false`).
  - Honest Incomplete Copy Gate: Clicking `Copy WhatsApp` with `0` cached Contact Tag dialogs displays `INCOMPLETE` and notice `"Cannot build verified WhatsApp report yet: 4 candidate(s) on HOLD awaiting Contact Tags / field verification. Open Edit Contact → Tags on Recent Calls or review candidates."`
  - Review Drawer (`Sales & Contact Tags Review` tab): Shows all 4 live observed HOLD candidates (`43448808` Room `702` `51:30`, `55996367` Room `702` `51:35`, `44133385` Room `577` `00:12` short duration + missing lead list, `47109976` Room `577` `22:25`) with per-row `Include` / `Hold` / `Exclude` / `Copy` actions and zero phone numbers.
  - `7-Feed Source Health` Tab: Displays all 7 feeds consistently (`1. Campaign Feed: LIVE`, `2. Live Filter Inventory: LIVE (36 filters)`, `3. Campaign Assignments: LIVE (3/3 verified)`, `4. Recent Calls Observation: LIVE`, `5. Contact Tags Enrichment: NEEDS TAGS`, `6. Sales / Goals Reporting: HOLD REVIEW (0 INCLUDE · 4 HOLD · 0 EXCLUDE)`, `7. Inbound Queue Monitoring: LIVE`).
  - LFI Inventory & OS Clipboard Readback: Search input placeholder equals `"Search filter name, ID, campaign, status..."`; Columns `#11–#13` are `PERFORMANCE ASSESSMENT`, `LAST RUN`, `COPY`; Searching `"4750"` shows `"Showing 1 of 20 matched"`; Clicking row `#4750` Copy produced `"✓ COPIED"` and exact Windows `Get-Clipboard` readback:
    ```text
    LIVE FILTER: TS 647 Oct long duration first pass 11/11
    FILTER ID: 4750
    AVAILABLE LEADS: 3,982
    RUNS TODAY: 3
    DIALS TODAY: 3,922
    HUMAN CONNECTS: 336
    CONNECT RATE: 8.6%
    LAST RUN: 11:59:19 AM
    PERFORMANCE: MONITOR
    ```
  - Inbound Queue Operations: `LIVE`, `Callers Waiting Now: 0`, `Calls Today: 631`, `Answered Today: 405`, `Not Answered: 164`, `Answer Rate: 64.2%`, `Queue Memberships: 80`, `Goals Today: 1`.
  - Narrow Viewport (`1024px`) & Global Collapse: Clean responsive stacking and full shell collapse to `EAST-3 MONITOR · Expand Dashboard` pill without CallTools distortion.

---

## 6. Screenshot Artifacts Captured

All screenshots saved in `C:/Users/Orange Carrot/.gemini/antigravity/brain/52d34ecd-5e17-4e8d-89ed-9a363ece2070/`:
- `E3_V3_00_HEADER_AND_GOALS.png` — Top header (`5/7 Feeds OK`), Targeting card, `OUTBOUND LIVE SNAPSHOT` with `TOTAL GOALS` (`Copy WhatsApp` + `Review (4 Hold)`), `ACTION CENTER` (`0 ACTIVE SIGNALS`), `ACTIVE CAMPAIGNS COMMAND SUMMARY`, `LIVE FILTER INTELLIGENCE` KPIs.
- `E3_V3_01_DESKTOP_TOP.png` — Command Summary, LFI KPIs, Inventory, Priority 1 & Priority 2 Recommendation card.
- `E3_V3_02_REVIEW_DRAWER_SALES.png` — Secondary Drawer (`Sales & Contact Tags Review` showing `4` live HOLD candidates with Room & Eligibility Reasons).
- `E3_V3_03_SEVEN_FEED_HEALTH.png` — Secondary Drawer (`7-Feed Source Health` diagnostics table).
- `E3_V3_04_LFI_SEARCH_AND_COLS.png` — Live Filter Inventory search (`"4750"` -> `Showing 1 of 20 matched`) and exact column headers `#11–#13`.
- `E3_V3_05_RECOMMENDATION_AND_MATRIX.png` — Priority 1 (`TS FRESH DATA #1716`) and Priority 2 (`TS ALL agent connects NP NP burst 11/10 #4677`, 7-question grid).
- `E3_V3_06_INBOUND_PANEL.png` — `OUTBOUND FOCUS` + `INBOUND OPERATIONS` side-by-side panels and `LIVE OPERATIONS INSIGHTS`.
- `E3_V3_07_NARROW_1024.png` — `1024px` responsive layout check.
- `E3_V3_08_COLLAPSED.png` — Global Collapse state (`EAST-3 MONITOR` + `Expand Dashboard` over live CallTools `/manager/campaigns`).

---

## 7. Sales Lookup & Contact Enrichment Evidence

- Observed live today (`2026-11-11`, `America/New_York`) on `/manager/recent-calls`:
  - `43448808` (`Opener 7025003` -> Room `702`, `51:30`)
  - `55996367` (`Opener 7025012` -> Room `702`, `51:35`)
  - `44133385` (`Opener 5775002` -> Room `577`, `00:12` -> flagged `Short duration (00:12 <= 60s configurable review signal)` + `LEAD LIST: NOT VERIFIED`, zero campaign bleed from LAR)
  - `47109976` (`Opener 5775006` -> Room `577`, `22:25`)
- **Read-Only Live Boundary:** Because the operator had not opened `Edit Contact -> Tags` on `/manager/recent-calls` during the live unattended inspection window and read-only rules forbid automating `.click()` into CallTools UI or `fetch()` calls, `ct_east3_contact_tags_cache_v1` contained `0` live cached entries (`NEEDS TAGS`); all 4 candidates remained cleanly in `HOLD` instead of publishing unverified records. DOM extraction from `Edit Contact -> Tags` (including Phone Numbers panel rejection and exact Contact `55996367` extraction matching the operator-provided CallTools screenshots) was proven in `UPGRADE 358`.

---

## 8. Sample WhatsApp Report Output (Verified via `UPGRADE 355` / `UPGRADE 359`)

> Note: Generated deterministically by `CT.formatSalesReportCopy` in `EAST-3 UPGRADE 359` using verified `INCLUDE` fixtures matching exact Contact Tags + multi-list + Inbound classification (`HOLD` and `EXCLUDE` rows suppressed; zero phone numbers). In the live browser session before opening `Edit Contact -> Tags`, `Copy WhatsApp` rightly blocked output with `INCOMPLETE`.

```text
📊 *TS DIALER – SALES UPDATE*
📅 *11/11/2026*

1️⃣ *SALE 01* | Room: *577* | Tag: *474* | Time: *11:26 AM–12:09 PM* | Duration: *42:41* | List: *TS FRESH – NP NP*

2️⃣ *SALE 02* | Type: *INBOUND* | Room: *702* | Tag: *647* | Time: *11:46 AM–12:38 PM* | Duration: *51:35* | List: *TS FRESH*
```

---

## 9. Wait-Time Attribution & Action Center Validation

- Live `/manager/campaigns` DOM observed `Agent Wait Time (Seconds) -> Now` (`9s`–`43s`) and `Today` (`37s`) tied to `TS FRESH DATA` (`#1716`). No false unattributed `Worst Wait Delay` alert fired during steady live traffic (`0 ACTIVE SIGNALS`).
- `UPGRADE 360` & `UPGRADE 361` verified:
  - Per-campaign surge attribution (`#1716`, `19 -> 50 sec`, `+31 sec`, `+163%`, `waitingCallers: 9`, `attributionStatus: "VERIFIED"`).
  - Zero-baseline safety (`0 -> 40s` yields `percentDiff: "N/A (0 baseline)"`, never `NaN` or `Infinity%`).
  - Unverified numeric ID fallback sets `attributionStatus: "NOT VERIFIED"`, `campaignName: "NOT VERIFIED"`, `campaignId: null`.
  - Stale feed suppresses alert comparisons (`isStale: true`).
  - Repeated surges deduplicate into a single incident (`incidentCount >= 2`, `observations[]`) and `Clear All` preserves `eng.history` audit entries (`acknowledged: true`).

---

## 10. Source Health Consistency Validation

- Live header rendered `● LIVE OBSERVED` paired with `5/7 Feeds OK` while `/manager/campaigns` and `/manager/queues` were `LIVE` (`0s ago`) and Contact Tags was `NEEDS TAGS` (`NOT OBSERVED`) — zero contradictory `SOURCE ERROR` banner.
- `UPGRADE 361` asserted `computeFeedHealthMatrix`, all 7 feed rows, and `getGlobalState()` returning `"PARTIALLY CONNECTED"` when Outbound is `LIVE` and a secondary feed is degraded/stale.

---

## 11. Security & Read-Only Compliance Audit

- Automated file scan of `CT_Operations_Monitor_East3/src/*.js` returned **0 matches** for `fetch(`, `XMLHttpRequest`, `WebSocket`, `.submit(`, and `east-2`.
- `UPGRADE 361` verified `helpers.js`, `parser.js`, `intelligence.js`, `dashboard.js`, `content.js` contain **0** forbidden network calls and **0** DOM `.click()` calls against CallTools elements.

---

## 12. Source vs Distribution File Parity (`src ≡ dist ≡ ZIP`)

All `8` extension runtime files verified byte-for-byte identical SHA-256 across root `CT_Operations_Monitor_East3/`, `CT_Operations_Monitor_East3/dist/`, and extracted `CT_Operations_Monitor_East3.zip`:

| File | SHA-256 |
|---|---|
| `manifest.json` | `299a435e94a8a653fb12dce78fcbb79311bfa174362b1e9a5d5fb55128199f42` |
| `src/content.js` | `99ba4dbed788a8be7d5c72326a173d217894218a196102026b560079cf658081` |
| `src/dashboard.css` | `2d6f29ca4dd840f52638de1f5d74e7d393166e9045c01ac05fb815283d4a3c4c` |
| `src/dashboard.js` | `97ce4f8029c484914520500438405b07ac8ff1dc3617e0d276dbe18ff28441a9` |
| `src/helpers.js` | `ba383fbbda1a55788fe2497b4156023462806bef0aa08791bcf48127cbb94bee` |
| `src/intelligence.js` | `71c1aff0312f86abe765fc8541f55a48ecd0b4e641cadf5aa962ddba8fb8bb9c` |
| `src/ng_bridge.js` | `dccd2a37b7711a5ced6fffc358122c8e376cb76f654983d2adcdb554472c4102` |
| `src/parser.js` | `23dc1bf31cdb73731decc5023028ebf83791b93766d9bc092352cf70471df459` |

---

## 13. ZIP Packages & Checksums

- `CT_OPERATIONS_DUAL_DIALER_RELEASE/RELEASE_PACKAGES/CT_Operations_Monitor_East3.zip`: `230,880` bytes, SHA-256 `6a73a971324770a82222f2b8f41a4c9acfca45e844a288307256f410bcf0dde4`
- `CT_OPERATIONS_DUAL_DIALER_RELEASE/RELEASE_PACKAGES/CT_Operations_Monitor_East3_v11.3.9.zip`: `230,880` bytes, SHA-256 `6a73a971324770a82222f2b8f41a4c9acfca45e844a288307256f410bcf0dde4`
- Identical copies verified in `CT_Operations_Monitor_East3/CT_Operations_Monitor_East3.zip` & `_v11.3.9.zip`, matching `SHA256SUMS.txt`.

---

## 14. Requirement Acceptance Matrix

| Requirement | Root cause | Fix | Test evidence | Status |
|---|---|---|---|---|
| Recent Calls SALE/TODAY filter & pagination honesty | Filter chips & pagination unparsed; foreground filtered rows could be overwritten by unfiltered iframe | Added `readRecentCallsMeta(doc)`, separated `durationText` vs `callLengthText`, protected filtered foreground rows | `UPGRADE 357`, `readRecentCallsMeta` DOM checks, live Feed #4/#6 pagination notice | `PASS — VERIFIED` |
| Sales Eligibility (`INCLUDE` / `HOLD` / `EXCLUDE`), Room & no LAR cross-bleed | Agent-only LAR join leaked `TS FRESH DATA` onto blank `44133385` (`00:12`); `room` was `null`; no review state | Keyed immutable `callKey`, `CT.extractOpenerRoom`, short/mismatch/missing-tag `HOLD` rules, removed LAR campaign bleed | `UPGRADE 355`, `UPGRADE 357`, live Brave Review Drawer (`44133385` `Short duration`, `43448808`/`55996367` Room `702`, `47109976` Room `577`) | `PASS — VERIFIED` |
| Contact Tags DOM panel extraction (`Phone Numbers` vs `Tags`) | No Contact Tags parser or `ct_east3_contact_tags_cache_v1`; Phone badges could pollute if naive DOM scraped | Heading-verified `readContactTagsDialog`, `/manager/contacts*` match, strict `(dialer="EAST-3", contactId)` cache isolation | `UPGRADE 358` (Phone Numbers modal returns `tagsObserved: false`, Contact Tags modal extracts exact chips, A vs B & EAST-2 isolated) | `PASS — VERIFIED` |
| Automatic background Contact Tags enrichment without opening Contact modal | CallTools `/manager/recent-calls` rows do not render Contact Tags columns; read-only rule forbids clicking rows or calling APIs | Discloses `NEEDS TAGS`, keeps candidates in `HOLD` (`LEAD LIST: NOT VERIFIED`), blocks unverified WhatsApp copy | Live Brave session (`0` cached until operator opens `Edit Contact -> Tags`; `Review (4 Hold)` & `INCOMPLETE` notice verified) | `BLOCKED — SOURCE DOES NOT EXPOSE REQUIRED DATA` |
| Compact WhatsApp Sales Report generation & Zero-Phone / HOLD suppression | Old multiline schema included unverified rows and lacked compact Inbound / multi-list formatting | Rewrote `CT.formatSalesReportCopy` to Section 4 compact WhatsApp format filtering strictly to eligible `INCLUDE` rows | `UPGRADE 355`, `UPGRADE 359` (`TS DIALER – SALES UPDATE`, Inbound, multi-list, zero phones, `HOLD`/`EXCLUDE` suppressed, clipboard failure check) | `PASS — VERIFIED` |
| Remove standalone dashboard Sales table; Total Goals Copy & Secondary Drawer | `salesReportSection` blocked main `<main>` body; `TOTAL GOALS` KPI lacked Copy/Review actions | Removed `salesReportSection`; added `copyTotalGoalsWhatsappBtn`, `openSalesReviewBtn`, and collapsible 3-tab drawer | Live Brave `/manager/campaigns` (`hasStandaloneSalesSection: false`, `hasTotalGoalsCopyBtn: true`, `reviewBtnText: "Review (4 Hold)"`, `E3_V3_00` & `E3_V3_02`) | `PASS — VERIFIED` |
| Live Filter Inventory Search placeholder, #11–#13 column order & OS clipboard copy | Placeholder differed; #11/#12 columns swapped | Set `"Search filter name, ID, campaign, status..."`; reordered `#11 PERFORMANCE ASSESSMENT`, `#12 LAST RUN`, `#13 COPY` | Live Brave search `"4750"` (`Showing 1 of 20 matched`), column header array match, OS `Get-Clipboard` 9-line readback (`E3_V3_04`) | `PASS — VERIFIED` |
| Priority 2 Recommendation 7-question structure & Matrix | Recommendation lacked structured answers to all 7 operational questions | Added 7-question structured grid (`1-2. What & Where`..`7. Recommended Next Step`) + limitations strip | Live Brave Recommendation card (`#4677` vs `#4750`, `+8.2%` Wilson LCB) in `E3_V3_05` | `PASS — VERIFIED` |
| Outbound Wait-Time campaign attribution, `0`-baseline safety & global fallback | `evaluateOutbound()` used `targetId: "ALL"` (`Worst Wait Delay`) discarding numeric `campaignId` | Added `evaluateOutboundWaitAttribution` per numeric `campaignId`, `Agent Wait Time (Now)` `sec`, `N/A (0 baseline)`, `NOT VERIFIED` fallback | `UPGRADE 360` + live `/manager/campaigns` row wait metrics (`9s–43s` Now, `37s` Today) | `PASS — VERIFIED` |
| Live Action Center Surge Alert firing in browser during live session | Live `TS FRESH DATA` wait remained steady below surge trigger (`+25s & +50%`) during inspection window | Incident grouping & structured card fields verified; waiting for organic live surge threshold event | `UPGRADE 360/361` verified logic + clear-all audit archive; live traffic showed `0 ACTIVE SIGNALS` (`EAST-3 · ALL CLEAR`) | `NOT TESTED` |
| 7-Feed Source Health isolation (`SOURCE ERROR` vs `LIVE` contradiction fix) | `getGlobalState` returned red `SOURCE ERROR` whenever secondary inbound errored | Added `computeFeedHealthMatrix()` + `feedsHealthPill` (`5/7 Feeds OK`) + `"PARTIALLY CONNECTED"` decoupling | `UPGRADE 361` + Live Brave header (`LIVE OBSERVED` + `5/7 Feeds OK`) + `7-Feed Source Health` tab (`E3_V3_03`) | `PASS — VERIFIED` |
| Read-only compliance, `src ≡ dist ≡ ZIP` parity & EAST-2 isolation | Packaging needed `dist` sync and strict EAST-2 non-modification guarantees | Updated `package_east3_only.js`; verified parity script, read-only regex audit & untouched EAST-2 checksums | Verification script + `UPGRADE 361` + `CT_Operations_Monitor_East2.zip` unchanged SHA-256 | `PASS — VERIFIED` |

---

## 15. Remaining Limitations (Exact Source Reason & Operational Impact)

1. **Un-Opened Contact Tags Drawer (`Edit Contact -> Tags`):**
   - *Source Reason:* CallTools `/manager/recent-calls` rows do not contain Lead List or Contact Tag columns; those fields exist only inside the `Edit Contact -> Tags` panel (or `/manager/contacts/{id}`), and strict read-only policy prohibits clicking rows or querying CallTools APIs automatically.
   - *Operational Impact:* New `SALE` calls start in `HOLD` (`LEAD LIST: NOT VERIFIED`) and `Total Goals -> Copy WhatsApp` blocks unverified report copy (`INCOMPLETE`) until the operator opens `Edit Contact -> Tags` passively or reviews candidates in the Review Drawer.
2. **Multi-Page Recent Calls Coverage (`>100` rows or Unfiltered View):**
   - *Source Reason:* CallTools paginates Recent Calls at `Show 100` and passive iframe observation sees Page 1 without clicking pagination controls.
   - *Operational Impact:* Feed #4/#6 disclose `Unfiltered Recent Calls · Multi-page (open remaining pages)` when additional pages exist; filtering CallTools Recent Calls to `Call Disposition: SALE` + `Today's Calls Only: true` brings Today's sales onto Page 1.
3. **Live Surge Event Condition Dependency:**
   - *Source Reason:* Live `/manager/campaigns` wait time on `TS FRESH DATA` did not spike by `+25s` and `+50%` over baseline during the live observation window.
   - *Operational Impact:* Live Action Center accurately stayed `0 ACTIVE SIGNALS`; multi-campaign surge attribution, `0`-baseline handling, and incident grouping were proven via `UPGRADE 360/361`.
4. **Pre-Observation Partial-Day Ledger Coverage & Edit Dropdown `Total` Field:**
   - *Source Reason:* CallTools `/manager/campaigns/edit/{id}` dropdown exposes callable `Count` only (not `Total`), and pre-extension runs/dials cannot be retroactively queried from `/manager/live-filters`.
   - *Operational Impact:* Pre-observation runs/dials and `Total Matching Contacts` from Edit DOM remain explicitly `NOT AVAILABLE` until `/manager/live-filters` and live dialing runs are observed.
