# KAIS FARMER — Feasibility Audit: Four Open Items (final)

Date: 2026-12-16. Read-only audit. No data was downloaded except ONE 372 KB sample file (item 4). No strategy code, no simulation, no parameter selection, no orders, no production or live-gate changes. C20 NO_EDGE stands. C20 VALID, C14 OOS, C19 sealed, and 2026-10-01…2026-11-09 are untouched. No new protocol is prepared or locked.

Evidence files in this folder: `symbol_table.csv` (100 symbols), `analist30_listing.json`, `universe_monthly.json`, `KAIS_NEW_STRATEGY_DATA_FEASIBILITY.md`.

## Item 1 — C1–C13 past data usage

### 1.0 Windows folder `C:\Users\ahmtt\kaistrade-data` — NOT INSPECTED
`get_device_info` and `device_list_dir` both returned "The device this session is bound to is not connected to the bridge" (tried twice, the last time just before writing this). **I did not see the folder and make no claim about its contents.** Everything below comes from code, manifests and Git history (2,260 commits, unshallowed). The cloud work paths (`/home/claude/work/...`) that C12–C17 used no longer exist. A missing download record does not prove the data was unused, so the "never used" conclusions below are only as strong as the code evidence. To close this, the user should connect the desktop app and let me list the folder (file names, dates and sizes only).

### 1.1 What C1–C13 are
C1–C11 (adapter, store, engine, feed, confirm, margin, orchestrator, pnl, funding finality, api/view, runtime, e2e tests) are Farmer engineering stages. They read **no** historical market data. Only these two read data:
- **C12** `app/backtest_farmer.py`, `backtest_farmer_cli.py`: 15m/1h/4h, mark, funding. Defaults `--start 2026-03-01 --end 2026-10-01`; symbols BTC, ETH, SOL, BNB (from `backtest_download.py`).
- **C13** `farmer_edge_diagnosis_cli.py`: same data and window.

C14–C19 (not asked for, but they bear on the periods):
- C14–C18: 4 symbols, 15m. C14 nominal TRAIN 2025-04…2026-01, VALID 2026-01…06, OOS 2026-06…10. A code comment says the archives actually available were 2025-03…09 and 2026-03…09. C18 also used funding, metrics and liquidations.
- C19/C20: 100 symbols, windows 2025-03…09 and 2026-03…05 (`/home/claude/c20-data`, which holds nothing else).

### 1.2 Period ledger: before 2025-03
| Study | Symbols | TF | Window | Status |
|---|---|---|---|---|
| Donchian holdout (`donchian_holdout.py`, `screen_*`) | 8 (BTC ETH SOL BNB XRP DOGE ADA AVAX) | 15m (+1h/4h derived) | 2020-10…2023-06 (TRAIN/VAL/TEST) | **Used** |
| Original v2 / F2 / prescreens | same 8 | 15m | 2020-10…2022-09 | **Used** |
| Stage 3–6b / regime / holdout | same 8 | 15m/1h/4h + mark + funding | 2023-06…2026-09 (TEST 2023-10…2024-07 consumed) | **Used**, including warmup |
| Analist V2 | 30 (below) | 15m OHLCV | 2020-10…2026-04 (walk-forward from 2022-01) | **Used** (dev data; the pre-registration itself says the bloc counts as used) |
| C12/C13 | 4 | 15m/1h/4h | 2026-03…09 only | not in this period |
| C14–C18 | 4 | 15m | 2025-03…09, 2026-03…09 only | not in this period |
| C19/C20 | 100 | 1m/5m/15m | 2025-03…09, 2026-03…05 | not in this period |

Never used per code evidence: 1m, 5m and bookTicker/aggTrades/bookDepth for **any** symbol in any period; and 15m for the 70 C20 symbols outside the Analist 30. "Downloaded but not read" cannot be shown without the Windows folder.

### 1.3 Period ledger: 2025-10-01…2026-02-28
| Study | Symbols | TF | Status |
|---|---|---|---|
| Stage 5/6 (TRAIN 2024-07…2026-01, VALIDATION 2026-01…2026-10), `download_independent_block.py` SEEN range 2023-06-01…2026-10-01 | 8 | 15m/1h/4h + mark + funding | **Used** |
| Original "NEW_WINDOW" 2024-07…2026-10 (marked PARTIALLY_CLEAN) | 8 | 15m | **Used** |
| Analist V2 (to 2026-04) | 30 | 15m | **Used** |
| C14 nominal TRAIN/VALID cover these months | 4 | 15m | **Nominal only**: the code comment says archives for these months were not available/used. Treat as "possibly downloaded, not read". |
| C15–C19, C20 | — | — | **Not used** (data ranges 2025-03…09 and 2026-03…05) |

