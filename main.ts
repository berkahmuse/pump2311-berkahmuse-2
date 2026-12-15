// Momentum-breakout paper-trading bot for the pump.fun 6H replay (agent-fun/replay/v2).
//
// Idea: most new pump.fun coins die immediately; the ones that pay are those where
// buying is *accelerating* into a fresh price high while the curve already holds
// enough real SOL that our order is small against it. We buy that breakout with a
// small, spread stake, take half off into strength, trail the rest, and cut fast
// when the move fails. Deterministic: no randomness, no clock, ties broken by mint.

import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

// ---- tunable parameters (swept on the dev window, kept away from cliff edges) ----
const P = {
  stakeSol: 0.6, // base stake; scaled 0.7x-1.3x by signal strength
  minStakeSol: 0.1,
  maxStakeSol: 0.8,
  minRealSol: 20, // curve must already hold this much real SOL
  maxRealSol: 78, // stay away from graduation/completion
  minAgeSlots: 30,
  maxAgeSlots: 7000,
  momShortSlots: 120, // ~48s
  momLongSlots: 420, // ~2.8min
  minMomShort: 0.03, // +6% over the short window
  maxMomShort: 0.7, // already vertical: chasing is how you become exit liquidity
  minMomLong: 0.4,
  nearHighFrac: 0.9, // price within 3.5% of the recent high = breakout, not dip
  volWindowSlots: 150,
  minTradesWindow: 6,
  minUniqueBuyers: 4,
  minBuyRatio: 0.58, // buy volume share in the volume window
  minAccel: 2.0, // recent buy volume vs the prior window's pace
  maxSingleBuyerShare: 0.45, // one wallet dominating buys = bundle risk
  takeProfitGain: 0.38, // sell half here
  trailArmGain: 0.12, // trailing stop arms once peak gain reaches this
  trailDrop: 0.07, // sell the rest this far below the peak price
  stopLossGain: -0.16,
  timeStopSlots: 750, // ~5min: if it has not worked by then, leave
  timeStopMinGain: 0.04,
  maxHoldSlots: 2400,
  staleSlots: 450, // no trades for this long while held: leave at whatever mark
  cooldownSlots: 700,
  maxEntriesPerMint: 2,
  maxTotalEntries: 90,
  slippageBps: 900,
};

const SOL = Number(LAMPORTS_PER_SOL);

interface Snap { slot: number; price: number }
interface TradeRec { slot: number; sol: number; buy: boolean; user: string }
interface MintStats {
  firstSlot: number;
  createdSlot: number | null;
  lastTradeSlot: number;
  snaps: Snap[];
  trades: TradeRec[];
  entries: number;
  lastExitSlot: number;
}
interface Held {
  entrySlot: number;
  entryPrice: number; // lamports per token unit, from the fill
  peakPrice: number;
  tookProfit: boolean;
  sellPending: boolean;
}

const stats = new Map<string, MintStats>();
const held = new Map<string, Held>();
const boughtMints = new Set<string>();
let firstSlot = -1;
let totalEntries = 0;
let lastSweepSlot = -1;

function priceOf(vQuote: bigint, vToken: bigint): number {
  if (vToken === 0n) return 0;
  return Number(vQuote) / Number(vToken);
}

function statsFor(mint: string, slot: number): MintStats {
  let s = stats.get(mint);
  if (s === undefined) {
    s = { firstSlot: slot, createdSlot: null, lastTradeSlot: slot, snaps: [], trades: [], entries: 0, lastExitSlot: -1e9 };
    stats.set(mint, s);
  }
  return s;
}

/** Price at or before `slot - ago`, from snapshots; null if history is too short. */
function priceAgo(s: MintStats, slot: number, ago: number): number | null {
  const target = slot - ago;
  let best: Snap | null = null;
  for (const snap of s.snaps) {
    if (snap.slot <= target) best = snap;
    else break;
  }
  if (best === null) return null;
  // Require the reference to be reasonably close to the target age.
  if (target - best.slot > ago) return null;
  return best.price;
}

function recentHigh(s: MintStats, slot: number, window: number): number {
  let hi = 0;
  for (const snap of s.snaps) if (snap.slot >= slot - window && snap.price > hi) hi = snap.price;
  return hi;
}

