'use strict';

const FNO_STOCKS = require('../market/fno-sectors.json');
const { INDICES, VIX } = require('./source');
const { price76 } = require('./math');
const { NSE_HOLIDAYS } = require('../market/hours');

/** Deterministic made-up market with the same interface as KiteSource, for `npm run demo` and tests. */
const hash = s => {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};
const rng = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
const dayStr = ms => new Date(ms).toISOString().slice(0, 10);
const isTrading = d => {
  const w = new Date(`${d}T12:00:00Z`).getUTCDay();
  return w !== 0 && w !== 6 && !NSE_HOLIDAYS.has(d);
};

class DemoSource {
  constructor(sessionDay, now = () => Date.now()) {
    this.sample = true;
    this.ready = true;
    this.now = now;
    this.end = sessionDay;
    this.days = [];
    for (let t = Date.parse(`${sessionDay}T00:00:00Z`); this.days.length < 420; t -= 86400000) {
      const d = dayStr(t);
      if (isTrading(d)) this.days.unshift(d);
    }
    this.syms = Object.keys(FNO_STOCKS);
    this.byToken = new Map();
    this.byKey = new Map();
    this.dailyMemo = new Map();
    this.minMemo = new Map();
    const base = { NIFTY: 25300, BANKNIFTY: 57800, SENSEX: 82600, FINNIFTY: 27100, MIDCPNIFTY: 13400, INDIAVIX: 13.2 };
    for (const x of [...Object.values(INDICES), VIX]) this.add(x.key, x.token, { sym: x.sym, base: base[x.sym], vol: x.sym === 'INDIAVIX' ? 0.055 : 0.0085 });
    this.syms.forEach((s, i) => this.add(`NSE:${s}`, 1000 + i, { sym: s, base: 120 + (hash(s) % 5200), vol: 0.011 + (hash(`${s}v`) % 100) / 7000, stock: true }));
    this.mst = this.buildMaster();
  }

  add(key, token, def) {
    const d = { key, token, ...def };
    this.byToken.set(token, d);
    this.byKey.set(key, d);
  }

  token(sym) {
    return this.byKey.get(`NSE:${sym}`)?.token || null;
  }

  daily(sym, base, vol) {
    if (this.dailyMemo.has(sym)) return this.dailyMemo.get(sym);
    const r = rng(hash(sym)), m = rng(hash('market')), out = [];
    let c = base * 0.86;
    for (const d of this.days) {
      const mkt = gauss(m) * 0.006 + 0.0004, own = gauss(r) * vol;
      const o = c * (1 + own * 0.25);
      c = Math.max(base * 0.3, c * (1 + (sym === 'INDIAVIX' ? own - mkt * 4 - 0.02 * Math.log(c / base) : own + mkt)));
      const w = Math.abs(gauss(r)) * vol * 0.45 * c;
      out.push({ d, o, h: Math.max(o, c) + w, l: Math.min(o, c) - w, c, v: Math.round((4e9 / base) * (0.5 + r() * 1.2) * (r() > 0.97 ? 5 : 1)) });
    }
    const k = base / c;
    for (const x of out) for (const f of ['o', 'h', 'l', 'c']) x[f] *= k;
    this.dailyMemo.set(sym, out);
    return out;
  }

  minutes(def, d) {
    const id = `${def.sym}|${def.fut ? 'f' : 's'}|${d}`;
    if (this.minMemo.has(id)) return this.minMemo.get(id);
    const day = this.daily(def.sym, def.base, def.vol).find(x => x.d === d);
    if (!day) return [];
    const r = rng(hash(`${def.sym}|${d}`)), n = 375, walk = [0];
    for (let i = 1; i <= n; i++) walk.push(walk[i - 1] * 0.995 + gauss(r) + (r() > 0.985 ? gauss(r) * 5 : 0));
    const scale = (day.h - day.l) / 60, t0 = Date.parse(`${d}T09:15:00+05:30`) / 1000, out = [];
    let prev = day.o;
    for (let i = 0; i < n; i++) {
      const f = (i + 1) / n;
      const px = Math.min(day.h, Math.max(day.l, day.o + (day.c - day.o) * f + (walk[i + 1] - walk[n] * f) * scale));
      const c = i === n - 1 ? day.c : px, w = Math.abs(gauss(r)) * scale * 0.5;
      const u = 1.7 - 3 * f * (1 - f) * 1.4;
      out.push([t0 + i * 60, prev, Math.max(prev, c) + w, Math.min(prev, c) - w, c, def.stock || def.fut ? Math.round((day.v / n) * u * (0.4 + r() * 1.3)) : 0, 0]);
      prev = c;
    }
    const cut = this.now() / 1000;
    const res = d === this.end ? out.filter(b => b[0] <= cut) : out;
    if (!(d === this.end && res.length < n)) this.minMemo.set(id, res);
    return res;
  }

