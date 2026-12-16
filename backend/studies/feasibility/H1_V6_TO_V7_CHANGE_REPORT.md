# H1 protocol: v6 → v7 change report (2026-12-16)

Status: v7 is **PREPARED, NOT LOCKED**. No hash, download, COUNT, PERFORMANCE, backtest, simulation or optimization. C20 NO_EDGE unchanged. v1 (archive), v2–v6 protocol files, the v4–v6 JSON files, `H1_V5_TO_V6_CHANGE_REPORT.md` and `h1_symbol_lists_draft.json` are not edited (checked with `git diff` against the committed state: no change). Protocol: `H1_PROTOCOL_V7_DRAFT.md`; constants: `h1_protocol_constants_v7_draft.json`.

## 1. Changes, one by one

| # | Item | v6 | v7 | Section |
|---|---|---|---|---|
| X1 | `A-pop` sample relation | §7 said `n(A-pop)` is at least the number of candidates and at least 1,500 whenever D1 passes | Statement removed. No relation is stated; D1 is not a sample guarantee for `A-pop`. `NO_SPREAD` events (and `LATE`, liquidity, listing-age failures) stay outside `A-pop`. No `A-pop` minimum threshold added. Real `n(A-pop)` always reported. If it is 0, `A_SPREAD_UNDEFINED` (nothing invented) and VAL is not opened. | §7, §14 |
| X2 | Funding counts | one inequality `candidates ≤ checked − NO_FUNDING_DATA − FUNDING_WINDOW` | Five counts in every COUNT report: `N_funding_checked`, `N_NO_FUNDING_DATA`, `N_FUNDING_WINDOW`, `N_funding_passed`, `N_candidates`. Identities INV-F1 (sum), INV-F2 (candidates = passed), INV-F3 (checked = 0 ⇒ candidates = 0), INV-F4 (ratio only if checked > 0; else `NO_FUNDING_SAMPLE`, `n/a`, never 0%), INV-F5. The counting assumption behind INV-F2/F3 is written: the funding check is the last gate (G8); nothing removes an event after it. Gate order G1–G8 fixed as labels (does not change which events pass). Tests FT-1…FT-6. A violated identity = `INVALID_RUN`. | §6, §9, §10.8, §14 |
| X3 | D6 vs `A-pop` | D6 row carried a pointer to `A-pop` | D6 = median `h_in` of executed DEV candidates only (passed G1–G8). `A-pop` median and P75 are separate report lines and are never used for D6. The text says the two populations can differ and states no size relation. D6 threshold ≤ 3.0 bp unchanged. | §7, §13.1 |
| X4 | COUNT / PERFORMANCE `A-pop` consistency | PERFORMANCE "re-runs the same deterministic detection" | COUNT records `n(A-pop)`, the `NO_SPREAD` count and the sorted event identities (`symbol|t_e_ms|side`) of `A-pop` and of the candidates, with the report hash; COUNT computes no P75, median, mean or other spread distribution statistic. PERFORMANCE re-derives both sets, must match exactly (else `INVALID_RUN`), reads `h_in` of exactly those identities and computes the nearest-rank P75. It can add or remove nothing: no new filter. Tests EV-1…EV-4. | §7, §9, §10.8, §14 |
| X5 | §15 references | "v5", `h1_protocol_constants_v5_draft.json` | v7 names; hash only after a separate LOCK approval; LOCK, implementation, download and each COUNT/PERFORMANCE run are separate approvals (one never grants another). Two remaining "v5" mentions in §7 and §8.1 are historical labels ("narrower wording of v5", "added in v5"). | §15, §7, §8.1 |
| X6 | Audit and report | — | Cross-checks (section 2), JSON matched, comparative table (section 3), this report | §0 |

Two points to flag:
- **Candidate identities (X4) go slightly beyond the literal request**, which named only `A-pop`. I applied the same exact-match check to the candidate list because D6 uses the executed candidates, and the two sets must come from one derivation. It is a consistency check, not a filter. Say if you want it limited to `A-pop`.
- **Subset relation:** by the §9 gate order every executed candidate has a valid `h_in`, so by construction it also belongs to `A-pop`. As you asked, v7 does **not** rely on or state this as a sample guarantee, and adds no `A-pop` minimum.

