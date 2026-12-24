# CT Operations Monitor Pro — Deployment & Rollback History

- **Stage B Production Release Deployed:** 2026-12-24T18:17:03.690Z
- **Git Branch:** `feat/v11-4-0-lfi-daily-reporting-production`
  - Docs/Evidence Commits: `a69fadc3094b436c396d85ec6e213e61d7cef274`, `60c4e907d7e1a7accbb3fd126ffe76c9449255d9`
  - Implementation Commit: `204b75975f96a366bb98c6c953a623490a73bdf5`
  - Reports Cache Fix Commit: `dda742e02d50417dabb96d73d5230ccbcd5a27cf`
- **Verified Production Runtime Hashes (`CT_Operations_Monitor_East3`):**
  - `src/content.js` & `dist/src/content.js`: `7306171375B58F67D797C543DAF7E0EE58CA2111A5E809B87DEF306E2F27E44D` (451362 B)
  - `src/intelligence.js` & `dist/src/intelligence.js`: `663803FAF18C56E89B768D60F8355BD22B88CE8423B8102D137057E41CA11E91` (899971 B)
  - `src/dashboard.js` & `dist/src/dashboard.js`: `515225192179F9DA4D23A64154DFD2305F0E8A85071FE8EF1CA72A50646CA437` (1827606 B)
- **Verified Rollback Backup:** `backups/pre_final_east3_release_20261224_125803` (240 files, 0 SHA-256 mismatches).
  - Rollback Procedure: Copy backed-up `src/*`, `dist/src/*`, `tests/*` back to `CT_Operations_Monitor_East3` and reload extension `mmbceflgijbjeepkphiplhmclidhmhjn`.
