// Trend-core + deep-dip sleeve bot for the make.fun BTC bars race.
//
// Two layers share one position (the replay allows a single open
// position per symbol):
//
//   Core (75% of equity): an EMA 20/60 cross system. A cross of the
//   fast EMA above the slow one buys; the position then rides until
//   the close falls 120 bps from its peak close, which sells all.
//   On the dev window this stays out of the long early downtrend and
//   holds through the recovery legs instead of churning on crosses.
//
//   Sleeve ($130 tranches): whenever the close stretches 35 bps or
//   more below the fast EMA, one small tranche buys the dip; it is
//   sold when the close returns to within 5 bps of the fast EMA, when
//   the tranche has gained 35 bps, or after 60 bars. The sleeve exists
//   to keep the bot trading actively (the race bar asks for at least
//   20 trades) at a size whose round-trip cost stays near a dollar.
//
// Every order is decided on a closed bar and fills at the next bar's
// open; all levels come from closes only. Deterministic: no clock, no
// randomness, no files, no network.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// --- core parameters ---------------------------------------------------
const FAST_LEN = 20;        // fast EMA length, bars
const SLOW_LEN = 60;        // slow EMA length, bars
const CORE_BPS = 7500n;     // core size: this share of equity (75%)
const TRAIL_BPS = 120;      // sell all when the close falls this far off the peak

// --- sleeve parameters -------------------------------------------------
const DIP_BPS = 35;         // buy a tranche when the close is this far under the fast EMA
const REJOIN_BPS = 5;       // sell it back within this distance of the fast EMA
const SLEEVE_GAIN_BPS = 35; // or once the tranche has gained this much
const SLEEVE_MAX_BARS = 60; // or after this many bars
const SLEEVE_NOTIONAL = 130_000_000n; // 130 USDC in quote units
const SLEEVE_MIN_SELL = 120_000_000n; // a partial sell must clear the 100 USDC floor

const SLIP = 300;           // max_slippage_bps sent with every order

// --- mutable strategy state (reset on hello) ---------------------------
let closes: number[] = [];  // every close seen, oldest first (float)
let emaFast: number | null = null;
let emaSlow: number | null = null;
let coreQty = 0n;           // qty the core layer accounts for
let corePeak: number | null = null; // highest close since the core entry
let sleeveEntry: number | null = null; // close that decided the live tranche
let sleeveBars = 0;         // batches answered with a tranche open

function reset(): void {
  closes = [];
  emaFast = null;
  emaSlow = null;
  coreQty = 0n;
  corePeak = null;
  sleeveEntry = null;
  sleeveBars = 0;
}

function pushEma(prev: number | null, price: number, length: number): number {
  // One EMA step; seeds with the price itself on the first bar.
  if (prev === null) return price;
  const k = 2 / (length + 1);
  return prev + k * (price - prev);
}

function bps(numer: number, denom: number): number {
  // Signed change from denom to numer in basis points.
  if (!denom) return 0;
  return ((numer - denom) * 10000) / denom;
}

function onBatch(state: BarsState, _batch: Batch): OrderInput[] | null {
  const closeBig = state.close(SYMBOL);
  if (closeBig === null) return null;
  const close = Number(closeBig);
  const prevFast = emaFast;
  const prevSlow = emaSlow;
  closes.push(close);
  emaFast = pushEma(emaFast, close, FAST_LEN);
  emaSlow = pushEma(emaSlow, close, SLOW_LEN);

  const held = state.positions.get(SYMBOL);
  const qty = held !== undefined ? held.qty : 0n;
  // The sleeve owns whatever the core does not; deriving it from the
  // live position keeps the books right even if an order is rejected.
  if (qty === 0n) coreQty = 0n;
  if (coreQty > qty) coreQty = qty;
  const sleeveQty = qty - coreQty;
  if (sleeveQty > 0n) {
    if (sleeveEntry === null) {
      sleeveEntry = closes.length > 1 ? closes[closes.length - 2] : close;
      sleeveBars = 0;
    }
    sleeveBars += 1;
  } else {
    sleeveEntry = null;
    sleeveBars = 0;
  }

  if (state.warmingUp) return null;

  const orders: OrderInput[] = [];
  const crossUp =
    prevFast !== null && prevSlow !== null && emaFast > emaSlow && prevFast <= prevSlow;

  // --- core exit: trailing stop off the peak close -------------------
  if (coreQty > 0n) {
    if (corePeak === null || close > corePeak) corePeak = close;
    if (bps(corePeak, close) >= TRAIL_BPS) {
      return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: SLIP }];
    }
  }

  // --- core entry: EMA cross up --------------------------------------
  if (coreQty === 0n && crossUp) {
    let spend = (state.equity * CORE_BPS) / 10000n - state.value(SYMBOL, qty);
    const room = state.weightRoom(SYMBOL);
    if (room < spend) spend = room;
    if (state.cash < spend) spend = state.cash;
    if (spend >= 100_000_000n) {
      orders.push({
        side: 'buy',
        symbol: SYMBOL,
        notional_quote_units: spend,
        max_slippage_bps: SLIP,
      });
      coreQty = qty; // the fill lands next batch; adopt it via the delta below
      corePeak = close;
      // Mark the expected core size from the position delta next bar:
      // until then coreQty tracks the pre-buy position (the sleeve).
      pendingCore = true;
      return orders;
    }
  }

  // --- sleeve exit ----------------------------------------------------
  if (sleeveQty > 0n && sleeveEntry !== null) {
    const dev = bps(emaFast, close); // how far under the fast EMA the close sits
    const gain = bps(close, sleeveEntry);
    if (dev <= REJOIN_BPS || gain >= SLEEVE_GAIN_BPS || sleeveBars >= SLEEVE_MAX_BARS) {
      let sellQty = sleeveQty;
      const worth = state.value(SYMBOL, sellQty);
      if (worth < SLEEVE_MIN_SELL && worth > 0n) {
        // Scale up so the partial sell clears the minimum notional;
        // the extra comes out of the core's edge, which is harmless.
        sellQty = (sellQty * SLEEVE_MIN_SELL) / worth;
        if (sellQty > qty) sellQty = qty;
      }
      orders.push({ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: SLIP });
      return orders.length ? orders : null;
    }
  }

  // --- sleeve entry: a deep dip under the fast EMA --------------------
  if (sleeveQty === 0n && sleeveEntry === null) {
    const dev = bps(emaFast, close);
    if (dev >= DIP_BPS && state.cash >= SLEEVE_NOTIONAL) {
      const room = state.weightRoom(SYMBOL);
      if (room >= SLEEVE_NOTIONAL) {
        orders.push({
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: SLEEVE_NOTIONAL,
          max_slippage_bps: SLIP,
        });
        sleeveEntry = close; // provisional; the fill's adoption refines it
        return orders;
      }
    }
  }

  return orders.length ? orders : null;
}

// Set when a core buy is in flight; the next batch's position delta is
// the core's fill and is adopted into coreQty before anything else.
let pendingCore = false;

await runBars({
  onHello() {
    reset();
    pendingCore = false;
  },
  onBatch(state, batch) {
    if (pendingCore) {
      const held = state.positions.get(SYMBOL);
      const qty = held !== undefined ? held.qty : 0n;
      // Everything above the sleeve's tranche belongs to the core;
      // the sleeve (if any) was already in the position, so adopt the
      // whole position as core-owned and let the sleeve re-derive.
      coreQty = qty;
      pendingCore = false;
    }
    return onBatch(state, batch);
  },
});
