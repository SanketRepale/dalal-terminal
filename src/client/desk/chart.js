/* Candle chart on canvas: zoom, pan, crosshair, order-block zones, overlays, volume profile, panes, drawings. */
const Ind = {
  ema(v, n) { const o = []; let e = null, s = 0; v.forEach((x, i) => { if (i < n - 1) { s += x; o.push(null); } else if (i === n - 1) { e = (s + x) / n; o.push(e); } else { e = x * (2 / (n + 1)) + e * (1 - 2 / (n + 1)); o.push(e); } }); return o; },
  sma(v, n) { let s = 0; return v.map((x, i) => { s += x; if (i >= n) s -= v[i - n]; return i >= n - 1 ? s / n : null; }); },
  rsi(v, n = 14) { const o = [null]; let u = 0, d = 0; for (let i = 1; i < v.length; i++) { const c = v[i] - v[i - 1], a = Math.max(0, c), b = Math.max(0, -c); if (i <= n) { u += a / n; d += b / n; } else { u = (u * (n - 1) + a) / n; d = (d * (n - 1) + b) / n; } o.push(i < n ? null : d ? 100 - 100 / (1 + u / d) : 100); } return o; },
  macd(v) { const a = Ind.ema(v, 12), b = Ind.ema(v, 26), m = v.map((_, i) => (b[i] === null ? null : a[i] - b[i])), k = m.findIndex(x => x !== null), s = k < 0 ? [] : [...Array(k).fill(null), ...Ind.ema(m.slice(k), 9)]; return { m, s }; },
  boll(v, n = 20, w = 2) { const m = Ind.sma(v, n); const sd = v.map((_, i) => { if (i < n - 1) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) s += (v[j] - m[i]) ** 2; return Math.sqrt(s / n); }); return { m, u: m.map((x, i) => (x === null ? null : x + w * sd[i])), l: m.map((x, i) => (x === null ? null : x - w * sd[i])) }; },
  atr(b, n) { const o = []; let a = null, s = 0; b.forEach((x, i) => { const pc = i ? b[i - 1][4] : x[1], tr = Math.max(x[2], pc) - Math.min(x[3], pc); if (i < n - 1) { s += tr; o.push(null); } else { a = a === null ? (s + tr) / n : (a * (n - 1) + tr) / n; o.push(a); } }); return o; },
  supertrend(b, n = 10, k = 3) { const a = Ind.atr(b, n); let up = null, dn = null, d = 1; const line = [], side = []; b.forEach((x, i) => { if (a[i] === null) { line.push(null); side.push(0); return; } const m = (x[2] + x[3]) / 2, pc = i ? b[i - 1][4] : x[4]; const lo = m - k * a[i], hi = m + k * a[i]; const pl = up, ph = dn; up = pl !== null && pc > pl ? Math.max(lo, pl) : lo; dn = ph !== null && pc < ph ? Math.min(hi, ph) : hi; if (ph !== null && x[4] > ph) d = 1; else if (pl !== null && x[4] < pl) d = -1; line.push(d > 0 ? up : dn); side.push(d); }); return { line, side }; },
  /** Session VWAP, or the session's average price when there is no volume; `from` anchors it instead. */
  vwap(b, from = null) { let pv = 0, v = 0, day = null; const flat = !b.some(x => x[5] > 0); return b.map(x => { const d = Math.floor((x[0] + 19800) / 86400); if (from === null ? d !== day : x[0] === from) { pv = 0; v = 0; day = d; } if (from !== null && x[0] < from) return null; const w = flat ? 1 : x[5]; pv += ((x[2] + x[3] + x[4]) / 3) * w; v += w; return v ? pv / v : null; }); },
};

