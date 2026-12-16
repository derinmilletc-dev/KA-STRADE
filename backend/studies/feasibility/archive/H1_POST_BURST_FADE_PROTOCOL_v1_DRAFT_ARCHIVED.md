> **ARCHIVED — superseded by `H1_POST_BURST_FADE_PROTOCOL_V2_DRAFT.md` (2026-12-16). Kept unchanged below for the record; do not use.**

# H1 — Post-Burst Exhaustion Fade: Research Protocol (DRAFT)

**Status: PREPARED. NOT LOCKED.** Version `h1-post-burst-fade-v1-DRAFT`, prepared 2026-12-16. The SHA-256 of this file and of `h1_protocol_constants_draft.json` will be computed only at LOCK, after separate user approval. Until then every value below can still be changed by the user, and by nobody else.

Approved by the user for protocol design only. In this step: no data downloaded, no performance test, no price or volume analysis, no strategy code, no parameter optimization, no change to C20, no production/live-gate change, no orders. C20 NO_EDGE stays. C20 VALID, C14 OOS, C19 sealed and 2026-10-01…2026-11-09 are never used.

Companion files: `h1_protocol_constants_draft.json` (machine-readable constants), `h1_symbol_lists_draft.json` (per-window symbols), `symbol_table.csv`, `KAIS_FEASIBILITY_AUDIT_FINAL.md`.

---

## 1. Question and hypothesis

After a strong, high-volume price move, does a counter-move occur that is large and repeatable enough to pay realistic **taker** costs?

H1 is a separate research from C20. C20's continuation strategy is unchanged. H1 is a fade (counter-trend) rule, so it is not a tuned C20 variant.

How the thresholds were chosen: every value in section 5 is a round convention, set before any H1 analysis. No threshold was picked to repair C20's result or to fit any data. The author has seen the C20 TRAIN root-cause tables (2025-03…09 data). That knowledge motivated the hypothesis and is a disclosed influence, but the H1 windows do not overlap those months, and no H1 number was read from them. No H1 value may change after LOCK. A change means a new version and a new data inventory.

**Primary test uses realistic taker costs on both legs. No maker fill advantage is assumed anywhere in the primary test.**

## 2. Data split

| Phase | Decisions allowed | Symbols (pool = C20 universe minus Analist V2 30) | Spread source | Role |
|---|---|---|---|---|
| Development (DEV) | 2023-05-16 … 2024-03-30 | 14 | **Measured** (bookTicker) | Count phase, feasibility, first screening. Not a confirmation. |
| Embargo | 2024-03-31 … 2024-04-01 (2 days) | — | — | No decisions |
| Validation (VAL) | 2024-04-02 … 2025-02-28 | 31 | Assumed, frozen from DEV (§7) | Confirmation |
| Gap | 2025-03-01 … 2025-09-30 | — | — | Not used (C19/C20 TRAIN data) |
| Final test (FINAL) | 2025-10-06 … 2026-02-28 | 69 | Assumed, same value as VAL | One-shot decision |
| Forbidden | 2025-03…09 data as events, 2026-03…05 (C20 VALID), 2026-06…09 (C14 OOS), 2026-10-01…2026-11-09, 2026-11-10+ (C19 sealed) | — | — | Never read |

Rules:
- The user's window `2024-04-01` for VAL starts on the second embargo day, so the effective first decision is 2024-04-02. FINAL's first events start 2025-10-06 because the 5-day volume baseline must be built inside the window, not from September 2025 (C20 TRAIN data).
- Embargo ≥ 2 full days at each boundary. No position may be open across a window boundary; positions open at a window end are closed at the last 1m bar.
- Warm-up (ATR, 24h volume, 1440-bar volume baseline) creates no events and may only use data inside non-forbidden dates. DEV warm-up starts 2023-05-01 (kline files only); VAL warm-up may read the embargo days.
- Symbol lists are fixed per window by a deterministic rule: pool symbol, complete monthly 1m coverage of the whole window, and for DEV also complete bookTicker coverage. Lists are in `h1_symbol_lists_draft.json` (DEV 14, VAL 31, FINAL 69). The same symbol appears in different windows only at different times.
- Excluded from the main universe: the 30 Analist V2 symbols (BTC, ETH, SOL, BNB, XRP, DOGE, ADA, AVAX and 22 others, `symbol_table.csv`), which include the 8 used in Stage 3–6b/Donchian/Original and the 4 used in C12–C18.
- A symbol may only trade on a day if it passes the live-style gates at the decision minute: 24h quote volume ≥ 10M USDT (trailing, from 1m), listing age ≥ 30 days, spread gate (DEV measured spread ≤ 4 bp). The gates may reduce the symbol count further; the count is reported, never repaired.
- Note: the user's earlier figure of 69 final symbols is kept. Funding files are not needed for the primary run (§6.6), so the 5 symbols with incomplete funding files stay in.

