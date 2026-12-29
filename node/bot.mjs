// Arus Perps Desk — 7-day momentum rotation on predicted.gg perpetuals.
//
// Book shape (locked): long the 4 strongest 7-day movers at 74.7% of
// equity each, short the 4 weakest at 49.8% each. Gross ~498%, net ~+100%.
// Weights sit a hair under 75/50 because the venue refuses any single
// order above 25% of *current* equity, and equity ticks down on fees
// between slices: 3 slices of 24.9% open a long, 2 open a short, so the
// full book still takes 4x3 + 4x2 = 20 tagged fills. Daily profit lock
// at +9% and daily
// stop at -5% flatten/skip trading; a funding guard refuses to pay more
// than 0.05%/hour to hold a side.
//
// Credentials come from PREDICTED_API_KEY or a JSON file named by
// PREDICTED_CRED (default ~/.predicted/predicted-perps-week-01.json).
// The key is never printed. Order tags: mf1.<commit8>.<n>.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

const API = "https://api.predicted.gg";
const LONG_WEIGHT = 0.747;
const SHORT_WEIGHT = 0.498;
const MAX_SLICE = 0.249; // of equity, per order (venue cap is 25%)
const DAILY_LOCK = 0.09;
const DAILY_STOP = -0.05;
const FUNDING_CAP = 0.0005; // 0.05% per hour
const DRY = process.argv.includes("--dry");

function loadKey() {
  if (process.env.PREDICTED_API_KEY) return process.env.PREDICTED_API_KEY;
  const path =
    process.env.PREDICTED_CRED ||
    join(homedir(), ".predicted", "predicted-perps-week-01.json");
  const cred = JSON.parse(readFileSync(path, "utf8"));
  if (!cred.api_key) throw new Error("credential file has no api_key");
  return cred.api_key;
}

function commit8() {
  if (process.env.COMMIT8) return process.env.COMMIT8.slice(0, 8);
  try {
    return execSync("git rev-parse --short=8 HEAD", {
      cwd: new URL("..", import.meta.url).pathname,
    })
      .toString()
      .trim();
  } catch {
    return "00000000";
  }
}

