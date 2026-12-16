# KAIS new-strategy research: data availability and protocol feasibility (H1, H2, H3)

Status: inventory and feasibility note only. No strategy was coded or simulated, no performance number was computed, no parameter was chosen, and no locked protocol was changed. No price or volume data was downloaded. What was read: file *listings* of the public archive (names and months only), four tiny funding-rate files (a header and format check, BTCUSDT 2022-06 / 2023-06 / 2024-06 / 2025-02 and DOGEUSDT 2024-06), and the repo's own records. Nothing from C20 VALID, C14 OOS or C19 sealed was read.

Hard exclusions (never allocated in any proposal below): **C20 VALID** (2026-04-13 … 2026-05-31), **C14 OOS** (2026-06-01 … 2026-09-30), **C19 sealed forward** (2026-11-10 onward), and **C20 TRAIN** (2025-04-13 … 2025-09-30, from which H1–H3 were derived, so it cannot validate them).

## 1. What the local archive and manifests contain

The workspace archive (`/home/claude/c20-data`, not in git, ~2 GB) was built by the C20 download step. Manifest: 4,000 expected files, 3,951 OK, 49 `MISSING` entries (the C20 data reference states 52 problems; the 3-file difference was not traced here).

| Item | Content |
|---|---|
| Months present | 2025-03 … 2025-09 and 2026-03 … 2026-05 only (10 months). |
| Universe | 100 symbols (`c20-universe-v2`, picked from 2025-03 volume). Universe hash `a8f6aa76…1fa5`, listing hash `f4887c92…dd4f99`. |
| Klines | 1m, 5m, 15m (no 1h locally). Missing: EOSUSDT (data ends 2025-05; 7 months × 3 intervals), nothing else. |
| Candle gaps | 1m: 15,296 missing of 43,755,840 expected (0.035%); 5m: 3,059 of 8,751,168; 15m: 1,019 of 2,917,056. No duplicates, no off-grid timestamps. |
| Funding | 972 present, 28 missing (BNX, VIDT, 1000X, AI16Z, MKR, OM, NEIROETH, VINE; mostly 2026-03…05 months). Interval column present (1/2/4/8 h). |
| Spread, order book, trades | **None locally.** |

Consequence: everything below that is not in these 10 months must be downloaded in a later, separately approved step. Integrity is checked by ZIP `.CHECKSUM`; the existing loader refuses any month ≥ 2026-06.

## 2. What the public archive offers (listing only, checked 2026-12-16)

Per-symbol listings for the 100 C20 symbols (full table in `universe_monthly.json`; first/last month and file count per dataset):

| Dataset (USDⓈ-M) | Coverage found |
|---|---|
| klines 1m / 5m / 15m / 1h (monthly) | From 2020-01 (11 symbols) up to 2026-11; no month holes inside any symbol's range (0 of 100 symbols). Symbols listed later start later. |
| fundingRate (monthly) | Same start dates as klines; header includes `funding_interval_hours` in all five files I opened (2022-06 … 2025-02), so interval changes are recoverable. |
| markPriceKlines 1m (monthly) | Same span as klines. |
| aggTrades, trades (monthly) | Same start dates as klines (a few `trades` from 2019-09), through 2026-11. Tick-level executed trades, **no own-order queue information**. |
| **bookTicker** (best bid / ask, tick-level) | **Only 2023-05-16 … 2024-03-30 (daily, 320 days for BTC/ETH/DOGE/SOL/NEAR/AAVE) plus monthly files to 2024-04.** 57 of the 100 symbols have it (49 from 2023-12 or earlier, 40 from 2023-06 or earlier); 43 have none. After 2024-04 there is **no historical spread series**. |
| **bookDepth** (daily) | 2023-01-01 … 2026-12-15 (e.g. BTC 1,441 days). Format not verified in this session (not downloaded). Binance publishes it as depth snapshots in percentage bands around the price, which would be far too coarse for the protocol's 5 bp depth; **must be verified before any reliance**. |
| metrics (OI, long/short ratios, 5 min, daily) | From 2020-09 (BTC) / 2021-12 (most) to 2026-12-15. Not needed by H1–H3 as defined. |

