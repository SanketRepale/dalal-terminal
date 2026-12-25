/* Pulse: the whole market on one page. Overview, Money flow and Order flow. */
const fold = (rows, n) => [...rows].slice(0, n);
VIEWS.pulse = {
  title: 'Pulse', every: 15000,
  load: () => api('pulse'),
  draw(d, first) {
    this.d = d;
    const el = $('#view'), tab = q().get('view') || 'overview';
    if (first) {
      el.innerHTML = `<section class="hero" id="pH"></section><div class="tabs">${seg('ptab', [['overview', 'Overview'], ['flow', 'Money flow'], ['orderflow', 'Order flow']], tab)}<p id="pB"></p></div><div id="pV"></div>`;
      onSeg(el, 'ptab', v => { setQ({ view: v === 'overview' ? '' : v }); this.tab(v, true); });
    }
    this.hero(d);
    $('#pB').innerHTML = `${d.breadth.up} up, ${d.breadth.down} down of ${d.breadth.n} F&amp;O stocks. Net flow <b class="${dir(d.flow.net)}">${sign(d.flow.net, 0)} cr</b>`;
    this.tab(tab, first);
  },
  headline(d) {
    const b = d.breadth, f = d.flow.net, up = b.up >= b.down;
    if (!b.n) return 'Waiting for the first prices of the session.';
    const a = `${{ 'Risk-on': 'Buyers are in charge', Constructive: 'The mood is constructive', Neutral: 'The market is undecided', Cautious: 'The mood is cautious', 'Risk-off': 'Sellers are in charge' }[d.mood.label] || 'Reading the market'}`;
    return `${a}. ${f >= 0 ? 'Money is flowing in' : 'Money is flowing out'}${f >= 0 === up ? ' and' : ', but'} more stocks are ${up ? 'up' : 'down'}.`;
  },
  hero(d) {
    const n = d.nifty, idx = (i, name) => (i ? `<a href="/app/indices?s=${i.sym}">${stat(name, px(i.ltp), pct(i.chg))}</a>` : stat(name, '–', 'No price'));
    $('#pH').innerHTML = `<div class="h-t"><h1>${this.headline(d)}</h1><dl class="stats">${idx(n, 'Nifty 50')}${idx(d.bank, 'Bank Nifty')}${d.vix ? stat('India VIX', fmt(d.vix.ltp), `${d.vix.label}, <span class="${dir(-d.vix.chg)}">${sign(d.vix.chgPct, 1, '%')}</span>`) : stat('India VIX', '–')}</dl></div>${gauge(d.mood.score ?? 50, 0, 100, d.mood.label, d.mood.score ?? '–')}`;
  },
  tab(t, first) {
    const el = $('#pV');
    if (first || this.t !== t) { this.t = t; el.className = `p-${t}`; el.innerHTML = ''; this.stop?.(); this.stop = null; }
    this[t](el, this.d, !el.firstChild);
  },

  overview(el, d) {
    const s = d.sectors, n = d.nifty, b = d.bank, busy = fold([...d.stocks].filter(x => x.volX).sort((x, y) => y.volX - x.volX), 10);
    const ix = (i, k) => (!i ? '' : `<article class="card ix"><header><h2><a href="/app/indices?s=${i.sym}">${i.name}</a></h2><em class="${i.signal === 'Bullish' ? 'up' : i.signal === 'Bearish' ? 'dn' : ''}">${i.signal || ''}</em></header><p class="n">${px(i.ltp)} ${pct(i.chg)}</p><div class="${dir(i.chg)} sp">${area(i.spark, 400, 120, { id: k })}</div>${i.opt ? `<p class="cap">Options point to ${px(i.opt.range.lo)} to ${px(i.opt.range.hi)} by ${exp(i.opt.expiry)}</p>${rangeRail(i.ltp, i.opt.range, [[i.opt.putWall, 'Put wall', 'up'], [i.opt.callWall, 'Call wall', 'dn']])}` : ''}</article>`);
    const v = d.vix, rot = [...s].sort((x, y) => y.net - x.net), into = rot.filter(x => x.net > 0).slice(0, 5), out = rot.filter(x => x.net < 0).slice(-5).reverse(), mx = Math.max(1, ...rot.map(x => Math.abs(x.net)));
    const bar = x => `<li><span>${esc(x.sector)}</span><i class="${dir(x.net)}" style="--w:${(100 * Math.abs(x.net)) / mx}%"></i><b>${sign(x.net, 0)}</b></li>`;
    const best = [...s].filter(x => x.n > 2).sort((x, y) => y.chg - x.chg);
    el.innerHTML = `<div class="ov">
      ${ix(n, 'n')}${ix(b, 'b')}
      <article class="card mood"><header><h2>What makes up the mood</h2></header><ul class="parts">${d.mood.parts.map(p => `<li><span>${p.key}<small>${p.w}%</small></span><i><u class="${dir(p.v)}" style="${p.v >= 0 ? 'left:50%' : 'right:50%'};width:${Math.abs(p.v ?? 0) * 50}%"></u></i><b>${p.v === null ? 'No data' : sign(p.v)}</b></li>`).join('')}</ul><p class="cap">Each part runs from −1 to +1. The score is a reading of today, not a forecast.</p></article>
      <article class="card map"><header><h2>Sector map</h2><p>Size is money traded, colour is price change</p></header><div class="tree" id="tree"></div><p class="cap">Leading: ${best.slice(0, 2).map(x => `${esc(x.sector)} ${pct(x.chg)}`).join(', ')}. Trailing: ${best.slice(-2).reverse().map(x => `${esc(x.sector)} ${pct(x.chg)}`).join(', ')}.</p></article>
      <article class="card rot"><header><h2>Where money moved</h2><p>Net flow by sector, ₹ crore</p></header><div class="two"><div><h3>Into</h3><ul class="bars">${into.map(bar).join('') || '<li>None</li>'}</ul></div><div><h3>Out of</h3><ul class="bars">${out.map(bar).join('') || '<li>None</li>'}</ul></div></div></article>
      ${v ? `<article class="card vix"><header><h2>How nervous is the market?</h2></header><p class="n">${fmt(v.ltp)} <span class="${dir(-v.chg)}">${sign(v.chg)}</span></p><div class="sp vx">${area(v.days.map(x => x[1]), 400, 90, { id: 'v' })}</div><p class="cap">India VIX is higher than on ${v.pct}% of days in the past year (${fmt(v.lo, 1)} to ${fmt(v.hi, 1)}). It prices a Nifty move of about ±${fmt(v.move)}% a day.</p></article>` : ''}
      <article class="card busy"><header><h2>Busiest stocks</h2><p>Volume against their own 20-day average</p></header>${busy.length ? `<ol>${busy.map(x => `<li>${sym(x.sym)}<i style="--w:${(100 * x.volX) / busy[0].volX}%"></i><b>${fmt(x.volX, 1)}×</b>${pct(x.chg)}</li>`).join('')}</ol>` : waitBar(d.jobs.daily.done < d.jobs.daily.total || !d.jobs.daily.total ? { loading: true, ...d.jobs.daily } : null, 'past volumes') || '<p class="none">No volumes yet.</p>'}</article></div>`;
    treemap($('#tree'), s.filter(x => x.tv > 0), x => { setQ({ view: 'orderflow', sector: x.sector }); $$('[data-seg=ptab] button').forEach(y => y.setAttribute('aria-pressed', y.dataset.v === 'orderflow')); this.tab('orderflow', true); });
  },

  flow(el, d, first) {
    const s = d.stocks.filter(x => x.net !== null);
    if (first) {
      el.innerHTML = `<dl class="stats four" id="mfS"></dl><article class="card river"><header><h2>Money flow</h2><p>Width is rupees, speed is how busy the sector is, glow means unusually high volume</p><button type="button" class="btn" id="mfP">Pause motion</button></header><div class="rv"><canvas id="rv"></canvas></div></article><article class="card"><header><h2>Fastest movers</h2><p>Net flow as a share of the money traded in the stock</p></header><div class="two" id="mfM"></div></article><p class="fine">Flow is estimated: each minute's volume counts as buying if the price rose in that minute and as selling if it fell. It is not FII, DII or fund data.</p>`;
      this.stop = river($('#rv'), () => this.d);
      $('#mfP').onclick = e => { this.stop.paused = !this.stop.paused; e.target.textContent = this.stop.paused ? 'Play motion' : 'Pause motion'; };
    }
    const b = d.breadth, share = d.flow.in + d.flow.out ? (100 * d.flow.in) / (d.flow.in + d.flow.out) : 50, sp = v => `<span class="split"><i style="width:${v}%"></i></span>`;
    $('#mfS').innerHTML = stat('Inflow', cr(d.flow.in), 'Net buying, stocks added up', 'up') + stat('Outflow', cr(d.flow.out), 'Net selling, stocks added up', 'dn') + stat('Net flow', `${d.flow.net > 0 ? '+' : ''}${cr(d.flow.net)}`, sp(share)) + stat('Breadth', `${b.up} : ${b.down}`, sp((100 * b.up) / Math.max(1, b.up + b.down)));
    const f = s.filter(x => x.tv > 20).map(x => ({ ...x, sp: (100 * x.net) / x.tv })).sort((x, y) => y.sp - x.sp), row = x => `<li>${sym(x.sym)}<i class="${dir(x.sp)}" style="--w:${Math.min(100, Math.abs(x.sp) * 2.5)}%"></i><b>${sign(x.sp, 0, '%')}</b>${pct(x.chg)}</li>`;
    $('#mfM').innerHTML = `<div><h3>Inflows</h3><ol>${f.filter(x => x.sp > 0).slice(0, 8).map(row).join('')}</ol></div><div><h3>Outflows</h3><ol>${f.filter(x => x.sp < 0).slice(-8).reverse().map(row).join('')}</ol></div>`;
  },

  orderflow(el, d, first) {
    const secs = [...new Set(d.stocks.map(s => s.sector))].sort();
    if (first) {
      this.lim = 12;
      el.innerHTML = `<article class="card web"><header><h2>Follow the money</h2><p>Sectors with the most one-sided flow, and the stock behind each. Pick a sector to see its stocks.</p></header><div id="web"></div></article>
      <div class="filters"><input type="search" id="ofQ" placeholder="Search F&amp;O stocks" aria-label="Search F&amp;O stocks"><select id="ofS" aria-label="Sector"><option value="">All sectors</option>${secs.map(s => `<option>${esc(s)}</option>`).join('')}</select><select id="ofO" aria-label="Sort"><option value="flow">Strongest flow</option><option value="near">Nearest untested zone</option><option value="chg">Price change</option><option value="az">A to Z</option></select><span id="ofN"></span></div><div class="ofs" id="ofs"></div><button type="button" class="btn more" id="ofMore">Show 12 more</button><p class="fine">Zones are a candle pattern, not resting orders. Bars on the right of each chart show volume at each price.</p>`;
      const sec = q().get('sector');
      if (sec) $('#ofS').value = sec;
      const again = () => { this.lim = 12; this.cards(true); };
      $('#ofQ').oninput = again;
      $('#ofS').onchange = e => { setQ({ sector: e.target.value }); again(); };
      $('#ofO').onchange = again;
      $('#ofMore').onclick = () => { this.lim += 12; this.cards(); };
      this.near = {};
    }
    web($('#web'), d, s => { $('#ofS').value = s; setQ({ sector: s }); this.lim = 12; this.cards(true); $('.filters').scrollIntoView({ behavior: calmMotion.matches ? 'auto' : 'smooth' }); });
    this.cards(first);
  },
  async cards(reset) {
    const t = $('#ofQ').value.trim().toUpperCase(), sec = $('#ofS').value, o = $('#ofO').value, my = (this.cn = (this.cn || 0) + 1);
    let l = this.d.stocks.filter(s => (!sec || s.sector === sec) && (!t || s.sym.includes(t) || s.name.toUpperCase().includes(t)));
    if (o === 'near') { for (let i = 0; i < l.length; i += 30) { const need = l.slice(i, i + 30).filter(s => !this.near[s.sym]).map(s => s.sym); if (need.length) Object.assign(this.near, await api(`cards?s=${need.map(encodeURIComponent)}`).catch(() => ({}))); if (my !== this.cn) return; } }
    const nd = s => Math.min(...(this.near[s.sym]?.zones || []).filter(z => z.status === 'UNTESTED').map(z => z.dist), 999);
    l.sort({ flow: (a, b) => Math.abs(b.net ?? 0) - Math.abs(a.net ?? 0), near: (a, b) => nd(a) - nd(b), chg: (a, b) => Math.abs(b.chg ?? 0) - Math.abs(a.chg ?? 0), az: (a, b) => a.sym.localeCompare(b.sym) }[o]);
    $('#ofN').textContent = `${l.length} stocks`;
    $('#ofMore').hidden = l.length <= this.lim;
    l = l.slice(0, this.lim);
    const data = await api(`cards?s=${l.slice(0, 30).map(s => encodeURIComponent(s.sym))}`).catch(() => ({}));
    for (let i = 30; i < l.length; i += 30) Object.assign(data, await api(`cards?s=${l.slice(i, i + 30).map(s => encodeURIComponent(s.sym))}`).catch(() => ({})));
    if (my !== this.cn || S.view !== 'pulse' || !$('#ofs')) return;
    const host = $('#ofs'), z = (b, n) => `<span class="${n}">${n === 'up' ? 'Buy zone' : 'Sell zone'}<b>${b ? `${px(b.bot)}–${px(b.top)}` : 'None near'}</b></span>`;
    const ids = l.map(s => s.sym).join();
    if (reset || host.dataset.ids !== ids) { host.dataset.ids = ids; host.innerHTML = l.map(s => `<button type="button" class="of" data-sym="${esc(s.sym)}"><span class="of-h"></span><span class="of-c"></span><span class="of-z"></span></button>`).join('') || '<p class="none">No stock matches.</p>'; this.minis = l.map((s, i) => new Chart($$('.of-c', host)[i], { axis: false, interactive: false, count: 125 })); }
    l.forEach((s, i) => { const b = host.children[i], c = data[s.sym]; $('.of-h', b).innerHTML = `<b>${esc(s.sym)}<small>${esc(s.sector)}</small></b><span>${px(s.ltp)} ${pct(s.chg)}<small>Net ${sign(s.net, 0)} cr</small></span>`; $('.of-z', b).innerHTML = c ? z(c.bull, 'up') + z(c.bear, 'dn') : '<span>Candles are still loading</span>'; if (c) this.minis[i].set({ bars: c.bars, zones: c.zones, profile: c.profile, ltp: s.ltp }); });
  },
};

