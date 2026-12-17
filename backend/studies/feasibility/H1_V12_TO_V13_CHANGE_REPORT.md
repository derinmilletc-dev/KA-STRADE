# H1 protocol: v12 → v13 change report (2026-12-17)

Status: v13 is **DRAFT / PREPARED, NOT LOCKED**. This step only prepared protocol documents. No code was written or changed, no test was written or run, no data was downloaded or read, and no COUNT, PERFORMANCE, backtest, simulation or optimization was run. C20 NO_EDGE unchanged. No production, live-gate or order code touched. v12 (LOCKED) and v1–v11 are kept unmodified in place; the v12 Markdown, JSON, SHA-256 side file, lock record, hash history and archive copies were not touched.

Files created (new): `H1_PROTOCOL_V13_DRAFT.md`, `h1_protocol_constants_v13_draft.json`, `H1_V12_TO_V13_CHANGE_REPORT.md`. No existing file was modified.

Change IDs use the prefix `V13-` so they cannot be mistaken for gates (G1…G8) or criteria (D1, F1…).

## 1. Every change, v12 item → v13 item

| ID | v12 item | v13 item |
|---|---|---|
| V13-A1 | §5.3 T10: "`NO_DATA → IDLE` at the next 5m close … including burst detection at that same close". §4: "any computation needing a missing 5m bar is `NO_DATA`". No statement on evaluability after T9 | §5.3 T10 row (clause added): the burst test at that close follows §4; while a missing 5m bar lies in the range `i−1450 … i` (the case at the first close after T9) the result is `NOT_EVALUABLE`, no event, symbol stays `IDLE`. §4 new bullet "Required range and missing bars": a missing bar blocks burst evaluation until it has left the 1,451-bar range; the first evaluable close is the first close whose whole range is present. T10 timing, no cooldown, T9 never resumed: unchanged |
| V13-A2 | §10.9 CD-15: "same as CD-12 for an event that ends `NO_DATA` (T9) at `t0`; the bars needed for the burst test at `t0 + 5 min` are complete" | §10.9 CD-15 rewritten: checks T10 at `t0 + 5 min`, no cooldown, `NOT_EVALUABLE` while the range is incomplete (symbol stays `IDLE`, no event), first evaluable close = first close with a complete range; does not require a same-close burst. CD-12, CD-13, CD-14, CD-16, CD-17 text unchanged |
| V13-B1 | §10.7 CT-2: changing open, high, low, close or volume of the bar opening at `t_c` changes nothing. CT-6: all bars with `open_time + duration > t_c` perturbed, nothing changes. "Same suite on the H1 decision path" | CT-2 and CT-6 each get an explicit exception on the H1 decision path with written expectations: (i) high/low/close/volume of the entry bar change nothing; (ii) an open change can change only G6 and G7 (and `F`, `D_s`, `D_t`, `reward`, `risk`); (iii) deleting the entry bar changes only that event's gate label to G1 `NO_DATA`, event, `entry_ms` and T7 cooldown unchanged. The "same suite" line gets "except as stated in CT-2 and CT-6" |
| V13-B2 | §5.4: `ref_e = open_e`, fill `F` (no statement about other fields). §10.2 P1: "never read, not even its open" for bars with `open_time + duration > t_c`; "rule identical for the H1 decision path" | §5.4 new bullet "Entry-bar exception (v13, the only one)": `open_e` is read only for `F` (hence G6, G7); high, low, close, volume never used for the entry decision, event stream or G1–G8; presence checked at G1. §10.2 P1: the H1-path bullet carries the same exception. Fill formula and thresholds unchanged |
| V13-C1 | §14.9, §14.13, §15.2, §10.9/§10.10 headers, §11.2: CT, INV-B, FT, EV, CD-1…17 and ME-1…8 all "before the first COUNT" (§11.2: "COUNT or PERFORMANCE") | Before the first COUNT: CT-1…9, FT-1…6, EV-1…4, CD-1…17 (COUNT-phase parts) and the entry-slot (G1) part of ME-7. Before the first PERFORMANCE: ME-1…6, ME-8, the exit and INV-X1 parts of ME-7, INV-B1…5, the control-eligibility parts of CD-5 and CD-7, CD-8, CD-9. Phase notes added to CD-5, CD-7, CD-8, CD-9, ME-7 and the §10.9, §10.10 headers; §11.2 text; §14.9, §14.13, §15.2 rewritten. No test deleted. §9 (COUNT has no exit/P&L logic) unchanged |
| V13-D1 | §4.1: "A symbol without a known `first_bar_ms` is excluded from that window and the exclusion is counted" (contradicted §5.3 and G3) | §4.1: the symbol is not removed from the event stream; its `TRIGGERED` events are rejected `HISTORY_UNKNOWN` at G3 (when they passed G1 and G2); never in `A-pop` or candidates, so not in `n(A-pop)` or D1/V1/F1; `HISTORY_UNKNOWN` counts and symbol-level information (symbols with unknown status, their event counts) reported separately |
| V13-E1 | §13: D2 "Distinct event days", V2 "Event days", F2 "Days with candidates"; §9: "distinct event days" | §13 D2, V2, F2: "Distinct UTC days with ≥ 1 candidate trade" (thresholds 120, 250, 100 unchanged); day-definition paragraph added at the start of §13; §9 COUNT list updated; days with only rejected `TRIGGERED` events do not count; `TRIGGERED` days reported separately, never a substitute |
| V13-F1 | not named | §5.3 new bullet "Window end": still `PENDING` at the end of the decision window → reported `UNRESOLVED_AT_WINDOW_END`; never `TRIGGERED`, candidate or trade; not carried into or continued in another window |
| V13-G1 | §2 warm-up: "VAL may read the embargo days" | §2: VAL reading starts 2024-03-31; no DEV data carried back into VAL; first evaluable VAL close = first close with the whole §4 range present, counted from the VAL read start |
| V13-H1 | §4: "Wilder ATR(14) … warm-up 100 bars" | §4 new bullet "ATR over contiguous runs": recursion from the start of the contiguous run of present bars; a missing bar ends the run; the next run starts a new recursion and the 100-bar warm-up applies again; COUNT and PERFORMANCE use the same definition |
| V13-I1 | not defined | §5.3 new bullet "Event day": UTC calendar date of `entry_ms` (00:00:00 UTC belongs to the new day); §11 bootstrap bullet refers to it; used for D2, V2, F2 |
| V13-J1 | v12 names and texts | header, §0 (rewritten), companion files, §5.3 order-of-evaluation label ("fixed in v12, unchanged in v13"), §15.1 file names |
| JSON | v12 constants | `protocol_id`, `lock_files`, `state_transitions.T10` changed; added: `supersedes_for_drafting`, `burst_evaluability`, `atr_recursion`, `closed_bar_rule.entry_bar_exception`, `test_required_before`, `btc_regime.invariants_required_before`, `tests_exit_missing_bars_required_before`, `listing_age.unknown_first_bar`, `sample_criteria_day_definition`, `window_end_pending`, `val_warmup`, `event_day`, `open_items_v13`. Nothing removed |

