# C20 – Addendum 1 to pre-registration c20-onkayit-v4 · Execution assumptions and stress sensitivities

Version: c20-onkayit-v4-addendum-1 · Prepared: 2026-12-16 · Status: **PREPARED, AWAITING YOUR APPROVAL TO LOCK.** Written before any TRAIN performance result exists.

This addendum adds to `c20-scalp-onkayit.md` (v4). It changes **no** rule of v4. Everything not mentioned here is exactly as in v4.

Anchors (unchanged by this addendum):
- v4 document SHA-256: `1115dec4e92f0532f1287621eae33b6082dc481f80d917bebd7d17544811294e` (archived byte for byte as `c20-scalp-onkayit-v4-locked.md`).
- Protocol JSON SHA-256: `f9441a81ee38abd8c8d3350a8236f0faa9c7d18198f409046dc4cd09b7a72707`.
- Protocol constants SHA-256: `c3757374a5e27e5483b5a17216858451c65b9ec8d8ff9e001f809efd2c442697`.
- Universe version `c20-universe-v2`, universe hash `a8f6aa76632b114c70e1a3e7e88c63d0fcdba9748541438249726c96c4381fa5`.

## A1. Why this addendum exists

v4 is silent on exchange price and quantity rules: tick size, lot step, minimum notional. The simulator therefore had no rule for them. Historical values of these rules are not available: the repository has none, and the public archive used here (data.binance.vision) has no exchange-info history. Only today's exchange information can be fetched, and applying it to 2025 would present today's rules as historical. This addendum writes down, before any TRAIN performance result is seen, how the primary test treats the gap and which stress scenarios are run beside it.

## A2. Primary test: execution assumptions (these define the primary test)

1. **No tick-size rounding.** Stop, take-profit, break-even stop and trailing levels are computed exactly. (The code passes a tick of 1e-12, which is numerically no rounding.)
2. **No lot-step rounding.** Quantity is `min(max_loss / (stop distance + cost distance), margin × leverage / entry)` without rounding to a lot step (step 1e-12).
3. **No minimum-notional filter.** No order is rejected for being too small.
4. **Reason:** no historical Binance exchange metadata is available.
5. **Limitation (to be stated next to every primary-test result):** these assumptions are not an exact representation of real exchange conditions. Real rules can only remove trades (for example a target pushed beyond its cap by rounding, a quantity below one lot, a notional below the minimum) or make fills slightly worse. The direction is expected, its size is not measured. Primary-test results are to be read with this limitation.
6. Current exchange information is **not** used anywhere in this study, neither in the primary test nor in the stress scenarios.

## A3. Stress sensitivities (not decision-bearing, hypothetical)

Eight scenarios, each the primary test with exactly the listed change and nothing else:

| ID | Tick | Minimum notional |
|---|---|---|
| S1_TICK_0.01PCT | 0.0001 × reference price | none |
| S2_TICK_0.05PCT | 0.0005 × reference price | none |
| S3_MINNOTIONAL_5 | none | 5 USDT |
| S4_MINNOTIONAL_100 | none | 100 USDT |
| S5_TICK_0.01PCT_MINNOTIONAL_5 | 0.0001 × reference price | 5 USDT |
| S6_TICK_0.01PCT_MINNOTIONAL_100 | 0.0001 × reference price | 100 USDT |
| S7_TICK_0.05PCT_MINNOTIONAL_5 | 0.0005 × reference price | 5 USDT |
| S8_TICK_0.05PCT_MINNOTIONAL_100 | 0.0005 × reference price | 100 USDT |

Definitions:
- **Reference price** = open of the entry 1m candle (the same price the entry fill is built from). The tick of one trade is fixed from it at entry and is used for that trade's stop, target, break-even stop and any trail. Rounding follows the existing exit code (stop and target are rounded outward).
- **Minimum notional:** after quantity is computed, a trade with `quantity × fill price` below the threshold is rejected with reason `MIN_NOTIONAL`. The cost gate and the risk sizing are unchanged.
- **Lot step stays unrounded** in all eight scenarios (the request covers tick and minimum notional only).
- These are hypothetical stress values. They are not historical Binance rules and must not be presented as such. They are reported in a separate table labelled "hypothetical stress scenarios", never merged with the primary-test table.
- For each scenario the report states: number of events (and how many were rejected because of the scenario), net R and profit factor on the same basis as the primary test, and the same controls where the protocol defines them. The protocol's other sensitivities in section 7 of v4 (extra slippage +5 bp, spread 4 bp, 1-minute delay, limit entry) are unchanged and are reported separately from these eight.

## A4. Decision rule: unchanged

The decision rests only on the primary test and criteria in section 9 of v4. No stress scenario replaces or modifies it, and nothing is re-tuned after seeing results. If stress scenarios show the result is fragile to these assumptions, that is stated as a limitation next to the primary verdict. It does not change the verdict, and no parameter changes because of it.

## A5. What does not change

Universe and splits; signal rules and all constants; gates; costs (taker fee, spread, slippage, funding formulas); risk budget (50 USDT margin, 5x, 1.5 USDT maximum loss); stop, take-profit, break-even, time and stale exits; controls; statistics; decision criteria; the VALID single-use rule; C14 OOS and the C19 sealed forward window (never touched). Funding settlement uses each symbol's interval at the decision time (implementation correction already merged, protocol text unchanged).

## A6. Results seen before this addendum (written down, as v4 requires for changes)

- Universe `c20-universe-v2`: 100 symbols (hash above). Data: 3,951 of 4,000 target files downloaded and checksum-verified; 49 missing in the archive; candle gaps only in EOSUSDT.
- Funding: dynamic settlement calendar (1/2/4/8 h) and unknown-funding rejection implemented (code corrections, no protocol text change).
- **Count phase (TRAIN decision window 2025-04-13..2025-09-30, counts only):** 38,456 signals, 9,871 valid events (LONG 5,022, SHORT 4,849) → SAMPLE_OK (threshold 300). Rejection counts: DUPLICATE_SIGNAL 13,888; 1M_NOT_CONFIRMING 9,948; ATR_BELOW_COST 2,212; LOW_24H_VOLUME 1,473; FUNDING_WINDOW 946; SIGNAL_FAILED_PULLBACK 97; FLAT_1M_BAR 10; ENTRY_COOLDOWN 6; CHASING 4; NO_FUNDING_DATA 1. The count ran with tick and lot rounding off, as defined in A2.
- **No return, R, profit, win rate, TP/SL result, control or VALID result has been seen.** C14 OOS and C19 sealed forward data have not been touched.

## A7. Implementation mapping

`SimConfig.tick_frac` and `SimConfig.min_notional` (both default 0 = primary test); rejection reason `MIN_NOTIONAL`; the scenario list is `STRESS_SCENARIOS` in `backend/app/research/c20/sim.py`. A unit test checks this table against that list, checks that the defaults reproduce the primary test, and checks that the protocol JSON and constants hash are unchanged.
