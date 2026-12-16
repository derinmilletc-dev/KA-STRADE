# H1 protocol: v11 → v12 change report (2026-12-16)

Status: v12 is **DRAFT / PREPARED, NOT LOCKED**. No hash, LOCK, download, data read, test, COUNT, PERFORMANCE, backtest, simulation or optimization was run. C20 NO_EDGE unchanged. No production, live-gate or order code touched. v11 and all older files are kept unmodified in place (`git diff` against the committed state: no change).

Files created: `H1_PROTOCOL_V12_DRAFT.md`, `h1_protocol_constants_v12_draft.json`, `H1_V11_TO_V12_CHANGE_REPORT.md`.

## 1. The change (your choice A)
When T6 (`CANCELLED / EXPIRED / LATE → IDLE`) or T10 (`NO_DATA → IDLE`) returns the symbol to `IDLE` at a 5m close, a new burst may be detected **at that same close**. "Next 5m close" means the first 5m close after the close at which the terminal state was entered.

Order at every 5m close `t` (fixed):
1. Cooldown expiry (T8) if `t ≥ entry_ms + 60 min`.
2. T6 or T10 if due (state entered at `t − 5 min`).
3. Burst detection if the symbol is `IDLE`.
4. Burst found → `PENDING` (T1); otherwise stays `IDLE`.

Stated explicitly: one close can carry both the return to `IDLE` and a new burst detection (not at the close where the terminal state was entered, not while `PENDING`, `COOLDOWN` or not-yet-due). The earlier event is never restarted or resumed; only a new event can be created, from a new burst.

## 2. Every changed line and its effect

| # | Where | v11 | v12 | Effect |
|---|---|---|---|---|
| N1 | §5.3 T6 row | "at the next 5m bar close (unchanged from v7 and v8)" | "first 5m close after the close at which the state was entered; at that same close a new burst can be detected (decision A)" | removes the timing ambiguity |
| N1 | §5.3 T10 row | "same timing as T6" | same, "including burst detection at that same close" | same for `NO_DATA` |
| N2 | §5.3 order of evaluation | 3 points (expiry; detection if IDLE after step 1; first allowed detection) | 4 steps (expiry; T6/T10; detection if IDLE; burst found → PENDING) plus the first-allowed-detection rule below the list | order written out |
| N3 | §5.3 bullet "Same close" | none | new | states what is and is not possible at one close, incl. that a `PENDING` symbol resolves at `t` and is not `IDLE` at step 3 (a clarification of existing T2–T5/T9, no behaviour change) |
| N4 | §5.3 bullet "No restart" | `NO_DATA` only: "never resumed" | all four terminal states | only a new event from a new burst |
| N5 | §10.9 | CD-1…CD-11 | CD-12…CD-17 added; §14 and §15 now say CD-1…CD-17 | tests defined, not run |
| N6 | §5.3 rule 3 text | "step 1 runs before step 2" | "step 1 runs before step 3" | renumbering |
| N7 | header, §0, §15 | v11 | v12 names; §0 rewritten | version text |
| JSON | `state_transitions.T6`, `T10`; `evaluation_order_at_5m_close` (4 steps + rule); added `same_close_detection_after_T6_T10`, `earlier_event_restarted`, `pending_resolution_note`; `tests_cooldown` CD-12…CD-17; `protocol_id`; `lock_files` | | | mirrors the Markdown |

Result of the section comparison with v11: only §5.3, §10.9, §14 (plus header, §0, §15) differ; all other sections are text-identical.

## 3. New tests (defined only, not run)
CD-12 (`CANCELLED` → `IDLE`, same-close burst → `PENDING`), CD-13 (`EXPIRED`), CD-14 (`LATE`), CD-15 (`NO_DATA`), CD-16 (no burst → stays `IDLE`; unevaluable burst → no event), CD-17 (old event never resumed even if later bars satisfy its trigger; only a new burst creates a new `PENDING` event).

## 4. What did not change (checked)
- JSON numeric leaves: 37 of 37, **0 changed**. D/V/F tables: 28 rows, 0 changed.
- Burst 6 bars, 3.0 ATR_ref, volume 3.0, close location 0.70, trigger 6 bars, retrace 0.40, stop 0.10, limits 0.6–2.0, target 50%, net R/R 1.2, hold 60 min, cooldown 60 min, costs, exits, missing-bar rules, dates, symbol lists (`h1_symbol_lists_draft.json` untouched), sample criteria, statistics, decision rules.

## 5. Verification that v12 contains only the timing fix
Markdown: §1–§4, §5.1, §5.2, §5.4, §5.5, §6–§9, §10.1–§10.8, §10.10, §11–§13 are text-identical to v11. In §5.3 only the T6 and T10 rows, the order of evaluation and its bullets differ (the T1–T5, T7–T9 rows and all other bullets are identical). In §10.9 only CD-12…CD-17 are added. §14 and §15 differ only in the test range.

## 6. Other ambiguities seen (not changed; your approval needed)
1. **Effect of A on event overlap:** the burst test reads the last six 5m bars, so a burst found at the first close after a `CANCELLED` or `LATE` event can overlap the bars of the previous event (a `CANCELLED` event ended by a new extreme is likely to be followed by a burst test on the same move). The burst test itself is unchanged and the cooldown does not apply after these states, so successive events on the same move are possible. How often is unknown (no data read). If you want a limit, that needs a new rule and version.
2. **CT-8 wording** lists `IDLE/PENDING/COOLDOWN` and does not name the terminal states or `NO_DATA`; cosmetic, no behaviour change.
3. **§10.2 item 3** tests only `PENDING` and the 90-minute burst rule for controls; terminal states are covered through the 90-minute rule. No gap found, only noted.

## 7. Not done
LOCK, hash, download, data read, tests, COUNT, PERFORMANCE, backtest, simulation, optimization, production/live/order code.

## 8. Ready for LOCK?
v12 contains only the T6/T10 timing correction. I know of no remaining contradiction among §5.3, §9, §10.9, §14, §15 and the JSON. Point 1 in section 6 is a real consequence of choice A, not an inconsistency. My own assessment, not a LOCK; LOCK stays your separate approval.
