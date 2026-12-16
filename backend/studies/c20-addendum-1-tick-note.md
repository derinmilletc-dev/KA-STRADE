# C20 – Addendum 1, implementation note: how tick rounding works in the stress scenarios

Version: c20-onkayit-v4-addendum-1-note-1 · Prepared: 2026-12-16 · Status: **PREPARED, AWAITING YOUR APPROVAL TO LOCK.**

This note documents the behaviour of the existing simulator code that Addendum 1 (S1, S2, S5–S8) uses. It describes code that already exists, adds no rule, and changes no threshold, assumption or hash of v4 or Addendum 1. Anchors (unchanged): v4 document `1115dec4e92f0532f1287621eae33b6082dc481f80d917bebd7d17544811294e`; Addendum 1 `0e92d38b25757159d3827f5a4a48c57fef088fee766049d11ab473df285b6ca2`; protocol JSON `f9441a81ee38abd8c8d3350a8236f0faa9c7d18198f409046dc4cd09b7a72707`; constants `c3757374a5e27e5483b5a17216858451c65b9ec8d8ff9e001f809efd2c442697`.

## N1. Entry price: not rounded

The simulated market entry fill is `reference price × (1 + side × (entry slippage + half spread))`, where the reference price is the open of the entry 1m candle. The fill is **not** rounded to the tick, in the primary test and in every scenario. Real fills sit on the exchange's price grid; the simulator does not model that. With S1 the fill happens to lie on the tick grid, only because the tick is 1 bp of the reference price and slippage plus half spread is 3 bp (3 ticks); it is arithmetic, not snapping, and the fill is the same with and without tick rounding. Consequence: stop and target are computed from an unrounded fill and are then placed on the tick grid, so the grid is applied to the protective levels only.

## N2. Stop-loss and take-profit: rounded outward

Tick of one trade = `tick_frac × reference price` (fixed at entry for that trade). Rounding uses a tolerance of 1e-9 ticks so a value that is already on the grid does not move.
- LONG: stop `= round_down(fill − stop distance)` (lower, farther from the price); target `= round_up(fill + target distance)` (higher, farther).
- SHORT: stop `= round_up(fill + stop distance)` (higher, farther); target `= round_down(fill − target distance)` (lower, farther).
- Order of computation: the stop is rounded first; the stop distance is then recomputed from the rounded stop; the target distance is derived from that rounded stop distance and the cost, checked against the cap (`TARGET_TOO_FAR` if above 3.0 ATR), then rounded outward and recomputed. The net reward/risk floor is checked after rounding.
- Break-even stop: LONG `round_up`, SHORT `round_down` (moves toward the price, so cost coverage is never reduced). Trailing is off in the primary test and in all scenarios (`trail_enabled = False`); if it were on, the trail would be rounded away from the price.
- Exit fills after a touch are the (rounded) level with the usual slippage and half spread applied, and are **not** snapped to the grid again.

## N3. Determinism

Rounding is a pure function of the entry reference price, ATR, the structure levels, the side and `tick_frac`. There is no randomness and no dependence on order, on other trades, or on results. The direction is fixed by the side (always outward for stop and target) in every scenario, long and short. The tick is proportional to each trade's own reference price, so it is not constant for a symbol over time as a real tick is; this is a stress approximation, not an exchange model. A real tick can change over time and between symbols in ways this does not capture.

## N4. Can rounding improve price or expected return artificially?

Looked at line by line:
- No favourable snapping: entry and exit fills are never rounded toward a better price; the target is always farther (harder to reach, higher reward when reached), the stop is always farther (harder to hit).
- The risk budget is kept: quantity is computed from the rounded stop distance, so the loss at the stop stays within the 1.5 USDT budget; the net reward/risk floor holds after rounding; the 1e-9 tolerance cannot move a level by a tick.
- Possible effect, not signed in advance: a stop pushed farther can lower the stop-out frequency while the R unit grows with it; a farther target lowers hit frequency while raising the reward per hit. The net effect on expected return therefore has no fixed sign. It is bounded: each level moves by less than one tick, i.e. less than `tick_frac × reference price` (0.01% or 0.05% of price), against a stop distance of at least 0.6 ATR with ATR at least about 0.34% of price after the gate. The stress scenarios exist to measure this, not to improve the primary result. They never decide anything (Addendum A4).
- One-directional rejections: `TARGET_TOO_FAR` can appear because of the outward stop; `NET_RR_TOO_LOW` cannot be created by rounding.

## N5. Tick-free behaviour is preserved exactly

When `tick_frac = 0` and `min_notional = 0` (primary test) the code path is the same as before Addendum 1. This is checked by a test that compares 32 synthetic cases (8 market situations × the default configuration, 1-minute delay, +5 bp slippage and 4 bp spread) against stored results produced by the code as it was before the change (25 trades, all fields). The synthetic cases contain no real data.
