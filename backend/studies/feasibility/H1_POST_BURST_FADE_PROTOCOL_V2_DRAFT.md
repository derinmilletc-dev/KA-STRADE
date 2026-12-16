# H1 — Post-Burst Exhaustion Fade: Research Protocol v2 (DRAFT)

**Status: PREPARED. NOT LOCKED.** Version `h1-post-burst-fade-v2-DRAFT`, prepared 2026-12-16. No hash is computed until LOCK, which needs separate user approval. The previous draft is archived unchanged (apart from one banner line) in `archive/H1_POST_BURST_FADE_PROTOCOL_v1_DRAFT_ARCHIVED.md`.

In this step nothing was downloaded, counted, simulated or optimized. The only command run was the existing C20 funding unit tests (36 passed), which use synthetic series only. C20 NO_EDGE stands. C20 VALID, C14 OOS, C19 sealed and 2026-10-01…2026-11-09 are never used. No production or live-gate code was touched. No orders.

Companion files: `h1_protocol_constants_v2_draft.json` (machine-readable constants), `h1_symbol_lists_draft.json`, `symbol_table.csv`, `KAIS_FEASIBILITY_AUDIT_FINAL.md`.

All values changed or added in v2 were fixed from design reasoning and from the C20 code and protocol text, with no H1 data and no H1 performance figure in view.

---

## 0. Change log v1 → v2 (with reasons)

| # | Change | Reason |
|---|---|---|
| C1 | Phase split into **COUNT** and **PERFORMANCE** for DEV (requested), and the same split added for VAL and FINAL (my extension, §9–§10). Count outputs only counts. Performance needs a separate approval. | v1 §10 said "count only" while §9 listed performance criteria (D5–D8) for the same stage. An outcome-free count also protects the one-shot FINAL: if its sample is too small we learn it before opening outcomes. |
| C2 | Funding gate rebuilt on C20's **dynamic funding calendar** (1h/2h/4h/8h, causal, unknown → reject). Fixed 00/08/16 UTC grid removed. Funding files become **required** data (small). | The fixed grid was wrong for symbols with 4h/1h intervals and for interval changes. |
| C3 | RANDOM geometry defined exactly (paired, matched in basis points). A second control, RANDOM_SAMEDIR, added. REVERSE geometry defined. | v1 left the geometry open. |
| C4 | Volume = **quote volume** (kline field 7). The burst volume test now follows C20's rolling-sum median, with exact index ranges. | v1 did not say which volume; the "6 × median bar" form differed from C20's method. |
| C5 | Exit fill model written as formulas: touch rules, gap rule, same-bar priority, time exit bar. Max hold exits at the close of the 60th 1m bar (not "next close"). | Needed to be deterministic. |
| C6 | bookTicker spread measurement defined: fields, formula, window, matching, stale rule, fallbacks. Measured vs assumed spread are separate columns everywhere. | Required. |
| C7 | Independence wording tightened (§12). | Required. |
| C8 | `ATR_ref` clarified as the ATR of the bar before the burst window. | v1 left "ATR" ambiguous at burst time. |
| C9 | Cooldown is a **clock rule** (60 min from entry), not "until exit". | An exit-based cooldown makes the candidate list depend on outcomes, which would break the COUNT/PERFORMANCE separation. |
| C10 | Event state machine defined (§5.3). | Needed for a count that does not touch outcomes. |
| C11 | Controls: criteria now require beating **both** RANDOM and RANDOM_SAMEDIR, and REVERSE. | Fairer and stricter than v1 (one random control). |
| C12 | `A_spread` (assumed VAL/FINAL spread) is frozen after DEV PERFORMANCE; if it exceeds 4.0 bp, VAL is not opened. | Follows from the stage split; adds a cost-realism stop. |

Not changed: all P1–P4 numerical thresholds (6 bars, 3.0 ATR, 3.0 volume multiple, 0.70 close location), P7, P10–P13 values, fees, slippage, bootstrap, seeds, data windows, pass thresholds in §10 (apart from renumbering), and §12's use of BTC.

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
| 1m klines, monthly | DEV, VAL, FINAL + warm-up | ≈ 1.3 GB | events, gates, exits, 24h volume |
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
- Net reward/risk gate: `reward = D_t − F(2f)/10⁴ − L_t(σ + h_in/2)/10⁴`, `risk = D_s + F(2f)/10⁴ + L_s(1.5σ + h_in/2)/10⁴`, with f = 5 bp. Skip (`NET_RR`) if `reward / risk < 1.2`. These formulas use only decision-time values (`h_in` is the entry spread of §7).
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

## 9. Stages (C1)

For each of DEV, VAL, FINAL the two stages are separate runs with separate approval.