## 3. Data to be used (nothing is downloaded now)

| Data | Windows | Size (compressed, exact from archive listing) | Needed for |
|---|---|---|---|
| 1m klines, monthly | DEV, VAL, FINAL + warm-up | ≈1.3 GB for all three windows | all events, stops, targets, exits |
| bookTicker, monthly files | DEV only, 14 symbols, 2023-05…2024-03 | ≈78.8 GB (153 files; full months, of which 2023-05-16…2024-03-30 is used) | measured spread in DEV |
| fundingRate, monthly | optional | tiny | sensitivity S6 only |
| aggTrades, bookDepth | not used | — | not needed by H1 |

Download is a separate approval. bookTicker must be reduced file by file (per-minute median relative spread) and the raw file deleted. Checksums are verified for every file.

## 4. Independence risks (to be repeated in the final report)

| Risk | Status | Handling |
|---|---|---|
| Common market factor (BTC) | **Not independent.** BTC and market-wide moves in 2023–2026 were seen in Stage 3–6b, Donchian, Original and Analist (30 symbols), including 2025-10…2026-02. The final test is therefore not fully independent. | Documented as an open dependency. No BTC feature is used in any H1 signal. BTC regime is a descriptive split only (§9, criterion F8). |
| Same-window symbols, other studies | The 30 Analist symbols are excluded. 15m reads for the 70 pool symbols in 2023-05…2026-04 are not found in code, but the Windows data folder (`C:\Users\ahmtt\kaistrade-data`) was not inspected, so prior use cannot be fully excluded. | Stated. |
| Time overlap with C20 | C20 TRAIN used 2025-03…09 and C20 VALID uses 2026-03…05 for all 100 symbols. H1 has no event there. | Gap and embargo. |
| Author exposure | C20 TRAIN root-cause tables were seen by the author. | Disclosed in §1. |
| Survivor bias | The C20 universe was chosen by 2025-03 volume. Symbols that were delisted before are absent. | Reported. Results are not extended to delisted symbols. |
| Small DEV universe | Only 14 symbols, with some thin names (volume gate may remove more). | §10 stopping rules. |
| Multiple looks | DEV → VAL → FINAL are three looks, each with fixed criteria, no re-run after seeing results. | Each phase runs once. |
| Day clustering | Cross-symbol events cluster on the same days. | Day-cluster bootstrap (§8). |

## 5. Parameter and threshold register (all fixed before analysis)

Candles: 5m bars aggregated from 1m. ATR = 14-period 5m ATR (Wilder). All times UTC.

| ID | Item | Value | Basis |
|---|---|---|---|
| P1 | Burst window | last 6 completed 5m bars (30 min) | round convention |
| P2 | Burst move | net move over the window ≥ 3.0 × ATR in one direction | round convention; the stricter side of a 2–3 ATR range because exhaustion needs an extreme move |
| P3 | Burst volume | sum of window volume ≥ 3.0 × (6 × median bar volume of previous 1440 bars) | round convention |
| P4 | Burst close | last burst bar closes in the top (up-burst) or bottom (down-burst) 30% of its range | round convention |
| P5 | Burst extreme | highest high (up) or lowest low (down) in the window | definition |
| P6 | Reversal start (trigger) | within 6 bars after the burst end, the first 5m bar that closes beyond the prior bar's low (up-burst) or high (down-burst), with no new burst extreme since the burst end | definition: price fails to extend, then breaks the last bar |
| P7 | Max retrace before entry | skip if price already retraced > 40% of the burst move at the trigger close | round convention |
| P8 | Entry | market, taker, at the open of the 1m bar after the trigger bar closes | no look-ahead |
| P9 | Direction | up-burst → SHORT; down-burst → LONG. Symmetric rules and values. | symmetric by design; LONG and SHORT are reported separately but not selected |
| P10 | Stop | burst extreme ± 0.10 ATR; stop distance must be 0.6–2.0 ATR from the entry fill, else skip | structural level; limits borrowed from C20's risk-geometry convention, not tuned |
| P11 | Target | 50% retracement of the burst move (burst start price to burst extreme) | round fraction |
| P12 | Reward gate | skip if (target distance − round-trip cost) / (stop distance + stop cost) < 1.2 | cost-aware gate, same value as C20's convention, unmodified |
| P13 | Max hold | 60 minutes; time exit at next 1m close, taker | round convention |
| P14 | Cooldown | 12 bars (60 min) per symbol after an entry, and one open position per symbol | avoids overlapping events |
| P15 | Funding gate | skip if a settlement falls inside the max hold (00/08/16 UTC; every 4h if interval unknown) | removes funding from the primary result |
| P16 | Liquidity gate | 24h quote volume ≥ 10M USDT, listing ≥ 30 days | live-gate parity |
| P17 | Taker fee | 5.0 bp per leg, both legs (stop, target, time exit are all market) | same as C20 primary |
| P18 | Slippage | 2.0 bp base per fill; stop exits 1.5× | same as C20 |
| P19 | Spread | see §7 | — |
| P20 | R definition | planned risk = entry fill to stop, × quantity; net R = net P&L ÷ planned risk; costs are not in the denominator | explicit |
| P21 | Position size | 50 USDT margin × 5 = 250 USDT notional (as in C20, so cost shares compare) | no effect on R |
| P22 | Bootstrap | day-cluster, B = 10,000, seed 21, 95% percentile CI | §8 |
| P23 | Embargo | ≥ 2 days at each boundary | §2 |

