# H1 protocol: v2 → v3 change report (2026-12-16)

Status: v3 is **PREPARED, not locked**. No hash, no download, no COUNT/PERFORMANCE, no simulation. v2 (`H1_POST_BURST_FADE_PROTOCOL_V2_DRAFT.md`) and v1 (archive) are kept as they were. Full text: `H1_POST_BURST_FADE_PROTOCOL_V3_DRAFT.md` §0 and the sections named below.

| # | Item | v2 | v3 | Section |
|---|---|---|---|---|
| 1 | Future information in RANDOM | Excluded minutes within 90 min before any burst of the day (looked ahead) | A control minute is eligible only from data ≤ that minute: state machine `IDLE`, no burst detected in the previous 90 min, not inside an earlier H1 position or control, gates at that minute. Later bursts are never consulted. | §10.2 |
| 2 | Control spread | Not stated | Controls pay their own spread at their own entry/exit minutes (DEV measured by the §7 rule; VAL/FINAL `A_spread`). REVERSE shares the H1 entry minute. Effect on the test stated (harder for H1). | §10.4 |
| 3 | Listing age | Source undefined | First 1m bar of the earliest archive kline file; no exchangeInfo; unknown → reject; limits (late archive start, re-listing under one name) stated | §4.1 |
| 4 | FINAL folds | "5 monthly" and "equal-length" both | One method: equal-length whole-day folds, 2-day embargo, exact dates for DEV, VAL, FINAL; F8 wording follows | §11.1, §13.3 |
| 5 | Spread in NET_RR | `h_in` used for the exit leg without a reason | `h_plan` = entry spread, a planning estimate (not conservative, never charged); P&L uses realized `h_out`; diagnostic reports the difference | §5.4 |
| 6 | Tick / lot / min notional | Missing | C20 Addendum 1 primary policy applied unchanged (none of the three); stress scenarios not added; limits recorded as unquantified | §8.1 |
| 7 | Change tables | — | This report and v3 §0.1–§0.2 | §0 |

Also in v3 (needed by the items above, no value change): BTCUSDT 1m klines listed as data for the descriptive regime split and the regime defined as the sign of BTC's 24-hour return at the entry minute (§3, F8); the earliest monthly kline file of each symbol listed as data for listing age (§3).

**Unchanged (checked):** date windows, symbol lists (`h1_symbol_lists_draft.json` untouched), burst/trigger/stop/target/hold thresholds, volume multiple, costs, `A_spread` formula, D/V/F decision thresholds and result names, bootstrap settings, fold counts (3/3/5), sensitivities, funding rules, stage structure.

**Decisions left to you:** (a) add H1 versions of C20's tick and minimum-notional stress scenarios, or not; (b) what to do if DEV COUNT shows more than 10% unknown-funding-calendar rejections.
