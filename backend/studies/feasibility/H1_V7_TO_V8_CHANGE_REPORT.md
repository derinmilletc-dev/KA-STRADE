# H1 protocol: v7 → v8 change report (2026-12-16)

Status: v8 is **PREPARED, NOT LOCKED**. No hash, download, test, COUNT, PERFORMANCE, simulation or optimization. C20 NO_EDGE unchanged. No production or live-gate code touched. v1–v7 protocol files, the v4–v7 JSON files, earlier change reports and `h1_symbol_lists_draft.json` are not edited (checked with `git diff` against the committed state). Files: `H1_PROTOCOL_V8_DRAFT.md`, `h1_protocol_constants_v8_draft.json`.

## 1. Decision applied (yours: "Yorum B")
The 60-minute cooldown starts at **every** valid trigger/reversal event, from `entry_ms` (trigger bar close = entry bar open), also when the event is later rejected by any gate G1–G8. The symbol is blocked for new burst detection for 60 minutes from that time.

## 2. Changes, one by one

| # | Item | v7 | v8 | Section |
|---|---|---|---|---|
| Y1 | Cooldown start | blocked after `CANDIDATE`; `REJECTED` listed as a sibling, so unclear | starts at every `TRIGGERED` event incl. later gate-rejected ones; first allowed burst-detection close = `entry_ms + 60 min` | §5.3 |
| Y2 | Names | `CANDIDATE` meant different things in §5.3, §7, §10.2, D1 | states `IDLE, PENDING, TRIGGERED, CANCELLED, EXPIRED, LATE, COOLDOWN`; `REJECTED` removed as a state (gate failures are labels); "candidate trade" = `TRIGGERED` event passing G1–G8; "H1 candidate entry" → "TRIGGERED event" in §10.2; "candidate decision minute" → "control decision minute" | §5.3, §5.4, §7, §9, §10.2 |
| Y3 | Event stream | "depends only on prices" but `REJECTED` used gates | depends only on closed 1m kline data (prices, quote volume); no gate result changes it | §5.3 |
| Y4 | A-pop | "trigger events (state CANDIDATE), not LATE" | `TRIGGERED` events (cooldown applied) that pass G1–G4; identities unchanged in form; text on the event stream added | §7 |
| Y5 | Gate order | non-triggered states never reach the gates | only `TRIGGERED` events reach the gates; a rejection never removes the cooldown; COUNT also reports `TRIGGERED` events and detections blocked by `COOLDOWN` | §9 |
| Y6 | Control eligibility | item 3: not `PENDING`; item 4: opened H1 entries only | item 3: not `PENDING`, not `COOLDOWN`; item 4: every past `TRIGGERED` event with `entry_ms < t_c` (opened or rejected) and earlier controls; later events never consulted; O2 wording: "candidate-trade interval" | §10.2, §10.6 |
| Y7 | Funding counts | cooldown "acts before event detection" | wording: cooldown starts at every `TRIGGERED` event, acts on detection, removes nothing after G8. INV-F1…F5 unchanged | §6 |
| Y8 | Tests | CT, FT, EV | new CD-1…CD-5 (§10.9); CT-8 mentions `COOLDOWN`; §14 rule 13 and §15 list CD tests | §10.7, §10.9, §14, §15 |
| Y9 | Version text | v7 | v8 names, header, §0 rewritten; §15 hash only after a separate LOCK approval, LOCK/implementation/download/run approvals separate | header, §0, §15 |

## 3. Choices made inside decision B (please check)
1. **`LATE` does not start a cooldown.** v7 text already freed the symbol after `LATE`, and you asked for "valid" trigger events; I kept `LATE` as not triggered. If you want `LATE` to block too, that is another change.
2. **Boundary:** v7 said "blocked until `entry_ms + 60 min`". v8 states the first allowed burst-detection close is exactly `entry_ms + 60 min` (this equals the end of the clock position; test CD-3).
3. **`NO_DATA` at detection** (a needed 5m bar is missing) creates no event, so no cooldown. `NO_DATA` as gate G1 is a gate on an already `TRIGGERED` event and still blocks.
4. **Not changed, noted:** §10.2 item 3 says "no burst … detected at any 5m close in the last 90 min". "Detected" means the burst test passed, regardless of the cooldown state; the wording is v7's and is untouched.

## 4. Consequences (stated from design, no data was run)
- Fewer events than under reading A, because a rejected event also blocks the symbol. Sample sizes D1/V1/F1 therefore refer to this smaller stream; thresholds are unchanged and not re-tuned. How many events this removes is not known.
- The event stream no longer depends on bookTicker availability or the 4 bp gate, so DEV, VAL and FINAL share the same event logic.
- Controls (§10.2): more minutes become ineligible (past rejected events now also block). More pairs may stay unmatched; the existing unmatched-pair reporting applies.
- INV-F1…F5 stay valid because the cooldown acts at detection, before the gates.

## 5. Consistency check, §5.3 / §5.4 / §6 / §7 / §9 / §10.2

| Check | Result |
|---|---|
| §5.3 state names vs §5.4, §7, §9, §10.2 | consistent; no `CANDIDATE` or `REJECTED` state left (grep) |
| `TRIGGERED` ⊇ candidate trades; A-pop ⊆ `TRIGGERED` | consistent (stated as definitions) |
| §6 INV-F1…F5 vs cooldown placement | consistent: no filter after G8 |
| §7 event identity `symbol|entry_ms|side` vs §5.3 | same string as before |
| §9 gate order vs §5.4 gate list | consistent |
| §10.2 items 3 and 4 vs §5.3 cooldown | consistent; §10.2 uses only closed 1m data |
| §14 and §15 vs new tests CD-1…CD-5 | consistent |

## 6. What did not change
Numeric JSON leaves: 37, **0 changed**. D/V/F table: 28 rows, **0 changed**. §2, §4, §4.1, §5.1, §5.2, §5.5, §8, §8.1, §8.2, §10.1, §10.3–§10.5, §11, §12, §13: text-identical to v7. Strategy thresholds, costs, dates, symbol lists, decision criteria: unchanged.

JSON differences, complete: `protocol_id`; `cooldown` text; `gate_order_note`; `lock_files` (v8 names); added `cooldown_start`, `cooldown_first_allowed_burst_close`, `cooldown_not_started_by`, `event_states`, `event_stream_rule`, `candidate_trade`, `control_eligibility_cooldown`, `tests_cooldown`.

Markdown differences, complete: title/status/companion lines; §0; §5.3 (rewritten); §5.4 last two bullets; §6 one sentence; §7 population, event identity and rationale sentences; §9 gate-order text, COUNT computes list; §10.2 items 3 and 4 and the control-minute wording; §10.6 O2; §10.7 CT-8; new §10.9; §14 rule 13; §15.

## 7. Open decisions for you
1. Should `LATE` events also start a cooldown (currently: no)?
2. F7-R as a gate: new version needed.
3. What to do after `FUNDING_UNKNOWN_HIGH` or `NO_FUNDING_SAMPLE`.
