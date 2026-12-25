/* Market desk: helpers shared by every view. */
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const nf = d => new Intl.NumberFormat('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const NF = [nf(0), nf(1), nf(2)];
const fmt = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(+x) ? '–' : NF[d].format(+x));
const px = x => fmt(x, Math.abs(x) >= 10000 ? 0 : 2);
const sign = (x, d = 2, unit = '') => (x === null || x === undefined ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${fmt(Math.abs(x), d)}${unit}`);
const big = x => (x === null || x === undefined ? '–' : Math.abs(x) >= 1e7 ? `${fmt(x / 1e7, 2)} Cr` : Math.abs(x) >= 1e5 ? `${fmt(x / 1e5, 2)} L` : Math.abs(x) >= 1e3 ? `${fmt(x / 1e3, 1)} K` : fmt(x, 0));
const cr = x => (x === null || x === undefined ? '–' : `${x < 0 ? '−' : ''}₹${fmt(Math.abs(x), 0)} cr`);
const dir = x => (x > 0 ? 'up' : x < 0 ? 'dn' : 'fl');
const pct = x => `<span class="${dir(x)}">${sign(x, 2, '%')}</span>`;
const IST = o => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o });
const F_T = IST({ hour: '2-digit', minute: '2-digit', hour12: false }), F_D = IST({ day: 'numeric', month: 'short' }), F_DT = IST({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const hm = t => F_T.format(t * 1000), dm = t => F_D.format(t * 1000);
const exp = e => (e ? F_D.format(Date.parse(`${e}T12:00:00+05:30`)) : '–');
const title = s => String(s || '').toLowerCase().replace(/(^|[\s-])\w/g, c => c.toUpperCase()).replace('Up', 'up');
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
const VIEWS = {}, S = { view: null, timer: 0, seq: 0, syms: null, clean: [] };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(`desk.${k}`)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(`desk.${k}`, JSON.stringify(v)); } catch { /* private mode */ } } };
let COL = {};
const readColours = () => { COL = { ink: css('--ink'), ink2: css('--ink-2'), ink3: css('--ink-3'), hair: css('--hair'), grid: `${css('--hair')}aa`, up: css('--bull'), dn: css('--bear'), vwap: css('--vwap'), amber: css('--amber'), bg: css('--bg'), panel: css('--panel') }; };
readColours();
new MutationObserver(() => { readColours(); document.dispatchEvent(new Event('desk-theme')); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

async function api(url) {
  const r = await fetch(`/api/desk/${url}`, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `The app answered with an error (${r.status})`), { status: r.status });
  return j;
}
const q = () => new URLSearchParams(location.search);
function setQ(o) {
  const p = q();
  for (const [k, v] of Object.entries(o)) v ? p.set(k, v) : p.delete(k);
  history.replaceState(null, '', `${location.pathname}${p.size ? `?${p}` : ''}`);
}
const symNow = d => (q().get('s') || store.get('sym', d) || d).toUpperCase();

function go(url, push = true) {
  const u = new URL(url, location.href);
  const id = u.pathname.replace(/^\/app\//, '');
  if (!VIEWS[id]) { location.href = url; return; }
  if (push) history.pushState(null, '', u);
  const swap = () => open(id);
  if (document.startViewTransition && !calmMotion.matches && !document.hidden && S.view) document.startViewTransition(swap);
  else swap();
}
function open(id) {
  clearTimeout(S.timer);
  S.clean.splice(0).forEach(f => f());
  S.view = id;
  S.seq++;
  document.title = `${VIEWS[id].title} · Dalal Terminal`;
  $$('.d-switch a').forEach(a => a.toggleAttribute('aria-current', a.pathname === `/app/${id}`));
  $$('#obSideRail .rail-item').forEach(a => a.classList.toggle('active', a.pathname === `/app/${id}`));
  const el = $('#view');
  el.className = `v-${id}`;
  el.innerHTML = `<div class="d-wait"><i></i><p>Loading ${esc(VIEWS[id].title)}</p></div>`;
  scrollTo(0, 0);
  load(true);
}
/** Loads the open view, then keeps it fresh while the tab is visible. */
async function load(first) {
  const seq = ++S.seq, v = VIEWS[S.view];
  clearTimeout(S.timer);
  let wait = v.every || 15000;
  try {
    const data = await v.load();
    if (seq !== S.seq) return;
    if (!data.open && data.open !== undefined) wait = Math.max(wait, 60000);
    if (data.wait?.loading || data.progress?.ready === false || data.oiDone === false || data.loading?.length) wait = 4000;
    note(data);
    v.draw(data, first || Boolean($('#view > .d-wait, #view > .d-fail')));
  } catch (err) {
    if (seq !== S.seq) return;
    if (first || $('#view > .d-wait, #view > .d-fail')) {
      $('#view').innerHTML = `<div class="d-fail"><h2>${err.status === 409 ? 'Zerodha is not connected' : 'This page could not load'}</h2><p>${esc(err.message)}</p>${err.status === 409 ? '<a class="btn" href="/app/settings">Open Settings</a>' : '<button class="btn" id="again">Try again</button>'}</div>`;
      $('#again')?.addEventListener('click', () => open(S.view));
    }
    wait = 20000;
  }
  if (seq === S.seq) S.timer = setTimeout(() => (document.hidden ? (S.stale = true) : load()), wait);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.stale) { S.stale = false; load(); } });

function note(d) {
  if (d.day === undefined) return;
  const st = $('#status'), day = exp(d.day);
  st.className = `d-status ${d.sample ? 'sample' : d.open ? 'live' : ''}`;
  st.innerHTML = d.sample ? '<i></i>Sample data' : d.open ? `<i></i>Live ${F_T.format(d.asof)}` : `<i></i>Closed, ${day} close`;
  const n = $('#note');
  const msg = d.sample ? 'These numbers are made up for the demo. Start the app normally with Zerodha connected to see the market.' : '';
  n.hidden = !msg;
  n.textContent = msg;
}
const waitBar = (w, what) => (w?.loading ? `<div class="d-prog"><span>${w.total ? `Loading ${what} from Zerodha, ${w.done} of ${w.total}` : `Waiting to load ${what} from Zerodha`}</span><progress max="${w.total || 1}" value="${w.done}"></progress></div>` : '');

/* ---- small parts ---- */
const seg = (name, items, on) => `<div class="seg" role="group" data-seg="${name}">${items.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`;
const onSeg = (root, name, fn) => $(`[data-seg="${name}"]`, root)?.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $$('button', b.parentNode).forEach(x => x.setAttribute('aria-pressed', x === b)); fn(b.dataset.v); });
const stat = (k, v, s = '', c = '') => `<div class="stat ${c}"><dt>${k}</dt><dd>${v}</dd>${s ? `<small>${s}</small>` : ''}</div>`;
const head = (h, sub = '') => `<div class="p-head"><h2>${h}</h2>${sub ? `<p>${sub}</p>` : ''}</div>`;
const sym = (s, n) => `<button type="button" class="sym" data-sym="${esc(s)}">${esc(s)}${n ? `<small>${esc(n)}</small>` : ''}</button>`;

function area(vals, w, h, { base = null, cls = '', id = 'a' } = {}) {
  if (!vals || vals.length < 2) return '';
  const lo = Math.min(...vals, base ?? Infinity), hi = Math.max(...vals, base ?? -Infinity), y = v => 4 + (h - 8) * (1 - (v - lo) / (hi - lo || 1)), x = i => (w * i) / (vals.length - 1);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  return `<svg class="area ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="g-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".28"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>${base === null ? '' : `<line x1="0" x2="${w}" y1="${y(base)}" y2="${y(base)}" class="base"/>`}<path d="${d}L${w} ${h}L0 ${h}Z" fill="url(#g-${id})"/><path d="${d}" class="ln"/></svg>`;
}
/** Expected-range rail: walls, range and spot on one axis. */
function rangeRail(spot, r, marks = []) {
  if (!r) return '';
  const all = [spot, r.lo, r.hi, ...marks.map(m => m[0]).filter(Boolean)], lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.08, x = v => (100 * (v - lo + pad)) / (hi - lo + 2 * pad);
  return `<div class="rail" role="img" aria-label="Price ${px(spot)}, expected ${px(r.lo)} to ${px(r.hi)}"><i class="r" style="left:${x(r.lo)}%;right:${100 - x(r.hi)}%"></i>${marks.filter(m => m[0]).map(m => `<b class="m ${m[2] || ''}" style="left:${x(m[0])}%" title="${m[1]} ${px(m[0])}"></b>`).join('')}<b class="s" style="left:${x(spot)}%"></b></div><div class="rail-l"><span>${px(r.lo)}</span><span>${px(r.hi)}</span></div>`;
}
function gauge(v, lo, hi, label, mid) {
  const f = clamp((v - lo) / (hi - lo), 0, 1), a = Math.PI * (1 - f), X = 110 + 88 * Math.cos(a), Y = 104 - 88 * Math.sin(a), n = 41;
  const ticks = Array.from({ length: n }, (_, i) => { const t = Math.PI * (1 - i / (n - 1)), on = i / (n - 1) <= f; const r0 = 76, r1 = 96; return `<line x1="${110 + r0 * Math.cos(t)}" y1="${104 - r0 * Math.sin(t)}" x2="${110 + r1 * Math.cos(t)}" y2="${104 - r1 * Math.sin(t)}" class="${on ? 'on' : ''}" style="--h:${i / (n - 1)}"/>`; }).join('');
  return `<svg class="gauge" viewBox="0 0 220 120" role="img" aria-label="${esc(label)}: ${mid}">${ticks}<text x="110" y="92" class="gv">${mid}</text><text x="110" y="112" class="gl">${esc(label)}</text></svg>`;
}
/** Sortable table. cols: [key, label, render, numeric?] */
function table(host, rows, cols, { sort, desc = true, limit = 40, empty = 'Nothing matches.' } = {}) {
  const st = (host._t = host._t || { sort, desc, limit });
  const paint = () => {
    const c = cols.find(x => x[0] === st.sort), val = r => (r[st.sort] === null || r[st.sort] === undefined ? null : r[st.sort]);
    const list = [...rows].sort((a, b) => { const x = val(a), y = val(b); if (x === null) return 1; if (y === null) return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * (st.desc ? -1 : 1); });
    host.innerHTML = rows.length ? `<div class="t-wrap"><table><thead><tr>${cols.map(([k, l, , n]) => `<th class="${n === false ? 'l' : ''}" aria-sort="${k === c?.[0] ? (st.desc ? 'descending' : 'ascending') : 'none'}"><button type="button" data-k="${k}">${l}</button></th>`).join('')}</tr></thead><tbody>${list.slice(0, st.limit).map(r => `<tr>${cols.map(([k, , f, n]) => `<td class="${n === false ? 'l' : ''}">${f ? f(r[k], r) : fmt(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${list.length > st.limit ? `<button type="button" class="btn more">Show all ${list.length}</button>` : ''}` : `<p class="none">${empty}</p>`;
    $$('th button', host).forEach(b => (b.onclick = () => { st.desc = st.sort === b.dataset.k ? !st.desc : true; st.sort = b.dataset.k; paint(); }));
    const m = $('.more', host);
    if (m) m.onclick = () => { st.limit = Infinity; paint(); };
  };
  paint();
}
const heat = (v, span) => (v === null || v === undefined ? '' : `--a:${(clamp(Math.abs(v) / span, 0, 1) * 62 + 8).toFixed(0)}%;--c:var(${v >= 0 ? '--bull' : '--bear'})`);

/* ---- tooltip ---- */
function tip(html, e) {
  const t = $('#tip');
  if (!html) { t.hidden = true; return; }
  t.innerHTML = html;
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = `${clamp(e.clientX + 14, 8, innerWidth - r.width - 8)}px`;
  t.style.top = `${e.clientY + 18 + r.height > innerHeight ? e.clientY - r.height - 12 : e.clientY + 18}px`;
}
document.addEventListener('pointermove', e => { const t = e.target.closest?.('[data-tip-html]'); if (t) { tip(t.dataset.tipHtml, e); S.tipOn = true; } else if (S.tipOn) { tip(''); S.tipOn = false; } });

/* ---- symbol search and picker ---- */
async function symbols() {
  if (!S.syms?.stocks.length) S.syms = await api('symbols').catch(() => ({ indices: [], stocks: [] }));
  return S.syms;
}
function picker(cur, idx = ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY'], stocks = ['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'SBIN']) {
  const l = [...idx, ...stocks];
  if (!l.includes(cur)) l.unshift(cur);
  return `<div class="picks">${l.map(s => `<button type="button" data-pick="${s}" aria-pressed="${s === cur}">${s}</button>`).join('')}<button type="button" class="more-s">More symbols</button></div>`;
}
let onPick = null;
function pickSym(s) { store.set('sym', s); setQ({ s, expiry: '' }); $$('.picks [data-pick]').forEach(b => { const on = b.dataset.pick === s; b.setAttribute('aria-pressed', on); if (on) b.setAttribute('aria-busy', 'true'); }); load(true); }
async function find(cb) {
  onPick = cb || (s => (VIEWS[S.view].symbol ? pickSym(s) : go(`/app/charts?s=${s}`)));
  $('#find').showModal();
  $('#findIn').value = '';
  await symbols();
  findPaint();
}
function findPaint() {
  const t = $('#findIn').value.trim().toUpperCase(), all = [...S.syms.indices.map(x => ({ ...x, sector: 'Index' })), ...S.syms.stocks];
  const hit = all.filter(x => !t || x.sym.includes(t) || x.name.toUpperCase().includes(t)).sort((a, b) => (b.sym.startsWith(t) - a.sym.startsWith(t))).slice(0, 40);
  const pages = Object.entries(VIEWS).filter(([, v]) => t && v.title.toUpperCase().includes(t));
  $('#findList').innerHTML = pages.map(([k, v]) => `<button type="button" role="option" data-go="/app/${k}"><b>${v.title}</b><span>Page</span></button>`).join('') + hit.map(x => `<button type="button" role="option" data-f="${esc(x.sym)}"><b>${esc(x.sym)}</b><span>${esc(x.name)}</span><small>${esc(x.sector)}</small></button>`).join('') || '<p class="none">No symbol matches.</p>';
}
$('#findIn').addEventListener('input', findPaint);
$('#findIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#findList button')?.click(); } });
$('#findList').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $('#find').close(); b.dataset.go ? go(b.dataset.go) : onPick(b.dataset.f); });
$('#findBtn').addEventListener('click', () => find());
$$('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!$('#find').open) find(); } });
document.addEventListener('click', e => {
  const a = e.target.closest('a[href^="/app/"]');
  if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey && VIEWS[a.pathname.replace('/app/', '')]) { e.preventDefault(); $('#sheet').close(); go(a.href); return; }
  const s = e.target.closest('[data-sym]');
  if (s) { sheet(s.dataset.sym); return; }
  const p = e.target.closest('[data-pick]');
  if (p) { pickSym(p.dataset.pick); return; }
  if (e.target.closest('.more-s')) find();
});
addEventListener('popstate', () => go(location.href, false));

/* ---- index ribbon ---- */
async function ribbon() {
  if (!document.hidden) {
    try {
      const d = await api('ribbon');
      $('#ribbon').innerHTML = d.indices.map(i => `<a href="/app/indices?s=${i.sym}"><b>${esc(i.name)}</b><span>${px(i.ltp)}</span>${pct(i.chg)}</a>`).join('');
      note(d);
    } catch { /* the open view reports connection problems */ }
  }
  setTimeout(ribbon, 20000);
}