/** Squarified treemap in HTML, so names stay selectable and focusable. */
function treemap(el, items, onPickS) {
  const W = el.clientWidth || 600, H = el.clientHeight || 300, tot = items.reduce((s, x) => s + x.tv, 0), out = [];
  let l = [...items].sort((a, b) => b.tv - a.tv).map(x => ({ x, a: (x.tv / tot) * W * H })), R = { x: 0, y: 0, w: W, h: H };
  const worst = (r, s) => { const t = r.reduce((q2, i) => q2 + i.a, 0); return Math.max(...r.map(i => Math.max((s * s * i.a) / (t * t), (t * t) / (s * s * i.a)))); };
  while (l.length) {
    const s = Math.min(R.w, R.h), row = [l[0]];
    let i = 1;
    while (i < l.length && worst([...row, l[i]], s) <= worst(row, s)) row.push(l[i++]);
    const t = row.reduce((q2, k) => q2 + k.a, 0), th = t / s;
    let o = 0;
    for (const k of row) { const len = k.a / th; out.push(R.w >= R.h ? { ...k, X: R.x, Y: R.y + o, w: th, h: len } : { ...k, X: R.x + o, Y: R.y, w: len, h: th }); o += len; }
    R = R.w >= R.h ? { x: R.x + th, y: R.y, w: R.w - th, h: R.h } : { x: R.x, y: R.y + th, w: R.w, h: R.h - th };
    l = l.slice(i);
  }
  el.innerHTML = out.map(({ x, X, Y, w, h }) => `<button type="button" class="tr" style="left:${(100 * X) / W}%;top:${(100 * Y) / H}%;width:${(100 * w) / W}%;height:${(100 * h) / H}%;${heat(x.chg, 2.5)}" data-tip-html="${esc(`<b>${esc(x.sector)}</b> ${sign(x.chg, 2, '%')}<br>${cr(x.tv)} traded, ${x.up} of ${x.n} up<br>Net flow ${cr(x.net)}`)}" aria-label="${esc(x.sector)} ${sign(x.chg, 2, '%')}">${w > 54 && h > 30 ? `<b>${esc(x.sector)}</b><span>${sign(x.chg, 1, '%')}</span>` : ''}</button>`).join('');
  $$('.tr', el).forEach((b, i) => (b.onclick = () => { tip(''); onPickS(out[i].x); }));
}

