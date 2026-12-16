# H1 protocol: v5 → v6 change report (2026-12-16)

Status: v6 is **PREPARED, not locked**. No hash, download, COUNT, PERFORMANCE, backtest, simulation or optimization. C20 NO_EDGE unchanged. v1 (archive), v2, v3, v4 and v5 files, the v4 and v5 JSON files and `h1_symbol_lists_draft.json` are not edited (checked with `git diff` against the committed state: no change). Protocol text: `H1_PROTOCOL_V6_DRAFT.md`; constants: `h1_protocol_constants_v6_draft.json`.

## 1. Changes, one by one

| # | Item | v5 | v6 | Section |
|---|---|---|---|---|
| W1 | F7-R sample rationale | "5,400 / 1.5² = 2,400 keeps the interval at most 1.5× as wide" | Thresholds (2,400 pairs, 80 days) unchanged. The calculation is only an approximate design rationale. Explicit statement that it does not guarantee a 1.5× width. The actual F7-R interval (pairs, days, mean, 95% CI, half-width, ratio to the main F7 half-width) is always reported, for PASS, FAIL and INSUFFICIENT_SAMPLE alike. F7-R is not a criterion and changes no result name. | §10.6 |
| W2 | Overlap / correlation | "correlated … less noise, not a bias" | Claim removed. Direction and size of the correlation effect are unknown beforehand. The day-cluster bootstrap resamples whole UTC days, keeping all pairs and symbols of a day together; it does not model dependence between days and removes no bias. No firm conclusion on unmeasured effects. | §10.6 |
| W3 | `N_funding_checked = 0` | undefined | Status `NO_FUNDING_SAMPLE`; the ratio is undefined, never 0%; cells with a zero denominator show `n/a`; no funding adequacy assumed; PERFORMANCE not started automatically. Consistency: candidates ≤ checked events, so zero checked events means zero candidates, D1/V1/F1 fail, and the COUNT result is `INSUFFICIENT_SAMPLE_<phase>` with the status printed beside it. | §6, §9, §14 |
| W4 | `A_spread` population | "P75 of DEV h_in over all DEV candidates" | Population `A-pop`: DEV trigger events not `LATE`, passing liquidity and listing age, with a valid measured `h_in`; included regardless of the 4.0 bp gate, `GEOMETRY`, `NET_RR` and funding gate; `NO_SPREAD` events excluded (count reported). P75 by nearest rank; `A_spread = max(2.0, ceil(P75/0.5)×0.5)`. Computed in DEV PERFORMANCE, frozen before VAL COUNT. COUNT reports only `n(A-pop)`. D6 population clarified as the executed candidates (median of `A-pop` shown beside it). | §7, §9, §13.1, §14 |
| W5 | M1/M2 | zero rejections expected | Kept. Stated that this follows from `N = 250` and `q = N/F`, is not a check of real historical Binance rules, and the stresses remain hypothetical and decision-free. | §8.2 |
| W6 | Consistency / report | — | This report, the cross-checks below, JSON matched to v6 | §0 |

Notes the reader should see:
- **W4 effect on cost, stated openly:** `A-pop` includes events with spreads above 4.0 bp, so `A_spread` can be higher than under v5's narrower wording and `SPREAD_TOO_WIDE` (A_spread > 4.0 bp, VAL not opened) is somewhat more likely. This is the method you asked for, not a tuned cost value. The 2.0 bp floor, the 0.5 bp rounding and the 4.0 bp stop are unchanged.
- **D6** wording now names the population (executed candidates). Its threshold (≤ 3.0 bp) is unchanged. The v5 text did not say which candidates; v5's §7 spoke of "all DEV candidates", i.e. candidates that passed every gate, which is what "executed" means here.

## 2. Consistency checks (text against text)