class Chart {
  constructor(host, opt = {}) {
    this.host = host;
    this.o = { axis: true, interactive: true, count: 110, ...opt };
    host.classList.add('chart');
    host.innerHTML = '<canvas></canvas><canvas class="x"></canvas>';
    [this.c, this.xc] = $$('canvas', host);
    this.g = this.c.getContext('2d');
    this.xg = this.xc.getContext('2d');
    this.bars = [];
    this.end = 0;
    this.n = this.o.count;
    this.ro = new ResizeObserver(() => this.size());
    this.ro.observe(host);
    this.theme = () => this.draw();
    document.addEventListener('desk-theme', this.theme);
    if (this.o.interactive) this.bind();
    S.clean.push(() => this.destroy());
  }
  destroy() { this.ro.disconnect(); document.removeEventListener('desk-theme', this.theme); }
  size() {
    const r = this.host.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    if (!r.width || !r.height) return;
    this.W = r.width; this.H = r.height;
    for (const c of [this.c, this.xc]) { c.width = r.width * d; c.height = r.height * d; c.getContext('2d').setTransform(d, 0, 0, d, 0, 0); }
    if (this.auto === undefined) this.n = Math.min(this.o.count, Math.max(30, Math.floor(r.width / 7)));
    this.draw();
  }
  set(d) {
    const follow = !this.bars.length || this.end >= this.bars.length;
    Object.assign(this, { bars: d.bars || [], zones: d.zones || [], lines: d.lines || [], levels: d.levels || [], prof: d.profile || null, panes: d.panes || [], marks: d.marks || [], ltp: d.ltp ?? null, walls: d.walls || null });
    if (follow || d.reset) this.end = this.bars.length + (this.o.axis ? 3 : 0);
    if (d.reset) this.n = Math.min(this.o.count, this.bars.length || 1);
    this.end = clamp(this.end, Math.min(10, this.bars.length), this.bars.length + this.n * 0.4);
    if (!this.W) this.size(); else this.draw();
  }
  view() { const a = Math.max(0, Math.floor(this.end - this.n)), z = Math.min(this.bars.length, Math.ceil(this.end)); return [a, z]; }
  geo() {
    const ax = this.o.axis, R = ax ? 64 : 4, B = ax ? 20 : 2, np = this.panes.length, ph = np ? Math.min(92, (this.H - B) * 0.2) : 0;
    return { R, B, ph, L: 0, T: 6, w: this.W - R, h: this.H - B - np * ph - 10 };
  }
  draw() {
    const g = this.g;
    if (!this.W) return;
    g.clearRect(0, 0, this.W, this.H);
    if (!this.bars.length) return;
    const G = (this.G = this.geo()), [a, z] = this.view(), vis = this.bars.slice(a, z);
    if (!vis.length) return;
    let lo = Math.min(...vis.map(b => b[3])), hi = Math.max(...vis.map(b => b[2]));
    const span0 = hi - lo || hi * 0.001;
    for (const l of this.lines) if (!l.free) for (let i = a; i < z; i++) { const v = l.v[i]; if (v !== null && v > lo - span0 * 0.4 && v < hi + span0 * 0.4) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    for (const v of [...this.zones.flatMap(x => [x.top, x.bot]), ...this.levels.map(l => l.p), this.ltp]) if (v && v > lo - span0 * 0.3 && v < hi + span0 * 0.3) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = (hi - lo) * 0.06 || hi * 0.001;
    lo -= pad; hi += pad;
    const cw = G.w / this.n, X = i => G.w - (this.end - i - 0.5) * cw, Y = p => G.T + G.h * (1 - (p - lo) / (hi - lo));
    Object.assign(this, { X, Y, lo, hi, cw });
    this.inv = y => hi - ((y - G.T) / G.h) * (hi - lo);
    const f = `${this.o.axis ? 11 : 10}px "JetBrains Mono", monospace`;
    g.font = f; g.textBaseline = 'middle'; g.lineWidth = 1;
    if (this.o.axis) this.axes(g, G, a, z);
    g.save(); g.beginPath(); g.rect(0, 0, G.w, G.T + G.h); g.clip();
    if (this.prof) this.drawProfile(g, G);
    for (const x of this.zones) this.drawZone(g, G, x);
    if (this.walls) this.drawWalls(g, G);
    const bw = Math.max(1, Math.min(14, cw * 0.66));
    for (let i = a; i < z; i++) {
      const b = this.bars[i], x = X(i), up = b[4] >= b[1];
      g.strokeStyle = g.fillStyle = up ? COL.up : COL.dn;
      g.beginPath(); g.moveTo(x, Y(b[2])); g.lineTo(x, Y(b[3])); g.stroke();
      const y0 = Y(Math.max(b[1], b[4])), h = Math.max(1, Math.abs(Y(b[1]) - Y(b[4])));
      g.fillRect(x - bw / 2, y0, bw, h);
    }
    for (const l of this.lines) this.path(g, l.v, a, z, Y, l.c, l.w || 1.4, l.dash);
    for (const m of this.marks) this.drawMark(g, m);
    this.put = [];
    for (const l of [...this.levels].sort((p, r) => r.p - p.p)) { const y = Y(l.p); g.strokeStyle = l.c; g.setLineDash(l.dash || [5, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(G.w, y); g.stroke(); g.setLineDash([]); if (l.t) { let ty = y - 8; while (this.put.some(p => Math.abs(p[1] - ty) < 13 && p[0] < 130)) ty += 15; this.put.push([6, ty]); this.note(g, l.t, 6, ty, l.c); } }
    if (this.o.axis) for (const x of this.zones) this.zoneNote(g, G, x);
    this.drawings?.forEach(d => this.drawDrawing(g, G, d));
    g.restore();
    this.panes.forEach((p, i) => this.drawPane(g, G, p, G.T + G.h + 10 + i * G.ph, a, z));
    if (this.ltp && this.o.axis) this.tag(g, G, Y(this.ltp), px(this.ltp), COL.ink, COL.bg);
    else if (this.ltp) { g.strokeStyle = COL.ink3; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(0, Y(this.ltp)); g.lineTo(G.w, Y(this.ltp)); g.stroke(); g.setLineDash([]); }
  }
  tag(g, G, y, t, bg, fg) { y = clamp(y, 9, G.T + G.h); g.fillStyle = bg; g.fillRect(G.w + 1, y - 9, G.R - 1, 18); g.fillStyle = fg; g.textAlign = 'left'; g.fillText(t, G.w + 6, y + 1); }
  axes(g, G, a, z) {
    const raw = (this.hi - this.lo) / Math.max(3, G.h / 60), p10 = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map(m => m * p10).find(s => s >= raw);
    g.textAlign = 'left';
    for (let p = Math.ceil(this.lo / st) * st; p < this.hi; p += st) { const y = this.Y(p); g.strokeStyle = COL.grid; g.beginPath(); g.moveTo(0, y); g.lineTo(G.w, y); g.stroke(); g.fillStyle = COL.ink3; g.fillText(fmt(p, st < 1 ? 2 : 0), G.w + 6, y); }
    g.textAlign = 'center';
    let last = -99, day = null;
    for (let i = a; i < z; i++) {
      const t = this.bars[i][0], d = Math.floor((t + 19800) / 86400), x = this.X(i), nd = d !== day;
      day = d;
      const daily = this.bars.length > 1 && this.bars[1][0] - this.bars[0][0] >= 80000;
      if (nd && !daily && i > a) { g.strokeStyle = COL.hair; g.beginPath(); g.moveTo(x - this.cw / 2, 0); g.lineTo(x - this.cw / 2, this.H - G.B); g.stroke(); }
      if (x - last < 74 || x < 30 || x > G.w - 20) continue;
      if (!daily && !nd && (Math.floor((t + 19800) / 60) % 30 || 0)) continue;
      last = x;
      g.fillStyle = nd ? COL.ink2 : COL.ink3;
      g.fillText(nd || daily ? dm(t) : hm(t), x, this.H - 9);
    }
  }
  drawZone(g, G, z) {
    const i = this.bars.findIndex(b => b[0] >= z.t), x = Math.max(0, i < 0 ? 0 : this.X(i) - this.cw / 2), y = this.Y(z.top), h = Math.max(2, this.Y(z.bot) - y), c = z.bull ? COL.up : COL.dn, r = z.status === 'RETESTED';
    g.globalAlpha = r ? 0.1 : z.status === 'IN_ZONE' ? 0.3 : 0.19; g.fillStyle = c; g.fillRect(x, y, G.w - x, h);
    g.globalAlpha = r ? 0.45 : 0.95; g.strokeStyle = c; g.setLineDash(r ? [4, 4] : []); g.strokeRect(x + 0.5, y + 0.5, G.w - x, h); g.setLineDash([]);
    g.globalAlpha = 1;
    g.globalAlpha = 1;
  }
  /** Text that stays readable over candles. */
  note(g, t, x, y, c) { g.textAlign = 'left'; g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = COL.bg; g.strokeText(t, x, y); g.lineWidth = 1; g.fillStyle = c; g.fillText(t, x, y); }
  zoneNote(g, G, z) {
    const i = this.bars.findIndex(b => b[0] >= z.t), x = Math.max(6, (i < 0 ? 0 : this.X(i)) + this.cw * 5), y = this.Y((z.top + z.bot) / 2);
    if (G.w - x < 110 || y < 0 || y > G.T + G.h || this.put.some(p => Math.abs(p[0] - x) < 130 && Math.abs(p[1] - y) < 14)) return;
    this.put.push([x, y]);
    this.note(g, `${z.bull ? 'Buy' : 'Sell'} zone, ${{ RETESTED: 'retested', IN_ZONE: 'price inside' }[z.status] || 'untested'}`, x, y, z.bull ? COL.up : COL.dn);
  }
  drawProfile(g, G) {
    const p = this.prof, m = Math.max(...p.up.map((u, i) => u + p.dn[i])) || 1, W = G.w * (this.o.axis ? 0.17 : 0.2);
    p.up.forEach((u, i) => {
      const y1 = this.Y(p.lo + i * p.step), y0 = this.Y(p.lo + (i + 1) * p.step), pr = p.lo + (i + 0.5) * p.step, inV = pr >= p.val && pr <= p.vah, d = p.dn[i], a = (W * u) / m, b = (W * d) / m, h = Math.max(1, y1 - y0 - 1);
      g.globalAlpha = inV ? 0.42 : 0.2;
      g.fillStyle = COL.up; g.fillRect(G.w - a, y0, a, h);
      g.fillStyle = COL.dn; g.fillRect(G.w - a - b, y0, b, h);
    });
    g.globalAlpha = 1;
  }
  drawWalls(g, G) {
    const m = Math.max(...this.walls.flatMap(w => [w[1], w[2]])) || 1, W = G.w * 0.2;
    for (const [k, p, c] of this.walls) { if (k < this.lo || k > this.hi) continue; const y = this.Y(k); g.globalAlpha = 0.5; g.fillStyle = COL.up; g.fillRect(0, y - 5, (W * p) / m, 4); g.fillStyle = COL.dn; g.fillRect(0, y + 1, (W * c) / m, 4); }
    g.globalAlpha = 1;
  }
  drawMark(g, m) { const x = this.X(m.i); if (x < -9 || !this.bars[m.i]) return; const b = this.bars[m.i], y = m.up ? this.Y(b[3]) + 9 : this.Y(b[2]) - 9, s = m.up ? -1 : 1; g.fillStyle = m.c || (m.up ? COL.up : COL.dn); g.beginPath(); g.moveTo(x, y + s * 5); g.lineTo(x - 5, y - s * 4); g.lineTo(x + 5, y - s * 4); g.fill(); }
  path(g, v, a, z, Y, c, w, dash) { g.strokeStyle = c; g.lineWidth = w; g.setLineDash(dash || []); g.beginPath(); let on = false; for (let i = Math.max(0, a - 1); i < Math.min(v.length, z + 1); i++) { if (v[i] === null || v[i] === undefined) { on = false; continue; } const x = this.X(i), y = Y(v[i]); on ? g.lineTo(x, y) : g.moveTo(x, y); on = true; } g.stroke(); g.lineWidth = 1; g.setLineDash([]); }
  drawPane(g, G, p, top, a, z) {
    const h = G.ph - 12, vals = p.series.flatMap(s => s.v.slice(a, z)).filter(v => v !== null && v !== undefined);
    if (!vals.length) return;
    let lo = p.lo ?? Math.min(...vals, 0), hi = p.hi ?? Math.max(...vals, 0);
    if (hi === lo) hi = lo + 1;
    const Y = v => top + 10 + (h - 10) * (1 - (v - lo) / (hi - lo));
    g.strokeStyle = COL.hair; g.beginPath(); g.moveTo(0, top); g.lineTo(this.W, top); g.stroke();
    for (const l of p.guides || []) { g.strokeStyle = COL.hair; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(0, Y(l)); g.lineTo(G.w, Y(l)); g.stroke(); g.setLineDash([]); g.fillStyle = COL.ink3; g.textAlign = 'left'; g.fillText(l, G.w + 6, Y(l)); }
    g.save(); g.beginPath(); g.rect(0, top, G.w, h + 2); g.clip();
    for (const s of p.series) {
      if (s.bars) for (let i = a; i < z; i++) { const v = s.v[i]; if (v === null || v === undefined) continue; g.fillStyle = s.dir ? (s.dir[i] ? COL.up : COL.dn) : v >= 0 ? COL.up : COL.dn; g.globalAlpha = 0.5; const y = Y(v), y0 = Y(0), w = Math.max(1, this.cw * 0.66); g.fillRect(this.X(i) - w / 2, Math.min(y, y0), w, Math.max(1, Math.abs(y0 - y))); g.globalAlpha = 1; }
      else this.path(g, s.v, a, z, Y, s.c, 1.3);
    }
    g.fillStyle = COL.ink2; g.textAlign = 'left'; g.fillText(p.name, 6, top + 9);
    g.restore();
  }
  drawDrawing(g, G, d) {
    const at = p => [this.X(this.iOf(p.t)), this.Y(p.p)];
    g.strokeStyle = COL.amber; g.lineWidth = 1.6;
    g.beginPath();
    if (d.k === 'h') { const y = this.Y(d.a.p); g.moveTo(0, y); g.lineTo(G.w, y); } else if (d.b) { const [x0, y0] = at(d.a), [x1, y1] = at(d.b); g.moveTo(x0, y0); g.lineTo(x1, y1); if (d.k === 't' && x1 !== x0) g.lineTo(x1 + (x1 - x0) * 4, y1 + (y1 - y0) * 4); }
    g.stroke(); g.lineWidth = 1;
    if (d.k === 'h') { g.fillStyle = COL.amber; g.textAlign = 'left'; g.fillText(px(d.a.p), 6, this.Y(d.a.p) - 8); }
  }
  iOf(t) { let lo = 0, hi = this.bars.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; this.bars[m][0] < t ? (lo = m + 1) : (hi = m); } return lo; }
  at(e) { const r = this.host.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, i = clamp(Math.round(this.end - 0.5 - (this.G.w - x) / this.cw), 0, this.bars.length - 1); return { x, y, i, t: this.bars[i][0], p: this.inv(y) }; }
  cross(e) {
    const g = this.xg;
    g.clearRect(0, 0, this.W, this.H);
    if (!e || !this.G || !this.bars.length) { this.o.onHover?.(null); return; }
    const h = this.at(e), G = this.G, b = this.bars[h.i], x = this.X(h.i);
    g.font = '11px "JetBrains Mono", monospace'; g.textBaseline = 'middle';
    g.strokeStyle = COL.ink3; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, this.H - G.B); if (h.y < G.T + G.h) { g.moveTo(0, h.y); g.lineTo(G.w, h.y); } g.stroke(); g.setLineDash([]);
    if (this.o.axis) { if (h.y < G.T + G.h) this.tag(g, G, h.y, px(h.p), COL.ink2, COL.bg); const t = F_DT.format(b[0] * 1000), w = g.measureText(t).width + 12; g.fillStyle = COL.ink2; const tx = clamp(x - w / 2, 0, G.w - w); g.fillRect(tx, this.H - 19, w, 18); g.fillStyle = COL.bg; g.textAlign = 'left'; g.fillText(t, tx + 6, this.H - 9); }
    this.o.onHover?.(b, h.i);
  }
  bind() {
    const h = this.host, pts = new Map();
    let drag = null, pinch = null;
    h.addEventListener('wheel', e => { e.preventDefault(); const f = Math.exp(clamp(e.deltaY, -80, 80) * 0.0035), r = h.getBoundingClientRect(), fx = 1 - clamp((e.clientX - r.left) / this.G.w, 0, 1); if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.pan(-e.deltaX / this.cw); else this.zoom(f, fx); }, { passive: false });
    h.addEventListener('pointerdown', e => { pts.set(e.pointerId, e); h.setPointerCapture(e.pointerId); if (this.tool) { this.place(this.at(e)); return; } drag = { x: e.clientX, end: this.end, moved: false }; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.abs(a.clientX - b.clientX) || 1, n: this.n }; } });
    h.addEventListener('pointermove', e => { if (pts.has(e.pointerId)) pts.set(e.pointerId, e); if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; this.auto = false; this.n = clamp((pinch.n * pinch.d) / (Math.abs(a.clientX - b.clientX) || 1), 15, this.bars.length + 20); this.draw(); return; } if (drag && this.cw) { const dx = e.clientX - drag.x; if (Math.abs(dx) > 3) drag.moved = true; if (drag.moved) { this.end = clamp(drag.end - dx / this.cw, 10, this.bars.length + this.n * 0.4); this.draw(); } } if (this.pend) { this.pend.b = this.at(e); this.draw(); } this.cross(e); });
    const up = e => { if (drag && !drag.moved && e.type === 'pointerup' && this.o.onClick) this.o.onClick(this.at(e)); pts.delete(e.pointerId); drag = null; if (pts.size < 2) pinch = null; };
    h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    h.addEventListener('pointerleave', () => this.cross(null));
    h.addEventListener('dblclick', () => { this.end = this.bars.length + 3; this.n = Math.min(this.o.count, this.bars.length); this.draw(); });
    h.tabIndex = 0;
    h.addEventListener('keydown', e => { const k = { ArrowLeft: () => this.pan(-this.n * 0.1), ArrowRight: () => this.pan(this.n * 0.1), '+': () => this.zoom(0.8, 0), '=': () => this.zoom(0.8, 0), '-': () => this.zoom(1.25, 0) }[e.key]; if (k) { e.preventDefault(); k(); } });
  }
  pan(d) { this.end = clamp(this.end + d, 10, this.bars.length + this.n * 0.4); this.draw(); }
  zoom(f, fx) { this.auto = false; const n = clamp(this.n * f, 15, this.bars.length + 20); this.end = clamp(this.end + (n - this.n) * fx, 10, this.bars.length + n * 0.4); this.n = n; this.draw(); }
  place(p) { const a = { t: p.t, p: p.p }; if (this.tool === 'h') { this.drawings.push({ k: 'h', a }); this.done(); } else if (!this.pend) { this.pend = { k: this.tool, a, b: a }; this.drawings.push(this.pend); } else { this.pend.b = a; this.pend = null; this.done(); } this.draw(); }
  done() { this.tool = null; this.o.onDraw?.(this.drawings); }
}

