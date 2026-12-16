# H1 protocol: v8 → v9 change report (2026-12-16)

Status: v9 is **DRAFT / PREPARED, NOT LOCKED**. No hash, download, data read, COUNT, PERFORMANCE, backtest, simulation, optimization or test was run. C20 NO_EDGE unchanged. No production, live-gate or order code touched. v8 and all older files are kept unmodified in place (checked with `git diff` against the committed state); they were not moved, because v8's own text and PR references use its current path. Say so if you want it moved to `archive/`.

Files created: `H1_PROTOCOL_V9_DRAFT.md`, `h1_protocol_constants_v9_draft.json`, `H1_V8_TO_V9_CHANGE_REPORT.md`.

## 1. Correction 1: state transitions (§5.3)

Complete table, with the exact time of each transition:

| # | Transition | When |
|---|---|---|
| T1 | IDLE → PENDING | close of burst bar `i`, symbol `IDLE`, burst test passed |
| T2 | PENDING → TRIGGERED | close of trigger bar `k`, valid trigger, not `LATE`; this instant is `entry_ms` |
| T3–T5 | PENDING → CANCELLED / EXPIRED / LATE | as in §5.2 |
| T6 | CANCELLED / EXPIRED / LATE → IDLE | next 5m bar close (v7/v8 wording), no cooldown |
| T7 | TRIGGERED → COOLDOWN | exactly `entry_ms`, independent of G1–G8 |
| T8 | COOLDOWN → IDLE | `entry_ms + 60 min` |

Order at every 5m close `t`: (1) cooldown expiry (T8 if `t ≥ entry_ms + 60 min`); (2) burst detection only if `IDLE` after step 1; (3) first allowed detection = first 5m close ≥ `entry_ms + 60 min` (close at +55 min blocked, close at +60 min allowed).
Unchanged from v8: `LATE`, `CANCELLED`, `EXPIRED` and missing-data events start no cooldown.

## 2. Correction 2: canonical control cooldown rule (§10.2)

v8 tested the cooldown twice (item 3: state `COOLDOWN`; item 4: 60 min after any `TRIGGERED` event), with no stated boundaries. v9:
- **Item 3** tests only `PENDING` and the 90-minute burst rule (v8 text); it no longer tests `COOLDOWN`.
- **Item 4 = the one canonical rule:** `t_c` is not eligible if a `TRIGGERED` event on that symbol has `entry_ms < t_c < entry_ms + 60 min`. No gate result is consulted (opened or rejected alike); events with `entry_ms ≥ t_c` are never consulted; `t_c = entry_ms + 60 min` is eligible.
- It is applied to RANDOM and RANDOM_SAMEDIR, which share the same `t_c` per pair, so they cannot differ.
- **Item 5:** the earlier-controls bookkeeping rule (v8 wording, unchanged), separated from the `TRIGGERED` cooldown.
- Scope note: REVERSE (same entry minute as H1) and NAIVE_FADE are not placed by §10.2; their rules are unchanged.

## 3. Everything that differs (complete)

Markdown: title, status, companion names, header sentence; §0 (rewritten for v8→v9); §5.3 (transition table, order of evaluation, canonical window; v8 content kept); §10.2 items 3–6 and a scope note; §10.9 (CD-6, CD-7 added); §14 rule 13 (CD-1…CD-7); §15 (v9 file names, CD range).
JSON: `protocol_id`; `lock_files` (v9 names); `control_eligibility_cooldown` text; added `state_transitions`, `evaluation_order_at_5m_close`, `canonical_cooldown_window`; `tests_cooldown` gains CD-6, CD-7. Needed only to mirror the two corrections.

## 4. What did not change (checked)
- JSON numeric leaves: 37 of 37, **0 changed** (burst 6 bars, 3.0 ATR_ref, volume 3.0, close location 0.70, retrace 0.40, stop 0.10, limits 0.6–2.0, net R/R 1.2, hold 60 min, cooldown length 60 min, 24h volume 10M, age 30 d, fee 5 bp, slippage 2 bp, stop ×1.5, notional 250, 4 bp gate, bootstrap, seeds, F7-R, and so on).
- D/V/F tables: 28 rows, 0 changed. Sections §1–§4, §5.1, §5.2, §5.4, §5.5, §6, §7, §8, §9, §10.1, §10.3–§10.8, §11, §12, §13: text-identical to v8.
- Dates, symbol lists (`h1_symbol_lists_draft.json` untouched), costs, sample criteria, statistics, decision rules.

## 5. Not done (out of scope)
LOCK, hash, download, data read, COUNT, PERFORMANCE, backtest, simulation, optimization, any test run, any production/live code.

## 6. Is v9 ready for LOCK? My own consistency assessment (not a LOCK)
The two requested ambiguities are resolved and §5.3, §10.2, §10.9, the JSON and §14/§15 agree with each other. Before a LOCK I would still look at these remaining points; none contradicts another section, and I have not changed any of them:
1. **Missing data inside `PENDING`** (Z3): v8 said only "no event, no cooldown". v9 writes the natural completion (`IDLE` at the next 5m close). Please confirm.
2. **Control-vs-control exclusion** (item 5, v8 wording): "within 60 min of an earlier control" does not say whether it is one-sided or both-sided, or whether the boundary is open or closed. Not touched, as asked.
3. **NAIVE_FADE** (diagnostic) has no stated cooldown relation. Not touched.
4. **Event at the same minute:** a `TRIGGERED` event with `entry_ms = t_c` does not block `t_c` (keeps v8 behaviour for the matched H1 minute). Stated explicitly now.

So v9 is consistent for the two items, but I would call it "ready for LOCK after your decision on points 1–3", not unconditionally ready. LOCK stays a separate approval from you.

## 7. Open decisions for you
Points 1–3 above; F7-R as a gate (new version); handling of `FUNDING_UNKNOWN_HIGH` or `NO_FUNDING_SAMPLE`.