| Check | Result |
|---|---|
| W3 vs §6: window status values `OK`, `FUNDING_UNKNOWN_HIGH`, `NO_FUNDING_SAMPLE`; `NO_FUNDING_SAMPLE` blocks automatic PERFORMANCE like the 10% flag | consistent |
| W3 vs §9: COUNT report lists the status; `NO_FUNDING_SAMPLE` cannot reach `COUNT_PASS` | consistent (no candidates → D1/V1/F1 fail) |
| W3 vs §13 (D1–D4, V1–V3, F1–F3 on candidates): no state has criteria passed with zero funding-checked events | consistent |
| W3 vs §14: rule 10 added; rules 8–9 unchanged | consistent |
| W4 vs §7: `h_in` rule (≥ 10 ticks, ≤ 10 s) unchanged; the 4.0 bp gate still applies to candidates, not to `A-pop` | consistent |
| W4 vs §9: COUNT never computes a spread statistic except rejection counts and `n(A-pop)`; `A_spread` is computed in DEV PERFORMANCE | consistent |
| W4 vs §13.1/13.2: D6 on executed candidates; VAL opens only after `DEV_PASS` and the `A_spread` freeze record | consistent |
| W1/W2 vs §10.6 and §13.3: F7 text and thresholds untouched; F7-R row says "report, changes no result"; overlap classes O1–O4 unchanged | consistent |
| W2 vs §11: day-cluster bootstrap description (UTC-day clusters, B = 10,000, seed 21) unchanged | consistent |
| §10.7 CT-1…CT-9 and §11.2 INV-B1…B5 | untouched |
| W5 vs §8.1 (primary policy: no tick, lot, minimum notional) | consistent |

## 3. What did not change: comparative table

| Item | v5 | v6 |
|---|---|---|
| Date windows (§2) and fold dates (§11.1) | text identical | text identical (section-level comparison: equal) |
| Symbol lists | `h1_symbol_lists_draft.json` | same file, untouched |
| Strategy rules (§5) and volume/price definitions (§4) | text identical | text identical |
| Costs and fills (§8 formulas), tick/lot/min-notional primary policy (§8.1) | text identical | text identical |
| Burst 6 bars; move 3.0 ATR_ref; volume 3.0; close location 0.70; trigger wait 6; retrace 0.40; stop limits 0.6–2.0 ATR_ref; net R/R 1.2; hold 60 min; 24h volume 10,000,000; 288 bars; listing age 30 d | same | same |
| Fee 5.0 bp; slippage 2.0 bp; stop multiple 1.5; notional 250; spread sensitivity 4.0 bp | same | same |
| Embargo 2 d; bootstrap B 10,000, CI 0.95, seed 21; control seed 21 | same | same |
| Funding gate threshold 10%; supported intervals 1, 2, 4, 8 h | same | same |
| F7-R: 2,400 pairs, 80 days; M1 5 USDT, M2 100 USDT | same | same |
| D/V/F decision tables (28 rows) | — | 27 rows byte-identical; the only difference is the D6 population wording (threshold ≤ 3.0 bp unchanged) |
| JSON numeric leaves | 37 | 37, **0 changed** |

JSON differences, complete list: `protocol_id`; `spread_assumed_val_final` (string → structured block with the W4 definition); `F7_R.rationale` (reworded); added `F7_R.always_reported`; added `funding.unknown_ratio_rule.zero_denominator` and `window_status_values`; added `controls.overlap_correlation_effect`; added `tick_lot_min_notional.stress_sensitivities.M1_M2_note`.

Markdown differences, complete list (by v6 line region): title/status/§0 (lines 1–46), §6 two new bullets (zero denominator, consistency), §7 `A_spread` block, §8.2 M1/M2 note, §9 COUNT/PERFORMANCE text, §10.6 correlation and F7-R text, §13.1 D6 wording, §14 rules 10–11.

## 4. Decisions for you
1. Should F7-R ever become a gate (new version needed)?
2. What to do after a `FUNDING_UNKNOWN_HIGH` or `NO_FUNDING_SAMPLE` flag (decided then, with the report).
