# H1 protocol: v9 → v10 change report (2026-12-16)

Status: v10 is **DRAFT / PREPARED, NOT LOCKED**. No hash, download, data read, test, COUNT, PERFORMANCE, backtest, simulation or optimization was run. C20 NO_EDGE unchanged. No production, live-gate or order code touched. v9 and all older files are kept unmodified in place (`git diff` against the committed state: no change).

Files created: `H1_PROTOCOL_V10_DRAFT.md`, `h1_protocol_constants_v10_draft.json`, `H1_V9_TO_V10_CHANGE_REPORT.md`.

## 1. The three corrections and where they are

| # | Correction | v9 | v10 | Where |
|---|---|---|---|---|
| K1 | H1 cooldown start bound | §5.3 window `[entry_ms, +60)`, §10.2 item 4 `entry_ms < t_c < +60` | both `[entry_ms, entry_ms + 60 min)`: rule `entry_ms ≤ t_c < entry_ms + 60 min`. `t_c = entry_ms` blocked; `t_c = entry_ms + 60 min` free; only events with `entry_ms ≤ t_c` consulted, events with `entry_ms > t_c` never; no gate result consulted | §5.3 (window bullet), §10.2 item 4; JSON `canonical_cooldown_window`, `control_eligibility_cooldown`, `controls.RANDOM` |
| K2 | Control–control cooldown | "within 60 min of a control already placed" | window `[control_entry_ms, control_entry_ms + 60 min)`; one placement per pair (RANDOM and RANDOM_SAMEDIR share `t_c`, no double cooldown); only earlier-placed controls, in the unchanged order (ascending matched H1 entry time, ties by symbol); later placements never used; separate from the H1 cooldown; one-sided as you defined it | §10.2 item 5; JSON `control_control_cooldown` |
| K3 | NAIVE_FADE scope | "diagnostic, not a criterion" | does not change the event stream; starts or changes no `TRIGGERED` cooldown; not a control placement and does not affect RANDOM eligibility; time overlaps possible and reported; results never enter D/V/F/F7/F7-R | §10.5; JSON `controls.NAIVE_FADE`; §10.2 scope paragraph |

Related wording: §0 rewritten for v9→v10; §10.6 rule (1) gets one clause saying the cooldown rules are selection-time rules on past items, not O1–O4 overlap exclusions (K5); §14 rule 13 and §15 list CD-1…CD-9.

## 2. New and changed boundary tests (defined only, not run; §10.9)

| Test | Content |
|---|---|
| CD-5 (changed) | `t_c` with `entry_ms ≤ t_c < entry_ms + 60 min` of a past rejected event is not eligible; later events never change eligibility |
| CD-7 (changed) | event at `E`: `E−1 min` not blocked (future); `E` blocked; `E+1`, `E+59` blocked; `E+60` free; changing later events changes nothing; rejected = opened; RANDOM and RANDOM_SAMEDIR same `t_c` |
| CD-8 (new) | earlier control at `c`: `c`, `c+1`, `c+59` blocked; `c+60` free; `c−1` not blocked by this rule; later placements never consulted; one placement per pair; no placement for a dropped pair; order respected; H1 cooldown and control cooldown independent |
| CD-9 (new) | adding, removing or altering NAIVE_FADE leaves event identities, cooldown windows, every `t_c`, control placements and all D/V/F inputs unchanged; NAIVE_FADE overlap counts are produced and used by no rule |

## 3. Interpretations you should check
1. **K1 side effect:** a control can no longer be entered in the exact minute `t_c = entry_ms` of the matched H1 event (v9 allowed it). A control entered earlier can still overlap the later H1 position (§10.6, unchanged).
2. **K2 is one-sided** as you defined: a new control that starts before an earlier-placed control and runs into it is not excluded. Such overlaps are possible and now reported (descriptive).
3. **NAIVE_FADE bursts:** v9 never said where NAIVE_FADE gets its bursts. v10 says it takes the bursts detected by the H1 state machine (T1) and detects none of its own, so that it cannot influence the event stream. Please confirm.

## 4. Everything that differs (complete)
Markdown: title, status, companion names, header sentence; §0; §5.3 window bullet (only); §10.2 items 4 and 5 and the scope paragraph; §10.5 NAIVE_FADE bullet; §10.6 rule (1) clause; §10.9 (CD-5, CD-7 changed, CD-8, CD-9 added); §14 rule 13; §15.
JSON: `protocol_id`; `lock_files`; `canonical_cooldown_window`; `control_eligibility_cooldown`; `controls.RANDOM` text (removes the v8 "IDLE / earlier H1 position" wording); `controls.NAIVE_FADE` (string → structured scope); added `control_control_cooldown`; `tests_cooldown` CD-8, CD-9.

## 5. What did not change (checked)
- JSON numeric leaves: 37 of 37, **0 changed** (burst 6 bars, 3.0 ATR_ref, volume 3.0, close location 0.70, retrace 0.40, stop 0.10, limits 0.6–2.0, net R/R 1.2, hold 60 min, cooldown length 60 min, 24h volume 10M, age 30 d, fee 5 bp, slippage 2 bp, stop ×1.5, notional 250, 4 bp gate, bootstrap, seeds, F7-R thresholds, and so on).
- D/V/F tables: 28 rows, 0 changed. §1–§4, §5.1, §5.2, §5.4, §6–§9, §10.1, §10.3, §10.4, §10.7, §10.8, §11–§13: text-identical to v9. §5.3 transitions T1–T8 and the order of evaluation identical.
- Dates, symbol lists (`h1_symbol_lists_draft.json` untouched), costs, sample criteria, statistics, decision rules.

## 6. Not done
LOCK, hash, download, data read, tests, COUNT, PERFORMANCE, backtest, simulation, optimization, any production/live/order code.

## 7. Is v10 ready for LOCK? My assessment (not a LOCK)
The three items are resolved and §5.3, §10.2, §10.5, §10.6, §10.9, §14, §15 and the JSON agree with each other; I found no contradiction between them. The open v9 points are now closed: control–control rule defined (K2), NAIVE_FADE defined (K3). Still unconfirmed: the missing-data completion inside `PENDING` from v9 (IDLE at the next 5m close), and the three interpretations in section 3. If you accept those, I see no further consistency gap; this is my own assessment, and LOCK stays a separate approval from you.