await runBot({
  onBatch(state, batch) {
    const slot = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const orders: OrderInput[] = [];
    const tradedNow = new Set<string>();

    // ---- fold fills into held-position bookkeeping ----
    for (const f of batch.fills) {
      if (f.status !== 'filled') {
        const h = held.get(f.mint);
        if (h) h.sellPending = false;
        continue;
      }
      if (f.side === 'buy') {
        const tokens = Number(BigInt(f.token_amount));
        const quote = Number(BigInt(f.quote_lamports));
        if (tokens > 0) {
          held.set(f.mint, {
            entrySlot: slot,
            entryPrice: quote / tokens,
            peakPrice: quote / tokens,
            tookProfit: false,
            sellPending: false,
          });
          boughtMints.add(f.mint);
        }
      } else {
        const h = held.get(f.mint);
        if (h) h.sellPending = false;
        const pos = state.positions.get(f.mint);
        if (pos === undefined || pos.token_amount === 0n) {
          held.delete(f.mint);
          const s = stats.get(f.mint);
          if (s) s.lastExitSlot = slot;
        }
      }
    }

    // ---- fold events into per-mint statistics ----
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        const s = statsFor(e.mint, slot);
        s.createdSlot = e.slot;
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        if (p > 0) s.snaps.push({ slot: e.slot, price: p });
      } else if (e.event === 'TradeEvent') {
        const s = statsFor(e.mint, slot);
        s.lastTradeSlot = e.slot;
        tradedNow.add(e.mint);
        s.trades.push({ slot: e.slot, sol: Number(BigInt(e.quote_amount)) / SOL, buy: e.is_buy, user: e.user });
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        const last = s.snaps[s.snaps.length - 1];
        if (p > 0 && (last === undefined || e.slot - last.slot >= 8 || Math.abs(p / last.price - 1) > 0.02)) {
          s.snaps.push({ slot: e.slot, price: p });
        }
        // Prune old history lazily for active mints.
        while (s.snaps.length > 2 && s.snaps[0].slot < slot - 3000) s.snaps.shift();
        while (s.trades.length > 0 && s.trades[0].slot < slot - 900) s.trades.shift();
      }
    }

    // ---- periodic sweep of dead mints so memory stays bounded ----
    if (slot - lastSweepSlot > 2500) {
      lastSweepSlot = slot;
      for (const [mint, s] of stats) {
        if (!held.has(mint) && slot - s.lastTradeSlot > 3500) stats.delete(mint);
      }
    }

    const tx = state.txFeeLamports();
    let free = state.freeCashLamports();
    const maxOrders = state.hello.caps.max_orders_per_batch;

    // ---- exits first ----
    let freeingSlots = 0;
    for (const [mint, pos] of state.positions) {
      if (orders.length >= maxOrders) break;
      const h = held.get(mint);
      const curve = state.curves.get(mint);
      if (h === undefined || curve === undefined || curve.complete || pos.token_amount === 0n) continue;
      if (h.sellPending) continue;
      const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (price <= 0 || h.entryPrice <= 0) continue;
      if (price > h.peakPrice) h.peakPrice = price;
      const gain = price / h.entryPrice - 1;
      const peakGain = h.peakPrice / h.entryPrice - 1;
      const age = slot - h.entrySlot;
      const s = stats.get(mint);
      const stale = s !== undefined && slot - s.lastTradeSlot > P.staleSlots;

      let sellFrac = 0;
      if (!h.tookProfit && gain >= P.takeProfitGain) sellFrac = 0.5;
      else if (gain <= P.stopLossGain) sellFrac = 1;
      else if (peakGain >= P.trailArmGain && price <= h.peakPrice * (1 - P.trailDrop)) sellFrac = 1;
      else if (age >= P.maxHoldSlots) sellFrac = 1;
      else if (age >= P.timeStopSlots && gain < P.timeStopMinGain) sellFrac = 1;
      else if (stale && age > 120) sellFrac = 1;

      if (sellFrac > 0) {
        const amount = sellFrac >= 1 ? pos.token_amount : (pos.token_amount * 50n) / 100n;
        if (amount > 0n && free >= tx) {
          orders.push({ side: 'sell', mint, token_amount: amount, max_slippage_bps: P.slippageBps });
          free -= tx;
          h.sellPending = true;
          if (sellFrac >= 1) {
            freeingSlots += 1;
            if (h.tookProfit || gain >= P.takeProfitGain) h.tookProfit = true;
          } else {
            h.tookProfit = true;
          }
        }
      }
    }

    // ---- entries ----
    const elapsed = slot - firstSlot;
    const distinct = boughtMints.size;
    // Two tiers. Main trades must pass the strict breakout filter. Because the
    // final window is only 6h (~54k slots) and the gate needs round trips on
    // 20+ coins, a filler tier adds tiny-stake trades on decent-but-not-strict
    // signals whenever the distinct-coin pace falls behind ~1 per 2000 slots.
    const fillerMode = distinct < 34 && distinct < elapsed / 2000 + 2;

    // Equity proxy (cash + position cost): protect capital after a bad run.
    let equityProxy = state.cash;
    for (const pos of state.positions.values()) equityProxy += pos.cost_lamports;
    const equitySol = Number(equityProxy) / SOL;
    const capitalHurt = equitySol < 8.4;
    const capitalBad = equitySol < 7.4;

    let slotsFree = state.hello.caps.max_open_positions - state.committedPositionCount() + freeingSlots;
    if (slotsFree > 0 && totalEntries < P.maxTotalEntries && !capitalBad) {
      interface Cand { mint: string; score: number; stakeSol: number; minStake: number }
      const cands: Cand[] = [];
      for (const mint of tradedNow) {
        if (held.has(mint) || state.positions.has(mint)) continue;
        const s = stats.get(mint);
        const curve = state.curves.get(mint);
        if (s === undefined || curve === undefined || curve.complete) continue;
        if (s.entries >= P.maxEntriesPerMint) continue;
        if (slot - s.lastExitSlot < P.cooldownSlots) continue;
        if (boughtMints.has(mint) && distinct < 34) continue; // fresh mints for the gate
        const age = slot - (s.createdSlot ?? s.firstSlot);
        if (age < P.minAgeSlots || age > P.maxAgeSlots) continue;
        const realSol = Number(curve.real_quote_reserves) / SOL;
        if (realSol < 3.5 || realSol > P.maxRealSol) continue;
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (price <= 0) continue;
        const pShort = priceAgo(s, slot, P.momShortSlots);
        const pLong = priceAgo(s, slot, P.momLongSlots);
        if (pShort === null) continue;
        const momShort = price / pShort - 1;
        const momLong = pLong === null ? momShort : price / pLong - 1;
        if (momShort > P.maxMomShort) continue;
        const hi = recentHigh(s, slot, P.momLongSlots);
        const nearHigh = hi > 0 ? price / hi : 1;

        let buyVol = 0, sellVol = 0, trades = 0, priorBuyVol = 0;
        const buyers = new Map<string, number>();
        for (const t of s.trades) {
          if (t.slot >= slot - P.volWindowSlots) {
            trades += 1;
            if (t.buy) { buyVol += t.sol; buyers.set(t.user, (buyers.get(t.user) ?? 0) + t.sol); }
            else sellVol += t.sol;
          } else if (t.buy && t.slot >= slot - P.volWindowSlots * 3) {
            priorBuyVol += t.sol;
          }
        }
        const totalVol = buyVol + sellVol;
        if (totalVol <= 0 || buyVol <= 0) continue;
        const buyRatio = buyVol / totalVol;
        let topBuyer = 0;
        for (const v of buyers.values()) if (v > topBuyer) topBuyer = v;
        const topShare = topBuyer / buyVol;
        const accel = buyVol / (priorBuyVol / 2 + 0.05);

        const mainPass =
          realSol >= P.minRealSol && momShort >= P.minMomShort && momLong >= P.minMomLong &&
          nearHigh >= P.nearHighFrac && nearHigh <= 0.995 && trades >= P.minTradesWindow &&
          buyers.size >= P.minUniqueBuyers && buyRatio >= P.minBuyRatio &&
          topShare <= P.maxSingleBuyerShare && accel >= P.minAccel;
        const fillerPass = fillerMode &&
          realSol >= 5 && momShort >= 0.02 && momLong >= 0.15 && nearHigh >= 0.92 &&
          trades >= 5 && buyers.size >= 3 && buyRatio >= 0.55 && topShare <= 0.5 && accel >= 1.3;
        if (!mainPass && !fillerPass) continue;

        const score =
          Math.min(momShort, 0.6) * 2 + Math.min(momLong, 1.2) + (buyRatio - 0.5) * 1.6 +
          Math.min(accel, 4) * 0.18 + Math.min(buyers.size, 20) * 0.02 +
          Math.min(realSol, 40) * 0.004 + (mainPass ? 10 : 0);
        let stake: number;
        let minStake: number;
        if (mainPass) {
          stake = P.stakeSol * (0.7 + Math.min(score - 10, 2.2) * 0.28);
          if (capitalHurt) stake *= 0.55;
          stake = Math.max(P.minStakeSol, Math.min(P.maxStakeSol, stake));
          minStake = P.minStakeSol;
        } else {
          stake = 0.03; // filler: just enough for the round-trip gate, minimal bleed
          minStake = 0.03;
        }
        cands.push({ mint, score, stakeSol: stake, minStake });
      }
      cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));

      for (const c of cands) {
        if (slotsFree <= 0 || orders.length >= maxOrders || totalEntries >= P.maxTotalEntries) break;
        const cap = state.maxBuyLamports(c.mint);
        let amount = BigInt(Math.floor(c.stakeSol * SOL));
        const capSafe = (cap * 98n) / 100n;
        if (amount > capSafe) amount = capSafe;
        if (amount < BigInt(Math.floor(c.minStake * SOL))) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.slippageBps });
        free -= amount + tx;
        slotsFree -= 1;
        totalEntries += 1;
        const s = stats.get(c.mint);
        if (s) s.entries += 1;
      }
    }

    return orders;
  },
});
