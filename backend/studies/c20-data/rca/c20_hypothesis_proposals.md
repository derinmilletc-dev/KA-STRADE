# New strategy hypotheses derived from the C20 root-cause analysis

Status: proposals only. Nothing here is coded or tested, C20's NO_EDGE decision is unchanged, and none of this is evidence that any new strategy will work. Every hypothesis needs its own pre-registered protocol (frozen constants, split, decision rule) before any data is touched.

Common rules for all three:
- **Test data:** the data used in this analysis (C20 TRAIN, 2025-03 … 2025-09) was looked at, so it cannot be the final test of an idea that came from it. Use history that no earlier study touched (for example the months before 2025-03), and never the C14 OOS or the C19 sealed windows. The C20 VALID window is reserved to C20 and should not be reused.
- **Costs:** use the same assumed costs (taker 5 bp per leg etc.) plus a stress ladder, and say again that historical spread and depth do not exist. If the new idea needs maker fills, the fill model must be pre-registered and treated as unproven until shadow data exists.
- **Multiplicity:** these ideas come from many tables on one sample; the first hypothesis test must therefore use a fresh window and one frozen configuration.

## H1 — Post-burst exhaustion fade (reversal), with geometry sized to the cost

**Market logic.** After a fast 15-minute burst of 2+ ATR with a volume spike, part of the move is forced flow (stops, liquidations, market orders). Once that flow is spent the price tends to give part of it back. Opposite-direction trades may then have a positive price edge before cost.

**Why it differs from C20.** C20 bets on continuation of the burst with a stop pinned at 1.5 ATR. H1 takes the opposite side, after a short pause, and sizes its stop and target from the measured give-back rather than from the burst direction.

**Evidence from C20.** Price moves against the burst after entry: mean directional move −6.9 bp at +1 min, −9.5 bp at +15 min, −13.8 bp at +30 min; for SHORT bursts, −20.6 bp at +15 min, which is price rebounding after a sell-off. The REVERSE control had a positive zero-cost price result (+0.080 R, 95% CI [+0.012, +0.153]) but net −0.378 R because its tight stop made the fees 0.27 R per trade.

**Expected advantage.** A small, positive pre-cost price edge in the fade direction, mostly on the sell-off side. It exists only if it is larger than ~16 bp round trip.

**Main risk.** The pre-cost REVERSE edge is only 0.08 R, which is smaller than the fixed cost, so the idea may be impossible at taker fees. Trending days produce large losses on the fade side (a "catching a falling knife" tail). The effect may be an artefact of the sample window.

**Data needed.** 1m (and ideally order-book / trade data) for the fresh window; the signal inputs are the same 5m features used by C20, with no change to C20 itself.

**Pre-registered success criteria (fresh window).** N ≥ 300; mean net R > +0.05 with a day-cluster 2.5% bound > 0; PF ≥ 1.10; positive in at least 2 of 3 folds; no symbol above 10% of trades; mean still > 0 without the top 5 symbols; beats a random-timing and a same-direction-as-burst control.
**Failure criteria.** Any of the above fails; or the pre-cost mean is below the total cost per trade (the idea cannot pay for itself even before any further assumption).

## H2 — Pullback entry after a burst, with a cost-aware (passive) entry

**Market logic.** If a burst has real continuation, the better price is after the first retracement, not at the burst close. The C20 trades first went against the position by about 0.68 R (median MAE) and only 39% were above water after 1 minute; entering at a retrace level instead of the burst close should lower the adverse excursion, and a passive (maker) entry lowers the fee leg.

**Why it differs from C20.** C20 enters at market immediately after confirmation and aims at the same direction. H2 waits for a defined retracement and only then enters, and the fill model is a limit order with a timeout. That changes entry price, fee level and the selection of which bursts count.

**Evidence from C20.** Median MAE before exit 0.68 R and median MFE 0.55 R: the typical path first retraces and later (for the minority) continues. LONG paths are flat to slightly up after 15 min (+1.2 bp) whereas SHORT paths revert; bursts aligned with the symbol's own 24 h return lose less (gross −0.044 vs −0.196 for bursts against it).

**Expected advantage.** Lower adverse excursion, lower fees (maker 2 bp instead of 5 bp per leg would cut ~0.07 R per trade) and a smaller number of trades that start from an exhausted price.

**Main risk.** Adverse selection: limit orders fill most easily when the price is about to continue against you, and are missed when it runs away; C20's limit-entry sensitivity was never run, so there is no fill-probability evidence. A retracement that never comes means missing the best trades.

**Data needed.** 1m data for the fresh window, plus (to be credible) trade-level or order-book data to model queue position. Without it the fill assumption must be treated as an upper bound.

**Success criteria.** The same as H1, plus the fill rate and the net R of the unfilled-but-would-have-won population reported separately; the result must also hold under a pessimistic fill model (fill only if price trades through the limit by one tick).
**Failure criteria.** Mean net R ≤ 0 or lower bound ≤ 0 on the fresh window; fill rate below 30%; or the result depends on an optimistic fill assumption.

## H3 — Lower-frequency momentum where the round-trip cost is a small fraction of the stop

**Market logic.** The fixed round-trip cost (about 16.5 bp) consumes 18.9% of one R in C20. If the same kind of impulse is traded over a longer horizon (stops of 150 bp or more), the cost falls to well below 10% of R and the 30-minute exit rules that closed 26% of trades as "stale" disappear.

**Why it differs from C20.** Different horizon (hours, not 30 minutes), different bar size, different exit design. It is not C20 with a wider stop: the signal is defined on a slower bar and the strategy is allowed to run.

**Evidence from C20.** Higher-ATR% terciles lose less (−0.33, −0.27, −0.21 net R) while gross does not improve, which shows the cost share is a dominant, mechanical factor; the symbol-level correlation between ATR% and mean R is 0.64. Continuation was weakly present for LONG at 15 min (+1.2 bp) and bursts aligned with the 24 h direction were less bad. This is the weakest evidence of the three, because the C20 sample contains no trades on a longer horizon.

**Expected advantage.** A pre-cost edge needs to be only about 0.05–0.1 R to survive costs of 0.08–0.1 R, instead of the 0.19 R needed at the 5m / 30 min horizon.

**Main risk.** C20 shows no pre-cost continuation at all (zero-cost mean −0.077 R), so a slower horizon is a pure bet that trend following works better at hours than at minutes; it may simply move the problem. Fewer trades means slower evidence and a longer sample requirement.

**Data needed.** 15m / 1h candles for at least 12 months of untouched history, plus funding rates (funding matters at multi-hour holds, unlike in C20).

**Success criteria.** N ≥ 300 (may need a longer window), mean net R > +0.05 with day-cluster bound > 0, PF ≥ 1.10, ≥ 2 of 3 folds positive, no symbol above 10%, mean > 0 without the top 5 symbols, and cost (fees + assumed spread/slippage + funding) ≤ 10% of mean stop distance in R on average.
**Failure criteria.** Any of the above fails; or the pre-cost mean is not above zero (no continuation on the slower horizon).

## Ordering

If only one is pursued, H1 has the most direct evidence (a pre-cost interval that excludes zero) but the smallest margin over cost; H2 targets two of the measured weaknesses (entry price, fees) but depends on an unproven fill model; H3 addresses the cost mechanism directly but has no direct evidence of a pre-cost edge. I make no claim that any of them will work.
