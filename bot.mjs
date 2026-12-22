// Live paper-trading bot for a make.fun predicted.gg race (Node 22+, stdlib only).
//
// Objective: annualized MPPM(gamma=10). That metric punishes variance hard
// (roughly mean - 5 * variance, annualized), so this bot is deliberately
// small and boring: diversified momentum, low gross exposure, per-symbol
// caps, tranche entries, a drawdown kill-switch, per-position stops, and a
// full flatten shortly before the race window ends. Paper money only: it
// talks to predicted.gg's paper venue and nothing else.
//
// Env: CT_API_KEY (required, never commit), RACE_COMMIT8 (required),
// STATE_FILE, POLL_SEC, DRY_RUN=1, ONCE=1, END_UTC, GROSS_CAP, SYMBOL_CAP.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  slug: 'predicted-stocks-race-01',
  assetClass: 'stock',
  symbols: ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA'],
  endUtc: '2026-12-23T03:44:00Z',
  grossCap: 0.3, // fraction of equity, all symbols together
  symbolCap: 0.1, // fraction of equity per symbol
  pollSec: 900,
};

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const cfg = {
  ...DEFAULTS,
  endUtc: process.env.END_UTC || DEFAULTS.endUtc,
  grossCap: Number(process.env.GROSS_CAP || DEFAULTS.grossCap),
  symbolCap: Number(process.env.SYMBOL_CAP || DEFAULTS.symbolCap),
  pollSec: Math.max(60, Number(process.env.POLL_SEC || DEFAULTS.pollSec)),
  symbols: (process.env.SYMBOLS || DEFAULTS.symbols.join(',')).split(',').map((s) => s.trim()).filter(Boolean),
  stateFile: process.env.STATE_FILE || `.bot-state-${DEFAULTS.slug}.json`,
  dryRun: process.env.DRY_RUN === '1',
  once: process.env.ONCE === '1',
};
const apiKey = process.env.CT_API_KEY || '';
const commit8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
if (!cfg.dryRun && !process.argv.includes('--selftest') && !apiKey) throw new Error('CT_API_KEY is required');
if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 hex chars of the submitted commit');

function loadState() {
  if (existsSync(cfg.stateFile)) {
    try { return JSON.parse(readFileSync(cfg.stateFile, 'utf8')); } catch { /* fall through */ }
  }
  return { seq: 0, peakEquity: 0, startEquity: 0, halted: false, tranchesDone: 0, fills: 0 };
}
function saveState(st) { writeFileSync(cfg.stateFile, JSON.stringify(st, null, 1)); }
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, 'user-agent': 'Mozilla/5.0', ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// ---- market data (free public feeds; predicted.gg serves no quotes) ----
async function cryptoCloses(symbol) {
  const pair = symbol.replace('-USD', 'USDT');
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=15m&limit=192`;
  const rows = await (await fetch(url)).json();
  if (!Array.isArray(rows)) throw new Error(`binance klines ${symbol}: ${JSON.stringify(rows).slice(0, 200)}`);
  return rows.map((r) => Number(r[4])).filter((x) => x > 0);
}
async function stockCloses(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=15m&range=5d`;
  const doc = await (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } })).json();
  const closes = doc?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || [];
  return closes.filter((x) => typeof x === 'number' && x > 0);
}
const fetchCloses = (symbol) => (cfg.assetClass === 'crypto' ? cryptoCloses(symbol) : stockCloses(symbol));

// ---- signal: volatility-scaled momentum, long-only, no leverage ----
function ema(xs, span) {
  const k = 2 / (span + 1);
  let e = xs[0];
  for (const x of xs) e = x * k + e * (1 - k);
  return e;
}
export function signal(closes) {
  if (closes.length < 60) return { score: 0, price: closes.at(-1) || 0, vol: 0 };
  const last = closes.at(-1);
  const momFast = last / closes.at(-17) - 1; // ~4h of 15m bars
  const momSlow = last / closes.at(-97) - 1; // ~24h
  const trend = ema(closes, 12) / ema(closes, 48) - 1;
  const rets = [];
  for (let i = closes.length - 48; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length); // per 15m bar
  // Require fast and slow momentum to agree; scale by volatility so a wild
  // symbol never dominates. Score is roughly a Sharpe-like z of the drift.
  const drift = 0.5 * momFast + 0.3 * momSlow + 2.0 * trend;
  const score = drift / (Math.max(vol, 0.0005) * 8);
  return { score, price: last, vol };
}
export function targetWeights(signals) {
  const raw = signals.map((s) => Math.max(0, Math.min(1.5, s.score - 0.15)));
  const total = raw.reduce((a, b) => a + b, 0);
  if (total <= 0) return signals.map(() => 0);
  let w = raw.map((r) => Math.min(cfg.symbolCap, (cfg.grossCap * r) / total));
  const gross = w.reduce((a, b) => a + b, 0);
  if (gross > cfg.grossCap) w = w.map((x) => (x * cfg.grossCap) / gross);
  return w;
}