/** Animated sector → inflow / outflow → stock river. Returns a stop function. */
function river(c, get) {
  const g = c.getContext('2d');
  let raf = 0, dots = [], key = '', L = null, last = 0, clock = 0;
  const plan = () => {
    const d = get(), box = c.parentNode, W = box.clientWidth, n = d.sectors.length, small = W < 640, row = 25, H = Math.max(420, n * row + 40), dp = Math.min(2, devicePixelRatio || 1);
    if (c.width !== Math.round(W * dp) || c.height !== Math.round(H * dp)) { c.width = Math.round(W * dp); c.height = Math.round(H * dp); c.style.height = `${H}px`; }
    g.setTransform(dp, 0, 0, dp, 0, 0);
    const lab = small ? 78 : 96, x0 = lab + (small ? 6 : 90), x1 = W * (small ? 0.64 : 0.6), tot = Math.max(1, d.flow.in + d.flow.out), scale = (H - 120) / tot, mx = Math.max(1, ...d.sectors.flatMap(s => [s.in, s.out]));
    const hi = d.flow.in * scale, ho = d.flow.out * scale;
    let yi = 30, yo = 30 + hi + 40;
    const ribs = [], secs = d.sectors.map((s, i) => { const y = 30 + i * ((H - 50) / n), vol = s.volX || 1; for (const [k, v] of [['in', s.in], ['out', s.out]]) { if (v <= 0) continue; const w = Math.max(1, v * scale), up = k === 'in', y1 = (up ? yi : yo) + w / 2; up ? (yi += w) : (yo += w); ribs.push({ y0: y + (up ? -4 : 4), y1, w, w0: Math.min(w, 15), up, sp: clamp(vol, 0.4, 3), glow: vol > 1.6 }); } return { ...s, y }; });
    const top = up => [...d.stocks].filter(s => (up ? s.net > 0 : s.net < 0)).sort((a, b) => (up ? b.net - a.net : a.net - b.net)).slice(0, small ? 6 : 8);
    const tw = [[true, 30, Math.max(hi, 120)], [false, 30 + hi + 40, Math.max(ho, 120)]].map(([up, y, h]) => { const list = top(up), base = up ? y : Math.min(y, H - 190), st = Math.min(26, (Math.max(h, 170) - 20) / list.length); return { up, y, h: up ? hi : ho, list: list.map((s, i) => ({ ...s, y: base + 34 + i * st })), base }; });
    L = { W, H, lab, x0, x1, mx, ribs, secs, tw, small, d };
    const k = d.sectors.length + '|' + Math.round(W);
    if (k !== key) { key = k; dots = ribs.flatMap((r, i) => Array.from({ length: Math.round(clamp(r.w / 3.2, 2, 22)) }, () => ({ i, s: Math.random(), o: Math.random() - 0.5, v: 0.6 + Math.random() * 0.8 }))); }
  };
  const pt = (r, s, o) => { const u = 1 - s, xm = (L.x0 + L.x1) / 2, x = u ** 3 * L.x0 + 3 * u * u * s * xm + 3 * u * s * s * xm + s ** 3 * L.x1, y = u ** 3 * r.y0 + 3 * u * u * s * r.y0 + 3 * u * s * s * r.y1 + s ** 3 * r.y1; return [x, y + o * (r.w0 + (r.w - r.w0) * s) * 0.8]; };
  const paint = now => {
    const { W, H, lab, x0, x1, ribs, secs, tw, small, mx } = L;
    g.clearRect(0, 0, W, H);
    g.font = '12px "Inter Tight", sans-serif'; g.textBaseline = 'middle';
    for (const r of ribs) { const xm = (x0 + x1) / 2; g.fillStyle = r.up ? COL.up : COL.dn; g.globalAlpha = 0.13; g.beginPath(); g.moveTo(x0, r.y0 - r.w0 / 2); g.bezierCurveTo(xm, r.y0 - r.w0 / 2, xm, r.y1 - r.w / 2, x1, r.y1 - r.w / 2); g.lineTo(x1, r.y1 + r.w / 2); g.bezierCurveTo(xm, r.y1 + r.w / 2, xm, r.y0 + r.w0 / 2, x0, r.y0 + r.w0 / 2); g.fill(); }
    for (const p of dots) { const r = ribs[p.i]; if (!r) continue; const [x, y] = pt(r, (p.s + clock * 0.05 * r.sp * p.v) % 1, p.o); g.fillStyle = r.up ? COL.up : COL.dn; if (r.glow) { g.globalAlpha = 0.22; g.fillStyle = COL.amber; g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); g.fillStyle = r.up ? COL.up : COL.dn; } g.globalAlpha = 0.9; g.fillRect(x - 2.5, y - 1.1, 5, 2.2); }
    g.globalAlpha = 1;
    for (const s of secs) { g.fillStyle = COL.ink; g.textAlign = 'right'; g.fillText(s.sector, lab - 8, s.y); if (small) continue; const w = 84; g.fillStyle = COL.up; g.fillRect(lab, s.y - 7, (w * s.in) / mx, 6); g.fillStyle = COL.dn; g.fillRect(lab, s.y + 1, (w * s.out) / mx, 6); }
    for (const t of tw) {
      const col = t.up ? COL.up : COL.dn;
      g.fillStyle = col; g.fillRect(x1, t.y, 7, Math.max(3, t.h));
      g.textAlign = 'left'; g.fillStyle = COL.ink2; g.fillText(t.up ? 'Inflow' : 'Outflow', x1 + (small ? 18 : 60), t.base + 2);
      g.fillStyle = col; g.font = '600 17px "JetBrains Mono", monospace'; g.fillText(cr(t.up ? L.d.flow.in : L.d.flow.out), x1 + (small ? 18 : 60), t.base + 17 - (small ? 0 : 0)); g.font = '12px "Inter Tight", sans-serif';
      t.list.forEach((s, i) => { const y = s.y + 8, sx = x1 + (small ? 18 : 60); g.strokeStyle = col; g.globalAlpha = 0.45; g.beginPath(); const y0 = t.y + Math.max(3, t.h) * ((i + 0.5) / t.list.length); g.moveTo(x1 + 7, y0); g.bezierCurveTo(x1 + 30, y0, sx - 26, y, sx - 5, y); if (!small) g.stroke(); g.globalAlpha = 1; g.fillStyle = COL.ink; g.textAlign = 'left'; g.fillText(s.sym, sx, y); g.fillStyle = col; g.textAlign = 'right'; g.fillText(sign(s.net, 0), W - 6, y); });
    }
  };
  const stop = () => { cancelAnimationFrame(raf); };
  const loop = now => { const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now; if (!stop.paused) clock += dt; if (!document.hidden && c.isConnected) { if (!L || L.d !== get() || c.parentNode.clientWidth !== L.W) plan(); paint(now); } if (c.isConnected) raf = requestAnimationFrame(loop); };
  if (calmMotion.matches) { const once = () => { plan(); paint(0); }; once(); const iv = setInterval(() => (c.isConnected ? once() : clearInterval(iv)), 5000); } else raf = requestAnimationFrame(loop);
  S.clean.push(stop);
  return stop;
}

