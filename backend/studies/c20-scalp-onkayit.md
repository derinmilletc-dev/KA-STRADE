# C20 – Kais Farmer Scalping Entry (5m) · PRE-REGISTRATION

Version: c20-onkayit-v4 (final form for locking, third pass: documentation of the history margin and ATR decay only) · Prepared: 2026-12-16 (v4 = v3 + funding sign, universe input definition, SHA-256 candidate order and control balance report; final form also fixes the universe version to `c20-universe-v2` everywhere, documents exact history indices, and fixes the history length to 1,447 candles everywhere and adds funding boundary tests. No signal threshold, risk, stop, take-profit or sizing constant changed; protocol constants hash unchanged. v3 document SHA-256 was `9740e4aa57d4f13c2f1bc4fde72eaccc76cbb7af4c28fcf72523c7d567b03a48`; earlier v4 forms were `2de4f6da91d2ebe84f1ca6c8f0c058c64dcb7d3097582abda09d6ddb62507c3c`, `4150da0b4695a306739cf86353bb98d0f394ed82ab139ed1af63dd094ce38fec` and `77a19b71a39bb78f4cab586ff358f1ab8448bab1eb5047cf606ccfe1cac6f61b`.)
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

The universe is the top 100 USDT-M perpetual symbols by March 2025 liquidity, computed by `backend/app/research/c20/universe.py` (version `c20-universe-v2`, the single universe version used in code, this document, the protocol JSON and the tests). It is fully deterministic: the same input files always give the same 100 symbols and the same hash. It uses only March 2025 15m klines (before the first TRAIN decision, 2025-04-13).

1. **Candidate list and `listing_sha256`.** The source is the set of SYMBOL FOLDER NAMES directly under `data/futures/um/monthly/klines/` on `data.binance.vision`: one record per symbol, not file names, not the ZIP files, not the whole archive. The names are de-duplicated, sorted ascending by bytes (ASCII), joined with a single newline and no trailing newline, encoded as UTF-8, and hashed with SHA-256 (`listing_sha256`). The raw listing text is saved next to the universe file. A name is a candidate only if it matches `^[A-Z0-9]+USDT$` (ASCII upper-case, no underscore, so dated delivery contracts such as `BTCUSDT_250627` and non-USDT quotes are out) and its base is not a stable coin (`USDC, FDUSD, TUSD, BUSD, USDP, DAI, USDE, USD1, EURI, AEUR, XUSD, RLUSD`). Listing-age and contract-status filters of the live scanner cannot be reproduced historically; this is a stated limit.
2. **Delisted symbols are included** if their March 2025 file exists in the archive and passes the rules below (the point is to limit survivorship bias). A symbol with no March 2025 file is excluded as `NO_MARCH_2025_FILE`. Symbols listed after 2025-03-01 are excluded by the coverage rule.
3. **Window.** Candle open time in [2025-03-01 00:00:00 UTC, 2025-04-01 00:00:00 UTC), 15m, exactly 2,976 slots. A row outside the window or off the 15m grid, a duplicate row, or an unreadable or negative number excludes the symbol (`OUT_OF_WINDOW`, `DUPLICATE`, `BAD_ROW`). Each ZIP is checked against its `.CHECKSUM`.
4. **Missing data.** Missing candles are never filled or interpolated; a missing slot counts as 0 volume. A symbol with fewer than 2,964 present candles (more than 12 missing) is excluded (`TOO_MANY_MISSING`).
5. **Score.** `R(t)` = sum of `quote asset volume` over candles with open time in [t − 24h, t), for the 2,881 instants `t` from 2025-03-02 00:00 to 2025-04-01 00:00 in 15-minute steps (a rolling 24h quote volume at every 15 minutes, only full 24h windows inside March). Score `S = Σ R(t)`. The number of instants is the same for every symbol, so ranking by `S` is identical to ranking by the March average of the rolling 24h volume. All arithmetic uses exact decimals (no floating point), so there are no rounding ties.
6. **Order.** `S` descending, ties broken by symbol name ascending, first 100. Fewer than 100 eligible symbols: the study stops as `UNIVERSE_TOO_SMALL`; the rules are not loosened.
7. **Hash inputs (exact files).** The only data files that enter the hash are the March 2025 15m archives named exactly `{SYMBOL}-15m-2025-03.zip`, for EVERY symbol that has such a file (not only the top 100, because the ranking depends on all of them), as a list of `[file name, SHA-256 of the ZIP]` sorted by symbol. No other month, interval or file is read. 
8. **Hash.** SHA-256 of a canonical JSON (sorted keys, fixed separators) containing: version `c20-universe-v2`, window, `min_present`, `top_n`, the stable-coin list, `listing_sha256`, the 100 ranked `[symbol, S]` pairs, and the file list above.
9. **Universe report.** For every symbol with a March file: number of present and missing 15m candles (of 2,976), status (`OK` or the exclusion reason) and score; plus the exclusion reason of every other listed name. The universe file and its hash are written before any TRAIN data is read. Re-running on the same files must reproduce them exactly; the input order does not matter (unit-tested).
At decision time a symbol must also pass the live gates (24h quote volume ≥ 10M USDT, spread, funding window, ATR vs cost).
Listing-age and contract-status filters from the live scanner cannot be reproduced historically with certainty. This is a stated limit.

