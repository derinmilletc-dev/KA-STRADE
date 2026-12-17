# H1 v13: revision 2 → revision 3 change report (2026-12-17)

Status: **PREPARED. NOT LOCKED.** Documentation only. No code, test, data, COUNT, PERFORMANCE, backtest, simulation, hash or LOCK. v12 LOCKED and the v13 revision 2 files are unchanged; revision 3 is in separate files:
`H1_PROTOCOL_V13_REV3_DRAFT.md`, `h1_protocol_constants_v13_rev3_draft.json`, this report, `H1_V13_REV3_SUMMARY.md`.

## 1. How each approved decision was applied

| Decision | Applied as | Where (rev 3 protocol) |
|---|---|---|
| OPEN-O4 (EV-1, EV-2) | EV-1: "the identity re-derivation step of PERFORMANCE (§7, §9), run on the same synthetic bars; only this step is run, no other part of PERFORMANCE". EV-2: "in the re-derived list". The scope sentence about "A synthetic PERFORMANCE" removed; every other scope restriction kept (identities only; no market data, P&L, exit, spread statistic, PERFORMANCE result or comparison) | §10.8 |
| OPEN-R2 (test IDs) | All a/b sub-IDs kept; all 52 IDs and stages unchanged; CD-5b now says the original v12 CD-5 rule is tested for a specific control minute `t_c`; full mapping in section 2 below | §10.9, §10.11 |
| OPEN-O6, RANDOM and RANDOM_SAMEDIR (C) | Eligibility first, from bp and `h_in'` only (NET_RR written per unit of price; the ratio does not depend on `F'`); `F'` = open of the 1m bar beginning at `t_c`, read only after eligibility; `F'` affects execution and P&L only; P1 unchanged; missing `t_c` bar → selected pair dropped, counted as `CONTROL_ENTRY_BAR_MISSING`, nothing substituted (C1) | §10.2 (item 6 pointer, "Control entry reference and eligibility"), §10.3, CT-2 clarification |
| OPEN-O6, REVERSE | Same `open_e` as the matched H1 trade; same entry minute and `h_in`; levels from its own `F'` with the §10.3 bp rule, written out | §10.5 |
| OPEN-O6, NAIVE_FADE (N1) | Reference `close_i`; E-based §5.4 stop and target kept; same-planned-risk statement stated not to apply; diagnostic-only role kept | §10.5 (NAIVE_FADE bullet, Fairness bullet) |

Other edits for consistency (no content change): §0.1 rows V13-L1…L6 added; row V13-K6 now says "left open in revision 2; decided in revision 3"; §0.2 row names EV-3, EV-4 as identical and mentions the EV-1/EV-2 wording; §0.3 replaced by the one remaining question; header and companion-file line; §10.3 pair-drop sentence and the "Pairs can be dropped only for…" sentence; §10.11 title note.

## 2. Test mapping (v12 item → v13 rev 3 test → stage)

Totals: 49 v12 IDs → 52 v13 IDs (3 splits); COUNT 35 + PERFORMANCE 17 = 52; no overlap; no ID deleted.

| v12 ID / clause | rev 3 ID | Stage |
|---|---|---|
| CT-1 … CT-9 (9) | same IDs | COUNT |
| FT-1 … FT-6 (6) | same IDs | COUNT |
| EV-1 … EV-4 (4) | same IDs (EV-1, EV-2 wording refined) | COUNT |
| CD-1, CD-2, CD-3, CD-4 | same IDs | COUNT |
| CD-5: pencere / reddedilmiş-açılmış bağımsızlığı / gelecek olay okunmaz (window function, rejected-or-opened independence, future event not consulted) | CD-5a | COUNT |
| CD-5: the rule applied to a specific control minute `t_c` | CD-5b | PERFORMANCE |
| CD-6 | same ID | COUNT |
| CD-7: boundaries E−1, E, E+1, E+59, E+60 min | CD-7a | COUNT |
| CD-7: events with `entry_ms > t_c` do not change eligibility | CD-7a | COUNT |
| CD-7: same result whether the event was rejected or opened | CD-7a | COUNT |
| CD-7: RANDOM and RANDOM_SAMEDIR receive identical `t_c` | CD-7b | PERFORMANCE |
| CD-8 | same ID | PERFORMANCE |
| CD-9 | same ID | PERFORMANCE |
| CD-10 … CD-17 (8) | same IDs | COUNT |
| ME-1 … ME-6 (6) | same IDs | PERFORMANCE |
| ME-7: candidate with missing entry slot rejected at G1, never executed | ME-7a | COUNT |
| ME-7: only slot `e` present, exit at `c_e` after 1 minute, flagged, no invented price | ME-7b | PERFORMANCE |
| ME-7: executed trade with slot `e` missing → `INVALID_RUN` (INV-X1) | ME-7b | PERFORMANCE |
| ME-8 | same ID | PERFORMANCE |
| INV-B1 … INV-B5 (5) | same IDs | PERFORMANCE |

Traceability: old reports and the v12 LOCKED text cite "CD-5", "CD-7", "ME-7"; the new IDs keep those names as prefixes and no old ID was reused for another meaning. "CD-5 passed" means 5a and 5b both passed (5a at its COUNT stage, 5b at its PERFORMANCE stage); the same for CD-7 and ME-7.

## 3. Still open

OPEN-R3-1: whether the `t_c` of a dropped RANDOM/RANDOM_SAMEDIR pair (missing 1m bar) still blocks later placements under §10.2 item 5. Item 5 defines a placement as a pair "given a `t_c`"; the approved decisions are silent. Not changed; owner question.

Notes for later (not changed, not decided): the existing COUNT code was written for v12 and does not compute controls, so decision C does not affect it; the earlier ATR and test-name alignment notes of revision 2 still stand.

## 4. Not done
No LOCK, no v13 hash, no code or test change or run, no data download or read, no COUNT, PERFORMANCE, backtest or simulation, no production or live area, no change to thresholds, costs, dates, symbols, funding rules or decision criteria.
