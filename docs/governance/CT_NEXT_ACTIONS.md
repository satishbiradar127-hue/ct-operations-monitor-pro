# CT Operations Monitor Pro — Exact Next Actions

1. **Owner Review:** Review Stage B isolated candidate diff (`artifacts/stageB_20261224/iso_vs_east3_prod.patch`), test log (`stageB_test_results.txt`), and Evidence ZIP (`artifacts/CT_EAST3_STAGE_B_EVIDENCE_20261224.zip`).
2. **Authorize Production Deployment (Separate Step):** Approve copying verified `src/` and `dist/src/` (`content.js`, `intelligence.js`, `dashboard.js`) + updated `tests/*.test.js` from `$iso` into `CT_Operations_Monitor_East3` with timestamped pre-deployment backup.
3. **Live Browser Verification (Post-Deploy):** Reload extension `mmbceflgijbjeepkphiplhmclidhmhjn` in Chrome Profile 20, hard-refresh `east-3.calltools.io/manager/campaigns`, and verify Tab 6 (`CT Guardian` panel) and Tab 7 (`DID Reputation` card & zero fake Nov 17 baseline).