/* ---- pop-up chart for any symbol ---- */
async function sheet(s, tf = '5m') {
  const d = $('#sheet');
  d.innerHTML = `<header><div><h2>${esc(s)}</h2><p id="shSub">Loading</p></div>${seg('stf', [['3m', '3m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h'], ['1d', '1D']], tf)}<button type="button" class="btn" id="shX">Close</button></header><div class="sh-c"></div><footer><p id="shHov"></p><nav>${[['charts', 'Full chart'], ['options', 'Options'], ['oi-flow', 'OI Flow'], ['liquidity', 'Liquidity'], ['radar', 'Radar']].map(([v, l]) => `<a class="btn" href="/app/${v}?s=${encodeURIComponent(s)}">${l}</a>`).join('')}</nav></footer>`;
  if (!d.open) d.showModal();
  $('#shX').onclick = () => d.close();
  const c = new Chart($('.sh-c', d), { onHover: b => ($('#shHov').innerHTML = b ? ohlc(b) : '') });
  const get = async t => {
    try {
      const r = await api(`chart/${encodeURIComponent(s)}?tf=${t}`);
      $('#shSub').innerHTML = `${esc(r.name)} <b>${px(r.ltp)}</b> ${pct(r.chg)}`;
      c.set({ bars: r.bars, zones: r.blocks, profile: r.profile, ltp: r.ltp, reset: true, lines: t === '1d' ? [] : [{ v: Ind.vwap(r.bars), c: COL.vwap }] });
    } catch (e) { $('#shSub').textContent = e.message; }
  };
  onSeg(d, 'stf', get);
  get(tf);
}
const ohlc = b => `${F_DT.format(b[0] * 1000)}  O ${px(b[1])}  H ${px(b[2])}  L ${px(b[3])}  C <b class="${dir(b[4] - b[1])}">${px(b[4])}</b>${b[5] ? `  Vol ${big(b[5])}` : ''}`;
