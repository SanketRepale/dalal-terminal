/* OI Flow: open interest through the day by strike, with a replay. */
VIEWS['oi-flow'] = {
  title: 'OI Flow', symbol: true, every: 20000,
  load() { return api(`oi-flow/${encodeURIComponent(symNow('NIFTY'))}?expiry=${q().get('expiry') || ''}`); },
  draw(d, first) {
    const el = $('#view');
    this.d = d;
    if (first) {
      this.speed = this.speed || 2; this.at = null; this.play = false;
      el.innerHTML = `${picker(d.sym)}<section class="hero"><div class="h-t"><p class="ex"><label>Expiry <select id="oE"></select></label></p><h1 id="oT"></h1><dl class="stats" id="oS"></dl></div><div id="oG"></div></section><div id="oP"></div>
      <section class="card"><header><h2>Change in open interest since yesterday</h2><p><i class="k up"></i>Puts <i class="k dn"></i>Calls</p></header><div class="replay"><button type="button" class="btn go" id="oB">Replay the day</button><input type="range" id="oR" min="0" step="1" aria-label="Time of day"><output id="oH"></output>${seg('sp', [['0.5', '0.5×'], ['1', '1×'], ['2', '2×'], ['4', '4×'], ['8', '8×']], String(this.speed))}</div><div id="oC"></div></section>
      <div class="two-c"><section class="card"><header><h2>Puts against calls through the day</h2><p>Total added at these strikes</p></header><div id="oL"></div></section><section class="card"><header><h2>Hot strikes</h2><p>Fastest OI change in the last 30 minutes</p></header><div id="oK"></div></section></div>
      <div class="two-c"><section class="card"><header><h2>Levels to watch</h2></header><div id="oW"></div></section><section class="card"><header><h2>Future</h2></header><div id="oF"></div></section></div>`;
      onSeg(el, 'sp', v => (this.speed = +v));
      $('#oE').onchange = e => { setQ({ expiry: e.target.value }); this.at = null; load(true); };
      $('#oR').oninput = e => { this.play = false; this.at = +e.target.value >= this.d.times.length - 1 ? null : +e.target.value; this.paint(); };
      $('#oB').onclick = () => { this.play = !this.play; if (this.play && this.at === null) this.at = 0; this.last = 0; this.paint(); this.loop(); };
      S.clean.push(() => { this.play = false; });
    }
    $('#oE').innerHTML = d.expiries.map(e => `<option value="${e}" ${e === d.expiry ? 'selected' : ''}>${exp(e)}</option>`).join('');
    const p = d.progress;
    $('#oP').innerHTML = !p.ready ? `<div class="d-prog"><span>Loading today's history for ${p.total} option contracts from Zerodha, ${p.done} done</span><progress max="${p.total}" value="${p.done}"></progress></div>` : p.error ? `<p class="fine">Some contracts did not load: ${esc(p.error)}</p>` : '';
    this.paint();
  },
  loop() {
    if (!this.play) return;
    requestAnimationFrame(t => {
      if (!this.play) return;
      if (!this.last) this.last = t;
      if (t - this.last > 500 / this.speed) { this.last = t; this.at++; if (this.at >= this.d.times.length - 1) { this.at = null; this.play = false; } this.paint(); }
      this.loop();
    });
  },
  /** OI added since the previous close, per strike, at snapshot i (null = now). */
  rows(i) {
    const f = l => (!l || l.prev === null ? null : { doi: (i === null ? l.now : l.oi[i]) - l.prev, oi: i === null ? l.now : l.oi[i] });
    return this.d.strikes.map(s => ({ k: s.k, pe: f(s.pe), ce: f(s.ce) }));
  },
  paint() {
    const d = this.d, n = d.times.length, i = this.at, idx = i === null ? n - 1 : i, rows = this.rows(i), sum = (r, t) => r.reduce((s, x) => s + (x[t]?.doi || 0), 0), pa = sum(rows, 'pe'), ca = sum(rows, 'ce');
    const spot = i === null || !d.spotBars.length ? d.spot : (d.spotBars.filter(b => b[0] <= d.times[idx]).pop() || d.spotBars[0])[1];
    const mx = (t, f) => rows.filter(r => r[t] && (t === 'pe' ? r.k <= spot : r.k >= spot)).reduce((b, r) => (!b || r[t][f] > b[t][f] ? r : b), null), floor = mx('pe', 'oi'), ceil = mx('ce', 'oi');
    const pcr = (() => { const a = rows.reduce((s, r) => s + (r.pe?.oi || 0), 0), b = rows.reduce((s, r) => s + (r.ce?.oi || 0), 0); return b ? a / b : null; })();
    const diff = k => (k < 0 ? null : sum(this.rows(k), 'pe') - sum(this.rows(k), 'ce')), now = pa - ca, back = diff(idx - 6), older = diff(idx - 12), speed = back === null ? null : now - back, push = older === null ? null : speed - (back - older);
    $('#oT').textContent = !n ? `No option history for ${d.name} in this session yet.` : pa === ca ? 'Puts and calls are level so far.' : `${pa > ca ? 'Put writers' : 'Call writers'} ${i === null ? 'have added more' : 'had added more'}, which leans ${pa > ca ? 'supportive' : 'heavy'} for ${d.name}.`;
    $('#oS').innerHTML = stat('Puts added', `<span class="${dir(pa)}">${big(pa)}</span>`) + stat('Calls added', `<span class="${dir(ca)}">${big(ca)}</span>`) + stat('Speed', speed === null ? '–' : `<span class="${dir(speed)}">${big(speed)}</span>`, 'Puts less calls, last 30 min') + stat('Momentum', push === null ? '–' : push === 0 ? 'Steady' : Math.sign(push) === Math.sign(speed) ? 'Building' : 'Fading', 'Against the 30 min before');
    $('#oG').innerHTML = gauge(pcr ?? 1, 0.4, 1.6, 'Put-call ratio here', fmt(pcr));
    const r = $('#oR'); r.max = Math.max(0, n - 1); if (document.activeElement !== r || this.play) r.value = idx;
    $('#oH').textContent = n ? (i === null ? 'Now' : hm(d.times[idx])) : '–';
    $('#oB').textContent = this.play ? 'Pause' : 'Replay the day'; $('#oB').disabled = n < 2;
    $('#oC').innerHTML = rows.some(x => x.pe || x.ce) ? strikeBars(rows, { spot, atm: rows[Math.floor(rows.length / 2)].k, putWall: floor?.k, callWall: ceil?.k }, 'doi') : '<p class="none">Changes appear once the history has loaded.</p>';
    const hist = d.times.map((t, k) => { const x = this.rows(k); return [t, sum(x, 'pe'), sum(x, 'ce')]; });
    $('#oL').innerHTML = hist.length > 1 ? duo(hist, idx) : '<p class="none">No history yet.</p>';
    const hot = d.strikes.flatMap(s => ['pe', 'ce'].map(t => { const l = s[t]; if (!l || idx < 1) return null; const e = i === null ? l.now : l.oi[idx], b = l.oi[Math.max(0, idx - 6)]; return { k: s.k, t, ch: e - b, dp: (l.px[idx] ?? 0) - (l.px[Math.max(0, idx - 6)] ?? 0) }; })).filter(x => x && x.ch).sort((a, b) => Math.abs(b.ch) - Math.abs(a.ch)).slice(0, 6), top = Math.max(1, ...hot.map(h => Math.abs(h.ch)));
    const act = h => (h.ch > 0 ? (h.dp > 0 ? 'bought' : 'written') : h.dp > 0 ? 'shorts covering' : 'longs leaving');
    $('#oK').innerHTML = hot.length ? `<ol class="rk">${hot.map(h => `<li><b>${fmt(h.k, 0)} ${h.t === 'pe' ? 'put' : 'call'}</b><i class="${h.t === 'pe' ? 'up' : 'dn'}" style="--w:${(100 * Math.abs(h.ch)) / top}%"></i><span>${h.ch > 0 ? '+' : '−'}${big(Math.abs(h.ch))}</span><small>${act(h)}</small></li>`).join('')}</ol>` : '<p class="none">Nothing has moved yet.</p>';
    const best = (t, s) => rows.filter(x => x[t]?.doi > 0 && (s ? x.k >= spot : x.k <= spot)).sort((a, b) => b[t].doi - a[t].doi)[0];
    const lv = [['Ceiling', ceil?.k, 'Most call open interest above the price'], ['Fresh resistance', best('ce', true)?.k, 'Most calls added today above the price'], ['Fresh support', best('pe', false)?.k, 'Most puts added today below the price'], ['Floor', floor?.k, 'Most put open interest below the price']];
    $('#oW').innerHTML = `<ul class="lv">${lv.map(([a, k, w]) => `<li><b>${a}</b><span>${px(k)}</span><small>${k ? `${sign((k / spot - 1) * 100, 2, '%')}. ` : ''}${w}</small></li>`).join('')}</ul>`;
    const f = d.fut, fb = d.futBars;
    $('#oF').innerHTML = f ? `<p class="n">${title(f.buildup) || 'No clear build-up'}</p><dl class="kv"><div><dt>Price</dt><dd>${px(f.ltp)} ${pct(f.chg)}</dd></div><div><dt>Open interest</dt><dd>${big(f.oi)} <span class="${dir(f.doi)}">${sign(f.doi, 1, '%')}</span></dd></div><div><dt>Premium</dt><dd>${sign(f.basis)}</dd></div></dl>${fb.length > 2 ? `<div class="sp vx">${area(fb.map(b => b[6]), 400, 80, { id: 'fo' })}</div><p class="cap">Futures open interest today, 5-minute readings</p>` : ''}` : '<p class="none">No futures reading.</p>';
  },
};
/** Put and call lines over the session, with a cursor. */
function duo(h, cur) {
  const W = 600, H = 220, v = h.flatMap(x => [x[1], x[2]]), lo = Math.min(0, ...v), hi = Math.max(1, ...v), X = i => 70 + ((W - 78) * i) / (h.length - 1), Y = y => 12 + (H - 40) * (1 - (y - lo) / (hi - lo)), p = k => h.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(x[k]).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="lsvg duo">${[lo, (lo + hi) / 2, hi].map(y => `<line x1="70" x2="${W - 8}" y1="${Y(y)}" y2="${Y(y)}" class="gr"/><text x="64" y="${Y(y) + 4}" class="e">${big(y)}</text>`).join('')}<path class="up" d="${p(1)}"/><path class="dn" d="${p(2)}"/><line x1="${X(cur)}" x2="${X(cur)}" y1="8" y2="${H - 26}" class="spot"/>${[0, 0.5, 1].map(f => { const i = Math.round(f * (h.length - 1)); return `<text x="${X(i)}" y="${H - 8}" class="${f === 1 ? 'e' : f ? '' : 's'}">${hm(h[i][0])}</text>`; }).join('')}</svg>`;
}
