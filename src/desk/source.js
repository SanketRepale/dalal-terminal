'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseCsvLine } = require('../zerodha/mcp-client');

const INDICES = {
  NIFTY: { sym: 'NIFTY', name: 'Nifty 50', key: 'NSE:NIFTY 50', token: 256265 },
  BANKNIFTY: { sym: 'BANKNIFTY', name: 'Bank Nifty', key: 'NSE:NIFTY BANK', token: 260105 },
  SENSEX: { sym: 'SENSEX', name: 'Sensex', key: 'BSE:SENSEX', token: 265 },
  FINNIFTY: { sym: 'FINNIFTY', name: 'Fin Nifty', key: 'NSE:NIFTY FIN SERVICE', token: 257801 },
  MIDCPNIFTY: { sym: 'MIDCPNIFTY', name: 'Midcap Select', key: 'NSE:NIFTY MID SELECT', token: 288009 },
};
const VIX = { sym: 'INDIAVIX', name: 'India VIX', key: 'NSE:INDIA VIX', token: 264969 };

const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** One Kite quote as the desk uses it. */
function shapeQuote(q) {
  if (!q || typeof q !== 'object') return null;
  const ltp = num(q.last_price);
  if (!(ltp > 0)) return null;
  return {
    ltp,
    token: num(q.instrument_token),
    prev: num(q.ohlc?.close) || null,
    open: num(q.ohlc?.open),
    high: num(q.ohlc?.high),
    low: num(q.ohlc?.low),
    vol: num(q.volume) || 0,
    avg: num(q.average_price) || null,
    oi: num(q.oi) || 0,
    tbq: num(q.buy_quantity ?? q.total_buy_quantity) || 0,
    tsq: num(q.sell_quantity ?? q.total_sell_quantity) || 0,
    bid: num(q.depth?.buy?.[0]?.price) || null,
    ask: num(q.depth?.sell?.[0]?.price) || null,
    ts: Date.parse(q.last_trade_time || q.timestamp || '') || null,
  };
}

/** Parses Kite's NFO / BFO instrument dump into futures and options per underlying (`keep` nearest expiries). */
function parseMaster(text, exch, { only = null, keep = 5, today }) {
  const lines = String(text || '').split(/\r?\n/);
  const head = parseCsvLine(lines[0] || '').map(h => h.trim());
  const at = Object.fromEntries(head.map((h, i) => [h, i]));
  const out = {};
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const c = parseCsvLine(lines[i]);
    const name = String(c[at.name] || '').toUpperCase().trim();
    const type = c[at.instrument_type];
    const expiry = c[at.expiry];
    if (!name || (only && !only.has(name)) || !expiry || expiry < today || !['CE', 'PE', 'FUT'].includes(type)) continue;
    const u = (out[name] = out[name] || { fut: [], opt: {} });
    const leg = { key: `${exch}:${c[at.tradingsymbol]}`, token: Number(c[at.instrument_token]) };
    const lot = Number(c[at.lot_size]) || 1;
    if (type === 'FUT') u.fut.push({ ...leg, expiry, lot });
    else {
      const e = (u.opt[expiry] = u.opt[expiry] || {});
      const k = Number(c[at.strike]);
      (e[k] = e[k] || {})[type === 'CE' ? 'ce' : 'pe'] = leg;
      (u.lots = u.lots || {})[expiry] = lot; // the exchange can change it from one expiry to the next
    }
  }
  for (const u of Object.values(out)) {
    u.fut.sort((a, b) => a.expiry.localeCompare(b.expiry));
    u.fut = u.fut.slice(0, 3);
    u.opt = Object.fromEntries(Object.entries(u.opt).sort().slice(0, keep));
    u.lot = u.lots?.[Object.keys(u.opt)[0]] || u.fut[0]?.lot || 1;
  }
  return out;
}

/** Market data for the desk, from the app's own Zerodha connection. Read only. */
class KiteSource {
  constructor(service, dir) {
    this.service = service;
    this.dir = dir;
    this.sample = false;
  }

  get broker() {
    return this.service.zerodhaMcp;
  }

  get ready() {
    return this.service.marketProvider === 'zerodha_mcp' && this.broker.isConnected();
  }

  async quotes(keys) {
    const raw = await this.broker._fetchQuotesMap([...new Set(keys)]);
    const out = {};
    for (const [k, v] of Object.entries(raw || {})) {
      const q = shapeQuote(v);
      if (q) out[k] = q;
    }
    return out;
  }

  async candles(token, interval, from, to, oi, background = false) {
    const rows = await this.broker._fetchCandlesByTokenOrKey('', token, interval, `${from} 00:00:00`, `${to} 23:59:59`, background);
    return (rows || []).map(b => [Math.floor(b.ts / 1000), b.o, b.h, b.l, b.c, b.v || 0, b.oi || 0]);
  }

  token(sym) {
    return this.broker.getInstrumentToken(sym);
  }

  async master(today) {
    const file = path.join(this.dir, `contracts-${today}.json`);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      // not cached yet today
    }
    const get = async exch => {
      const res = await fetch(`https://api.kite.trade/instruments/${exch}`);
      if (!res.ok) throw new Error(`Zerodha's ${exch} contract list is unavailable (HTTP ${res.status})`);
      return res.text();
    };
    const nfo = parseMaster(await get('NFO'), 'NFO', { today });
    const bfo = parseMaster(await get('BFO'), 'BFO', { today, only: new Set(['SENSEX']) });
    const all = { ...nfo, ...bfo };
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(all));
    for (const f of fs.readdirSync(this.dir)) if (/^(master|contracts)-\d{4}-\d\d-\d\d\.json$/.test(f) && f !== path.basename(file)) fs.unlinkSync(path.join(this.dir, f));
    return all;
  }
}

module.exports = { INDICES, VIX, KiteSource, parseMaster, shapeQuote };
