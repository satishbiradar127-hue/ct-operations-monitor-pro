# CT Operations Monitor Pro — Deployment & Rollback History

- **Current Production Baseline (Untouched):** `CT_Operations_Monitor_East3` (`src/content.js` SHA `700F1B5F...`, `src/intelligence.js` SHA `70993A99...`, `src/dashboard.js` SHA `FB378E67...`).
- **Pre-Stage B Snapshot:** `backups/pre_stageB_git_snapshot_20261224_1221` (contains full `git status`, unstaged/staged diffs, `east3_pre_stageB_hashes.txt`, and `east2` baseline proof).
- **Stage B Isolated Candidate (`NOT DEPLOYED`):** `CT_OPERATIONS_DUAL_DIALER_RELEASE/CT_Operations_Monitor_East3_ISO_MASTER_B_20261224_1221`.
  - Changed runtime modules: `src/content.js` (+ `dist/src/content.js`), `src/intelligence.js` (+ `dist/src/intelligence.js`), `src/dashboard.js` (+ `dist/src/dashboard.js`).
  - Changed test modules: `tests/lft_master_acceptance.test.js`, `tests/auth_401_cascade_protection.test.js`, `tests/master_p0_closure.test.js`, `tests/list_intelligence_master.test.js`.
  - Legacy backups archived inside `$iso/backups/legacy_src_backups_20261224`.
- **Rollback Plan (Post-Approval):** Preserve pre-deployment snapshot of `CT_Operations_Monitor_East3`; restoring those 3 `src/` + `dist/src/` files and reloading extension `mmbceflgijbjeepkphiplhmclidhmhjn` reverts atomically.
