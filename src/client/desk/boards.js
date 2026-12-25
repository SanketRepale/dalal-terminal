/* Boards over every F&O stock: Strength, Calm Zone and Screeners. */
/** Scatter plot. pts: {x, y, r, c, sym, tip}. */
function scatter(pts, { xl, yl, xf = v => fmt(v, 0), yf = v => fmt(v, 0), gx = [], gy = [], names = 14, xr, yr } = {}) {
  if (!pts.length) return '<p class="none">Nothing to plot yet.</p>';
  const W = 1000, H = 440, qtl = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.round(p * (s.length - 1))]; }, rng = (v, r) => { if (r) return r; const a = qtl(v, 0.01), b = qtl(v, 0.99), p = (b - a) * 0.07 || 1; return [a - p, b + p]; };
  const [x0, x1] = rng(pts.map(p => p.x), xr), [y0, y1] = rng(pts.map(p => p.y), yr), X = v => 58 + (W - 74) * clamp((v - x0) / (x1 - x0), 0, 1), Y = v => 14 + (H - 62) * (1 - clamp((v - y0) / (y1 - y0), 0, 1)), tk = (a, b) => { const r = (b - a) / 6, m = 10 ** Math.floor(Math.log10(r)), s = [1, 2, 5, 10].map(k => k * m).find(k => k >= r), o = []; for (let v = Math.ceil(a / s) * s; v <= b; v += s) o.push(v); return o; };
  const used = [], lab = [...pts].sort((a, b) => (b.w ?? 0) - (a.w ?? 0)).filter(p => { const x = X(p.x), y = Y(p.y); if (used.length >= names || used.some(u => Math.abs(u[0] - x) < 88 && Math.abs(u[1] - y) < 16)) return false; used.push([x, y]); return true; });
  return `<div class="sx"><svg viewBox="0 0 ${W} ${H}" class="scat">${tk(y0, y1).map(v => `<line x1="58" x2="${W - 16}" y1="${Y(v)}" y2="${Y(v)}" class="gr"/><text x="50" y="${Y(v) + 4}" class="e">${yf(v)}</text>`).join('')}${tk(x0, x1).map(v => `<text x="${X(v)}" y="${H - 26}">${xf(v)}</text>`).join('')}${gx.map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="14" y2="${H - 48}" class="gd"/>`).join('')}${gy.map(v => `<line x1="58" x2="${W - 16}" y1="${Y(v)}" y2="${Y(v)}" class="gd"/>`).join('')}<text x="${W / 2}" y="${H - 6}" class="al">${xl}</text><text transform="translate(13 ${H / 2 - 20}) rotate(-90)" class="al">${yl}</text>${pts.map(p => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="${(p.r || 5).toFixed(1)}" class="${p.c || ''}" data-sym="${esc(p.sym)}" data-tip-html="${esc(p.tip)}"/>`).join('')}${lab.map(p => { const x = X(p.x), r = x > W - 120; return `<text x="${x + (r ? -1 : 1) * ((p.r || 5) + 4)}" y="${Y(p.y) + 4}" class="nm ${r ? 'e' : 's'}">${esc(p.sym)}</text>`; }).join('')}</svg></div>`;
}
const symCell = (v, r) => sym(v, r.name && r.name !== v ? r.name : '');
VIEWS.strength = {
  title: 'Strength', every: 60000,
  load() { return api(`strength?span=${store.get('span', '3M')}`); },
  draw(d, first) {
    const el = $('#view');
    if (first) {
      el.innerHTML = `<section class="hero"><div class="h-t"><h1 id="sT"></h1><dl class="stats" id="sS"></dl></div>${seg('span', [['1M', '1 month'], ['3M', '3 months'], ['6M', '6 months']], d.span)}</section><div id="sP"></div><section class="card"><header><h2>Every stock, weakest to strongest</h2><p>Return beyond Nifty, scaled by each stock's own movement</p></header><div id="sB"></div></section><div class="two-c"><section class="card"><header><h2>Strongest</h2></header><ol class="rk" id="sU"></ol></section><section class="card"><header><h2>Weakest</h2></header><ol class="rk" id="sD"></ol></section></div><section class="card"><header><h2>Sector strength</h2></header><ul class="bars c" id="sX"></ul></section><section class="card"><header><h2>All stocks</h2></header><div id="sA"></div></section>`;
      onSeg(el, 'span', v => { store.set('span', v); load(); });
    }
    const n = s => d.rows.filter(r => r.state === s).length, top = d.sectors[0], low = d.sectors[d.sectors.length - 1];
    $('#sP').innerHTML = waitBar(d.wait, 'price history');
    $('#sT').textContent = d.rows.length ? `${n('Bullish') > n('Bearish') ? 'More stocks are beating Nifty than trailing it' : 'More stocks are trailing Nifty than beating it'}. ${top.sector} leads and ${low.sector} lags.` : 'Strength appears once the price history has loaded.';
    $('#sS').innerHTML = stat('Bullish', n('Bullish'), '', 'up') + stat('Choppy', n('Choppy')) + stat('Bearish', n('Bearish'), '', 'dn');
    $('#sB').innerHTML = swarm(d.rows);
    const m = Math.max(0.1, ...d.rows.map(r => Math.abs(r.score))), row = r => `<li>${sym(r.sym)}<i class="${dir(r.score)}" style="--w:${(100 * Math.abs(r.score)) / m}%"></i><span>${sign(r.excess, 1, '%')}</span><small>${esc(r.sector)}</small></li>`;
    $('#sU').innerHTML = d.rows.slice(0, 10).map(row).join('');
    $('#sD').innerHTML = d.rows.slice(-10).reverse().map(row).join('');
    const sm = Math.max(0.1, ...d.sectors.map(s => Math.abs(s.score)));
    $('#sX').innerHTML = d.sectors.map(s => `<li><span>${esc(s.sector)}</span><i class="${dir(s.score)}" style="--w:${(100 * Math.abs(s.score)) / sm}%"></i><b>${sign(s.score)}</b></li>`).join('');
    table($('#sA'), d.rows, [['sym', 'Stock', symCell, false], ['sector', 'Sector', esc, false], ['ltp', 'Price', px], ['chg', 'Today', pct], ['excess', 'Beyond Nifty', v => `<span class="${dir(v)}">${sign(v, 1, '%')}</span>`], ['score', 'Strength', v => sign(v)], ['state', 'State', esc, false]], { sort: 'score', limit: 25, empty: 'History is still loading.' });
  },
};
function swarm(rows) {
  if (!rows.length) return '<p class="none">History is still loading.</p>';
  const W = 1000, H = 250, r = 6.5, m = Math.max(1, Math.min(4, ...[Math.max(...rows.map(x => Math.abs(x.score)))])), X = v => W / 2 + (W / 2 - 24) * clamp(v / m, -1, 1), put = [];
  for (const s of [...rows].sort((a, b) => a.score - b.score)) { const x = X(s.score); let y = 0; for (let k = 0; k < 60; k++) { y = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 4; if (!put.some(p => (p.x - x) ** 2 + (p.y - y) ** 2 < (2 * r + 0.6) ** 2)) break; } put.push({ x, y: clamp(y, -100, 100), s }); }
  const ends = new Set([...rows.slice(0, 2), ...rows.slice(-2)].map(x => x.sym));
  return `<div class="sx"><svg viewBox="0 0 ${W} ${H}" class="scat"><line x1="${W / 2}" x2="${W / 2}" y1="6" y2="${H - 26}" class="gd"/><text x="${W / 2}" y="${H - 6}">Same as Nifty</text><text x="10" y="${H - 6}" class="s">Weaker</text><text x="${W - 10}" y="${H - 6}" class="e">Stronger</text>${put.map(({ x, y, s }) => `<circle cx="${x.toFixed(1)}" cy="${(112 + y).toFixed(1)}" r="${r}" class="${s.state === 'Bullish' ? 'up' : s.state === 'Bearish' ? 'dn' : ''}" data-sym="${esc(s.sym)}" data-tip-html="${esc(`<b>${s.sym}</b> ${sign(s.score)}<br>${sign(s.excess, 1, '%')} beyond Nifty<br>${s.sector}`)}"/>`).join('')}${put.filter(p => ends.has(p.s.sym)).map(({ x, y, s }, i) => `<text x="${clamp(x, 40, W - 40)}" y="${112 + y - 12 - (i % 2) * 14}" class="nm">${esc(s.sym)}</text>`).join('')}</svg></div>`;
}
VIEWS.calm = {
  title: 'Calm Zone', every: 60000, load: () => api('calm'),
  draw(d, first) {
    const el = $('#view');
    if (first) el.innerHTML = `<section class="hero"><div class="h-t"><h1 id="cT"></h1><p class="lead">Calm stocks moved little, stayed inside a ±7% band and follow Nifty loosely. Kite does not provide results dates, so check those before selling options.</p></div></section><div id="cP"></div><section class="card"><header><h2>Strangle finder</h2><p>Left is quieter, higher is richer option prices. Circle size is ATM premium for one lot.</p></header><div id="cS"></div></section><section class="card"><header><h2>Calmest first</h2></header><div class="filters"><input type="search" id="cQ" placeholder="Search stocks" aria-label="Search stocks"><label class="ck"><input type="checkbox" id="cR"> Only where options price in more than the stock has moved</label></div><div id="cA"></div></section>`;
    $('#cP').innerHTML = waitBar(d.wait, 'price history');
    $('#cT').textContent = d.rows.length ? `${d.rows.slice(0, 3).map(r => r.sym).join(', ')} are the calmest F&O stocks right now.` : 'Calm Zone appears once the price history has loaded.';
    const l = d.rows.filter(r => r.iv && r.rv), pm = r => (r.straddle || 0) * (r.lot || 0), mx = Math.max(1, ...l.map(pm));
    $('#cS').innerHTML = scatter(l.map(r => ({ x: r.rv, y: r.iv, r: 4 + 9 * Math.sqrt(pm(r) / mx), c: r.ratio > 1.1 ? 'up' : r.ratio < 0.9 ? 'dn' : '', sym: r.sym, w: r.calm, tip: `<b>${r.sym}</b> calm score ${r.calm}<br>Moved ${r.rv}% a year, options price ${r.iv}%<br>ATM premium ₹${fmt(pm(r), 0)} a lot<br>Stayed in ±7% ${r.held}% of the time` })), { xl: 'Actual movement over 60 days, % a year', yl: 'ATM implied volatility, %' });
    const paint = () => { const t = $('#cQ').value.trim().toUpperCase(); table($('#cA'), d.rows.filter(r => (!t || r.sym.includes(t) || r.name.toUpperCase().includes(t)) && (!$('#cR').checked || r.ratio > 1)), [['sym', 'Stock', symCell, false], ['calm', 'Calm score', v => `<b>${v}</b>`], ['ltp', 'Price', px], ['rv', 'Moved, % a year', v => fmt(v, 1)], ['held', 'Stayed in ±7%', v => `${v}%`], ['iv', 'ATM IV', v => (v ? `${fmt(v, 1)}%` : '–')], ['ratio', 'IV ÷ moved', v => fmt(v)], ['beta', 'Beta', v => fmt(v)], ['straddle', 'Straddle', v => fmt(v)], ['lot', 'Lot', v => fmt(v, 0)]], { sort: 'calm', limit: 30, empty: d.wait.loading ? 'History is still loading.' : 'No stock matches.' }); };
    $('#cQ').oninput = paint; $('#cR').onchange = paint;
    paint();
  },
};
VIEWS.screeners = {
  title: 'Screeners', every: 45000,
  get tab() { return q().get('view') || 'basis'; },
  load() { return api({ basis: `basis?series=${store.get('ser', 'near')}`, iv: 'iv', rsi: 'rsi' }[this.tab] || 'basis').then(d => ({ ...d, tab: this.tab })); },
  draw(d, first) {
    const el = $('#view');
    if (first) { el.innerHTML = `<div class="tabs">${seg('scr', [['basis', 'Futures basis'], ['iv', 'Implied volatility'], ['rsi', 'RSI, all timeframes']], d.tab)}</div><div id="scV"></div>`; onSeg(el, 'scr', v => { setQ({ view: v === 'basis' ? '' : v }); load(); }); }
    const v = $('#scV'), neu = v.dataset.t !== d.tab;
    v.dataset.t = d.tab;
    this[d.tab](v, d, neu);
  },
  basis(v, d, first) {
    if (first) {
      v.innerHTML = `<section class="hero"><div class="h-t"><h1 id="bT"></h1><dl class="stats" id="bS"></dl></div><div class="stk">${seg('ser', [['near', 'This month'], ['next', 'Next month']], store.get('ser', 'near'))}${seg('bm', [['pct', 'Against spot'], ['carry', 'Against 6.5% interest']], store.get('bm', 'pct'))}</div></section><section class="card"><header><h2>Premium and discount</h2><p>Circle size is futures open interest value</p></header><div id="bM"></div></section><section class="card"><header><h2>All futures</h2></header><div id="bX"></div></section>`;
      onSeg(v, 'ser', x => { store.set('ser', x); load(); });
      onSeg(v, 'bm', x => { store.set('bm', x); this.basis(v, this.b); });
    }
    this.b = d;
    const k = store.get('bm', 'pct'), r = d.rows, p = r.filter(x => x[k] > 0.05).length, n = r.filter(x => x[k] < -0.05).length, s = [...r].sort((a, b) => b[k] - a[k]);
    $('#bT').textContent = r.length ? `${s[0].sym} has the widest premium and ${s[s.length - 1].sym} the deepest discount for the ${exp(d.expiry)} expiry.` : 'No futures prices right now.';
    $('#bS').innerHTML = stat('Premium', p, '', 'up') + stat('Near level', r.length - p - n) + stat('Discount', n, '', 'dn') + stat('Normal premium', `${fmt(d.fair)}%`, 'Interest to expiry at 6.5% a year');
    const val = x => (x.oi * x.fut) / 1e7, mx = Math.max(1, ...r.map(val));
    $('#bM').innerHTML = scatter(r.filter(x => x.vol > 0).map(x => ({ x: Math.log10(Math.max(1, val(x))), y: x[k], r: 4 + 12 * Math.sqrt(val(x) / mx), c: x[k] > 0.05 ? 'up' : x[k] < -0.05 ? 'dn' : '', w: Math.abs(x[k]), sym: x.sym, tip: `<b>${esc(x.sym)}</b><br>Spot ${px(x.spot)}, future ${px(x.fut)}<br>${sign(x.pct, 2, '%')} against spot<br>${title(x.buildup) || ''}` })), { xl: 'Open interest value, ₹ crore', yl: k === 'pct' ? 'Future against spot, %' : 'Beyond interest cost, %', xf: v2 => fmt(10 ** v2, 0), yf: v2 => fmt(v2, 1), gy: [0] });
    table($('#bX'), r, [['sym', 'Symbol', symCell, false], ['spot', 'Spot', px], ['fut', 'Future', px], ['basis', 'Difference', v2 => sign(v2)], ['pct', 'Against spot', pct], ['carry', 'Against interest', pct], ['ann', 'A year', v2 => sign(v2, 1, '%')], ['oi', 'Open interest', big], ['doi', 'OI today', v2 => (v2 === null ? '–' : `<span class="${dir(v2)}">${sign(v2, 1, '%')}</span>`)], ['buildup', 'Build-up', v2 => title(v2) || '–', false]], { sort: 'pct', limit: 30 });
  },
  iv(v, d, first) {
    if (first) {
      v.innerHTML = `<section class="hero"><div class="h-t"><h1 id="iT"></h1><dl class="stats" id="iS"></dl></div><div class="stk">${seg('iy', [['ratio', 'Against actual movement'], ['rank', 'IV rank']], store.get('iy', 'ratio'))}<div class="th"><label>Cheap below <input type="number" id="iL" step="0.05" value="${store.get('iL', 0.9)}"></label><label>Expensive above <input type="number" id="iH" step="0.05" value="${store.get('iH', 1.3)}"></label></div></div></section><div id="iP"></div><section class="card"><header><h2>Volatility map</h2><p>Each circle is one underlying. Click it for the chart.</p></header><div id="iM"></div></section><section class="card"><header><h2>All underlyings</h2></header><div id="iX"></div></section>`;
      onSeg(v, 'iy', x => { store.set('iy', x); this.iv(v, this.i); });
      ['iL', 'iH'].forEach(k => ($(`#${k}`).onchange = e => { store.set(k, +e.target.value); this.iv(v, this.i); }));
    }
    this.i = d;
    const rk = store.get('iy', 'ratio') === 'rank', lo = store.get('iL', 0.9), hi = store.get('iH', 1.3), r = d.rows.filter(x => x.ratio), c = x => (x.ratio > hi ? 'dn' : x.ratio < lo ? 'up' : ''), by = [...d.rows].sort((a, b) => b.iv1 - a.iv1), pts = r.filter(x => !rk || x.rank !== null);
    $('#iP').innerHTML = waitBar(d.wait, 'price history');
    $('#iT').textContent = by.length ? `${by[0].sym} has the highest ATM IV at ${fmt(by[0].iv1, 0)}% and ${by[by.length - 1].sym} the lowest at ${fmt(by[by.length - 1].iv1, 0)}%.` : 'No option prices right now.';
    $('#iS').innerHTML = stat('Cheap', r.filter(x => c(x) === 'up').length, `IV under ${lo}× movement`) + stat('Fair', r.filter(x => !c(x)).length) + stat('Expensive', r.filter(x => c(x) === 'dn').length, `IV over ${hi}× movement`);
    $('#iM').innerHTML = rk && !pts.length ? `<p class="none">IV rank needs at least 20 sessions of history. Kite has no past IV, so the app saves one reading a day: ${d.ivDays} so far.</p>` : scatter(pts.map(x => ({ x: x.iv1, y: rk ? x.rank : x.ratio, r: 5.5, c: c(x), sym: x.sym, w: Math.abs(x.ratio - 1), tip: `<b>${esc(x.sym)}</b><br>ATM IV ${x.iv1}%, moved ${x.rv}%<br>Ratio ${x.ratio}${x.rank === null ? '' : `, rank ${x.rank}`}` })), { xl: 'ATM implied volatility, %', yl: rk ? 'IV rank' : 'IV ÷ actual 20-day movement', yf: x => fmt(x, rk ? 0 : 1), gy: rk ? [50] : [lo, hi] });
    table($('#iX'), d.rows, [['sym', 'Symbol', symCell, false], ['spot', 'Price', px], ['iv1', 'ATM IV', x => `<b>${fmt(x, 1)}%</b>`], ['dIv', 'Since last session', x => (x === null ? '–' : sign(x, 1))], ['iv2', 'Next expiry', x => (x ? `${fmt(x, 1)}%` : '–')], ['rv', 'Moved, 20 days', x => (x ? `${fmt(x, 1)}%` : '–')], ['ratio', 'IV ÷ moved', x => fmt(x)], ['rank', 'IV rank', x => (x === null ? '–' : x)], ['straddle', 'Straddle', x => fmt(x)], ['exp1', 'Expiry', exp]], { sort: 'iv1', limit: 30 });
  },
  rsi(v, d, first) {
    const T = [['r5', '5m'], ['r15', '15m'], ['r60', '1h'], ['rd', 'Daily']];
    if (first) {
      v.innerHTML = `<section class="hero"><div class="h-t"><h1 id="rsT"></h1><dl class="stats" id="rsS"></dl></div><div class="stk"><div class="th"><label>Oversold below <input type="number" id="rsL" min="5" max="50" value="${store.get('rsL', 30)}"></label><label>Overbought above <input type="number" id="rsH" min="50" max="95" value="${store.get('rsH', 65)}"></label></div>${seg('rsM', [['', 'Show all'], ['os', 'Oversold'], ['ob', 'Overbought']], '')}${seg('rsA', [['any', 'On any timeframe'], ['all', 'On all four']], 'any')}</div></section><div id="rsP"></div><section class="card"><div class="filters"><input type="search" id="rsQ" placeholder="Search symbols" aria-label="Search symbols"></div><div id="rsX" class="hm"></div></section>`;
      this.m = ''; this.a = 'any';
      const again = () => this.rsi(v, this.r);
      onSeg(v, 'rsM', x => { this.m = x; again(); }); onSeg(v, 'rsA', x => { this.a = x; again(); });
      $('#rsQ').oninput = again;
      ['rsL', 'rsH'].forEach(k => ($(`#${k}`).onchange = e => { store.set(k, +e.target.value); again(); }));
    }
    this.r = d;
    const lo = store.get('rsL', 30), hi = store.get('rsH', 65), t = $('#rsQ').value.trim().toUpperCase(), f = { os: x => x !== null && x < lo, ob: x => x !== null && x > hi }, cnt = (g, how) => d.rows.filter(r => T[how](([k]) => g(r[k]))).length;
    $('#rsP').innerHTML = waitBar(d.wait, '5-minute history');
    $('#rsT').textContent = d.rows.length ? `${cnt(f.os, 'every')} symbols are oversold and ${cnt(f.ob, 'every')} overbought on all four timeframes.` : 'RSI appears once the 5-minute history has loaded.';
    $('#rsS').innerHTML = stat('Oversold somewhere', cnt(f.os, 'some')) + stat('Overbought somewhere', cnt(f.ob, 'some')) + stat('Symbols', d.rows.length);
    const cell = x => (x === null || x === undefined ? '–' : `<span class="hc ${x < lo ? 'os' : x > hi ? 'ob' : ''}" style="${heat(x - 50, 35)}">${fmt(x, 0)}</span>`);
    table($('#rsX'), d.rows.filter(r => (!t || r.sym.includes(t)) && (!this.m || T[this.a === 'all' ? 'every' : 'some'](([k]) => f[this.m](r[k])))), [['sym', 'Symbol', symCell, false], ['ltp', 'Price', px], ['chg', 'Today', pct], ...T.map(([k, l]) => [k, l, cell])], { sort: 'r15', limit: 40, empty: d.wait.loading ? 'History is still loading.' : 'No symbol matches these limits.' });
  },
};
