'use strict';

/**
 * Day Trader: rules adapted for NSE from the MIT-licensed skill pack
 * github.com/Jakeschincariol/day-trader-skill, run on Kite data. Scan, entry, exit, size, risk check
 * and replay. It works out numbers and keeps the day's count. It never sends an order.
 * Bars are [tSec, o, h, l, c, v]. Shares, long side only; indices get a signal and a one-lot test.
 */
const M = require('./math');

const OPEN = 555; // 09:15 in minutes
const FLAT = 915; // 15:15: the replay's last minute, and Zerodha squares off soon after
const RANGE_BARS = 3; // 09:15 to 09:30 in 5-minute bars
const SLOTS = (FLAT - OPEN) / 5;
const SETUPS = { breakout_20d: '20-day closing high', bull_flag: 'Bull flag', reclaim_ma20: 'Back above the 20-day average', oversold: 'Oversold, RSI under 30', oversold_bounce: 'Oversold bounce' };
/** Example limits. `confirmed` turns true once the user saves their own on the Day Trader page. */
const RULES = {
  budget: 100000, cash_buffer_pct: 10, max_position_pct: 75, max_order_inr: 75000, min_order_inr: 500, max_loss_per_trade_inr: 1000, max_daily_loss_inr: 3000,
  max_trades_per_day: 3, min_reward_risk: 1, no_entries_before: '09:30', no_entries_after: '15:00', flat_by: '15:15', blocked: [], confirmed: false,
};
const LIMITS = {
  budget: [500, 1e8], cash_buffer_pct: [0, 90], max_position_pct: [1, 100], max_order_inr: [100, 1e8], min_order_inr: [0, 1e6], max_loss_per_trade_inr: [1, 1e7],
  max_daily_loss_inr: [1, 1e7], max_trades_per_day: [1, 50], min_reward_risk: [0, 20],
};
const INDEX_WARNING = 'In testing, buying options on this signal lost money after costs on Nifty (1,210 trades, about ₹180 a trade) and Sensex (842 trades, about ₹187). Bank Nifty is unproven. Do not treat it as a reason to trade.';

