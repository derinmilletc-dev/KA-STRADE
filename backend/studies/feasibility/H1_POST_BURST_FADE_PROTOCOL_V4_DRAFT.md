# H1 — Post-Burst Exhaustion Fade: Research Protocol v4 (DRAFT)

**Status: PREPARED. NOT LOCKED.** Version `h1-post-burst-fade-v4-DRAFT`, prepared 2026-12-16. No hash is computed until LOCK, which needs separate user approval. Earlier drafts are kept and were not edited by this step: v1 in `archive/H1_POST_BURST_FADE_PROTOCOL_v1_DRAFT_ARCHIVED.md` (one banner line added earlier), v2 in `H1_POST_BURST_FADE_PROTOCOL_V2_DRAFT.md` (PR #1079), v3 in `H1_POST_BURST_FADE_PROTOCOL_V3_DRAFT.md` (PR #1080).

In this step nothing was downloaded, counted, simulated, backtested or optimized, and no hash was computed. C20 NO_EDGE stands. C20 VALID, C14 OOS, C19 sealed and 2026-10-01…2026-11-09 are never used. No production or live-gate code was touched. No orders.

Companion files: `h1_protocol_constants_v4_draft.json`, `H1_V3_TO_V4_CHANGE_REPORT.md` (machine-readable constants), `h1_symbol_lists_draft.json`, `symbol_table.csv`, `KAIS_FEASIBILITY_AUDIT_FINAL.md`.

All values changed or added in v4 were fixed from design reasoning, with no H1 data and no H1 performance figure in view. **v4 changes only what the five review items asked for.** Strategy thresholds, dates, symbol lists, costs and decision criteria are unchanged (§0.2).

---

## 0. Change log

### 0.1 v3 → v4 (this review round, listed one by one)

| # | Review item | v3 text | v4 change | Sections |
|---|---|---|---|---|
| Q1 | BTC regime look-ahead | "sign of BTCUSDT close-to-close return over the 24 h ending at the trade's entry minute" (the last bar could be the still-open entry-minute bar) | Exact bar rule: `P_now` = close of the BTCUSDT 1m bar with open time `t_e − 60,000 ms` (the last **completed** bar at the entry); `P_then` = close of the bar with open time `t_e − 60,000 − 86,400,000 ms` (1,440 minutes earlier); no fallback bar. Four testable invariants INV-B1…B4. Regime UNKNOWN/FLAT handling. | §3, §11, §12, §13.3, §10 (INV) |
| Q2 | REVERSE spread wording | One bullet said REVERSE "pays the same entry and exit spreads" and also that its exit minute may differ | Entry spread identical (same entry minute); each strategy uses its **own** `h_out` at its **own** exit minute. | §10.4 |
| Q3 | RANDOM vs later H1 trades | Not addressed | Stated: a control position **can overlap in time** with a later H1 position on the same symbol and can sit shortly before the matched burst; later H1 trades are never used for eligibility; overlap classes O1–O4 are counted and reported with descriptive pair statistics; effect and its direction assessed; no criterion changed. | §10.2, §10.6 |
| Q4 | Listing-age reporting | Unknown history only said "rejected" | Per-symbol `HISTORY_STATUS` table in every COUNT report; rejections split into `AGE_LT_30` (known, too young) vs `HISTORY_UNKNOWN` (never mixed); fixed footnote on every result table. No new rule or assumption. | §4.1 |
| Q5 | Change report | v2→v3 only | This table, §0.2 and `H1_V3_TO_V4_CHANGE_REPORT.md` | §0 |

### 0.2 What did NOT change (checked)

| Group | Status |
|---|---|
| Strategy rules and thresholds (6 bars, 3.0 ATR_ref, volume 3.0 with 1,440 rolling 6-bar sums, close location 0.70, trigger 6 bars, retrace 0.40, stop 0.10 ATR_ref, limits 0.6–2.0, target 50%, net R/R ≥ 1.2, hold 60 min, cooldown 60 min, 24h volume ≥ 10M, listing age ≥ 30 d) | identical to v3, v2 |
| Costs (fee 5 bp, slippage 2 bp, stop ×1.5, spread rule, `A_spread`, 4 bp gate, notional 250) | identical |
| Date windows and fold dates (§11.1) | identical |
| Symbol lists (`h1_symbol_lists_draft.json`) | file untouched |
| Decision thresholds D1–D8, V1–V9, F1–F10 and result names | identical |
| Funding rules, exit fill model, tick/lot/min-notional policy, cost and fill formulas | identical |
| Statistics (bootstrap B 10,000, seed 21; fold counts; sensitivities) | identical |

The companion JSON was compared key by key with v3 by script (no market data involved): only the keys named in `H1_V3_TO_V4_CHANGE_REPORT.md` differ.

### 0.3 Earlier rounds
v2→v3: R1–R7 (control eligibility, control spread, listing age source, folds, `h_plan`, tick/lot, change tables). v1→v2: C1–C12. See the v3 and v2 files.

---

## 1. Question and hypothesis

After a strong, high-volume price move, does a counter-move occur that is large and repeatable enough to pay realistic **taker** costs? H1 is separate from C20 (a continuation strategy, unchanged). The primary test uses taker fees on both legs, plus slippage and spread. **No maker advantage is assumed anywhere.** No threshold was chosen to improve C20's result. The author has seen the C20 TRAIN root-cause tables (2025-03…09), which motivated the hypothesis; that is disclosed in §12. H1 windows do not overlap those months.

## 2. Data split

| Phase | Decisions allowed | Symbols (C20 universe minus Analist V2 30) | Spread | Role |
|---|---|---|---|---|
| DEV | 2023-05-16 … 2024-03-30 | 14 | **Measured** (bookTicker) | DEV COUNT, then DEV PERFORMANCE (screening only) |
| Embargo | 2024-03-31 … 2024-04-01 | — | — | No decisions |
| VAL | 2024-04-02 … 2025-02-28 | 31 | **Assumed** `A_spread` | VAL COUNT, then VAL PERFORMANCE |
| Gap | 2025-03-01 … 2025-09-30 | — | — | Not used (C19/C20 TRAIN data) |
| FINAL | 2025-10-06 … 2026-02-28 | 69 | **Assumed** `A_spread` | FINAL COUNT, then FINAL PERFORMANCE (one-shot) |
| Forbidden | 2026-03…05 (C20 VALID), 2026-06…09 (C14 OOS), 2026-10-01…2026-11-09, 2026-11-10+ (C19 sealed) | — | — | Never read |

- Embargo ≥ 2 full days at each boundary. No position is open across a boundary; at a window end, open positions close at the last 1m bar close. The user's VAL start `2024-04-01` is the second embargo day, so the first decision is 2024-04-02.
- FINAL's first decision date is 2025-10-06 so the 5-day volume baseline is built inside the window and no September 2025 (C20 TRAIN) bar is read.
- Warm-up (ATR, volume baselines, 24h volume, funding schedule) creates no events and uses only non-forbidden dates: DEV from 2023-05-01 (klines), VAL may read the embargo days, FINAL warm-up uses only 2025-10-01…05 data.
- Symbol lists are fixed by a deterministic rule (pool symbol; complete monthly 1m coverage of the window; DEV also complete bookTicker coverage): `h1_symbol_lists_draft.json` (DEV 14, VAL 31, FINAL 69). A symbol may trade only on days it passes the gates (§5.5), so the active count can be lower; it is reported and never repaired.
- Funding: symbols whose funding files are incomplete are not removed. Events on days with no known funding calendar are rejected `NO_FUNDING_DATA` and counted (§6).

## 3. Data to be used (nothing is downloaded now)

| Data | Windows | Compressed size (exact, from archive listing) | Needed for |
|---|---|---|---|
| 1m klines, monthly | DEV, VAL, FINAL + warm-up; plus the earliest monthly file of each listed symbol (only its first row is read, for listing age §4.1) | ≈ 1.3 GB plus up to one small file per symbol (a few MB each) | events, gates, exits, 24h volume, listing age |
| BTCUSDT 1m klines, monthly | same windows | ≈ 0.1 GB | descriptive BTC regime split only (rule in §11.2; never a signal input) |
| fundingRate, monthly | same | small (kilobytes per file) | funding calendar and gate (**required**) |
| bookTicker, monthly files | DEV, 14 symbols | ≈ 78.8 GB | measured spread |
| aggTrades, bookDepth | — | not used | — |

bookTicker is reduced file by file to a per-minute spread table and the raw file deleted. Every file's checksum is verified. A header check comes first: the expected bookTicker columns are `update_id, best_bid_price, best_bid_qty, best_ask_price, best_ask_qty, transaction_time, event_time` (from public Binance documentation, **not verified in this audit**: only a bookDepth sample was opened). If a header differs, the run stops and the spread section is amended through a new approval before any count.

## 4. Volume and price definitions (C4, C8)

- 5m bars are aggregated from 1m bars (open = first open, high = max, low = min, close = last close, quote volume = sum of **quote asset volume**, kline field 7). Only complete bars with all five 1m bars present exist; otherwise the 5m bar is missing and any computation needing it is `NO_DATA` (reject).
- **Volume is quote volume (USDT) everywhere** (burst test and 24h gate). This makes symbols comparable.
- Bar `i` is the last closed 5m bar at the decision. Every statistic uses bars with index ≤ i (closed, before the decision). No bar after the decision is read.
- `ATR_ref` = Wilder ATR(14) of 5m true range, computed up to bar `i−6` (the bar before the burst window), warm-up 100 bars. It is frozen for the event and also used for the stop-distance limits.
- Burst volume test: recent value `V = Σ quote volume of bars i−5…i` (6 bars). Baseline = the median of 1,440 rolling 6-bar sums, the first window ending at bar `i−1445` and the last ending at bar `i−6` (windows cover bars `i−1450 … i−6`; none touches the burst window). Condition `V ≥ 3.0 × median`. First usable `i` is therefore 1,450 bars (≈ 5.03 days) after the symbol's first bar in the allowed range.
- 24h gate: sum of quote volume over bars `i−287 … i` (288 bars) ≥ 10,000,000 USDT.

### 4.1 Listing age (R3)

- **Source:** the symbol's own archive kline data. `first_bar_ms` = open time of the first 1m bar of the **earliest monthly 1m kline file** of that symbol on `data.binance.vision` (the file list is the same listing already used in `universe_monthly.json`). `age_days(t) = (t − first_bar_ms) / 86,400,000`. The gate is `age_days(t) ≥ 30` at the decision time `t`.
- **Causality:** `first_bar_ms` is a past fact for every `t` after it, so it is known at `t`. Nothing from today's `exchangeInfo`, `onboardDate`, contract status or any current listing data is used, because that would bring today's information into the past.
- **Reading it:** `first_bar_ms` is read from the first row of that earliest file. Its month is before or inside the symbol's window coverage (the symbol lists require complete monthly coverage of the window, so every listed symbol has data from the window start month). The earliest file may predate the window (for example 2023-05 for DEV); reading one early row for this purpose is allowed because those dates are not forbidden.
- **Missing or uncertain data → the candidate is rejected (`HISTORY_UNKNOWN`; a known age under 30 days is `AGE_LT_30`), never assumed old:** no earliest file, an unreadable or empty first row, a first row whose time does not lie inside its file's month, or a failed checksum. A symbol without a known `first_bar_ms` is excluded from that window and the exclusion is counted.
- **Known limits (stated, not corrected):** (a) the archive's first bar can be later than the true listing day, which makes the age too small, so the gate is conservative; (b) a re-listing, a contract rename or a re-denomination under the same symbol name (for example the `1000…` contracts) is not visible in the archive and could make the age too large; this risk is not removed; (c) gaps in the history are not read as delistings. Long data gaps already remove events by the `NO_DATA` rule (the volume baseline needs ≈ 5 days of complete 5m bars).
- **How unknown or unreliable history is shown in reports (R-Q4; reporting only, no new rule, no new assumption).** Every COUNT report (and every later report that cites ages) contains a per-symbol table `HISTORY_STATUS` with these fields: symbol; earliest monthly file month; `first_bar_ms` (UTC); whether the first bar lies inside that file's month; number of archive months present; number of gaps longer than 24 h found in the 1m series (observed fact, not read as a delisting); status. Status values: `KNOWN_FROM_ARCHIVE` (first bar read and valid; the label means "first archive bar", **not** a confirmed listing date); `UNKNOWN_NO_FILE`; `UNKNOWN_UNREADABLE`; `UNKNOWN_BAD_TIMESTAMP`; `UNKNOWN_CHECKSUM`. Unknown symbols are never displayed as "old enough"; their age column shows `UNKNOWN`. Symbols with a `KNOWN_FROM_ARCHIVE` status whose earliest file month is the earliest month the archive offers for any symbol (so the real listing may be earlier) are flagged `ARCHIVE_FIRST_MONTH` as information only: the age is then a lower bound, and the gate result is unchanged.
- **Rejection counts are split:** `AGE_LT_30` (history known, age under 30 days) and `HISTORY_UNKNOWN` (status unknown). They are never added together under one label, and the share of each is reported per symbol and per window.
- **Fixed footnote on every table that depends on age:** "Age is measured from the first archive bar. It may not equal the true listing date, and a re-listing under the same name cannot be detected."
- The C20 simulator (`app/research/c20/sim.py`) contains no listing-age gate; C20's protocol states that listing-age and contract-status filters cannot be reproduced historically with certainty. H1's gate is a new, data-only implementation of the same 30-day value and is not a copy of C20 code.

## 5. Strategy definition (fixed)

### 5.1 Burst (all at the close of bar `i`)
1. `M = close_i − open_{i−5}`; up-burst if `M ≥ 3.0 × ATR_ref`, down-burst if `M ≤ −3.0 × ATR_ref`.
2. Volume test of §4.
3. Close location of bar `i`: up-burst → `(close_i − low_i)/(high_i − low_i) ≥ 0.70`; down-burst → `(high_i − close_i)/(high_i − low_i) ≥ 0.70` (a zero-range bar fails).
4. Extreme `E` = highest high (up) or lowest low (down) over bars `i−5…i`. Start price `S = open_{i−5}`. Burst size `B = |E − S|`.

### 5.2 Reversal trigger
Within bars `i+1 … i+6`, the first bar `k` that closes beyond the previous bar's low (up-burst) or high (down-burst) is the trigger bar, provided that no bar from `i+1` to `k` (the trigger bar included) made a high above `E` (up) or a low below `E` (down). If any bar makes a new extreme, the event is cancelled (`EXTENDED`). If no trigger by bar `i+6`, it expires (`NO_TRIGGER`). Retrace rule: skip if at the trigger bar close `|E − close_k| / B > 0.40` (`LATE`).

### 5.3 Event state machine (per symbol)
`IDLE → PENDING (bars i+1…i+6) → {CANDIDATE | CANCELLED | EXPIRED | LATE | REJECTED}`. A new burst is detected only in `IDLE`. After `EXPIRED`, `CANCELLED`, `LATE` or `REJECTED` the symbol is `IDLE` again at the next bar close. After a `CANDIDATE` the symbol is blocked until `entry_ms + 60 min` (clock rule, independent of the exit). Everything above depends only on prices up to the trigger bar close, never on exits.

### 5.4 Entry, stop, target (decision at the trigger bar close; direction `s = +1` LONG after a down-burst, `s = −1` SHORT after an up-burst)
- Entry bar `e` = the 1m bar opening at the trigger bar close. `ref_e = open_e`. Entry fill `F = ref_e × (1 + s(σ + h_in/2)/10⁴)`, σ = 2.0 bp.
- Stop level `L_s = E − s×0.10×ATR_ref` (LONG: below the burst low; SHORT: above the burst high).
- Target level `L_t = E + s×0.5×B` (the 50% retracement of the burst).
- Distances from the fill: `D_s = s(F − L_s)`, `D_t = s(L_t − F)`. Skip (`GEOMETRY`) unless `0.6 ATR_ref ≤ D_s ≤ 2.0 ATR_ref` and `D_t > 0`.
- Net reward/risk gate (`NET_RR`): `reward = D_t − F(2f)/10⁴ − L_t(σ + h_plan/2)/10⁴`, `risk = D_s + F(2f)/10⁴ + L_s(1.5σ + h_plan/2)/10⁴`, with f = 5 bp. Skip if `reward / risk < 1.2`.
- **Why `h_plan = h_in` (R5):** at the decision the exit spread `h_out` does not exist yet (it belongs to a future minute and, in DEV, to a future bookTicker window). The only spread known at the decision is the entry spread, so the gate uses it as a **planning estimate** for the exit leg. In VAL/FINAL `h_plan = A_spread` (which is also `h_in` and `h_out`). `h_plan` is a standard, simple estimate: it is **not** a conservative bound (a stop exit during a fast move can see a wider spread) and it is **never charged**. Charged costs in the P&L (§8) always use the realized `h_out` of the exit minute (DEV: measured; VAL/FINAL: `A_spread`). `h_plan` and `h_out` are separate fields in every output. PERFORMANCE reports, as a diagnostic only, the mean of `h_out − h_plan` and how many trades the gate would have decided differently with the realized `h_out`; the diagnostic never changes a result.
- Gates at the decision: liquidity (§4), listing age ≥ 30 days, DEV spread gate `h_in ≤ 4.0 bp`, funding gate (§6). Any failure is a counted rejection.
- A candidate that passes everything is **always executed**; no outcome-based rejection exists.

### 5.5 Direction symmetry
LONG and SHORT use the same thresholds, mirrored. Reported separately; no side is dropped without a new version.

## 6. Funding gate (C2)

C20's existing functions are the specification and are reused without change: `funding_schedule_at`, `next_settlement`, `hold_settlements`, `funding_cost_usdt` in `backend/app/research/c20/sim.py`, with C20's 36 funding/settlement unit tests (1h, 2h, 4h, 8h; interval change; missing record; stale record; 1 ms `calc_time` offset), all passing today.

- **Calendar:** from the funding file rows `(calc_time, funding_interval_hours, rate)`. Only rows with `calc_time ≤ decision time` are used (causal). The calendar is known only if the last two rows have the same interval in {1, 2, 4, 8} h, are exactly one interval apart, and the last row is less than one interval old. Otherwise it is **unknown → the candidate is rejected** (`NO_FUNDING_DATA`). Nothing is guessed, no zero rate is assumed, and no fixed 00/08/16 grid is used.
- **Interval changes:** a change is only seen from the rows already published at the decision time, so no look-ahead. Right after a change the calendar is unknown until two consecutive rows agree, and trades are rejected in that time.
- **Relation to the 60-minute hold:** the maximum hold is 60 minutes from `entry_ms` (§5.4: exit bar `e+59`, exit at `entry_ms + 60 min`). The gate rejects when `next_settlement(decision) ≤ entry_ms + 60 min`, i.e. any settlement inside `(entry_ms, entry_ms + 60 min]`. (C20 applied the same rule to its 30-minute hold.)
- **Funding in the result:** with the gate, the primary result has no funding cash flow. If an off-calendar real record (an interval change inside the hold, seen only afterwards) falls in `(entry, exit]`, it is charged as in C20 (not rejected, because rejecting after the fact would use future information), and such trades are counted and reported. Sensitivity S6 charges funding on trades that the gate would have blocked, only to show the size of the effect.
- **Verification status:** the code and its unit tests are verified now. The calendar for the H1 symbols themselves has not been checked on real files, because that needs the (small) funding files and no download is allowed here. At the DEV COUNT stage the report lists, per symbol, the intervals seen, the number of unknown-calendar rejections and the interval changes; if the primary gate rests on more than 10% unknown-calendar rejections for a window the user is asked before any performance run. Earlier headers seen in the feasibility audit (BTC 2022-06, 2023-06, 2024-06, 2025-02 and DOGE 2024-06) confirm the column layout `calc_time, funding_interval_hours, last_funding_rate`.

## 7. Spread (C6): measured vs assumed

**DEV measured spread (bookTicker).** Fields: best bid `b` and best ask `a`, event time in ms UTC.
- Valid tick: `b > 0` and `a > b`. Locked or crossed books (`a ≤ b`) are not valid.
- Relative spread of a tick: `10⁴ × (a − b) / ((a + b)/2)` basis points.
- **Entry spread `h_in`:** median over valid ticks with `event_time ∈ [t_e − 60 s, t_e)` where `t_e` is the entry bar open. Requires ≥ 10 valid ticks and the latest valid tick no older than 10 s before `t_e`. Otherwise the candidate is rejected `NO_SPREAD` (decision-time rule, causal). `h_in ≤ 4.0 bp` is also a gate.
- **Exit spread `h_out`:** median over valid ticks within the 1m bar of the exit, `[t_j, t_j + 60 s)`, requires ≥ 10 valid ticks. Otherwise use the most recent valid minute within the previous 5 minutes, otherwise `h_in`. (No outcome-based rejection.) The fallback frequency is reported.
- All timestamps are UTC milliseconds; bookTicker event time is matched to kline open time by floor to the minute.

**VAL and FINAL assumed spread.** `h_in = h_out = A_spread`, where `A_spread = max(2.0 bp, P75 of DEV h_in over all DEV candidates, rounded up to the next 0.5 bp)`. It is computed once after DEV PERFORMANCE (the stage that reads bookTicker values), written to a freeze record with its SHA-256, and fixed before VAL COUNT starts. If `A_spread > 4.0 bp`, VAL is not opened (`SPREAD_TOO_WIDE`). The spread gate cannot be applied in VAL/FINAL; that limit is reported.

**Separation:** every table has two cost labels, `SPREAD=MEASURED` (DEV) and `SPREAD=ASSUMED` (VAL, FINAL, and the DEV fixed-2 bp twin run). They are never pooled in one statistic. DEV measured results and the assumed-spread results are never averaged together.

## 8. Costs and fills (C5)

Constants: taker fee `f = 5.0 bp` per leg (all exits are market orders); slippage `σ = 2.0 bp`, stop slippage multiple `m = 1.5`; notional `N = 250 USDT` (50 margin × 5). Quantity `q = N / F`.

For each 1m bar `j = e, e+1, …, e+59` with open `o_j`, high `H_j`, low `L_j`, close `c_j`:

- **Adverse touch (stop):** LONG `L_j ≤ L_s`; SHORT `H_j ≥ L_s`.
- **Favorable touch (target):** LONG `H_j ≥ L_t`; SHORT `L_j ≤ L_t`.
- **Priority (deterministic):** if the stop is touched in bar `j`, the **stop wins**, even when the target is also touched in the same bar (conservative). Otherwise, if the target is touched → target. If neither is touched through bar `e+59` → time exit.
- **Stop exit.** Reference price `ref_s = o_j` if the bar opens at or beyond the stop (`s(o_j − L_s) ≤ 0`, a gap); otherwise `ref_s = L_s`. A gap therefore fills at the worse open, which can lose more than 1R and is kept as is. Exit fill `X = ref_s × (1 − s(m·σ + h_out/2)/10⁴)`.
- **Target exit.** Reference `ref_t = L_t` always (no benefit from a favorable gap, conservative). `X = L_t × (1 − s(σ + h_out/2)/10⁴)`.
- **Time exit.** At the close of bar `e+59` (`entry_ms + 60 min`): `ref = c_{e+59}`, `X = ref × (1 − s(σ + h_out/2)/10⁴)`.
- **Window end.** If the window ends first, a time exit at the last 1m close of the window.
- Missing 1m bar inside a position's life: the trade is not rejected afterwards. The missing bar is skipped and counted; a hard stop and target are still evaluated on present bars. The count of such trades is reported. (Entry-time missing data rejects the candidate, causally.)
- **P&L:** `pnl = s(X − F) × q − f × q × (F + X)/10⁴ − funding_cash` (funding is zero unless the off-calendar exception of §6 applies).
- **Planned risk** `= D_s × q`. **Net R** `= pnl / (D_s × q)`; costs are not in the denominator. Gross R is `s(X − F)q` before fees and **after** the spread and slippage already contained in the fill prices; the report splits fee, spread and slippage by recomputing each component separately.

### 8.1 Tick size, lot size, minimum notional (R6)

- **Primary test = C20 Addendum 1 primary policy, applied unchanged to H1:** no tick-size rounding of entry, stop, target or exit levels; no lot-step rounding (quantity `q = N / F`, unrounded); no minimum-notional filter. Reason (same as C20): historical exchange metadata is not available. The public archive has no exchange-info history, the repository has none, and today's `exchangeInfo` would present today's rules as historical.
- C20's tick-rounding implementation note (N1–N5: entry fill not rounded; stop and target rounded outward when a tick is set) describes the **stress scenarios** only. It does not apply to the H1 primary test, because the primary test uses no tick.
- **Not included in v3:** C20's stress scenarios (tick 0.01% / 0.05% of price, minimum notional 5 / 100 USDT). Adding H1 versions of them would be a new design decision; it is left to the user (§15) and is not assumed here.
- **Recorded limits (unquantified, no new assumption):** real rules can only remove trades or make fills slightly worse; their size is not measured for H1. Net R is a ratio of money amounts, so rounding the quantity to a lot step changes the position size more than R. The notional `N = 250 USDT` is above the 5 and 100 USDT levels used in C20's minimum-notional stresses, so a minimum-notional rejection is not expected at those levels, but the true historical minimum for each H1 symbol is unknown. For high-priced symbols (for example `MKRUSDT` in the DEV list) a minimum lot could exceed `N`; this is not modeled and not measured. Tick size matters most for low-priced symbols (stop/target rounding of several basis points); not modeled.
- Every H1 result table carries this limitation next to it, as C20's primary results do.

## 9. Stages (C1)

For each of DEV, VAL, FINAL the two stages are separate runs with separate approval.

**COUNT stage** (code path that has no exit logic at all)
- Computes: bursts, triggers, expirations, cancellations, late skips, rejections by reason (`NO_DATA`, `LIQUIDITY`, `AGE_LT_30`, `HISTORY_UNKNOWN`, `SPREAD_GATE` (DEV), `NO_SPREAD` (DEV), `GEOMETRY`, `NET_RR`, `NO_FUNDING_DATA`, `FUNDING_WINDOW`), candidate trades, candidates per symbol, per day, per month, funding-interval statistics, distinct event days.
- Never computes: exits, stop/target/time outcomes, P&L, net or gross R, win rate, PF, MFE/MAE, any price statistic after the trigger bar, controls, or any spread statistic other than rejection counts.
- Evaluates only the sample criteria: D1–D4, V1–V3, F1–F3 (§10) on **candidate trades**. Because there is no outcome-based rejection, candidates equal executed trades, except window-end truncation, which does not change the count.
- Its report is hashed. Its decision is one of `COUNT_PASS`, `INSUFFICIENT_SAMPLE_<phase>`. A `COUNT_PASS` does **not** open PERFORMANCE; the user approves that separately.

**PERFORMANCE stage** (only after `COUNT_PASS` and a new approval)
- Computes net R and the other performance statistics, controls, folds, bootstraps, sensitivity scenarios, and evaluates the remaining criteria.
- Runs once. No re-run after seeing results.

## 10. Controls (C3, R1, R2)

### 10.1 Common rules
All controls use the same fill/exit/cost model as §8 (exit logic, taker fee, slippage, funding gate) and the same planned stop and target distances in **basis points of price** as the matched H1 trade: `stop_bp = D_s / F × 10⁴`, `target_bp = D_t / F × 10⁴` (taken from the H1 trade's planned values). Using basis points makes the planned risk and reward, and their cost shares, equal in each pair. Comparisons are paired, on matched pairs only; H1 trades without a matched control are dropped from the comparison and counted.

Matching is a statistical device: the pair copies the H1 trade's geometry, which is known only after the H1 trade exists (possibly later in the day than the control minute). That is allowed for a comparator, because the control is not a tradable rule and the copied numbers say nothing about the control minute's price path. What is **not** allowed is using later information to decide whether a control minute is eligible (§10.2).

### 10.2 Eligibility of a control minute uses only information known at that minute (R1)
Let `t_c` be a candidate decision minute (the open of a 1m bar). It is eligible only if all of the following hold, each evaluated from data with timestamps `≤ t_c` (closed bars only) and from earlier-placed items only:
1. **Same symbol and same UTC day as the matched H1 entry** (calendar facts).
2. **Window:** `t_c` is inside the phase's decision window, and `t_c + 60 min ≤` the phase end (calendar facts).
3. **Non-event:** the symbol's event state machine (§5.3), run causally up to `t_c`, is `IDLE` at `t_c` (not `PENDING`), **and** no burst (§5.1, whether or not it led to a trade) was detected at any 5m bar close in `(t_c − 90 min, t_c]`. Bursts that close **after** `t_c` are never consulted. If the burst test cannot be evaluated at the relevant closes (`NO_DATA`), `t_c` is not eligible.
4. **Not inside an earlier position (past items only):** `t_c` is not within 60 min after an H1 candidate entry on that symbol with entry time `< t_c`, and not within 60 min of a control already placed on that symbol (controls are placed in ascending order of the matched H1 entry time, ties by symbol name; that bookkeeping uses no market data). H1 entries after `t_c` are not consulted.
5. **Gates at `t_c`:** liquidity (§4), listing age (§4.1), funding gate (§6) measured from `t_c`, `NET_RR` with the pair's `stop_bp` and `target_bp`, and in DEV the entry spread rule and the 4.0 bp gate of §7 at the control's own entry minute.

Consequence, stated openly (Q3): the eligibility test never consults a later H1 trade, a later burst or a later control. Therefore a control position **can overlap in time** with a later H1 position on the same symbol (including the matched H1 trade itself), and a control can be entered shortly **before** a burst that happens later the same day. These overlaps are not removed, because removing them would use the future to decide a past minute. They are measured and reported (§10.6).

### 10.3 Selection, geometry, direction
- Eligible minutes of the day are ranked by `SHA-256("h1-random-v1|21|symbol|phase|H1_entry_ms|t_c")` (hex, ascending). The lowest key wins. No random-number generator is used. If no minute is eligible the pair is dropped and counted.
- The control's entry fill is `F' = open × (1 + s'(σ + h_in'/2)/10⁴)` with its own entry spread; stop and target levels are `L_s' = F'(1 − s'·stop_bp/10⁴)` and `L_t' = F'(1 + s'·target_bp/10⁴)`.
- **RANDOM (hash direction):** `s' = +1` if the first byte of `SHA-256("h1-dir-v1|21|symbol|phase|H1_entry_ms")` is even, otherwise `−1`.
- **RANDOM_SAMEDIR:** the same minute, levels and costs, with `s'` equal to the matched H1 direction. It isolates burst/trigger timing from the drift of the fade side.

### 10.4 Spread of the controls (R2)
- **RANDOM and RANDOM_SAMEDIR pay their own spread at their own entry and exit minutes, never the matched H1 trade's.**
  - DEV: measured by exactly the §7 rule. `h_in'` from ticks in `[t_c − 60 s, t_c)` (≥ 10 valid ticks, last tick ≤ 10 s old, `h_in' ≤ 4.0 bp`; a minute failing this is not eligible, which is a decision-time rule); `h_out'` from the exit minute with the §7 fallback.
  - VAL and FINAL: `h_in' = h_out' = A_spread` (assumed), the same value H1 pays.
- Effect, stated: in DEV the measured spread is probably wider in bursts than at random calm minutes, so a control may pay less than H1. This makes the comparison harder for H1, not easier. The reports show mean `h_in` of H1 and of each control side by side, and a table of the net R difference split into the part due to spread and the part due to price movement (descriptive, never a criterion).
- **REVERSE** shares the H1 entry minute, so its entry spread `h_in` is the **same value** as the H1 trade's (DEV: the measured §7 value at that entry minute; VAL/FINAL: `A_spread`). The two trades go in opposite directions with the same bp distances, so they usually exit at different times. **Each trade uses its own `h_out`, measured at its own exit minute** by the §7 rule (including the §7 fallback); H1's `h_out` is not copied to REVERSE and REVERSE's is not copied to H1. In VAL/FINAL both `h_out` equal `A_spread`.
- Measured and assumed spreads are never mixed within one statistic (§7 separation holds for controls).

### 10.5 Other controls
- **REVERSE:** the same entry minute as the H1 trade, opposite direction, same `stop_bp` and `target_bp`; no extra gates, so every executed H1 trade has a REVERSE pair.
- **NAIVE_FADE (diagnostic, not a criterion):** fade at the close of the burst bar `i` without the trigger; same stop and target rules and the same gates.
- Fairness: controls use no information H1 lacks at the decision, pay the same costs under the same rules, and have the same planned risk and reward in price terms. They differ from H1 only in timing (and direction for RANDOM).
- Comparison statistic: mean of per-pair `netR_H1 − netR_control`, day-cluster bootstrap on UTC days.

### 10.6 Overlap between controls and H1 trades: assessment and reporting (Q3)

Definitions. For a pair, the control interval is `[t_c, t_c + 60 min]`, the H1 interval of a trade is `[t_e, t_e + 60 min]` (clock intervals, independent of the actual exit). A burst window start is the open of bar `i−5`.
- **O1:** the control interval intersects the **matched** H1 trade's interval.
- **O2:** the control interval intersects **any** H1 candidate interval on the same symbol (matched or not).
- **O3:** the control entry is earlier than the matched H1 burst window start and the control interval reaches into it or beyond (the control is open when the matched burst starts).
- **O4:** the control interval contains any detected burst close (traded or not) of that symbol that occurs after `t_c`.

Assessment (before any data, stated as design reasoning, not a measurement):
- Effect on independence: a control and an overlapping H1 trade of the same symbol move with the same price path, so their outcomes are correlated. The paired difference then has less noise, not a bias. Same-day correlation across symbols is already handled by the day-cluster bootstrap.
- Effect on the controls' neutrality: for RANDOM (hash direction) an early entry before a burst has expected value zero, because the direction is a coin flip. For **RANDOM_SAMEDIR** the direction is the H1 fade side. A control entered shortly before the matched burst and facing the burst direction is expected to lose, which would **lower** the control and make H1 look better. This bias is not removed (that would need the future) and is **not conservative**. Its size is bounded by the share of pairs in O3/O4 and is unknown now; the pair count is roughly the share of a day that 60 minutes occupy, but the real share is only known after the run.
- Effect on the sample: no pair is dropped for overlap, so the matched sample size is the same as without the rule. Pairs can be dropped only for the reasons in §10.3 (no eligible minute).

Rules that apply: (1) no overlap-based exclusion, in any stage, for any criterion; (2) the counts below are reported in every PERFORMANCE report; (3) the descriptive table below never changes a result, never reselects a control and never chooses a threshold.

Reported (per phase, per control type, per symbol and per direction): the number and share of pairs in O1, O2, O3, O4 and in none of them; the mean paired difference `netR_H1 − netR_control` (with the day-cluster 95% CI) for each class and for "no overlap"; the number of controls with a position open at the matched burst start; the number of H1 trades that have another H1 or control position open on the same symbol. This table is labelled `POST-HOC, DESCRIPTIVE`.

Open decision for the user (not assumed): whether F7 should also be required on the pairs outside O3/O4. That would change a decision criterion, so v4 does not do it.

## 11. Statistics and folds

- Day-cluster bootstrap on UTC days (all symbols' trades on one day are a cluster): B = 10,000, seed 21, percentile 95% CI.
- Design effect from C20 TRAIN ≈ 8.3, sd of net R ≈ 0.91. At 80% power, α 5%: ≈ 5,400 trades for +0.10 R and ≈ 21,700 for +0.05 R (planning numbers from C20, not H1 results).
- Folds (no parameters are fitted, so they measure stability only). **One method for all phases (R4):** equal-length contiguous folds of whole UTC days, with a 2-day embargo between neighbouring folds.

### 11.1 Fold definition and dates
- Let the phase window have `T` days (first to last decision day inclusive) and `K` folds. Usable days `U = T − 2(K − 1)`. Base length `floor(U/K)`; the `U mod K` remainder days are given one each to the earliest folds. Fold `k+1` starts 3 days after fold `k` ends (two embargo days between).
- A trade belongs to the fold of its **entry date (UTC)**. Entries on embargo days are excluded from the fold statistics only; they remain in every pooled statistic.
- Calendar months are used only for the descriptive "by month" report, never for a criterion.

| Phase | K | T | Fold 1 | Fold 2 | Fold 3 | Fold 4 | Fold 5 |
|---|---|---|---|---|---|---|---|
| DEV | 3 | 320 | 2023-05-16…2023-08-29 (106 d) | 2023-09-01…2023-12-14 (105 d) | 2023-12-17…2024-03-30 (105 d) | — | — |
| VAL | 3 | 333 | 2024-04-02…2024-07-20 (110 d) | 2024-07-23…2024-11-09 (110 d) | 2024-11-12…2025-02-28 (109 d) | — | — |
| FINAL | 5 | 146 | 2025-10-06…2025-11-02 (28 d) | 2025-11-05…2025-12-02 (28 d) | 2025-12-05…2026-01-01 (28 d) | 2026-01-04…2026-01-30 (27 d) | 2026-02-02…2026-02-28 (27 d) |

Embargo days: DEV 2023-08-30/31 and 2023-12-15/16; VAL 2024-07-21/22 and 2024-11-10/11; FINAL 2025-11-03/04, 2025-12-03/04, 2026-01-02/03 and 2026-01-31/02-01.
- Reported subsets, never selected: LONG, SHORT, per symbol, leave-one-symbol-out for the top 3 symbols by trades, BTC up/down regime per §11.2 (descriptive; BTC is never a signal input), per month.
- Sensitivities (defined now, reported, never selected): S1 spread 4 bp; S2 slippage ×2; S3 entry delayed by one more 1m bar; S4 LONG only; S5 SHORT only; S6 funding charged.

### 11.2 BTC regime: exact timestamp and index rule (Q1)

Used only for the descriptive regime split and criterion F8; never as a signal, a gate or a cost input. For an H1 trade with entry bar open time `t_e` (UTC ms, a multiple of 60,000):

- `T_now = t_e − 60,000`. `P_now` = the **close** of the BTCUSDT 1m bar whose **open time** is `T_now`. That bar closes at `t_e` and is the last bar complete at the entry. The 1m bar with open time `t_e` (the entry minute) is not used.
- `T_then = T_now − 86,400,000` (exactly 1,440 minutes earlier). `P_then` = the close of the BTCUSDT 1m bar with open time `T_then`.
- `r_BTC = P_now / P_then − 1`. Regime `UP` if `r_BTC > 0`, `DOWN` if `r_BTC < 0`, `FLAT` if `r_BTC = 0`.
- If either bar is absent or incomplete, the regime is `UNKNOWN`. No substitute bar, no interpolation, no nearest-bar search. `FLAT` and `UNKNOWN` trades stay in every pooled statistic and are left out of the UP/DOWN split only; their counts are reported. F8's regime part needs `UP` and `DOWN` each to have mean net R > 0.
- Warm-up: for entries within 1,441 minutes of a window start, `P_then` comes from before the window start. That is allowed only if it is not a forbidden date; if it is (it never is for DEV, VAL or FINAL as defined), the regime is `UNKNOWN`.

Testable invariants (they become unit tests before the first COUNT or PERFORMANCE run; the tests use synthetic bars, not market data):
- **INV-B1:** `open_time(P_now bar) + 60,000 ≤ t_e` for every trade. Equivalent: no BTC bar with open time `≥ t_e` is read.
- **INV-B2:** `open_time(P_then bar) = open_time(P_now bar) − 86,400,000` exactly.
- **INV-B3 (future-perturbation test):** changing every BTCUSDT bar with open time `≥ t_e` (any values, including deleting them) leaves `r_BTC` and the regime of that trade unchanged.
- **INV-B4:** changing the BTCUSDT bar with open time `t_e` (the entry minute) alone leaves the regime unchanged.
- **INV-B5:** a missing `T_now` or `T_then` bar gives `UNKNOWN`, never a different bar's value.

## 12. Independence statement

- **BTC / common market factor: the final test is not independent.** The BTC path and market-wide moves in 2023–2026 were seen in earlier studies (Stage 3–6b, Donchian, Original, Analist V2 with 30 symbols, and C12–C18 with 4 symbols), including 2025-10…2026-02. No BTC feature enters any H1 signal, gate or cost. The BTC regime of §11.2 is only a descriptive split (and the regime part of F8); it uses only bars complete at the entry minute.
- **The 70 non-Analist symbols are not proven unused.** The code and manifests show no 15m reads for them in 2023-05…2026-04, but the Windows data folder `C:\Users\ahmtt\kaistrade-data` could not be inspected (device not connected), so a previous read cannot be ruled out. The text therefore says "no evidence of use found", not "never used".
- The 30 Analist symbols (which include the 8 and the 4) are excluded from the main universe, not from the audit trail.
- C20 TRAIN data (2025-03…09) and C20 VALID data (2026-03…05) are not used; the author saw C20 TRAIN root-cause tables; delisted symbols are absent (survivor bias); DEV has only 14 symbols.
- **A successful FINAL means only `H1_EDGE_CANDIDATE`. It is not a live-trading permission, not an order or live-gate approval, and not an allocation decision.** A shadow or Demo step needs its own protocol and approval.

## 13. Decision tables

### 13.1 DEV
| Stage | # | Criterion | Pass |
|---|---|---|---|
| COUNT | D1 | Candidate trades | ≥ 1,500 |
| COUNT | D2 | Distinct event days | ≥ 120 |
| COUNT | D3 | Symbols with ≥ 30 candidates | ≥ 8 |
| COUNT | D4 | Max single-symbol share of candidates | ≤ 25% |
| PERFORMANCE | D5 | Mean net R (measured spread) | > 0 |
| PERFORMANCE | D6 | Median measured `h_in` | ≤ 3.0 bp |
| PERFORMANCE | D7 | Beats RANDOM, RANDOM_SAMEDIR and REVERSE (paired mean difference) | > 0 each |
| PERFORMANCE | D8 | Folds with mean net R > 0 | ≥ 2 of 3 |

Results: COUNT fails D1–D4 → `INSUFFICIENT_SAMPLE_DEV` (stop). COUNT passes → `DEV_COUNT_PASS`, wait for approval. PERFORMANCE: all pass → `DEV_PASS`; mean net R ≤ −0.10 → `NO_EDGE_DEV`; otherwise `DEV_FAIL`. Non-pass: VAL and FINAL stay closed.

### 13.2 VAL (only after `DEV_PASS` and the `A_spread` freeze record)
| Stage | # | Criterion | Pass |
|---|---|---|---|
| COUNT | V1 | Candidate trades | ≥ 3,000 |
| COUNT | V2 | Event days | ≥ 250 |
| COUNT | V3 | Max single-symbol share | ≤ 20% |
| PERFORMANCE | V4 | Mean net R | > 0 |
| PERFORMANCE | V5 | Day-cluster 95% CI lower bound | > −0.05 |
| PERFORMANCE | V6 | Profit factor | ≥ 1.05 |
| PERFORMANCE | V7 | Beats RANDOM, RANDOM_SAMEDIR and REVERSE | > 0 each |
| PERFORMANCE | V8 | Folds positive | ≥ 2 of 3 |
| PERFORMANCE | V9 | S1 (4 bp) mean net R | > −0.05 |

Results: `INSUFFICIENT_SAMPLE_VAL`, `VAL_COUNT_PASS`, `VAL_PASS`, `NO_EDGE_VAL` (mean net R ≤ 0 or CI upper bound < 0), `VAL_FAIL`. FINAL stays closed unless `VAL_PASS`.

### 13.3 FINAL (only after `VAL_PASS`; opened once)
| Stage | # | Criterion | Pass |
|---|---|---|---|
| COUNT | F1 | Candidate trades | ≥ 5,400 |
| COUNT | F2 | Days with candidates | ≥ 100 |
| COUNT | F3 | Max single-symbol share | ≤ 15% |
| PERFORMANCE | F4 | Mean net R | ≥ +0.05 |
| PERFORMANCE | F5 | Day-cluster 95% CI lower bound | > 0 |
| PERFORMANCE | F6 | Profit factor | ≥ 1.15 |
| PERFORMANCE | F7 | Paired difference vs RANDOM, RANDOM_SAMEDIR and REVERSE: mean ≥ +0.05 and CI lower bound > 0 | each |
| PERFORMANCE | F8 | ≥ 3 of the 5 equal-length folds of §11.1 positive, and mean net R > 0 in both BTC-up and BTC-down regimes as defined in §11.2 (FLAT and UNKNOWN trades are outside this split) | both |
| PERFORMANCE | F9 | Leave-one-symbol-out (top 3 symbols): mean net R > 0 | all |
| PERFORMANCE | F10 | S1 (4 bp) and S2 (slippage ×2) mean net R | > 0 each |

Results: COUNT fails F1–F3 → `INSUFFICIENT_SAMPLE_FINAL` (outcomes not opened, so the one-shot test is not spent; the user decides about a new version). All pass → **`H1_EDGE_CANDIDATE`** (no trading permission, §12). Any F4–F10 fail → `H1_NO_EDGE`.

## 14. Stopping rules and minimum sample

1. DEV COUNT is the first run after LOCK and download approval. It reports counts only.
2. If D1–D4 fail: stop. No loosening of thresholds, no extra symbols, no longer window, no pooling DEV with VAL. A different design (for example adding the Analist 30 as a non-independent set) is a new version with its own inventory.
3. DEV only screens. With 14 symbols it cannot confirm an edge: at D1 = 1,500 trades the day-cluster half-width is about 0.13 R, so +0.10 R is not detectable. This is accepted and written down.
4. VAL futility stop: after VAL fold 1, if mean net R < −0.15 and the day-cluster 95% CI upper bound < 0, stop `NO_EDGE_VAL`; FINAL stays closed. No other early stop and no early success.
5. FINAL PERFORMANCE has no interim look.
6. Other rejections are rule-based (§5, §6, §7). No post-hoc patching of a rule after seeing a result. A hash mismatch or a read of a forbidden window = `INVALID_RUN`, results discarded.
7. Research only: no order, no live gate, no production code.

## 15. Next steps (none started)

1. The user reviews v4 and approves LOCK; the SHA-256 of this file and of `h1_protocol_constants_v4_draft.json` are then recorded. The unit tests named in §11.2 are written (not run on market data) before the first COUNT.
2. Separate approval for the download (1m klines, funding files, DEV bookTicker for 14 symbols, with header check and checksums).
3. DEV COUNT → decision → separate approval → DEV PERFORMANCE → `A_spread` freeze → VAL COUNT → … each step separately approved.

**Open decisions left to the user (not assumed in v3):**
- Whether to add H1 versions of C20's tick-size and minimum-notional stress scenarios (§8.1).
- Whether F7 should also be required outside the control-overlap classes O3/O4 (§10.6).
- What to do if a DEV COUNT shows more than 10% unknown-funding-calendar rejections (§6).

The protocol stays **PREPARED**.