  last(def) {
    const m = this.minutes(def, this.end);
    return m.length ? m[m.length - 1][4] : def.base;
  }

  buildMaster() {
    const out = {};
    const exp = [];
    for (let t = Date.parse(`${this.end}T00:00:00Z`) + 86400000; exp.length < 9; t += 86400000) if (new Date(t).getUTCDay() === 2) exp.push(dayStr(t));
    const monthly = exp.filter((d, i) => !exp[i + 1] || exp[i + 1].slice(0, 7) !== d.slice(0, 7)).slice(0, 2);
    let tok = 500000;
    const mk = (sym, spot, step, exps, lot, exch, n) => {
      const u = (out[sym] = { fut: [], opt: {}, lot });
      monthly.forEach((e, i) => {
        const f = { key: `${exch}:${sym}${e.replace(/-/g, '')}FUT`, token: tok++, expiry: e, lot };
        this.add(f.key, f.token, { sym, base: this.byKey.get(INDICES[sym]?.key || `NSE:${sym}`).base, vol: this.byKey.get(INDICES[sym]?.key || `NSE:${sym}`).vol, fut: true, lift: 0.0007 + 0.005 * i + (INDICES[sym] ? 0.001 : (rng(hash(`lift|${sym}`))() - 0.55) * 0.008) });
        u.fut.push(f);
      });
      const atm = Math.round(spot / step) * step;
      for (const e of exps) {
        const rows = (u.opt[e] = {});
        for (let i = -n; i <= n; i++) {
          const k = Number((atm + i * step).toFixed(2));
          rows[k] = {};
          for (const ty of ['ce', 'pe']) {
            const leg = { key: `${exch}:${sym}${e.slice(2).replace(/-/g, '')}${k}${ty.toUpperCase()}`, token: tok++ };
            this.add(leg.key, leg.token, { opt: ty, k, exp: e, u: INDICES[sym]?.key || `NSE:${sym}`, step });
            rows[k][ty] = leg;
          }
        }
      }
    };
    const step = { NIFTY: 50, BANKNIFTY: 100, SENSEX: 100, FINNIFTY: 50, MIDCPNIFTY: 25 };
    const lots = { NIFTY: 65, BANKNIFTY: 30, SENSEX: 20, FINNIFTY: 60, MIDCPNIFTY: 120 };
    for (const x of Object.values(INDICES)) mk(x.sym, this.last(this.byKey.get(x.key)), step[x.sym], x.sym === 'BANKNIFTY' ? monthly : exp.slice(0, 3).concat(monthly).filter((v, i, a) => a.indexOf(v) === i), lots[x.sym], x.sym === 'SENSEX' ? 'BFO' : 'NFO', 32);
    for (const s of this.syms) {
      const px = this.last(this.byKey.get(`NSE:${s}`));
      mk(s, px, [0.5, 1, 2.5, 5, 10, 20, 50, 100].find(v => v >= px * 0.009) || 100, monthly, Math.max(1, Math.round(600000 / px)), 'NFO', 12);
    }
    return out;
  }