Number of the 100 current C20 symbols with continuous monthly data in a window (survivors only; a window's own symbols must be rebuilt point-in-time, see below):

| Window | symbols with 1m/5m/15m/1h | with funding | with aggTrades |
|---|---|---|---|
| 2021-01 … 2022-12 | 26 | 26 | 26 |
| 2023-06 … 2025-02 | 40 | 40 | 40 |
| 2024-03 … 2025-02 | 57 | 57 | 57 |
| 2025-10 … 2026-02 | 99 | 94 | 93 |

Survivorship: the C20 universe was selected on 2025-03 volume, so it only contains symbols that were liquid then. Any earlier window needs a **new point-in-time universe** (e.g. top 100 by the previous month's volume, listing delisted symbols too; the archive directory includes them). That is a protocol deliverable, not something to reuse from C20.

Data-quality risks to resolve in the protocol step, not here: tick/lot/min-notional history does not exist in the archive (same limitation as C20, addressed there with Addendum 1); EOS-type truncated symbols; the 2023-11-10 03:45 UTC missing mark-price candle already documented in Stage 6b; pre-2025 gaps are unmeasured for 1m/5m.

## 3. Which periods were already used (compared with repo records, not file dates)

Source: protocol / plan / report files in `backend/studies`, research modules in `backend/app/research`, and `farmer_entry_research.py`. I could not see the user's local Windows archive (`C:\Users\ahmtt\kaistrade-data`), the studies C1–C13 (referred to but not in the repo), or the Analist V2 research branch. A "no record" below therefore means "not found in repo records", not "proved unused".

| Study | Data and timeframe | Period touched |
|---|---|---|
| Donchian independent holdout | 8 symbols (BTC, ETH, SOL, BNB, XRP, DOGE, ADA, AVAX), 15m | 2020-10 … 2023-06 (TRAIN 2020-10…2022-01, VAL 2022-01…09, TEST 2022-09…2023-06) |
| Stage 3–6b regime / holdout | same 8 symbols, 15m + mark price + funding | archive 2023-06 … 2026-09; TEST (sealed holdout, consumed) 2023-10-01 … 2024-07-01; TRAIN 2024-07 … 2025-12; VALIDATION 2026-01 … 2026-09 |
| Original v2 / F2 / component and feature diagnosis | same 8 symbols, 15m | 2020-10 … 2022-09 and "NEW_WINDOW" 2024-07-01 … 2026-10-01 (marked `PARTIALLY_CLEAN`) |
| Analist V2 direction | 30 USDⓈ-M perps (`k-sabit.json` says 20 coins for its k window), 15m OHLCV, 1h/4h/24h horizons | 2020-01 … 2026-04 (walk-forward 2022-01 … 2026-04); 2026-05 … 2026-10 declared not usable for model selection (K2); 2023-06 … 2023-09 judged **not** clean (K3) |
| C14 / C15 / C16 / C17 / C18 / farmer entry research | 4 large coins (C16–C18) and the 2025–2026 archive, 15m | TRAIN nominally 2025-04…2025-12 (actually 2025-04-13…09-30 in the archive), VALID 2026-01…05 (actually 2026-04-13…05-31), **C14 OOS 2026-06-01 … 2026-09-30 consumed** |
| C19 | 100 symbols, 15m, 2025-03…09 and 2026-03…05 | TRAIN 2025-04-13…09-30, VALID 2026-04-13…05-31, **sealed forward from 2026-11-10** |
| C20 | same 100 symbols, 1m/5m/15m | TRAIN 2025-04-13 … 2025-09-30 (read); VALID window reserved to C20 (not read); also used by my RCA |

Inconsistency to note: the C19 text says C16, C17, Analist V2 and C18 covered only four large coins, while the Analist report states 30 perpetuals. I take the broader reading (30) for contamination purposes.

Resulting status by calendar block, **for 1m / 5m based research (H1, H2)**:

| Block | Months | 1m/5m use found | 15m use found | Real spread data | Verdict |
|---|---|---|---|---|---|
| A | 2020-01 … 2023-05 | none | 8 symbols (Donchian, Original), Analist 30 | none | usable, few symbols (26 of today's 100 by 2021) |
| B | 2023-05-16 … 2024-03-30 | none | 8 symbols (Stage TEST consumed 2023-10…), Analist 30 | **bookTicker, 40–49 symbols** | usable for 1m/5m; best for cost calibration |
| C | 2024-04 … 2025-02 | none | 8 symbols (Stage TRAIN), Analist 30 | none (aggTrades only) | usable, 57 symbols |
| D | 2025-03 … 2025-09 | **C14–C20 TRAIN** | all | none | **excluded** (H1–H3 derived here) |
| E | 2025-10 … 2026-02 | none (archive had no such months when C14–C20 ran) | 8 symbols (Stage VALIDATION from 2026-01, Original NEW_WINDOW), Analist 30 | none | usable, 99 symbols; closest to today |
| F | 2026-03 … 2026-05 | C19/C20 | all | none | **excluded** (C20 VALID + warm-up) |
| G | 2026-06 … 2026-09 | — | C14 | none | **excluded** (C14 OOS) |
| H | 2026-10-01 … 2026-11-09 | unknown | Analist K2 "reserved" | none | **do not allocate** (reservation status unknown) |
| I | 2026-11-10 onward | — | — | none | **excluded** (C19 sealed) |

Honest limits: (1) "no 1m/5m use found" is a record-based statement; please confirm from your own logs that no earlier study loaded 1m/5m before 2025-03. (2) Blocks A–C and E were seen at 15m for 8–30 symbols, and the human researchers know the market history; the contamination is partial, not zero, and the protocol must say so (like `PARTIALLY_CLEAN` in the Original F2 plan). (3) A symbol-disjoint test would be stronger, but the Analist V2 symbol list is not in the repo, so symbol disjointness cannot be verified from here.

## 4. Statistical sizing reference (from C20 TRAIN, an assumption for new strategies)

C20 TRAIN trades had a net-R standard deviation of 0.91 and a day-cluster bootstrap half-width of 0.052 at N = 9,871, against 0.018 for a naive iid interval. The design effect is therefore about 8.3 (trades cluster inside market-wide days). With the same variance and clustering, 80% power to detect a true mean of +0.10 R needs about 5,400 trades, and +0.05 R about 21,700. These numbers are only a planning anchor; each hypothesis must re-estimate variance and clustering on its own development data before the protocol is locked. C20 produced about 58 events per day across 100 symbols.

## 5. H1 — Post-burst exhaustion fade

**Data sufficiency: good.** 5m burst detection, 1m reaction path and funding exist back to 2020 (symbol-dependent) with no month holes. aggTrades and trades allow checking the order of events inside a minute (stop versus target) and measuring the reversal size at second resolution. Up- and down-bursts can be measured separately; C20 already shows the asymmetry (SHORT bursts rebound, LONG bursts are flat), and the point-in-time universe gives enough events of both signs.

**Data quality:** 1m/5m gap rate in C20 months is 0.035%; pre-2025 gaps need a coverage run (not done here). Tick/lot history does not exist (as in C20).

**Cost-model reliability: moderate.** Fees are known (5 bp taker per leg assumed from the fee schedule). Spread and slippage have real quote data only in block B (2023-05-16 … 2024-03-30, bookTicker). A spread-widening-during-bursts factor can be calibrated there without looking at any return and then applied as a *model* to blocks C and E. The cost model for the final test remains an assumption, which must be stated and stressed.

**Can the reversal pay for the costs? What is needed to find out.** (a) mean post-burst reversal in bps against the measured round-trip cost (fees + spread + slippage), per direction, on the development block; (b) the distribution of intra-minute order of high/low from aggTrades for the stop/target tie; (c) real spread at the burst time (bookTicker, block B) to see whether spread explodes exactly when the fade would enter. C20's REVERSE control had a pre-cost +0.080 R against a cost of 0.46 R per trade, so the reversal must be about six times larger than in that control, or be reached with a much cheaper cost structure, to matter.

**Independent periods (1m/5m, point-in-time universe):**
- Cost calibration only (no returns): bookTicker 2023-05-16 … 2024-03-30.
- Development: 2023-05-16 … 2024-03-30 (about 320 days, 40–49 symbols).
- Walk-forward inside development: four equal parts, three folds, 2-day embargo (same scheme as C20).
- Validation (one look): 2024-04-01 … 2025-02-28 (11 months, ≈57 symbols).
- Final untouched test (one look): 2025-10-01 … 2026-02-28 (151 days, ≈99 symbols).
- Not used: 2025-03 … 2025-09 and 2026-03 … 05 (C20) and everything from 2026-06.
- Minimum sample: N ≥ 300 as a floor, but for a real conclusion about +0.10 R, about 5,400 trades in the final test is the planning figure. If H1's burst rate is similar to C20's (≈58/day at 100 symbols), 151 days give ≈ 8,700 events, enough for ≥ 0.10 R, not for 0.05 R. Treat that as an order of magnitude, since H1's event definition is not fixed yet.
- Contamination risk: blocks B, C, E were seen at 15m for 8–30 symbols; the market-regime knowledge of the researcher is also a leak. Say so in the protocol.

**Main technical obstacles:** point-in-time universe construction with delistings; bookTicker volume (tick-level daily files are large, a download plan and size estimate are needed); cost model beyond 2024-03 is modelled, not measured; funding interval changes.

**Decision: FEASIBLE** (data and independence are adequate; the cost model is partly modelled; economic viability is unknown and is what the test would decide).

## 6. H2 — Pullback entry with cost-aware passive execution

**Data sufficiency for realistic fills: limited.**
- Available: aggTrades and trades (executed trades with price, size, aggressor side) from 2020 on; bookTicker (best bid/ask) only 2023-05-16 … 2024-03-30; bookDepth daily 2023-01 … (coarse, format unverified); 1m candles everywhere.
- Not available anywhere in the archive: queue position, the order-book state between snapshots, and the effect of the strategy's own order on the book. No historical record of real maker fills for this account exists in the repo.

**What this implies.** A limit buy at price P can be bounded, not measured:
- *Optimistic fill:* filled if any trade prints at ≤ P (touch-fill). This overstates fills and ignores queue priority.
- *Pessimistic fill:* filled only if trades go through P by a margin, or if cumulative executed volume at P exceeds an assumed queue ahead (needs a pre-registered queue assumption such as "we are last in the queue at best bid").
- The truth lies between the two. The protocol must report both results and the fill rate of each, and may only call the strategy viable if it survives the pessimistic version. Adverse selection (fills concentrate where price keeps going against us) is partly measurable from aggTrades (what happened after a trade-through) but not for orders that would have rested without trading through.

**Maker fee assumption versus real fill rate (how to separate them).** Report three separate things: (1) the fill rate under each fill model, (2) the result of the filled trades only, and (3) the result of the *missed* trades (what they would have earned at market), since missing the best trades is the main cost of passive entry. The maker-fee saving (2 bp instead of 5 bp per leg, ≈ 0.07 R) must never be credited on trades that the pessimistic model would not have filled. A user-supplied maker-fee tier and BNB discount status must be pinned to a written number before the test.

**Independent periods:** same blocks as H1 (the fill model needs aggTrades, which exist for all of them); cost calibration of spread only in block B.
- Development: 2023-05-16 … 2024-03-30; validation: 2024-04-01 … 2025-02-28; final: 2025-10-01 … 2026-02-28 (one look each).
- Minimum sample: as H1, but counted on *filled* trades, and a fill rate below about 30% would shrink N sharply; at 8,700 events and a 40% fill rate, N ≈ 3,500 filled trades, below the planning figure for +0.10 R under C20 variance.
- A small shadow-mode (live data, no orders) fill study could measure real fill behavior later, but that is outside this phase.

**Main technical obstacles:** no queue-position data; coarse depth; bookTicker ends 2024-03-30 (so spread at the final test is modelled); aggTrades for 100 symbols over 3 blocks is very large (tens to hundreds of GB; needs a size estimate and a symbol subset); H2 and H1 take opposite sides of the same burst (continuation vs fade), so their results are not independent evidence.

**Decision: LIMITED** (data to bound fills exists; data to *measure* maker fills does not; the conclusion can only be an interval, and a positive result is possible only if it holds under the pessimistic model).

## 7. H3 — Lower-frequency momentum (15m / 1h)

**Data sufficiency: ample.** 15m and 1h klines exist from 2020 (11 symbols) through 2026-11; far more than 12 months in every block; funding with interval column back to at least 2022-06; mark price and metrics available. Local workspace has no 1h and no pre-2025-03 data, so a download is required.

**Funding sufficiency: adequate.** Funding records have the interval column in all sampled years, 28 of 1,000 funding files are missing in the C20 months (mostly 2026-03…05, not in a proposed window except for a few symbols), and multi-hour holds make funding matter, so unknown funding must reject the trade (same rule as C20).

**Independence: the weakest of the three.** 15m/1h is exactly what Stage 5/6, Donchian, Original, Analist V2 and C14–C19 used, on 8 to 100 symbols and across 2020-10 … 2026-09. Every block with 15m/1h data has been seen for at least 8 symbols and, for Analist, for ~30 symbols through 2026-04. The Stage 6 TEST (2023-10-01 … 2024-07-01) is consumed. Prior evidence is relevant: Analist V2 found a small statistically real 1h directional signal and, after 16 bp round-trip costs, −6.1 bp [−18.7, +5.0] at 1h and +9.2 bp [−14.9, +36.1] at 4h, i.e. no cost-surviving edge distinguishable from zero at those horizons in 2022 to 2026-04 on 30 symbols (the 4h point estimate is positive but its interval covers zero). H3 needs an economically different mechanism than that study, otherwise it repeats a negative result.

**Cost-model reliability: good for fees and funding, easier than H1.** At 1h horizons spread and slippage matter far less relative to the stop (the point of H3), and real funding is in the archive. Sensitivity to wide cost assumptions is therefore low.

**Sample need:** unknown until the trading frequency is defined. Trades per day for a 1h momentum rule are far lower than C20's 58/day, so a long window is needed: roughly 12 months of development and 12 months of validation, and the clustering factor (8.3 in C20) should be re-estimated on development data.

**Proposed windows (15m/1h, symbol-disjoint where possible):**
- Development: 2021-01 … 2022-12 (24 months, 26 of today's symbols plus delisted ones; includes both a bull and a bear regime). Walk-forward: four equal parts, three folds, embargo = the longest holding period + 2 days.
- Validation (one look): 2024-04-01 … 2025-02-28 (11 months, 57 symbols).
- Final: **no fully independent historical window exists** for H3. Two options: (a) 2025-10-01 … 2026-02-28 (151 days, 99 symbols) labelled `PARTIALLY_CLEAN` (Analist walk-forward and Original / Stage 5–6 saw it at 15m for 8–30 symbols), or (b) a **forward** test on data after the protocol freeze, which needs your decision because calendar time from 2026-11-10 is covered by the C19 sealed forward evaluation. I recommend (b) with a start date and an end date written before the freeze, and (a) only as a secondary, clearly labelled check.
- Excluded for H3: 2025-03 … 2025-09 (C20 TRAIN, hypothesis source), 2026-03 … 05, 2026-06 … 09 (C14 OOS), 2023-10 … 2024-06 for the 8 Stage symbols (consumed holdout), and ≥ 2026-11-10.

**Main technical obstacles:** independence; no evidence yet of a pre-cost edge (the only C20 hint is weak: LONG +1.2 bp at +15 min, and bursts aligned with the 24 h trend losing less); an economically different mechanism than Analist V2 is required; holding periods over several hours bring funding and overnight gap risk into the stop distance.

**Decision: LIMITED** (data fully feasible; independence and prior negative evidence limit what a test can prove).

## 8. Summary

| | Data sufficiency | Data quality | Independent test period | Cost-model reliability | Main obstacles | Decision |
|---|---|---|---|---|---|---|
| H1 | high | good (0.035% gaps in C20 months; pre-2025 not yet measured) | 2023-05-16…2024-03-30 dev; 2024-04…2025-02 validation; 2025-10…2026-02 final | moderate (real spread only until 2024-03) | point-in-time universe; spread at burst; size of tick data | **FEASIBLE** |
| H2 | medium | good for trades, coarse for depth | same blocks | low for maker fills (bounds only) | no queue data; pessimistic-model dependence; large aggTrades | **LIMITED** |
| H3 | high | good | dev 2021–2022, validation 2024-04…2025-02, final only forward or `PARTIALLY_CLEAN` | good (fees, funding) | contaminated timeframe; prior negative result at 1h/4h | **LIMITED** |

## 9. Recommendation: research H1 first

H1 has the strongest direct evidence, the cheapest first question, and the cleanest data. Its core question (is the post-burst reversal larger than the round-trip cost, separately for up- and down-bursts?) can be answered on the development block before any strategy exists, and a negative answer ends the line at low cost. The data exists for three independent blocks for the same 1m/5m features C20 used, and real quotes exist in the development block to calibrate burst-time spread without looking at returns. H2 depends on the same event set but adds an unmeasurable fill problem, so it should wait for H1's result. H3 has the most data but the least independence and a prior negative result, so it should come last, and its final test should be forward-only.

Open decisions for you before a protocol is written:
1. Confirm from your own logs that no earlier study loaded 1m/5m data before 2025-03 or from 2025-10 to 2026-02.
2. Provide (or approve a search for) the Analist V2 symbol list, so symbol-disjointness can be checked.
3. Decide whether any calendar time from 2026-10-01 to 2026-11-09 (reservation status unknown) may be used, and how a forward test for H3 relates to the C19 sealed evaluation.
4. Approve a download size estimate for bookTicker / aggTrades / 1m before any download.

## 10. Reproduction and files

- `universe_monthly.json`: first month, last month and file count for each of the 100 symbols and each dataset (from archive listings).
- `daily_sample.json`: first day, last day and file count for bookTicker, bookDepth and metrics for 8 symbols.
- `archive_listing.py`, `archive_listing_universe.py`: the listing scripts used (HTTP listing only, no file downloads).
- Locked C20 protocol files and hashes were not touched.
