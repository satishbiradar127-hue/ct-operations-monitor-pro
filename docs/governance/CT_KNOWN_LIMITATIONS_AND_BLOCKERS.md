# CT Operations Monitor Pro — Known Limitations & Blockers

1. **DID Reputation Historical Score Trend Unavailable:** CallTools `GET /api/callerids/` (`count=6680`) provides boolean `negative_reputation`, carrier flag timestamps (`att_flagged_on`, `verizon_flagged_on`, `tmobile_flagged_on`, `ftc_complaints_on`, etc.), and `sti_verified`, but exposes no multi-day historical score trend API. UI discloses this limitation explicitly.
2. **Stage B Production Deployment Held (Intentional Gate):** Per Stage B Section I, candidate changes live in `$iso` and have NOT been deployed into `CT_Operations_Monitor_East3` or reloaded in Chrome Profile 20 pending explicit owner approval.
3. **Prior-Day Historical Sales / MIS Metrics:** When local ledger storage has no prior working day recorded, MIS DoD deltas and Sales History report `HISTORICAL_UNAVAILABLE` / `0` rather than injecting legacy Nov 17 numbers.
