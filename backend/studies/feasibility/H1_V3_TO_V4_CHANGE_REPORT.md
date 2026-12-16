# H1 protocol: v3 → v4 change report (2026-12-16)

Status: v4 is **PREPARED, not locked**. No hash, download, COUNT, PERFORMANCE, simulation or optimization. v1 (archive), v2 and v3 files are not edited. Full text: `H1_POST_BURST_FADE_PROTOCOL_V4_DRAFT.md`.

## Changes, one by one

| # | Item | v3 | v4 | Section |
|---|---|---|---|---|
| Q1 | BTC regime | "24 h ending at the entry minute" (could read the still-open entry-minute bar) | `P_now` = close of the BTCUSDT 1m bar with open time `t_e − 60,000 ms` (last completed bar). `P_then` = close of the bar with open time `t_e − 60,000 − 86,400,000 ms` (1,440 minutes earlier). Exact bars only; missing → `UNKNOWN`; zero return → `FLAT`; both outside the UP/DOWN split but inside pooled results. Invariants INV-B1…B5 (no bar with open time ≥ `t_e`; exact 1,440-minute spacing; future-perturbation test; entry-minute bar perturbation test; missing bar → UNKNOWN), to be unit tested on synthetic bars before the first COUNT. | §3, §11.2, §12, §13.3 |
| Q2 | REVERSE spread | Said "same entry and exit spreads" and also "exit minute can differ" | Same entry minute → same `h_in`. Each trade uses its own `h_out` at its own exit minute by the §7 rule. | §10.4 |
| Q3 | RANDOM vs later H1 trades | Not addressed | A control can overlap in time with later H1 positions (including the matched one) and can sit before a later burst. Later H1 trades, bursts and controls are never used for eligibility. No overlap-based exclusion. Overlap classes O1–O4 are counted and reported with a descriptive table. Assessment: correlation lowers noise; for RANDOM no bias; for RANDOM_SAMEDIR a control entered before the matched burst tends to lose, which favours H1 (not conservative, not removable without future data, size unknown until the run). Open decision: also require F7 outside O3/O4. | §10.2, §10.6 |
| Q4 | Listing age reporting | Unknown history was only "rejected" | Per-symbol `HISTORY_STATUS` table (first bar, file month, gaps > 24 h as observed facts, status values). Unknown symbols show `UNKNOWN`, never "old enough". Rejections split into `AGE_LT_30` and `HISTORY_UNKNOWN`. Fixed footnote on age-dependent tables. No new rule or assumption. | §4.1, §9 |
| Q5 | Change report | v2→v3 | This table | §0 |

## Unchanged (checked)
- Strategy rules and thresholds (burst, trigger, stop, target, hold, cooldown, gates, listing-age value 30 days).
- Costs, spread rules, `A_spread`, tick/lot/min-notional policy, funding rules, exit fill model.
- Date windows, fold dates, symbol lists (`h1_symbol_lists_draft.json` untouched), decision thresholds D1–D8, V1–V9, F1–F10 and result names, bootstrap settings.
- Check method: a line-by-line comparison of the v3 and v4 markdown shows that only the hunks above differ (title, status lines, §0, §3 BTC row, §4.1, §9 rejection list, §10.2/10.4/10.6, §11 subset line and new §11.2, §12 BTC bullet, F8 wording, §15). The JSON constants were compared key by key: only `protocol_id`, `btc_regime`, `controls` (REVERSE text, overlap policy) and `listing_age` (reasons, status values, footnote) differ from v3; all numeric constants are identical.

## Open decisions for you (not assumed)
1. Add H1 versions of C20's tick and minimum-notional stress scenarios?
2. What to do if DEV COUNT shows more than 10% unknown-funding-calendar rejections?
3. Require F7 also on pairs outside overlap classes O3/O4?
