# CT Operations Monitor Pro — Architecture & Data Flow

1. **Content Script Acquisition Layer (`src/content.js`):**
   - Owns all Chrome-origin authenticated `GET` requests via `window.CT.readOnlyRequest` -> `readOnlyJsonGet()`, rate coordinator (`CALLS_MIN_GAP_MS = 4500`), 401 auth recovery observer, pagination cursor persistence, and `window.CT.queryDidReputationReadOnly` (`/api/callerids/`, 120s cache).
   - `src/dashboard.js` contains zero direct `fetch()` calls; it triggers read-only content-script bridges and listens for storage/event updates.
2. **Intelligence & Supervision Layer (`src/intelligence.js`):**
   - Pure calculation & ledger management (`CTDataIntelligenceEngine`, `RoomIntelligence`, `ListIntelligence`, `IncidentRegistry`, `CTGuardian`).
   - `ensureHistoricalMisBaseline()` no longer injects synthetic `2026-11-17` data; `getSalesIntelligenceSummary()` scans only real persisted prior-day entries or reports `HISTORICAL_UNAVAILABLE`.
   - `CTGuardian` evaluates runtime invariants across 6 subsystems and writes bounded recovery audit records to `ct_east3_guardian_audit_v1`.
3. **UI Presentation Layer (`src/dashboard.js`, `src/dashboard.css`):**
   - Uses `setInlineStyleSafe()` for style updates so both Chrome DOM and minimal mock objects operate without `TypeError`.
   - Tab 6 (`feed-health`) renders `#ct-guardian-panel`; Tab 7 (`mis-reports`) renders `#ct-did-reputation-mis-card`.
