# Momentum Breakout — Pump.fun 6H Paper Trading

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/berkahmuse/pump2311-berkahmuse-2/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/berkahmuse/pump2311-berkahmuse-2/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)




Entry for make.fun competition
`u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5`
(https://make.fun/c/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5).

## Strategy

Filtered momentum breakout on pump.fun bonding curves, replayed over 6 hours
with 10 SOL paper capital and at most 5 open positions.

**Entry** — buy only when all of these hold at once:

- The curve already holds 20–78 SOL of real reserves, so the order is small
  against liquidity and far from graduation.
- Price is up at least +3% over ~48s and +40% over ~2.8min (a proven survivor
  move), but not already vertical (short-window move capped at +70%), and
  sits at 90–99.5% of its recent high — a breakout with room, not a chase.
- Buying is accelerating: buy volume in the last ~60s is at least 2x the prior pace,
  buys are at least 58% of volume, at least 4 distinct buyers participated,
  and no single wallet accounts for more than 45% of buy volume (bundle veto).

**Sizing** — small spread stakes (~0.6 SOL base, scaled by signal strength and
capped by the harness order cap), halved automatically if equity sags.

**Exit** — sell half at +28%, trail the rest 12% below the peak once the peak
gain reaches +18%, hard stop-loss at −13%, time-stop after ~5 minutes if the
trade has not worked, max hold ~16 minutes, and leave stale coins.

**Guardrails** — fresh mints are preferred, and a filler tier adds tiny
0.03 SOL trades on decent-but-not-strict signals whenever the distinct-coin
pace falls behind ~1 per 2000 slots, so the 20-coin round-trip gate is met
in the 6h final window without meaningful bleed. Fully deterministic: no randomness, no clock, ties broken by mint.

## Layout

- `main.ts` — the bot (strategy + bookkeeping).
- `vendor/makefun-bot.ts` — the competition kit's TypeScript SDK, vendored
  byte for byte.
- `LICENSE` — MIT.

Run by the grader as `node main.ts` (Node 22.18+).