No grid, no search, no optimization. One frozen parameter set. If P1–P23 give too few events, the answer is to stop (§10), not to loosen anything.

## 6. Mechanics

6.1 Event: burst (P1–P5) detected at a 5m close; wait up to 6 bars for trigger (P6); if none, the event expires with no trade (counted).
6.2 Entry/stop/target/hold exactly as in P8–P13. Within one 1m bar, if stop and target are both touched, the stop is assumed first (conservative).
6.3 Exits: stop-market (stop slippage 1.5×σ), target-market, time exit — all taker.
6.4 LONG/SHORT symmetry: same thresholds, mirrored. Asymmetric results are reported only; changing to one side requires a new version.
6.5 Fill price: fill = ref × (1 + s·(σ + h/2)/10⁴); exits mirrored; fee 5 bp per leg.
6.6 Funding: primary result excludes funding by the P15 gate. S6 (sensitivity) charges funding on trades with a settlement inside the hold, using fundingRate files.
6.7 Time handling: no future data at decision time; the trigger bar must be closed; entry is the next 1m bar.

## 7. Cost model: measured vs assumed

| Item | DEV | VAL and FINAL |
|---|---|---|
| Fee | 5 bp/leg (assumed, public Binance taker rate) | same |
| Slippage | 2 bp (assumed) | same |
| Spread | **Measured**: median relative spread of the entry minute and the exit minute from bookTicker; missing → event rejected | **Assumed**, value frozen **before VAL is opened**: `max(2.0 bp, 75th percentile of DEV event-time measured spread, rounded up to 0.5 bp)` |
| Sensitivity | fixed-spread twin run (2 bp) for comparison | S1: 4 bp |

The measured and assumed results are reported side by side and labelled. Real spread is in DEV only. No maker/limit fills; no rebate.

## 8. Statistics

