'use strict';

/** Pure calculations for the market desk. Bars are tuples [tSec, o, h, l, c, v, oi], oldest first. */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const round = (x, d = 2) => (Number.isFinite(x) ? Number(x.toFixed(d)) : null);
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
function stdev(a) {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}

/** Aggregates bars into `min`-minute buckets anchored to 09:15 IST, so sessions never mix. */
function aggregate(bars, min) {
  const out = [];
  let cur = null, curKey = null;
  for (const b of bars) {
    const ist = b[0] + 19800;
    const dayStart = ist - (ist % 86400);
    const slot = Math.floor((ist - dayStart - 33300) / (min * 60));
    const key = dayStart + slot * min * 60;
    if (key !== curKey) {
      cur = [dayStart + 33300 + slot * min * 60 - 19800, b[1], b[2], b[3], b[4], b[5] || 0, b[6] || 0];
      curKey = key;
      out.push(cur);
    } else {
      cur[2] = Math.max(cur[2], b[2]);
      cur[3] = Math.min(cur[3], b[3]);
      cur[4] = b[4];
      cur[5] += b[5] || 0;
      cur[6] = b[6] || cur[6];
    }
  }
  return out;
}

/** Wilder RSI of closes; null until there is enough data. Returns the latest value. */
function rsi(closes, n = 14) {
  if (closes.length < n + 1) return null;
  let up = 0, dn = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) up += d;
    else dn -= d;
  }
  up /= n;
  dn /= n;
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    up = (up * (n - 1) + Math.max(0, d)) / n;
    dn = (dn * (n - 1) + Math.max(0, -d)) / n;
  }
  if (up === 0 && dn === 0) return 50;
  return dn === 0 ? 100 : round(100 - 100 / (1 + up / dn), 1);
}

function ema(values, n) {
  if (values.length < n) return null;
  let e = mean(values.slice(0, n));
  const k = 2 / (n + 1);
  for (let i = n; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}

function atr(bars, n = 14) {
  if (bars.length < n + 1) return null;
  const tr = [];
  for (let i = 1; i < bars.length; i++) {
    const [, , h, l] = bars[i];
    const pc = bars[i - 1][4];
    tr.push(Math.max(h, pc) - Math.min(l, pc));
  }
  let a = mean(tr.slice(0, n));
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}

const logReturns = closes => closes.slice(1).map((c, i) => Math.log(c / closes[i]));

/** Annualised realised volatility (%) of the last `n` daily returns. */
function realisedVol(closes, n) {
  const r = logReturns(closes.slice(-(n + 1)));
  const s = r.length >= Math.min(10, n) ? stdev(r) : null;
  return s === null ? null : s * Math.sqrt(252) * 100;
}

/** Beta of `a` against `b`, both maps of day -> close, over the last `n` shared days. */
function beta(a, b, n = 120) {
  const days = [...a.keys()].filter(d => b.has(d)).slice(-(n + 1));
  if (days.length < 30) return null;
  const ra = logReturns(days.map(d => a.get(d)));
  const rb = logReturns(days.map(d => b.get(d)));
  const ma = mean(ra), mb = mean(rb);
  let cov = 0, vb = 0;
  ra.forEach((x, i) => {
    cov += (x - ma) * (rb[i] - mb);
    vb += (rb[i] - mb) ** 2;
  });
  return vb > 0 ? cov / vb : null;
}

/** Share of `list` at or below `x`, 0–100. */
function percentile(list, x) {
  return list.length ? (100 * list.filter(v => v <= x).length) / list.length : null;
}

/**
 * Volume at price. Each bar's volume is spread evenly over its high–low range. An index has no
 * volume: `timeAtPrice` weighs every bar equally instead (and the caller says so).
 */
function profile(bars, bins = 48, timeAtPrice = false) {
  const use = bars.filter(b => timeAtPrice || b[5] > 0);
  if (use.length < 3) return null;
  const lo = Math.min(...use.map(b => b[3])), hi = Math.max(...use.map(b => b[2]));
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins;
  const up = new Array(bins).fill(0), dn = new Array(bins).fill(0);
  for (const b of use) {
    const w = timeAtPrice ? 1 : b[5];
    const side = b[4] >= b[1] ? up : dn;
    const a = (b[3] - lo) / step, z = (b[2] - lo) / step;
    if (z - a < 1e-9) {
      side[Math.min(bins - 1, Math.floor(a))] += w;
      continue;
    }
    for (let k = Math.floor(a); k <= Math.min(bins - 1, Math.floor(z)); k++) {
      const ov = Math.min(z, k + 1) - Math.max(a, k);
      if (ov > 0) side[k] += (w * ov) / (z - a);
    }
  }
  const tot = up.map((u, i) => u + dn[i]);
  const sum = tot.reduce((s, x) => s + x, 0);
  let poc = 0;
  tot.forEach((x, i) => { if (x > tot[poc]) poc = i; });
  let a = poc, z = poc, acc = tot[poc];
  while (acc < sum * 0.7 && (a > 0 || z < bins - 1)) {
    const below = a > 0 ? tot[a - 1] : -1, above = z < bins - 1 ? tot[z + 1] : -1;
    if (above >= below) acc += tot[++z];
    else acc += tot[--a];
  }
  return {
    lo: round(lo), step, kind: timeAtPrice ? 'TIME' : 'VOLUME',
    up: up.map(x => Math.round(x * (timeAtPrice ? 100 : 1))), dn: dn.map(x => Math.round(x * (timeAtPrice ? 100 : 1))),
    poc: round(lo + (poc + 0.5) * step), val: round(lo + a * step), vah: round(lo + (z + 1) * step),
  };
}

// ---------- options (Black-76 on the forward, zero rate) ----------
const cdf = x => {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
};
const pdf = x => 0.3989422804014327 * Math.exp((-x * x) / 2);

function price76(call, f, k, t, vol) {
  if (!(t > 0) || !(vol > 0)) return Math.max(0, call ? f - k : k - f);
  const s = vol * Math.sqrt(t), d1 = Math.log(f / k) / s + s / 2, d2 = d1 - s;
  return call ? f * cdf(d1) - k * cdf(d2) : k * cdf(-d2) - f * cdf(-d1);
}

/** Implied volatility (fraction), or null when the price is at or below intrinsic value. */
function impliedVol(call, f, k, t, px) {
  const intrinsic = Math.max(0, call ? f - k : k - f);
  if (!(px > 0) || !(t > 0) || !(f > 0) || px <= intrinsic + 1e-6) return null;
  let lo = 0.005, hi = 4;
  if (price76(call, f, k, t, hi) < px) return null;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (price76(call, f, k, t, m) > px) hi = m;
    else lo = m;
  }
  const v = (lo + hi) / 2;
  return v <= 0.0051 ? null : v;
}

