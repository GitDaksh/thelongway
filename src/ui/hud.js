import { clamp, V } from '../core/math.js';
// What is on screen while driving: speed, gear, revs, a small live map, the score of the moment and short messages.
export const el = (tag, cls, html, on) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; if (on) e.addEventListener('click', on); return e; };
const keycap = k => `<kbd>${k}</kbd>`;
export class Hud {
  constructor(root, world) {
    this.w = world; this.root = root; const h = this.h = el('div', 'hud'); root.append(h);
    h.innerHTML = `<div class="speed"><canvas width="360" height="360"></canvas><div class="num"><b>0</b><span>km/h</span></div><div class="gear">1</div></div><div class="map"><canvas width="400" height="400"></canvas><div class="where"></div></div><div class="score"><div class="pts"></div><div class="lab"></div><div class="bar"><i></i></div></div><div class="msg"></div><div class="hint"></div><div class="toast"></div><div class="cash"></div>`;
    const q = s => h.querySelector(s); this.dial = q('.speed canvas').getContext('2d'); this.num = q('.num b'); this.gear = q('.gear'); this.mc = q('.map canvas').getContext('2d'); this.where = q('.where'); this.sc = { box: q('.score'), pts: q('.pts'), lab: q('.lab'), bar: q('.bar i') }; this.msgE = q('.msg'); this.hintE = q('.hint'); this.toastE = q('.toast'); this.cashE = q('.cash'); this.c = {}; this.t = 0; this.toasts = [];
  }
  text(k, e, v) { if (this.c[k] !== v) { this.c[k] = v; e.textContent = v; } }
  html(k, e, v) { if (this.c[k] !== v) { this.c[k] = v; e.innerHTML = v; } }
  show(v) { this.h.classList.toggle('off', !v); }
  update(dt, g) {
    const s = g.sim; this.t += dt; const kmh = Math.abs(s.speed * 3.6) | 0; this.text('n', this.num, kmh); this.text('g', this.gear, s.gear < 0 ? 'R' : s.speed < .5 && s.thr < .05 ? 'N' : s.gear); this.dd = (this.dd || 0) + dt; if (this.dd > .033) { this.dd = 0; this.rev(s); } this.md = (this.md || 0) + dt; if (this.md > .05) { this.md = 0; this.map(g); }
    if (this.toasts.length && !this.busy) { this.busy = 1; const t = this.toasts.shift(); this.toastE.innerHTML = t; this.toastE.classList.add('on'); setTimeout(() => { this.toastE.classList.remove('on'); setTimeout(() => this.busy = 0, 350); }, 2600); }
  }
  toast(h) { if (this.toasts.length < 5) this.toasts.push(h); }
  hint(keys, text) { const v = keys === null ? '' : (keys || []).map(keycap).join('') + `<span>${text}</span>`; this.html('hint', this.hintE, v); this.hintE.classList.toggle('on', !!v); }
  message(t, sub = '', time = 2.4) { this.msgE.innerHTML = `<b>${t}</b>${sub ? `<span>${sub}</span>` : ''}`; this.msgE.classList.remove('on'); void this.msgE.offsetWidth; this.msgE.classList.add('on'); clearTimeout(this.mt); this.mt = setTimeout(() => this.msgE.classList.remove('on'), time * 1000); }
  place(n, sub) { this.html('where', this.where, `<b>${n}</b>${sub ? `<span>${sub}</span>` : ''}`); }
  score(on, pts, lab, f) { this.sc.box.classList.toggle('on', on); if (!on) return; this.text('sp', this.sc.pts, Math.round(pts).toLocaleString('en-IN')); this.text('sl', this.sc.lab, lab); const w = Math.round(clamp(f) * 100); if (this.c.sf !== w) { this.c.sf = w; this.sc.bar.style.transform = `scaleX(${w / 100})`; } }
  rev(s) {
    const c = this.dial, R = 150, a0 = Math.PI * .78, a1 = Math.PI * 1.86, f = clamp(s.rpm / (s.d.red * 1.04)); c.clearRect(0, 0, 360, 360); c.lineCap = 'butt'; const arc = (a, b, w, col) => { c.beginPath(); c.arc(180, 180, R, a, b); c.lineWidth = w; c.strokeStyle = col; c.stroke(); }; arc(a0, a1, 9, 'rgba(255,255,255,.16)'); const red = a0 + (a1 - a0) * .92; arc(red, a1, 9, 'rgba(255,70,60,.6)'); const e = a0 + (a1 - a0) * f; arc(a0, Math.min(e, red), 9, '#fff'); if (e > red) arc(red, e, 9, '#ff4a3d'); c.fillStyle = 'rgba(255,255,255,.55)'; for (let i = 0; i <= s.d.red / 1000; i++) { const a = a0 + (a1 - a0) * i * 1000 / (s.d.red * 1.04); c.save(); c.translate(180 + Math.cos(a) * (R - 13), 180 + Math.sin(a) * (R - 13)); c.rotate(a); c.fillRect(-9, -1.5, 9, 3); c.restore(); }
    if (s.d.turbo) { const b = clamp(s.boost / s.d.turbo); c.beginPath(); c.arc(180, 180, R - 32, a0, a0 + (a1 - a0) * .38 * b); c.lineWidth = 4; c.strokeStyle = '#6fd3ff'; c.stroke(); }
  }
  map(g) {
    const c = this.mc, s = g.sim, cam = g.R.cam, S = 200, k = this.zoom = (this.zoom || .42) + ((s.speed > 40 ? .26 : .42) - (this.zoom || .42)) * .05, px = s.p[0], pz = s.p[2], yaw = Math.atan2(cam.fwd[0], -cam.fwd[2]); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, 400, 400); c.save(); c.beginPath(); c.arc(S, S, 196, 0, 7); c.clip(); c.fillStyle = 'rgba(14,18,24,.52)'; c.fillRect(0, 0, 400, 400); c.translate(S, S + 40); c.rotate(-yaw); c.scale(k, k); c.translate(-px, -pz); const reach = 560 / k * .5 + 60; c.lineCap = 'round'; c.lineJoin = 'round';
    const segs = this.near(px, pz, reach); for (const [w, col] of [[15, 'rgba(0,0,0,.35)'], [9, '#e9edf2']]) { c.lineWidth = w / k * .55; c.strokeStyle = col; c.beginPath(); for (const [r, a, b] of segs) { c.moveTo(r.x[a], r.z[a]); for (let i = a + 4; i < b; i += 4) c.lineTo(r.x[i], r.z[i]); c.lineTo(r.x[b], r.z[b]); } c.stroke(); }
    if (g.route) { c.lineWidth = 9 / k * .6; c.strokeStyle = '#ffb12b'; c.beginPath(); g.route.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke(); }
    for (const m of g.marks || []) { const dx = m.p[0] - px, dz = m.p[2] - pz; if (dx * dx + dz * dz > reach * reach) continue; c.save(); c.translate(m.p[0], m.p[2]); c.rotate(yaw); c.scale(1 / k, 1 / k); c.fillStyle = m.col || '#ff5a4d'; c.beginPath(); c.arc(0, 0, m.r || 9, 0, 7); c.fill(); if (m.ch) { c.fillStyle = '#fff'; c.font = '700 15px Barlow, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(m.ch, 0, 1); } c.restore(); }
    const f = [Math.sin(yaw), -Math.cos(yaw)]; c.restore(); c.save(); c.translate(S, S + 40); const hd = Math.atan2(2 * (s.q[3] * s.q[1] + s.q[0] * s.q[2]), 1 - 2 * (s.q[1] ** 2 + s.q[0] ** 2)); c.rotate(-hd - yaw); c.fillStyle = '#ff4a3d'; c.strokeStyle = '#fff'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, -17); c.lineTo(11, 13); c.lineTo(0, 7); c.lineTo(-11, 13); c.closePath(); c.fill(); c.stroke(); c.restore();
  }
  near(x, z, R) { const w = this.w; if (!this.seg) { this.seg = new Map(); for (const r of w.roads) for (let a = 0; a < r.n - 1; a += 40) { const b = Math.min(r.n - 1, a + 40), k = Math.floor(r.x[a] / 512) * 1000 + Math.floor(r.z[a] / 512); let l = this.seg.get(k); if (!l) this.seg.set(k, l = []); l.push([r, a, b]); } } const o = [], n = Math.ceil((R + 80) / 512), cx = Math.floor(x / 512), cz = Math.floor(z / 512); for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const l = this.seg.get((cx + i) * 1000 + cz + j); if (l) o.push(...l); } return o; }
}
