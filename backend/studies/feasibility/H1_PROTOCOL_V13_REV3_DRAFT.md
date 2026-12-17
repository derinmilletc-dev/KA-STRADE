# H1 — Post-Burst Exhaustion Fade: Research Protocol v13 (DRAFT), revision 3

**Status: PREPARED. NOT LOCKED.** Version `h1-post-burst-fade-v13-DRAFT`, prepared 2026-12-17; **revision 2** the same day, after the owner's review of revision 1 (decisions O1–O7, rows V13-K1…V13-K7 in §0.1); **revision 3** the same day, after the owner's review of revision 2 (decisions OPEN-O4, OPEN-R2, OPEN-O6, rows V13-L1…V13-L6 in §0.1). Revision 3 is a separate file; the revision 2 files are unchanged. No hash is computed until a separate LOCK approval. Earlier drafts are kept and were not edited by this step: v1 in `archive/H1_POST_BURST_FADE_PROTOCOL_v1_DRAFT_ARCHIVED.md` (one banner line added earlier), v2 `H1_POST_BURST_FADE_PROTOCOL_V2_DRAFT.md` (PR #1079), v3 `…_V3_DRAFT.md` (PR #1080), v4 `…_V4_DRAFT.md` (PR #1081), v5 `…_V5_DRAFT.md` (PR #1082), v6 `H1_PROTOCOL_V6_DRAFT.md` (PR #1083), v7 `H1_PROTOCOL_V7_DRAFT.md` (PR #1084), v8 `H1_PROTOCOL_V8_DRAFT.md` (PR #1085), v9 `H1_PROTOCOL_V9_DRAFT.md` (PR #1086), v10 `H1_PROTOCOL_V10_DRAFT.md` (PR #1087), v11 `H1_PROTOCOL_V11_DRAFT.md` (PR #1088), v12 `H1_PROTOCOL_V12_DRAFT.md` (**LOCKED** 2026-12-16 21:37 Africa/Johannesburg, PR #1090; its SHA-256 records, lock record, hash history and archive copies are not touched by v13). v13 is a new file and overwrites nothing; v12 stays the LOCKED protocol until a separate LOCK approval for v13.

In this step nothing was downloaded, counted, simulated, backtested or optimized, and no hash was computed. C20 NO_EDGE stands. C20 VALID, C14 OOS, C19 sealed and 2026-10-01…2026-11-09 are never used. No production or live-gate code was touched. No orders.

Companion files: `h1_protocol_constants_v13_rev3_draft.json`, `H1_V13_REV2_TO_REV3_CHANGE_REPORT.md`, `H1_V13_REV3_SUMMARY.md` (revision 2 files `h1_protocol_constants_v13_draft.json` and `H1_V12_TO_V13_CHANGE_REPORT.md` stay as they were), `h1_symbol_lists_draft.json`, `symbol_table.csv`, `KAIS_FEASIBILITY_AUDIT_FINAL.md`.

All wording changed in v13 was fixed from the owner's decisions of 2026-12-17 (A–E) and the clarifications (F–I), with no H1 data and no H1 performance figure in view. **v13 contains only those decisions and clarifications.** Strategy thresholds, costs, dates, symbol lists, funding rules, risk rules and decision thresholds are unchanged (§0.2); the definitions of D2, V2 and F2 are narrowed as decided (V13-E1). Revision 2 adds only the owner's decisions on O1–O7. Revision 3 adds only the owner's decisions on OPEN-O4, OPEN-R2 and OPEN-O6.

---

## 0. Change log

### 0.1 v12 → v13 (listed one by one)

v13 applies the owner's decisions A–E and the clarifications F–I of 2026-12-17. It changes no strategy threshold, cost, date, symbol list, funding rule, risk rule or numeric decision threshold. The numeric constants of the JSON file are identical to v12 (see the change report).

| # | Item | v12 | v13 | Sections |
|---|---|---|---|---|
| V13-A1 | `NO_DATA → IDLE`, burst evaluability | T10 returns the symbol to `IDLE` at the next 5m close "including burst detection at that same close"; CD-15 asked for a same-close burst after `NO_DATA` | T10 unchanged in timing. At that close the burst test follows §4: if the range `i−1450 … i` contains a missing 5m bar the result is `NOT_EVALUABLE` (no event, symbol stays `IDLE`). A missing 5m bar blocks burst evaluation until it has left the 1,451-bar range; the first evaluable close is the first close whose whole range is present | §4, §5.3 T10 |
| V13-A2 | CD-15 | "same as CD-12 for `NO_DATA`; the bars needed for the burst test at `t0 + 5 min` are complete" | rewritten: checks T10 timing, no cooldown, `NOT_EVALUABLE` while the range is incomplete; does not require a same-close burst. CD-12, CD-13, CD-14 unchanged | §10.9 |
| V13-B1 | CT-2, CT-6 on the H1 decision path | entry-bar open, high, low, close, volume all unused | explicit exception: `open_e` is used only as `ref_e` for the fill `F`; presence of the entry bar is checked at G1; high, low, close, volume are never used for the decision, event stream or G1–G8. Test expectations written out | §10.7 |
| V13-B2 | §5.4 and §10.2 P1 | silent on the exception | the same exception stated where `open_e` is defined and in the closed-bar rule. Fill formula and thresholds unchanged | §5.4, §10.2 |
| V13-C1 | Required test stage | CT, INV-B, FT, EV, CD-1…17 and ME-1…8 all before the first COUNT (§11.2: "COUNT or PERFORMANCE") | two stages: COUNT-stage list before the first COUNT, PERFORMANCE-stage list before the first PERFORMANCE; exact lists in §10.11 (revision 2, V13-K5). No test deleted | §10.7–§10.11, §11.2, §14.9, §14.13, §15.2 |
| V13-D1 | §4.1 unknown `first_bar_ms` | "the symbol is excluded from that window and the exclusion is counted" (contradicts §5.3 and G3) | the symbol's event stream is not removed; its `TRIGGERED` events are rejected `HISTORY_UNKNOWN` at G3; they are never in `A-pop` or candidates; counts and symbol-level information reported separately | §4.1 |
| V13-E1 | D2, V2, F2 | "Distinct event days", "Event days", "Days with candidates" | all three: distinct UTC days with at least one candidate trade; `TRIGGERED` days reported separately, never a substitute | §9, §13 |
| V13-F1 | `PENDING` at window end | not named | reported as `UNRESOLVED_AT_WINDOW_END`; never `TRIGGERED`, candidate or trade; not carried into another window | §5.3 |
| V13-G1 | VAL warm-up | "VAL may read the embargo days" | read start 2024-03-31 kept; no DEV data carried back; the first evaluable VAL close is the first close with the whole range present, counted from the VAL read start | §2 |
| V13-H1 | ATR | "Wilder ATR(14) … warm-up 100 bars" | the recursion runs from the start of the contiguous run of present bars; a missing bar ends the run and the warm-up applies again to the next run; COUNT and PERFORMANCE use the same definition | §4 |
| V13-I1 | Event day | not defined | UTC calendar date of `entry_ms`; used for D2/V2/F2 and the day-cluster bootstrap | §5.3, §11 |
| V13-J1 | Version text | v12 | v13 names; hash only after a separate LOCK approval | header, §0, §15 |
| V13-K1 | §4 ATR over contiguous runs (rev 1: run start and warm-up only) | deterministic definition: first-bar `TR = High − Low`; first ATR = mean of the first 14 valid TR; then Wilder recursion; not usable before the run has 100 completed bars; a missing bar starts a new run and the 100-bar warm-up applies again; COUNT and PERFORMANCE use the same calculation | §4 |
| V13-K2 | §2 VAL warm-up (rev 1: one parenthesis) | read window and decision window separated: read start 2024-03-31; 2024-03-31 and 2024-04-01 only as allowed warm-up/embargo data; decision window starts 2024-04-02; no DEV data in VAL warm-up; first evaluable close = first close with the whole 1,451-bar range present, counted from 2024-03-31 | §2 |
| V13-K3 | §5.3 window end (rev 1: not stated whether counted as a burst) | the event counts in the burst detection count; `UNRESOLVED_AT_WINDOW_END` is its own report counter; bursts, `TRIGGERED` and unresolved are reported separately; never `TRIGGERED`, candidate or trade; not carried to a new window | §5.3, §9 |
| V13-K4 | §10.8 EV-1, EV-2 | scope paragraph: before the first COUNT; synthetic event identities and deterministic re-derivation checks only; no market data, P&L, exit, PERFORMANCE result or performance comparison | §10.8 (wording refined in revision 3, V13-L1) |
| V13-K5 | test stages (rev 1: notes inside CD-5, CD-7, CD-8, CD-9, ME-7) | new §10.11 with two separate lists (COUNT stage, PERFORMANCE stage); every ID has exactly one stage; CD-5, CD-7, ME-7 are split into a/b sub-IDs; no ID deleted; §14.13 and §15.2 refer to §10.11 | §10.7–§10.11, §14, §15 |
| V13-K6 | §10.2 control entry price (rev 1: exception for the H1 path only, controls unaddressed) | the exception is stated as H1-path-only and not extended to RANDOM, RANDOM_SAMEDIR, REVERSE, NAIVE_FADE; what the text fixes and does not fix is listed; left open in revision 2; decided in revision 3 (V13-L3…L5) | §10.2 |
| V13-K7 | §4.1 HISTORY_UNKNOWN report | auditable table per window and symbol: symbol, `first_bar_ms` known or not, `TRIGGERED` events, G3 `HISTORY_UNKNOWN` rejections, candidates; no new inclusion or exclusion rule | §4.1 |
| V13-L1 | §10.8 EV-1, EV-2 | "a synthetic PERFORMANCE" / "the PERFORMANCE list" | EV-1: "the identity re-derivation step of PERFORMANCE (§7, §9), run on the same synthetic bars; only this step is run, no other part of PERFORMANCE"; EV-2: "in the re-derived list"; the scope sentence about "A synthetic PERFORMANCE" removed; all other scope restrictions kept | §10.8 |
| V13-L2 | §10.9 CD-5b; test identities | CD-5b described as "application to control minutes" | explicit sentence: the original v12 CD-5 rule is tested for a specific control minute `t_c`; all 52 IDs and all stage assignments kept; the full v12 → v13 mapping is in the change report | §10.9, change report |
| V13-L3 | §10.2, §10.3 RANDOM and RANDOM_SAMEDIR (decision C) | entry reference unspecified (left open in revision 2) | eligibility computed first from bp and `h_in'` only (no price of the entry minute); `F'` = open of the 1m bar beginning at `t_c`, read only after eligibility is complete; `F'` affects execution and P&L, not eligibility; P1 unchanged; if that bar is missing the selected pair is dropped and counted (`CONTROL_ENTRY_BAR_MISSING`), nothing substituted | §10.2, §10.3, CT-2 note |
| V13-L4 | §10.5 REVERSE | entry reference and levels unstated | reference = the same `open_e` as the matched H1 trade; same entry minute and `h_in`; stop and target built from its own `F'` with the bp rule of §10.3 | §10.5 |
| V13-L5 | §10.5 NAIVE_FADE (decision N1) | entry reference unstated | reference = `close_i`; E-based stop and target of §5.4 kept; the same-planned-risk statement does not apply to it; diagnostic-only role kept | §10.5 |
| V13-L6 | open items | OPEN-O4, OPEN-R2, OPEN-O6 | resolved by L1…L5; one new question recorded (OPEN-R3-1, §0.3) | §0.3 |

### 0.2 What did NOT change (checked)

| Group | Status |
|---|---|
| Strategy rules and thresholds (6 bars, 3.0 ATR_ref, volume 3.0, 1,440 rolling 6-bar sums, close location 0.70, trigger 6 bars, retrace 0.40, stop 0.10 ATR_ref, limits 0.6–2.0, target 50%, net R/R ≥ 1.2, hold 60 min, cooldown length 60 min, 24h volume ≥ 10M, listing age ≥ 30 d) | identical to v12 |
| Costs, stop/target/gap fills, missing-bar exit rules, same-bar priority, 4 bp gate, `A_spread` formula, tick/lot/min-notional policy, fill-price formula | identical |
| Date windows, fold dates, symbol lists (`h1_symbol_lists_draft.json` untouched) | identical |
| Funding rules and identities INV-F1…F5 | identical |
| D1, D3, D4, V1, V3, F1, F3 and every PERFORMANCE criterion and threshold (D5–D8, V4–V9, F4–F10); the numeric thresholds of D2, V2, F2 (120, 250, 100) | identical |
| T1–T9 and T10's timing, cooldown rules, the control eligibility rules of §10.2 items 1–6, the text of CD-1…CD-4, CD-6, CD-10…CD-14, CD-16, CD-17, FT-1…FT-6, EV-3, EV-4, CT-1, CT-3…CT-5, CT-7…CT-9 | identical (CD-5, CD-7 and ME-7 were split into a/b sub-IDs, CD-8 and CD-9 gained a stage note; CT-2, CT-6 and the §10.2 closed-bar paragraph gained the V13-B1 exception; EV-1 and EV-2 wording refined, V13-L1; in revision 3 item 6 of §10.2 gained a pointer and CT-2 a clarification sentence, with no change of content) |

Method: section-level comparison of v12 and v13 and a leaf-by-leaf comparison of the JSON constants (see the change report).

### 0.3 Open after revision 3 (stated, not resolved)
**OPEN-R3-1.** The approved decision C drops a selected RANDOM/RANDOM_SAMEDIR pair whose 1m bar at `t_c` is missing (§10.3). §10.2 item 5 defines a *placement* as a pair that "has been given a `t_c`". The approved decisions do not say whether the `t_c` of a dropped pair still blocks later placements under item 5 (it was given a `t_c`, but no control position exists). Item 5 is **not changed** in this revision; the question is for the owner. Everything else asked in OPEN-O4, OPEN-R2 and OPEN-O6 is resolved (V13-L1…L5). (The labels O1…O7 are the owner's review items; they are not the overlap classes O1…O4 of §10.6.)

### 0.4 Earlier rounds
v11→v12: N1–N7 (timing of T6 and T10, decision A). v10→v11: M1–M8. v9→v10: K1–K6. v8→v9: Z1–Z7. v7→v8: Y1–Y9. v6→v7: X1–X6. v5→v6: W1–W6. v4→v5: P1–P6. v3→v4: Q1–Q5. v2→v3: R1–R7. v1→v2: C1–C12. See the earlier files.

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
- Warm-up (ATR, volume baselines, 24h volume, funding schedule) creates no events and uses only non-forbidden dates: DEV from 2023-05-01 (klines), VAL may read the embargo days (see the VAL read window and decision window in the next bullet), FINAL warm-up uses only 2025-10-01…05 data.
- **VAL read window and decision window (v13 rev 2; separate things).** *Read window:* starts 2024-03-31 00:00 UTC. 2024-03-31 and 2024-04-01 (the embargo days) are read only as allowed warm-up and embargo data: no burst detection, no event and no decision happens at any close before the decision window starts. *Decision window:* starts 2024-04-02 (its end is as defined above, unchanged). DEV data (before 2024-03-31) is never used in the VAL warm-up and nothing is carried back from DEV. The first evaluable VAL close is the first close at which the whole §4 history range of 1,451 bars is present, counted from the 2024-03-31 read start (with no missing bar: 2024-04-05 00:55 UTC). From then on the history may include bars of the decision window itself, because they are earlier than the close being decided (causal).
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
- **Required range and missing bars (v13).** A burst test at bar `i` needs every 5m bar `i−1450 … i` (1,451 bars). If any bar of that range is missing, the burst test is `NOT_EVALUABLE`: no event is created and the symbol stays `IDLE`. A missing 5m bar therefore blocks burst evaluation at every close whose range contains it, until it has left the range; the first evaluable close afterwards is the first close whose whole range is present. The same applies after `NO_DATA` (T9, T10 in §5.3).
- **ATR over contiguous runs (v13 rev 2; deterministic).** ATR is computed per contiguous run of present 5m bars. A missing 5m bar ends the run; the next present bar starts a new run. Within a run: (1) the true range of the run's first bar is `TR = High − Low`; later bars use the true range of §5.1; (2) the first ATR value is the arithmetic mean of the first 14 valid `TR` of the run; (3) later values follow the Wilder ATR(14) recursion, `ATR_t = (13 × ATR_{t−1} + TR_t) / 14`; (4) the ATR of a bar is not usable until the run contains 100 completed bars up to and including that bar; (5) after a missing bar the new run starts again at (1) and the 100-bar warm-up applies again. COUNT and any later PERFORMANCE use this same calculation (one function). This changes no threshold or strategy rule: a burst needs 1,451 contiguous bars (above), so `ATR_ref` at bar `i−6` always lies at least 1,445 bars inside its run.

### 4.1 Listing age (R3)

- **Source:** the symbol's own archive kline data. `first_bar_ms` = open time of the first 1m bar of the **earliest monthly 1m kline file** of that symbol on `data.binance.vision` (the file list is the same listing already used in `universe_monthly.json`). `age_days(t) = (t − first_bar_ms) / 86,400,000`. The gate is `age_days(t) ≥ 30` at the decision time `t`.
- **Causality:** `first_bar_ms` is a past fact for every `t` after it, so it is known at `t`. Nothing from today's `exchangeInfo`, `onboardDate`, contract status or any current listing data is used, because that would bring today's information into the past.
- **Reading it:** `first_bar_ms` is read from the first row of that earliest file. Its month is before or inside the symbol's window coverage (the symbol lists require complete monthly coverage of the window, so every listed symbol has data from the window start month). The earliest file may predate the window (for example 2023-05 for DEV); reading one early row for this purpose is allowed because those dates are not forbidden.
- **Missing or uncertain data → the candidate is rejected (`HISTORY_UNKNOWN`; a known age under 30 days is `AGE_LT_30`), never assumed old:** no earliest file, an unreadable or empty first row, a first row whose time does not lie inside its file's month, or a failed checksum. A symbol without a known `first_bar_ms` is **not** removed from the event stream (v13): its bursts and `TRIGGERED` events are evaluated like those of every other symbol (§5.3: no gate changes the event stream). Each of its `TRIGGERED` events is rejected `HISTORY_UNKNOWN` at G3, provided it has passed G1 and G2 (the first failed gate names the rejection, §9). Such an event is never in `A-pop` and never a candidate trade, so it enters neither `n(A-pop)` nor D1, V1, F1. **HISTORY_UNKNOWN report (v13 rev 2; reporting only).** For every phase window and every symbol of that window's list, COUNT reports in one auditable table: the symbol; whether `first_bar_ms` is known (`KNOWN` or `UNKNOWN`); the number of `TRIGGERED` events; the number of events rejected `HISTORY_UNKNOWN` at G3; the number of candidate trades. The table's column totals equal the window counts reported elsewhere. The table adds no rule: it neither removes a symbol from the event stream nor adds anything to the candidate count. The `HISTORY_STATUS` table below stays as it is.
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

### 5.3 Event state machine and cooldown (per symbol)
States: `IDLE`, `PENDING` (bars `i+1…i+6` after a burst), `TRIGGERED`, `CANCELLED` (`EXTENDED`), `EXPIRED` (`NO_TRIGGER`), `LATE`, `NO_DATA`, `COOLDOWN`. All times are UTC ms; all evaluation points are 5m bar closes (`entry_ms` is a 5m bar boundary).

**Transitions (complete):**

| # | Transition | When exactly |
|---|---|---|
| T1 | `IDLE → PENDING` | at the close of 5m bar `i`, when the symbol is `IDLE` and the burst test (§5.1) is passed |
| T2 | `PENDING → TRIGGERED` | at the close of the trigger bar `k` (`i+1 ≤ k ≤ i+6`), when a valid reversal trigger (§5.2) occurs **and** the event is not `LATE`; this instant is `entry_ms` |
| T3 | `PENDING → CANCELLED` | a bar `i+1…k` makes a new extreme (`EXTENDED`, §5.2) |
| T4 | `PENDING → EXPIRED` | no trigger by the close of bar `i+6` (`NO_TRIGGER`, §5.2) |
| T5 | `PENDING → LATE` | a trigger bar exists but the retrace at its close is above 0.40 (§5.2) |
| T6 | `CANCELLED / EXPIRED / LATE → IDLE` | at the next 5m bar close, i.e. the first 5m close after the close at which the state was entered; **at that same close a new burst can be detected** (decision A, §5.3 order of evaluation); **no cooldown** |
| T9 | `PENDING → NO_DATA` | at the nominal close of the first 5m bar `i+k` (`1 ≤ k ≤ 6`) whose 5m bar is missing (not all five 1m bars present, §4) while the event is still `PENDING`, so that the §5.2 test cannot be evaluated. The event ends; it is **never resumed**, even if later bars would satisfy the trigger conditions |
| T10 | `NO_DATA → IDLE` | at the next 5m bar close, with exactly the same timing as T6, **including burst detection at that same close**; **no cooldown**. The burst test at that close follows §4: while a missing 5m bar lies in the range `i−1450 … i` (this is the case at the first close after T9) the result is `NOT_EVALUABLE` and the symbol stays `IDLE` (v13) |
| T7 | `TRIGGERED → COOLDOWN` | at exactly `entry_ms`, **independent of the result of G1–G8** (§9). The gates are evaluated afterwards and never change this transition |
| T8 | `COOLDOWN → IDLE` | at `entry_ms + 60 min` (clock rule, independent of any exit) |

`NO_DATA` (state) never produces `TRIGGERED` and never starts a cooldown. A burst that cannot be evaluated at `IDLE` gives no T1 (the symbol stays `IDLE`, no event exists). A pending event whose needed bar is missing follows T9 and T10. A missing bar **after** the trigger bar changes nothing in the state machine (the event is already `TRIGGERED`). The state `NO_DATA` (detection stage) is a different thing from the gate label `NO_DATA` (G1, §9); the counts are kept apart.

**Order of evaluation at every 5m bar close `t` (fixed in v12, unchanged in v13):**
1. **Cooldown expiry:** if the symbol is in `COOLDOWN` and `t ≥ entry_ms + 60 min`, apply T8 (`COOLDOWN → IDLE`).
2. **Return from a terminal state:** if the symbol is in `CANCELLED`, `EXPIRED`, `LATE` or `NO_DATA` and entered that state at the previous 5m close (`t − 5 min`), apply T6 or T10 (`→ IDLE`). So T6/T10 are due exactly one 5m close after the terminal state was entered.
3. **Burst detection:** if the symbol is `IDLE` after steps 1 and 2, run the burst test (§5.1) on the bar closing at `t`. A symbol that is `PENDING`, `COOLDOWN`, or in a terminal state that is not yet due detects nothing.
4. **Burst found:** apply T1 (`IDLE → PENDING`); the new event has its own bar `i`, `E`, `S`, `B` and `ATR_ref`. **No burst found (or a burst that cannot be evaluated):** the symbol stays `IDLE`.

- **Same close (decision A):** one close `t` can carry both the return to `IDLE` (step 1 or 2) and a new burst detection (steps 3–4). It cannot do so at the close where a terminal state was entered (that return is due one close later), nor while the symbol is `PENDING`, `COOLDOWN` or `NO_DATA`/terminal and not yet due. A symbol that is `PENDING` at the start of `t` is resolved at `t` (T2–T5, T9) and is not `IDLE` at step 3.
- **No restart:** the earlier event (`CANCELLED`, `EXPIRED`, `LATE` or `NO_DATA`) is never restarted or resumed, also not when later bars would satisfy its trigger conditions. Only a **new** event can be created, and only from a new burst found at step 3. The burst test itself (§5.1) is unchanged; it reads the bars it always reads.
- **First allowed burst detection after a `TRIGGERED` event:** the first 5m bar close that is **equal to or later than** `entry_ms + 60 min`. A close at `entry_ms + 60 min − 5 min` is blocked; a close at `entry_ms + 60 min` is allowed (step 1 runs before step 3 at the same close).

- **`TRIGGERED`** is decided by closed 1m kline data (prices and quote volume) up to the trigger bar close. `entry_ms` = the trigger bar close = the open of the entry bar (§5.4). The event identity is `symbol|entry_ms|side`.
- **Cooldown (decision B, unchanged):** every `TRIGGERED` event starts a cooldown, also when it is later rejected by any gate G1–G8. `LATE`, `CANCELLED`, `EXPIRED` and events ended by missing data (`NO_DATA`, T9) start **no** cooldown.
- **Two different things:** a `TRIGGERED` event is an *event* (it exists, counts for the cooldown, and goes to the gates). A **candidate trade** is a `TRIGGERED` event that passes **all** of G1–G8 (§9); it is always executed. Every candidate trade is a `TRIGGERED` event; a `TRIGGERED` event can be rejected by a gate and then opens no trade but still blocks the symbol.
- **Event stream:** which events exist, their sides and `entry_ms` depend only on closed 1m kline data up to the trigger bar close, never on exits and **never on any gate result** (liquidity, listing age, spread, `GEOMETRY`, `NET_RR`, funding). So the event stream is the same in DEV, VAL and FINAL logic and does not change when a gate parameter changes.
- **Canonical cooldown window** (used by §10.2 item 4 with the same bounds): `[entry_ms, entry_ms + 60 min)`, half-open: a time `t` is inside it iff `entry_ms ≤ t < entry_ms + 60 min`. The state is `COOLDOWN` inside it and `IDLE` again at its end.

- **Window end (v13 rev 2).** A symbol that is still `PENDING` at the end of the phase's decision window gives an event reported as `UNRESOLVED_AT_WINDOW_END`. The event is **included in the burst detection count** (the burst was detected, T1 happened). It is never `TRIGGERED`, never a candidate trade and never a trade. It is not carried into another window and is not continued in a later window. Three counts are reported separately and never merged: bursts detected, `TRIGGERED` events, and `UNRESOLVED_AT_WINDOW_END` events (a report counter of its own).
- **Event day (v13).** The event day of a `TRIGGERED` event is the UTC calendar date of its `entry_ms`. Per-day counts, D2, V2, F2 and the day-cluster bootstrap (§11) use this definition; an `entry_ms` of exactly 00:00:00 UTC belongs to the new day.

### 5.4 Entry, stop, target (decision at the trigger bar close; direction `s = +1` LONG after a down-burst, `s = −1` SHORT after an up-burst)
- Entry bar `e` = the 1m bar opening at the trigger bar close. `ref_e = open_e`. Entry fill `F = ref_e × (1 + s(σ + h_in/2)/10⁴)`, σ = 2.0 bp.
- **Entry-bar exception (v13, the only one).** `open_e` is the only value of the entry bar that is read at the decision, and it is used only for the entry fill `F` (and therefore for the quantities derived from `F`: `D_s`, `D_t`, `reward`, `risk`, i.e. G6 and G7). The high, low, close and volume of the entry bar are never used for the entry decision, the event stream or any of G1–G8. The presence of the entry bar is checked at G1 (`NO_DATA`). The fill formula and all thresholds are unchanged. (The exit model of §8 reads the entry bar's high and low later, as part of the position, not at the decision.)
- Stop level `L_s = E − s×0.10×ATR_ref` (LONG: below the burst low; SHORT: above the burst high).
- Target level `L_t = E + s×0.5×B` (the 50% retracement of the burst).
- Distances from the fill: `D_s = s(F − L_s)`, `D_t = s(L_t − F)`. Skip (`GEOMETRY`) unless `0.6 ATR_ref ≤ D_s ≤ 2.0 ATR_ref` and `D_t > 0`.
- Net reward/risk gate (`NET_RR`): `reward = D_t − F(2f)/10⁴ − L_t(σ + h_plan/2)/10⁴`, `risk = D_s + F(2f)/10⁴ + L_s(1.5σ + h_plan/2)/10⁴`, with f = 5 bp. Skip if `reward / risk < 1.2`.
- **Why `h_plan = h_in` (R5):** at the decision the exit spread `h_out` does not exist yet (it belongs to a future minute and, in DEV, to a future bookTicker window). The only spread known at the decision is the entry spread, so the gate uses it as a **planning estimate** for the exit leg. In VAL/FINAL `h_plan = A_spread` (which is also `h_in` and `h_out`). `h_plan` is a standard, simple estimate: it is **not** a conservative bound (a stop exit during a fast move can see a wider spread) and it is **never charged**. Charged costs in the P&L (§8) always use the realized `h_out` of the exit minute (DEV: measured; VAL/FINAL: `A_spread`). `h_plan` and `h_out` are separate fields in every output. PERFORMANCE reports, as a diagnostic only, the mean of `h_out − h_plan` and how many trades the gate would have decided differently with the realized `h_out`; the diagnostic never changes a result.
- Gates at the decision (applied to a `TRIGGERED` event, §5.3): liquidity (§4), listing age ≥ 30 days, DEV spread gate `h_in ≤ 4.0 bp`, funding gate (§6). Any failure is a counted rejection of the event; the event still exists and its cooldown (§5.3) still applies.
- A `TRIGGERED` event that passes every gate G1–G8 is a candidate trade and is **always executed**; no outcome-based rejection exists.

### 5.5 Direction symmetry
LONG and SHORT use the same thresholds, mirrored. Reported separately; no side is dropped without a new version.

## 6. Funding gate (C2)

C20's existing functions are the specification and are reused without change: `funding_schedule_at`, `next_settlement`, `hold_settlements`, `funding_cost_usdt` in `backend/app/research/c20/sim.py`, with C20's 36 funding/settlement unit tests (1h, 2h, 4h, 8h; interval change; missing record; stale record; 1 ms `calc_time` offset), all passing today.

- **Calendar:** from the funding file rows `(calc_time, funding_interval_hours, rate)`. Only rows with `calc_time ≤ decision time` are used (causal). The calendar is known only if the last two rows have the same interval in {1, 2, 4, 8} h, are exactly one interval apart, and the last row is less than one interval old. Otherwise it is **unknown → the candidate is rejected** (`NO_FUNDING_DATA`). Nothing is guessed, no zero rate is assumed, and no fixed 00/08/16 grid is used.
- **Interval changes:** a change is only seen from the rows already published at the decision time, so no look-ahead. Right after a change the calendar is unknown until two consecutive rows agree, and trades are rejected in that time.
- **Relation to the 60-minute hold:** the maximum hold is 60 minutes from `entry_ms` (§5.4: exit bar `e+59`, exit at `entry_ms + 60 min`). The gate rejects when `next_settlement(decision) ≤ entry_ms + 60 min`, i.e. any settlement inside `(entry_ms, entry_ms + 60 min]`. (C20 applied the same rule to its 30-minute hold.)
- **Funding in the result:** with the gate, the primary result has no funding cash flow. If an off-calendar real record (an interval change inside the hold, seen only afterwards) falls in `(entry, exit]`, it is charged as in C20 (not rejected, because rejecting after the fact would use future information), and such trades are counted and reported. Sensitivity S6 charges funding on trades that the gate would have blocked, only to show the size of the effect.
- **Verification status:** the code and its unit tests are verified now. The calendar for the H1 symbols themselves has not been checked on real files, because that needs the (small) funding files and no download is allowed here. At every COUNT stage the report lists, per symbol, the intervals seen, the number of unknown-calendar rejections and the interval changes (see the 10% rule below).
- **Unknown-calendar ratio and the 10% rule (P4).** For each phase window: `funding_unknown_ratio = N_NO_FUNDING_DATA / N_funding_checked`, where `N_funding_checked` is the number of events that passed every other gate (burst, trigger, retrace, geometry, `NET_RR`, liquidity, listing age, and in DEV the spread rules) and so reached the funding check; `N_NO_FUNDING_DATA` is how many of them had an unknown calendar. The ratio is computed per window, and also per symbol, per month and per reason. Reasons (exhaustive, as in C20's `funding_schedule_at`): `NO_FILE`; `FEWER_THAN_2_ROWS`; `INTERVAL_NOT_IN_1_2_4_8`; `INTERVAL_INCONSISTENT` (the last two rows disagree on the interval); `ROW_GAP` (rows not exactly one interval apart); `STALE` (last row at least one interval old).
- **Zero denominator (W3):** if `N_funding_checked = 0` for a window, the ratio is **undefined**, not 0%. The funding status of that window is `NO_FUNDING_SAMPLE`; it is not `OK`, and nothing is assumed about whether funding data would have been adequate. The same applies per symbol, per month and per reason: a cell with a zero denominator shows `n/a` (never 0%) and is not counted for or against the 10% rule, which applies to the window ratio only. `NO_FUNDING_SAMPLE` blocks automatic PERFORMANCE exactly like `FUNDING_UNKNOWN_HIGH`.
- **Five separate counts in every COUNT report (X2), per window and also per symbol and month; `n/a` for a zero denominator:**
  - `N_funding_checked` = events that passed every gate before the funding check (§9 gate order G1–G7, which in DEV includes the spread gates) and so reached it;
  - `N_NO_FUNDING_DATA` = of those, events whose funding calendar is unknown at the decision (the six reasons above);
  - `N_FUNDING_WINDOW` = of those, events whose calendar is known and a settlement falls in `(entry_ms, entry_ms + 60 min]`;
  - `N_funding_passed` = of those, events with a known calendar and no settlement in that window;
  - `N_candidates` = candidate trades, as counted for D1–D4, V1–V3, F1–F3.
- **Identities (testable invariants, checked by every COUNT before it writes its report; a failure is `INVALID_RUN`):**
  - **INV-F1:** `N_funding_checked = N_NO_FUNDING_DATA + N_FUNDING_WINDOW + N_funding_passed`, and each term is an integer ≥ 0.
  - **INV-F2:** `N_candidates = N_funding_passed`.
  - **INV-F3:** `N_funding_checked = 0 ⇒ N_candidates = 0` (follows from INV-F1 and INV-F2).
  - **INV-F4:** the ratio `N_NO_FUNDING_DATA / N_funding_checked` is printed only when `N_funding_checked > 0`; when it is 0 the window status is `NO_FUNDING_SAMPLE`, no percentage is shown, and the cell reads `n/a` (never 0%).
  - **INV-F5:** `N_candidates ≤ N_funding_checked`.
- **The counting assumption behind INV-F2 and INV-F3:** the funding check is the **last** gate in the §9 order (G8), and no gate, cooldown, truncation or other rule removes an event **after** it. So every candidate has necessarily passed through the funding check, and an event that never reached the check cannot be a candidate. This is a property of the protocol's gate order, not of the data. The cooldown (§5.3) starts at every `TRIGGERED` event and acts on event **detection**, before any gate, so it removes nothing after the funding check and is not an additional filter after funding; window-end truncation acts on positions, not on candidates. If anyone adds a gate after funding, INV-F2/F3 no longer hold and the protocol must be versioned.
- **Consequence for the sample criteria:** `N_funding_checked = 0` ⇒ zero candidates ⇒ D1 (or V1, F1), D2 and D3 fail, so the COUNT result is `INSUFFICIENT_SAMPLE_<phase>` and the status `NO_FUNDING_SAMPLE` is printed beside it. No state exists in which a window passes D1–D4, V1–V3 or F1–F3 with `NO_FUNDING_SAMPLE`.
- **If the ratio exceeds 10% in the window:** the COUNT result carries the flag `FUNDING_UNKNOWN_HIGH` (for example `COUNT_PASS_FUNDING_FLAG`). **No PERFORMANCE stage is run, automatically or by default.** The report shows the ratio, the per-symbol table and the reasons; any PERFORMANCE run for that window needs a separate, explicit user decision made after seeing them. This rule only blocks automatic progress and does not change the funding gate, the sample criteria or any threshold. If the ratio is 10% or lower the normal separate-approval path of §9 applies. Earlier headers seen in the feasibility audit (BTC 2022-06, 2023-06, 2024-06, 2025-02 and DOGE 2024-06) confirm the column layout `calc_time, funding_interval_hours, last_funding_rate`.

## 7. Spread (C6): measured vs assumed

**DEV measured spread (bookTicker).** Fields: best bid `b` and best ask `a`, event time in ms UTC.
- Valid tick: `b > 0` and `a > b`. Locked or crossed books (`a ≤ b`) are not valid.
- Relative spread of a tick: `10⁴ × (a − b) / ((a + b)/2)` basis points.
- **Entry spread `h_in`:** median over valid ticks with `event_time ∈ [t_e − 60 s, t_e)` where `t_e` is the entry bar open. Requires ≥ 10 valid ticks and the latest valid tick no older than 10 s before `t_e`. Otherwise the candidate is rejected `NO_SPREAD` (decision-time rule, causal). `h_in ≤ 4.0 bp` is also a gate.
- **Exit spread `h_out`:** median over valid ticks within the 1m bar of the exit, `[t_j, t_j + 60 s)`, requires ≥ 10 valid ticks. Otherwise use the most recent valid minute within the previous 5 minutes, otherwise `h_in`. (No outcome-based rejection.) The fallback frequency is reported.
- All timestamps are UTC milliseconds; bookTicker event time is matched to kline open time by floor to the minute.

**VAL and FINAL assumed spread.** `h_in = h_out = A_spread`. Definition (W4), fixed now, before any result:
- **Population `A-pop`:** all DEV `TRIGGERED` events (§5.3; the cooldown of §5.3 is already applied, and `LATE` events are not `TRIGGERED`) that (a) reach the gates (§9) and (b) pass the liquidity gate (§4) and the listing-age gate (§4.1), and (c) have a **valid measured entry spread** `h_in` by the §7 rule (≥ 10 valid ticks, last tick ≤ 10 s old). They are included **regardless of** the 4.0 bp spread gate, `GEOMETRY`, `NET_RR` and the funding gate. So events with a valid spread above 4.0 bp **are included**; events with no valid `h_in` (`NO_SPREAD`) **are not included**, and the number excluded is reported.
- **Why this population:** the assumed spread should describe the spread at burst/trigger moments, without choosing by the outcome of the spread gate or of gates that depend on the spread (`NET_RR`, `GEOMETRY`). Using only executed candidates would cut off the wide tail and understate the cost. The data flow supports it: COUNT already measures `h_in` for every event that reaches the spread check, and DEV PERFORMANCE re-runs the same deterministic detection, in which the event stream (including the cooldown of rejected events) does not depend on any gate; no outcome is needed to build `A-pop`.
- **Statistic:** `P75` by the nearest-rank rule on the ascending `h_in` values (`rank = ceil(0.75 × n)`), then `A_spread = max(2.0 bp, ceil(P75 / 0.5) × 0.5 bp)` (a value already on a 0.5 grid does not move).
- **No sample guarantee (X1).** The protocol states **no** relation between `n(A-pop)` and the number of candidates, and the fact that D1 passes is not a minimum-sample guarantee for `A-pop`. `TRIGGERED` events with no valid measured `h_in` (`NO_SPREAD`) lie outside `A-pop`; so can events removed by `LATE`, liquidity or listing age. **No minimum-sample threshold for `A-pop` is added.** The real `n(A-pop)` is always reported in the COUNT and PERFORMANCE reports. If `n(A-pop) = 0`, `A_spread` is `A_SPREAD_UNDEFINED`: no value is computed or invented and VAL is not opened.
- **Event identity (X4):** `event_id = symbol + "|" + t_e_ms + "|" + side` with `t_e_ms` the UTC ms of the entry bar open (the trigger bar close) and `side` `LONG` or `SHORT`. The cooldown (§5.3) makes it unique per symbol. Identities are compared as exact strings.
- **COUNT records, PERFORMANCE reproduces:** the DEV COUNT report contains the sorted list of `A-pop` identities (written to its own file, hashed with the report), `n(A-pop)`, the `NO_SPREAD` count, and the sorted list of candidate identities. COUNT checks only whether `h_in` **is valid**; it computes **no** P75, median, mean or any other spread distribution statistic. DEV PERFORMANCE derives both sets again from the same data and must obtain **exactly** the same identities; any difference (an identity missing, added or changed) is `INVALID_RUN` and all results of that run are discarded. PERFORMANCE then reads the measured `h_in` of exactly those `A-pop` identities and computes the nearest-rank P75 from them. It cannot add, remove or re-qualify an event. This mechanism is a consistency check, not a data or strategy filter.
- **Timing and freeze:** computed once in the DEV PERFORMANCE run (the stage that reads spread values), written to a freeze record with its SHA-256, and fixed before VAL COUNT starts. The freeze record also stores the SHA-256 of the `A-pop` identity list.
- **Stop:** if `A_spread > 4.0 bp`, VAL is not opened (`SPREAD_TOO_WIDE`). Because `A-pop` includes events above 4.0 bp, this stop is somewhat more likely than under the narrower wording of v5; this is stated, not tuned.
- The spread gate cannot be applied in VAL/FINAL; that limit is reported.
- **`A-pop` and D6 are different populations (X3).** `A-pop` contains events that passed G1–G4 (§9), whether or not they later failed the 4.0 bp gate, `GEOMETRY`, `NET_RR` or the funding gate. The executed DEV candidates (the D6 population) are the events that passed **every** gate G1–G8. The two populations are defined by different gates and can differ in size and in their medians; this protocol states no size relation between them (X1). Reports show three separate lines: median `h_in` of the executed candidates (the only input of D6), median `h_in` of `A-pop`, and P75 of `A-pop`. `A-pop` statistics are **never** used in D6, and D6 is never replaced by an `A-pop` number.

**Separation:** every table has two cost labels, `SPREAD=MEASURED` (DEV) and `SPREAD=ASSUMED` (VAL, FINAL, and the DEV fixed-2 bp twin run). They are never pooled in one statistic. DEV measured results and the assumed-spread results are never averaged together.

## 8. Costs and fills (C5)

Constants: taker fee `f = 5.0 bp` per leg (all exits are market orders); slippage `σ = 2.0 bp`, stop slippage multiple `m = 1.5`; notional `N = 250 USDT` (50 margin × 5). Quantity `q = N / F`.

For each 1m bar `j = e, e+1, …, e+59` with open `o_j`, high `H_j`, low `L_j`, close `c_j`:

- **Adverse touch (stop):** LONG `L_j ≤ L_s`; SHORT `H_j ≥ L_s`.
- **Favorable touch (target):** LONG `H_j ≥ L_t`; SHORT `L_j ≤ L_t`.
- **Priority (deterministic):** if the stop is touched in bar `j`, the **stop wins**, even when the target is also touched in the same bar (conservative). Otherwise, if the target is touched → target. If neither is touched through bar `e+59` → time exit.
- **Stop exit.** Reference price `ref_s = o_j` if the bar opens at or beyond the stop (`s(o_j − L_s) ≤ 0`, a gap); otherwise `ref_s = L_s`. A gap therefore fills at the worse open, which can lose more than 1R and is kept as is. Exit fill `X = ref_s × (1 − s(m·σ + h_out/2)/10⁴)`.
- **Target exit.** Reference `ref_t = L_t` always (no benefit from a favorable gap, conservative). `X = L_t × (1 − s(σ + h_out/2)/10⁴)`.
- **Time exit (bar `e+59` present).** At the close of bar `e+59` (`entry_ms + 60 min`): `ref = c_{e+59}`, `X = ref × (1 − s(σ + h_out/2)/10⁴)`.
- **Window end.** If the window ends before bar `e+59`, the same time-exit formula is used at the close of the last 1m bar of the window if it is present, otherwise by the rule below with the window end taking the place of `e+59`.
- **Missing 1m bars inside the position's life (v11, deterministic).** Slot `j` (`j = e … e+59`) has open time `entry_ms + (j − e) × 60,000`; it is **present** if a complete 1m bar exists in the data for it, otherwise **missing**. The entry bar `e` is always present for an executed trade (entry-time missing data rejects the candidate causally, G1). Let `j*` be the **last present slot** with `j* ≤ e+59` (or `≤` the last slot of the window if the window ends first); `j*` always exists because slot `e` is present.
  1. **Stop and target on present slots only.** Slots are tested in order with the rules above. A missing slot gives no touch, no gap fill and no price: nothing is inferred or interpolated. A touch that happened only inside a missing slot and is not visible in any present slot is **not detected**; the trade continues. This is a data limitation, stated and not corrected by assumption. If the next present slot opens at or beyond the stop, the gap rule above applies (fill at that observed open); if it opens beyond the target, the target rule above applies (fill at `L_t`, no gap benefit).
  2. **Slot `e+59` present:** normal time exit (previous bullet).
  3. **Slot `e+59` missing (alone, or together with missing slots up to the end of the 60 minutes), and no stop or target touch on present slots:** time exit at the close of slot `j*`: `ref = c_{j*}`, exit time `open_time_{j*} + 60 s`, `X = ref × (1 − s(σ + h_out/2)/10⁴)`, with `h_out` measured at that exit time by the §7 rule (DEV) or `A_spread` (VAL/FINAL). The trade is flagged `TIME_EXIT_EARLY` and its lag `L = entry_ms + 60 min − exit time` is recorded.
  4. **Never used:** any bar with open time after the slot `e+59` (or after the window end), any price of a missing slot, any interpolated price. Reason: the only prices that are real **and** inside the position's life are those of present slots; a later bar would be a price after the nominal end of the position (and could be past a funding settlement or the window end), and an interpolated price would be invented.
  5. **Funding and cooldown are unaffected:** the funding gate (§6) has already checked the full nominal window `(entry_ms, entry_ms + 60 min]`, so an earlier exit lies inside a window with no settlement; the cooldown and the control intervals stay clock rules (`entry_ms + 60 min`, `t_c + 60 min`), independent of the actual exit time.
  6. **Invariant INV-X1:** for every executed trade the entry slot `e` is present and `j*` exists. A violation (an executed trade with no present entry slot) is `INVALID_RUN`; results are discarded. No other invalid state is needed: the rule always returns a real observed price, so no `INVALID_DATA` exit is defined and no trade is removed afterwards (an after-the-fact removal would be selection on data after the entry).
  7. **No tolerance threshold is added** for how many bars may be missing (that would be a new numeric rule). Instead, every PERFORMANCE report shows, per phase: the number of trades with at least one missing slot, with `e+59` missing, with `TIME_EXIT_EARLY`, and the mean and maximum lag `L`; the mean net R of these trades next to all others is shown as a descriptive line. These lines never change a result or a criterion. The user decides after seeing them whether a later version is needed.
  8. **Same rule for all positions:** H1 trades, RANDOM, RANDOM_SAMEDIR, REVERSE and NAIVE_FADE use the same exit model (§10.1), so the same rule applies to them.
- **P&L:** `pnl = s(X − F) × q − f × q × (F + X)/10⁴ − funding_cash` (funding is zero unless the off-calendar exception of §6 applies).
- **Planned risk** `= D_s × q`. **Net R** `= pnl / (D_s × q)`; costs are not in the denominator. Gross R is `s(X − F)q` before fees and **after** the spread and slippage already contained in the fill prices; the report splits fee, spread and slippage by recomputing each component separately.

### 8.1 Tick size, lot size, minimum notional (R6)

- **Primary test = C20 Addendum 1 primary policy, applied unchanged to H1:** no tick-size rounding of entry, stop, target or exit levels; no lot-step rounding (quantity `q = N / F`, unrounded); no minimum-notional filter. Reason (same as C20): historical exchange metadata is not available. The public archive has no exchange-info history, the repository has none, and today's `exchangeInfo` would present today's rules as historical.
- C20's tick-rounding implementation note (N1–N5: entry fill not rounded; stop and target rounded outward when a tick is set) describes the **stress scenarios** only. It does not apply to the H1 primary test, because the primary test uses no tick.
- **Stress sensitivities (added in v5):** C20 Addendum 1's tick (0.01%, 0.05% of price) and minimum-notional (5, 100 USDT) values are used as four separate, decision-free sensitivity reports in §8.2. They do not change the primary test above.
- **Recorded limits (unquantified, no new assumption):** real rules can only remove trades or make fills slightly worse; their size is not measured for H1. Net R is a ratio of money amounts, so rounding the quantity to a lot step changes the position size more than R. The notional `N = 250 USDT` is above the 5 and 100 USDT levels used in C20's minimum-notional stresses, so a minimum-notional rejection is not expected at those levels, but the true historical minimum for each H1 symbol is unknown. For high-priced symbols (for example `MKRUSDT` in the DEV list) a minimum lot could exceed `N`; this is not modeled and not measured. Tick size matters most for low-priced symbols (stop/target rounding of several basis points); not modeled.
- Every H1 result table carries this limitation next to it, as C20's primary results do.

### 8.2 Tick and minimum-notional stress sensitivities (P3)

**Status of these numbers:** hypothetical stress values taken from C20 Addendum 1 (A3). They are **not** historical Binance exchange rules and are never presented as such. Current exchange information is not used. They are **not decision-bearing**: they do not change the primary result, the main D/V/F thresholds, any result name, or any parameter. They are not chosen from, optimized on or used to select anything.

Four separate reports (not combined, unlike C20's S5–S8):

| ID | Change relative to the primary test (nothing else changes) |
|---|---|
| T1_TICK_0.01PCT | tick = 0.0001 × reference price |
| T2_TICK_0.05PCT | tick = 0.0005 × reference price |
| M1_MINNOTIONAL_5 | minimum notional 5 USDT |
| M2_MINNOTIONAL_100 | minimum notional 100 USDT |

Definitions (the same as C20's, applied to H1's geometry):
- **Reference price** = `open_e`, the open of the entry 1m bar. The tick of a trade is fixed from it at entry.
- **Tick rounding (T1, T2):** the stop level `L_s` and target level `L_t` of §5.4 are rounded **outward** (away from the entry): LONG stop rounded down, LONG target rounded up; SHORT stop rounded up, SHORT target rounded down; tolerance 1e-9 ticks so a level already on the grid does not move. The entry fill `F` and all exit fills are not rounded (the exit reference is the rounded level, then the §8 slippage/spread is applied). After rounding, the geometry gates (`GEOMETRY`, `NET_RR`) are evaluated again with the rounded levels. A candidate rejected only because of rounding is counted as `TICK_REJECT`.
- **Minimum notional (M1, M2):** a trade with `quantity × F` below the threshold is rejected `MIN_NOTIONAL`. Because H1 sets the quantity so that `quantity × F = N = 250 USDT` exactly, no trade falls below 5 or 100 USDT; M1 and M2 are expected to reject **zero** trades by construction. They are reported anyway (with the count, which must be 0 unless something else is wrong) so the check is visible.
- **M1 and M2 are not a check of real rules (W5).** The expected zero rejections follow only from the protocol's own sizing (`N = 250 USDT`, `q = N / F`). They say nothing about Binance's actual historical minimum-notional rules, which are unknown here. M1 and M2 are hypothetical, decision-free checks.
- **Lot step stays unrounded** in all four.
- **What each report shows:** candidates, trades rejected because of the scenario, net R, gross R, profit factor, the day-cluster 95% CI, and the change in mean net R against the primary result on the same days. H1 only: the controls are not re-run under these stresses. Each table is labelled **"hypothetical stress scenario, not exchange metadata, not a decision input"** and is never merged with the primary table.
- They run in the same PERFORMANCE run of each phase as the primary test (no extra look at FINAL).

## 9. Stages (C1)

For each of DEV, VAL, FINAL the two stages are separate runs with separate approval.

**Gate order and labels (fixed; used for rejection reasons and for the definitions of `A-pop` and the funding counts).** An event is labelled by the **first** gate it fails; it is a candidate trade only if it passes all of them. Only `TRIGGERED` events (§5.3) reach the gates; `CANCELLED`, `EXPIRED`, `LATE` and `NO_DATA` (state) events never do. A gate rejection never removes the cooldown that the `TRIGGERED` event started (§5.3), and no gate result can change the event stream.
`G1 NO_DATA` → `G2 LIQUIDITY` → `G3 AGE_LT_30 / HISTORY_UNKNOWN` → `G4 NO_SPREAD` (DEV) → `G5 SPREAD_GATE` (DEV) → `G6 GEOMETRY` → `G7 NET_RR` → `G8 funding` (`NO_FUNDING_DATA`, `FUNDING_WINDOW`). The order changes only which label an event receives, never which events pass. `A-pop` = events that pass G1–G4. `N_funding_checked` = events that pass G1–G7.

**COUNT stage** (code path that has no exit logic at all)
- Computes: bursts, `TRIGGERED` events, detections blocked by `COOLDOWN`, expirations, cancellations, late skips, pending events ended by missing data (`NO_DATA` state, T9; not the G1 gate count), pending events unresolved at the window end (`UNRESOLVED_AT_WINDOW_END`, a separate counter), rejections by reason (`NO_DATA`, `LIQUIDITY`, `AGE_LT_30`, `HISTORY_UNKNOWN`, `SPREAD_GATE` (DEV), `NO_SPREAD` (DEV), `GEOMETRY`, `NET_RR`, `NO_FUNDING_DATA`, `FUNDING_WINDOW`), candidate trades, candidate trades per symbol, per day, per month, funding-interval statistics, distinct UTC days with at least one candidate trade (the basis of D2, V2 and F2; the number of distinct UTC days with at least one `TRIGGERED` event is reported separately, as a descriptive line that never replaces D2, V2 or F2); the funding unknown ratio and its status per window (`OK`, `FUNDING_UNKNOWN_HIGH` or `NO_FUNDING_SAMPLE`, §6) with per-symbol, per-month and per-reason cells (`n/a` where the denominator is zero); the five funding counts of §6 with the identities INV-F1…F5; in DEV also `n(A-pop)`, the `NO_SPREAD` count and the sorted `A-pop` and candidate event identities (§7).
- Never computes: exits, stop/target/time outcomes, P&L, net or gross R, win rate, PF, MFE/MAE, any price statistic after the trigger bar, controls, or any spread distribution statistic (no P75, median, mean or histogram of `h_in`); it only counts rejections and `n(A-pop)` and lists identities.
- Evaluates only the sample criteria: D1–D4, V1–V3, F1–F3 (§10) on **candidate trades**. Because there is no outcome-based rejection, candidates equal executed trades, except window-end truncation, which does not change the count.
- Its report is hashed. Its decision is one of `COUNT_PASS`, `COUNT_PASS_FUNDING_FLAG` (§6; a flagged result can never start PERFORMANCE without a separate explicit decision), `INSUFFICIENT_SAMPLE_<phase>` (printed together with the funding status when that status is `NO_FUNDING_SAMPLE`). A `COUNT_PASS` or `COUNT_PASS_FUNDING_FLAG` does **not** open PERFORMANCE; the user approves that separately. A window with funding status `NO_FUNDING_SAMPLE` cannot reach `COUNT_PASS` (it has no candidates, §6).

**PERFORMANCE stage** (only after `COUNT_PASS` and a new approval)
- Computes net R and the other performance statistics, controls, folds, bootstraps, sensitivity scenarios, and evaluates the remaining criteria. In DEV it re-derives the `A-pop` and candidate identities, requires them to equal the COUNT lists exactly (else `INVALID_RUN`), and computes and freezes `A_spread` (§7).
- Runs once. No re-run after seeing results.

## 10. Controls (C3, R1, R2)

### 10.1 Common rules
All controls use the same fill/exit/cost model as §8 (exit logic, taker fee, slippage, funding gate) and the same planned stop and target distances in **basis points of price** as the matched H1 trade: `stop_bp = D_s / F × 10⁴`, `target_bp = D_t / F × 10⁴` (taken from the H1 trade's planned values). Using basis points makes the planned risk and reward, and their cost shares, equal in each pair. Comparisons are paired, on matched pairs only; H1 trades without a matched control are dropped from the comparison and counted.

Matching is a statistical device: the pair copies the H1 trade's geometry, which is known only after the H1 trade exists (possibly later in the day than the control minute). That is allowed for a comparator, because the control is not a tradable rule and the copied numbers say nothing about the control minute's price path. What is **not** allowed is using later information to decide whether a control minute is eligible (§10.2).

### 10.2 Eligibility of a control minute uses only information known at that minute (R1)
**Closed-bar rule (P1), applying to every number computed for an eligibility test (burst test, ATR, volume baselines, 24h volume, state machine, liquidity and other gates, listing age, spread ticks, funding rows):**
- A **1m bar** may be used at `t_c` only if `open_time + 60,000 ≤ t_c`.
- A **5m bar** may be used at `t_c` only if `open_time + 300,000 ≤ t_c`. A 5m bar is built only from five completed 1m bars, so it needs the fifth 1m bar's `open_time + 60,000 ≤ t_c` too (the same condition).
- Equality counts as closed: a bar that closes exactly at `t_c` is usable (it closes at the very instant the decision minute opens). A bar with `open_time + duration > t_c` is **never** read, not even its open or its volume so far.
- The rule is identical for the H1 decision path (at the trigger bar close `t_e`, the trigger bar has `open_time + 300,000 = t_e`, so it is usable), with one exception (v13): the 1m entry bar with `open_time = t_e` is not usable except that its `open` is read as `ref_e` for the entry fill `F` (§5.4) and its presence is checked at G1 (§9). Its high, low, close and volume are never read at the decision.
- bookTicker ticks and funding rows have their own causal rules (§6, §7): `event_time < t_c` for ticks, `calc_time ≤ t_c` for funding rows.

Let `t_c` be a control decision minute (the open of a 1m bar). It is eligible only if all of the following hold, each evaluated under the closed-bar rule above and from earlier-placed items only:
1. **Same symbol and same UTC day as the matched H1 entry** (calendar facts).
2. **Window:** `t_c` is inside the phase's decision window, and `t_c + 60 min ≤` the phase end (calendar facts).
3. **Non-event:** the symbol is not `PENDING` at `t_c` in the event state machine (§5.3) run causally up to `t_c`, **and** no burst (§5.1, whether or not it led to a trade) was detected at any 5m bar close in `(t_c − 90 min, t_c]`. Bursts that close **after** `t_c` are never consulted. If the burst test cannot be evaluated at the relevant closes (`NO_DATA`), `t_c` is not eligible. The `COOLDOWN` state is **not** tested here; it is tested only by the canonical rule of item 4.
4. **Canonical H1 cooldown rule (the only rule about `TRIGGERED` events):** `t_c` is **not eligible** if there is a `TRIGGERED` event (§5.3) on that symbol with `entry_ms ≤ t_c < entry_ms + 60 min`. This is exactly the canonical cooldown window of §5.3, half-open `[entry_ms, entry_ms + 60 min)`. Details that apply without exception:
   - It does not matter whether that event opened a trade or was rejected by any of G1–G8; no gate result is consulted.
   - `t_c = entry_ms` is **blocked** (the state is `COOLDOWN` from exactly `entry_ms`, §5.3 T7). `t_c = entry_ms + 60 min` is **free** (the cooldown has ended, §5.3 T8).
   - Only events with `entry_ms ≤ t_c` are consulted: the trigger bar closes at `entry_ms`, so it is usable at `t_c` under the closed-bar rule above. A `TRIGGERED` event with `entry_ms > t_c` is **never** consulted, so no future event can change the eligibility of an earlier `t_c`.
   - Consequence: a control cannot be entered in the minute `t_c = entry_ms` of a `TRIGGERED` event, including the matched H1 event; a control entered earlier can still overlap a later H1 position (§10.6).
   - The same function is applied to RANDOM and RANDOM_SAMEDIR, which use the same `t_c` of a pair (§10.3). It uses only closed 1m kline data (§5.3 event stream).
5. **Control–control cooldown (separate rule, controls only; it is not the H1 cooldown):**
   - A **placement** is a pair (RANDOM and RANDOM_SAMEDIR together) that has been given a `t_c`; `control_entry_ms = t_c`. A pair with no eligible minute makes no placement. RANDOM and RANDOM_SAMEDIR share the same `t_c`, so one pair makes **one** placement with **one** window and never a double cooldown.
   - A new `t_c` is **not eligible** if there is an **earlier-placed** control on the same symbol with `control_entry_ms ≤ t_c < control_entry_ms + 60 min` (half-open window `[control_entry_ms, control_entry_ms + 60 min)`).
   - Order of placement is unchanged from v8: ascending order of the matched H1 entry time, ties by symbol name. Only placements already made in this order are consulted; controls that will be placed later are never used.
   - The rule is one-sided as written: a new control that starts before an earlier-placed control's `control_entry_ms` and runs into it is not excluded by this rule. Such control–control overlaps are possible; the number and share of pairs whose control interval `[t_c, t_c + 60 min]` intersects another placed control interval of the same symbol is reported (descriptive, no criterion, never a reselection).
   - It starts no H1 cooldown, does not change the event stream, and is not tested by items 3 or 4. The check uses only the list of already placed `t_c` values, no market data.
6. **Gates at `t_c`:** liquidity (§4), listing age (§4.1), funding gate (§6) measured from `t_c`, `NET_RR` with the pair's `stop_bp` and `target_bp`, computed from basis points and `h_in'` only, without reading any price of the entry minute (see "Control entry reference and eligibility" below), and in DEV the entry spread rule and the 4.0 bp gate of §7 at the control's own entry minute.

**Scope of §10.2:** it selects the minutes of RANDOM and RANDOM_SAMEDIR only. REVERSE uses the matched H1 entry minute and NAIVE_FADE its own rule (§10.5); neither is placed by §10.2, neither enters the control–control cooldown of item 5, and their matching and entry-time rules are unchanged.

**Control entry reference and eligibility (v13 rev 3; decision C for RANDOM and RANDOM_SAMEDIR).** The entry-bar exception of §5.4 and of the closed-bar rule above applies only to the H1 decision path. P1 is unchanged.
1. **Eligibility is computed first and reads no price of the entry minute.** The `NET_RR` gate of item 6 uses only `stop_bp`, `target_bp`, `h_plan = h_in'`, `f` and `σ`. With the §10.3 levels `L_s' = F'(1 − s'·stop_bp/10⁴)` and `L_t' = F'(1 + s'·target_bp/10⁴)` one has `D_s' = F'·stop_bp/10⁴` and `D_t' = F'·target_bp/10⁴`, so by the `NET_RR` formulas of §5.4 `reward / F' = target_bp/10⁴ − 2f/10⁴ − (1 + s'·target_bp/10⁴)(σ + h_in'/2)/10⁴` and `risk / F' = stop_bp/10⁴ + 2f/10⁴ + (1 − s'·stop_bp/10⁴)(1.5σ + h_in'/2)/10⁴`. Every term is proportional to `F'`, so the ratio does not depend on `F'`; it is evaluated per unit of price. (Item 6 has no `GEOMETRY` gate and no `ATR_ref`.) Liquidity, listing age, funding and the DEV spread rules use closed bars, ticks and rows as before.
2. **Execution reference.** After eligibility is complete and the minute has been selected (§10.3), `F' = open_{t_c} × (1 + s'(σ + h_in'/2)/10⁴)`, where `open_{t_c}` is the open of the 1m bar that begins at `t_c`. It is read once, only after eligibility, only as the fill reference. `F'` determines the levels `L_s'`, `L_t'`, the quantity and the P&L (§8); it does not affect eligibility, the choice of `t_c`, the event stream or any cooldown. The high, low, close and volume of that bar are read only later, as part of the position (§8), never at the decision.
3. **Missing bar (C1).** If the 1m bar with `open_time = t_c` is missing, the selected pair is dropped. No other minute is drawn, and no other bar or price is substituted. The drop is counted and reported as `CONTROL_ENTRY_BAR_MISSING` per phase and per symbol, separately from the drop for "no eligible minute" (§10.3), and the H1 trade is counted among those without a matched control (§10.1). (Open question about item 5: §0.3, OPEN-R3-1.)
4. **REVERSE and NAIVE_FADE** have their own entry-reference statements in §10.5.
5. **What this does not change:** P1, the eligibility items 1–6, the hash ranking, the costs, the fill formula, the stop and target distances in basis points. COUNT does not compute controls and is not affected.

Consequence, stated openly (Q3): the eligibility test never consults a later H1 trade, a later burst or a later control. Therefore a control position **can overlap in time** with a later H1 position on the same symbol (including the matched H1 trade itself), and a control can be entered shortly **before** a burst that happens later the same day. These overlaps are not removed, because removing them would use the future to decide a past minute. They are measured and reported (§10.6).

### 10.3 Selection, geometry, direction
- Eligible minutes of the day are ranked by `SHA-256("h1-random-v1|21|symbol|phase|H1_entry_ms|t_c")` (hex, ascending). The lowest key wins. No random-number generator is used. If no minute is eligible the pair is dropped and counted. If the 1m bar at the selected `t_c` is missing the pair is dropped and counted separately (§10.2, entry reference, point 3); no second minute is drawn.
- The control's entry fill is `F' = open_{t_c} × (1 + s'(σ + h_in'/2)/10⁴)`, with `open_{t_c}` the open of the 1m bar beginning at `t_c`, read only after eligibility (§10.2, entry reference), and with its own entry spread; stop and target levels are `L_s' = F'(1 − s'·stop_bp/10⁴)` and `L_t' = F'(1 + s'·target_bp/10⁴)`.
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
- **REVERSE:** the same entry minute as the H1 trade (`entry_ms`), opposite direction `s' = −s`, same `stop_bp` and `target_bp`; no extra gates, so every executed H1 trade has a REVERSE pair. **Entry reference and levels (v13 rev 3):** the reference is the same `open_e` as the matched H1 trade (§5.4), with the same entry minute and the same `h_in`; `F' = open_e × (1 + s'(σ + h_in/2)/10⁴)`. Its stop and target are built from its own `F'` with the basis-point rule of §10.3: `L_s' = F'(1 − s'·stop_bp/10⁴)`, `L_t' = F'(1 + s'·target_bp/10⁴)`; they are not the H1 levels. No new price is read: `open_e` is the value the matched H1 trade has already read, and its presence was checked at G1 for that trade.
- **NAIVE_FADE (diagnostic only, not a criterion):** fade at the close of the burst bar `i` without the trigger; same stop and target rules and the same gates. It takes the bursts as detected by the H1 state machine (§5.3 T1) as given; it detects no burst of its own. Scope, stated openly: **Entry reference and levels (v13 rev 3, decision N1):** the reference price is `close_i`, the close of the 5m burst bar `i` (a completed bar at its own close, usable under P1); `F = close_i × (1 + s(σ + h_in/2)/10⁴)`, with `h_in` by the §7 rule at its entry minute (DEV) or `A_spread` (VAL/FINAL). The entry minute is the close of bar `i`; the 1m bar that begins then is the first bar of the exit model (§8) and none of its values is read at the decision. Stop and target remain the `E`-based rules of §5.4 (`L_s` from `E` and `ATR_ref`, `L_t` from `E` and `B`), and `D_s`, `D_t` and the gates are computed with this `F`. The planned risk and reward of NAIVE_FADE are therefore its own and are not those of the matched H1 trade. Its role is unchanged: diagnostic only.
  - it **does not change the H1 event stream** and starts or changes **no** H1 `TRIGGERED` cooldown;
  - it is **not** part of the control placements: it does not enter the control–control cooldown of §10.2 item 5 and does not affect the eligibility of RANDOM or RANDOM_SAMEDIR;
  - overlaps in time with H1 trades, RANDOM, RANDOM_SAMEDIR and other NAIVE_FADE positions on the same symbol are possible and are not removed; their number and share are reported (descriptive, no criterion);
  - its results are shown in a separate table and **never** enter D1–D8, V1–V9, F1–F10, F7 or F7-R.
- Fairness: controls use no information H1 lacks at the decision and pay the same costs under the same rules. RANDOM, RANDOM_SAMEDIR and REVERSE have the same planned risk and reward in basis points of price (§10.1) as the matched H1 trade, and differ from H1 only in timing (RANDOM, RANDOM_SAMEDIR) and in direction (RANDOM, REVERSE). **The same-planned-risk statement does not apply to NAIVE_FADE**, which has its own `E`-based geometry (above).
- Comparison statistic: mean of per-pair `netR_H1 − netR_control`, day-cluster bootstrap on UTC days.

### 10.6 Overlap between controls and H1 trades: assessment and reporting (Q3)

Definitions. For a pair, the control interval is `[t_c, t_c + 60 min]`, the H1 interval of a trade is `[t_e, t_e + 60 min]` (clock intervals, independent of the actual exit). A burst window start is the open of bar `i−5`.
- **O1:** the control interval intersects the **matched** H1 trade's interval.
- **O2:** the control interval intersects **any** H1 candidate-trade interval on the same symbol (matched or not; a `TRIGGERED` event rejected by a gate has no interval).
- **O3:** the control entry is earlier than the matched H1 burst window start and the control interval reaches into it or beyond (the control is open when the matched burst starts).
- **O4:** the control interval contains any detected burst close (traded or not) of that symbol that occurs after `t_c`.

Assessment (before any data, stated as design reasoning, not a measurement):
- **Effect of correlation (W2): not known beforehand.** A control and an overlapping H1 trade on the same symbol share part of one price path, so their outcomes are probably correlated. Whether that correlation raises or lowers the variance of the paired difference, and by how much, depends on the sign and size of the dependence, which are not known now. This protocol does not claim that overlap reduces variance, adds bias or is harmless. The effect is unmeasured and no firm conclusion is drawn about it; the overlap tables below are how it will be looked at.
- **What the day-cluster bootstrap does:** it resamples whole UTC days with replacement. Every pair of that day (the H1 trade, its controls, and all symbols) is kept together in the resample, so dependence between observations of the same UTC day is carried into the interval. It does **not** model dependence between different days (for example serial correlation or a trend over several days), and it does not remove any bias; whether the interval is adequate for such dependence is also not known now.
- **Neutrality is not claimed for either random control.** The hash direction of RANDOM is a deterministic way to choose a side. It is not evidence that RANDOM is statistically unbiased: its mean can differ from the cost-only value because of price drift, a link between the direction hash and the day's move, or overlap with bursts. RANDOM and RANDOM_SAMEDIR are therefore assessed, tabulated and reported **separately**, each with its own overlap classes and its own result. Neither is relabelled "neutral" in any report.
- **RANDOM_SAMEDIR:** the direction is the H1 fade side. A control entered shortly before the matched burst and facing the burst direction is expected to lose, which **lowers** the control and makes H1 look better. This is not removed (it needs the future) and is **not conservative**.
- **RANDOM (hash direction):** an entry before a burst can gain or lose depending on the hashed side, so its sign is not predicted; whether it is neutral over many pairs is an empirical question, shown by the separate table, not assumed.
- Size of both effects is bounded by the share of pairs in O3/O4 and is unknown until the run.
- Effect on the sample: no pair is dropped for overlap, so the matched sample size is the same as without the rule. Pairs can be dropped only for the reasons in §10.3 (no eligible minute; the 1m bar at the selected `t_c` is missing).

Rules that apply: (1) no overlap-based exclusion, in any stage, for any criterion (the cooldown rules of §10.2 items 4 and 5 are selection-time rules on past items only, not exclusions by the overlap classes O1–O4); (2) the counts below are reported in every PERFORMANCE report; (3) the descriptive table below never changes a result, never reselects a control and never chooses a threshold.

Reported (per phase, per control type, per symbol and per direction): the number and share of pairs in O1, O2, O3, O4 and in none of them; the mean paired difference `netR_H1 − netR_control` (with the day-cluster 95% CI) for each class and for "no overlap"; the number of controls with a position open at the matched burst start; the number of H1 trades that have another H1 or control position open on the same symbol. This table is labelled `POST-HOC, DESCRIPTIVE`.

**F7-R (P5) robustness report (does not replace or change F7).** For the FINAL PERFORMANCE report, F7 is shown in two ways:
1. **F7 (main, unchanged):** all matched pairs; paired mean difference ≥ +0.05 and day-cluster 95% CI lower bound > 0, for each of RANDOM, RANDOM_SAMEDIR and REVERSE.
2. **F7-R (extra robustness check):** the same statistic computed only on pairs that are **in neither O3 nor O4**, separately for RANDOM and RANDOM_SAMEDIR. REVERSE has no F7-R: it shares the H1 entry minute, so the overlap classes do not apply (it is reported as "not applicable").

Minimum sample for F7-R, per control type, fixed now from the design (not from any performance figure and not from the overlap share): **≥ 2,400 pairs and ≥ 80 distinct UTC days with pairs.** Reasons: (a) F1 asks for 5,400 trades; a confidence-interval half-width scales roughly as 1/√n, and 5,400 / 1.5² = 2,400 is used only as an **approximate design rationale** for a subset that is somewhat smaller than F1's sample; (b) 80 days is 80% of the F2 day requirement (100 days), so the check is not driven by a few days; (c) both numbers come from F1 and F2 only and are the same for RANDOM and RANDOM_SAMEDIR.
- **No guarantee of interval width (W1).** These thresholds do **not** guarantee that the F7-R interval is at most 1.5 times as wide as the main F7 interval. The real width depends on the spread of the paired differences, on how the pairs cluster on days and symbols, and on which pairs fall outside O3/O4, none of which is known now. The 1/√n scaling is a rough guide only.
- **The actual F7-R interval is always reported:** for each control type, the number of pairs, the number of days, the paired mean, the day-cluster 95% CI, its half-width, and the ratio of that half-width to the half-width of the main F7 interval for the same control (descriptive only). This is shown whether the result is `PASS`, `FAIL` or `INSUFFICIENT_SAMPLE`.
- Below the minimum for a control type: the F7-R result is `INSUFFICIENT_SAMPLE`. No PASS and no FAIL is shown, and no number is rounded up to reach it.
- At or above the minimum: `PASS` if the paired mean difference ≥ +0.05 and the CI lower bound > 0, otherwise `FAIL`.
- F7-R is an additional robustness report. It does not change `H1_EDGE_CANDIDATE` or `H1_NO_EDGE` and does not change the main decision thresholds. The FINAL line prints both: for example "F7: PASS; F7-R: RANDOM INSUFFICIENT_SAMPLE, RANDOM_SAMEDIR PASS". Making F7-R a gate would be a new version and needs your approval.

### 10.7 Synthetic tests for the closed-bar rule (defined now; written and run before the first COUNT, on synthetic bars only)

Each test builds a small synthetic minute series, with no market data.
- **CT-1 1m boundary, closed:** a 1m bar with `open_time = t_c − 60,000` is usable at `t_c`.
- **CT-2 1m boundary, open:** the 1m bar with `open_time = t_c` is not usable; changing its open, high, low, close or volume does not change eligibility or any value computed at `t_c`. **Exception on the H1 decision path (v13):** at `t_e` the `open` of the entry bar is used only as `ref_e` for `F` (§5.4) and the presence of the entry bar is checked at G1. On that path the test requires: (i) changing high, low, close or volume of the entry bar changes nothing (event stream, T7 cooldown, G1–G8 results, funding counts, identities); (ii) changing only the open can change only the G6 and G7 results (and `F`, `D_s`, `D_t`, `reward`, `risk`), and nothing in the event stream, the cooldown, G1–G5 or G8; (iii) deleting the entry bar changes only the gate label of that event, to G1 `NO_DATA`; the event, its `entry_ms` and its cooldown (T7) are unchanged. **Control path (v13 rev 3):** the control entry reference `open_{t_c}` is read only after eligibility is complete and only as `F'` (§10.2, entry reference); no eligibility number reads it, so the requirement above on eligibility is unchanged. This sentence is a clarification: it adds no test requirement and does not change the stage of CT-2.
- **CT-3 5m boundary, closed:** a 5m bar with `open_time = t_c − 300,000` is usable at `t_c`.
- **CT-4 5m boundary, still forming:** for each `t_c` inside a 5m bar (`open_time + 60,000` … `open_time + 240,000` after the bar open), that 5m bar is not used. A burst-like move inside the forming bar does not make `t_c` eligible or ineligible.
- **CT-5 5m aggregation:** a 5m bar missing its fifth 1m bar is absent (`NO_DATA`), not completed from partial data.
- **CT-6 future perturbation:** replace, shift or delete all bars with `open_time + duration > t_c`. Eligibility, the state machine, ATR, the volume baseline, the 24h volume and the burst test at `t_c` are identical to the unperturbed run. **Exception on the H1 decision path (v13):** for the entry bar (`open_time = t_e`) the expectations of CT-2 (i)–(iii) apply instead (an open change affects only G6 and G7; deleting it affects only the G1 label of that event); every other bar with `open_time + duration > t_e` is perturbed with no effect at all.
- **CT-7 baseline windows:** the ATR, the 1,440-window volume baseline and the 288-bar 24h sum at `t_c` use only closed 5m bars (the last used bar has `open_time ≤ t_c − 300,000`).
- **CT-8 state machine:** the `IDLE/PENDING/COOLDOWN` state at `t_c` depends only on closed bars; mutating a later burst or a later trigger never changes an earlier minute's eligibility.
- **CT-9 equality:** a bar with `open_time + duration = t_c` is usable; one with `open_time + duration = t_c + 1 ms` is not. (Tested with a 1 ms offset in the synthetic timestamps.)
- The same suite is run on the H1 decision path (trigger bar closing at `t_e`) with `t_e` in place of `t_c`, except as stated in CT-2 and CT-6 (v13).
- Together with the BTC invariants of §11.2, these tests are the look-ahead guard for the whole protocol.

### 10.8 Synthetic tests for the funding counts and the event identities (defined now; written and run on synthetic data before the first COUNT)

- **FT-1:** a synthetic event stream with known outcomes at every gate returns counts that satisfy INV-F1 and INV-F2 exactly.
- **FT-2:** a stream in which every event fails a gate before funding gives `N_funding_checked = 0`, `N_candidates = 0`, the status `NO_FUNDING_SAMPLE`, and no percentage anywhere in the report (`n/a` in every ratio cell).
- **FT-3:** a stream where all events reach funding and all calendars are unknown gives ratio 100%, `N_funding_passed = 0`, `N_candidates = 0`.
- **FT-4:** a stream with known calendars, some with a settlement inside the 60-minute window, gives `N_FUNDING_WINDOW` equal to the number of such events.
- **FT-5 (gate-order guard):** an event that fails G1–G7 never appears in the funding counts; an event that appears in `N_candidates` always appears in `N_funding_checked` (INV-F5).
- **FT-6 (no later gate):** adding a synthetic event type that would be removed after G8 makes the INV-F2 check fail, so the guard is shown to detect it.
- **EV-1:** the `A-pop` identity list from a synthetic COUNT equals the list re-derived by the identity re-derivation step of PERFORMANCE (§7, §9), run on the same synthetic bars; only this step is run, no other part of PERFORMANCE; the run is valid.
- **EV-2:** removing, adding or altering one identity in the re-derived list makes the run `INVALID_RUN`.
- **EV-3:** the COUNT module exposes no function that returns a P75, median, mean or other spread distribution statistic (checked by a test on its output fields).
- **EV-4:** events with a spread measurement that is not valid (fewer than 10 ticks, or the last tick older than 10 s) are outside `A-pop` and appear in the `NO_SPREAD` count.
- **Scope of EV-1 and EV-2 (v13 rev 2, wording refined in rev 3).** EV-1 and EV-2 are required before the first COUNT. They contain only synthetic event identities (`symbol|entry_ms|side`) and a deterministic re-derivation check: the identity derivation is run a second time on the same synthetic bars and the two lists are compared as exact strings. They use no market data and compute no P&L, exit, spread statistic, PERFORMANCE result or performance comparison.

### 10.9 Synthetic tests for the cooldown (defined now; the stage of every ID is fixed in §10.11; synthetic data only)

- **CD-1 (rejected events block):** a synthetic `TRIGGERED` event rejected by each single gate in turn (G1…G8) still puts the symbol in `COOLDOWN` for 60 min: a second burst that closes inside the window is not detected.
- **CD-2 (stream independence):** the list of `TRIGGERED` event identities is identical when every gate parameter is changed (spread gate on/off, liquidity threshold, listing-age rule, funding calendar known/unknown); only the gate labels change.
- **CD-3 (boundary):** a burst closing at `entry_ms + 60 min − 5 min` is blocked; a burst closing at `entry_ms + 60 min` is detected.
- **CD-4 (no cooldown without `TRIGGERED`):** `LATE`, `CANCELLED` and `EXPIRED` events and events with `NO_DATA` at detection start no cooldown.
- **CD-5 (controls, H1 cooldown):** a `t_c` with `entry_ms ≤ t_c < entry_ms + 60 min` of a past rejected `TRIGGERED` event is not eligible; a `TRIGGERED` event with `entry_ms > t_c` never changes the eligibility of `t_c`. **Split (v13 rev 2):** CD-5a (COUNT stage): the half-open window test of the canonical rule, its independence from whether the event was rejected or opened, and the non-consultation of events with `entry_ms > t_c`. CD-5b (PERFORMANCE stage): the original v12 CD-5 rule (a `t_c` with `entry_ms ≤ t_c < entry_ms + 60 min` of a past rejected `TRIGGERED` event is not eligible; a `TRIGGERED` event with `entry_ms > t_c` never changes the eligibility of `t_c`) is tested for a specific control minute `t_c` of a synthetic RANDOM/RANDOM_SAMEDIR pair, through the eligibility of controls (§10.2).
- **CD-6 (transition order):** a synthetic `TRIGGERED` event is followed by bursts closing at `entry_ms + 55 min` (blocked) and at `entry_ms + 60 min` (detected, in the same close in which the cooldown ends); `TRIGGERED → COOLDOWN` happens at exactly `entry_ms` for an event rejected by each single gate in turn, and for a candidate trade alike.
- **CD-7 (canonical H1 control rule, boundaries):** for a `TRIGGERED` event with entry `E`: `t_c = E − 1 min` is not blocked by that event (`E > t_c`, future, never consulted); `t_c = E` is **blocked**; `t_c = E + 1 min` and `t_c = E + 59 min` are blocked; `t_c = E + 60 min` is **free**; adding, removing or altering any event with `entry_ms > t_c` leaves the eligibility of `t_c` unchanged; the result is the same whether the event was rejected or opened; RANDOM and RANDOM_SAMEDIR receive identical `t_c`. **Split (v13 rev 2):** CD-7a (COUNT stage): the boundary cases (`E − 1 min`, `E`, `E + 1 min`, `E + 59 min`, `E + 60 min`) of the canonical window function and its independence from events with `entry_ms > t_c` and from the rejected-or-opened status. CD-7b (PERFORMANCE stage): "RANDOM and RANDOM_SAMEDIR receive identical `t_c`" and the use of the rule for control eligibility.
- **CD-8 (control–control, boundaries):** for an earlier-placed control with `control_entry_ms = c`: `t_c = c` is blocked, `c + 1 min` and `c + 59 min` are blocked, `c + 60 min` is free, `c − 1 min` is not blocked by this rule; a control that would be placed later is never consulted; one pair makes exactly one placement for RANDOM and RANDOM_SAMEDIR together (no double cooldown); a pair with no eligible minute makes no placement; the order (ascending matched H1 entry time, ties by symbol name) is respected; the H1 `TRIGGERED` cooldown and the control–control cooldown give independent results. **Stage (v13 rev 2): PERFORMANCE (§10.11).**
- **CD-9 (NAIVE_FADE isolation):** adding, removing or altering all NAIVE_FADE positions leaves unchanged the `TRIGGERED` event identities, the cooldown windows, the `t_c` of every RANDOM/RANDOM_SAMEDIR pair, the control placements, and every input of D1–D8, V1–V9, F1–F10; the NAIVE_FADE overlap counts are produced and are not used by any rule. **Stage (v13 rev 2): PERFORMANCE (§10.11).**
- **CD-10 (`NO_DATA` state):** a synthetic event in `PENDING` with a 5m bar missing at bar `i+k` (`1 ≤ k ≤ 6`): T9 happens at the close of the first missing bar; the event never becomes `TRIGGERED` even if later bars would satisfy the trigger conditions (it is not resumed); no cooldown starts; T10 returns the symbol to `IDLE` at the next 5m bar close with the same timing as T6; no burst is detected at the close of T9; the event never reaches the gates.
- **CD-11 (`NO_DATA` stream independence):** the list of `TRIGGERED` identities and the `NO_DATA` events is identical when every gate parameter changes; a missing bar after the trigger bar (`k` already `TRIGGERED`) does not turn the event into `NO_DATA`.
- **CD-12 (`CANCELLED` → `IDLE`, same-close burst):** a synthetic event ends `CANCELLED` at close `t0` (no burst is detected at `t0`); at close `t0 + 5 min` T6 returns the symbol to `IDLE` and, in the same close, a passing burst test moves it to `PENDING` (T1). The new event is a new event (new bar `i`, own `E`, `S`, `B`, `ATR_ref`); no cooldown was started.
- **CD-13 (`EXPIRED` → `IDLE`, same-close burst):** same as CD-12 for an event that ends `EXPIRED` at `t0`.
- **CD-14 (`LATE` → `IDLE`, same-close burst):** same as CD-12 for an event that ends `LATE` at `t0`.
- **CD-15 (`NO_DATA` → `IDLE`; v13 rewrite):** a synthetic event ends `NO_DATA` (T9) at close `t0` because the 5m bar `m` is missing. The test checks: T10 returns the symbol to `IDLE` at `t0 + 5 min` (the first 5m close after the close at which `NO_DATA` was entered); no cooldown is started; the burst test at `t0 + 5 min` is `NOT_EVALUABLE` because the missing bar lies in its range (§4), so the symbol stays `IDLE` and no event is created; the burst test stays `NOT_EVALUABLE` at every later close whose range `i−1450 … i` contains `m`; the first evaluable close is the first close whose whole range is present. The test does **not** require that a new burst is found at the same close after `NO_DATA`. The same-close rules of CD-12, CD-13 and CD-14 are unchanged.
- **CD-16 (no burst, stay `IDLE`):** for each of the four terminal states, if no burst passes at `t0 + 5 min`, the symbol is `IDLE` after step 3 and stays `IDLE`; a burst at `t0 + 10 min` is then detected normally. Also: a burst that cannot be evaluated at `t0 + 5 min` (missing bar) leaves the symbol `IDLE` and creates no event.
- **CD-17 (no restart):** after each of the four terminal states, later bars satisfy the old event's trigger conditions; the old event is never resumed and never becomes `TRIGGERED` (it is absent from the `TRIGGERED` identities); a new `PENDING` event exists only if a new burst is found, and its identity is separate.

### 10.10 Synthetic tests for exits with missing bars (defined now; the stage of every ID is fixed in §10.11; no market data)

- **ME-1:** `e+59` present: time exit at `c_{e+59}`, exit time `entry_ms + 60 min`, no flag.
- **ME-2:** `e+59` missing, `e+58` present: exit at `c_{e+58}`, exit time `entry_ms + 59 min`, `TIME_EXIT_EARLY`, lag 1 min; altering or deleting every bar after `e+59` changes nothing.
- **ME-3:** slots `e+k … e+59` all missing: exit at the close of the last present slot, lag recorded, no price from a missing slot.
- **ME-4:** a missing slot in the middle, followed by a present slot that opens beyond the stop: no touch is recorded for the missing slot; the stop fills at that present open (gap rule); a missing slot followed by a present slot whose range crosses the target fills at `L_t`.
- **ME-5:** missing slots elsewhere do not change the stop-first priority or the stop/target decision on present slots.
- **ME-6:** window end before `e+59` with its last bars missing: exit at the close of the last present slot of the window.
- **ME-7:** only slot `e` present: exit at `c_e` after 1 minute, flagged, no invented price; an executed trade with slot `e` missing triggers `INVALID_RUN` (INV-X1); a candidate whose entry slot is missing is rejected at G1 and never executed. **Split (v13 rev 2):** ME-7a (COUNT stage): "a candidate whose entry slot is missing is rejected at G1 and never executed". ME-7b (PERFORMANCE stage): the one-minute flagged exit and the `INVALID_RUN` (INV-X1) check. ME-1…ME-6 and ME-8: PERFORMANCE stage.
- **ME-8:** the same bars give the same exit logic for H1, RANDOM, RANDOM_SAMEDIR, REVERSE and NAIVE_FADE; no function reads a bar with `open_time > entry_ms + 59 min` (or after the window end).

### 10.11 Required stage of every synthetic test (v13 rev 2; lists unchanged in rev 3)

Every test ID has exactly one required stage. CD-5, CD-7 and ME-7 are split into a and b sub-IDs; the unsplit IDs have no stage of their own. No ID is deleted or left out. All tests use synthetic data only. (INV-F1…F5 are run-time checks of every COUNT, not tests in these lists.)

**COUNT stage (required before the first COUNT), 35 IDs:**
- CT-1, CT-2, CT-3, CT-4, CT-5, CT-6, CT-7, CT-8, CT-9 (§10.7)
- FT-1, FT-2, FT-3, FT-4, FT-5, FT-6 (§10.8)
- EV-1, EV-2, EV-3, EV-4 (§10.8)
- CD-1, CD-2, CD-3, CD-4, CD-5a, CD-6, CD-7a, CD-10, CD-11, CD-12, CD-13, CD-14, CD-15, CD-16, CD-17 (§10.9)
- ME-7a (§10.10)

**PERFORMANCE stage (required before the first PERFORMANCE), 17 IDs:**
- ME-1, ME-2, ME-3, ME-4, ME-5, ME-6, ME-7b, ME-8 (§10.10)
- INV-B1, INV-B2, INV-B3, INV-B4, INV-B5 (§11.2)
- CD-5b, CD-7b, CD-8, CD-9 (§10.9)

Check: 35 + 17 = 52 = the 49 IDs of v12 (CT 9, FT 6, EV 4, CD 17, ME 8, INV-B 5) plus 3 (the three splits).

## 11. Statistics and folds

- Day-cluster bootstrap on UTC days (all symbols' trades on one day are a cluster): B = 10,000, seed 21, percentile 95% CI. The day of a trade is its event day (§5.3: the UTC date of `entry_ms`).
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
- Sensitivities (defined now, reported, never selected): S1 spread 4 bp; S2 slippage ×2; S3 entry delayed by one more 1m bar; S4 LONG only; S5 SHORT only; S6 funding charged. The hypothetical tick and minimum-notional stresses T1, T2, M1, M2 are defined in §8.2.

### 11.2 BTC regime: exact timestamp and index rule (Q1)

Used only for the descriptive regime split and criterion F8; never as a signal, a gate or a cost input. For an H1 trade with entry bar open time `t_e` (UTC ms, a multiple of 60,000):

- `T_now = t_e − 60,000`. `P_now` = the **close** of the BTCUSDT 1m bar whose **open time** is `T_now`. That bar closes at `t_e` and is the last bar complete at the entry. The 1m bar with open time `t_e` (the entry minute) is not used.
- `T_then = T_now − 86,400,000` (exactly 1,440 minutes earlier). `P_then` = the close of the BTCUSDT 1m bar with open time `T_then`.
- `r_BTC = P_now / P_then − 1`. Regime `UP` if `r_BTC > 0`, `DOWN` if `r_BTC < 0`, `FLAT` if `r_BTC = 0`.
- If either bar is absent or incomplete, the regime is `UNKNOWN`. No substitute bar, no interpolation, no nearest-bar search. `FLAT` and `UNKNOWN` trades stay in every pooled statistic and are left out of the UP/DOWN split only; their counts are reported. F8's regime part needs `UP` and `DOWN` each to have mean net R > 0.
- Warm-up: for entries within 1,441 minutes of a window start, `P_then` comes from before the window start. That is allowed only if it is not a forbidden date; if it is (it never is for DEV, VAL or FINAL as defined), the regime is `UNKNOWN`.

Testable invariants (they become unit tests before the first PERFORMANCE run, v13; the tests use synthetic bars, not market data):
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

**Day definition for D2, V2, F2 (v13).** D2, V2 and F2 count the distinct UTC days (event day, §5.3) with at least one candidate trade. A day with several candidates counts once. A `TRIGGERED` event that fails any of G1–G8 does not make its day count. The number of days with at least one `TRIGGERED` event may be shown as a separate descriptive line and never replaces D2, V2 or F2.

### 13.1 DEV
| Stage | # | Criterion | Pass |
|---|---|---|---|
| COUNT | D1 | Candidate trades | ≥ 1,500 |
| COUNT | D2 | Distinct UTC days with ≥ 1 candidate trade | ≥ 120 |
| COUNT | D3 | Symbols with ≥ 30 candidates | ≥ 8 |
| COUNT | D4 | Max single-symbol share of candidates | ≤ 25% |
| PERFORMANCE | D5 | Mean net R (measured spread) | > 0 |
| PERFORMANCE | D6 | Median measured `h_in` of the **executed** DEV candidates only (events that passed every gate G1–G8). `A-pop` statistics are reported separately and never used here (§7) | ≤ 3.0 bp |
| PERFORMANCE | D7 | Beats RANDOM, RANDOM_SAMEDIR and REVERSE (paired mean difference) | > 0 each |
| PERFORMANCE | D8 | Folds with mean net R > 0 | ≥ 2 of 3 |

Results: COUNT fails D1–D4 → `INSUFFICIENT_SAMPLE_DEV` (stop). COUNT passes → `DEV_COUNT_PASS`, wait for approval. PERFORMANCE: all pass → `DEV_PASS`; mean net R ≤ −0.10 → `NO_EDGE_DEV`; otherwise `DEV_FAIL`. Non-pass: VAL and FINAL stay closed.

### 13.2 VAL (only after `DEV_PASS` and the `A_spread` freeze record)
| Stage | # | Criterion | Pass |
|---|---|---|---|
| COUNT | V1 | Candidate trades | ≥ 3,000 |
| COUNT | V2 | Distinct UTC days with ≥ 1 candidate trade | ≥ 250 |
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
| COUNT | F2 | Distinct UTC days with ≥ 1 candidate trade | ≥ 100 |
| COUNT | F3 | Max single-symbol share | ≤ 15% |
| PERFORMANCE | F4 | Mean net R | ≥ +0.05 |
| PERFORMANCE | F5 | Day-cluster 95% CI lower bound | > 0 |
| PERFORMANCE | F6 | Profit factor | ≥ 1.15 |
| PERFORMANCE | F7 | Paired difference vs RANDOM, RANDOM_SAMEDIR and REVERSE: mean ≥ +0.05 and CI lower bound > 0 | each |
| REPORT (not a criterion) | F7-R | The same statistic on pairs outside O3 and O4, for RANDOM and RANDOM_SAMEDIR, separately; ≥ 2,400 pairs and ≥ 80 days each, else `INSUFFICIENT_SAMPLE` (§10.6) | shown next to F7, changes no result |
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
8. A `FUNDING_UNKNOWN_HIGH` flag (§6) in any COUNT stops automatic progress; PERFORMANCE for that window needs a separate explicit decision.
9. The look-ahead tests CT-1…CT-9 (§10.7) must pass on synthetic data before the first COUNT; INV-B1…B5 (§11.2) before the first PERFORMANCE (v13).
10. A window with funding status `NO_FUNDING_SAMPLE` (§6) is never treated as 0% unknown or as adequate funding data. PERFORMANCE does not start automatically for it, and by §6 it also fails the sample criteria.
11. `A_spread` is built only from `A-pop` (§7); `SPREAD_TOO_WIDE` (A_spread > 4.0 bp) and `A_SPREAD_UNDEFINED` (`n(A-pop) = 0`) stop VAL.
12. The `A-pop` and candidate identity lists of COUNT must be reproduced exactly by PERFORMANCE; any mismatch is `INVALID_RUN` (§7). COUNT computes no spread distribution statistic.
13. The funding identities INV-F1…F5 (§6) are checked by every COUNT; a failure is `INVALID_RUN`. The synthetic tests are required in two separate stages, listed in §10.11: the COUNT-stage list (35 IDs) must pass on synthetic data before the first COUNT, and the PERFORMANCE-stage list (17 IDs) before the first PERFORMANCE. No test is deleted; each ID has exactly one stage (v13). The COUNT path contains no exit or P&L logic (§9).

## 15. Next steps (none started)

Each of the following needs its own, separate approval from the user. One approval never grants another.

1. **LOCK approval.** After it, and only then, the SHA-256 of `H1_PROTOCOL_V13_DRAFT.md` and of `h1_protocol_constants_v13_draft.json` are computed and recorded, and the status changes from PREPARED to LOCKED. No hash is computed before this approval. A LOCK approval does not allow any download, implementation or run.
2. **Implementation approval** (separate): writing and running the synthetic tests in their stages as listed in §10.11 (COUNT-stage list before the first COUNT, PERFORMANCE-stage list before the first PERFORMANCE). The tests run on synthetic data only, never on market data. Any code change that follows v13 needs this separate approval.
3. **Download approval** (separate from LOCK): 1m klines, funding files, BTC 1m klines and the earliest monthly file of each listed symbol (first row only), and DEV bookTicker for the 14 DEV symbols, with header check and checksums (§3). A download approval does not allow a run.
4. **DEV COUNT approval** → report and decision → **separate approval** for DEV PERFORMANCE → `A_spread` freeze record → **separate approvals** for VAL COUNT, VAL PERFORMANCE, FINAL COUNT, FINAL PERFORMANCE. A flagged COUNT (`FUNDING_UNKNOWN_HIGH` or `NO_FUNDING_SAMPLE`) needs an explicit decision before its PERFORMANCE.

**Remaining decisions for the user (none is assumed):**
- Whether F7-R should ever become a gate (it would need a new version).
- What to do if a COUNT shows `FUNDING_UNKNOWN_HIGH` or `NO_FUNDING_SAMPLE` (decided then, with the report in hand).

The protocol stays **PREPARED, NOT LOCKED**.