Section comparison v12 vs v13 (done with a line diff): §1, §3, §5.1, §5.2, §5.5, §6, §7, §8 (incl. §8.1, §8.2), §10.1, §10.3–§10.6, §10.8, §11.1, §12 are text-identical. Changed: header, §0, §2 (one bullet), §4, §4.1 (one bullet), §5.3, §5.4, §9, §10.2 (one bullet), §10.7 (CT-2, CT-6, one line), §10.9 (header, CD-5, CD-7, CD-8, CD-9, CD-15), §10.10 (header, ME-7), §11 (bootstrap bullet), §11.2 (one line), §13 (paragraph, D2, V2, F2), §14 (items 9, 13), §15 (items 1, 2). 27 line-level changes after §1 in total, each listed above.

## 2. Numeric constants: v12 vs v13

All 37 numeric leaves of the v12 JSON are present in v13 with identical values (**0 changed**). Booleans: 0 changed. String leaves changed: `protocol_id`, `lock_files[0]`, `lock_files[1]`, `state_transitions.T10` (text clause). No leaf removed.

New numeric leaves in v13 (restatements of existing values, not new constants): `atr_recursion.warmup_bars_reapplied_to_each_run` = 100 (= `atr_warmup_bars`), and `sample_criteria_day_definition.thresholds` D2 = 120, V2 = 250, F2 = 100 (= the §13 table values). Derived, not new: the 1,451-bar required range (= 1,450 + 1, from the existing §4 windows).