- Metric: net R per trade; also gross R, cost R, win rate, PF, drawdown in R.
- Day-cluster bootstrap on UTC days (all symbols' trades on a day move together), B = 10,000, seed 21, percentile 95% CI.
- Design effect, from C20 TRAIN: day-cluster half-width was about 2.9× the naive one (design effect ≈ 8.3), with sd of net R ≈ 0.91.
- Minimum detectable effect and sample (80% power, α 5%): about 5,400 trades for +0.10 R; about 21,700 for +0.05 R. These are planning numbers taken from C20, not a result for H1.
- Walk-forward: no parameter is fitted, so folds measure stability. Contiguous, equal-length, 2-day embargo between folds: DEV 3 folds, VAL 3 folds, FINAL 5 monthly folds.
- Controls (same events' dates, same costs, same exits, deterministic SHA-256-keyed ordering, seed 21, no random generator):
  - **RANDOM**: same symbol, same UTC day, random non-event decision minute, same ATR-based stop/target geometry, direction by hash.
  - **REVERSE**: same entry time, opposite direction (continuation), mirrored ATR geometry and costs.
  - **NAIVE_FADE** (diagnostic only): fade at burst end without the P6 trigger.
- Reported subsets, not selected: LONG vs SHORT, by symbol, leave-one-symbol-out (top 3 by trade count), BTC 24h up/down regime (descriptive), by month.

## 9. Success and failure decision table

Each phase is run once. A phase's criteria are all evaluated with no discretion.

**Stage DEV (screening, only decides whether VAL may be opened)**

| # | Criterion | Pass |
|---|---|---|
| D1 | Trades | ≥ 1,500 |
| D2 | Distinct event days | ≥ 120 |
| D3 | Symbols with ≥ 30 trades | ≥ 8 |
| D4 | Max single-symbol share of trades | ≤ 25% |
| D5 | Mean net R (measured spread) | > 0 |
| D6 | Measured event-time spread median | ≤ 3.0 bp |
| D7 | Beats RANDOM and REVERSE (mean net R difference) | > 0 each |
| D8 | Folds with mean net R > 0 | ≥ 2 of 3 |
| Result | All pass → `DEV_PASS` (VAL may be opened). Any of D1–D4 fail → `INSUFFICIENT_SAMPLE_DEV`. Mean net R ≤ −0.10 → `NO_EDGE_DEV`. Other fail → `DEV_FAIL`. In all non-pass cases VAL and FINAL stay closed. | |

**Stage VAL (confirmation)**

| # | Criterion | Pass |
|---|---|---|
| V1 | Trades | ≥ 3,000 |
| V2 | Event days | ≥ 250 |
| V3 | Max single-symbol share | ≤ 20% |
| V4 | Mean net R | > 0 |
| V5 | Day-cluster 95% CI lower bound | > −0.05 |
| V6 | Profit factor | ≥ 1.05 |
| V7 | Beats RANDOM and REVERSE (mean diff) | > 0 each |
| V8 | Folds positive | ≥ 2 of 3 |
| V9 | S1 (spread 4 bp) mean net R | > −0.05 |
| Result | All pass → `VAL_PASS` (FINAL may be opened). V1–V3 fail → `INSUFFICIENT_SAMPLE_VAL`. Mean net R ≤ 0 or CI upper < 0 → `NO_EDGE_VAL`. FINAL stays closed in all non-pass cases. | |

**Stage FINAL (decisive, opened once)**

| # | Criterion | Pass |
|---|---|---|
| F1 | Trades | ≥ 5,400 |
| F2 | Event days | ≥ 100 days with trades |
| F3 | Max single-symbol share | ≤ 15% |
| F4 | Mean net R | ≥ +0.05 |
| F5 | Day-cluster 95% CI lower bound | > 0 |
| F6 | Profit factor | ≥ 1.15 |
| F7 | Beats RANDOM and REVERSE: mean difference ≥ +0.05 and CI lower bound > 0 | each |
| F8 | Monthly folds positive ≥ 3 of 5; and mean net R > 0 in both BTC up and down regimes | both |
| F9 | Leave-one-symbol-out for top 3 trade-count symbols: mean net R > 0 | all |
| F10 | S1 (spread 4 bp) and S2 (slippage ×2) mean net R | > 0 each |
| Result | All pass → `H1_EDGE_CANDIDATE` — not a trading approval. It only permits a separate forward/shadow protocol, new approval required, because the BTC dependency (§4) limits independence. F1 fail with all other criteria computed → `INCONCLUSIVE_UNDERPOWERED` (cannot be promoted). Any F2–F10 fail → `H1_NO_EDGE`. | |

Sensitivity scenarios S1–S6, defined now and reported, never used to choose: S1 spread 4 bp; S2 slippage ×2; S3 entry delayed one more 1m bar; S4 LONG only; S5 SHORT only; S6 funding charged. Burst-threshold sensitivity is not run on FINAL.

## 10. Minimum sample and stopping rules

1. **Count phase first (after LOCK and download approval):** count bursts, triggers and trades per symbol/day on DEV, with no P&L opened. Counts are produced only from the event rules and the gates.
2. If DEV fails D1–D4, stop: `INSUFFICIENT_SAMPLE_DEV`. No loosening of any threshold, no added symbols, no longer window, no combining DEV with VAL. The user may separately approve a new version (for example adding the 30 Analist symbols as a different, non-independent set), which would need its own inventory.
3. 14 DEV symbols are too few for confirmation. DEV only screens. It can never produce an edge claim. D1 requires 1,500 trades, which gives a day-cluster half-width of about 0.13 R, so DEV cannot detect +0.10 R. This is accepted and written down.
4. VAL futility stop: after VAL fold 1 (about 3.7 months), if mean net R < −0.15 and the day-cluster 95% CI upper bound < 0, stop the VAL run, declare `NO_EDGE_VAL`, FINAL stays closed. No other early stopping or early success is allowed.
5. FINAL is evaluated once, after the full window. No interim looks.
6. Any data or code error that changes the result (such as a missing candle gap treatment) is handled by a pre-written rule: events with a missing 1m bar in the position's life are rejected and counted. No post-hoc patching of rules.
7. A lock failure (hash mismatch) or the use of a forbidden window = `INVALID_RUN`, results discarded.
8. Execution scope: research only. No order, no live gate, no production code. Any later shadow or Demo-trading step needs a separate protocol and approval.

## 11. Order of work after approvals (not started)

1. User reviews and edits this draft.
2. User approves LOCK; hash of this file and of the constants file is recorded.
3. User approves downloading (1m klines for 3 windows; bookTicker for 14 DEV symbols with reduce-and-delete).
4. Count phase on DEV, then the DEV decision, then VAL, then FINAL, each separately approved.

Stopping here. The protocol stays **PREPARED**.
