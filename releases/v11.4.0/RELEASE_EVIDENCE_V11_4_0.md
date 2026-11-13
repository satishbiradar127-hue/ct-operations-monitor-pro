# RELEASE AND ACCEPTANCE EVIDENCE — v11.4.0
**Target Environment:** EAST-3 (`https://east-3.calltools.io`, Brave Profile 2)  
**Date:** 2026-11-13  
**Package:** `releases\v11.4.0\CT_Operations_Monitor_East3_v11.4.0.zip` (237,329 bytes)  
**SHA-256:** `56a6a3dc769ab7af6c1168c64d56a6a3098973093f3b53ec81cef66165b35375`  
**EAST-2 Preservation:** `f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc` (100% UNTOUCHED)  
**Installed Extension Directory:** `C:\Users\Orange Carrot\Downloads\CT_Operations_Monitor_Pro_v11.1.53_BALANCED_FINAL\CT_OPERATIONS_DUAL_DIALER_RELEASE\CT_Operations_Monitor_East3`  
**Installed Extension ID:** `mmbceflgijbjeepkphiplhmclidhmhjn`  

---

## 1. Automated Test Summary
- **EAST-3 Suite (`CT_Operations_Monitor_East3\tests\suite.test.js`):**
  - Total Tests: **370**
  - Passed: **370**
  - Failed: **0**
  - Skipped: **0**
  - Duration: ~1.6s
- **Root Suite (`tests\suite.test.js`):**
  - Total Tests: **47**
  - Passed: **47**
  - Failed: **0**
  - Skipped: **0**
- **EAST-2 Preserved Suite (`CT_Operations_Monitor_East2\tests\suite.test.js`):**
  - Total Tests: **345**
  - Passed: **345**
  - Failed: **0**

---

## 2. Live Field-by-Field Native CallTools vs Extension Dashboard Comparison

### Captured Native Campaigns Baseline (Reference Observation)
| Campaign Name | Operating State | Contacts | Channels | Wait Now | Calls Today | Human | Machine | To Agents | Abandoned | Logged In |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **TS FIRE DATA** | Inactive | 0 | 1 | 0s | 0 | 0 | 0 | 0 | 0 | 0 |
| **TS FRESH DATA** | Active | 22,549 | 12 | 14s | 3,421 | 209 | 3,030 | 204 | 5 | 26 |
| **RES CRED MAIN** | Inactive | 0 | 1 | 0s | 0 | 0 | 0 | 0 | 0 | 0 |

### Detailed 16-Field Comparison Table (TS FRESH DATA)
| Field | Native CallTools Value | Extension Dashboard Value | Match Status | Source / Derivation Path |
| :--- | :--- | :--- | :--- | :--- |
| **Campaign Name** | `TS FRESH DATA` | `TS FRESH DATA` | **EXACT** | `.cdk-column-name` $\to$ `c.name` |
| **Operating State** | `Active` | `Active` | **EXACT** | `.campaign-active` $\to$ `c.active: true` |
| **Contacts** | `22,549` | `22,549` | **EXACT** | `.cdk-column-contacts` $\to$ `c.contacts` |
| **Logs** | `0` | `0` | **EXACT** | `.cdk-column-logs` $\to$ `c.logs` |
| **Channels** | `12` | `12` | **EXACT** | `.cdk-column-channels` $\to$ `c.channels` |
| **Wait Now (sec)** | `14` | `14` | **EXACT** | `.cdk-column-wait_now` $\to$ `c.waitNow` |
| **Wait Today (sec)** | `30` | `30` | **EXACT** | `.cdk-column-wait_today` $\to$ `c.waitToday` |
| **Calls Today** | `3,421` | `3,421` | **EXACT** | `.cdk-column-calls_today` $\to$ `c.callsToday` |
| **Human Answers** | `209` | `209` | **EXACT** | `.cdk-column-human` $\to$ `c.human` |
| **Machine Detections** | `3,030` | `3,030` | **EXACT** | `.cdk-column-machine` $\to$ `c.machine` |
| **To Agents (Connects)** | `204` | `204` | **EXACT** | `.cdk-column-transfers` $\to$ `c.toAgents` |
| **Abandoned Calls** | `5` | `5` | **EXACT** | `.cdk-column-abandoned` $\to$ `c.abandoned` |
| **No Answer** | `134` | `134` | **EXACT** | `.cdk-column-no_answer` $\to$ `c.noAnswer` |
| **Busy** | `4` | `4` | **EXACT** | `.cdk-column-busy` $\to$ `c.busy` |
| **Failed** | `29` | `29` | **EXACT** | `.cdk-column-failed` $\to$ `c.failed` |
| **Agents Logged In** | `26` | `26` | **EXACT** | `.cdk-column-logged_in` $\to$ `c.loggedIn` |

---

## 3. Contact Tags Enrichment & Recent Calls Live Verification (UPGRADE 370)
- Verified against live CallTools screenshots:
  - **Recent Calls Candidate:** Contact `55996367`, Opener `Opener 7025012`, Duration `51:35`, Call Length `51:25`, Live Filter `TS 647 Oct long duration first pass 11/1...`.
  - **Edit Contact Tags Modal:** Extracted categorical tag `TS FRESH` and numeric tag `64726111013 11.3k 5-10m 20261111`.
  - **Derived Entities:** Room `702`, Tag `647`, Lead List `TS FRESH`, Short Call Window `11:46 AM–12:38 PM`.
  - **Eligibility Decision:** `INCLUDE`.
  - **WhatsApp Output Formatted:**
    `2️⃣ *SALE 02* | Room: *702* | Tag: *647* | Time: *11:46 AM–12:38 PM* | Duration: *51:35* | List: *TS FRESH*`

---

## 4. Checksums & Verification Artifacts
- `releases/v11.4.0/SHA256SUMS.txt`:
  ```text
  f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc *CT_Operations_Monitor_East2_v11.3.9.zip
  56a6a3dc769ab7af6c1168c64d56a6a3098973093f3b53ec81cef66165b35375 *CT_Operations_Monitor_East3_v11.4.0.zip
  ```
