import { clamp, lerp, smooth } from '../core/math.js';
import { spots, rampAt } from './spots.js';
// The map as numbers: ground heights, roads as curves, and quick answers to "what is under this point?". Used by the game and by the builder worker.
export const N = 4096, CELL = 4, HALF = 8192, APRON = 5;
const gun = async (u, tick) => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); const ds = new DecompressionStream('gzip'); return new Uint8Array(await new Response(r.body.pipeThrough(ds)).arrayBuffer()); };
export async function loadHeights(base) {
  const b = await gun(base + 'height.bin'), n = N, T = n * n, H = new Uint16Array(T); let p = 0;
  for (let i = 0; i < n; i++) {
    const up = p - n; let L = i ? H[up] : 0, C = L;
    for (let j = 0; j < n; j++, p++) {
      const z = b[p] | (b[T + p] << 8), e = (z >>> 1) ^ -(z & 1); let pr;
      if (i === 0) pr = L; else { const t = H[up + j]; pr = C >= (L > t ? L : t) ? (L < t ? L : t) : C <= (L < t ? L : t) ? (L > t ? L : t) : L + t - C; C = t; }
      L = H[p] = (pr + ((e << 16) >> 16)) & 0xffff;
    }
  }
  return H;
}
export class World {
  constructor(base = 'data/') { this.base = base; }
  async load(H) {
    this.H = H || await loadHeights(this.base); const [meta, rb] = await Promise.all([fetch(this.base + 'world.json').then(r => r.json()), gun(this.base + 'roads.bin')]);
    this.meta = meta; const tot = meta.roads.reduce((a, r) => a + r.n, 0), I = new Int32Array(rb.buffer, 0, tot * 3), K = rb.subarray(tot * 12); let o = 0; this.roads = [];
    for (const [id, m] of meta.roads.entries()) { const P = new Float64Array(m.n * 3); let a = 0, b = 0, c = 0; for (let i = 0; i < m.n; i++) { a += I[(o + i) * 3]; b += I[(o + i) * 3 + 1]; c += I[(o + i) * 3 + 2]; P[i * 3] = a / 100; P[i * 3 + 1] = b / 100; P[i * 3 + 2] = c / 100; } this.roads.push(this.curve(id, m, P, K.subarray(o, o + m.n))); o += m.n; }
    this.index(); return this;
  }
  curve(id, m, P, K) {
    // Catmull-Rom through the stored points, one sample every 2 m
    const n = m.n, S = (n - 1) * 3 + 1, r = { id, name: m.name, cls: m.cls, reg: m.reg, hw: m.hw, sh: m.sh, n: S, ds: 2, nodes: m.nodes, x: new Float64Array(S), y: new Float32Array(S), z: new Float64Array(S), tx: new Float32Array(S), tz: new Float32Array(S), k: new Float32Array(S), e: new Float32Array(S), s: new Float32Array(S), kind: new Uint8Array(S), low: new Float32Array(S) };
    const at = (i, c) => P[clamp(i, 0, n - 1) * 3 + c];
    for (let i = 0; i < S; i++) { const j = Math.min(n - 2, i / 3 | 0), t = i / 3 - j; for (const [c, a] of [[0, r.x], [1, r.y], [2, r.z]]) { const p0 = at(j - 1, c), p1 = at(j, c), p2 = at(j + 1, c), p3 = at(j + 2, c); a[i] = .5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t); } r.kind[i] = K[Math.min(n - 1, Math.round(i / 3))]; }
    for (let i = 0; i < S; i++) { const a = Math.max(0, i - 1), b = Math.min(S - 1, i + 1), dx = r.x[b] - r.x[a], dz = r.z[b] - r.z[a], l = Math.hypot(dx, dz) || 1; r.tx[i] = dx / l; r.tz[i] = dz / l; if (i) r.s[i] = r.s[i - 1] + Math.hypot(r.x[i] - r.x[i - 1], r.z[i] - r.z[i - 1]); }
    const k0 = new Float32Array(S); for (let i = 1; i < S - 1; i++) { const c = r.tx[i - 1] * r.tz[i + 1] - r.tz[i - 1] * r.tx[i + 1]; k0[i] = Math.asin(clamp(c, -1, 1)) / Math.max(.5, r.s[i + 1] - r.s[i - 1]); }
    const W = 5; for (let i = 0; i < S; i++) { let a = 0, w = 0; for (let j = -W; j <= W; j++) { const q = clamp(i + j, 0, S - 1), g = 1 - Math.abs(j) / (W + 1); a += k0[q] * g; w += g; } r.k[i] = a / w; }
    const mx = /street|alley|avenue/.test(m.cls) ? .012 : m.cls === 'high' || m.cls === 'exp' ? .05 : m.cls === 'gravel' || m.cls === 'dirt' ? .035 : .068; for (let i = 0; i < S; i++) r.e[i] = mx * Math.tanh(r.k[i] * 46);
    r.len = r.s[S - 1]; return r;
  }
  index() {
    // buckets of 32 m listing the road samples near each spot
    this.bk = new Map(); for (const r of this.roads) for (let i = 0; i < r.n; i += 2) { const cx = Math.floor(r.x[i] / 32), cz = Math.floor(r.z[i] / 32), key = cx * 4096 + cz; let l = this.bk.get(key); if (!l) this.bk.set(key, l = []); l.push(r.id, i); }
    this.pads = this.meta.pads || []; this.join(); this.spots = spots(this);
  }
  // where roads meet or overlap, the smaller one takes the height of the bigger one and dips a finger's width under it
  join() {
    const RK = { exp: 9, high: 8, avenue: 7, touge: 6, country: 6, street: 5, lane: 4, alley: 3, gravel: 2, dirt: 1 }; for (const r of this.roads) r.rank = (RK[r.cls] || 0) * 100 - r.id;
    for (const r of [...this.roads].sort((a, b) => b.rank - a.rank)) { const tgt = new Float32Array(r.n), on = new Uint8Array(r.n); let any = 0; for (let i = 0; i < r.n; i++) { const o = this.over(r, i, r.x[i], r.z[i], r.y[i], .3, 1); if (o) { tgt[i] = this.deck(o.r, o.i, o.t, o.u) - r.y[i]; on[i] = 1; any = 1; } } if (!any) continue;
      const W = 14, d = new Float32Array(r.n); for (let i = 0; i < r.n; i++) { if (on[i]) { d[i] = tgt[i]; r.low[i] = .04; continue; } let w = 0, v = 0; for (let j = 1; j <= W; j++) for (const q of [i - j, i + j]) if (q >= 0 && q < r.n && on[q]) { const k = 1 - smooth(0, W + 1, j); if (k > w) { w = k; v = tgt[q]; } } d[i] = v * w; r.low[i] = w > .8 ? .04 * (w - .8) * 5 : 0; } for (let i = 0; i < r.n; i++) { r.y[i] += d[i]; if (on[i]) r.e[i] *= .3; } }
  }
  // is this point on top of another road (or another stretch of the same one)? big = only roads that rank higher
  over(r, i, x, z, y, m = .3, big = 0) {
    let best = null, bd = 1e9; const cx = Math.floor(x / 32), cz = Math.floor(z / 32); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = this.bk.get((cx + a) * 4096 + cz + b); if (l) for (let k = 0; k < l.length; k += 2) { const q = this.roads[l[k]], j = l[k + 1]; if (q === r ? Math.abs(j - i) < 26 || big && j > i : big && q.rank < r.rank) continue; const dx = x - q.x[j], dz = z - q.z[j], d = dx * dx + dz * dz, lim = q.hw + q.sh + m + 1.2; if (d > lim * lim || Math.abs(y - q.y[j]) > 2.6 || d >= bd) continue; bd = d; best = [q, j]; } }
    if (!best) return null; const [q, j] = best, al = (x - q.x[j]) * q.tx[j] + (z - q.z[j]) * q.tz[j], f = clamp(j + al / 2, 0, q.n - 1.001), k = f | 0, u = -(x - q.x[j]) * q.tz[j] + (z - q.z[j]) * q.tx[j]; if (Math.abs(u) > q.hw + q.sh + m || al < -2.2 && j === 0 || al > 2.2 && j >= q.n - 2) return null; return { r: q, i: k, t: f - k, u };
  }
  pad(x, z, m = 0) { for (const p of this.pads) { const dx = x - p.x, dz = z - p.z, l = dx * p.tx + dz * p.tz, c = -dx * p.tz + dz * p.tx; if (Math.abs(l) < p.a + m && Math.abs(c) < p.b + m) return { p, l, c, y: p.y + l * p.g }; } return null; }
  // plain ground, exactly as the triangles of the terrain mesh run
  ground(x, z) {
    const u = clamp((x + HALF) / CELL - .5, 0, N - 1.001), v = clamp((z + HALF) / CELL - .5, 0, N - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, p = j * N + i, H = this.H, h10 = H[p + 1], h01 = H[p + N];
    const q = a + b < 1 ? H[p] + (h10 - H[p]) * a + (h01 - H[p]) * b : H[p + N + 1] + (h01 - H[p + N + 1]) * (1 - a) + (h10 - H[p + N + 1]) * (1 - b); return q / 32 - 64;
  }
  // closest road; y picks the deck when one road runs over another
  near(x, z, R = 30, y) {
    let best = null, bd = R * R, cx = Math.floor(x / 32), cz = Math.floor(z / 32), w = Math.ceil(R / 32);
    for (let a = -w; a <= w; a++) for (let b = -w; b <= w; b++) { const l = this.bk.get((cx + a) * 4096 + cz + b); if (l) for (let k = 0; k < l.length; k += 2) { const r = this.roads[l[k]], i = l[k + 1], dx = x - r.x[i], dz = z - r.z[i]; let d = dx * dx + dz * dz; if (y !== undefined) { const dy = y - r.y[i]; if (dy < -2.5) d += 400; else if (dy > 6) d += 100; } if (d < bd) { bd = d; best = best || {}; best.r = r; best.i = i; } } }
    if (!best) return null; const r = best.r; let i = best.i, bestT = 0, bu = 0, bd2 = 1e18, bi = i;
    for (let j = Math.max(0, i - 2); j < Math.min(r.n - 1, i + 2); j++) { const ex = r.x[j + 1] - r.x[j], ez = r.z[j + 1] - r.z[j], l2 = ex * ex + ez * ez || 1, t = clamp(((x - r.x[j]) * ex + (z - r.z[j]) * ez) / l2), px = x - r.x[j] - ex * t, pz = z - r.z[j] - ez * t, d = px * px + pz * pz; if (d < bd2) { bd2 = d; bi = j; bestT = t; const tx = lerp(r.tx[j], r.tx[j + 1], t), tz = lerp(r.tz[j], r.tz[j + 1], t); bu = Math.sign(-tz * px + tx * pz) * Math.sqrt(d); } }
    return { r, i: bi, t: bestT, u: bu, s: lerp(r.s[bi], r.s[bi + 1], bestT), f: bi + bestT };
  }
  deck(r, i, t, u) { const y = lerp(r.y[i], r.y[i + 1], t), e = lerp(r.e[i], r.e[i + 1], t), c = Math.max(-r.hw - .4, Math.min(r.hw + .4, u)); return y - e * u - .017 * Math.abs(c) * (1 - Math.min(1, Math.abs(e) * 16)); }
  deckAt(r, i, u) { return this.deck(r, Math.min(i, r.n - 2), i >= r.n - 1 ? 1 : 0, u); }
  at(r, s, u = 0) { let i = clamp(s / r.len * (r.n - 1), 0, r.n - 1.001) | 0; while (i > 0 && r.s[i] > s) i--; while (i < r.n - 2 && r.s[i + 1] < s) i++; const t = clamp((s - r.s[i]) / (r.s[i + 1] - r.s[i] || 1)), tx = lerp(r.tx[i], r.tx[i + 1], t), tz = lerp(r.tz[i], r.tz[i + 1], t); return { x: lerp(r.x[i], r.x[i + 1], t) - tz * u, z: lerp(r.z[i], r.z[i + 1], t) + tx * u, y: this.deck(r, i, t, u), tx, tz, k: r.k[i], i, t }; }
  // Where a wheel would touch: { y, on: 'road' | 'side' | 'land', road, u, s }
  surface(x, z, y) {
    const g = this.ground(x, z), n = this.near(x, z, 16, y), pd = this.pads.length ? this.pad(x, z) : null; if (pd && (!n || Math.abs(n.u) > n.r.hw + .3) && (y === undefined || y > pd.y - 3)) return { y: pd.y, on: 'road', road: { cls: pd.p.k === 3 ? 'gravel' : 'pad' }, u: 0, s: 0, pad: pd.p }; if (this.ramps) { const h = rampAt(this, x, z); if (h !== null && (y === undefined || y > h - 2)) return { y: Math.max(h, g), on: 'road', road: { cls: 'pad' }, u: 0, s: 0, ramp: 1 }; } if (!n) return { y: g, on: 'land' };
    const r = n.r, half = r.hw + r.sh, au = Math.abs(n.u), kd = r.kind[n.i], town = /street|alley|avenue/.test(r.cls), over = y === undefined || y > this.deck(r, n.i, n.t, 0) - 3;
    if (au <= half + (kd ? .6 : 0) && (over || kd === 0)) return { y: this.deck(r, n.i, n.t, n.u), on: au <= r.hw + .15 ? 'road' : 'side', road: r, u: n.u, s: n.s, near: n, kind: kd };
    if (town && kd === 0 && au < half + 9 && over) { const pw = r.cls === 'avenue' ? 3.6 : r.cls === 'alley' ? .8 : 2.6; return { y: this.deck(r, n.i, n.t, Math.sign(n.u) * half) + (au < half + 9 ? .13 : 0), on: 'road', road: { cls: 'pad' }, u: n.u, s: n.s, near: n, kerb: au < half + pw }; }
    if (kd === 0 && au < half + APRON) { const ed = this.deck(r, n.i, n.t, Math.sign(n.u) * half) - .03; return { y: lerp(ed, g, smooth(0, 1, (au - half) / APRON)), on: 'land', road: r, u: n.u, s: n.s, near: n }; }
    return { y: g, on: 'land', road: r, u: n.u, s: n.s, near: n };
  }
}
