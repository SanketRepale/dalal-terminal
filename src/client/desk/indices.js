/* Index F&O: the order-block terminal's funnel for the five indices, then one index in depth. */
VIEWS.indices = {
  title: 'Indices', symbol: true, every: 10000,
  load: () => api('indices'),
  draw(d, first) {
    const el = $('#view'), cur = d.indices.find(i => i.sym === symNow('NIFTY')) || d.indices[0];
    this.d = d;
    if (first) {
      el.innerHTML = `<section class="funnel"><canvas id="lanes" aria-hidden="true"></canvas><div class="tickets" id="tix"></div></section><p class="miss" id="ixMiss"></p>
      <section class="deep"><div class="deep-h"><div id="dpHead"></div>${seg('itf', [['3m', '3m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h'], ['1d', '1D']], store.get('itf', '5m'))}</div>
      <div class="deep-g"><div><div class="big-c" id="dpC"></div><p class="hov" id="dpHov"></p></div><aside id="dpSide"></aside></div></section>
      <section class="chn" id="ixO"></section>`;
      this.chart = new Chart($('#dpC'), { onHover: b => ($('#dpHov').innerHTML = b ? ohlc(b) : 'Drag to move, scroll to zoom, double-click to reset.') });
      $('#dpHov').textContent = 'Drag to move, scroll to zoom, double-click to reset.';
      onSeg(el, 'itf', v => { store.set('itf', v); this.deep(true); });
      const ro = new ResizeObserver(() => this.lanes());
      ro.observe($('.funnel'));
      const th = () => this.lanes();
      document.addEventListener('desk-theme', th);
      this.t0 = performance.now();
      let raf = 0;
      const loop = () => { if (!document.hidden) this.lanes(); raf = requestAnimationFrame(loop); };
      if (!calmMotion.matches) loop();
      S.clean.push(() => { ro.disconnect(); cancelAnimationFrame(raf); document.removeEventListener('desk-theme', th); });
    }
    const list = [...d.indices].sort((a, b) => b.chg - a.chg);
    this.list = list;
    $('#tix').innerHTML = list.map(i => this.ticket(i, i.sym === cur.sym)).join('');
    $('#ixMiss').textContent = [d.loading?.length ? `Still loading ${d.loading.join(', ')}.` : '', d.missing.length ? `No reading for ${d.missing.join(', ')} right now. The page keeps trying.` : ''].filter(Boolean).join(' ');
    this.cur = cur;
    this.lanes();
    this.deep(first);
    if (first) this.oAt = 0;
    this.options();
  },
  ticket(i, on) {
    const side = i.flow?.side, ob = side === 'BEAR' ? i.ob.bear || i.ob.bull : i.ob.bull || i.ob.bear;
    return `<button type="button" class="tix ${dir(i.chg)}" data-pick="${i.sym}" aria-pressed="${on}"><span class="t-n"><b>${esc(i.name)}</b><em class="${i.signal === 'Bullish' ? 'up' : i.signal === 'Bearish' ? 'dn' : ''}">${i.signal || 'No flow yet'}</em></span>
      <span class="t-p"><b>${px(i.ltp)}</b>${pct(i.chg)}</span>
      <span class="t-dots" title="Order-flow checks on the near-month future">${(i.flow?.checks || []).map(c => `<i class="${dir(c.dir)}"></i>`).join('')}</span>
      <span class="t-o">${ob ? `${ob.bull ? 'Buy' : 'Sell'} zone ${px(ob.bot)}–${px(ob.top)}<small>${ob.dist ? `${fmt(ob.dist)}% away` : 'price is inside'}</small>` : 'No zone close to price'}</span></button>`;
  },
  /** Open interest by strike for all five indices. */
  async options() {
    if (Date.now() - this.oAt < 15000) return;
    this.oAt = Date.now();
    const h = $('#ixO');
    if (!h.innerHTML) h.innerHTML = '<div class="d-prog"><span>Loading option chains</span><progress></progress></div>';
    let r;
    try { r = await api('chains'); } catch (e) { if (h.isConnected && !$('.card', h)) h.innerHTML = `<p class="none">Option chains did not load. ${esc(e.message)}</p>`; return; }
    if (!h.isConnected) return;
    h.innerHTML = `<h2>Option chains <small><i class="k up"></i>Puts <i class="k dn"></i>Calls</small></h2><div>${r.chains.map(c => `<article class="card"><header><h2><a href="/app/options?s=${c.sym}">${esc(c.name)}</a></h2><p>${c.error ? '' : `Open interest to ${exp(c.expiry)}`}</p></header>${c.error ? `<p class="none">${esc(c.error)}</p>` : `${strikeBars(c.rows, c, 'oi', 600)}<p class="cap">Put wall ${px(c.putWall)}, call wall ${px(c.callWall)}, put-call ratio ${fmt(c.pcr)}, max pain ${px(c.maxPain)}, ATM IV ${fmt(c.iv, 1)}%.</p>`}</article>`).join('')}</div>`;
  },
  /** Left of the tickets: each index's real session path in %, flowing into its ticket. */
  lanes() {
    const c = $('#lanes');
    if (!c || !this.list) return;
    const box = c.parentNode.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
    const g = c.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    const phone = innerWidth < 900, all = this.list.flatMap(i => i.path.map(p => p[1])), hi = Math.max(0.15, ...all), lo = Math.min(-0.15, ...all), top = 26, bot = H - 26;
    const Y = v => top + (bot - top) * (1 - (v - lo) / (hi - lo)), t0 = Math.min(...this.list.map(i => i.path[0]?.[0] ?? Infinity)), t1 = Math.max(...this.list.map(i => i.path[i.path.length - 1]?.[0] ?? 0));
    const L = 44, end = W * (phone ? 0.94 : 0.7), X = t => L + ((end - L) * (t - t0)) / Math.max(1, t1 - t0);
    g.font = '11px "JetBrains Mono", monospace'; g.textBaseline = 'middle';
    const st = [0.1, 0.2, 0.25, 0.5, 1, 2].find(s => (hi - lo) / s < 8) || 2;
    for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) { const z = Math.abs(v) < 1e-9; g.strokeStyle = z ? COL.ink3 : COL.grid; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(end, Y(v)); g.stroke(); g.fillStyle = COL.ink3; g.textAlign = 'right'; g.fillText(`${v > 0 ? '+' : ''}${v.toFixed(st < 0.2 ? 1 : st === 0.25 ? 2 : 1)}`, L - 6, Y(v)); }
    if (!Number.isFinite(t0) || t1 <= t0) return;
    g.textAlign = 'center';
    for (let t = Math.ceil(t0 / 3600) * 3600 - 1800; t < t1; t += 3600) if (t > t0 + 900) g.fillText(hm(t), X(t), H - 9);
    const prog = calmMotion.matches ? 1 : clamp((performance.now() - this.t0) / 900, 0, 1), cut = t0 + (t1 - t0) * (1 - (1 - prog) ** 3), now = performance.now() / 1000;
    this.list.forEach((i, n) => {
      const p = i.path.filter(x => x[0] <= cut);
      if (p.length < 2) return;
      const up = i.chg >= 0, col = up ? COL.up : COL.dn, on = i.sym === this.cur.sym;
      g.globalAlpha = on ? 0.16 : 0.05; g.fillStyle = col; g.beginPath(); g.moveTo(X(p[0][0]), Y(0)); p.forEach(x => g.lineTo(X(x[0]), Y(x[1]))); g.lineTo(X(p[p.length - 1][0]), Y(0)); g.fill();
      g.globalAlpha = on ? 1 : 0.5; g.strokeStyle = col; g.lineWidth = on ? 2.4 : 1.3; g.beginPath(); p.forEach((x, k) => (k ? g.lineTo(X(x[0]), Y(x[1])) : g.moveTo(X(x[0]), Y(x[1])))); g.stroke();
      const [lx, ly] = [X(p[p.length - 1][0]), Y(p[p.length - 1][1])];
      if (!phone && prog === 1) {
        const tk = $$('.tix')[n]?.getBoundingClientRect();
        if (tk) {
          const ty = tk.top - box.top + tk.height / 2, dx = W - lx, bz = s => { const u = 1 - s; return [u ** 3 * lx + 3 * u * u * s * (lx + dx * 0.5) + 3 * u * s * s * (W - dx * 0.5) + s ** 3 * W, u ** 3 * ly + 3 * u * u * s * ly + 3 * u * s * s * ty + s ** 3 * ty]; };
          g.beginPath(); g.moveTo(lx, ly); g.bezierCurveTo(lx + dx * 0.5, ly, W - dx * 0.5, ty, W, ty); g.stroke();
          if (!calmMotion.matches) for (let k = 0; k < 4; k++) { const s = (now * (0.1 + Math.min(0.25, Math.abs(i.chg) * 0.12)) + k / 4) % 1, [x, y] = bz(s); g.globalAlpha = (on ? 1 : 0.6) * Math.sin(Math.PI * s); g.fillStyle = col; g.beginPath(); g.arc(x, y, on ? 3 : 2, 0, 7); g.fill(); }
        }
      }
      g.globalAlpha = 1; g.lineWidth = 1; g.fillStyle = col; g.beginPath(); g.arc(lx, ly, on ? 4.5 : 3, 0, 7); g.fill();
    });
  },
  async deep(reset) {
    const i = this.cur, tf = store.get('itf', '5m'), my = (this.k = (this.k || 0) + 1), f = i.fut, o = i.opt;
    const z = (b, n) => `<div class="zone ${n}"><span>${n === 'up' ? 'Nearest buy zone' : 'Nearest sell zone'}</span>${b ? `<b>${px(b.bot)} – ${px(b.top)}</b><small>${b.dist ? `${fmt(b.dist)}% from price` : 'Price is inside it'}, ${title(b.status.replace('_', ' ')).toLowerCase()}, quality ${b.quality}${b.notes.length ? ` (${b.notes.join(', ')})` : ''}</small>` : '<b>None close by</b><small>No untouched 3-minute zone within 1.5%</small>'}</div>`;
    const nm = { vwap: 'VWAP', poc: 'Busiest price', buy_pct: 'Buy share', cvd: 'Net volume', imb: 'Order book', flow: 'Net flow' };
    $('#dpHead').innerHTML = `<h1>${esc(i.name)} <b>${px(i.ltp)}</b> <span class="${dir(i.chg)}">${sign(i.chgPts)} (${sign(i.chg, 2, '%')})</span></h1>`;
    $('#dpSide').innerHTML = `${z(i.ob.bull, 'up')}${z(i.ob.bear, 'dn')}
      <h3>Order flow <small>from the ${f ? exp(f.expiry) : 'near-month'} future</small></h3>${i.flow ? `<ul class="checks">${i.flow.checks.map(c => `<li class="${dir(c.dir)}">${nm[c.key] || c.key}<b>${c.dir > 0 ? 'Bullish' : c.dir < 0 ? 'Bearish' : 'Flat'}</b></li>`).join('')}</ul>` : '<p class="none">No futures quote yet.</p>'}
      ${f ? `<h3>Futures</h3><dl class="kv"><div><dt>Price</dt><dd>${px(f.ltp)}</dd></div><div><dt>Premium</dt><dd>${sign(f.basis)}</dd></div><div><dt>Open interest</dt><dd>${big(f.oi)} ${f.doi === null ? '' : `<span class="${dir(f.doi)}">${sign(f.doi, 1, '%')}</span>`}</dd></div><div><dt>Build-up</dt><dd>${title(f.buildup) || '–'}</dd></div></dl>` : ''}
      ${o ? `<h3>Options <small>to ${exp(o.expiry)}</small></h3>${rangeRail(i.ltp, o.range, [[o.putWall, 'Put wall', 'up'], [o.callWall, 'Call wall', 'dn']])}<dl class="kv"><div><dt>Put wall</dt><dd>${px(o.putWall)}</dd></div><div><dt>Call wall</dt><dd>${px(o.callWall)}</dd></div><div><dt>Put-call ratio</dt><dd>${fmt(o.pcr)}</dd></div><div><dt>Max pain</dt><dd>${px(o.maxPain)}</dd></div><div><dt>ATM IV</dt><dd>${fmt(o.iv, 1)}%</dd></div><div><dt>ATM straddle</dt><dd>${fmt(o.straddle)}</dd></div></dl>` : '<p class="none">No option prices right now.</p>'}
      <p class="links"><a class="btn" href="/app/options?s=${i.sym}">Options</a><a class="btn" href="/app/oi-flow?s=${i.sym}">OI Flow</a><a class="btn" href="/app/radar?s=${i.sym}">Radar</a></p>`;
    try {
      const r = await api(`chart/${i.sym}?tf=${tf}`);
      if (my !== this.k || S.view !== 'indices') return;
      this.chart.set({ bars: r.bars, zones: r.blocks, profile: r.profile, ltp: r.ltp, reset: reset || this.last !== `${i.sym}${tf}`, lines: [{ v: Ind.ema(r.bars.map(b => b[4]), 20), c: COL.amber }, { v: Ind.ema(r.bars.map(b => b[4]), 50), c: COL.vwap }] });
      this.last = `${i.sym}${tf}`;
    } catch (e) { $('#dpHov').textContent = `Chart: ${e.message}`; }
  },
};