const bad = message => Object.assign(new Error(message), { status: 400 });
const minute = t => Math.floor((t + 19800) / 60) % 1440;
const dayOf = t => new Date((t + 19800) * 1000).toISOString().slice(0, 10);
const slot = t => (minute(t) - OPEN) / 5;
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mins = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
const paise = x => Math.round(x * 100) / 100;
const inr = x => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(x)}`;

/** Checks a set of limits from the page and returns the full, clean set. */
function cleanRules(raw) {
  const out = { ...RULES };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const v = Number(raw?.[k] ?? RULES[k]);
    if (!Number.isFinite(v) || v < lo || v > hi) throw bad(`${k.replace(/_/g, ' ')} must be between ${lo} and ${hi}`);
    out[k] = k === 'max_trades_per_day' ? Math.round(v) : v;
  }
  for (const k of ['no_entries_before', 'no_entries_after', 'flat_by']) {
    const v = String(raw?.[k] ?? RULES[k]);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v) || mins(v) < OPEN || mins(v) > 930) throw bad(`${k.replace(/_/g, ' ')} must be a time between 09:15 and 15:30`);
    out[k] = v;
  }
  if (out.no_entries_before >= out.no_entries_after || out.no_entries_after >= out.flat_by) throw bad('The times must run in order: first entry, last entry, then flat by');
  out.blocked = [...new Set((Array.isArray(raw?.blocked) ? raw.blocked : []).map(s => String(s).toUpperCase().trim()).filter(s => /^[A-Z0-9&_-]{1,24}$/.test(s)))].slice(0, 200);
  out.confirmed = Boolean(raw?.confirmed);
  return out;
}

/** Completed 5-minute bars of one session, keyed by slot from 09:15. */
function sessionBars(bars, day, nowSec) {
  return bars.filter(b => dayOf(b[0]) === day && Number.isInteger(slot(b[0])) && slot(b[0]) >= 0 && slot(b[0]) < 75 && b[0] + 300 <= nowSec);
}

/** Daily-chart setups on completed closes, oldest first. */
function dailySetups(c) {
  if (c.length < 30) return null;
  const last = c[c.length - 1], n = c.length, avg = a => a.reduce((s, x) => s + x, 0) / a.length;
  const r = M.rsi(c, 14), rp = M.rsi(c.slice(0, -1), 14), five = c.slice(-5), tags = [];
  if (last > Math.max(...c.slice(-21, -1))) tags.push('breakout_20d');
  if (c[n - 6] / c[n - 16] - 1 > 0.1 && (Math.max(...five) - Math.min(...five)) / last < 0.05) tags.push('bull_flag');
  if (c[n - 2] < avg(c.slice(-21, -1)) && last > avg(c.slice(-20))) tags.push('reclaim_ma20');
  if (r !== null && r < 30) tags.push('oversold');
  if (rp !== null && rp < 30 && last > c[n - 2]) tags.push('oversold_bounce');
  return { tags, rsi: r };
}

/**
 * Has a completed 5-minute bar CLOSED beyond the level? `both` also looks for a close below the range (indices).
 * The level is the 09:15 to 09:30 range, or one the user names.
 */
function entrySignal(bars, { day, nowSec, today, rules, level = null, both = false }) {
  const s = sessionBars(bars, day, nowSec), rng = s.filter(b => slot(b[0]) < RANGE_BARS), now = day === today ? minute(nowSec) : 1440;
  const out = { status: 'waiting', reason: '', range: null, level, trigger: null, day };
  if (rng.length) out.range = { hi: Math.max(...rng.map(b => b[2])), lo: Math.min(...rng.map(b => b[3])) };
  if (level === null) {
    if (now < OPEN + 15) return { ...out, status: 'forming', reason: 'The opening range is set at 09:30.' };
    if (rng.length < RANGE_BARS) return { ...out, status: 'no-data', reason: `Only ${rng.length} of the 3 opening-range candles arrived.` };
  } else if (!s.length) return { ...out, status: 'no-data', reason: 'No completed candles yet.' };
  const hi = level ?? out.range.hi, lo = both ? out.range.lo : -Infinity, vols = rng.map(b => b[5]).filter(v => v > 0), usual = vols.length ? M.mean(vols) : null;
  out.level = hi;
  const from = mins(rules.no_entries_before), to = mins(rules.no_entries_after);
  for (const b of s) {
    const end = minute(b[0]) + 5;
    if ((level === null && slot(b[0]) < RANGE_BARS) || end < from || end > to || (b[4] <= hi && b[4] >= lo)) continue;
    const up = b[4] > hi, ago = day === today ? Math.floor((nowSec - b[0] - 300) / 60) : null;
    return { ...out, status: 'triggered', trigger: { t: b[0], at: hhmm(end), slot: slot(b[0]), price: b[4], side: up ? 'up' : 'down', over: M.round((b[4] / (up ? hi : lo) - 1) * 100), volX: usual && b[5] ? M.round(b[5] / usual) : null, ago }, reason: `The ${hhmm(end - 5)} candle closed ${up ? 'above' : 'below'} ${level === null ? 'the opening range' : 'your level'}.` };
  }
  if (now >= to) return { ...out, status: 'expired', reason: `No close ${both ? 'outside the range' : 'above the level'} by ${rules.no_entries_after}, the last time for a new entry.` };
  const c = s[s.length - 1]?.[4];
  return { ...out, reason: c ? `Last close ${inr(paise(c))}, ${Math.abs((c / hi - 1) * 100).toFixed(2)}% ${c > hi ? 'above' : 'below'} the level.` : 'Waiting for the first candle.' };
}

/** NSE's cash tick by share price (since 15 Apr 2025). */
const tickSize = p => (p < 250 ? 0.01 : p <= 1000 ? 0.05 : p <= 5000 ? 0.1 : p <= 10000 ? 0.5 : p <= 20000 ? 1 : 5);
const toTick = (x, p, fn) => paise(fn(Number((x / tickSize(p)).toFixed(6))) * tickSize(p));

/** Average true range of the last 14 bars of the session. */
function sessionAtr(bars) {
  const tr = bars.map((b, i) => (i ? Math.max(b[2], bars[i - 1][4]) - Math.min(b[3], bars[i - 1][4]) : b[2] - b[3])).slice(-14);
  return tr.length ? M.mean(tr) : null;
}

/** Stop and target. stop: or-mid | or-low | pct:X | atr:K | price:X. target: a multiple of the risk. */
function exitPlan(entryRaw, stopRule, targetR, { range, atr }) {
  const e = paise(entryRaw), m = /^(or-mid|or-low|(pct|atr|price):(\d+(?:\.\d+)?))$/.exec(stopRule);
  if (!m) throw bad('Unknown stop rule');
  if (!(targetR > 0 && targetR <= 20)) throw bad('The target must be between 0 and 20 times the risk');
  const k = Number(m[3]);
  if (stopRule.startsWith('or-') && !range) throw bad('That stop needs the opening range');
  if (m[2] === 'atr' && !atr) throw bad('That stop needs today’s candles');
  const raw = stopRule === 'or-mid' ? (range.hi + range.lo) / 2 : stopRule === 'or-low' ? range.lo : m[2] === 'pct' ? e * (1 - k / 100) : m[2] === 'atr' ? e - k * atr : k;
  const stop = toTick(raw, e, Math.floor), risk = paise(e - stop);
  if (stop >= e || stop <= 0) return { error: `The stop ${inr(stop)} is not below the entry ${inr(e)}.` };
  if (risk < e * 0.0005) return { error: 'The stop is less than 0.05% away, so ordinary movement would hit it. Use a wider stop.' };
  const target = toTick(e + targetR * risk, e, Math.round);
  return { entry: e, stop, target, risk, rr: M.round((target - e) / risk) };
}

/** Zerodha's intraday equity charges for one round trip (zerodha.com/charge-list, read 24 Dec 2026). */
function charges(qty, buy, sell) {
  const b = qty * buy, s = qty * sell, broker = Math.min(20, 0.0003 * b) + Math.min(20, 0.0003 * s), nse = 0.0000307 * (b + s), sebi = 0.000001 * (b + s);
  return paise(broker + 0.00025 * s + nse + sebi + 0.00003 * b + 0.18 * (broker + nse + sebi));
}

/** Whole shares: the smallest of max loss (with charges), position cap, max order and cash. No leverage. */
function sizeTrade(p, r) {
  const cash = r.budget * (1 - r.cash_buffer_pct / 100), fit = (a, x) => Math.max(0, Math.floor(Math.round(a * 100) / Math.round(x * 100)));
  let n = fit(r.max_loss_per_trade_inr, p.risk);
  while (n > 0 && n * p.risk + charges(n, p.entry, p.stop) > r.max_loss_per_trade_inr + 1e-9) n--;
  const limits = [
    { name: 'Max loss a trade', qty: n, inr: r.max_loss_per_trade_inr },
    { name: 'Position cap', qty: fit((r.budget * r.max_position_pct) / 100, p.entry), inr: (r.budget * r.max_position_pct) / 100 },
    { name: 'Max order', qty: fit(r.max_order_inr, p.entry), inr: r.max_order_inr },
    { name: 'Cash after the buffer', qty: fit(cash, p.entry), inr: cash },
  ];
  const qty = Math.min(...limits.map(l => l.qty));
  return { qty, bound: limits.find(l => l.qty === qty).name, limits, cost: paise(qty * p.entry), charges: charges(qty, p.entry, p.stop), chargesAtTarget: charges(qty, p.entry, p.target), maxLoss: paise(qty * p.risk + charges(qty, p.entry, p.stop)), gain: paise(qty * (p.target - p.entry) - charges(qty, p.entry, p.target)) };
}

/** Every rule, each with a plain reason. `clock` is { live, minute }. */
function riskCheck({ sym, plan, size, signal, rules: r, taken, clock, price }) {
  const used = taken.reduce((s, t) => s + t.maxLoss, 0), add = (name, ok, why) => ({ name, ok, why });
  const late = signal.trigger?.ago > 5, over = price > plan.entry * 1.001;
  return [
    add('Breakout', signal.status === 'triggered', signal.status === 'triggered' ? `${signal.reason}${late ? ` That was ${signal.trigger.ago} minutes ago, so a trade now is a late one.` : ''}` : signal.reason),
    add('Market hours', clock.live && clock.minute >= mins(r.no_entries_before) && clock.minute <= mins(r.no_entries_after), clock.live ? `New entries run from ${r.no_entries_before} to ${r.no_entries_after}. It is ${hhmm(clock.minute)}.` : 'The market is closed.'),
    add('Price', price < plan.target && price > plan.stop, price >= plan.target ? 'The price is already past the target.' : price <= plan.stop ? 'The price is already below the stop.' : over ? `The price has run to ${inr(price)}, so the size and risk are measured from there.` : 'The price is still close to the entry.'),
    add('Size', size.qty > 0 && size.cost >= r.min_order_inr, size.qty ? `${size.qty} shares cost ${inr(size.cost)}. ${size.bound} decides the size.` : size.bound === 'Max loss a trade' ? `One share risks more than your ${inr(r.max_loss_per_trade_inr)} limit.` : `One share costs more than your limit allows (${size.bound.toLowerCase()}).`),
    add('Loss a trade', size.qty > 0 && size.maxLoss <= r.max_loss_per_trade_inr + 0.005, `${inr(size.maxLoss)} at the stop with charges, against a limit of ${inr(r.max_loss_per_trade_inr)}.`),
    add('Reward for the risk', plan.rr >= r.min_reward_risk, `${plan.rr} to 1, and your minimum is ${r.min_reward_risk}.`),
    add('Loss today', used + size.maxLoss <= r.max_daily_loss_inr + 0.005, `${inr(used)} already at risk today, ${inr(paise(used + size.maxLoss))} with this one, limit ${inr(r.max_daily_loss_inr)}.`),
    add('Trades today', taken.length < r.max_trades_per_day, `${taken.length} of ${r.max_trades_per_day} used.`),
    add('Not repeated or blocked', !r.blocked.includes(sym) && !taken.some(t => t.sym === sym), r.blocked.includes(sym) ? `${sym} is on your blocked list.` : taken.some(t => t.sym === sym) ? `You already recorded a ${sym} trade today.` : 'Not traded today and not on your blocked list.'),
  ];
}

const rng32 = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Past full sessions, 09:15 to 15:15, before `day`. */
function fullSessions(bars, day) {
  const by = new Map();
  for (const b of bars) { const d = dayOf(b[0]), k = slot(b[0]); if (d >= day || k < 0 || k >= SLOTS || !Number.isInteger(k)) continue; if (!by.has(d)) by.set(d, []); by.get(d)[k] = b; }
  return [...by].filter(([, s]) => s.length === SLOTS && !s.includes(undefined) && Object.keys(s).length === SLOTS).sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Replays the rest of the day from the stock's own past bars. A bar that touches both sides counts as the stop. */
function replay(sessions, { entry, stop, target }, k, runs = 10000, seed = 19) {
  const pool = Array.from({ length: SLOTS }, () => []), rand = rng32(seed), risk = entry - stop, r = (target - entry) / risk;
  for (const [, s] of sessions) for (let i = 1; i < SLOTS; i++) { const p = s[i - 1][4]; pool[i].push([s[i][2] / p, s[i][3] / p, s[i][4] / p]); }
  const cols = Array.from({ length: SLOTS - k }, () => []);
  let hit = 0, out = 0, sum = 0, green = 0;
  for (let n = 0; n < runs; n++) {
    let p = entry, res = 0;
    if (n < 2000) cols[0].push(p);
    for (let i = k + 1; i < SLOTS; i++) {
      const j = Math.min(SLOTS - 1, Math.max(1, i + Math.floor(rand() * 5) - 2)), b = pool[j][Math.floor(rand() * pool[j].length)];
      if (!res) { if (p * b[1] <= stop) res = -1; else if (p * b[0] >= target) res = 1; }
      p *= b[2];
      if (n < 2000) cols[i - k].push(p);
      else if (res) break;
    }
    const R = res > 0 ? r : res < 0 ? -1 : (p - entry) / risk;
    if (res > 0) hit++; else if (res < 0) out++;
    if (R > 0) green++;
    sum += R;
  }
  const bands = cols.map(c => { c.sort((a, b) => a - b); return [0.05, 0.25, 0.5, 0.75, 0.95].map(q => paise(c[Math.min(c.length - 1, Math.floor(q * c.length))])); });
  const share = hit + out ? hit / (hit + out) : null, even = 1 / (1 + r), gap = share === null ? null : share - even;
  const head = gap === null ? 'No replay reached either side by 15:15' : Math.abs(gap) < 0.05 ? (Math.abs(r - 1) < 0.005 ? 'Close to a coin flip' : 'Close to break-even') : `${Math.abs(gap) < 0.15 ? 'Leans' : 'Points strongly'} toward the ${gap > 0 ? 'target' : 'stop'}`;
  return { runs, target: hit / runs, stop: out / runs, neither: 1 - (hit + out) / runs, green: green / runs, avgR: M.round(sum / runs, 3), share, even, verdict: head, bands, from: k };
}

/** The same opening-range rule on each past session. */
function history(sessions, stopRule, targetR) {
  const list = [];
  for (const [day, s] of sessions) {
    const range = { hi: Math.max(...s.slice(0, 3).map(b => b[2])), lo: Math.min(...s.slice(0, 3).map(b => b[3])) }, k = s.findIndex((b, i) => i >= 3 && b[4] > range.hi);
    if (k < 0 || k >= SLOTS - 1) continue;
    const p = exitPlan(s[k][4], stopRule, targetR, { range, atr: sessionAtr(s.slice(0, k + 1)) });
    if (p.error) continue;
    const end = s.slice(k + 1).find(b => b[3] <= p.stop || b[2] >= p.target), res = !end ? 'close' : end[3] <= p.stop ? 'stop' : 'target';
    list.push({ day, res, R: M.round(res === 'target' ? p.rr : res === 'stop' ? -1 : (s[SLOTS - 1][4] - p.entry) / p.risk) });
  }
  const n = k => list.filter(t => t.res === k).length;
  return { sessions: sessions.length, trades: list.length, target: n('target'), stop: n('stop'), close: n('close'), green: list.filter(t => t.R > 0).length, avgR: list.length ? M.round(M.mean(list.map(t => t.R)), 3) : null, list };
}

/** Zerodha's charges for buying and selling one option position. */
function optionCharges(qty, buy, sell, bse) {
  const b = qty * buy, s = qty * sell, txn = (bse ? 0.000325 : 0.0003553) * (b + s), sebi = 0.000001 * (b + s);
  return paise(40 + 0.0015 * s + txn + sebi + 0.00003 * b + 0.18 * (40 + txn + sebi));
}

/** One option lot against the limits: delta x index move, with charges. */
function fitLot({ premium, delta, move, lot, bse }, r) {
  const drop = Math.min(premium, delta * move), cost = lot * premium, loss = lot * drop + optionCharges(lot, premium, premium - drop, bse), cap = Math.min(r.budget * (1 - r.cash_buffer_pct / 100), r.max_order_inr), why = [];
  if (loss > r.max_loss_per_trade_inr) why.push(`the loss at the stop is over your ${inr(r.max_loss_per_trade_inr)} limit`);
  if (cost > cap) why.push(`one lot costs more than your ${inr(cap)} order limit`);
  return { cost: paise(cost), loss: paise(loss), worst: paise(cost + optionCharges(lot, premium, 0, bse)), pct: M.round((100 * loss) / r.budget, 1), fits: !why.length, why };
}

/** Items of an RSS feed as plain text; links are kept only when they are https. */
function parseRss(xml) {
  const text = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&(lt|gt|quot|apos|#39);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" })[e]).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  return [...String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].map(([, x]) => {
    const g = t => text(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`).exec(x)?.[1]), raw = g('pubDate');
    // NSE writes India time with no offset
    const t = Date.parse(/^\d{1,2}-[A-Za-z]{3}-\d{4} \d/.test(raw) ? `${raw.replace(/-/g, ' ')} GMT+0530` : raw), link = g('link').replace(/^http:/, 'https:');
    return { title: g('title'), text: g('description').slice(0, 220), link: /^https:\/\//.test(link) ? link : null, t: Number.isFinite(t) ? t : null };
  });
}
const plainName = n => String(n || '').toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').split(/\s+/).filter(w => w && !['limited', 'ltd', 'the'].includes(w)).join(' ');