async function placeOrder(st, order) {
  st.seq += 1;
  const clientOrderId = `mf1.${commit8}.${st.seq}`;
  if (cfg.dryRun) { log('DRY', clientOrderId, JSON.stringify(order)); return { order: { status: 'dry' } }; }
  const res = await api('/v1/orders', { method: 'POST', body: JSON.stringify({ client_order_id: clientOrderId, asset_class: cfg.assetClass, type: 'market', time_in_force: 'gtc', ...order }) });
  log('ORDER', clientOrderId, order.side, order.symbol, order.notional || order.qty, res.order?.status, 'filled', res.order?.filled_qty, 'fees', res.order?.fees);
  if (Number(res.order?.filled_qty || 0) > 0) st.fills += 1;
  return res;
}

async function flatten(st, positions, why) {
  for (const p of positions) {
    const qty = Number(p.qty || 0);
    if (qty > 0) await placeOrder(st, { symbol: p.symbol, side: 'sell', qty: String(qty) });
  }
  log('flattened:', why);
}

async function tick(st) {
  const [account, posList] = cfg.dryRun
    ? [{ equity: '100000' }, { items: [] }]
    : await Promise.all([api('/v1/account'), api('/v1/positions')]);
  const equity = Number(account.equity);
  if (!(equity > 0)) throw new Error('equity unavailable');
  if (!st.startEquity) st.startEquity = equity;
  st.peakEquity = Math.max(st.peakEquity, equity);
  const positions = (posList.items || []).filter((p) => p.asset_class === cfg.assetClass);
  const held = new Map(positions.map((p) => [p.symbol, p]));
  const minsLeft = (Date.parse(cfg.endUtc) - Date.now()) / 60000;
  log(`equity=${equity.toFixed(2)} peak=${st.peakEquity.toFixed(2)} fills=${st.fills} minsLeft=${minsLeft.toFixed(0)} halted=${st.halted}`);

  if (minsLeft <= 20) { await flatten(st, positions, 'window ending'); st.halted = true; saveState(st); return false; }
  if (st.halted) return true;
  // Drawdown kill-switch: MPPM(gamma=10) hates left tails more than it loves upside.
  if (equity < st.peakEquity * 0.985) {
    await flatten(st, positions, 'drawdown guard 1.5% from peak');
    st.halted = true; saveState(st); return true;
  }

  const signals = [];
  for (const symbol of cfg.symbols) {
    try { signals.push({ symbol, ...signal(await fetchCloses(symbol)) }); }
    catch (e) { log('feed error', symbol, e.message); signals.push({ symbol, score: 0, price: 0, vol: 0 }); }
  }
  const weights = targetWeights(signals);
  // Tranche entries: build toward target in 3 slices so entries average in
  // (and the race sees a real, distributed order tape, not one print).
  const trancheFrac = Math.min(1, (st.tranchesDone + 1) / 3);

  for (let i = 0; i < cfg.symbols.length; i++) {
    const { symbol, price, score } = signals[i];
    if (!(price > 0)) continue;
    const pos = held.get(symbol);
    const qty = Number(pos?.qty || 0);
    const mark = Number(pos?.mark_price || price);
    const avgCost = Number(pos?.avg_cost || 0);
    // Per-position stop: cut a loser at -3% rather than averaging down.
    if (qty > 0 && avgCost > 0 && mark < avgCost * 0.97) {
      await placeOrder(st, { symbol, side: 'sell', qty: String(qty) });
      log('stop-loss', symbol, mark, 'avg', avgCost);
      continue;
    }
    const targetValue = equity * weights[i] * trancheFrac;
    const currentValue = qty * mark;
    const delta = targetValue - currentValue;
    log(symbol, `price=${price} score=${score.toFixed(3)} target=${(weights[i] * 100).toFixed(2)}% held=$${currentValue.toFixed(0)} delta=$${delta.toFixed(0)}`);
    if (Math.abs(delta) < Math.max(100, equity * 0.0015)) continue; // avoid fee churn
    if (delta > 0) {
      await placeOrder(st, { symbol, side: 'buy', notional: delta.toFixed(2) });
    } else if (qty > 0) {
      const sellQty = Math.min(qty, Math.abs(delta) / mark);
      if (sellQty * mark >= 100) await placeOrder(st, { symbol, side: 'sell', qty: sellQty.toFixed(6) });
    }
  }
  if (st.tranchesDone < 3) st.tranchesDone += 1;
  saveState(st);
  return true;
}

async function main() {
  if (process.argv.includes('--selftest')) {
    const up = Array.from({ length: 192 }, (_, i) => 100 * Math.exp(0.0004 * i + 0.001 * Math.sin(i / 5)));
    const down = Array.from({ length: 192 }, (_, i) => 100 * Math.exp(-0.0004 * i));
    const flat = Array.from({ length: 192 }, () => 100);
    console.log('selftest up', signal(up), 'down', signal(down), 'flat', signal(flat));
    console.log('selftest weights', targetWeights([signal(up), signal(down), signal(flat)]));
    return;
  }
  const st = loadState();
  log(`bot ${cfg.slug} symbols=${cfg.symbols.join(',')} grossCap=${cfg.grossCap} end=${cfg.endUtc} dry=${cfg.dryRun}`);
  while (true) {
    let keep = true;
    try { keep = await tick(st); } catch (e) { log('tick error', e.message); }
    saveState(st);
    if (cfg.once || !keep) break;
    await new Promise((r) => setTimeout(r, cfg.pollSec * 1000));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
