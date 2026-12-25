'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const M = require('../src/desk/math');
const { MarketDesk } = require('../src/desk/desk');
const { DemoSource } = require('../src/desk/demo');
const { parseMaster, shapeQuote, KiteSource } = require('../src/desk/source');
const { mountDesk, VIEWS } = require('../src/desk/routes');
const { ZerodhaMcpClient } = require('../src/zerodha/mcp-client');
const { sessionDay } = require('../src/engine/live-path');

const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
const makeDesk = iso => {
  const now = () => Date.parse(iso);
  return new MarketDesk({ source: new DemoSource(sessionDay(now()), now), dir: tmp(), now });
};

const T = require('../src/desk/trader');

test('option maths: price, implied volatility and parity agree', () => {
  const [f, k, t, v] = [25000, 25200, 7 / 365, 0.14];
  const c = M.price76(true, f, k, t, v), p = M.price76(false, f, k, t, v);
  close(c - p, f - k, 0.01);
  close(M.impliedVol(true, f, k, t, c), v, 0.001);
  close(M.impliedVol(false, f, k, t, p), v, 0.001);
  assert.equal(M.maxPain([{ k: 90, ce: { oi: 0 }, pe: { oi: 5 } }, { k: 100, ce: { oi: 50 }, pe: { oi: 50 } }, { k: 110, ce: { oi: 5 }, pe: { oi: 0 } }]), 100);
});

test('RSI is 100 when price only rises and 5-minute bars add up to 15', () => {
  assert.equal(M.rsi(Array.from({ length: 40 }, (_, i) => 100 + i)), 100);
  const t = Date.parse('2026-12-23T03:45:00Z') / 1000;
  const bars = Array.from({ length: 6 }, (_, i) => [t + i * 300, 10 + i, 20 + i, 5 + i, 11 + i, 100]);
  assert.deepEqual(M.aggregate(bars, 15).map(b => [b[1], b[2], b[3], b[4], b[5]]), [[10, 22, 5, 13, 300], [13, 25, 8, 16, 300]]);
});

test('Kite contract list becomes futures and options per underlying', () => {
  const csv = `instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange
1,1,NIFTY26DECFUT,"NIFTY",0,2026-12-29,0,0.1,65,FUT,NFO-FUT,NFO
2,2,NIFTY26JANFUT,"NIFTY",0,2027-01-26,0,0.1,65,FUT,NFO-FUT,NFO
3,3,NIFTY26D2925000CE,"NIFTY",0,2026-12-29,25000,0.05,65,CE,NFO-OPT,NFO
4,4,NIFTY26D2925000PE,"NIFTY",0,2026-12-29,25000,0.05,65,PE,NFO-OPT,NFO
5,5,NIFTY26NOVFUT,"NIFTY",0,2026-11-24,0,0.1,65,FUT,NFO-FUT,NFO`;
  const m = parseMaster(csv, 'NFO', { today: '2026-12-25' });
  assert.deepEqual(m.NIFTY.fut.map(f => f.key), ['NFO:NIFTY26DECFUT', 'NFO:NIFTY26JANFUT']);
  assert.deepEqual(m.NIFTY.opt['2026-12-29'][25000], { ce: { key: 'NFO:NIFTY26D2925000CE', token: 3 }, pe: { key: 'NFO:NIFTY26D2925000PE', token: 4 } });
  assert.equal(m.NIFTY.lot, 65);
  const two = parseMaster(`${csv.split('\n')[0]}\n1,1,A,SENSEX,0,2026-12-31,82000,0.05,20,CE,BFO-OPT,BFO\n2,1,B,SENSEX,0,2027-01-07,82000,0.05,25,CE,BFO-OPT,BFO`, 'BFO', { today: '2026-12-25' }).SENSEX;
  assert.deepEqual([two.lot, two.lots['2027-01-07']], [20, 25], 'each expiry keeps its own lot size');
  assert.equal(shapeQuote({ last_price: 0 }), null);
  assert.equal(shapeQuote({ last_price: 12, ohlc: { close: 10 }, buy_quantity: 5 }).tbq, 5);
});

test('indices: all five have flow, zones, options and futures, open and closed', async () => {
  for (const iso of ['2026-12-23T06:10:00Z', '2026-12-25T06:00:00Z']) {
    const d = makeDesk(iso);
    await d.tick();
    const r = await d.indices();
    assert.deepEqual(r.missing, []);
    assert.equal(r.sample, true);
    for (const i of r.indices) {
      assert.ok(i.flow.checks.length >= 4, i.sym);
      assert.ok(i.fut.basis > 0 && i.fut.lot > 0);
      assert.ok(i.opt.range.lo < i.ltp && i.opt.range.hi > i.ltp);
      assert.ok(i.ob.list.every(z => z.top > z.bot));
    }
  }
});