## 2. Data

Local files only (downloaded separately by you, after approval): `klines/{1m,5m,15m}` monthly archives, and `fundingRate`. Windows as in C19:
2025-03-01 to 2025-09-30 and 2026-03-01 to 2026-05-31 (includes warm-up). Each ZIP is checked against its `.CHECKSUM`. Missing candles are never filled. A signal needs a gap-free history of **1,447 consecutive 5m candles**: the decision candle plus the 1,446 candles before it (volume baseline 1,440 + 2 × 3-bar window = 1,446). Otherwise there is no signal. The random control uses the identical requirement through the same function. Microsecond timestamps are refused, not converted.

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

**4.1 Exact history indices.** Let `i` be the index of the decision candle (the last closed 5m candle; `i` = its position in the symbol's 5m series; the decision time is its close time). Every window below counts candles by index and uses no candle after `i`. `signal.history_back(protocol)` = max(1,440 + 2×3, 288 + 2×3, 20 + 1, 100) = **1,446**; `evaluate_signal` and the random control both call it.

- **Gap-free requirement:** candles `i−1446 … i` (first index `i−1446`, last index `i`) = **1,447 consecutive candles**, each opening exactly 5 minutes after the previous one (`contiguous`). Also `i ≥ 1446`. A gap anywhere inside it: no signal (events) or not a candidate (random control).
- **Move and close location (condition 1, 2):** candles `i−2 … i`; move = close[`i`] − open[`i−2`]; range = max high and min low over `i−2 … i`.
- **Breakout (condition 3):** the 20 candles `i−20 … i−1` (the decision candle is excluded).
- **ATR14:** Wilder ATR at `i`, recursive over true ranges from the start of the loaded series; true range at `k` uses close[`k−1`]. The influence of an old starting value is not set to zero, it decays: after 1,446 updates the factor on it is (13/14)^1446 ≈ 2.9×10⁻⁴⁷, which is negligible for this study (far below any price or rounding resolution). The statement is "negligible", not "exactly zero"; the candles `i−1446 … i` are gap-free, so the recursion over that stretch is computed on contiguous data.
- **Volatility expansion (condition 5):** recent value = mean of true range over `i−2 … i`. Baseline = 288 rolling 3-candle means, the first covering `i−292 … i−290` and the last covering `i−5 … i−3` (windows end at `k = i−290 … i−3`); the median of those 288 numbers. First true-range index used: `i−292`; last: `i−3` for the baseline.
- **Volume spike (condition 6):** recent value = sum of quote volume over `i−2 … i`. Baseline = 1,440 rolling 3-candle sums, the first covering `i−1444 … i−1442` and the last covering `i−5 … i−3` (windows end at `k = i−1442 … i−3`); the median of those 1,440 numbers (it spans 5 days). First quote-volume index used: **`i−1444`**; last for the baseline: `i−3`. **Deliberate safety margin:** the gap-free requirement (1,447 candles, `i−1446 … i`) is longer than the minimum the volume window needs. The minimum is the candles `i−1444 … i` = 1,445 candles (1,440 rolling sums need 1,442 candles for the baseline, `i−1444 … i−3`, plus the 3 recent candles `i−2 … i`). The two oldest required candles (`i−1446` and `i−1445`) are read by no rolling window; they are a deliberate buffer from the formula 1,440 + 2×3 = 1,446, kept so that the true-range and ATR values at the start of the baseline are also computed on contiguous data. No window index and no constant is changed by this note.
- **24h quote-volume gate:** quote volume of candles `i−287 … i` (288 candles).
- **15m context (condition 4):** the last 15m candle whose close time is at or before the decision time, and its EMA20 (EMA over the 15m series, valid from 60 candles). Stated limit: gaps in the 15m series are not tested by the 5m gap-free rule; a missing 15m candle would make that context older than usual. This limit is kept as locked and reported; it is not changed here.
- A unit test records which indices `evaluate_signal` actually reads and checks the first and last indices above.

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

**Round-trip cost: exact formulas.** Notation: `N` = order notional (50 margin × 5 = 250 USDT in the primary test), side sign `s` = +1 long, −1 short, `f` = taker fee = 5 bp, `h` = assumed spread = 2 bp, `σ` = base slippage = 2 bp, `m` = stop slippage multiple = 1.5. All in basis points of price, `ref` = open of the entry 1m candle.

- *Entry (market):* fill = `ref × (1 + s·(σ + h/2)/10⁴)`; entry cost = σ + h/2 = **3 bp**; fee `f` on `qty × fill`.
- *Normal market exit* (take-profit trigger, time exit, stale exit): exit price = `level × (1 − s·(σ + h/2)/10⁴)`; exit cost = σ + h/2 = **3 bp**; fee `f` on `qty × exit`. (`level` = TP price, or the 1m close for time and stale exits.)
- *Stop-market exit* (stop and break-even stop): exit price = `stop × (1 − s·(m·σ + h/2)/10⁴)`; exit cost = m·σ + h/2 = **4 bp**; fee `f`.
- *Funding (sign convention, Binance perpetuals):* at each settlement the payment is `position notional × funding rate`. If the rate is **positive, longs pay and shorts receive; if negative, shorts pay and longs receive.** The signed cost charged to a trade is `s × rate × qty × fill` summed over each settlement time in (entry, exit] (positive = the position pays, negative = it receives): long and rate +0.1% → cost; short and rate +0.1% → income; long and rate −0.1% → income; short and rate −0.1% → cost. The simulator uses the entry fill instead of the mark price at settlement (an approximation). A settlement counts only if its time `t` satisfies `entry < t ≤ exit`: a settlement exactly at the entry instant, or after the exit, is not charged; one exactly at the exit instant is charged. Funding enters P&L exactly once, as this term. The planning cost `C` has no funding term in the primary test, because the gate refuses any entry with a settlement inside the 30-minute maximum hold, so none is expected; if one were crossed it is charged here, not in the plan. (Correction of v3: the formula for `C` had a `+|funding|` placeholder that is always 0 in practice; it is removed from the text.)
- *Realized P&L* = `s·(exit − fill)·qty − f·qty·(fill + exit)/10⁴ − funding`. Slippage and spread are inside the fill prices; fees are charged separately; nothing else is subtracted. So, as a share of price, a TP trade costs about 3 + 3 + 5 + 5 = 16 bp and a stop trade about 3 + 4 + 5 + 5 = 17 bp.
- *ATR/cost gate scenario* (planning estimate, not charged to P&L): market entry, taker both legs, FULL spread `h`, entry slippage `σ`, and the STOP-style exit slippage `m·σ`: `C = (2f + h + σ + m·σ)/10⁴` = (10 + 2 + 2 + 3) = **17 bp = 0.0017**. This is the conservative scenario (the stop exit is the more expensive one). The gate passes only if `ATR% ≥ 2 × C = 0.0034`, where `ATR% = ATR(5m, Wilder) / close of the decision candle` (not the entry fill). The same `C` sizes the plan (target and stop distance include cost) and the position size; it is never added to P&L a second time. Unit tests check the 17 bp composition, the gate boundary at 0.0034, the 3 bp / 3 bp / 4 bp entry and exit costs, and that realized P&L equals price difference minus fees and nothing more.

**Primary test: both legs are taker.** Market entry pays the taker fee (5 bp) and every exit pays the taker fee (5 bp): stop-market, take-profit-market, time exit and stale exit are all market orders, even when the entry was a limit order. No maker fee appears anywhere in the primary test. The maker fee (2 bp) is used only in the separate limit-entry sensitivity, and only for the entry leg, which also adds the partial-fill and no-fill model. A unit test checks both statements. Fee rates are assumptions, to be replaced by the real account rate for live. Base slippage 2 bp, stop slippage ×1.5, half the spread at each market fill. Funding from real rates if a settlement is crossed (the gate should prevent it). Sensitivities, reported but not decision-bearing: extra slippage +5 bp, spread 4 bp, 1-minute entry delay, limit entry (maker fee, partial-fill model, no fill unless price trades through).

## 8. Count phase, before any outcome

Using `count_events` only (it returns counts, never returns or R). TRAIN count of valid events < 300 → the study stops as **INSUFFICIENT_SAMPLE**. Thresholds are not loosened to reach 300.

## 9. Primary test and decision rule (one test: market entry, delay 0, all sensitivities excluded)

TRAIN must satisfy all of: N ≥ 300; mean net R > +0.05 with the day-cluster bootstrap lower bound (2.5%) > 0; profit factor ≥ 1.10; positive mean in at least 2 of 3 walk-forward folds (4 equal parts, fold j scores part j+1, 2-day embargo); no symbol above 10% of events; mean net R still > 0 after removing the 5 best symbols; the event mean beats both controls.
VALID (single use): N ≥ 100, mean net R > 0, profit factor ≥ 1.05.

**Controls (exact definition).** Both are generated for the same symbols and the same evaluated split (TRAIN controls use only TRAIN decision times; VALID controls only VALID times; nothing outside the window is ever sampled).

(a) *Random entry* — one random trade per EVENT trade, built like this:
- Same symbol and same UTC hour of day as the event's decision time, and the same direction as the event (so a market drift in the window cannot favour the signal).
- Candidate pool: 5m decision candles inside the split window, same hour of day, with the same gap-free history the signal needs (1,447 consecutive 5m candles, the very same function as for events), outside ±12 candles (±1 hour) of any event of that symbol, and not within 12 candles of an already chosen random entry (the live signal-cooldown constant), so random trades do not overlap or cluster.
- Candidate order uses no random-number generator, so it does not depend on the Python version: each candidate gets the key `SHA-256("c20-random-v1|{seed}|{symbol}|{split}|{event_decision_ms}|{candidate_decision_ms}")` (UTF-8, lower-case hex, `seed` = 20, `split` = `TRAIN` or `VALID`, times = UTC milliseconds of the decision), candidates are sorted by this key ascending, and the first candidate that passes the SAME entry gates (24h volume, spread, slippage, ATR/cost, funding window) is used. Events are processed in time order. The same plan, sizing, costs, stops, targets and exits (`execute`) apply as for events.
- The 1m timing check and the signal de-duplication do not apply to random entries (the event side is filtered more heavily, so this cannot favour the signal).
- Count matching: exactly one random trade per event. If no candidate passes for an event, that event stays unmatched and is reported; nothing is invented. If either control has fewer than 90% as many trades as the TRAIN events, the control is declared not comparable and the verdict cannot be `EDGE_IN_HISTORICAL_DATA_ONLY` (`controls_comparable: false`).
- Seed 20 is fixed in advance and is not changed after any result is seen; a single draw is the decision-bearing control (its sampling noise is accepted and stated). The seed, symbol, split, event time and candidate time all enter the hash, so each event gets an independent order, TRAIN and VALID draws differ, and the same inputs always give the same sample (a golden test vector is in the tests).
- **Balance report (always produced with the control, before any verdict).** Events versus random entries by LONG/SHORT, UTC hour, UTC day of week and symbol: counts, shares and the total-variation distance (½ Σ|share difference|, 0 = identical). Side, hour and symbol are matched by design, so their distance should be 0 for the matched pairs; day of week is not matched and its distance is reported as a check for hidden bias. This report does not change the decision rule. (The day-cluster bootstrap in the statistics still uses Python's seeded generator for resampling; the Python version is recorded in the final report.)

(b) *Reverse direction* — the same decision time, the opposite direction, the same gates, plan, costs and exits; no timing check.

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

## 14. Addendum reference (added after the v4 lock)

Addendum 1 (`c20-scalp-onkayit-addendum-1.md`, SHA-256 `0e92d38b25757159d3827f5a4a48c57fef088fee766049d11ab473df285b6ca2`) states the primary test execution assumptions (no tick rounding, no lot-step rounding, no minimum-notional filter, because no historical exchange metadata exists) and eight hypothetical stress sensitivities that are reported separately and never decide anything. It changes no rule of sections 0 to 13. The v4 text before this section is archived byte for byte as `c20-scalp-onkayit-v4-locked.md` (SHA-256 `1115dec4e92f0532f1287621eae33b6082dc481f80d917bebd7d17544811294e`); that hash is kept and not replaced. Hash history: `c20-hash-history.json`.
