/* Day Trader: scan, entry, stop and target, size, rule check and replay. Orders are placed by hand in Kite. */
async function post(url, body) {
  const r = await fetch(`/api/desk/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `The app answered with an error (${r.status})`);
  return j;
}
const rs = (x, d = 0) => (x === null || x === undefined ? '–' : `${x < 0 ? '−' : ''}₹${fmt(Math.abs(x), d)}`);
const STOPS = [['or-mid', 'Middle of the range'], ['or-low', 'Bottom of the range'], ['atr:1.5', '1.5 × average candle'], ['pct:0.5', '0.5% below'], ['pct:1', '1% below']];
const RULE_FIELDS = [['budget', 'Capital, ₹'], ['max_loss_per_trade_inr', 'Most to lose on a trade, ₹'], ['max_daily_loss_inr', 'Most to lose in a day, ₹'], ['max_trades_per_day', 'Trades a day'], ['max_order_inr', 'Largest order, ₹'], ['min_order_inr', 'Smallest order, ₹'], ['max_position_pct', 'Most in one stock, %'], ['cash_buffer_pct', 'Cash kept aside, %'], ['min_reward_risk', 'Least reward for the risk'], ['no_entries_before', 'First entry'], ['no_entries_after', 'Last entry'], ['flat_by', 'Out by']];
VIEWS.trader = {
  title: 'Day Trader', symbol: true, every: 15000,
  async load() {
    const d = await api('trader');
    // An explicit ?s= wins; otherwise open the busiest breakout
    this.pick = q().get('s')?.toUpperCase() || this.pick || [...d.orb].sort((a, b) => b.tv - a.tv)[0]?.sym || d.near[0]?.sym || 'RELIANCE';
    const p = await this.plan().catch(e => ({ error: e.message, failed: true }));
    return { ...d, p };
  },
  plan() {
    const o = { stop: store.get('tdStop', 'or-mid'), target: store.get('tdTarget', 2) };
    if (this.level) o.level = this.level;
    if (this.level && o.stop.startsWith('or-')) o.stop = 'pct:1';
    this.opt = o;
    return api(`trader/plan/${encodeURIComponent(this.pick)}?${new URLSearchParams(o)}`);
  },
  draw(d, first) {
    const el = $('#view');
    this.d = d;
    if (first) {
      el.innerHTML = `<section class="hero"><div class="h-t"><h1 id="dT"></h1><p class="lead">Finds shares closing above their first 15 minutes, then works out the stop, target and size from your limits. It never places an order. You enter trades yourself in Kite.</p><dl class="stats" id="dS"></dl></div></section><div id="dN"></div><div id="dA" role="alert"></div>
<div class="td"><section class="card"><header><h2>Scan</h2></header>${seg('td', [['orb', 'Broke out'], ['near', 'Close to it'], ['daily', 'Daily setups']], store.get('td', 'orb'))}<p class="cap" id="dC"></p><div id="dL"></div></section><section class="card td-p" id="dP"></section></div>
<section class="card"><header><h2>Trades you took today</h2><p>These count toward your daily limits. This page warns you at the stop, the target and the exit time, but only while it is open.</p></header><div id="dK"></div></section>
<section class="card"><header><h2>Index signals</h2></header><p class="warn" id="dW"></p><div class="three" id="dI"></div></section>
<section class="card" id="limits"><header><h2>Your limits</h2><p id="dRn"></p></header><form id="dR" class="lim">${RULE_FIELDS.map(([k, l]) => `<label>${l}<input name="${k}" type="${/^(no_|flat)/.test(k) ? 'time' : 'number'}" step="any" required></label>`).join('')}<label class="w">Stocks to never trade<input name="blocked" placeholder="Symbols, separated by commas"></label><div class="w"><button class="btn go">Save limits</button> <span id="dRm" role="status"></span></div></form></section>
<p class="fine">A match means a rule fired. It is not advice to buy. The scan covers the F&amp;O stocks this app follows, not every NSE share. Prices can jump past a stop, so a real loss can be larger than planned.</p>`;
      this.shown = null;
      onSeg(el, 'td', v => { store.set('td', v); this.list(); });
      const f = $('#dR');
      for (const [k] of RULE_FIELDS) f.elements[k].value = d.rules[k];
      f.elements.blocked.value = d.rules.blocked.join(', ');
      f.onsubmit = async e => {
        e.preventDefault();
        const o = Object.fromEntries(new FormData(f));
        o.blocked = o.blocked.split(/[\s,]+/).filter(Boolean);
        try { await post('trader/rules', o); $('#dRm').textContent = 'Saved.'; load(); } catch (err) { $('#dRm').textContent = err.message; }
      };
      $('#dL').addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) this.choose(b.dataset.pick); });
    }
    const r = d.rules, live = d.clock.live || d.sample, held = d.orb.filter(x => x.held).length;
    $('#dT').textContent = !live && !d.orb.length ? 'The market is closed. The scan starts at 9:30.' : d.orb.length ? `${d.orb.length} ${d.orb.length === 1 ? 'share has' : 'shares have'} closed above the opening range${live ? '' : ' in the last session'}. ${held} still ${held === 1 ? 'holds' : 'hold'} above it.` : 'No share has closed above its opening range yet.';
    $('#dS').innerHTML = stat('Trades today', `${d.taken.length} of ${r.max_trades_per_day}`) + stat('At risk today', rs(d.atRisk), `Limit ${rs(r.max_daily_loss_inr)}`) + stat('Capital', rs(r.budget)) + stat('Most to lose on a trade', rs(r.max_loss_per_trade_inr));
    $('#dN').innerHTML = `${r.confirmed ? '' : `<p class="warn">These limits, including the ${rs(r.budget)} capital, are only examples. <a href="#limits">Set your own</a> and press Save.</p>`}${waitBar(d.wait, 'price history')}`;
    $('#dRn').textContent = r.confirmed ? 'Every plan on this page uses these.' : 'Not confirmed yet. Change what you like, then save.';
    this.list();
    this.show(d.p);
    this.mine();
    $('#dW').textContent = d.indices.warning;
    $('#dI').innerHTML = d.indices.list.map(x => { const o = x.option; return `<article><h3>${esc(x.name)}</h3>${x.side ? `<p><b class="${x.side === 'up' ? 'up' : 'dn'}">Closed ${x.side === 'up' ? 'above' : 'below'} the range at ${x.at}</b></p><dl class="kv"><div><dt>Index then</dt><dd>${fmt(x.entry)}</dd></div><div><dt>Stop, middle of the range</dt><dd>${fmt(x.stop)}</dd></div><div><dt>Target, 2 × the risk</dt><dd>${fmt(x.target)}</dd></div>${o ? `<div><dt>One lot of the ${px(o.strike)} ${o.type}, ${exp(o.expiry)}</dt><dd>${rs(o.cost)}</dd></div><div><dt>Loss if the stop is hit</dt><dd>${rs(o.loss)}, ${o.pct}% of capital</dd></div><div><dt>Most you could lose</dt><dd>${rs(o.worst)}</dd></div>` : ''}</dl>${o ? `<p class="cap">${o.fits ? 'One lot is within your limits. The test result above still applies.' : `Outside your limits: ${esc(o.why.join(', and '))}.`}</p>` : ''}` : `<p class="cap">${esc(x.reason)}</p>`}</article>`; }).join('') || '<p class="none">No index candles right now.</p>';
  },
  choose(s) { this.pick = s; this.level = null; this.shown = null; setQ({ s }); $$('#dL tr').forEach(t => t.classList.toggle('on', $('[data-pick]', t)?.dataset.pick === s)); this.replan(); if (innerWidth < 1100) $('#dP').scrollIntoView({ behavior: calmMotion.matches ? 'auto' : 'smooth' }); },
  async replan() {
    const want = this.pick;
    let p;
    try { p = await this.plan(); } catch (e) { p = { error: e.message, failed: true }; }
    if (S.view === 'trader' && want === this.pick) { this.d.p = p; this.show(p); }
  },
  list() {
    const d = this.d, k = store.get('td', 'orb'), h = $('#dL'), name = (v, r) => `<button type="button" class="sym" data-pick="${esc(v)}">${esc(v)}<small>${esc(r.sector)}</small></button>`;
    if (h.dataset.k !== k) { h.dataset.k = k; h._t = null; }
    $('#dC').textContent = { orb: `First completed 5-minute close above the 9:15 to 9:30 high. ${d.scanned} of ${d.total} shares had full candles.`, near: 'Nearest to the opening-range high without a close above it.', daily: 'Rules on completed daily closes, largest turnover first.' }[k];
    const c = { orb: [['sym', 'Stock', name, false], ['at', 'Closed at', esc], ['price', 'Then', px], ['ltp', 'Now', px], ['over', 'From the high', pct], ['volX', 'Volume', v => (v ? `${fmt(v, 1)}×` : '–')]], near: [['sym', 'Stock', name, false], ['ltp', 'Now', px], ['hi', 'Range high', px], ['gap', 'To go', v => (v > 0 ? `${fmt(v)}%` : 'Above, no close yet')]], daily: [['sym', 'Stock', name, false], ['setups', 'Setup', v => esc(v.join(', ')), false], ['ltp', 'Now', px], ['rsi', 'RSI', v => fmt(v, 0)]] }[k];
    table(h, d[k], c, { sort: { orb: 'at', near: 'gap', daily: 'tv' }[k], desc: k !== 'near', limit: 12, empty: { orb: 'No breakouts yet.', near: 'Nothing is close right now.', daily: 'No setups in the last close.' }[k] });
    $$('tr', h).forEach(t => t.classList.toggle('on', $('[data-pick]', t)?.dataset.pick === this.pick));
  },
  show(p) {
    const h = $('#dP');
    if (this.shown !== this.pick) {
      this.shown = this.pick;
      this.odds = null;
      h.innerHTML = `<header><h2 id="pH"></h2><span id="pX"></span></header><p class="verdict" id="pV" role="status"></p><div class="p-ch" id="pC"></div><div class="filters"><label>Enter above <select id="pE"><option value="">Opening-range high</option><option value="h20">20-day closing high</option><option value="own">A price I choose</option></select></label><input id="pL" type="number" step="any" min="0" aria-label="Entry level, ₹" placeholder="₹" hidden><label>Stop <select id="pS">${STOPS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label><label>Target <select id="pG">${[1, 1.5, 2, 3].map(v => `<option value="${v}">${v} × the risk</option>`).join('')}</select></label></div><div id="pB"></div><div id="pO"></div><div id="pN"></div>`;
      this.chart = new Chart($('#pC'), { count: 75, interactive: false });
      const E = $('#pE'), L = $('#pL'), S1 = $('#pS'), G = $('#pG');
      G.value = store.get('tdTarget', 2);
      E.value = this.level ? 'own' : '';
      L.hidden = !this.level;
      L.value = this.level || '';
      E.onchange = () => { L.hidden = E.value !== 'own'; this.level = E.value === 'h20' ? this.d.p.high20 : E.value === 'own' ? +L.value || null : null; this.again(); };
      L.onchange = () => { this.level = +L.value || null; this.again(); };
      S1.onchange = () => { store.set('tdStop', S1.value); this.again(); };
      G.onchange = () => { store.set('tdTarget', +G.value); this.again(); };
      this.news();
    }
    $('#pS').value = this.opt.stop;
    $$('#pS option').forEach(o => (o.disabled = Boolean(this.level) && o.value.startsWith('or-')));
    $('#pH').innerHTML = `${esc(this.pick)} ${p.price ? `<b>${px(p.price)}</b>` : ''}`;
    $('#pX').textContent = p.name && p.name !== this.pick ? p.name : '';
    const v = $('#pV'), miss = (p.checks || []).filter(c => !c.ok);
    v.className = `verdict ${p.failed || p.error ? 'dn' : p.pass ? 'up' : ''}`;
    v.textContent = p.error || (!p.plan ? p.signal.reason : p.pass ? 'Passes all your limits' : p.preview ? `No trade yet. ${p.signal.reason}` : `Does not pass: ${miss.map(c => c.name.toLowerCase()).join(', ')}`);
    if (p.bars) {
      const lv = p.signal.range ? [{ p: p.signal.range.hi, c: COL.ink3, t: '', dash: [2, 4] }, { p: p.signal.range.lo, c: COL.ink3, t: '', dash: [2, 4] }] : [];
      if (p.plan) lv.push({ p: p.plan.entry, c: COL.vwap, t: 'Entry' }, { p: p.plan.stop, c: COL.dn, t: 'Stop' }, { p: p.plan.target, c: COL.up, t: 'Target' });
      this.chart.set({ bars: p.bars, levels: lv, ltp: p.price, reset: true });
    }
    // Do not redraw under someone who is typing the price they paid
    if ($('#pB').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    if (!p.plan) { $('#pB').innerHTML = ''; return; }
    const s = p.size, n = p.plan, can = !p.preview && s.qty > 0;
    $('#pB').innerHTML = `<dl class="stats">${stat(p.preview ? 'Entry, if it breaks' : 'Entry', px(n.entry)) + stat('Stop', px(n.stop), '', 'dn') + stat('Target', px(n.target), `${n.rr} to 1`, 'up') + stat('Shares', fmt(s.qty, 0), s.qty ? rs(s.cost) : '') + stat('Lose at most', rs(s.maxLoss), `With ${rs(s.charges)} charges`) + stat('Make at target', rs(s.gain), 'After charges')}</dl>
<h3>Rule check</h3><ul class="chk">${p.checks.map(c => `<li class="${c.ok ? 'ok' : 'no'}"><b>${c.name}</b><span>${esc(c.why)}</span></li>`).join('')}</ul>
<details${this.how ? ' open' : ''}><summary>What to enter in Kite</summary>${can ? `<ol class="how"><li>Buy ${s.qty} ${esc(p.sym)} on NSE, product MIS (Intraday), Market.</li><li>Once it fills, place a sell for ${s.qty} shares, product MIS, order type SL-M, trigger ${fmt(n.stop)}.</li><li>To take profit at ${fmt(n.target)}, cancel that stop order first, then sell. Do not leave both open, or both could fill.</li><li>Be out by ${p.flatBy}. Zerodha squares off intraday positions itself soon after, and charges for it.</li></ol>${p.pass ? '' : '<p class="warn">This plan breaks one of your limits.</p>'}<form class="filters" id="pT"><label>Shares bought <input name="qty" type="number" min="1" step="1" value="${s.qty}" required></label><label>Price paid <input name="entry" type="number" step="0.01" value="${n.entry}" required></label><button class="btn">I took this trade</button><span id="pM" role="status"></span></form>` : '<p class="cap">The steps appear once a completed candle closes above the level and the size is at least one share.</p>'}</details>`;
    $('#pB details').ontoggle = e => { this.how = e.target.open; };
    const f = $('#pT');
    if (f) f.onsubmit = async e => { e.preventDefault(); try { await post('trader/taken', { ...this.opt, sym: p.sym, ...Object.fromEntries(new FormData(f)) }); document.activeElement.blur(); load(); } catch (err) { $('#pM').textContent = err.message; } };
    this.fan();
  },
  again() { this.odds = null; this.replan(); },
  fan() {
    const h = $('#pO'), o = this.odds;
    if (!o) { h.innerHTML = '<h3>How this has gone before</h3><button type="button" class="btn" id="pR">Replay it 10,000 times</button> <span id="pQ" role="status"></span>'; $('#pR').onclick = async e => { const sym = this.pick; e.target.disabled = true; $('#pQ').textContent = 'Loading 60 days of candles'; try { const x = await api(`trader/odds/${encodeURIComponent(sym)}?${new URLSearchParams(this.opt)}`); if (sym === this.pick) { this.odds = x; this.fan(); } } catch (err) { if ($('#pQ')) $('#pQ').textContent = err.message; const b = $('#pR'); if (b) b.disabled = false; } }; return; }
    const m = o.mc, y = o.history, P = x => `${fmt(100 * x, 0)}%`;
    h.innerHTML = `<h3>How this has gone before</h3><p><b>${m.verdict}.</b> Entry ${px(o.plan.entry)}, stop ${px(o.plan.stop)}, target ${px(o.plan.target)}.</p><div class="split" role="img" aria-label="Target ${P(m.target)}, neither ${P(m.neither)}, stop ${P(m.stop)}"><i class="up" style="flex:${m.target}"></i><i style="flex:${m.neither}"></i><i class="dn" style="flex:${m.stop}"></i></div><p class="cap">Target first ${P(m.target)}, stop first ${P(m.stop)}, neither by 15:15 ${P(m.neither)}. Average result ${sign(m.avgR)} times the risk, before charges.</p>${fanSvg(m, o.plan)}<p class="cap">${y ? (y.trades ? `The same rule on ${y.sessions} past days gave ${y.trades} trades: ${y.target} reached the target, ${y.stop} the stop and ${y.close} ran to 15:15. Average ${sign(y.avgR)} times the risk, before charges.` : `The same rule gave no trades on ${y.sessions} past days.`) : `Uses ${o.sessions} past days.`} The replay reshuffles this stock's own past candles. It cannot see news and is not a forecast.</p>`;
  },
  async news() {
    const s = this.pick, h = $('#pN');
    try {
      const n = await api(`trader/news/${encodeURIComponent(s)}`);
      if (s !== this.pick || !h.isConnected) return;
      h.innerHTML = `<h3>News and filings</h3>${n.items.length ? `<ul class="nw">${n.items.slice(0, 6).map(x => `<li>${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.source === 'NSE filing' && x.text ? x.text : x.title)}</a>` : esc(x.title)}<small>${x.source}${x.t ? `, ${F_DT.format(x.t)}` : ''}</small></li>`).join('')}</ul>` : `<p class="cap">${n.errors.length ? '' : 'Nothing recent found.'}</p>`}${n.errors.map(e => `<p class="cap">${esc(e)}</p>`).join('')}`;
    } catch { if (h.isConnected) h.innerHTML = '<p class="cap">News did not load.</p>'; }
  },
  mine() {
    const t = this.d.taken, hot = t.filter(x => !['Open', 'No price'].includes(x.state));
    $('#dA').innerHTML = hot.map(x => `<p class="warn"><b>${esc(x.sym)}: ${x.state.toLowerCase()}.</b> ${x.state === 'Target reached' ? `It is at ${px(x.ltp)}. Cancel your stop order before you sell.` : x.state === 'Stop reached' ? `It is at ${px(x.ltp)}. Check in Kite that your stop order filled.` : 'Cancel your stop order, then close the position in Kite.'}</p>`).join('');
    document.title = `${hot.length ? `(${hot.length}) ` : ''}Day Trader · Dalal Terminal`;
    table($('#dK'), t, [['sym', 'Stock', v => sym(v), false], ['at', 'Time', esc], ['qty', 'Shares', v => fmt(v, 0)], ['entry', 'Paid', px], ['ltp', 'Now', px], ['stop', 'Stop', px], ['target', 'Target', px], ['maxLoss', 'Loss at stop', v => rs(v)], ['state', 'State', esc, false], ['id', '', v => `<button type="button" class="btn" data-un="${esc(v)}">Remove</button>`]], { sort: 'at', empty: 'None recorded. After you buy in Kite, press "I took this trade" in the plan.' });
    $$('[data-un]', $('#dK')).forEach(b => (b.onclick = async () => { try { await post('trader/untake', { id: b.dataset.un }); } finally { load(); } }));
  },
};
/** Replay fan: the middle half and the middle 90% of replays at each time. */
function fanSvg(m, p) {
  const W = 640, H = 190, b = m.bands, lo = Math.min(p.stop, ...b.map(x => x[0])), hi = Math.max(p.target, ...b.map(x => x[4])), x = i => ((W - 70) * i) / (b.length - 1), y = v => 8 + (H - 34) * (1 - (v - lo) / (hi - lo)), band = (l, u) => `M${b.map((r, i) => `${x(i).toFixed(1)} ${y(r[u]).toFixed(1)}`).join('L')}L${b.map((r, i) => `${x(i).toFixed(1)} ${y(r[l]).toFixed(1)}`).reverse().join('L')}Z`, at = 560 + m.from * 5, t = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  return `<svg class="fan" viewBox="0 0 ${W} ${H}" role="img" aria-label="Range of replayed prices until 15:15"><path d="${band(0, 4)}" class="o"/><path d="${band(1, 3)}" class="i"/><path d="M${b.map((r, i) => `${x(i).toFixed(1)} ${y(r[2]).toFixed(1)}`).join('L')}" class="md"/>${[['Target', p.target, 'up'], ['Entry', p.entry, ''], ['Stop', p.stop, 'dn']].map(([l, v, c]) => `<line x1="0" x2="${W - 70}" y1="${y(v)}" y2="${y(v)}" class="${c}"/><text x="${W - 64}" y="${y(v) + 4}" class="${c}">${l}</text>`).join('')}<text x="0" y="${H - 4}">${t(at)}</text><text x="${W - 70}" y="${H - 4}" class="e">15:15</text></svg>`;
}