So 2025-10…2026-02 is **not clean** for the 30 Analist symbols (8 of them in more depth). It looks clean for the other 70 C20 symbols and for 1m/bookTicker/aggTrades data of every symbol. The market-wide price path (BTC) was seen, so a common-factor leak remains.

## Item 2 — Analist V2 universe (30) vs C20 universe (100)
Source: `backend/analyst_v2_research.py`, `studies/analist-v2-yon-onkayit-v2.md` §3.3.
BTC ETH SOL BNB XRP DOGE ADA AVAX LINK LTC DOT TRX BCH NEAR SUI APT ARB OP FIL ATOM ETC UNI AAVE INJ TIA SEI WLD 1000PEPE ENA HBAR (all `…USDT`).

- **All 30 are inside the C20 universe** (`c20-universe-v2`). Overlap 30/100; pool outside Analist = 70.
- Full per-symbol table (Analist use, 8-symbol group, 4-symbol group, first/last 1m month, bookTicker range, availability per H1 window, funding): `symbol_table.csv`.
- Availability counts (full monthly 1m coverage of the window; of 100 / pool 70 / Analist 30):
  - Dev 2023-05…2024-03: 40 / 14 / 26 (all 40 also have bookTicker).
  - Validation 2024-04…2025-02: 61 / 31 / 30.
  - Final 2025-10…2026-02: 99 / 69 / 30 (funding complete: 94 / 64 / 30).
  - Pool symbols with all three windows: **13**.
- Earlier-study use: 8 symbols (first 8 of the list) = Stage/Donchian/Original; BTC, ETH, SOL, BNB = C12–C18; all 100 = C19/C20.
- Open inconsistencies: (a) `analist-v2-k-sabit.json` says "coins: 20" while code and pre-registration say 30; (b) `c19-hareket-devam-onkayit.md` says Analist covered 4 coins. I took the code (30) as authoritative. Both statements need a correction note, not a rewrite of locked files.
- Survivor bias: the Analist list was picked from today's liquid coins (its own stated limitation); the C20 universe was chosen on 2025-03 volume.

## Item 3 — 2026-10-01…2026-11-09
Why Analist K2 reserved it (`analist-v2-yon-onkayit(.md/-v2.md)`, K2, §4, U7):
- K2: 2026-05-01…2026-10-31 may not be used for model selection or hyperparameters, and not even for final training. The model trains only through 2026-04-30.
- §4: "2026-11-01…S−1" (registration to forward-test start S) is also unused.
- Purpose: keep the months before the forward test clean for an independent forward test of at least 90 (up to 180) days (K1). The 7-month gap is a deliberate conservative choice (U7).
- The user later decided no forward test/VPS (`analyst_v2_research.py` header, 2026-11-04 14:06); the Analist report says no independent test was done.
- Where it sits: 2026-10-01…10-31 falls inside K2; 2026-11-01…11-09 in the "unused" block; C19 sealed starts 2026-11-10. The Stage/holdout SEEN range ends at 2026-10-01 (exclusive), and C12/C13 end 2026-10-01. No study I found read 2026-10 or later.
- Decision: **excluded from H1, H2, H3 and every dev/validation use.** 2026-11-10 onward untouched. Any future H3 forward test needs a new protocol and separate approval.

## Item 4 — Big-data download cost (nothing downloaded except one sample)
Sizes are exact compressed sizes from S3 listings (`<Size>`), for the three H1 windows. Uncompressed size and time are estimates.

| Dataset | Window | Files | Compressed (all 100 symbols that have it) | Pool-70 only |
|---|---|---|---|---|
| bookTicker (monthly files) | dev | 509 (57 symbols) | **466.7 GB** | 117.5 GB (28 symbols) |
| bookTicker | val (only 2024-04) | 57 | 0.66 GB | 0.26 GB |
| bookTicker | final | 0 (does not exist) | — | — |
| aggTrades (monthly) | dev / val / final | 511 / 814 / 470 | 54.4 / 110.2 / 33.3 GB | 15.4 / 54.2 / 12.5 GB |
| bookDepth (daily) | dev / val / final | 15,318 / 24,084 / 14,082 | 6.7 / 10.7 / 6.3 GB | 2.6 / 6.2 / 4.3 GB |