## 2. Consistency checks (text against text)

| Check | Result |
|---|---|
| §6 counts and identities vs §9 gate order (`N_funding_checked` = passed G1–G7; `A-pop` = passed G1–G4) | consistent |
| §6 INV-F2/F3 vs §9 ("candidates equal executed trades, except window-end truncation") and §5.4 ("A candidate that passes everything is always executed") | consistent: truncation acts on positions after entry, not on candidates |
| §6 `NO_FUNDING_SAMPLE` vs §9 results and §13 (D1–D4, V1–V3, F1–F3 on candidates) | consistent: zero checked ⇒ zero candidates ⇒ `INSUFFICIENT_SAMPLE_<phase>` with the status printed; never `COUNT_PASS` |
| §7 COUNT records identities, no spread distribution statistic; §9 "Never computes … spread distribution statistic" | consistent |
| §7 PERFORMANCE builds P75; §9 PERFORMANCE bullet (re-derives, requires equality) | consistent |
| §7 D6 population vs §13.1 D6 row | consistent (same text) |
| §7 `SPREAD_TOO_WIDE`, `A_SPREAD_UNDEFINED` vs §14 rule 11 and §13.2 (VAL opens only after `DEV_PASS` and the freeze record) | consistent |
| §14 rules 8–13 vs §6, §7, §9, §10.7, §10.8, §11.2 | consistent; rules 12–13 are new |
| §15 vs §9 and §14: every step separately approved; hash only after LOCK; tests before the first COUNT | consistent |
| §10.7 CT-1…CT-9 and §11.2 INV-B1…B5 | untouched |

## 3. What did not change: comparative table

| Item | v6 | v7 |
|---|---|---|
| Date windows (§2), fold dates (§11.1), strategy rules (§5), volume/price definitions (§4), cost formulas (§8) | text | **identical** (section-level equality checked) |
| §8.1 | — | one label only: "(v5)" → "(added in v5)" |
| §10.7 (CT-1…CT-9) | text | identical |
| Symbol lists | `h1_symbol_lists_draft.json` | same file, untouched |
| Burst 6 bars; 3.0 ATR_ref; volume 3.0; close location 0.70; trigger 6; retrace 0.40; stop limits 0.6–2.0; net R/R 1.2; hold 60 min; 24h volume 10,000,000; 288 bars; listing age 30 d | same | same |
| Fee 5.0 bp; slippage 2.0 bp; stop ×1.5; notional 250; spread sensitivity 4.0 bp; `A_spread` formula (2.0 floor, 0.5 rounding, nearest-rank P75) | same | same |
| Embargo 2 d; bootstrap B 10,000, CI 0.95, seed 21; control seed 21; funding 10% threshold; intervals 1, 2, 4, 8 h | same | same |
| F7-R 2,400 pairs, 80 days; M1 5 USDT, M2 100 USDT | same | same |
| D/V/F tables (28 rows) | — | 27 identical; D6 row differs only in its population wording (threshold unchanged) |
| JSON numeric leaves | 37 | 37, **0 changed** |

JSON differences, complete: `protocol_id`; added `gate_order`, `gate_order_note`, `approvals_separate`, `lock_files`; `funding` gains `counts`, `invariants`, `counting_assumption`, `tests`; `spread_assumed_val_final`: `min_sample` removed, `no_sample_guarantee`, `undefined`, `event_id`, `count_stage`, `performance_stage`, `tests` added; `A_pop_definition` reworded (gates G1–G4); `D6_population` reworded.

Markdown differences, complete: title/status/§0; §6 (consistency bullet replaced by counts, identities, assumption, consequence); §7 (sample-size bullet replaced; identity and COUNT/PERFORMANCE bullets; freeze bullet; populations bullet); §8.1 and §7 label wording; §9 gate order and COUNT/PERFORMANCE bullets; new §10.8; §13.1 D6 row; §14 rules 11–13; §15 rewritten.

## 4. Decisions for you
1. Should the identity check cover only `A-pop`, or `A-pop` and candidates as written?
2. Should F7-R ever become a gate (new version needed)?
3. What to do after `FUNDING_UNKNOWN_HIGH` or `NO_FUNDING_SAMPLE` (decided then).