**COUNT stage** (code path that has no exit logic at all)
- Computes: bursts, triggers, expirations, cancellations, late skips, rejections by reason (`NO_DATA`, `LIQUIDITY`, `LISTING_AGE`, `SPREAD_GATE` (DEV), `NO_SPREAD` (DEV), `GEOMETRY`, `NET_RR`, `NO_FUNDING_DATA`, `FUNDING_WINDOW`), candidate trades, candidates per symbol, per day, per month, funding-interval statistics, distinct event days.
- Never computes: exits, stop/target/time outcomes, P&L, net or gross R, win rate, PF, MFE/MAE, any price statistic after the trigger bar, controls, or any spread statistic other than rejection counts.
- Evaluates only the sample criteria: D1–D4, V1–V3, F1–F3 (§10) on **candidate trades**. Because there is no outcome-based rejection, candidates equal executed trades, except window-end truncation, which does not change the count.
- Its report is hashed. Its decision is one of `COUNT_PASS`, `INSUFFICIENT_SAMPLE_<phase>`. A `COUNT_PASS` does **not** open PERFORMANCE; the user approves that separately.

**PERFORMANCE stage** (only after `COUNT_PASS` and a new approval)
- Computes net R and the other performance statistics, controls, folds, bootstraps, sensitivity scenarios, and evaluates the remaining criteria.
- Runs once. No re-run after seeing results.

## 10. Controls (C3)

All controls use the same fill/exit/cost model as §8 (exit logic, taker fee, slippage, the same measured or assumed spread rule, funding gate) and the same planned stop and target distances in **basis points of price** as the matched H1 trade: `stop_bp = D_s/F × 10⁴`, `target_bp = D_t/F × 10⁴`. Using basis points makes planned risk, planned reward and their cost shares equal in each pair. Comparisons are paired, on the matched pairs only; H1 trades without a matched control are dropped from the comparison and counted.

- **RANDOM (hash direction):** one control per executed H1 trade. Same symbol, same UTC day as the H1 entry. Candidate decision minutes: every 1m bar open of that day that satisfies (a) it lies outside `[first bar of the burst window − 90 min, trigger-or-expiry time + 90 min]` of every detected burst on that symbol that day (the minute is a **non-event** minute); (b) entry + 60 min ≤ window end; (c) it passes the liquidity, listing-age, spread (DEV), funding gates; (d) it is ≥ 60 min from any control already placed on that symbol. Candidates are ranked by `SHA-256("h1-random-v1|21|symbol|phase|H1_entry_ms|candidate_ms")`; the lowest key wins; there is no random-number generator. If none qualifies the pair is dropped. Stop and target levels: `F' × (1 ∓ s'·stop_bp/10⁴)` etc. from the control's own entry fill `F'`. Direction `s'` = +1 if the first byte of `SHA-256("h1-dir-v1|21|symbol|phase|H1_entry_ms")` is even, otherwise −1.
- **RANDOM_SAMEDIR:** the same chosen minute and geometry, direction = the matched H1 direction. Isolates the value of the burst/trigger timing from the directional drift of the fade side.
- **REVERSE:** the same entry minute as the H1 trade, opposite direction, with the same `stop_bp` and `target_bp` (a continuation trade with identical numbers); no extra gates, so every executed H1 trade has a REVERSE pair.
- **NAIVE_FADE (diagnostic, not a criterion):** fade at the close of the burst bar `i` without the trigger, same stop and target rules and the same gates.
- Fairness: controls use no information H1 lacks, pay the same costs, and have the same planned R and reward in price terms. They are neither favored nor disadvantaged by geometry. The random controls differ from H1 only in timing (and direction for RANDOM).
- Comparison statistic: mean of per-pair `netR_H1 − netR_control`, day-cluster bootstrap on UTC days.

## 11. Statistics and folds

- Day-cluster bootstrap on UTC days (all symbols' trades on one day are a cluster): B = 10,000, seed 21, percentile 95% CI.
- Design effect from C20 TRAIN ≈ 8.3, sd of net R ≈ 0.91. At 80% power, α 5%: ≈ 5,400 trades for +0.10 R and ≈ 21,700 for +0.05 R (planning numbers from C20, not H1 results).
- Folds (no parameters are fitted, so they measure stability): contiguous equal-length folds with a 2-day embargo between them: DEV 3, VAL 3, FINAL 5 (monthly).
- Reported subsets, never selected: LONG, SHORT, per symbol, leave-one-symbol-out for the top 3 symbols by trades, BTC 24h up/down regime (descriptive; BTC is never a signal input), per month.
- Sensitivities (defined now, reported, never selected): S1 spread 4 bp; S2 slippage ×2; S3 entry delayed by one more 1m bar; S4 LONG only; S5 SHORT only; S6 funding charged.

## 12. Independence statement

- **BTC / common market factor: the final test is not independent.** The BTC path and market-wide moves in 2023–2026 were seen in earlier studies (Stage 3–6b, Donchian, Original, Analist V2 with 30 symbols, and C12–C18 with 4 symbols), including 2025-10…2026-02. No BTC feature enters any H1 signal. BTC regime is only a descriptive split (F8).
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
| PERFORMANCE | F8 | ≥ 3 of 5 monthly folds positive, and mean net R > 0 in both BTC-up and BTC-down regimes | both |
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

1. The user reviews v2 and approves LOCK; the SHA-256 of this file and of `h1_protocol_constants_v2_draft.json` are then recorded.
2. Separate approval for the download (1m klines, funding files, DEV bookTicker for 14 symbols, with header check and checksums).
3. DEV COUNT → decision → separate approval → DEV PERFORMANCE → `A_spread` freeze → VAL COUNT → … each step separately approved.

The protocol stays **PREPARED**.