| JSON leaf | v12 | v13 | |
|---|---|---|---|
| `/atr_period` | 14 | 14 | same |
| `/atr_warmup_bars` | 100 | 100 | same |
| `/burst_window_bars` | 6 | 6 | same |
| `/burst_move_atr` | 3.0 | 3.0 | same |
| `/burst_volume_multiple` | 3.0 | 3.0 | same |
| `/volume_baseline_windows` | 1440 | 1440 | same |
| `/volume_window_sum_bars` | 6 | 6 | same |
| `/burst_close_location_min` | 0.7 | 0.7 | same |
| `/trigger_wait_bars_max` | 6 | 6 | same |
| `/max_retrace_before_entry` | 0.4 | 0.4 | same |
| `/stop_min_atr` | 0.6 | 0.6 | same |
| `/stop_max_atr` | 2.0 | 2.0 | same |
| `/min_net_reward_over_risk` | 1.2 | 1.2 | same |
| `/max_hold_minutes` | 60 | 60 | same |
| `/min_quote_volume_24h_usdt` | 10000000 | 10000000 | same |
| `/volume_24h_bars` | 288 | 288 | same |
| `/min_listing_days` | 30 | 30 | same |
| `/funding/supported_intervals_h[0]` | 1 | 1 | same |
| `/funding/supported_intervals_h[1]` | 2 | 2 | same |
| `/funding/supported_intervals_h[2]` | 4 | 4 | same |
| `/funding/supported_intervals_h[3]` | 8 | 8 | same |
| `/funding/unknown_ratio_rule/threshold` | 0.1 | 0.1 | same |
| `/taker_bps` | 5.0 | 5.0 | same |
| `/slippage_bps` | 2.0 | 2.0 | same |
| `/stop_slippage_multiple` | 1.5 | 1.5 | same |
| `/notional_usdt` | 250 | 250 | same |
| `/spread_sensitivity_bp` | 4.0 | 4.0 | same |
| `/controls/seed` | 21 | 21 | same |
| `/embargo_days_min` | 2 | 2 | same |
| `/bootstrap/B` | 10000 | 10000 | same |
| `/bootstrap/ci` | 0.95 | 0.95 | same |
| `/bootstrap/seed` | 21 | 21 | same |
| `/listing_age/min_days` | 30 | 30 | same |
| `/tick_lot_min_notional/stress_sensitivities/M1_MINNOTIONAL_5` | 5 | 5 | same |
| `/tick_lot_min_notional/stress_sensitivities/M2_MINNOTIONAL_100` | 100 | 100 | same |
| `/F7_R/min_pairs` | 2400 | 2400 | same |
| `/F7_R/min_days` | 80 | 80 | same |

## 3. Markdown–JSON consistency check