Single-symbol scale (BTC): bookTicker dev 53.5 GB (11 files); aggTrades 5.1 / 6.2 / 3.6 GB; bookDepth 0.16 / 0.15 / 0.07 GB.

Sample inspected: `AAVEUSDT-bookDepth-2023-06-12.zip` (372,688 B → 1.52 MB CSV, ratio 4.1×). Format `timestamp,percentage,depth,notional`; 2,844 snapshots of about 30 s, each with 10 percent levels (±1…±5%). It is aggregate depth within 1–5% of price, not order-book levels. It cannot give the best bid/ask spread or queue position.

Estimates (not measured, treat as ±50%): uncompressed ≈ 4–8× compressed. bookTicker dev all-symbol ≈ 2–4 TB uncompressed; aggTrades all windows 200 GB zip ≈ 1–1.5 TB; bookDepth ≈ 24 GB zip ≈ 100 GB. Time at 20–50 MB/s: bookTicker 467 GB ≈ 2.6–6.5 h on one stream, wait for a real throughput test; aggTrades 198 GB ≈ 1.1–2.8 h; bookDepth 24 GB ≈ 8–20 min plus 53k small requests. Disk: process one file at a time and delete after reduction, so the peak need is about the largest file (BTC bookTicker 2023-06 is 4.6 GB zip, 20–30 GB unpacked). Keeping everything raw is not feasible on this workspace.

Which hypothesis needs it:
- **H1 (exhaustion fade):** needs real spreads in the dev window only. bookTicker for the 40 symbols with full dev coverage is the true need, and a reduced copy (per-minute spread/mid) is enough. aggTrades is optional (taker flow); bookDepth is not needed.
- **H2 (passive/maker execution):** would need aggTrades or bookTicker to model queue fill. Even with them, fill realism is limited, which is why it was rated LIMITED.
- **H3 (15m/1h momentum):** needs none of them. The 1m/15m klines are enough.

## Final proposal — an independent and reliable H1 research split
Principle: the time ranges alone are not independent, because Analist (30 symbols), Stage 3–6b and Original (8) read 15m prices for 2020-10…2026-04. So independence has to come from **symbols plus time plus an untouched period**.

1. **Research universe = the 70 C20 symbols that Analist V2 never used** (not in the table's `analist_v2_30` column). The 8 earlier-study symbols are inside the Analist 30, so they are excluded as well. Treat the 30 as an optional later robustness set, never as validation.
2. **Development: 2023-05-16…2024-03-30**, pool symbols with full coverage and bookTicker (**14 symbols**, small; the only window with real spreads). Needs a decision on whether 14 symbols is enough (see the design effect of about 8 in C20).
3. **Validation: 2024-04-01…2025-02-28**, pool symbols with full coverage (**31**). Costs fixed from the C20-style constant model (3.0 bp entry, 4.0 bp stop), as real spreads are absent here.
4. **Final single-shot test: 2025-10-01…2026-02-28**, pool symbols (**69**, funding complete for 64). Opened once, no re-run, no tuning after seeing it.
5. **Excluded and forbidden:** 2025-03…09 and 2026-03…05 (C20 TRAIN/VALID and C19 data), C14 OOS months (2026-06…09), 2026-10-01…2026-11-09, 2026-11-10+.
6. Embargo of at least 2 days at each boundary; point-in-time universe rebuilt per window (no 2025-03 volume ranking for earlier windows); BTC context features not allowed unless frozen in the protocol.
7. **Residual risks to state in the protocol:** the market-wide path (BTC) in 2025-10…2026-02 was seen through 8–30 symbols; the pool in the dev window is small (14); the Windows folder was not inspected, so a prior read of pool-symbol data cannot be fully ruled out. If the user prefers a cleaner final test, the only fully unseen period is 2026-11-10+ (C19 sealed, so it needs its own decision).

Stopping here. Awaiting separate approval for a new protocol, downloads or strategy development.
