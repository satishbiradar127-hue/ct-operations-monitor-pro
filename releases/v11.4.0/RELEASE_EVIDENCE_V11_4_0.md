# RELEASE AND ACCEPTANCE EVIDENCE — v11.4.0
**Target Environment:** EAST-3 (`https://east-3.calltools.io`, Brave Profile 2)  
**Date:** 2026-11-13  
**Package:** `releases\v11.4.0\CT_Operations_Monitor_East3_v11.4.0.zip` (237,025 bytes)  
**SHA-256:** `7ec694bb8b098043e4f5d54c44fb04cfbed8a1ab9fd818221a56a2d3e61f7229`  
**EAST-2 Preservation:** `f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc` (100% UNTOUCHED)

---

## 1. Automated Test Summary
- **EAST-3 Suite (`CT_Operations_Monitor_East3\tests\suite.test.js`):**
  - Total Tests: **369**
  - Passed: **369**
  - Failed: **0**
  - Skipped: **0**
  - Duration: ~2.8s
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

## 2. Feature Verification: Live Filter Daily Reporting
- **State A (Live Today):** Real-time aggregation of today's continuous episodes in `America/New_York` operational boundary. Correctly computes Human Connection Rate and Agent Bridge Rate without conflating metrics.
- **State B (Last Successfully Observed Snapshot):** Persisted independently to `ct_east3_filter_daily_reports_v1`. Failsafes verified: corrupted, empty, or failed observations never overwrite valid snapshots.
- **State C (Historical Daily Reports):** Keyed by `dateKey` with up to 14 days of retention. Accessible via the diagnostics drawer.
- **UI Integration:**
  - Table column header `REPORT` added at #13 position (before `COPY`).
  - `Show Report` button on each inventory row opens the 25-point operational report in the diagnostics drawer.
  - `Copy Report` button writes the complete formatted report to the clipboard with verified feedback.
  - Date selector enables switching between historical dates.

---

## 3. Package and Runtime Parity
- **Source vs Distribution:** Verified byte-for-byte on all 8 packaged entries in `CT_Operations_Monitor_East3\src` vs `CT_Operations_Monitor_East3\dist\src`.
- **ZIP Verification:** Package rebuilt and verified via `scripts\package_east3_only.js`.

