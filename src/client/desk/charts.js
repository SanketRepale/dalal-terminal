/* Charts: any F&O symbol, spot or future, with indicators, drawings and simple backtests. */
const TFS = [['3m', '3m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h'], ['1d', '1D']];
const STUDIES = [['zones', 'Order blocks'], ['profile', 'Volume profile'], ['vwap', 'VWAP'], ['ema20', 'EMA 20'], ['ema50', 'EMA 50'], ['ema200', 'EMA 200'], ['boll', 'Bollinger'], ['st', 'Supertrend'], ['vol', 'Volume'], ['rsi', 'RSI'], ['macd', 'MACD']];
/** Overlay lines and lower panes for the studies that are switched on. */
function studies(bars, on, tf) {
  const c = bars.map(b => b[4]), lines = [], panes = [];
  if (on.includes('vwap') && tf !== '1d') lines.push({ v: Ind.vwap(bars), c: COL.vwap, w: 1.6 });
  [['ema20', 20, COL.amber], ['ema50', 50, COL.ink2], ['ema200', 200, COL.ink3]].forEach(([k, n, col]) => on.includes(k) && lines.push({ v: Ind.ema(c, n), c: col }));
  if (on.includes('boll')) { const b = Ind.boll(c); lines.push({ v: b.u, c: COL.ink3, dash: [4, 3] }, { v: b.l, c: COL.ink3, dash: [4, 3] }); }
  if (on.includes('st')) { const s = Ind.supertrend(bars); lines.push({ v: s.line.map((x, i) => (s.side[i] > 0 ? x : null)), c: COL.up, w: 2 }, { v: s.line.map((x, i) => (s.side[i] < 0 ? x : null)), c: COL.dn, w: 2 }); }
  if (on.includes('vol') && bars.some(b => b[5] > 0)) panes.push({ name: 'Volume', lo: 0, series: [{ v: bars.map(b => b[5]), bars: true, dir: bars.map(b => b[4] >= b[1]) }] });
  if (on.includes('rsi')) panes.push({ name: 'RSI 14', lo: 0, hi: 100, guides: [30, 70], series: [{ v: Ind.rsi(c), c: COL.vwap }] });
  if (on.includes('macd')) { const m = Ind.macd(c); panes.push({ name: 'MACD 12, 26, 9', series: [{ v: m.m.map((x, i) => (x === null || m.s[i] === null || m.s[i] === undefined ? null : x - m.s[i])), bars: true }, { v: m.m, c: COL.vwap }, { v: m.s, c: COL.amber }] }); }
  return { lines, panes };
}
/** Signals act on the next bar's open. Returns closed trades, the equity curve and chart marks. */
function backtest(bars, kind, p, short, cost) {
  const c = bars.map(b => b[4]);
  let want;
  if (kind === 'ema') { const a = Ind.ema(c, p.a), b = Ind.ema(c, p.b); want = c.map((_, i) => (b[i] === null || a[i] === null ? 0 : a[i] > b[i] ? 1 : -1)); }
  else if (kind === 'rsi') { const r = Ind.rsi(c, 14); let s = 0; want = r.map(x => { if (x === null) return 0; if (x < p.a) s = 1; else if (x > p.b) s = -1; return s; }); }
  else want = Ind.supertrend(bars, p.a, p.b).side;
  const trades = [], marks = [], eq = [1];
  let pos = 0, px0 = 0, i0 = 0, cash = 1;
  const close = (i, price) => { const g = pos * (price / px0 - 1) - (2 * cost) / 100; cash *= 1 + g; trades.push({ side: pos, i0, i1: i, g: g * 100 }); pos = 0; };
  for (let i = 1; i < bars.length; i++) {
    const w = short ? want[i - 1] : Math.max(0, want[i - 1]), o = bars[i][1];
    if (w !== pos) { if (pos) close(i, o); if (w) { pos = w; px0 = o; i0 = i; } marks.push({ i, up: w > 0, c: w === 0 ? COL.ink3 : null }); }
    eq.push(cash * (pos ? 1 + pos * (bars[i][4] / px0 - 1) : 1));
  }
  if (pos) close(bars.length - 1, c[c.length - 1]);
  let peak = 1, dd = 0;
  for (const e of eq) { peak = Math.max(peak, e); dd = Math.min(dd, e / peak - 1); }
  const win = trades.filter(t => t.g > 0), loss = trades.filter(t => t.g <= 0), sum = l => l.reduce((s, t) => s + t.g, 0);
  return { trades, marks, eq, net: (cash - 1) * 100, dd: dd * 100, wr: trades.length ? (100 * win.length) / trades.length : null, pf: loss.length && sum(loss) ? sum(win) / -sum(loss) : null, hold: (c[c.length - 1] / bars[0][1] - 1) * 100 };
}
VIEWS.charts = {
  title: 'Charts', symbol: true, every: 15000,
  get tf() { return store.get('ctf', '15m'); },
  load() { this.s = symNow('NIFTY'); this.fut = q().get('fut') === '1'; return api(`chart/${encodeURIComponent(this.s)}?tf=${this.tf}${this.fut ? '&fut=1' : ''}`); },
  draw(d, first) {
    const el = $('#view');
    this.d = d;
    const id = `${d.sym}|${d.tf}|${this.fut}`, fresh = first || id !== this.id;
    if (first) {
      this.bt = null;
      el.innerHTML = `${picker(d.sym)}<div class="ch-bar"><div id="chH"></div>${seg('mkt', [['', 'Spot'], ['1', 'Future']], this.fut ? '1' : '')}${seg('ctf', TFS, d.tf)}</div>
      <div class="ch-tools"><div class="chips" id="chS">${STUDIES.map(([k, l]) => `<button type="button" data-k="${k}">${l}</button>`).join('')}</div><div class="chips" id="chD"><button type="button" data-t="t">Trend line</button><button type="button" data-t="s">Segment</button><button type="button" data-t="h">Level</button><button type="button" data-t="x">Clear drawings</button></div></div>
      <div class="big-c tall" id="chC"></div><p class="hov" id="chV"></p>
      <section class="card bt"><header><h2>Backtest</h2><p>Runs on the candles loaded above</p></header><form id="bt"><label>Rule<select name="k"><option value="ema">EMA crossover</option><option value="rsi">RSI reversal</option><option value="st">Supertrend</option></select></label><label><span id="bA">Fast EMA</span><input name="a" type="number" step="any" value="9"></label><label><span id="bB">Slow EMA</span><input name="b" type="number" step="any" value="21"></label><label>Cost per side, %<input name="c" type="number" step="0.01" min="0" value="0.03"></label><label class="ck"><input type="checkbox" name="s" checked> Take shorts too</label><button class="btn go">Run backtest</button></form><div id="btR"></div></section>`;
      this.chart = new Chart($('#chC'), { count: 150, onHover: b => ($('#chV').innerHTML = b ? ohlc(b) : 'Drag to move, scroll to zoom, double-click to reset.'), onDraw: x => { store.set(`dr.${this.d.sym}`, x); $$('#chD button').forEach(b => b.setAttribute('aria-pressed', 'false')); } });
      $('#chV').textContent = 'Drag to move, scroll to zoom, double-click to reset.';
      onSeg(el, 'ctf', v => { store.set('ctf', v); this.bt = null; load(); });
      onSeg(el, 'mkt', v => { setQ({ fut: v }); this.bt = null; load(); });
      $('#chS').onclick = e => { const k = e.target.dataset.k; if (!k) return; const on = this.on(); store.set('studies', on.includes(k) ? on.filter(x => x !== k) : [...on, k]); this.paint(); };
      $('#chD').onclick = e => { const t = e.target.dataset.t; if (!t) return; if (t === 'x') { this.chart.drawings = []; this.chart.o.onDraw([]); this.chart.draw(); return; } this.chart.tool = this.chart.tool === t ? null : t; $$('#chD button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === this.chart.tool)); };
      const f = $('#bt'), P = { ema: ['Fast EMA', 'Slow EMA', 9, 21], rsi: ['Buy below', 'Sell above', 30, 70], st: ['ATR length', 'Multiplier', 10, 3] };
      f.k.onchange = () => { const x = P[f.k.value]; $('#bA').textContent = x[0]; $('#bB').textContent = x[1]; f.a.value = x[2]; f.b.value = x[3]; };
      f.onsubmit = e => { e.preventDefault(); this.bt = { k: f.k.value, a: clamp(+f.a.value || 1, 1, 400), b: clamp(+f.b.value || 1, 0.5, 400), s: f.s.checked, c: Math.max(0, +f.c.value || 0) }; this.paint(); };
      S.clean.push(on(document, 'desk-theme', () => this.paint()));
    }
    this.id = id;
    $('#chH').innerHTML = `<h1>${esc(d.name)} <b>${px(d.ltp)}</b> <span class="${dir(d.chg)}">${sign(d.chg, 2, '%')}</span></h1>`;
    this.chart.drawings = store.get(`dr.${d.sym}`, []);
    this.paint(fresh);
  },
  on() { return store.get('studies', ['zones', 'profile', 'vwap', 'ema20', 'vol', 'rsi']); },
  paint(reset) {
    const d = this.d, on = this.on(), st = studies(d.bars, on, d.tf);
    $$('#chS button').forEach(b => b.setAttribute('aria-pressed', on.includes(b.dataset.k)));
    const t = this.bt && backtest(d.bars, this.bt.k, this.bt, this.bt.s, this.bt.c);
    this.chart.set({ bars: d.bars, zones: on.includes('zones') ? d.blocks : [], profile: on.includes('profile') ? d.profile : null, ltp: d.ltp, ...st, marks: t ? t.marks : [], reset });
    $('#btR').innerHTML = !t ? '' : `<dl class="stats">${stat('Net result', `<span class="${dir(t.net)}">${sign(t.net, 1, '%')}</span>`)}${stat('Buy and hold', `<span class="${dir(t.hold)}">${sign(t.hold, 1, '%')}</span>`)}${stat('Trades', t.trades.length)}${stat('Won', t.wr === null ? '–' : `${fmt(t.wr, 0)}%`)}${stat('Profit factor', fmt(t.pf))}${stat('Deepest fall', `${fmt(t.dd, 1)}%`)}</dl><div class="sp eq ${dir(t.net)}">${area(t.eq, 900, 130, { base: 1, id: 'eq' })}</div><p class="fine">${dm(d.bars[0][0])} to ${dm(d.bars[d.bars.length - 1][0])}, entries at the next candle's open, one position at a time${d.index ? '. An index cannot be traded directly, so a future or option would differ' : ''}. A past result does not predict the next one.</p>`;
  },
};
const on = (t, e, f) => { t.addEventListener(e, f); return () => t.removeEventListener(e, f); };
