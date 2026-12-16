# H1 protocol: v4 → v5 change report (2026-12-16)

Status: v5 is **PREPARED, not locked**. No hash, download, COUNT, PERFORMANCE, backtest, simulation or optimization. v1 (archive), v2, v3 and v4 files are not edited (checked with `git diff`: no change). Full text: `H1_POST_BURST_FADE_PROTOCOL_V5_DRAFT.md`.

| # | Item | v4 | v5 | Section |
|---|---|---|---|---|
| P1 | Closed-bar rule | "timestamps ≤ t_c (closed bars only)" | 1m bar usable at `t_c` only if `open_time + 60,000 ≤ t_c`; 5m bar only if `open_time + 300,000 ≤ t_c`; equality counts as closed; unclosed bars are never read. Same rule for the H1 decision path. Synthetic tests CT-1…CT-9 (1m and 5m boundaries, forming bar, partial 5m, future perturbation, baseline windows, state machine, 1 ms equality) to be run on synthetic data before the first COUNT. | §10.2, §10.7 |
| P2 | RANDOM neutrality wording | "coin flip → expected value zero" | Removed. Hash direction = deterministic choice, not proof of neutrality. RANDOM and RANDOM_SAMEDIR assessed and reported separately. Overlap classes O1–O4 and tables kept. | §10.6 |
| P3 | Tick / min-notional stresses | not included | Four separate hypothetical sensitivity reports from C20 Addendum 1 values: T1 tick 0.01%, T2 tick 0.05%, M1 min notional 5 USDT, M2 100 USDT. Decision-free, labelled not exchange metadata, run in the same PERFORMANCE run, H1 only. Because H1 sizes every trade to exactly 250 USDT notional, M1 and M2 are expected to reject zero trades (stated, and the count is reported). Combined scenarios (C20 S5–S8) not included. | §8.1, §8.2 |
| P4 | Unknown funding calendar > 10% | "user is asked" | Ratio defined (`N_NO_FUNDING_DATA / N_funding_checked` per window; denominator = events that passed every other gate). Above 10%: COUNT flagged `FUNDING_UNKNOWN_HIGH` / `COUNT_PASS_FUNDING_FLAG`; no PERFORMANCE automatically; per-symbol/month/reason tables with six fixed reasons; separate explicit user decision. The funding gate itself and all thresholds are unchanged. | §6, §9, §14 |
| P5 | F7 | one F7; open question about a second check | Main F7 unchanged. Added **F7-R** report on pairs in neither O3 nor O4, for RANDOM and RANDOM_SAMEDIR separately (REVERSE not applicable). Minimum sample fixed by design: ≥ 2,400 pairs (= F1's 5,400 / 1.5², keeping the interval at most 1.5× as wide) and ≥ 80 days (80% of F2's 100). Below it: `INSUFFICIENT_SAMPLE`, never PASS/FAIL. F7-R changes no result name. | §10.6, §13.3 |
| P6 | Change report | v3→v4 | This report and v5 §0 | §0 |

## Verification that nothing else changed
- **Strategy thresholds, dates, symbol lists, costs, main D/V/F thresholds:** unchanged. Line-by-line comparison of v4 and v5: the differing lines are the title/status lines, §0, the §6 verification bullet, §8.1 bullet, new §8.2, §9 result names, §10.2 preface, §10.6 (neutrality bullet and open-decision paragraph), new §10.7, the sensitivities line in §11, the F7 table row (F7-R row added, F7 text untouched), §14 rules 8–9, and §15. No line of §2 (windows), §5 (strategy), §7–§8 costs, §11.1 (folds), the symbol lists or the D/V/F numbers is in the difference.
- **JSON constants (v4 vs v5, leaf by leaf):** only these differ: `protocol_id`; `tick_lot_min_notional` (primary policy kept, stress block added); and added keys `closed_bar_rule`, `funding.unknown_ratio_rule`, `F7_R`, `count_results`, `controls.neutrality`. All numeric constants of v4 are identical.
- `h1_symbol_lists_draft.json`, v2, v3, v4 files and the v4 JSON: unchanged in the working tree.

## Remaining decisions for you
1. Whether F7-R should ever become a gate (new version needed).
2. What to do if a COUNT shows `FUNDING_UNKNOWN_HIGH` (decided then, with the report).
