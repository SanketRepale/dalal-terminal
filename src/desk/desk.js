'use strict';

const fs = require('node:fs');
const path = require('node:path');
const M = require('./math');
const { INDICES, VIX } = require('./source');
const { Trader } = require('./trader');
const FNO_STOCKS = require('../market/fno-sectors.json');
const { detectOrderBlocks, locateActionableOB, computeOBDistance } = require('../engine/orderblocks');
const { tapeFlowStats } = require('../engine/tape-flow');
const { evaluateConfluence } = require('../engine/flow');
const { buildupOf } = require('../engine/oi-buildup');
const { sessionDay, sessionLive } = require('../engine/live-path');

const { clamp, round, mean } = M;
const DAY = 86400000;
const istDay = sec => new Date((sec + 19800) * 1000).toISOString().slice(0, 10);
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Kite interval, minutes per bar and calendar days to load, per chart timeframe. */
const TF = {
  '3m': { iv: '3minute', min: 3, days: 8 },
  '5m': { iv: '5minute', min: 5, days: 15 },
  '15m': { iv: '15minute', min: 15, days: 45 },
  '1h': { iv: '60minute', min: 60, days: 150 },
  '1d': { iv: 'day', min: 375, days: 730 },
};
const httpError = (status, message) => Object.assign(new Error(message), { status });

class MarketDesk {
  constructor({ source, dir, now = () => Date.now(), stocks = () => [], liveBars = () => [], busy = () => false }) {
    this.src = source;
    this.dir = dir;
    this.now = now;
    this.liveStocks = stocks; // the terminal's own ranked stock cards
    this.liveBars = liveBars; // (sym, min) -> today's bars from the terminal's tape
    this.busy = busy; // true while the terminal is back-filling, so the desk waits its turn
    this.memo = new Map();
    this.prices = new Map(); // key -> { q, at }
    this.nextQuotes = null; // the request being gathered
    this.rsiAt = 0; // when the RSI screener was last open
    this.dailyBars = { day: null, by: new Map() };
    this.closes5 = { day: null, by: new Map() };
    this.oiHist = new Map();
    this.jobs = { daily: { done: 0, total: 0 }, intraday: { done: 0, total: 0 } };
    this.running = false;
    this.ivHist = this._read('iv-history.json') || {};
    this.trader = new Trader(this);
  }