43 automatic checks, all passed (script run on the final files): constants (ATR, burst, volume windows, close location, trigger, retrace, stop/target, net R/R, hold, cooldown, 24h volume, listing age, costs, funding 10% and reasons, INV-F1…5, bootstrap, spread gate and `A_spread`, embargo, F7-R, fold dates), T1…T10, event states, gate order, the four-step order of evaluation, canonical cooldown window, and every v13 addition (T10 clause, burst evaluability, ATR runs, entry-bar exception, D2/V2/F2 definition, unknown history, window end, VAL read start, event day, test stages, lock file names, open items). Every protocol test ID (CT-1…9, FT-1…6, EV-1…4, CD-1…17, ME-1…8, INV-B1…5) is assigned to a stage in the JSON; none deleted.

## 4. v12 LOCKED files unchanged

Verified by SHA-256 against the lock record and by `git status` (no modified or deleted tracked file; only the three new files). Results are in the delivery message.

## 5. Not done
LOCK, hash of v13, code or test changes, test runs, download, data read, COUNT, PERFORMANCE, backtest, simulation, optimization, production/live/order code.

## 6. Existing COUNT code and tests (not touched)
The COUNT module and its 77 synthetic tests were written for v12. They were not changed or run in this step. Where they and v13 may differ, to be reviewed only after you approve it: (a) ATR: the code seeds the first ATR value after 14 bars of a run and defines no 100-bar warm-up; this has no effect on any output because a burst needs 1,451 contiguous bars; (b) the CT-2 test covers (i) and (ii) of V13-B1; a test for (iii) (deleted entry bar → only the G1 label) is not named as such; (c) there is no test named ME-7 for the G1 entry-slot part; (d) the code counts `UNRESOLVED_AT_WINDOW_END` events in the burst count (see O3).

## 7. Derived wording (consequences of existing rules, not new rules)
The following sentences in v13 are derived from v12 rules and are listed so you can reject any of them:
- T10 row: "(this is the case at the first close after T9)": the missing bar `m` is always inside the range of the next close.
- CD-15: "stays `NOT_EVALUABLE` at every later close whose range contains `m`".
- §4.1: "when they passed G1 and G2": the first failed gate names the rejection (§9).
- For information only (not in the protocol text): with no other missing bar, the first evaluable close after a missing bar `m` is the close of bar `m + 1,451`, i.e. 1,451 × 5 min = 7,255 min (5 days 55 min) after the close of `m`; the first evaluable VAL close with no missing bar is 2024-04-05 00:55 UTC (2024-03-31 00:00 + 7,255 min).

## 8. Items not decided (stated, not resolved)

| # | Item | Why open | Effect (if known) |
|---|---|---|---|
| O1 | ATR seed and first true range of a run | Your decision fixes the run start and re-applies the warm-up, not how the first ATR value is seeded or the true range of the first bar | none on outputs after ≥ 1,445 contiguous bars (seed influence ≈ 1e-47); a restart at only 100 bars would differ by about 6e-4 relative |
| O2 | VAL "from the VAL start" | Decision A.G says the first evaluable VAL close is when the history is complete "from the VAL start"; the read start is 2024-03-31 and the decision start 2024-04-02. v13 uses the read start (G1 text: "counted from the VAL read start") | counting from 2024-04-02 would shift the first evaluable VAL close by 2 days |
| O3 | Is `UNRESOLVED_AT_WINDOW_END` part of the burst count? | not stated in the decision | burst count only; no candidate effect |
| O4 | EV-1 and EV-2 stay before the first COUNT, but they test a synthetic PERFORMANCE re-derivation of identities | kept as decided; whether that comparator counts as PERFORMANCE logic is not said | none on COUNT results |
| O5 | CD-5, CD-7, ME-7 split | The sentence-level split into COUNT and PERFORMANCE parts is my drafting of decision C | wording only |
| O6 | Entry-bar exception covers the H1 decision path only | The fill reference of control minutes (§10.1, §10.2 item 6 gates at `t_c`) is not addressed by the decision | none on COUNT; relevant for controls |
| O7 | Content of "symbol-level exclusion information" (D1) | not defined in the decision; v13: symbols with unknown status and their `TRIGGERED` event counts | reporting only |

No numeric constant, threshold or filter was changed or added to close any of these.