/** Market → sector → stock map. */
function web(el, d, onPickS) {
  const secs = [...d.sectors].sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 6), W = 1000, H = 372, st = 60, y = i => 36 + i * st;
  const lead = secs.map(s => d.stocks.filter(x => x.sector === s.sector && Math.sign(x.net) === Math.sign(s.net)).sort((a, b) => Math.abs(b.net) - Math.abs(a.net))[0]).filter(Boolean), mx = Math.max(1, ...secs.map(s => Math.abs(s.net)));
  const path = (x0, y0, x1, y1) => `M${x0} ${y0}C${(x0 + x1) / 2} ${y0} ${(x0 + x1) / 2} ${y1} ${x1} ${y1}`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="websvg"><g class="lk">${secs.map((s, i) => `<path class="${dir(s.net)}" d="${path(170, H / 2, 380, y(i))}" style="stroke-width:${2 + (12 * Math.abs(s.net)) / mx}"/><path class="fl ${dir(s.net)}" d="${path(170, H / 2, 380, y(i))}"/>`).join('')}${lead.map((s, i) => `<path class="fl ${dir(s.net)}" d="${path(620, y(secs.findIndex(z => z.sector === s.sector)), 760, y(i))}"/>`).join('')}</g><circle cx="96" cy="${H / 2}" r="72" class="hub"/><text x="96" y="${H / 2 - 12}" class="ht">F&amp;O</text><text x="96" y="${H / 2 + 14}" class="hs">${d.breadth.n} stocks</text><text x="96" y="${H / 2 + 34}" class="hs">${d.stocks.filter(s => s.net > 0).length} bought</text>${secs.map((s, i) => `<g class="bx ${dir(s.net)}" data-sec="${esc(s.sector)}" tabindex="0" role="button"><rect x="380" y="${y(i) - 24}" width="240" height="48" rx="8"/><text x="394" y="${y(i) - 4}">${esc(s.sector)}</text><text x="394" y="${y(i) + 14}" class="hs l">${s.n} stocks</text><text x="606" y="${y(i) - 4}" class="r">${sign(s.chg, 2, '%')}</text><text x="606" y="${y(i) + 14}" class="hs r2">${sign(s.net, 0)} cr</text></g>`).join('')}${lead.map((s, i) => `<g class="bx ${dir(s.net)}" data-sym="${esc(s.sym)}" tabindex="0" role="button"><rect x="760" y="${y(i) - 24}" width="232" height="48" rx="8"/><text x="774" y="${y(i) - 4}">${esc(s.sym)}</text><text x="774" y="${y(i) + 14}" class="hs l">${px(s.ltp)}</text><text x="978" y="${y(i) - 4}" class="r">${sign(s.chg, 2, '%')}</text><text x="978" y="${y(i) + 14}" class="hs r2">${sign(s.net, 0)} cr</text></g>`).join('')}</svg>`;
  $$('[data-sec]', el).forEach(b => { b.onclick = () => onPickS(b.dataset.sec); b.onkeydown = e => { if (e.key === 'Enter') onPickS(b.dataset.sec); }; });
}