class Trader {
  constructor(desk, { fetchText } = {}) {
    this.desk = desk;
    this.fetchText = fetchText || (async url => {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; day-trader-nse/1.0)' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    let saved = null;
    try { saved = cleanRules(desk._read('trader-rules.json') || {}); } catch { /* an edited file with a bad value: start from the defaults */ }
    this.rules = saved || { ...RULES };
    this.log = desk._read('trader-log.json') || [];
  }

  get today() { return dayOf(this.desk.now() / 1000); }
  get taken() { return this.log.filter(t => t.day === this.today); }
  get clock() { return { live: this.desk.open, minute: minute(this.desk.now() / 1000) }; }

  setRules(raw) {
    this.rules = cleanRules({ ...this.rules, ...raw, confirmed: true });
    this.desk._write('trader-rules.json', this.rules);
    return this.rules;
  }

  signal(bars, opt = {}) {
    return entrySignal(bars, { day: this.desk.day, nowSec: this.desk.now() / 1000, today: this.today, rules: this.rules, ...opt });
  }

  /** The page's scan: opening-range breakouts, daily setups, index signals and the day's trades. */
  async board() {
    const d = this.desk;
    d.need();
    const rows = d.stockRows(), orb = [], daily = [], near = [];
    let scanned = 0;
    for (const s of rows) {
      const bars = d.src.sample ? M.aggregate(d.src.minutes(d.src.byKey.get(`NSE:${s.sym}`), d.day), 5) : d.liveBars(s.sym, 5);
      const g = this.signal(bars), base = { sym: s.sym, name: s.name, sector: s.sector, ltp: s.ltp, chg: s.chg, tv: s.tv };
      if (g.status !== 'no-data' && g.status !== 'forming') scanned++;
      if (g.status === 'triggered') orb.push({ ...base, at: g.trigger.at, price: paise(g.trigger.price), over: M.round((s.ltp / g.level - 1) * 100), volX: g.trigger.volX, hi: g.range.hi, lo: g.range.lo, held: s.ltp > g.level });
      else if (g.status === 'waiting') near.push({ ...base, gap: M.round((g.level / s.ltp - 1) * 100), hi: g.range.hi, lo: g.range.lo });
      const { before, today } = d.split(d.daily(s.sym)), x = dailySetups([...before, ...(today && !d.open ? [today] : [])].map(b => b[4]));
      if (x?.tags.length) daily.push({ ...base, rsi: M.round(x.rsi, 0), setups: x.tags.map(t => SETUPS[t]) });
    }
    orb.sort((a, b) => b.at.localeCompare(a.at) || b.tv - a.tv);
    near.sort((a, b) => a.gap - b.gap);
    daily.sort((a, b) => b.tv - a.tv);
    const price = new Map(rows.map(r => [r.sym, r.ltp])), taken = this.taken.map(t => ({ ...t, ltp: price.get(t.sym) ?? null, state: this.state(t, price.get(t.sym)) }));
    return { ...d.stamp(), wait: d.wait('daily'), rules: this.rules, clock: this.clock, scanned, total: rows.length, orb, near: near.slice(0, 15), daily, taken, atRisk: paise(taken.reduce((s, t) => s + t.maxLoss, 0)), indices: await this.indices() };
  }

  state(t, ltp) {
    if (!(ltp > 0)) return 'No price';
    if (ltp <= t.stop) return 'Stop reached';
    if (ltp >= t.target) return 'Target reached';
    return this.clock.minute >= mins(this.rules.flat_by) ? 'Time to be flat' : 'Open';
  }

  async indices() {
    const d = this.desk, one = async sym => {
      const it = await d.inst(sym), g = this.signal(await d.bars(it.token, '5m'), { both: true }), out = { sym, name: it.name, status: g.status, reason: g.reason, range: g.range };
      if (g.status !== 'triggered') return out;
      const up = g.trigger.side === 'up', e = g.trigger.price, stop = (g.range.hi + g.range.lo) / 2;
      Object.assign(out, { side: g.trigger.side, at: g.trigger.at, ago: g.trigger.ago, entry: M.round(e), stop: M.round(stop), target: M.round(e + 2 * (e - stop)) });
      const c = await d.chain(sym).catch(() => null), leg = c?.rows.find(r => r.k === c.atm)?.[up ? 'ce' : 'pe'];
      if (leg?.mid) out.option = { strike: c.atm, type: up ? 'call' : 'put', expiry: c.expiry, premium: M.round(leg.mid), lot: c.lot, ...fitLot({ premium: leg.mid, delta: Math.abs(leg.delta ?? 0.5), move: Math.abs(e - stop), lot: c.lot, bse: sym === 'SENSEX' }, this.rules) };
      return out;
    };
    const res = await Promise.allSettled(['NIFTY', 'BANKNIFTY', 'SENSEX'].map(one));
    return { warning: INDEX_WARNING, list: res.filter(r => r.status === 'fulfilled').map(r => r.value) };
  }

  async stock(symRaw) {
    const d = this.desk;
    d.need();
    const it = await d.inst(symRaw);
    if (it.index) throw bad('The plan is for shares. Index signals are listed on their own, with their test result.');
    return it;
  }

  /** Entry, exit, size and the rule check for one stock. */
  async plan(symRaw, q = {}) {
    const d = this.desk, it = await this.stock(symRaw);
    const [bars, quote] = await Promise.all([d.bars(it.token, '5m'), d.quotes([it.key])]);
    const session = sessionBars(bars, d.day, d.now() / 1000), price = quote[it.key]?.ltp ?? session[session.length - 1]?.[4];
    if (!price) throw Object.assign(new Error(`Zerodha has no price for ${it.sym} right now`), { status: 503 });
    const level = q.level ? Number(q.level) : null;
    if (level !== null && !(level > 0)) throw bad('The level must be a price above 0');
    const signal = this.signal(bars, { level }), stopRule = String(q.stop || (level === null ? 'or-mid' : 'pct:1')), r = q.target ? Number(q.target) : 2;
    const { before } = d.split(d.daily(it.sym)), high20 = before.length >= 20 ? Math.max(...before.slice(-20).map(b => b[4])) : null;
    const base = { ...d.stamp(), sym: it.sym, name: it.name, price, signal, stopRule, targetR: r, high20, bars: bars.filter(b => dayOf(b[0]) === d.day), rules: this.rules };
    if (!signal.level) return { ...base, plan: null };
    // Before a breakout the numbers are a preview from the level itself.
    const at = signal.trigger ? Math.max(signal.trigger.price, this.clock.live && price < 1.05 * signal.trigger.price ? price : 0) : signal.level;
    const upto = signal.trigger ? session.filter(b => b[0] <= signal.trigger.t) : session, first = exitPlan(signal.trigger?.price ?? at, stopRule, r, { range: signal.range, atr: sessionAtr(upto) });
    if (first.error) return { ...base, plan: null, error: first.error };
    // The stop and target stay where the breakout put them; a higher price now only worsens the risk.
    const e = paise(at), plan = e > first.entry && e < first.target ? { ...first, entry: e, risk: paise(e - first.stop), rr: M.round((first.target - e) / (e - first.stop)) } : first;
    const size = sizeTrade(plan, this.rules), checks = riskCheck({ sym: it.sym, plan, size, signal, rules: this.rules, taken: this.taken, clock: this.clock, price }), pass = checks.every(c => c.ok);
    return { ...base, plan, size, checks, pass, preview: !signal.trigger, flatBy: this.rules.flat_by };
  }

  /** 10,000 replays of the planned trade, and the same rule on each past day. */
  async odds(symRaw, q = {}) {
    const p = await this.plan(symRaw, q);
    if (!p.plan) throw bad(p.error || 'There is no plan to replay yet.');
    const d = this.desk, it = await this.stock(symRaw), last = [...p.bars].pop(), k = p.signal.trigger ? p.signal.trigger.slot : Math.min(slot(last[0]), 68);
    if (k >= SLOTS - 1) throw bad('There is no time left before 15:15 to replay.');
    const to = dayOf(d.now() / 1000), from = new Date(Date.parse(`${to}T00:00:00Z`) - 95 * 86400000).toISOString().slice(0, 10);
    const bars = await d.cached(`tm|${it.sym}|${d.day}`, 6 * 3600000, () => d.src.candles(it.token, '5minute', from, to)), sessions = fullSessions(bars, d.day).slice(-60);
    if (sessions.length < 20) throw bad(`Only ${sessions.length} full past sessions are available; the replay needs 20.`);
    return { sym: it.sym, plan: p.plan, mc: replay(sessions, p.plan, k), history: p.signal.level === p.signal.range?.hi ? history(sessions, p.stopRule, p.targetR) : null, sessions: sessions.length, since: sessions[0][0] };
  }

  /** The user says they placed this trade in Kite. It only counts toward the day's limits. */
  async take(body) {
    const p = await this.plan(body?.sym, body || {});
    if (!p.plan || p.preview) throw bad('There is no triggered plan to record.');
    const qty = Math.round(Number(body.qty ?? p.size.qty)), entry = paise(Number(body.entry ?? p.plan.entry));
    if (!(qty > 0 && qty <= 1e6) || !(entry > p.plan.stop && entry < p.plan.target)) throw bad('The quantity must be above 0, and the price between the stop and the target.');
    const t = { id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, day: this.today, at: hhmm(this.clock.minute), sym: p.sym, qty, entry, stop: p.plan.stop, target: p.plan.target, maxLoss: paise(qty * (entry - p.plan.stop) + charges(qty, entry, p.plan.stop)) };
    this.log = [...this.log, t].slice(-500);
    this.desk._write('trader-log.json', this.log);
    return t;
  }

  untake(id) {
    this.log = this.log.filter(t => !(t.id === id && t.day === this.today));
    this.desk._write('trader-log.json', this.log);
    return { ok: true };
  }

  /** Yahoo headlines and NSE announcements. Leads to read, not facts. */
  async news(symRaw) {
    const it = await this.stock(symRaw), d = this.desk;
    if (d.src.sample) return { sym: it.sym, items: [], errors: ['News is off in the sample data.'] };
    return d.cached(`news|${it.sym}`, 300000, async () => {
      const name = plainName(it.name), errors = [], items = [];
      const [y, n] = await Promise.allSettled([
        this.fetchText(`https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(`${it.sym}.NS`)}&region=IN&lang=en-IN`),
        d.cached('news|nse', 300000, () => this.fetchText('https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml')),
      ]);
      if (y.status === 'fulfilled') items.push(...parseRss(y.value).map(x => ({ ...x, text: '', source: 'Yahoo Finance' })));
      else errors.push('Yahoo headlines did not load.');
      if (n.status === 'fulfilled') items.push(...parseRss(n.value).filter(x => plainName(x.title) === name || (x.link || '').split('/').pop().toUpperCase().startsWith(`${it.sym}_`)).map(x => ({ ...x, source: 'NSE filing' })));
      else errors.push('NSE announcements did not load.');
      return { sym: it.sym, items: items.sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 12), errors };
    });
  }
}

module.exports = { Trader, RULES, cleanRules, dailySetups, entrySignal, exitPlan, tickSize, charges, sizeTrade, riskCheck, fullSessions, replay, history, optionCharges, fitLot, parseRss };
