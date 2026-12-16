# H1 protocol: v10 → v11 change report (2026-12-16)

Status: v11 is **DRAFT / PREPARED, NOT LOCKED**. No hash, LOCK, download, data read, test, COUNT, PERFORMANCE, backtest, simulation or optimization was run. C20 NO_EDGE unchanged. No production, live-gate or order code touched. v10 and all older files are kept unmodified in place (`git diff` against the committed state: no change).

Files created: `H1_PROTOCOL_V11_DRAFT.md`, `h1_protocol_constants_v11_draft.json`, `H1_V10_TO_V11_CHANGE_REPORT.md`.

## 1. Correction 1: `NO_DATA` state (§5.3)

| Item | v10 | v11 |
|---|---|---|
| State list | no `NO_DATA` | `IDLE, PENDING, TRIGGERED, CANCELLED, EXPIRED, LATE, NO_DATA, COOLDOWN` |
| Transition table | T6 only for `CANCELLED / EXPIRED / LATE`; missing bar in `PENDING` only in a prose paragraph | **T9** `PENDING → NO_DATA` at the nominal close of the first missing 5m bar `i+k` (1 ≤ k ≤ 6) while `PENDING`; the event ends and is never resumed. **T10** `NO_DATA → IDLE` at the next 5m bar close, same timing wording as T6 |
| Cooldown | prose: no cooldown | `NO_DATA` never produces `TRIGGERED`, never starts a cooldown, never reaches the gates |
| Evaluation order | "A symbol in PENDING or COOLDOWN detects nothing" | "PENDING, COOLDOWN or NO_DATA detects nothing"; T6 and T10 share one timing rule |
| Burst not evaluable at IDLE | stays IDLE | unchanged, stated; a missing bar after the trigger bar changes nothing |
| Counts and names | one `NO_DATA` word for two things | state `NO_DATA` (detection) kept apart from gate label G1 `NO_DATA`; COUNT reports pending events ended by `NO_DATA` separately |
Where: §5.3 (states, table, paragraph, evaluation order, cooldown bullet), §9 (gate text and COUNT list), §10.9 (CD-10, CD-11), JSON `event_states`, `state_transitions` T9/T10, `cooldown_not_started_by`, `no_data_state`, `evaluation_order_at_5m_close`.

## 2. Correction 2: exit with missing 1m bars (§8)

Slot `j` (`e … e+59`) is present if a complete 1m bar exists for it. The entry slot `e` is always present for an executed trade (entry-time rule, G1). `j*` = last present slot `≤ e+59`; it always exists.

| Case | Rule |
|---|---|
| `e+59` present | normal time exit at `c_{e+59}`, time `entry_ms + 60 min` (unchanged) |
| `e+59` missing (alone or with more missing slots up to the end of the 60 min), no stop/target touch on present slots | time exit at `c_{j*}`, exit time `open_time_{j*} + 60 s`; same cost formula; `h_out` measured at that exit time; flag `TIME_EXIT_EARLY`; lag recorded |
| Window ends first | same rule with the window end replacing `e+59` |
| Stop/target and missing slots | tested on present slots only; a missing slot gives no touch, no gap fill and no price; a touch visible only inside a missing slot is **not detected** (stated data limitation, not corrected); the next present slot follows the existing gap rule (stop) or target rule |
| Never used | bars after slot `e+59` or after the window end; prices of missing slots; interpolated prices |
| Funding, cooldown, control intervals | unaffected (clock rules; the funding gate already checked the full nominal window) |
| Invalid behaviour | INV-X1: an executed trade without a present entry slot is `INVALID_RUN`. No `INVALID_DATA` exit is defined: the rule always returns a real observed price, and removing a trade after entry would be selection on data after the entry |
| Tolerance | none added (a missing-share threshold would be a new numeric rule); counts, early-exit flags, lags and a descriptive mean net R are reported instead |
| Scope | H1, RANDOM, RANDOM_SAMEDIR, REVERSE and NAIVE_FADE use the same exit model (§10.1) |

Reason for choosing `j*`: it is the only real price inside the position's life. A later bar is a price after the nominal end (possibly past a funding settlement or the window end), and an interpolated price would be invented.
Where: §8 (three v10 bullets replaced by five: time exit, window end, missing-slot rules 1–8), §10.10 (ME-1…ME-8), §14 rule 13, §15, JSON `time_exit`, `exit_rules.time_exit_reference`, `exit_rules.missing_bar_rules`, `tests_exit_missing_bars`.

## 3. New tests (defined only, not run)
CD-10 (`NO_DATA` transition, not resumed, no cooldown, T10 timing, no gates), CD-11 (stream independence; a missing bar after the trigger changes nothing), ME-1 to ME-8 (e+59 present, e+59 missing, missing tail, middle gap with gap fill and target, priority unaffected, window end, only entry slot present and INV-X1, same rule for all positions and no read after `e+59`).

## 4. Everything that differs (complete)
Markdown: title, status, companion names, header sentence; §0; §5.3 (state list, table rows T9 and T10, the paragraph after the table, evaluation order step 2, cooldown bullet); §8 (the old "Time exit", "Window end" and "Missing 1m bar" bullets replaced); §9 (two sentences); §10.9 (CD-10, CD-11); new §10.10; §14 rule 13; §15.
JSON: `protocol_id`; `lock_files`; `time_exit`; `exit_rules.time_exit_reference` text; `event_states` (+`NO_DATA`); `cooldown_not_started_by`; `evaluation_order_at_5m_close[1]`; added `state_transitions.T9/T10`, `no_data_state`, `exit_rules.missing_bar_rules`, `tests_exit_missing_bars`; `tests_cooldown` gains CD-10, CD-11.

## 5. What did not change (checked)
- JSON numeric leaves: 37 of 37, **0 changed**.
- D/V/F tables: 28 rows, 0 changed. §1–§4, §5.1, §5.2, §5.4, §6, §7, §8.1, §8.2, §10.1–§10.3, §10.5–§10.8, §11–§13: text-identical to v10.
- Fee 5 bp, slippage 2 bp, stop ×1.5, notional 250, stop/target/gap fills, same-bar priority, hold 60 min, cooldown 60 min and its rules, thresholds, dates, symbol lists (`h1_symbol_lists_draft.json` untouched), sample criteria, decision rules.

## 6. Consistency check
§5.3 table, order of evaluation, §9 gate text, §10.9 and the JSON agree on the `NO_DATA` state. §8, §10.1 (same exit model), §10.10, §14, §15 and the JSON agree on the missing-bar exit. No contradiction found.

## 7. Points for your attention (not decided by me)
1. **Timing of T6 and T10 against detection at the same close.** The wording "IDLE at the next 5m bar close" (T6, since v7) does not say whether a new burst can already be detected at that very close. I kept the wording unchanged and gave T10 the identical rule. If you want it fixed (detect at that close, or only from the following close), it is a one-line change but it would change behaviour, so it needs your decision and a new version.
2. **Early exit is an approximation:** exiting at the last present close shortens the hold; the missing slots may hide a stop or target touch. This is stated and reported, not corrected.
3. The missing-data rates are unknown (no data read), so the effect size is unknown.

## 8. Not done
LOCK, hash, download, data read, tests, COUNT, PERFORMANCE, backtest, simulation, optimization, production/live/order code.

## 9. Ready for LOCK?
v11 is consistent for the two items. The only open item I know of is point 1 in section 7 (a pre-existing wording gap, not introduced here). My own assessment, not a LOCK: after your decision on point 1 I see no further gap. LOCK stays your separate approval.
