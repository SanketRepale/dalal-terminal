'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '../client/desk');
const VIEWS = ['indices', 'pulse', 'charts', 'strength', 'options', 'oi-flow', 'liquidity', 'radar', 'calm', 'screeners', 'trader'];
const bundle = ext => {
  const order = ext === 'js' ? ['core.js', 'chart.js'] : [];
  const rest = fs.readdirSync(DIR).filter(f => f.endsWith(`.${ext}`) && !order.includes(f) && f !== 'boot.js').sort();
  return [...order, ...rest, ...(ext === 'js' ? ['boot.js'] : [])].map(f => fs.readFileSync(path.join(DIR, f), 'utf8')).join('\n');
};

/** Pages and read-only JSON for the market desk. */
function mountDesk(app, getDesk) {
  const route = (method, url, fn) =>
    app[method](url, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        res.json(await fn(getDesk(), req));
      } catch (err) {
        const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 502;
        res.status(status).json({ error: err.message || 'The desk could not load this' });
      }
    });
  const get = (url, fn) => route('get', url, fn);
  // JSON only, so another site cannot post here without the browser asking first
  const post = (url, fn) => route('post', url, (d, r) => {
    if (!r.is('application/json')) throw Object.assign(new Error('Send JSON'), { status: 415 });
    return fn(d, r);
  });
  get('/api/desk/trader', d => d.trader.board());
  get('/api/desk/trader/plan/:sym', (d, r) => d.trader.plan(r.params.sym, r.query));
  get('/api/desk/trader/odds/:sym', (d, r) => d.trader.odds(r.params.sym, r.query));
  get('/api/desk/trader/news/:sym', (d, r) => d.trader.news(r.params.sym));
  post('/api/desk/trader/rules', (d, r) => d.trader.setRules(r.body));
  post('/api/desk/trader/taken', (d, r) => d.trader.take(r.body));
  post('/api/desk/trader/untake', (d, r) => d.trader.untake(String(r.body?.id || '')));
  get('/api/desk/symbols', d => d.symbols());
  get('/api/desk/pulse', d => d.pulse());
  get('/api/desk/cards', (d, r) => d.cards(String(r.query.s || '').toUpperCase().split(',').filter(Boolean)));
  get('/api/desk/indices', d => d.indices());
  get('/api/desk/ribbon', d => d.ribbon());
  get('/api/desk/chains', d => d.chains());
  get('/api/desk/chart/:sym', (d, r) => d.chart(r.params.sym, String(r.query.tf || '5m'), r.query.fut === '1'));
  get('/api/desk/options/:sym', async (d, r) => {
    const c = await d.chain(r.params.sym, String(r.query.expiry || ''));
    if (!c.oiDone) d.oiFlow(c.sym, c.expiry).catch(() => {}); // loads the day's OI changes for next time
    return { ...d.stamp(), ...c };
  });
  get('/api/desk/oi-flow/:sym', async (d, r) => ({ ...d.stamp(), ...(await d.oiFlow(r.params.sym, String(r.query.expiry || ''))) }));
  get('/api/desk/liquidity/:sym', (d, r) => d.liquidity(r.params.sym, String(r.query.tf || '15m')));
  get('/api/desk/radar/:sym', (d, r) => d.radar(r.params.sym));
  get('/api/desk/strength', (d, r) => d.strength(String(r.query.span || '3M')));
  get('/api/desk/calm', d => d.calm());
  get('/api/desk/rsi', d => d.rsiBoard());
  get('/api/desk/iv', d => d.iv());
  get('/api/desk/basis', (d, r) => d.basis(String(r.query.series || 'near')));

  app.get('/static/desk/desk.js', (_q, res) => res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }).send(bundle('js')));
  app.get('/static/desk/desk.css', (_q, res) => res.set({ 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' }).send(bundle('css')));
  app.get(VIEWS.map(v => `/app/${v}`), (_q, res) => res.sendFile(path.join(__dirname, '../server/public/desk.html')));
}

module.exports = { mountDesk, VIEWS };
