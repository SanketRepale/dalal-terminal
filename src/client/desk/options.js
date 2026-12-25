/* Options: chain, walls, IV, expected range and a payoff builder. */
VIEWS.options = {
  title: 'Options', symbol: true, every: 15000,
  load() { return api(`options/${encodeURIComponent(symNow('NIFTY'))}?expiry=${q().get('expiry') || ''}`); },
  draw(d, first) {
    const el = $('#view');
    if (first || this.id !== `${d.sym}|${d.expiry}`) { this.legs = []; this.tab = this.tab || 'oi'; }
    this.id = `${d.sym}|${d.expiry}`;
    this.d = d;
    const bias = d.bias, where = d.putWall && d.callWall ? `The heaviest put writing is at ${px(d.putWall)} and the heaviest call writing at ${px(d.callWall)}.` : '';
    if (first) {
      el.innerHTML = `${picker(d.sym)}<section class="hero"><div class="h-t"><p class="ex"><label>Expiry <select id="opE"></select></label></p><h1 id="opT"></h1><dl class="stats" id="opS"></dl></div><div id="opG"></div></section>
      <section class="card"><header><h2>Expected range</h2><p id="opR"></p></header><div id="opRail"></div></section>
      <div class="tabs">${seg('otab', [['oi', 'Open interest'], ['doi', 'Added today'], ['smile', 'IV by strike'], ['chain', 'Full chain'], ['build', 'Payoff']], this.tab)}</div><section class="card" id="opV"></section>`;
      onSeg(el, 'otab', v => { this.tab = v; this.pane(); });
      $('#opE').onchange = e => { setQ({ expiry: e.target.value }); load(); };
    }
    $('#opE').innerHTML = d.expiries.map(e => `<option value="${e}" ${e === d.expiry ? 'selected' : ''}>${exp(e)}</option>`).join('');
    $('#opT').textContent = `${d.name} options lean ${bias.toLowerCase()}. ${where}`;
    $('#opS').innerHTML = stat('Price', px(d.spot)) + stat('ATM IV', `${fmt(d.iv, 1)}%`, `±${fmt(d.movePct)}% by expiry`) + stat('ATM straddle', fmt(d.straddle), `${px(d.atm)} strike`) + stat('Max pain', px(d.maxPain)) + stat('Lot size', fmt(d.lot, 0));
    $('#opG').innerHTML = gauge(d.pcr ?? 1, 0.4, 1.6, 'Put-call ratio', fmt(d.pcr));
    $('#opR').textContent = `Average of the straddle, one IV deviation and the walls. The three agree ${d.range.conviction}%.`;
    $('#opRail').innerHTML = rangeRail(d.spot, d.range, [[d.putWall, 'Put wall', 'up'], [d.callWall, 'Call wall', 'dn'], [d.maxPain, 'Max pain', 'mp'], [d.sigmaLo, 'IV range low', ''], [d.sigmaHi, 'IV range high', '']]);
    this.pane();
  },
  pane() {
    const d = this.d, v = $('#opV'), i0 = d.rows.findIndex(r => r.k === d.atm), near = d.rows.slice(Math.max(0, i0 - 14), i0 + 15);
    if (this.tab === 'oi' || this.tab === 'doi') {
      const f = this.tab, known = f === 'oi' || near.some(r => r.pe?.doi !== null && r.pe?.doi !== undefined);
      v.innerHTML = `<header><h2>${f === 'oi' ? 'Open interest by strike' : 'Open interest added or removed today'}</h2><p><i class="k up"></i>Puts <i class="k dn"></i>Calls</p></header>${known ? strikeBars(near, d, f) : '<div class="d-prog"><span>Loading today\'s changes from Zerodha</span><progress></progress></div>'}`;
    } else if (this.tab === 'smile') {
      const pt = near.map(r => [r.k, r.k < d.spot ? r.pe?.iv : r.ce?.iv]).filter(x => x[1]);
      v.innerHTML = `<header><h2>IV by strike</h2><p>From puts below the price and calls above it</p></header>${pt.length > 2 ? lineSvg(pt, d.spot, '%') : '<p class="none">Not enough option prices.</p>'}`;
    } else if (this.tab === 'chain') {
      const mx = Math.max(1, ...near.flatMap(r => [r.ce?.oi || 0, r.pe?.oi || 0])), c = (x, k, n = 0) => fmt(x?.[k], n);
      v.innerHTML = `<div class="t-wrap"><table class="chain"><thead><tr><th>Δ</th><th>IV</th><th>Added</th><th>Call OI</th><th>Call</th><th class="k">Strike</th><th>Put</th><th>Put OI</th><th>Added</th><th>IV</th><th>Δ</th></tr></thead><tbody>${near.map(r => `<tr class="${r.k === d.atm ? 'atm' : ''}"><td>${c(r.ce, 'delta', 2)}</td><td>${c(r.ce, 'iv', 1)}</td><td>${r.ce?.doi === null || !r.ce ? '–' : `<span class="${dir(r.ce.doi)}">${big(r.ce.doi)}</span>`}</td><td class="b dn" style="--w:${(100 * (r.ce?.oi || 0)) / mx}%">${big(r.ce?.oi)}</td><td>${c(r.ce, 'ltp', 2)}</td><th class="k">${fmt(r.k, r.k % 1 ? 1 : 0)}</th><td>${c(r.pe, 'ltp', 2)}</td><td class="b up" style="--w:${(100 * (r.pe?.oi || 0)) / mx}%">${big(r.pe?.oi)}</td><td>${r.pe?.doi === null || !r.pe ? '–' : `<span class="${dir(r.pe.doi)}">${big(r.pe.doi)}</span>`}</td><td>${c(r.pe, 'iv', 1)}</td><td>${c(r.pe, 'delta', 2)}</td></tr>`).join('')}</tbody></table></div>`;
    } else this.builder(v);
  },
  builder(v) {
    if (v.contains(document.activeElement) && document.activeElement.matches('select,input')) return; // keep an open control alive across refreshes
    const d = this.d, i0 = d.rows.findIndex(r => r.k === d.atm), at = n => d.rows[clamp(i0 + n, 0, d.rows.length - 1)].k, w = Math.max(1, Math.round((d.sigmaHi - d.spot) / Math.max(0.01, (d.rows[i0 + 1]?.k ?? d.atm * 1.01) - d.atm)));
    const PRE = { 'Buy straddle': [[1, 'ce', 0], [1, 'pe', 0]], 'Sell strangle': [[-1, 'ce', w], [-1, 'pe', -w]], 'Bull call spread': [[1, 'ce', 0], [-1, 'ce', w]], 'Bear put spread': [[1, 'pe', 0], [-1, 'pe', -w]], 'Iron condor': [[-1, 'ce', w], [1, 'ce', w * 2], [-1, 'pe', -w], [1, 'pe', -w * 2]] };
    if (!this.legs.length) this.legs = PRE['Iron condor'].map(([s, t, n]) => ({ s, t, k: at(n), n: 1 }));
    const L = this.legs.map(l => ({ ...l, p: d.rows.find(r => r.k === l.k)?.[l.t]?.mid ?? null, g: d.rows.find(r => r.k === l.k)?.[l.t] })), ok = L.every(l => l.p !== null);
    const pay = x => L.reduce((s, l) => s + l.s * l.n * (Math.max(0, l.t === 'ce' ? x - l.k : l.k - x) - l.p), 0) * d.lot;
    const span = Math.max(d.sigmaHi - d.spot, ...L.map(l => Math.abs(l.k - d.spot))) * 1.6, xs = Array.from({ length: 161 }, (_, i) => d.spot - span + (2 * span * i) / 160), ks = [0, ...L.map(l => l.k)], up = L.filter(l => l.t === 'ce').reduce((s, l) => s + l.s * l.n, 0);
    const ex = ok ? ks.map(pay) : [0], mxv = up > 0 ? Infinity : Math.max(...ex), mnv = up < 0 ? -Infinity : Math.min(...ex), net = L.reduce((s, l) => s - l.s * l.n * (l.p || 0), 0) * d.lot, be = [];
    if (ok) for (let i = 1; i < xs.length; i++) { const a = pay(xs[i - 1]), b = pay(xs[i]); if (a * b < 0) be.push(xs[i - 1] + ((xs[i] - xs[i - 1]) * -a) / (b - a)); }
    const gr = k => L.reduce((s, l) => s + l.s * l.n * (l.g?.[k] || 0), 0) * d.lot, rs = x => (x === Infinity ? 'No limit' : x === -Infinity ? 'No limit' : `₹${fmt(Math.abs(x), 0)}`);
    v.innerHTML = `<header><h2>Payoff at expiry</h2><p>For one lot of ${fmt(d.lot, 0)}, at current prices. It only calculates; it places no orders.</p></header><div class="chips">${Object.keys(PRE).map(k => `<button type="button" data-pre="${k}">${k}</button>`).join('')}</div>
    <div class="legs">${L.map((l, i) => `<div><select data-i="${i}" data-f="s" aria-label="Side"><option value="1" ${l.s > 0 ? 'selected' : ''}>Buy</option><option value="-1" ${l.s < 0 ? 'selected' : ''}>Sell</option></select><input type="number" min="1" max="50" value="${l.n}" data-i="${i}" data-f="n" aria-label="Lots"><select data-i="${i}" data-f="k" aria-label="Strike">${d.rows.map(r => `<option ${r.k === l.k ? 'selected' : ''}>${r.k}</option>`).join('')}</select><select data-i="${i}" data-f="t" aria-label="Type"><option value="ce" ${l.t === 'ce' ? 'selected' : ''}>Call</option><option value="pe" ${l.t === 'pe' ? 'selected' : ''}>Put</option></select><span>${fmt(l.p)}</span><button type="button" class="btn" data-del="${i}">Remove</button></div>`).join('')}<button type="button" class="btn" data-add>Add a leg</button></div>
    ${ok ? `<dl class="stats">${stat(net >= 0 ? 'You receive' : 'You pay', `₹${fmt(Math.abs(net), 0)}`)}${stat('Most you can make', rs(mxv), '', 'up')}${stat('Most you can lose', rs(mnv), '', 'dn')}${stat('Breakeven', be.map(px).join(' and ') || 'None in view')}${stat('Delta', fmt(gr('delta'), 1))}${stat('Theta a day', sign(gr('theta'), 0))}</dl>${payoffSvg(xs, xs.map(pay), d)}` : '<p class="none">One of these strikes has no price right now. Pick another.</p>'}<p class="fine">Before brokerage, taxes and margin. Selling options without a hedge can lose far more than the premium.</p>`;
    v.onclick = e => { const t = e.target.dataset; if (t.pre) this.legs = PRE[t.pre].map(([s, y, n]) => ({ s, t: y, k: at(n), n: 1 })); else if (t.del) { this.legs.splice(+t.del, 1); } else if (t.add !== undefined) this.legs.push({ s: 1, t: 'ce', k: d.atm, n: 1 }); else return; this.builder(v); };
    v.onchange = e => { const { i, f } = e.target.dataset; if (i === undefined) return; this.legs[i][f] = f === 't' ? e.target.value : f === 'n' ? clamp(Math.round(+e.target.value) || 1, 1, 50) : +e.target.value; e.target.blur(); this.builder(v); };
  },
};
/** Put and call bars per strike with the spot marked between strikes. */
function strikeBars(rows, d, f, W = 1000) {
  const every = W < 800 ? 4 : 2, H = 300, B = 26, m = Math.max(1, ...rows.flatMap(r => [Math.abs(r.pe?.[f] || 0), Math.abs(r.ce?.[f] || 0)])), neg = rows.some(r => (r.pe?.[f] || 0) < 0 || (r.ce?.[f] || 0) < 0), z = neg ? (H - B) * 0.6 : H - B, w = W / rows.length, s = Math.min(z - 22, neg ? (H - B) * 0.38 : z - 22);
  const X = p => { let i = rows.findIndex(r => r.k > p); if (i < 0) i = rows.length; const a = rows[i - 1]?.k ?? p, b = rows[i]?.k ?? p; return (i - 0.5 + (b > a ? (p - a) / (b - a) : 0)) * w; };
  const bar = (x, v, c, k) => { const h = Math.max(1, (Math.abs(v) / m) * s); return `<rect x="${x}" y="${v >= 0 ? z - h : z}" width="${w * 0.34}" height="${h}" rx="2" class="${c} ${k ? 'wall' : ''}"/>`; };
  return `<div class="sx"><svg viewBox="0 0 ${W} ${H}" class="sbars">${rows.map((r, i) => `<g data-tip-html="${esc(`<b>${fmt(r.k, 0)}</b><br>Puts ${big(r.pe?.[f])}<br>Calls ${big(r.ce?.[f])}`)}"><rect x="${i * w}" y="0" width="${w}" height="${H}" fill="transparent"/>${bar(i * w + w * 0.14, r.pe?.[f] || 0, 'up', r.k === d.putWall)}${bar(i * w + w * 0.52, r.ce?.[f] || 0, 'dn', r.k === d.callWall)}${i % every === rows.findIndex(x => x.k === d.atm) % every ? `<text x="${clamp((i + 0.5) * w, 20, W - 20)}" y="${H - 8}">${fmt(r.k, 0)}</text>` : ''}</g>`).join('')}<line x1="0" x2="${W}" y1="${z}" y2="${z}" class="ax"/><line x1="${X(d.spot)}" x2="${X(d.spot)}" y1="14" y2="${H - B}" class="spot"/><text x="${clamp(X(d.spot), 40, W - 40)}" y="11" class="st">${px(d.spot)}</text></svg></div>`;
}
function lineSvg(pt, mark, unit) {
  const W = 1000, H = 300, xs = pt.map(p => p[0]), ys = pt.map(p => p[1]), x0 = xs[0], x1 = xs[xs.length - 1], lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo) * 0.12 || 1, X = x => 46 + ((W - 60) * (x - x0)) / (x1 - x0), Y = y => 16 + (H - 50) * (1 - (y - lo + pad) / (hi - lo + 2 * pad));
  return `<div class="sx"><svg viewBox="0 0 ${W} ${H}" class="lsvg">${[lo, (lo + hi) / 2, hi].map(y => `<line x1="46" x2="${W - 14}" y1="${Y(y)}" y2="${Y(y)}" class="gr"/><text x="40" y="${Y(y) + 4}" class="e">${fmt(y, 1)}${unit}</text>`).join('')}<line x1="${X(mark)}" x2="${X(mark)}" y1="10" y2="${H - 28}" class="spot"/><path d="${pt.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('')}"/>${pt.map((p, i) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="5" data-tip-html="${esc(`<b>${px(p[0])}</b><br>${fmt(p[1], 1)}${unit}`)}"/>${i % 4 === 2 ? `<text x="${X(p[0])}" y="${H - 8}">${fmt(p[0], 0)}</text>` : ''}`).join('')}</svg></div>`;
}
function payoffSvg(xs, ys, d) {
  const W = 1000, H = 300, lo = Math.min(...ys, 0), hi = Math.max(...ys, 0), pad = (hi - lo) * 0.1 || 1, X = x => ((x - xs[0]) / (xs[xs.length - 1] - xs[0])) * W, Y = y => 10 + (H - 40) * (1 - (y - lo + pad) / (hi - lo + 2 * pad)), p = ys.map((y, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)} ${Y(y).toFixed(1)}`).join(''), z = Y(0);
  return `<div class="sx"><svg viewBox="0 0 ${W} ${H}" class="pay"><defs><clipPath id="pu"><rect width="${W}" height="${z}"/></clipPath><clipPath id="pd"><rect y="${z}" width="${W}" height="${H}"/></clipPath></defs><rect x="${X(d.range.lo)}" width="${X(d.range.hi) - X(d.range.lo)}" y="0" height="${H - 24}" class="rg"/><path d="${p}L${W} ${z}L0 ${z}Z" class="up f" clip-path="url(#pu)"/><path d="${p}L${W} ${z}L0 ${z}Z" class="dn f" clip-path="url(#pd)"/><path d="${p}" class="up" clip-path="url(#pu)"/><path d="${p}" class="dn" clip-path="url(#pd)"/><line x1="0" x2="${W}" y1="${z}" y2="${z}" class="ax"/><line x1="${X(d.spot)}" x2="${X(d.spot)}" y1="0" y2="${H - 24}" class="spot"/>${[0.1, 0.3, 0.5, 0.7, 0.9].map(f => `<text x="${W * f}" y="${H - 7}">${fmt(xs[0] + f * (xs[xs.length - 1] - xs[0]), 0)}</text>`).join('')}</svg></div>`;
}
