# H1 protocol: v12 → v13 change report (2026-12-17, revision 2)

Status: v13 is **DRAFT / PREPARED, NOT LOCKED**. This step only prepared protocol documents. No code was written or changed, no test was written or run, no data was downloaded or read, and no COUNT, PERFORMANCE, backtest, simulation or optimization was run. C20 NO_EDGE unchanged. No production, live-gate or order code touched. v12 (LOCKED) and v1–v11 are kept unmodified in place; the v12 Markdown, JSON, SHA-256 side file, lock record, hash history and archive copies were not touched.

Revision 2 (same day) revises the v13 files in place after the owner's review (O1–O7); v13 was never locked or hashed. Files of v13: `H1_PROTOCOL_V13_DRAFT.md`, `h1_protocol_constants_v13_draft.json`, `H1_V12_TO_V13_CHANGE_REPORT.md`. No existing file was modified.

Change IDs use the prefix `V13-` so they cannot be mistaken for gates (G1…G8) or criteria (D1, F1…).

## 0. Revision 2: how O1–O7 were handled

| Item | Done in v13 rev 2 | Where |
|---|---|---|
| O1 ATR | Deterministic definition added exactly as decided: first-bar `TR = High − Low`; first ATR = mean of first 14 valid TR; Wilder recursion; not usable before 100 completed bars in the run; a missing bar starts a new run and the 100-bar warm-up again; one calculation for COUNT and PERFORMANCE. No threshold or strategy rule changed | §4, JSON `atr_recursion` |
| O2 VAL | Read window and decision window separated: read start 2024-03-31; 2024-03-31/04-01 only warm-up/embargo data; decision window from 2024-04-02; no DEV data in VAL warm-up; first evaluable close = first close with the whole 1,451-bar range present counted from 2024-03-31 (no missing bar: 2024-04-05 00:55 UTC, arithmetic checked) | §2, JSON `val_warmup` |
| O3 Window end | Included in the burst detection count; `UNRESOLVED_AT_WINDOW_END` is a separate report counter; bursts, `TRIGGERED` and unresolved reported separately; never `TRIGGERED`, candidate or trade; not carried over | §5.3, §9, JSON `window_end_pending` |
| O4 EV-1/EV-2 | Kept before the first COUNT; scope paragraph added: synthetic identities and deterministic re-derivation only; no market data, P&L, exit, spread statistic, PERFORMANCE result or comparison. **Check against the existing EV text:** EV-1 (identity lists equal), EV-2 (mutated list → `INVALID_RUN`), EV-3 (no spread statistic in COUNT output), EV-4 (invalid spread → `NO_SPREAD`) contain none of the forbidden content. One wording point: EV-1/EV-2 say "a synthetic PERFORMANCE" re-derives the list; I read it as the identity re-derivation step only. I found no content conflict, so I did not stop; the wording needs your confirmation (OPEN-O4) | §10.8, JSON `ev_1_ev_2_scope` |
| O5 Stages | New §10.11 with a COUNT list (35 IDs) and a PERFORMANCE list (17 IDs); each ID exactly one stage; CD-5, CD-7, ME-7 split into a/b sub-IDs (a = COUNT, b = PERFORMANCE); CD-8, CD-9, ME-1…6, ME-8, INV-B1…5 PERFORMANCE; 35 + 17 = 52 = 49 v12 IDs + 3 splits; no ID deleted. The a/b names are my drafting (OPEN-R2) | §10.7–§10.11, §14.13, §15.2, JSON `test_required_before` |
| O6 Controls | Exception stated as H1-path-only, not extended to RANDOM, RANDOM_SAMEDIR, REVERSE, NAIVE_FADE. From the existing text: controls use the §8 model (§10.1); `F' = open × …` (§10.3) without naming the bar; the closed-bar rule forbids reading the bar at `t_c` including its open (§10.2 P1); REVERSE shares the H1 entry minute and `h_in`; NAIVE_FADE "fades at the close of burst bar `i`". **The text does not determine** which open `F'` uses, whether the bar at `t_c` may be read for `F'` and the item 6 `NET_RR` gate, REVERSE's reference price, or NAIVE_FADE's entry price and bar. Left as **NEEDS OWNER DECISION**; options (1) extend the exception, (2) use the close of the last completed 1m bar, (3) separate decision and fill. No price rule invented; COUNT unaffected | §10.2, JSON `control_entry_price` |
| O7 HISTORY_UNKNOWN | Auditable table per window and symbol: symbol, `first_bar_ms` KNOWN/UNKNOWN, `TRIGGERED` events, G3 `HISTORY_UNKNOWN` rejections, candidates; totals equal window counts; no inclusion or exclusion rule | §4.1, JSON `history_unknown_report` |

## 0.1 Still open after revision 2
1. **OPEN-O6 (NEEDS OWNER DECISION):** control entry price and entry-minute data (options above).
2. **OPEN-O4 (confirm):** the words "a synthetic PERFORMANCE" in EV-1/EV-2 read as identity re-derivation only.
3. **OPEN-R2 (confirm):** the a/b sub-IDs of CD-5, CD-7, ME-7.
Everything else asked in O1–O7 is resolved as decided.

## 0.2 Existing code and tests (not touched, not run)
Where the COUNT code (written for v12) and the revision-2 text may differ, for review only after you approve: (a) ATR: code defines the first ATR after 14 bars and has no 100-bar rule; no output effect, because a burst needs 1,451 contiguous bars; (b) the unresolved count is already included in the burst count in code, now matching O3; (c) the HISTORY_UNKNOWN table of O7 (per window and symbol with TRIGGERED, G3 and candidate counts) is not an existing report table in that exact form; (d) test names CD-5a/b, CD-7a/b, ME-7a/b do not exist yet; (e) a test for the deleted entry bar (V13-B1 iii) is not named as such.

## 1. Revision 1: every change, v12 item → v13 item (still valid unless revision 2 below replaces it)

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
LOCK, hash of v13, code or test changes, test runs, download, data read, COUNT, PERFORMANCE, backtest, simulation, optimization, production/live/order code. v12 LOCKED files, hash records, lock record, archive and v1–v11 untouched; C20 untouched.
