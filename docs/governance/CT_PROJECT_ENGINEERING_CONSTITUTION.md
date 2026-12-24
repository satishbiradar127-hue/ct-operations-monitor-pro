# CT Operations Monitor Pro — EAST-3 Engineering Constitution

1. **Zero Fabrication / Honest Reporting:** Never synthesize baseline counts, sales counts, trend deltas, or `COMPLETE` status when data is missing, partial, or unauthorized. Surface `HISTORICAL_UNAVAILABLE`, `PARTIAL`, `DEGRADED`, or `UNAVAILABLE` honestly.
2. **Strict Read-Only CallTools Access:** Extension code must perform HTTP `GET` / `HEAD` requests only. Zero `POST`, `PUT`, `PATCH`, `DELETE`, form submissions, or dialer mutations.
3. **Strict Boundary Isolation:** `EAST-2` is frozen/untouched. `SHREE` is excluded (reserved for Phase 2).
4. **Workspace-First Discipline:** All Stage B code changes happen inside the isolated workspace `$iso`; production `CT_Operations_Monitor_East3` is updated only after explicit owner approval.
5. **Dual-Tree Parity:** Every edit in `src/` must synchronize to `dist/src/` via `scripts/sync_dist.js` and pass `scripts/verify_integrity.js` (`61/61`).
6. **Single Authoritative Ownership:** `IncidentRegistry` (schema v2) is the single alert/incident store; `CTGuardian` supervises runtime health and escalates to `IncidentRegistry` when bounded internal recovery (3 attempts / 10m) is exhausted.
7. **Token & Secret Hygiene:** Never read, log, commit, or transmit JWTs, cookies, Authorization headers, or credentials.
