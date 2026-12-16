# C20 – Kais Farmer Scalping Entry (5m) · PRE-REGISTRATION

Version: c20-onkayit-v2 · Prepared: 2026-12-16 (v2 = v1 + four clarifications requested on review; no signal threshold or protocol constant changed, protocol SHA-256 unchanged) · Branch: `feature/farmer-scalp-stage4-sim`
Status: **DRAFT, AWAITING YOUR REVIEW AND APPROVAL.** No data has been downloaded and no result has been seen. Nothing here can run on real data until you approve it.

Once approved, the SHA-256 of this file is written to `c20-scalp-onkayit.sha256` and every rule below is fixed. A change means a new version, with its reason and every result seen so far written down.

Frozen constants: `backend/studies/c20-scalp-protocol.json` (generated from `backend/app/farmer_engine/scalp/protocol.py`).
Protocol SHA-256: `c3757374a5e27e5483b5a17216858451c65b9ec8d8ff9e001f809efd2c442697`. A unit test fails if the code and this file ever differ.

---

## 0. Question and hard limits

**Question:** after a sharp, high-volume 5m move has already started, does entering in its direction (with the 15m trend and with liquidity and cost checks) and taking a small ATR/cost-based profit leave a positive result after fees, spread, slippage and funding?

This study does not predict moves. It reacts to them. The 5m rule is an adaptation of C19 E1 (written for 15m). **It has never been tested at 5m and is not proven.**

Hard limits:
- No live or demo orders. No production code is imported by the research package. All live gates stay closed.
- The C14 OOS window (2026-06-01 to 2026-09-30) is consumed. It is not used for tuning, selection or as a final test. No file or timestamp from 2026-06 onward is read (the loader refuses it).
- The C19 sealed forward protocol (data from 2026-11-10, evaluated once after at least 90 days) is untouched.
- No threshold, exit, universe, cost assumption or feature may be changed after seeing any result.
- No Martingale, DCA, averaging, grid, or leverage above 5x anywhere (enforced in code and tests).

## 1. Universe

Same method as C19: the 100 USDT-M perpetual symbols with the highest average 24h quote volume in **2025-03** (15m klines), from the `data.binance.vision` directory (delisted symbols included to limit survivorship bias), stable bases excluded. Ranking uses only 2025-03, before the first TRAIN decision.
At decision time a symbol must also pass the live gates (24h quote volume ≥ 10M USDT, spread, funding window, ATR vs cost).
Listing-age and contract-status filters from the live scanner cannot be reproduced historically with certainty. This is a stated limit.

## 2. Data

Local files only (downloaded separately by you, after approval): `klines/{1m,5m,15m}` monthly archives, and `fundingRate`. Windows as in C19:
2025-03-01 to 2025-09-30 and 2026-03-01 to 2026-05-31 (includes warm-up). Each ZIP is checked against its `.CHECKSUM`. Missing candles are never filled. A signal needs a gap-free history (1,446 5m candles), otherwise no signal. Microsecond timestamps are refused, not converted.

**Spread: assumed, not measured.** The archive has no bid/ask. Historical spread is a fixed ASSUMPTION of 2 bp (sensitivity 4 bp) for every symbol and every minute; it is not estimated from candles. It is used in two places only: the spread gate (≤ 4 bp, so the 2 bp assumption always passes it and the gate cannot reject anything historically) and the cost of market fills (half the spread per fill, i.e. the full spread across entry and exit). Real spread, which varies by symbol and time and is often wider in fast moves, is MEASURED only later, live on demo, from `bookTicker`. A historical result therefore cannot say anything about spread risk; it is reported with the 4 bp sensitivity next to it. Order-book depth is unknown historically, so the depth check is skipped and base slippage is used. Barrier touches use contract 1m candles (C19 used MARK price; a MARK-price sensitivity needs extra downloads and is not part of the decision).

## 3. Splits (as C12–C19)

