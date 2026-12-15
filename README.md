# Momentum Breakout — Pump.fun 6H Paper Trading

Entry for make.fun competition
`u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5`
(https://make.fun/c/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5).

## Strategy

Filtered momentum breakout on pump.fun bonding curves, replayed over 6 hours
with 10 SOL paper capital and at most 5 open positions.

**Entry** — buy only when all of these hold at once:

- The curve already holds 6–78 SOL of real reserves, so the order is small
  against liquidity and far from graduation.
- Price is up at least +6% over ~48s and +10% over ~2.8min, but not already
  vertical (short-window move capped), and sits within 3.5% of its recent
  high — a breakout, not a dip or a chase.
- Buying is accelerating: buy volume in the last ~60s beats the prior pace,
  buys are at least 62% of volume, at least 4 distinct buyers participated,
  and no single wallet accounts for more than 55% of buy volume (bundle veto).

**Sizing** — small spread stakes (~0.3 SOL base, scaled by signal strength,
capped by the harness order cap), halved automatically if equity sags.

**Exit** — sell half at +28%, trail the rest 12% below the peak once the peak
gain reaches +18%, hard stop-loss at −13%, time-stop after ~5 minutes if the
trade has not worked, max hold ~16 minutes, and leave stale coins.

**Guardrails** — fresh mints are preferred until the distinct-mint count is
comfortably above the 20-coin round-trip gate; if pacing falls behind late in
the window, filters relax progressively with tiny stakes instead of failing
the gate. Fully deterministic: no randomness, no clock, ties broken by mint.

## Layout

- `main.ts` — the bot (strategy + bookkeeping).
- `vendor/makefun-bot.ts` — the competition kit's TypeScript SDK, vendored
  byte for byte.
- `LICENSE` — MIT.

Run by the grader as `node main.ts` (Node 22.18+).