test('boards cover every stock and OI history reaches the option chain', async () => {
  const d = makeDesk('2026-12-23T06:10:00Z');
  d.rsiAt = d.now();
  await d.tick();
  const n = d.src.syms.length;
  assert.equal((await d.pulse()).stocks.length, n);
  assert.equal((await d.calm()).rows.length, n);
  assert.equal(d.strength().rows.length, n);
  assert.equal(d.rsiBoard().rows.length, n + 5);
  assert.equal((await d.basis('next')).rows.length, n + 5);
  assert.equal((await d.chain('NIFTY')).oiDone, false);
  await d.oiFlow('NIFTY');
  for (const h of d.oiHist.values()) await h.job;
  const c = await d.chain('NIFTY'), o = await d.oiFlow('NIFTY');
  assert.equal(c.oiDone, true);
  assert.ok(c.rows.some(r => r.ce?.doi !== null && r.ce?.doi !== undefined));
  assert.ok(o.times.length > 10 && o.strikes.length === 21);
  await assert.rejects(d.chain('NOPE'), e => e.status === 404);
});

test('a disconnected Zerodha gives 409, never sample numbers', async () => {
  const src = new KiteSource({ marketProvider: 'zerodha_mcp', zerodhaMcp: { isConnected: () => false } }, tmp());
  const d = new MarketDesk({ source: src, dir: tmp() });
  await assert.rejects(d.pulse(), e => e.status === 409);
});

test('day trader: signal, exit, size and charges follow the skill', () => {
  const day = '2026-12-23', t0 = Date.parse(`${day}T09:15:00+05:30`) / 1000, bar = (k, h, l, c) => [t0 + k * 300, c, h, l, c, 1000];
  const bars = [bar(0, 101, 99, 100), bar(1, 102, 100, 101), bar(2, 101, 100, 101), bar(3, 103, 101, 102), bar(4, 104, 101, 103)];
  const at = (n, x = {}) => T.entrySignal(bars, { day, today: day, nowSec: t0 + n, rules: T.RULES, ...x });
  assert.equal(at(600).status, 'forming');
  assert.equal(at(1499).status, 'waiting', 'an unfinished candle never triggers, nor does a close at the high');
  const s = at(1500);
  assert.deepEqual([s.status, s.trigger.at, s.trigger.price], ['triggered', '09:40', 103]);
  assert.equal(T.entrySignal(bars.filter((_, i) => i !== 1), { day, today: day, nowSec: t0 + 1500, rules: T.RULES }).status, 'no-data');
  const p = T.exitPlan(103, 'or-mid', 2, { range: s.range });
  assert.deepEqual([p.stop, p.target, p.rr], [100.5, 108, 2]);
  assert.match(T.exitPlan(100, 'price:101', 2, {}).error, /not below/);
  const z = T.sizeTrade(p, T.RULES);
  assert.equal(z.qty, 383);
  assert.ok(z.maxLoss <= 1000 && z.maxLoss + p.risk > 1000 - 1);
  assert.equal(T.charges(10, 1000, 1010), 10.69);
  assert.equal(T.sizeTrade({ ...p, entry: 300000, stop: 299000, target: 302000, risk: 1000 }, T.RULES).qty, 0);
});

test('day trader: limits are checked, and trades count toward the day', async () => {
  assert.throws(() => T.cleanRules({ budget: -1 }), /budget/);
  assert.throws(() => T.cleanRules({ no_entries_before: '15:10' }), /order/);
  assert.equal(T.cleanRules({}).confirmed, false);
  const d = makeDesk('2026-12-23T06:10:00Z');
  const b = await d.trader.board();
  assert.match(b.indices.warning, /lost money/);
  assert.equal(b.rules.confirmed, false);
  assert.equal(d.trader.setRules({ budget: 50000 }).confirmed, true);
  let p;
  for (const r of b.orb) { p = await d.trader.plan(r.sym); if (p.plan && !p.preview && p.size.qty) break; }
  await d.trader.take({ sym: p.sym });
  assert.equal(d.trader.taken.length, 1);
  assert.equal((await d.trader.plan(p.sym)).checks.find(c => c.name === 'Not repeated or blocked').ok, false);
  d.trader.untake(d.trader.taken[0].id);
  assert.equal(d.trader.taken.length, 0);
  await assert.rejects(d.trader.plan('NIFTY'), /shares/);
  assert.deepEqual(T.parseRss('<item><title><![CDATA[A &amp; B]]></title><link>javascript:x</link><pubDate>24-Dec-2026 18:30:00</pubDate></item>')[0], { title: 'A & B', text: '', link: null, t: Date.parse('2026-12-24T13:00:00Z') });
});