| Window | Range | Use |
| --- | --- | --- |
| TRAIN | 2025-04-13 to 2025-09-30 | measurement and walk-forward. **No tuning** |
| VALID | 2026-04-13 to 2026-05-31 | one single use (`ValidGuard` raises on a second use) |
| OOS | 2026-06-01 and later | **not used** |
| FORWARD | 2026-11-10 and later | the real referee, sealed |

## 4. The signal (5m, closed candles, long and short from the same code)

LONG, all of the following at the close of 5m candle `i` (SHORT is the exact mirror, not tuned separately):
1. Net move over the last 3 candles ≥ 2.0 × ATR14.
2. Close in the top 25% of that 3-candle range.
3. Close above the highest high of the previous 20 candles.
4. Last closed 15m candle (closed at or before the decision) is above its EMA20.
5. Volatility expansion: mean true range of the last 3 candles ≥ 1.25 × the median of previous 3-candle means (288 candles).
6. Volume spike: quote volume of the last 3 candles ≥ 3 × the median of previous 3-candle sums (1,440 candles = 5 days).
7. Dedupe: same symbol and direction not again within 12 candles; no new entry within 15 minutes after an entry on the symbol.

All constants are a-priori theoretical choices, not tuned. The 1,440-candle baseline replaces C19's 7 days only because the live kline cache holds 1,500 candles.

## 5. Entry gates and timing (identical in live core and simulator)

- 24h quote volume ≥ 10M (historical calculation below), spread ≤ 4 bp, expected slippage ≤ 6 bp, ATR% ≥ 2 × round-trip cost, no funding settlement within the 30-minute maximum hold. Unknown data is a rejection.
- 1m timing: entry within 90 seconds of the 5m close, not more than 0.5 ATR beyond the signal close (no chasing), not more than 0.25 ATR back against it, and the last closed 1m candle confirms the direction. Live (unclosed) 1m price is allowed for timing in live; the simulator enters at the 1m open, with a 0 or 1 minute delay.

**Rolling 24h quote-volume gate, exact historical calculation.** At decision candle `i` (a 5m candle that has CLOSED at the decision time), the value is the sum of the `quote asset volume` field of the 288 closed 5m candles `i-287 … i`, both ends inclusive, i.e. exactly the 24 hours ending at the decision time. Only closed candles up to the decision candle are used, so nothing after the decision is read. Fewer than 288 candles of history, or any gap in them, means the gate input is unknown and the event is rejected. The live scanner reads the exchange's 24h ticker instead, which is a rolling 24h window that can include the still-forming candle; the two can differ slightly near the 10M boundary. This is a known difference, stated here, and the historical value is the one used in the study.

**Simulator entry latency vs. live 90-second timing (they are different things).** Live: after the 5m close the bot may enter at any moment inside a 90-second window, at the live price, if the price is not more than 0.5 ATR beyond the signal close and not more than 0.25 ATR back against it and the last closed 1m candle confirms. Which second it enters is decided by the live price path, and a real market order fills with real latency and real slippage. Simulator: it has no sub-minute data, so it makes no 90-second search. It enters at the OPEN of the 1m candle that starts at the decision time (delay 0, the primary test) or one minute later (delay 1, a sensitivity), applies the same chase/pullback/confirmation checks using only closed 1m candles known at that time, and charges the modelled slippage. Consequences: the simulator cannot reproduce a better or worse entry inside the 90 seconds, and delay 0 assumes zero network and matching latency (optimistic). Delay 1 is the closest stress test of latency but is also not the live process. The historical result is therefore an approximation of entry quality, never a measurement of it; the real entry quality is measured on demo.

**Expected consequence (not a result):** the ATR-versus-cost gate is strict. With about 0.17% round-trip cost, the 5m ATR must be roughly 0.35% or more. If most liquid symbols rarely reach that, event counts will be low and the study stops at the count phase (section 8). I have not measured this.

## 6. Exits and sizing (not a fixed 1 ATR)

