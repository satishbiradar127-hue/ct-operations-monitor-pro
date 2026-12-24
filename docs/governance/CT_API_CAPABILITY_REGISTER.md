# CT Operations Monitor Pro — Verified EAST-3 API Capability Register

Live read-only inspection captured in Chrome Profile 20 on `https://east-3.calltools.io/` at `2026-12-24T17:24:07.580Z`:

| Endpoint | HTTP Status | Observed Count / Fields | Capabilities & Verified Limitations |
| :--- | :---: | :--- | :--- |
| `GET /api/agentstatuses/?page_size=200` | `200` | `count=167` (49 fields) | Authoritative per-agent `logged_in`, `ready`, `agent_status`, `web_phone_status`, `live_calls_count`. Confirms logged-out rows (`logged_in=false, web_phone_status=Registered`) are cleanly excluded from active logged-in workforce. |
| `GET /api/livephonecalls/?page_size=200` | `200` | `results=0` | Live active calls; cross-checked against `agentstatuses`. |
| `GET /api/callerids/?page_size=10` | `200` | `count=6680` (23 fields) | Exposes `negative_reputation`, `negative_reputation_detected_on`, `att_flagged_on`, `verizon_flagged_on`, `tmobile_flagged_on`, `ftc_complaints_on`, `true_spam_flagged_on`, `ice_hook_flagged_on`, `nomorobo_flagged_on`, `robo_killer_flagged_on`, `youmail_flagged_on`, `sti_verified`, `calls_today`, `calls_this_hour`. **Limitation:** Snapshot flag timestamps only; no multi-day historical score trend endpoint. |
| `GET /api/phonenumbers/?page_size=10` | `200` | `count=3756121` | Contact phone numbers (not outbound DID reputation). |
| `GET /api/tagperformance/` & `/api/tags/` & `/api/livefilters/` | `200` | Native tag stats | Used read-only by List Intelligence (validated in existing suite). |