  // ---------- plumbing ----------
  _read(name) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
    } catch {
      return null;
    }
  }

  _write(name, data) {
    if (this.src.sample) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const f = path.join(this.dir, name);
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(data));
      fs.renameSync(`${f}.tmp`, f);
    } catch {
      // the cache only saves time; keep running from memory
    }
  }

  /** Shared, cached request. A failed refresh keeps the previous answer for up to 10 more minutes. */
  async cached(key, ttlMs, fn) {
    const hit = this.memo.get(key), t = this.now();
    if (hit?.pending) return hit.pending;
    if (hit && 'value' in hit && t - hit.at < ttlMs) return hit.value;
    const pending = (async () => {
      try {
        const value = await fn();
        this.memo.set(key, { value, at: this.now() });
        return value;
      } catch (err) {
        if (hit && 'value' in hit && t - hit.at < ttlMs + 600000) {
          this.memo.set(key, { ...hit, pending: undefined });
          return hit.value;
        }
        this.memo.delete(key);
        throw err;
      }
    })();
    this.memo.set(key, { ...(hit || {}), pending });
    if (this.memo.size > 600) for (const [k, v] of this.memo) if (!v.pending && t - v.at > 1800000) this.memo.delete(k);
    return pending;
  }

  get day() { return sessionDay(this.now()); }
  get open() { return sessionLive(this.now()); }
  ttl(openMs, closedMs = 600000) { return this.open ? openMs : closedMs; }

  need() {
    if (!this.src.ready) throw httpError(409, 'Zerodha is not connected. Log in on the Settings page to load this view.');
  }

  master() { return this.cached(`master|${this.day}|${istDay(this.now() / 1000)}`, 12 * 3600000, () => this.src.master(istDay(this.now() / 1000))); }

  async inst(symRaw) {
    const sym = String(symRaw || '').toUpperCase().trim();
    if (!/^[A-Z0-9&_-]{1,24}$/.test(sym)) throw httpError(400, 'Unknown symbol');
    const m = await this.master();
    const fo = m[sym] || null;
    if (INDICES[sym]) return { ...INDICES[sym], index: true, fo };
    if (sym === VIX.sym) return { ...VIX, index: true, fo: null };
    const token = this.src.token(sym);
    if (!token || (!fo && !FNO_STOCKS[sym])) throw httpError(404, `${sym} is not an F&O stock or index`);
    return { sym, name: FNO_STOCKS[sym]?.name || sym, key: `NSE:${sym}`, token, index: false, fo, sector: FNO_STOCKS[sym]?.sector || 'Other' };
  }

  /** Quotes by key. Pages asking at the same moment share one request, and each price is reused for `ttl`. */
  async quotes(keys, ttl = 8000) {
    const list = [...new Set(keys)].filter(Boolean), age = this.ttl(ttl, 900000), t = this.now();
    const stale = list.filter(k => !(t - this.prices.get(k)?.at < age));
    if (stale.length) {
      if (!this.nextQuotes) {
        const batch = (this.nextQuotes = { keys: new Set() });
        batch.done = new Promise(r => setTimeout(r, 30)).then(async () => {
          this.nextQuotes = null;
          const got = await this.src.quotes([...batch.keys]), at = this.now();
          for (const k of batch.keys) this.prices.set(k, { q: got[k] || null, at });
          if (this.prices.size > 6000) for (const [k, v] of this.prices) if (at - v.at > 900000) this.prices.delete(k);
        });
      }
      stale.forEach(k => this.nextQuotes.keys.add(k));
      try {
        await this.nextQuotes.done;
      } catch (err) {
        // a failed refresh keeps the last prices for up to 10 more minutes
        if (stale.some(k => !(t - this.prices.get(k)?.at < age + 600000))) throw err;
      }
    }
    return Object.fromEntries(list.map(k => [k, this.prices.get(k)?.q]).filter(([, q]) => q));
  }

  /** Candles, asked for again when a new one completes and otherwise after `max`. */
  async bars(token, tf, { oi = false, max = 60000 } = {}) {
    const c = TF[tf];
    if (!c) throw httpError(400, 'Unknown timeframe');
    const to = istDay(this.now() / 1000), step = c.min * 60000, since = tf === '1d' ? 0 : ((this.now() - 13500000) % step) - 4000;
    return this.cached(`b|${token}|${tf}|${this.day}${this.open}`, this.ttl(tf === '1d' ? 1800000 : since > 0 ? Math.min(max, since) : max, 6 * 3600000), () => this.src.candles(token, c.iv, shift(to, -c.days), to, oi));
  }

  /** Daily bars, from the saved history when it is loaded. */
  dailyOf(it) {
    const d = this.daily(it.sym);
    return d.length ? Promise.resolve(d) : this.bars(it.token, '1d');
  }

  /** Splits daily bars into those before the session on screen and the session's own (if any). */
  split(daily) {
    const day = this.day;
    return { before: daily.filter(b => istDay(b[0]) < day), today: daily.find(b => istDay(b[0]) === day) || null };
  }

  // ---------- history jobs (once per session, one request at a time) ----------
  universe() {
    if (this.src.sample) return this.src.syms;
    return this.liveStocks().map(s => s.symbol).filter(s => !INDICES[s] && this.src.token(s));
  }

  async tick() {
    if (this.running || !this.src.ready) return;
    this.running = true;
    try {
      await this.loadDaily(); // saved history is used at once; only downloads wait for the back-fill
      if (this.busy()) return;
      await this.loadIntraday();
      await this.recordIv();
    } catch (err) {
      this.lastError = err.message;
    } finally {
      this.running = false;
    }
  }

  /** The session before the one on screen. */
  get prevDay() { return sessionDay(Date.parse(`${this.day}T03:00:00+05:30`)); }

  /** Loads what `store` is missing, one background request at a time. */
  async _history(job, store, file, list, interval, days, keep) {
    const save = () => this._write(file, { id: store.day, full: store.full, upto: store.upto, by: Object.fromEntries(store.by) });
    const todo = list.filter(([s]) => !store.by.has(s)), to = istDay(this.now() / 1000);
    this.jobs[job] = { done: list.length - todo.length, total: list.length };
    let n = 0;
    try {
      for (const [sym, token] of todo) {
        if (this.busy() || this.oiLoading) break; // a page is waiting for open interest
        try {
          store.by.set(sym, keep(await this.src.candles(token, interval, shift(to, -days), to, false, true)));
          this.jobs[job].done++;
          if (++n % 30 === 0) save();
        } catch (err) {
          if (err.status === 429 || err.status === 401) throw err;
        }
      }
    } finally {
      if (n) save();
    }
    return save;
  }

  /**
   * A year of daily bars. They are kept on disk between sessions: after the close one quote request
   * adds the day's bar for every stock, so the full download only happens once a week.
   */
  async loadDaily() {
    const store = this.dailyBars, day = this.day, id = `${day}${this.open ? '' : 'c'}`, stocks = this.universe();
    const list = [...[...Object.values(INDICES), VIX].map(x => [x.sym, x.token]), ...stocks.map(s => [s, this.src.token(s)])];
    if (store.day !== id) {
      const old = store.day ? { id: store.day, full: store.full, by: Object.fromEntries(store.by) } : this._read('daily.json');
      const fresh = old && this.now() - (old.full || 0) < 7 * DAY, prev = this.prevDay, by = new Map();
      if (old?.id === id) for (const [s, b] of Object.entries(old.by)) by.set(s, b);
      else if (fresh) {
        // a bar saved while its session was running is unfinished
        const cut = old.id.endsWith('c') ? '9999' : old.id;
        for (const [s, b] of Object.entries(old.by)) by.set(s, b.filter(x => istDay(x[0]) < cut));
        const last = s => (by.get(s)?.length ? istDay(by.get(s)[by.get(s).length - 1][0]) : null);
        if (!this.open) {
          const need = [...by.keys()].filter(s => !INDICES[s] && s !== VIX.sym && last(s) === prev), q = need.length ? await this.quotes(need.map(s => `NSE:${s}`)) : {};
          for (const s of need) {
            const x = q[`NSE:${s}`], b = by.get(s), before = b[b.length - 1][4];
            if (x?.ts && istDay(x.ts / 1000) === day && x.open && x.high && x.low && Math.abs(x.ltp / before - 1) < 0.21) b.push([Date.parse(`${day}T00:00:00+05:30`) / 1000, x.open, x.high, x.low, x.ltp, x.vol]);
          }
        }
        const want = this.open ? prev : day;
        for (const s of [...by.keys()]) if (last(s) !== want) by.delete(s);
      }
      store.by = by;
      store.full = old?.full && (fresh || old.id === id) ? old.full : this.now();
      store.day = id;
      (await this._history('daily', store, 'daily.json', list, 'day', 400, rows => rows.map(b => b.slice(0, 6))))();
      return;
    }
    await this._history('daily', store, 'daily.json', list, 'day', 400, rows => rows.map(b => b.slice(0, 6)));
  }

  /** A month of 5-minute closes for the RSI screener, loaded only once somebody opens it. */
  async loadIntraday() {
    const store = this.closes5, day = this.day;
    if (store.day !== day) {
      const old = store.day ? { id: store.day, upto: store.upto, by: Object.fromEntries(store.by) } : this._read('closes-5m.json');
      const usable = old && (old.id === day || old.upto === this.prevDay || old.upto === day);
      if (!usable && !(this.now() - this.rsiAt < 600000)) return;
      Object.assign(store, { day, upto: usable ? old.upto : null, by: usable ? new Map(Object.entries(old.by)) : new Map() });
    }
    const list = [...Object.values(INDICES).map(x => [x.sym, x.token]), ...this.universe().map(s => [s, this.src.token(s)])];
    const save = await this._history('intraday', store, 'closes-5m.json', list, '5minute', 30, rows => rows.map(b => [b[0], b[4]]));
    if (this.open || store.upto === day || this.src.sample || this.jobs.intraday.done < list.length) return;
    // After the close, the terminal's own candles complete the day for the next session.
    for (const x of Object.values(INDICES)) this._extend(x.sym, await this.bars(x.token, '5m'));
    for (const s of this.universe()) this._extend(s, this.liveBars(s, 5));
    store.upto = day;
    save();
  }

  _extend(sym, bars) {
    const b = this.closes5.by.get(sym), since = b?.[b.length - 1]?.[0] ?? Infinity;
    if (b) this.closes5.by.set(sym, [...b, ...bars.filter(x => x[0] > since).map(x => [x[0], x[4]])].slice(-1800));
  }

  daily(sym) { return this.dailyBars.by.get(sym) || []; }

  /** Daily closes ending at the current price (the history itself is loaded once per session). */
  closes(sym, ltp) {
    const d = this.daily(sym), { before } = this.split(d);
    const now = ltp ?? this.memo.get(`idx|${sym}`)?.value?.ltp ?? d[d.length - 1]?.[4];
    return before.length && now ? [...before.map(b => b[4]), now] : [];
  }

  // ---------- stocks ----------
  /** Every F&O stock for the session on screen: price, change, turnover and estimated money flow. */
  stockRows() {
    if (this.src.sample) {
      if (!this.sampleRows || this.sampleRows.at < this.now() - 15000) {
        const rows = this.src.syms.map(sym => {
          const def = this.src.byKey.get(`NSE:${sym}`), m = this.src.minutes(def, this.day), t = tapeFlowStats(m);
          return t && { sym, ltp: m[m.length - 1][4], vwap: t.vwap, cvd: t.cvd, vol: t.volume, buyPct: t.buyPct, chg: null };
        }).filter(Boolean);
        this.sampleRows = { at: this.now(), rows };
      }
      return this.sampleRows.rows.map(r => this._row(r));
    }
    return this.liveStocks()
      .filter(s => !INDICES[s.symbol] && s.ltp > 0)
      .map(s => this._row({ sym: s.symbol, name: s.name, sector: s.sector, ltp: s.ltp, vwap: s.vwap, cvd: s.cvd, vol: s.volume, buyPct: s.buyPct, chg: s.chgPct, tv: s.tv, buildup: s.futOi ? s.buildup : null, doi: s.doi, agree: s.agree, side: s.side, strength: s.strengthScore }));
  }

  _row(r) {
    const { before } = this.split(this.daily(r.sym));
    const prev = before[before.length - 1]?.[4];
    // On a holiday or before the open Kite rolls "previous close" forward, so measure from history.
    const chg = prev > 0 ? (r.ltp / prev - 1) * 100 : r.chg;
    const px = r.vwap > 0 ? r.vwap : r.ltp;
    const vols = before.slice(-20).map(b => b[5]);
    const usual = vols.length >= 10 ? mean(vols) : null;
    return {
      sym: r.sym, name: r.name || FNO_STOCKS[r.sym]?.name || r.sym, sector: r.sector || FNO_STOCKS[r.sym]?.sector || 'Other',
      ltp: round(r.ltp), chg: round(chg), vwap: round(r.vwap), buyPct: round(r.buyPct, 1),
      tv: round(r.tv ?? ((r.vol || 0) * px) / 1e7, 1), net: Number.isFinite(r.cvd) ? round((r.cvd * px) / 1e7, 1) : null,
      volX: usual && r.vol ? round(r.vol / usual, 2) : null,
      buildup: r.buildup || null, doi: r.doi ?? null, agree: r.agree ?? null, side: r.side ?? null, strength: r.strength ?? null,
    };
  }

  sectors(rows) {
    const by = new Map();
    for (const r of rows) {
      const s = by.get(r.sector) || { sector: r.sector, n: 0, up: 0, tv: 0, in: 0, out: 0, w: 0, volX: [] };
      s.n++;
      if (r.chg > 0) s.up++;
      s.tv += r.tv || 0;
      if (r.net > 0) s.in += r.net;
      else s.out -= r.net || 0;
      s.w += (r.chg || 0) * (r.tv || 0);
      if (r.volX) s.volX.push(r.volX);
      by.set(r.sector, s);
    }
    return [...by.values()]
      .map(s => ({ sector: s.sector, n: s.n, up: s.up, tv: round(s.tv, 0), in: round(s.in, 0), out: round(s.out, 0), net: round(s.in - s.out, 0), chg: round(s.tv ? s.w / s.tv : 0), volX: round(mean(s.volX), 2) }))
      .sort((a, b) => b.net - a.net);
  }

  // ---------- blocks ----------
  blocks(bars, min, ltp, vwap, side) {
    const nowSec = this.now() / 1000;
    const last = bars[bars.length - 1];
    const closed = last && last[0] + min * 60 > nowSec ? bars.slice(0, -1) : bars;
    const list = detectOrderBlocks(closed, { maxBlocks: 14 })
      .filter(o => !o.invalidated && (o.bull ? ltp >= o.bot : ltp <= o.top))
      .map(o => ({
        bull: o.bull, top: o.top, bot: o.bot, t: o.t, str: o.str, dist: computeOBDistance(ltp, o),
        status: ltp >= o.bot && ltp <= o.top ? 'IN_ZONE' : o.mit ? 'RETESTED' : 'UNTESTED',
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 8);
    const near = locateActionableOB({ ltp, vwap }, { candles: closed, candle_min: min }, { side }, { nowMs: this.now(), maxDistPct: min >= 60 ? 6 : min >= 15 ? 3 : 1.5 });
    const slim = o => o && { bull: o.bull, top: o.top, bot: o.bot, t: o.t, dist: o.distPct, status: o.status, quality: o.quality, notes: o.qualityNotes };
    return { list, bull: slim(near.bestBullOB), bear: slim(near.bestBearOB), plan: near.referencePlan };
  }

  // ---------- options ----------
  async chain(symRaw, expiryRaw) {
    this.need();
    const it = await this.inst(symRaw);
    if (!it.fo || !Object.keys(it.fo.opt).length) throw httpError(404, `${it.sym} has no listed options`);
    const expiries = Object.keys(it.fo.opt);
    const expiry = expiries.includes(expiryRaw) ? expiryRaw : expiries.find(e => Date.parse(`${e}T15:30:00+05:30`) > this.now()) || expiries[0];
    return this.cached(`chain|${it.sym}|${expiry}`, this.ttl(15000, 300000), async () => {
      const strikes = Object.keys(it.fo.opt[expiry]).map(Number).sort((a, b) => a - b);
      const near = it.fo.fut[0];
      const base = await this.quotes([it.key, near?.key]);
      const spot = base[it.key]?.ltp;
      if (!spot) throw httpError(503, `Zerodha has no price for ${it.sym} right now`);
      const i0 = strikes.reduce((b, k, i) => (Math.abs(k - spot) < Math.abs(strikes[b] - spot) ? i : b), 0);
      const use = strikes.slice(Math.max(0, i0 - 45), i0 + 46);
      const legs = it.fo.opt[expiry];
      const q = await this.quotes(use.flatMap(k => [legs[k].ce?.key, legs[k].pe?.key]), 12000);
      const T = Math.max(0.0003, (Date.parse(`${expiry}T15:30:00+05:30`) - this.now()) / (365 * DAY));
      const hist = this.oiHist.get(`${it.sym}|${expiry}|${this.day}`);
      const cell = leg => {
        const x = leg && q[leg.key];
        if (!x) return null;
        const prevOi = hist?.prev?.[leg.token];
        const mid = x.bid && x.ask && x.ask / x.bid < 1.25 ? (x.bid + x.ask) / 2 : x.ltp;
        return { ltp: x.ltp, mid, oi: x.oi, vol: x.vol, doi: prevOi === undefined ? null : x.oi - prevOi, chg: x.prev ? round((x.ltp / x.prev - 1) * 100, 1) : null };
      };
      const rows = use.map(k => ({ k, ce: cell(legs[k].ce), pe: cell(legs[k].pe) })).filter(r => r.ce || r.pe);
      const atmRow = rows.filter(r => r.ce && r.pe).reduce((b, r) => (!b || Math.abs(r.k - spot) < Math.abs(b.k - spot) ? r : b), null);
      if (!atmRow) throw httpError(503, `Zerodha has no option prices for ${it.sym} ${expiry} right now`);
      const fwd = atmRow.k + atmRow.ce.mid - atmRow.pe.mid;
      for (const r of rows) {
        for (const [ty, x] of [['ce', r.ce], ['pe', r.pe]]) {
          if (!x) continue;
          const v = M.impliedVol(ty === 'ce', fwd, r.k, T, x.mid);
          x.iv = v && v < 2.5 ? round(v * 100, 1) : null;
          Object.assign(x, v ? M.greeks(ty === 'ce', fwd, r.k, T, v) : {});
        }
      }
      return { sym: it.sym, name: it.name, index: it.index, lot: it.fo.lots?.[expiry] ?? it.fo.lot, expiry, expiries, spot, fwd: round(fwd), T, rows, asof: this.now(), oiDone: Boolean(hist?.ready), ...this.readChain(rows, spot, fwd, T, atmRow) };
    });
  }

  /** What the chain says: walls, PCR, max pain, straddle, IV and the expected range. */
  readChain(rows, spot, fwd, T, atmRow) {
    const sum = (ty, f) => rows.reduce((s, r) => s + (r[ty]?.[f] || 0), 0);
    const top = (ty, ok) => rows.filter(r => r[ty]?.oi && ok(r.k)).reduce((b, r) => (!b || r[ty].oi > b[ty].oi ? r : b), null)?.k ?? null;
    const near = k => Math.abs(k / spot - 1) < 0.12;
    const putWall = top('pe', k => k <= spot && near(k)), callWall = top('ce', k => k >= spot && near(k));
    const straddle = atmRow.ce.mid + atmRow.pe.mid;
    const iv = mean([atmRow.ce.iv, atmRow.pe.iv].filter(v => v > 0));
    const sigma = iv ? spot * (iv / 100) * Math.sqrt(T) : straddle * 1.25;
    // Three independent readings, averaged: the straddle, one standard deviation of IV, and the walls.
    const cap = 3 * sigma;
    const lows = [spot - straddle, spot - sigma, ...(putWall && spot - putWall < cap ? [putWall] : [])];
    const highs = [spot + straddle, spot + sigma, ...(callWall && callWall - spot < cap ? [callWall] : [])];
    const lo = mean(lows), hi = mean(highs);
    const spread = (Math.max(...lows) - Math.min(...lows) + Math.max(...highs) - Math.min(...highs)) / (hi - lo);
    const pOi = sum('pe', 'oi'), cOi = sum('ce', 'oi');
    const pcr = cOi ? pOi / cOi : null;
    const bias = pcr === null ? 0 : clamp((pcr - 1) * 1.4, -1, 1);
    return {
      atm: atmRow.k, straddle: round(straddle), iv: round(iv, 1), movePct: round((sigma / spot) * 100, 2),
      sigmaLo: round(spot - sigma), sigmaHi: round(spot + sigma), putWall, callWall, maxPain: M.maxPain(rows), pcr: round(pcr, 2),
      volPcr: sum('ce', 'vol') ? round(sum('pe', 'vol') / sum('ce', 'vol'), 2) : null, putOi: pOi, callOi: cOi,
      range: { lo: round(lo), hi: round(hi), conviction: Math.round(100 * clamp(1 - spread, 0.1, 0.95)) },
      bias: bias > 0.25 ? 'Bullish' : bias < -0.25 ? 'Bearish' : 'Neutral',
    };
  }

  /**
   * Open interest through the day for the strikes around spot, from Kite's 5-minute contract candles
   * (one request per contract, in the background), so it is complete even if the app started late.
   */
  async oiFlow(symRaw, expiry) {
    const c = await this.chain(symRaw, expiry);
    const it = await this.inst(c.sym);
    const id = `${c.sym}|${c.expiry}|${this.day}`;
    let h = this.oiHist.get(id) || this._savedOi(id);
    if (h && !h.ready && !h.loading && this.now() - h.at > 30000) h = this._loadOi(id, it, c, h);
    if (!h || (this.open && h.ready && this.now() - h.at > 900000 && !h.loading)) h = this._loadOi(id, it, c, h);
    else if (this.open && h.ready && !h.loading) this._growOi(h, it.fo.opt[c.expiry], c);
    const live = {};
    for (const r of c.rows) for (const ty of ['ce', 'pe']) if (r[ty]) live[`${r.k}${ty}`] = r[ty].oi;
    const times = [...new Set(Object.values(h.series).flatMap(s => s.map(x => x[0])))].sort((a, b) => a - b);
    const fut = it.fo.fut[0];
    const strikes = h.strikes.map(k => {
      const leg = ty => {
        const l = it.fo.opt[c.expiry][k]?.[ty], s = l && h.series[l.token];
        if (!s) return null;
        const m = new Map(s.map(x => [x[0], x]));
        let oi = h.prev[l.token] ?? s[0]?.[1] ?? 0, px = s[0]?.[2] ?? 0;
        return { prev: h.prev[l.token] ?? null, oi: times.map(t => { const x = m.get(t); if (x) { oi = x[1]; px = x[2]; } return oi; }), px: times.map(t => { const x = m.get(t); if (x) px = x[2]; return px; }), now: live[`${k}${ty}`] ?? oi };
      };
      return { k, ce: leg('ce'), pe: leg('pe') };
    });
    let futBars = [], futInfo = null, spotBars = [];
    try {
      [futBars, spotBars, futInfo] = await Promise.all([fut ? this.bars(fut.token, '5m', { oi: true }) : [], this.bars(it.token, '5m'), this.futures(it)]);
    } catch {
      // the strikes still stand on their own
    }
    const today = b => istDay(b[0]) === this.day;
    return { sym: c.sym, name: c.name, index: c.index, expiry: c.expiry, expiries: c.expiries, spot: c.spot, pcr: c.pcr, lot: c.lot, range: c.range, times, strikes, fut: futInfo, futBars: futBars.filter(today), spotBars: spotBars.filter(today).map(b => [b[0], b[4]]), progress: { done: h.done, total: h.total, ready: h.ready, error: h.error || null } };
  }

  /** Adds the live chain to the day's open interest, so the contracts are not downloaded again. */
  _growOi(h, legs, c) {
    const t = Math.floor(c.asof / 300000) * 300;
    for (const r of c.rows) for (const ty of ['ce', 'pe']) {
      const s = r[ty] && h.series[legs[r.k]?.[ty]?.token], last = s?.[s.length - 1];
      if (!s || (last && last[0] > t)) continue;
      if (last?.[0] === t) s.pop();
      s.push([t, r[ty].oi, r[ty].ltp]);
    }
    h.at = c.asof;
  }

  /** The day's open interest from disk, so a restart does not download it again. */
  _savedOi(id) {
    const s = this.src.sample ? null : (this.oiFile = this.oiFile || this._read('oi.json') || {})[id];
    if (!s) return null;
    const h = { ...s, done: 1, total: 1, ready: true, loading: false };
    this.oiHist.set(id, h);
    return h;
  }

  _loadOi(id, it, c, old) {
    const i0 = c.rows.findIndex(r => r.k === c.atm);
    const strikes = old?.strikes || c.rows.slice(Math.max(0, i0 - 10), i0 + 11).map(r => r.k);
    const legs = strikes.flatMap(k => [it.fo.opt[c.expiry][k].ce, it.fo.opt[c.expiry][k].pe]).filter(Boolean);
    const h = { strikes, series: old?.series || {}, prev: old?.prev || {}, done: 0, total: legs.length, ready: Boolean(old?.ready), loading: true, at: this.now() };
    this.oiHist.set(id, h);
    this.oiLoading = (this.oiLoading || 0) + 1;
    for (const k of this.oiHist.keys()) if (!k.endsWith(this.day)) this.oiHist.delete(k);
    const day = this.day, to = istDay(this.now() / 1000);
    legs.sort((a, b) => Math.abs(strikes.findIndex(k => [it.fo.opt[c.expiry][k].ce, it.fo.opt[c.expiry][k].pe].includes(a)) - 10) - Math.abs(strikes.findIndex(k => [it.fo.opt[c.expiry][k].ce, it.fo.opt[c.expiry][k].pe].includes(b)) - 10));
    h.job = (async () => {
      let failed = 0, waits = 0;
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i];
        if (h.prev[l.token] !== undefined && !old?.ready) {
          h.done++;
          continue; // kept from an attempt that was cut short
        }
        try {
          const rows = await this.src.candles(l.token, '5minute', shift(day, -6), to, true, true);
          const before = rows.filter(b => istDay(b[0]) < day);
          h.prev[l.token] = before.length ? before[before.length - 1][6] : 0;
          h.series[l.token] = rows.filter(b => istDay(b[0]) === day).map(b => [b[0], b[6], b[4]]);
        } catch (err) {
          h.error = err.message;
          if (err.status === 429 && waits++ < 10) {
            await new Promise(r => setTimeout(r, 20000));
            i--;
            continue;
          }
          failed++;
          if (err.status === 401 || err.status === 429) {
            failed = legs.length;
            break;
          }
        }
        h.done++;
      }
      h.loading = false;
      this.oiLoading--;
      h.ready = failed < legs.length / 2;
      h.at = this.now();
      this.memo.delete(`chain|${it.sym}|${c.expiry}`);
      if (h.ready && !this.src.sample) {
        const all = Object.fromEntries(Object.entries(this.oiFile || this._read('oi.json') || {}).filter(([k]) => k.endsWith(day)));
        this.oiFile = { ...all, [id]: { strikes, series: h.series, prev: h.prev, at: h.at } };
        this._write('oi.json', this.oiFile);
      }
    })();
    return h;
  }

  /** Near-month future: basis, OI change against the previous close, and the build-up. */
  async futures(it) {
    const f = it.fo?.fut || [];
    if (!f.length) return null;
    const use = f.slice(0, 2);
    const q = await this.quotes([it.key, ...use.map(x => x.key)]);
    const near = q[use[0].key], spot = q[it.key]?.ltp;
    if (!near || !spot) return null;
    let oi = 0, prevOi = 0;
    for (const x of use) {
      const d = await this.bars(x.token, '1d', { oi: true });
      const { before, today } = this.split(d);
      prevOi += before[before.length - 1]?.[6] || 0;
      oi += this.open || !today?.[6] ? q[x.key]?.oi || 0 : today[6];
    }
    const { before } = this.split(await this.bars(use[0].token, '1d', { oi: true }));
    const prev = before[before.length - 1]?.[4] || near.prev;
    const chg = prev ? (near.ltp / prev - 1) * 100 : null;
    const doi = prevOi ? (oi / prevOi - 1) * 100 : null;
    return { ltp: near.ltp, chg: round(chg), basis: round(near.ltp - spot), expiry: use[0].expiry, lot: use[0].lot, oi, doi: round(doi, 1), buildup: buildupOf(chg, doi), vol: near.vol };
  }

  // ---------- indices ----------
  async index(symRaw) {
    this.need();
    const it = await this.inst(symRaw);
    if (!INDICES[it.sym]) throw httpError(404, 'Not an F&O index');
    return this.cached(`idx|${it.sym}`, this.ttl(10000, 300000), async () => {
      const fut = it.fo?.fut?.[0];
      const [q, dailyRows, b3, fb] = await Promise.all([this.quotes([it.key, fut?.key]), this.dailyOf(it), this.bars(it.token, '3m'), fut ? this.bars(fut.token, '3m') : []]);
      const spot = q[it.key];
      if (!spot) throw httpError(503, `Zerodha has no price for ${it.name} right now`);
      const { before } = this.split(dailyRows);
      const prev = before[before.length - 1]?.[4] || spot.prev;
      const today = b3.filter(b => istDay(b[0]) === this.day);
      const ft = fb.filter(b => istDay(b[0]) === this.day);
      // An index does not trade, so its order flow is read from its near-month future.
      const tape = tapeFlowStats(ft), fq = fut && q[fut.key];
      const imb = fq && fq.tbq + fq.tsq > 0 ? ((fq.tbq - fq.tsq) / (fq.tbq + fq.tsq)) * 100 : null;
      const flow = fq ? evaluateConfluence({ ltp: fq.ltp, vwap: fq.avg || tape?.vwap, poc: tape?.poc, buy_pct: tape?.buyPct, cvd: tape?.cvd, volume: tape?.volume, imb }) : null;
      const basis = fq ? fq.ltp - spot.ltp : 0;
      const vwap = fq?.avg ? fq.avg - basis : null;
      const [futInfo, chain] = await Promise.all([this.futures(it).catch(() => null), this.chain(it.sym).catch(() => null)]);
      const ob = this.blocks(b3, 3, spot.ltp, vwap, flow?.side);
      return {
        sym: it.sym, name: it.name, ltp: spot.ltp, prev: round(prev), chgPts: round(spot.ltp - prev), chg: round((spot.ltp / prev - 1) * 100),
        open: today[0]?.[1] ?? spot.open, high: spot.high, low: spot.low, vwap: round(vwap),
        path: today.map(b => [b[0], round((b[4] / prev - 1) * 100, 3)]), bars: M.aggregate(today, 5).map(b => b.slice(0, 5)),
        spark: M.aggregate(b3, 15).slice(-75).map(b => round(b[4])),
        flow: flow && { side: flow.side, agree: flow.agree, n: flow.n, checks: flow.checks.map(c => ({ key: c.key, dir: c.dir })), buyPct: tape?.buyPct ?? null, imb: round(imb, 1), cvd: tape?.cvd ?? null, poc: tape ? round(tape.poc - basis) : null },
        signal: !flow ? null : flow.score >= 3 ? 'Bullish' : flow.score <= -3 ? 'Bearish' : 'Neutral', score: flow?.score ?? 0,
        fut: futInfo, ob,
        opt: chain && { expiry: chain.expiry, range: chain.range, pcr: chain.pcr, maxPain: chain.maxPain, putWall: chain.putWall, callWall: chain.callWall, iv: chain.iv, straddle: chain.straddle, atm: chain.atm, bias: chain.bias },
      };
    });
  }

  async indices() {
    this.need();
    // The first index to arrive opens the page; the others join on the next refresh.
    const work = Object.keys(INDICES).map(s => this.index(s)), slow = {};
    let timer;
    const late = Promise.any(work).then(() => new Promise(r => (timer = setTimeout(r, 3000, slow))), () => null);
    const res = await Promise.allSettled(work.map(p => Promise.race([p, late.then(x => x || p)])));
    clearTimeout(timer);
    const of = f => Object.keys(INDICES).filter((_, i) => f(res[i]));
    const ok = res.filter(r => r.status === 'fulfilled' && r.value !== slow).map(r => r.value);
    if (!ok.length) throw res[0].reason;
    return { ...this.stamp(), indices: ok, loading: of(r => r.value === slow), missing: of(r => r.status === 'rejected') };
  }

  /** Prices for the strip at the top of every page: one small quote request. */
  async ribbon() {
    this.need();
    const q = await this.quotes(Object.values(INDICES).map(x => x.key), 15000);
    return {
      ...this.stamp(),
      indices: Object.values(INDICES).filter(x => q[x.key]).map(x => {
        const { before } = this.split(this.daily(x.sym)), ltp = q[x.key].ltp;
        const prev = before[before.length - 1]?.[4] || this.memo.get(`idx|${x.sym}`)?.value?.prev || (this.open ? q[x.key].prev : null);
        return { sym: x.sym, name: x.name, ltp, chg: prev ? round((ltp / prev - 1) * 100) : null };
      }),
    };
  }

  /** The option chain of every index around its price. Needs quotes only, so it does not wait for candles. */
  async chains() {
    this.need();
    const res = await Promise.allSettled(Object.keys(INDICES).map(s => this.chain(s)));
    return {
      ...this.stamp(),
      chains: Object.values(INDICES).map((x, i) => {
        const c = res[i].value;
        if (!c) return { sym: x.sym, name: x.name, error: res[i].reason.message };
        const at = c.rows.findIndex(r => r.k === c.atm), rows = c.rows.slice(Math.max(0, at - 12), at + 13);
        return {
          sym: x.sym, name: x.name, expiry: c.expiry, spot: c.spot, atm: c.atm, putWall: c.putWall, callWall: c.callWall, pcr: c.pcr, maxPain: c.maxPain, iv: c.iv,
          rows: rows.map(r => ({ k: r.k, ce: r.ce && { oi: r.ce.oi }, pe: r.pe && { oi: r.pe.oi } })),
        };
      }),
    };
  }

  async vix() {
    return this.cached('vix', this.ttl(15000, 300000), async () => {
      const [q, d] = await Promise.all([this.quotes([VIX.key]), this.dailyOf(VIX)]);
      const { before } = this.split(d);
      const ltp = q[VIX.key]?.ltp ?? d[d.length - 1]?.[4];
      if (!ltp) return null;
      const prev = before[before.length - 1]?.[4] ?? ltp, year = before.slice(-250).map(b => b[4]);
      return { ltp: round(ltp), chg: round(ltp - prev), chgPct: round((ltp / prev - 1) * 100), pct: round(M.percentile(year, ltp), 0), lo: round(Math.min(...year)), hi: round(Math.max(...year)), days: [...before.slice(-29).map(b => [b[0], round(b[4])]), [Math.floor(this.now() / 1000), round(ltp)]], move: round(ltp / Math.sqrt(252)), label: ltp < 12 ? 'Calm' : ltp < 17 ? 'Normal' : ltp < 22 ? 'Elevated' : 'High' };
    });
  }

  stamp() {
    return { sample: Boolean(this.src.sample), day: this.day, open: this.open, asof: this.now(), jobs: this.jobs };
  }

  // ---------- pulse ----------
  async pulse() {
    this.need();
    const [n, b, vix] = await Promise.all([this.index('NIFTY').catch(() => null), this.index('BANKNIFTY').catch(() => null), this.vix().catch(() => null)]);
    const stocks = this.stockRows(), sectors = this.sectors(stocks);
    const up = stocks.filter(s => s.chg > 0).length, down = stocks.filter(s => s.chg < 0).length;
    const inflow = sectors.reduce((s, x) => s + x.in, 0), outflow = sectors.reduce((s, x) => s + x.out, 0);
    const parts = [
      { key: 'Breadth', w: 35, v: up + down ? (up - down) / (up + down) : null },
      { key: 'Money flow', w: 30, v: inflow + outflow ? (inflow - outflow) / (inflow + outflow) : null },
      { key: 'Nifty signal', w: 20, v: n?.flow ? n.score / Math.max(1, n.flow.n) : null },
      { key: 'Volatility', w: 15, v: vix ? clamp((17 - vix.ltp) / 7 - vix.chgPct / 25, -1, 1) : null },
    ];
    const have = parts.filter(p => p.v !== null), w = have.reduce((s, p) => s + p.w, 0);
    const score = w ? Math.round(50 + (50 * have.reduce((s, p) => s + p.w * p.v, 0)) / w) : null;
    const label = score === null ? 'No reading' : score < 28 ? 'Risk-off' : score < 43 ? 'Cautious' : score < 57 ? 'Neutral' : score < 72 ? 'Constructive' : 'Risk-on';
    return {
      ...this.stamp(), nifty: n, bank: b, vix, stocks, sectors,
      mood: { score, label, parts: parts.map(p => ({ ...p, v: round(p.v) })) },
      breadth: { up, down, flat: stocks.length - up - down, n: stocks.length }, flow: { in: Math.round(inflow), out: Math.round(outflow), net: Math.round(inflow - outflow) },
    };
  }

  /** Small charts for the order-flow cards: today's 3-minute bars, zones and volume profile. */
  cards(symbols) {
    const out = {};
    for (const sym of symbols.slice(0, 30)) {
      const bars = this.src.sample ? M.aggregate(this.src.minutes(this.src.byKey.get(`NSE:${sym}`) || { sym: '' }, this.day), 3) : this.liveBars(sym, 3);
      if (!bars || bars.length < 8) continue;
      const ltp = bars[bars.length - 1][4], t = tapeFlowStats(bars);
      const ob = this.blocks(bars, 3, ltp, t?.vwap);
      const p = M.profile(bars, 26);
      out[sym] = { bars: bars.map(b => b.slice(0, 5).map(x => round(x))), zones: ob.list.slice(0, 5), bull: ob.bull, bear: ob.bear, vwap: t?.vwap ?? null, profile: p };
    }
    return out;
  }

  // ---------- charts ----------
  async chart(symRaw, tf, future = false) {
    this.need();
    let it = await this.inst(symRaw);
    if (future) {
      const f = it.fo?.fut?.[0];
      if (!f) throw httpError(404, `${it.sym} has no listed future`);
      it = { ...it, name: `${it.name} future`, key: f.key, token: f.token, index: false };
    }
    const c = TF[tf] || TF['5m'], frame = TF[tf] ? tf : '5m';
    const [bars, daily, q] = await Promise.all([this.bars(it.token, frame, { max: 25000 }), this.dailyOf(it), this.quotes([it.key])]);
    if (!bars.length) throw httpError(404, `Zerodha returned no candles for ${it.sym}`);
    const ltp = q[it.key]?.ltp ?? bars[bars.length - 1][4];
    const { before } = this.split(daily), prev = before[before.length - 1]?.[4] ?? null;
    const session = frame === '1d' ? bars.slice(-60) : bars.filter(b => istDay(b[0]) === this.day);
    const p = M.profile(session.length > 3 ? session : bars.slice(-75), 56, it.index);
    return { ...this.stamp(), sym: it.sym, name: it.name, index: it.index, sector: it.sector || 'Index', tf: frame, min: c.min, ltp, prev, chg: prev ? round((ltp / prev - 1) * 100) : null, bars, blocks: this.blocks(bars.slice(-400), c.min, ltp).list, profile: p };
  }

  async liquidity(symRaw, tf) {
    const [ch, op] = await Promise.all([this.chart(symRaw, tf), this.chain(symRaw).catch(() => null)]);
    if (op && !op.oiDone) this.oiFlow(op.sym, op.expiry).catch(() => {});
    const it = await this.inst(ch.sym);
    const fut = await this.futures(it).catch(() => null);
    const p = ch.profile, near = (a, b) => a && b && Math.abs(a / b - 1) < 0.006;
    const score = (wall, ty) => {
      if (!op || !wall) return null;
      const row = op.rows.find(r => r.k === wall), all = op.rows.map(r => r[ty]?.oi || 0), tot = all.reduce((s, x) => s + x, 0);
      const parts = [
        ['Size of the wall', 40 * clamp((row[ty].oi / (tot || 1)) * 8, 0, 1), 40],
        ['Added today', row[ty].doi === null ? null : 20 * clamp(0.5 + row[ty].doi / Math.max(1, row[ty].oi) * 2, 0, 1), 20],
        ['Heavy volume near it', p && (near(wall, p.poc) || near(wall, p.val) || near(wall, p.vah)) ? 20 : 0, 20],
        ['Order block near it', ch.blocks.some(b => b.bull === (ty === 'pe') && wall >= b.bot * 0.996 && wall <= b.top * 1.004) ? 20 : 0, 20],
      ];
      return { k: wall, oi: row[ty].oi, doi: row[ty].doi, score: Math.round((100 * parts.reduce((s, x) => s + (x[1] || 0), 0)) / parts.reduce((s, x) => s + (x[1] === null ? 0 : x[2]), 0)), parts: parts.map(([n, v, max]) => [n, v === null ? null : Math.round(v), max]) };
    };
    return { ...ch, fut, sup: score(op?.putWall, 'pe'), res: score(op?.callWall, 'ce'), opt: op && { expiry: op.expiry, range: op.range, maxPain: op.maxPain, pcr: op.pcr, walls: op.rows.map(r => [r.k, r.pe?.oi || 0, r.ce?.oi || 0]) } };
  }

  async radar(symRaw) {
    const [c15, op] = await Promise.all([this.chart(symRaw, '15m'), this.chain(symRaw).catch(() => null)]);
    const it = await this.inst(c15.sym);
    const [fut, daily] = await Promise.all([this.futures(it).catch(() => null), this.dailyOf(it)]);
    const bars = c15.bars, cl = bars.map(b => b[4]), ltp = c15.ltp, p = c15.profile;
    const session = bars.filter(b => istDay(b[0]) === this.day), vol = session.reduce((s, b) => s + b[5], 0);
    const vwap = vol ? session.reduce((s, b) => s + ((b[2] + b[3] + b[4]) / 3) * b[5], 0) / vol : mean(session.map(b => (b[2] + b[3] + b[4]) / 3));
    const r = M.rsi(cl), e20 = M.ema(cl, 20), e50 = M.ema(cl, 50), a = M.atr(daily), div = M.rsiDivergence(bars);
    const atrs = daily.slice(-250).map((_, i, x) => (i > 15 ? M.atr(x.slice(i - 15, i + 1)) / x[i][4] : null)).filter(Boolean);
    const sig = [];
    const add = (name, max, v, why) => sig.push({ name, max, v: v === null ? null : round(clamp(v, -max, max), 1), why });
    const bu = { 'LONG BUILD-UP': 2, 'SHORT COVERING': 1, 'LONG UNWINDING': -1, 'SHORT BUILD-UP': -2 };
    add('Futures OI build-up', 2, fut?.buildup ? bu[fut.buildup] : null, fut?.buildup ? `${fut.buildup.toLowerCase()}, OI ${fut.doi > 0 ? '+' : ''}${fut.doi}%` : 'No futures reading yet');
    add('Option chain', 2, op?.pcr ? (op.pcr - 1) * 3 : null, op?.pcr ? `Put-call ratio ${op.pcr}` : 'No option prices');
    add(p?.kind === 'TIME' ? 'Time at price' : 'Volume profile', 1.5, p ? (ltp > p.vah ? 1.5 : ltp < p.val ? -1.5 : ltp > p.poc ? 0.5 : -0.5) : null, p ? `Price is ${ltp > p.vah ? 'above' : ltp < p.val ? 'below' : 'inside'} the day's value area` : '');
    add('RSI divergence', 1.5, div * 1.5, div ? `${div > 0 ? 'Bullish' : 'Bearish'} divergence on 15-minute candles` : 'No divergence on 15-minute candles');
    add('Price action', 2, e50 ? (ltp > e20 ? 0.7 : -0.7) + (e20 > e50 ? 0.7 : -0.7) + (cl[cl.length - 1] > cl[Math.max(0, cl.length - 26)] ? 0.6 : -0.6) : null, e50 ? `Price ${ltp > e20 ? 'above' : 'below'} the 20 EMA, which is ${e20 > e50 ? 'above' : 'below'} the 50` : 'Not enough candles');
    add('VWAP', 1.5, vwap ? ((ltp / vwap - 1) * 100) / 0.4 : null, vwap ? `${it.index ? 'Average price' : 'VWAP'} ${round(vwap)}` : '');
    const have = sig.filter(s => s.v !== null), max = have.reduce((s, x) => s + x.max, 0), sum = have.reduce((s, x) => s + x.v, 0);
    const score = max ? round((10 * sum) / max, 1) : 0, sgn = Math.sign(score);
    const axis = i => (sig[i].v === null ? 50 : Math.round(50 + (50 * sig[i].v) / sig[i].max));
    const sup = [op?.putWall, p?.val, ...c15.blocks.filter(b => b.bull).map(b => b.top)].filter(x => x && x < ltp), res = [op?.callWall, p?.vah, ...c15.blocks.filter(b => !b.bull).map(b => b.bot)].filter(x => x && x > ltp);
    const s1 = sup.length ? Math.max(...sup) : null, r1 = res.length ? Math.min(...res) : null;
    const room = s1 && r1 ? Math.round((100 * (r1 - ltp)) / (r1 - s1)) : 50;
    const calm = a && atrs.length > 40 ? Math.round(100 - M.percentile(atrs, a / ltp)) : 50;
    return {
      ...this.stamp(), sym: it.sym, name: it.name, index: it.index, ltp, chg: c15.chg, score, label: score > 2 ? 'Bullish' : score < -2 ? 'Bearish' : 'Neutral',
      conviction: Math.round(have.length ? (100 * have.filter(x => sgn && Math.sign(x.v) === sgn).length) / have.length : 0), signals: sig,
      axes: [['OI build-up', axis(0)], ['Options', axis(1)], ['VWAP', axis(5)], ['Profile', axis(2)], ['RSI', Math.round(r ?? 50)], ['Price action', axis(4)], ['Calm', calm], ['Room up', room]],
      atr: round(a), atrPct: a ? round((a / ltp) * 100) : null, rsi: r, range: op ? { ...op.range, expiry: op.expiry } : a ? { lo: round(ltp - a * 2.2), hi: round(ltp + a * 2.2), conviction: null, expiry: null } : null,
      levels: { support: s1 && round(s1), resistance: r1 && round(r1), poc: p?.poc, vwap: round(vwap), putWall: op?.putWall, callWall: op?.callWall }, bars: bars.slice(-120), fut,
    };
  }

  // ---------- boards ----------
  wait(job) {
    const j = this.jobs[job];
    return { loading: j.total === 0 || j.done < j.total, done: j.done, total: j.total };
  }

  strength(span = '3M') {
    this.need();
    const n = { '1M': 21, '3M': 63, '6M': 126 }[span] || 63;
    const nifty = this.closes('NIFTY'), rows = [];
    for (const s of this.stockRows()) {
      const c = this.closes(s.sym, s.ltp);
      if (c.length < n + 2 || nifty.length < n + 2) continue;
      const x = k => c[c.length - 1] / c[c.length - 1 - k] - nifty[nifty.length - 1] / nifty[nifty.length - 1 - k];
      const vol = (M.realisedVol(c, Math.min(63, c.length - 1)) || 25) / 100 / Math.sqrt(252);
      // Return beyond Nifty over the window and its last third, in units of the stock's own noise.
      const score = 0.6 * (x(n) / (vol * Math.sqrt(n))) + 0.4 * (x(Math.round(n / 3)) / (vol * Math.sqrt(n / 3)));
      rows.push({ sym: s.sym, name: s.name, sector: s.sector, ltp: s.ltp, chg: s.chg, score: round(score), excess: round(x(n) * 100, 1), state: score > 0.5 ? 'Bullish' : score < -0.5 ? 'Bearish' : 'Choppy' });
    }
    rows.sort((a, b) => b.score - a.score);
    const by = {};
    for (const r of rows) (by[r.sector] = by[r.sector] || []).push(r);
    const sectors = Object.entries(by).map(([sector, l]) => ({ sector, n: l.length, score: round(mean(l.map(r => r.score))), chg: round(mean(l.map(r => r.chg || 0))) })).sort((a, b) => b.score - a.score);
    return { ...this.stamp(), span, rows, sectors, wait: this.wait('daily') };
  }

  /** At-the-money IV of every F&O name, near and next expiry (three quote calls for the lot). */
  async ivAll() {
    this.need();
    return this.cached(`ivall|${this.day}`, this.ttl(90000, 1800000), async () => {
      const m = await this.master(), spotOf = new Map(this.stockRows().map(r => [r.sym, r.ltp])), idx = await this.quotes(Object.values(INDICES).map(x => x.key));
      for (const x of Object.values(INDICES)) if (idx[x.key]) spotOf.set(x.sym, idx[x.key].ltp);
      const want = [];
      for (const [sym, spot] of spotOf) {
        const o = m[sym]?.opt;
        if (!o) continue;
        const monthly = Object.keys(o).filter((e, i, a) => Date.parse(`${e}T15:30:00+05:30`) > this.now() && (!INDICES[sym] || !a[i + 1] || a[i + 1].slice(0, 7) !== e.slice(0, 7))).slice(0, 2);
        monthly.forEach((e, i) => {
          const k = Object.keys(o[e]).map(Number).filter(x => o[e][x].ce && o[e][x].pe).reduce((b, x) => (b === null || Math.abs(x - spot) < Math.abs(b - spot) ? x : b), null);
          if (k !== null) want.push({ sym, spot, i, e, k, ce: o[e][k].ce.key, pe: o[e][k].pe.key });
        });
      }
      const q = await this.quotes(want.flatMap(w => [w.ce, w.pe]), 60000);
      const out = {};
      for (const w of want) {
        const c = q[w.ce], p = q[w.pe];
        const r = (out[w.sym] = out[w.sym] || { sym: w.sym, spot: w.spot, lot: m[w.sym].lot });
        if (!c || !p) continue;
        const T = Math.max(0.0003, (Date.parse(`${w.e}T15:30:00+05:30`) - this.now()) / (365 * DAY)), px = x => (x.bid && x.ask && x.ask / x.bid < 1.25 ? (x.bid + x.ask) / 2 : x.ltp);
        const f = w.k + px(c) - px(p), iv = mean([M.impliedVol(true, f, w.k, T, px(c)), M.impliedVol(false, f, w.k, T, px(p))].filter(Boolean));
        r[w.i ? 'iv2' : 'iv1'] = iv && iv < 2.5 ? round(iv * 100, 1) : null;
        r[w.i ? 'exp2' : 'exp1'] = w.e;
        if (!w.i) Object.assign(r, { straddle: round(px(c) + px(p)), vol: c.vol + p.vol, oi: c.oi + p.oi });
      }
      return out;
    });
  }

  /** Kite has no past IV, so one reading per session is kept from the day the app first runs. */
  async recordIv() {
    if (this.src.sample || this.open || this.ivHist[this.day] || !this.liveStocks().length) return;
    const all = await this.ivAll(), row = {};
    for (const r of Object.values(all)) if (r.iv1) row[r.sym] = r.iv1;
    if (Object.keys(row).length < 50) return;
    this.ivHist[this.day] = row;
    this._write('iv-history.json', this.ivHist);
  }

  async iv() {
    const all = await this.ivAll(), days = Object.keys(this.ivHist).sort().filter(d => d < this.day).slice(-250), rows = [];
    const chg = new Map(this.stockRows().map(r => [r.sym, r]));
    for (const r of Object.values(all)) {
      if (!r.iv1) continue;
      const rv = M.realisedVol(this.closes(r.sym, r.spot), 20), past = days.map(d => this.ivHist[d][r.sym]).filter(Boolean);
      const lo = Math.min(...past, r.iv1), hi = Math.max(...past, r.iv1);
      rows.push({ ...r, name: INDICES[r.sym]?.name || chg.get(r.sym)?.name, rv: round(rv, 1), ratio: rv ? round(r.iv1 / rv) : null, rank: past.length >= 20 && hi > lo ? Math.round((100 * (r.iv1 - lo)) / (hi - lo)) : null, dIv: past.length ? round(r.iv1 - past[past.length - 1], 1) : null });
    }
    return { ...this.stamp(), rows, ivDays: days.length, wait: this.wait('daily') };
  }

  async calm() {
    const all = await this.ivAll().catch(() => ({})), nifty = new Map(this.daily('NIFTY').map(b => [istDay(b[0]), b[4]])), rows = [];
    for (const s of this.stockRows()) {
      const d = this.daily(s.sym);
      if (d.length < 90) continue;
      const c = this.closes(s.sym, s.ltp), rv = M.realisedVol(c, 60), be = M.beta(new Map(d.map(b => [istDay(b[0]), b[4]])), nifty);
      const win = c.slice(-80), held = [];
      for (let i = 0; i + 20 < win.length; i++) held.push(win.slice(i + 1, i + 21).every(x => Math.abs(x / win[i] - 1) < 0.07));
      const o = all[s.sym] || {};
      rows.push({ sym: s.sym, name: s.name, sector: s.sector, ltp: s.ltp, chg: s.chg, rv: round(rv, 1), held: Math.round((100 * held.filter(Boolean).length) / held.length), beta: round(be), iv: o.iv1 ?? null, ratio: o.iv1 && rv ? round(o.iv1 / rv) : null, expiry: o.exp1 ?? null, straddle: o.straddle ?? null, lot: o.lot ?? null });
    }
    const rank = (f, x) => 100 - M.percentile(rows.map(f), x);
    for (const r of rows) r.calm = Math.round(0.5 * rank(x => x.rv, r.rv) + 0.3 * r.held + 0.2 * rank(x => Math.abs(x.beta ?? 1), Math.abs(r.beta ?? 1)));
    rows.sort((a, b) => b.calm - a.calm);
    return { ...this.stamp(), rows, wait: this.wait('daily') };
  }

  rsiBoard() {
    this.need();
    this.rsiAt = this.now();
    this.tick();
    const rows = [], info = new Map(this.stockRows().map(r => [r.sym, r]));
    for (const sym of [...Object.keys(INDICES), ...info.keys()]) {
      const past = this.closes5.by.get(sym);
      if (!past?.length) continue;
      const since = past[past.length - 1][0];
      const fresh = this.src.sample || INDICES[sym] ? [] : this.liveBars(sym, 5).filter(b => b[0] > since).map(b => [b[0], b[4]]);
      const five = [...past, ...fresh].map(([t, c]) => [t, c, c, c, c, 0]);
      const last = five[five.length - 1], r = info.get(sym), px = r?.ltp ?? last[4], d = this.daily(sym), day = istDay(last[0]);
      const dc = [...d.filter(b => istDay(b[0]) < day).map(b => b[4]), px], cl = m => M.aggregate(five, m).map(b => b[4]);
      const prev = dc[dc.length - 2];
      rows.push({ sym, name: r?.name || INDICES[sym]?.name, sector: r?.sector || 'Index', ltp: px, chg: r?.chg ?? (prev ? round((px / prev - 1) * 100) : null), r5: M.rsi(cl(5)), r15: M.rsi(cl(15)), r60: M.rsi(cl(60)), rd: dc.length > 30 ? M.rsi(dc) : null });
    }
    return { ...this.stamp(), rows, wait: this.wait('intraday') };
  }

  async basis(series = 'near') {
    this.need();
    return this.cached(`basis|${series}`, this.ttl(20000, 300000), async () => {
      const m = await this.master(), rows = this.stockRows(), i = series === 'next' ? 1 : 0;
      const names = [...Object.values(INDICES).map(x => ({ sym: x.sym, name: x.name, key: x.key })), ...rows.map(r => ({ ...r, key: `NSE:${r.sym}` }))].filter(x => m[x.sym]?.fut[i]);
      const q = await this.quotes(names.flatMap(x => [x.key, m[x.sym].fut[0].key, m[x.sym].fut[i].key]), 15000);
      const out = [];
      for (const x of names) {
        const f = m[x.sym].fut[i], s = q[x.key], y = q[f.key];
        if (!s || !y) continue;
        const days = Math.max(0.25, (Date.parse(`${f.expiry}T15:30:00+05:30`) - this.now()) / DAY), pct = (y.ltp / s.ltp - 1) * 100, fair = (6.5 * days) / 365;
        out.push({ sym: x.sym, name: x.name, spot: s.ltp, fut: y.ltp, basis: round(y.ltp - s.ltp), pct: round(pct, 3), ann: round((pct * 365) / days, 1), carry: round(pct - fair, 2), oi: y.oi, doi: x.doi ?? null, buildup: x.buildup ?? null, vol: y.vol, days: round(days, 1), expiry: f.expiry });
      }
      return { ...this.stamp(), series, rows: out, expiry: out[0]?.expiry ?? null, fair: out[0] ? round((6.5 * out[0].days) / 365) : null };
    });
  }

  async symbols() {
    const rows = this.src.ready ? this.stockRows() : [];
    return { ...this.stamp(), ready: this.src.ready, indices: Object.values(INDICES).map(x => ({ sym: x.sym, name: x.name })), stocks: rows.map(r => ({ sym: r.sym, name: r.name, sector: r.sector })) };
  }
}

module.exports = { MarketDesk, TF };