- Stop from structure (extreme of the last 6 candles plus 0.1 ATR), limited to 0.6–1.5 ATR.
- Target = the largest of 1.5 ATR, 1.2 × stop plus cost, and the distance that gives net reward/risk ≥ 1.0 after cost. If the target would exceed 3.0 ATR the trade is rejected.
- Break-even at 60% of the target (stop moves to cover round-trip cost), only in the favourable direction. Trailing off in the primary test.
- Time exit at 30 minutes, stale exit at 15 minutes if progress is below 25% of the target.
- Quantity from the loss budget (1.5 USDT) over stop plus cost, capped by margin × leverage (50 × 5). Leverage is never raised to reach a target.

## 7. Costs

**Primary test: both legs are taker.** Market entry pays the taker fee (5 bp) and every exit pays the taker fee (5 bp): stop-market, take-profit-market, time exit and stale exit are all market orders, even when the entry was a limit order. No maker fee appears anywhere in the primary test. The maker fee (2 bp) is used only in the separate limit-entry sensitivity, and only for the entry leg, which also adds the partial-fill and no-fill model. A unit test checks both statements. Fee rates are assumptions, to be replaced by the real account rate for live. Base slippage 2 bp, stop slippage ×1.5, half the spread at each market fill. Funding from real rates if a settlement is crossed (the gate should prevent it). Sensitivities, reported but not decision-bearing: extra slippage +5 bp, spread 4 bp, 1-minute entry delay, limit entry (maker fee, partial-fill model, no fill unless price trades through).

## 8. Count phase, before any outcome

Using `count_events` only (it returns counts, never returns or R). TRAIN count of valid events < 300 → the study stops as **INSUFFICIENT_SAMPLE**. Thresholds are not loosened to reach 300.

## 9. Primary test and decision rule (one test: market entry, delay 0, all sensitivities excluded)

TRAIN must satisfy all of: N ≥ 300; mean net R > +0.05 with the day-cluster bootstrap lower bound (2.5%) > 0; profit factor ≥ 1.10; positive mean in at least 2 of 3 walk-forward folds (4 equal parts, fold j scores part j+1, 2-day embargo); no symbol above 10% of events; mean net R still > 0 after removing the 5 best symbols; the event mean beats both controls.
VALID (single use): N ≥ 100, mean net R > 0, profit factor ≥ 1.05.

Controls: (a) random entries in the same symbol and same UTC hour away from events (fixed seed), same gates, plan and exits; (b) reverse direction at the same time. Both skip the signal and 1m timing.

Verdicts: `INSUFFICIENT_SAMPLE`, `NO_EDGE`, or `EDGE_IN_HISTORICAL_DATA_ONLY`. The study never outputs "profitable". Even the best verdict is not a live approval.

## 10. Forbidden

Returning to TRAIN after seeing VALID, changing any constant or gate after a result, per-symbol settings, separate LONG/SHORT tuning, using OOS data for anything, filling missing data, running anything on real data before approval.

## 11. Forward referee

If section 9 passes, the rule is frozen and the 2026-11-10+ data stays sealed for at least 90 days, then is evaluated once. Demo trading in shadow mode may proceed in parallel but does not count as evidence. Live use needs the forward result and your explicit approval, and the existing live gates.

## 12. Outputs

Data pre-check report; universe list and hash; count report; TRAIN, walk-forward, control and VALID results; leakage checks (prefix equals full data, poisoned future changes nothing; both already unit-tested on synthetic data); sensitivity table; final report stating that no OOS data was used, no orders were sent, and no production code changed.

## 13. Open points for your approval

1. Universe of 100 symbols ranked by 2025-03 volume (same as C19). Say if you want it changed before locking.
2. All signal constants (2.0 ATR, 3×, 25%, 20 bars, 1.25×) are theoretical, not tuned. They are frozen as written.
3. Spread 2 bp and base slippage 2 bp are assumptions (spread: assumed historically, measured only live on demo with bookTicker; see section 2).
4. The strict ATR-versus-cost gate may leave too few events. If so the result is INSUFFICIENT_SAMPLE, and the next step would be a new registered version, not a loosened gate.
5. Data download is about 3 timeframes × 100 symbols × 7 months. It runs on your computer after approval (a downloader derived from `c19_download.py` is the next step and is not written yet).
6. Survivorship bias cannot be fully removed.
