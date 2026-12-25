/* Liquidity and Radar: where price may react, and which way the evidence leans. */
VIEWS.liquidity = {
  title: 'Liquidity', symbol: true, every: 20000,
  load() { return api(`liquidity/${encodeURIComponent(symNow('NIFTY'))}?tf=${store.get('ltf', '15m')}`); },
  draw(d, first) {
    const el = $('#view');
    this.d = d;
    if (first) {
      this.anchor = null;
      el.innerHTML = `${picker(d.sym)}<div class="ch-bar"><div id="lH"></div>${seg('ltf', TFS.slice(1), d.tf)}</div><div class="walls" id="lW"></div><div class="chips" id="lT">${[['walls', 'OI walls'], ['profile', 'Volume profile'], ['zones', 'Order blocks'], ['range', 'Max pain and range'], ['vwap', 'VWAP'], ['anchor', 'Anchor a VWAP']].map(([k, l]) => `<button type="button" data-k="${k}">${l}</button>`).join('')}</div><div class="big-c tall" id="lC"></div><p class="hov" id="lV"></p>`;
      this.chart = new Chart($('#lC'), { count: 140, onHover: b => ($('#lV').innerHTML = b ? ohlc(b) : this.hint()), onClick: p => { if (this.arm) { this.anchor = p.t; this.arm = false; this.paint(); } } });
      onSeg(el, 'ltf', v => { store.set('ltf', v); this.anchor = null; load(); });
      $('#lT').onclick = e => { const k = e.target.dataset.k; if (!k) return; if (k === 'anchor') { if (this.anchor) this.anchor = null; else this.arm = !this.arm; } else { const o = this.on(); store.set('liq', o.includes(k) ? o.filter(x => x !== k) : [...o, k]); } this.paint(); };
      S.clean.push(on(document, 'desk-theme', () => this.paint()));
    }
    const id = `${d.sym}|${d.tf}`, fresh = first || id !== this.id;
    this.id = id;
    const f = d.fut, w = (x, n, c) => `<article class="card ${c}"><header><h2>${n}</h2></header>${x ? `<p class="n">${px(x.k)} <small>${sign((x.k / d.ltp - 1) * 100, 2, '%')}</small></p><div class="sc"><i style="width:${x.score}%"></i></div><p class="cap">Strength ${x.score} of 100. ${big(x.oi)} open contracts${x.doi === null ? '' : `, ${x.doi >= 0 ? `${big(x.doi)} added` : `${big(-x.doi)} removed`} today`}.</p><ul class="pt">${x.parts.map(([a, v, m]) => `<li><span>${a}</span><b>${v === null ? 'Loading' : `${v} of ${m}`}</b></li>`).join('')}</ul>` : '<p class="none">No option wall on this side.</p>'}</article>`;
    $('#lH').innerHTML = `<h1>${esc(d.name)} <b>${px(d.ltp)}</b> <span class="${dir(d.chg)}">${sign(d.chg, 2, '%')}</span></h1>`;
    $('#lW').innerHTML = `${w(d.sup, 'Support', 'up')}${w(d.res, 'Resistance', 'dn')}<article class="card"><header><h2>Futures build-up</h2></header>${f ? `<p class="n">${title(f.buildup) || 'No clear build-up'}</p><dl class="kv"><div><dt>Price</dt><dd>${pct(f.chg)}</dd></div><div><dt>Open interest</dt><dd><span class="${dir(f.doi)}">${sign(f.doi, 1, '%')}</span></dd></div><div><dt>Max pain</dt><dd>${px(d.opt?.maxPain)}</dd></div><div><dt>Put-call ratio</dt><dd>${fmt(d.opt?.pcr)}</dd></div></dl>` : '<p class="none">No futures reading.</p>'}</article>`;
    this.paint(fresh);
  },
  on() { return store.get('liq', ['walls', 'profile', 'zones', 'range']); },
  hint() { return this.arm ? 'Click the candle the VWAP should start from.' : this.anchor ? `VWAP anchored at ${F_DT.format(this.anchor * 1000)}.` : 'Bars on the left are option open interest, bars on the right are volume at each price.'; },
  paint(reset) {
    const d = this.d, o = this.on(), lv = [];
    $$('#lT button').forEach(b => { const k = b.dataset.k; b.setAttribute('aria-pressed', k === 'anchor' ? Boolean(this.arm || this.anchor) : o.includes(k)); if (k === 'anchor') b.textContent = this.anchor ? 'Remove anchored VWAP' : this.arm ? 'Click a candle' : 'Anchor a VWAP'; });
    if (o.includes('walls')) { if (d.sup) lv.push({ p: d.sup.k, c: COL.up, t: 'Put wall' }); if (d.res) lv.push({ p: d.res.k, c: COL.dn, t: 'Call wall' }); }
    if (o.includes('range') && d.opt) lv.push({ p: d.opt.maxPain, c: COL.amber, t: 'Max pain' }, { p: d.opt.range.lo, c: COL.ink3, t: 'Range low', dash: [2, 4] }, { p: d.opt.range.hi, c: COL.ink3, t: 'Range high', dash: [2, 4] });
    const lines = [];
    if (o.includes('vwap') && d.tf !== '1d') lines.push({ v: Ind.vwap(d.bars), c: COL.vwap, w: 1.6 });
    if (this.anchor) lines.push({ v: Ind.vwap(d.bars, this.anchor), c: COL.amber, w: 2.2 });
    this.chart.set({ bars: d.bars, ltp: d.ltp, zones: o.includes('zones') ? d.blocks : [], profile: o.includes('profile') ? d.profile : null, walls: o.includes('walls') ? d.opt?.walls : null, levels: lv, lines, reset });
    $('#lV').textContent = this.hint();
  },
};
VIEWS.radar = {
  title: 'Radar', symbol: true, every: 20000,
  load() { return api(`radar/${encodeURIComponent(symNow('NIFTY'))}`); },
  draw(d, first) {
    const el = $('#view');
    if (first) {
      el.innerHTML = `${picker(d.sym)}<section class="rd"><div id="rG"></div><div><h1 id="rT"></h1><dl class="stats" id="rS"></dl><ul class="sig" id="rL"></ul></div></section><section class="card"><header><h2>Key levels</h2><p id="rK"></p></header>${seg('rtf', TFS.slice(2), store.get('rtf', '15m'))}<div class="big-c" id="rC"></div></section><p class="fine">The score adds up six readings of the last session. It describes what has happened and is not advice to trade.</p>`;
      this.chart = new Chart($('#rC'), { count: 120 });
      onSeg(el, 'rtf', v => { store.set('rtf', v); this.levels(true); });
    }
    this.d = d;
    $('#rG').innerHTML = radarSvg(d);
    $('#rT').textContent = `${d.name} reads ${d.label.toLowerCase()}. ${d.conviction}% of the signals point the same way.`;
    $('#rS').innerHTML = stat('Price', px(d.ltp), pct(d.chg)) + (d.range ? stat('Expected range', `${px(d.range.lo)} – ${px(d.range.hi)}`, d.range.expiry ? `By ${exp(d.range.expiry)}` : 'From daily ATR') : '') + stat('Daily ATR', px(d.atr), `${fmt(d.atrPct)}% of price`) + stat('RSI, 15 min', fmt(d.rsi, 0));
    $('#rL').innerHTML = d.signals.map(s => `<li><b>${s.name}</b><i><u class="${dir(s.v)}" style="${(s.v ?? 0) >= 0 ? 'left:50%' : 'right:50%'};width:${(50 * Math.abs(s.v ?? 0)) / s.max}%"></u></i><span class="${dir(s.v)}">${s.v === null ? 'No data' : sign(s.v, 1)}</span><small>${esc(s.why)}</small></li>`).join('');
    const l = d.levels;
    $('#rK').textContent = `Nearest support ${px(l.support)}, nearest resistance ${px(l.resistance)}`;
    this.levels(first);
  },
  async levels(reset) {
    const d = this.d, tf = store.get('rtf', '15m'), l = d.levels, my = (this.k = (this.k || 0) + 1);
    let bars = d.bars, zones = [];
    if (tf !== '15m') { try { const r = await api(`chart/${encodeURIComponent(d.sym)}?tf=${tf}`); bars = r.bars; zones = r.blocks; } catch { return; } }
    if (my !== this.k || S.view !== 'radar') return;
    const seen = new Set(), lv = [[l.support, COL.up, 'Support'], [l.resistance, COL.dn, 'Resistance'], [l.putWall, COL.up, 'Put wall'], [l.callWall, COL.dn, 'Call wall'], [l.poc, COL.amber, 'Busiest price'], [l.vwap, COL.vwap, 'VWAP']].filter(x => x[0] && !seen.has(x[0]) && seen.add(x[0]));
    this.chart.set({ bars, zones, ltp: d.ltp, levels: lv.map(([p, c, t]) => ({ p, c, t })), reset });
  },
};
function radarSvg(d) {
  const n = d.axes.length, C = 180, R = 118, at = (i, r) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [C + r * Math.cos(a), C + r * Math.sin(a)]; }, poly = f => d.axes.map((a, i) => at(i, f(a[1])).map(x => x.toFixed(1)).join()).join(' ');
  return `<svg viewBox="0 0 360 360" class="radar ${dir(d.score)}" role="img" aria-label="Score ${sign(d.score, 1)} out of 10">${[0.25, 0.5, 0.75, 1].map(k => `<polygon points="${poly(() => R * k)}" class="${k === 0.5 ? 'mid' : 'web'}"/>`).join('')}${d.axes.map((a, i) => { const [x, y] = at(i, R), [tx, ty] = at(i, R + 22); return `<line x1="${C}" y1="${C}" x2="${x}" y2="${y}" class="web"/><text x="${tx}" y="${ty}" class="${Math.abs(tx - C) < 12 ? '' : tx > C ? 's' : 'e'}"><tspan>${a[0]}</tspan><tspan class="v" dx="5">${a[1]}</tspan></text>`; }).join('')}<polygon points="${poly(v => R * clamp(v, 4, 100) / 100)}" class="shape"/>${d.axes.map((a, i) => { const [x, y] = at(i, (R * clamp(a[1], 4, 100)) / 100); return `<circle cx="${x}" cy="${y}" r="3.5"/>`; }).join('')}<text x="${C}" y="${C + 6}" class="big">${sign(d.score, 1)}</text></svg>`;
}