function greeks(call, f, k, t, vol) {
  if (!(t > 0) || !(vol > 0)) return null;
  const rt = Math.sqrt(t), d1 = Math.log(f / k) / (vol * rt) + (vol * rt) / 2;
  return {
    delta: round(call ? cdf(d1) : cdf(d1) - 1, 3),
    gamma: round(pdf(d1) / (f * vol * rt), 6),
    vega: round((f * pdf(d1) * rt) / 100, 2),
    theta: round((-f * pdf(d1) * vol) / (2 * rt) / 365, 2),
  };
}

/** Strike where option writers would pay out least at expiry. rows: [{ k, ce:{oi}, pe:{oi} }] */
function maxPain(rows) {
  let best = null, low = Infinity;
  for (const { k } of rows) {
    let pay = 0;
    for (const r of rows) pay += (r.ce?.oi || 0) * Math.max(0, k - r.k) + (r.pe?.oi || 0) * Math.max(0, r.k - k);
    if (pay < low) {
      low = pay;
      best = k;
    }
  }
  return rows.some(r => (r.ce?.oi || 0) + (r.pe?.oi || 0) > 0) ? best : null;
}

/** Bearish / bullish RSI divergence between the last two swing points: -1, 0 or 1. */
function rsiDivergence(bars, n = 14, look = 60) {
  if (bars.length < look + n) return 0;
  const closes = bars.map(b => b[4]);
  const from = bars.length - look;
  const piv = (i, hi) => {
    for (let j = 1; j <= 3; j++) {
      if (i - j < 0 || i + j >= bars.length) return false;
      if (hi ? bars[i - j][2] > bars[i][2] || bars[i + j][2] > bars[i][2] : bars[i - j][3] < bars[i][3] || bars[i + j][3] < bars[i][3]) return false;
    }
    return true;
  };
  const last2 = hi => {
    const out = [];
    for (let i = bars.length - 4; i >= from && out.length < 2; i--) if (piv(i, hi) && (!out.length || out[0] - i > 4)) out.push(i);
    return out;
  };
  const at = i => rsi(closes.slice(0, i + 1), n);
  const h = last2(true), l = last2(false);
  if (h.length === 2 && bars[h[0]][2] > bars[h[1]][2] && at(h[0]) < at(h[1]) - 2) return -1;
  if (l.length === 2 && bars[l[0]][3] < bars[l[1]][3] && at(l[0]) > at(l[1]) + 2) return 1;
  return 0;
}

module.exports = {
  clamp, round, mean, stdev, aggregate, rsi, ema, atr, realisedVol, beta, percentile, profile,
  price76, impliedVol, greeks, maxPain, rsiDivergence,
};