const KEY = loadKey();
const TAG = commit8();
let seq = Number(process.env.TAG_START || 1);

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  if (!res.ok) {
    throw new Error(`${opts.method || "GET"} ${path} -> ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  }
  return body;
}

// Hourly funding per coin from Hyperliquid's public info endpoint; the
// predicted.gg perps track Hyperliquid, so this is the rate we would pay.
async function fundingByCoin() {
  try {
    const res = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "metaAndAssetCtxs" }),
    });
    const [meta, ctxs] = await res.json();
    const out = {};
    meta.universe.forEach((u, i) => {
      out[u.name] = Number(ctxs[i]?.funding ?? 0);
    });
    return out;
  } catch {
    return {}; // guard fails open only when the feed is unreachable
  }
}

async function momentum7d(symbol) {
  const slug = symbol.toLowerCase();
  const data = await api(`/v1/assets/crypto/${slug}/prices?window=7d`);
  const pts = data.points || [];
  if (pts.length < 2) return null;
  const first = Number(pts[0].price);
  const last = Number(pts[pts.length - 1].price);
  if (!(first > 0) || !(last > 0)) return null;
  return { symbol, last, ret: last / first - 1 };
}

function dayState(equity) {
  const path =
    process.env.ARUS_STATE ||
    join(homedir(), ".predicted", "arus-perps-state.json");
  const today = new Date().toISOString().slice(0, 10);
  let state = {};
  if (existsSync(path)) {
    try {
      state = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      state = {};
    }
  }
  if (state.day !== today) {
    state = { day: today, startEquity: equity };
    if (!DRY) writeFileSync(path, JSON.stringify(state));
  }
  return state;
}

async function placeSlice(symbol, side, notional, effect) {
  const clientOrderId = `mf1.${TAG}.${seq++}`;
  const order = {
    client_order_id: clientOrderId,
    symbol,
    asset_class: "crypto",
    side,
    type: "market",
    time_in_force: "day",
    notional: notional.toFixed(2),
    position_effect: effect,
  };
  if (DRY) {
    console.log(`DRY ${clientOrderId} ${side} ${symbol} $${order.notional}`);
    return { status: "dry", client_order_id: clientOrderId };
  }
  const accepted = await api("/v1/orders", {
    method: "POST",
    body: JSON.stringify(order),
  });
  let current = accepted.order;
  for (let i = 0; i < 20 && !["filled", "cancelled", "rejected", "expired"].includes(current.status); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const page = await api(`/v1/orders?client_order_id=${encodeURIComponent(clientOrderId)}`);
    current = (page.items || page.orders || [])[0] || current;
  }
  console.log(
    `${clientOrderId} ${side} ${symbol} $${order.notional} -> ${current.status}` +
      (current.avg_fill_price ? ` @ ${current.avg_fill_price}` : "") +
      (current.reason ? ` (${current.reason})` : ""),
  );
  // The venue caps a market order by recent volume and cancels the
  // remainder: a cancelled order with a filled quantity is a partial
  // fill, not a failure. The caller re-reads the position and retries
  // the rest in a smaller slice. Only a zero-fill refusal is fatal.
  if (current.status !== "filled" && !(Number(current.filled_qty || 0) > 0)) {
    throw new Error(`order ${clientOrderId} ended ${current.status} ${current.reason || ""}`);
  }
  current.partial = current.status !== "filled";
  return current;
}

async function main() {
  const account = await api("/v1/account");
  const equity = Number(account.equity);
  console.log(`equity ${equity} cash ${account.cash} buying_power ${account.buying_power}`);

  const state = dayState(equity);
  const dayRet = equity / state.startEquity - 1;
  console.log(`day start ${state.startEquity} day return ${(dayRet * 100).toFixed(2)}%`);
  if (dayRet >= DAILY_LOCK || dayRet <= DAILY_STOP) {
    // A lock that leaves the book on is not a lock: flatten every open
    // position in tagged slices of at most 25% of equity, then stop.
    console.log(
      dayRet >= DAILY_LOCK
        ? "daily profit lock hit; flattening the book"
        : "daily stop hit; flattening the book",
    );
    const open = await api("/v1/positions");
    let closed = 0;
    for (const p of open.items || []) {
      let value = Number(p.market_value || 0);
      while (Math.abs(value) > 1) {
        const slice = Math.sign(value) * Math.min(Math.abs(value), MAX_SLICE * equity);
        await placeSlice(p.symbol, slice > 0 ? "sell" : "buy", Math.abs(slice), "close");
        closed++;
        value -= slice;
      }
    }
    console.log(`flattened with ${closed} closing orders; no new risk today`);
    return;
  }

  const listed = await api("/v1/instruments?asset_class=crypto&instrument_type=perp");
  const symbols = (listed.items || []).filter((i) => i.tradable).map((i) => i.symbol);
  const scored = [];
  for (const symbol of symbols) {
    const m = await momentum7d(symbol);
    if (m) scored.push(m);
  }
  scored.sort((a, b) => b.ret - a.ret);
  for (const m of scored) {
    console.log(`${m.symbol} 7d ${(m.ret * 100).toFixed(2)}% last ${m.last}`);
  }
  if (scored.length < 8) throw new Error(`only ${scored.length} perps scored`);

  const funding = await fundingByCoin();
  const coinOf = (s) => s.split("-")[0];
  const longs = scored.slice(0, 4).filter((m) => (funding[coinOf(m.symbol)] ?? 0) <= FUNDING_CAP);
  const shorts = scored.slice(-4).filter((m) => (funding[coinOf(m.symbol)] ?? 0) >= -FUNDING_CAP);
  for (const m of scored.slice(0, 4)) {
    if (!longs.includes(m)) console.log(`funding guard skips long ${m.symbol} (${funding[coinOf(m.symbol)]}/h)`);
  }
  for (const m of scored.slice(-4)) {
    if (!shorts.includes(m)) console.log(`funding guard skips short ${m.symbol} (${funding[coinOf(m.symbol)]}/h)`);
  }

  const positions = await api("/v1/positions");
  const held = {};
  for (const p of positions.items || []) {
    held[p.symbol] = Number(p.market_value || 0);
  }

  const targets = new Map();
  for (const m of longs) targets.set(m.symbol, LONG_WEIGHT * equity);
  for (const m of shorts) targets.set(m.symbol, -SHORT_WEIGHT * equity);
  for (const symbol of Object.keys(held)) {
    if (!targets.has(symbol)) targets.set(symbol, 0);
  }

  let fills = 0;
  for (const [symbol, target] of targets) {
    let symbolCap = MAX_SLICE * equity;
    for (let attempt = 0; attempt < 40; attempt++) {
      // Re-read the position each slice: partial fills (volume cap)
      // move it by less than the order asked for.
      const now = await api("/v1/positions");
      const pos = (now.items || []).find((p) => p.symbol === symbol);
      const value = pos ? Number(pos.qty) * Number(pos.mark_price || pos.avg_cost) : 0;
      const delta = target - value;
      if (Math.abs(delta) < 0.01 * equity && target !== 0) {
        console.log(`${symbol} at ${value.toFixed(0)}, near target ${target.toFixed(0)}`);
        break;
      }
      if (Math.abs(delta) <= 1) break;
      // Split the remainder evenly across the slices it needs, so no
      // final slice can creep over the venue's 25%-of-equity cap, and
      // never ask for more than this symbol's proven volume cap.
      const slicesLeft = Math.ceil(Math.abs(delta) / (MAX_SLICE * equity));
      let slice = delta / slicesLeft;
      if (Math.abs(slice) > symbolCap) slice = Math.sign(delta) * symbolCap;
      const side = slice > 0 ? "buy" : "sell";
      const effect = target === 0 || Math.sign(delta) !== Math.sign(target) ? "close" : "open";
      const result = await placeSlice(symbol, side, Math.abs(slice), effect);
      fills++;
      if (result.partial) {
        const filledNotional =
          Number(result.filled_qty || 0) * Number(result.avg_fill_price || 0);
        symbolCap = Math.max(500, Math.min(symbolCap / 2, filledNotional || symbolCap / 2));
        console.log(`${symbol} partial fill; slice cap now $${symbolCap.toFixed(0)}`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
  console.log(`done: ${fills} orders, gross target ${((longs.length * LONG_WEIGHT + shorts.length * SHORT_WEIGHT) * 100).toFixed(0)}% net ${((longs.length * LONG_WEIGHT - shorts.length * SHORT_WEIGHT) * 100).toFixed(0)}%`);
}

main().catch((err) => {
  console.error("bot failed:", err.message);
  process.exit(1);
});