test('pages, bundles and errors are served', async () => {
  const app = express(), d = makeDesk('2026-12-23T06:10:00Z');
  mountDesk(app, () => d);
  const srv = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    for (const v of VIEWS) assert.equal((await fetch(`${base}/app/${v}`)).status, 200);
    const js = await (await fetch(`${base}/static/desk/desk.js`)).text();
    assert.doesNotThrow(() => new Function(js));
    for (const v of VIEWS) assert.ok(new RegExp(`VIEWS(\\.${v}|\\['${v}'\\]) =`).test(js), v);
    assert.equal((await fetch(`${base}/api/desk/chart/%3Cscript%3E`)).status, 400);
    assert.equal((await (await fetch(`${base}/api/desk/chart/NIFTY?fut=1`)).json()).name, 'Nifty 50 future');
  } finally {
    srv.close();
  }
});

test('quote calls to Kite are spaced, whoever makes them', async () => {
  const c = Object.assign(Object.create(ZerodhaMcpClient.prototype), { mcpUrl: 'https://mcp.kite.trade/mcp' }), t = Date.now();
  await Promise.all([c._turn('quote', 120), c._turn('quote', 120), c._turn('quote', 120)]);
  assert.ok(Date.now() - t >= 235);
});

test('every index has an option chain, and one without data says so', async () => {
  const d = makeDesk('2026-12-25T06:00:00Z');
  const r = await d.chains();
  assert.deepEqual(r.chains.map(c => c.sym), ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY']);
  for (const c of r.chains) assert.ok(c.rows.length > 10 && c.rows.some(x => x.ce?.oi), c.sym);
  assert.equal((await d.ribbon()).indices.length, 5);
  const real = d.chain.bind(d);
  d.chain = s => (s === 'FINNIFTY' ? Promise.reject(new Error('FINNIFTY has no listed options')) : real(s));
  assert.match((await d.chains()).chains[3].error, /no listed options/);
});

test('pages share quote requests, and history is kept between sessions', async () => {
  let clock = Date.parse('2026-12-22T11:00:00Z');
  const now = () => clock, dir = tmp(), src = new DemoSource('2026-12-22', now), n = { quotes: 0, candles: 0 };
  const quotes = src.quotes.bind(src), candles = src.candles.bind(src);
  src.quotes = k => (n.quotes++, quotes(k));
  src.candles = (...a) => (n.candles++, candles(...a));
  const d = new MarketDesk({ source: src, dir, now });
  await d.indices();
  assert.ok(n.quotes <= 4, `five indices with their chains took ${n.quotes} quote requests`);
  const before = n.quotes;
  await Promise.all([d.pulse(), d.index('NIFTY'), d.chain('NIFTY')]);
  assert.ok(n.quotes - before <= 1);
  await d.loadDaily();
  const all = n.candles;
  assert.ok(all > 220);
  assert.equal(d.daily('RELIANCE').length > 200, true);
  clock = Date.parse('2026-12-23T06:00:00Z'); // the next session is running: yesterday's bars are complete
  await d.loadDaily();
  assert.equal(n.candles, all);

  // Restarted while the terminal is still back-filling and only two stocks are listed yet.
  let busy = true;
  const again = new MarketDesk({ source: src, dir, now, busy: () => busy });
  again.universe = () => ['RELIANCE', 'TCS'];
  again._read = () => ({ id: d.dailyBars.day, full: d.dailyBars.full, by: Object.fromEntries(d.dailyBars.by) }); // sample data is never written to disk
  await again.tick();
  assert.equal(n.candles, all, 'saved history needs no download');
  assert.ok(again.daily('RELIANCE').length > 200);
  delete again.universe;
  busy = false;
  await again.loadDaily();
  assert.equal(n.candles, all, 'stocks listed later were kept too');
});

test('a rate limit slows every request down and pages go first', async () => {
  const c = Object.assign(Object.create(ZerodhaMcpClient.prototype), { mcpUrl: 'https://mcp.kite.trade/mcp', transport: { callTool: async () => { throw Object.assign(new Error('x'), { status: 429 }); } } }), order = [];
  await Promise.all([c._turn('candles', 60, true).then(() => order.push('first')), c._turn('candles', 60, true).then(() => order.push('background')), c._turn('candles', 60).then(() => order.push('page'))]);
  assert.deepEqual(order, ['first', 'page', 'background']);
  await assert.rejects(c._callTool(['market'], {}), { status: 429 });
  assert.ok(c._lanes.budget < 14);
  await assert.rejects(c._callTool(['market'], {}), /try again at \d\d:\d\d:\d\d/);
});