  optionAt(def, spot, tSec) {
    const t = Math.max(1 / 8760, (Date.parse(`${def.exp}T15:30:00+05:30`) / 1000 - tSec) / 31536000);
    const m = Math.log(def.k / spot);
    const iv = this.byKey.get(def.u).vol * 15 * (1 + 6 * m * m - 0.9 * m);
    const px = Math.max(0.05, price76(def.opt === 'ce', spot * 1.0015, def.k, t, iv));
    const r = rng(hash(def.key)), side = def.opt === 'ce' ? 1 : -1, z = ((def.k - spot) / def.step) * side;
    const round = def.k % (def.step * 10) === 0 ? 2.1 : def.k % (def.step * 5) === 0 ? 1.4 : 0.8;
    const full = 90000 * Math.exp(-((z - 5) ** 2) / 90) * round * (0.6 + r() * 0.8);
    const dayStart = Date.parse(`${this.end}T09:15:00+05:30`) / 1000, f = Math.min(1, Math.max(0, (tSec - dayStart) / 22500));
    const drift = (r() - 0.35) * 0.7, wob = Math.sin(f * 9 + r() * 6) * 0.04;
    return { px: Number(px.toFixed(2)), oi: Math.round(full * (tSec < dayStart ? 1 : 1 + drift * f + wob * f)) * 10, vol: Math.round(full * 25 * f) };
  }

  async quotes(keys) {
    const out = {};
    for (const k of keys) {
      const def = this.byKey.get(k);
      if (!def) continue;
      if (def.opt) {
        const u = this.byKey.get(def.u), m = this.minutes(u, this.end), now = m[m.length - 1];
        if (!now) continue;
        const o = this.optionAt(def, now[4], now[0]);
        out[k] = { ltp: o.px, token: def.token, prev: o.px * 0.97, oi: o.oi, vol: o.vol, avg: o.px, tbq: 0, tsq: 0, bid: o.px * 0.998, ask: o.px * 1.002, ts: now[0] * 1000 };
        continue;
      }
      const m = this.minutes(def, this.end), all = this.daily(def.sym, def.base, def.vol), prev = all[all.length - 2].c, lift = 1 + (def.lift || 0);
      if (!m.length) continue;
      const vol = m.reduce((s, b) => s + b[5], 0), r = rng(hash(`${k}b`));
      out[k] = {
        ltp: Number((m[m.length - 1][4] * lift).toFixed(2)), token: def.token, prev: prev * lift, open: m[0][1] * lift,
        high: Math.max(...m.map(b => b[2])) * lift, low: Math.min(...m.map(b => b[3])) * lift, vol,
        avg: vol ? (m.reduce((s, b) => s + ((b[2] + b[3] + b[4]) / 3) * b[5], 0) / vol) * lift : null,
        oi: def.fut ? Math.round(3e6 * (0.5 + r())) : 0, tbq: Math.round(1e5 * (0.6 + r())), tsq: Math.round(1e5 * (0.6 + r())), ts: m[m.length - 1][0] * 1000,
      };
    }
    return out;
  }

  async candles(token, interval, from, to) {
    const def = this.byToken.get(Number(token));
    if (!def) return [];
    const days = this.days.filter(d => d >= from && d <= to);
    const { aggregate } = require('./math');
    if (def.opt) {
      const u = this.byKey.get(def.u), out = [];
      for (const d of days) for (const b of aggregate(this.minutes(u, d), interval === 'day' ? 375 : 5)) { const o = this.optionAt(def, b[4], b[0]); out.push([b[0], o.px, o.px, o.px, o.px, 0, o.oi]); }
      return out;
    }
    const lift = 1 + (def.lift || 0), r = rng(hash(`${def.key}oi`));
    if (interval === 'day') {
      return this.daily(def.sym, def.base, def.vol).filter(x => x.d >= from && x.d <= to)
        .map(x => [Date.parse(`${x.d}T00:00:00+05:30`) / 1000, x.o * lift, x.h * lift, x.l * lift, x.c * lift, def.stock || def.fut ? x.v : 0, def.fut ? Math.round(3e6 * (0.6 + r() * 0.5)) : 0]);
    }
    const min = interval === 'minute' ? 1 : Number.parseInt(interval, 10);
    const all = days.flatMap(d => this.minutes(def, d)).map(b => [b[0], b[1] * lift, b[2] * lift, b[3] * lift, b[4] * lift, b[5], 0]);
    return min === 1 ? all : aggregate(all, min);
  }

  async master() {
    return this.mst;
  }
}

module.exports = { DemoSource };
