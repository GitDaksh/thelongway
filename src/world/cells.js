import { clamp, lerp, smooth, hash2, vnoise, rng } from '../core/math.js';
import { APRON } from './data.js';
import { Mesh } from './mesh.js';
import { roadside, TOWN, PAVE } from './roadside.js';
import { planSigns } from './signs.js';
// Builds the world in 256 m squares: road surface, verges, rails, walls, posts, wires and the list of trees.
export const CS = 256;
export const L = { grass: 0, forest: 1, rockA: 2, rockB: 3, gravel: 4, dirt: 5, snow: 6, sand: 7, salt: 8, litter: 9, concrete: 10, rockC: 11, plain: 12, metal: 13, wood: 14, stone: 15 };
const JP = r => r <= 5, WHITE = [.86, .86, .84];
export const MODELS = { cedar: [0, 1, 2], cherry: [3, 4, 5], broad: [6, 7], maple: [8, 9], pine: [10, 11], redwood: [12, 13], bush: [14, 15], fern: [16] };
// road looks: 1 yellow centre + white edges, 2 dashed white + edges, 3 double yellow + edges, 4 motorway, 5 dashes only, 0 none
export const markOf = r => r.cls === 'gravel' || r.cls === 'dirt' ? 0 : r.cls === 'high' || r.cls === 'exp' || r.cls === 'avenue' ? 4 : r.cls === 'alley' ? 0 : r.cls === 'lane' ? 5 : JP(r.reg) ? 1 : r.reg >= 14 ? 3 : 2;
export const surfOf = r => r.cls === 'gravel' ? 1 : r.cls === 'dirt' ? 2 : 0;
export class Builder {
  constructor(world, maps) {
    this.w = world; this.maps = maps; this.info = new Map(); this.byCell = new Map(); this.lamps = []; this.solids = []; this.signAt = planSigns(world).at;
    for (const r of world.roads) { let a = 0, key = this.key(r.x[0], r.z[0]); for (let i = 1; i <= r.n - 1; i++) { const k = i < r.n - 1 ? this.key(r.x[i], r.z[i]) : -1; if (k !== key) { this.put(key, r, a, Math.min(i, r.n - 1)); a = i; key = k; } } }
  }
  key(x, z) { return (Math.floor(x / CS) + 64) * 256 + Math.floor(z / CS) + 64; }
  put(k, r, a, b) { if (b <= a) return; let l = this.byCell.get(k); if (!l) this.byCell.set(k, l = []); l.push([r, a, b]); }
  map(n, x, z) { const m = this.maps[n], u = clamp((x + 8192) / 16384 * m.n - .5, 0, m.n - 1.001), v = clamp((z + 8192) / 16384 * m.n - .5, 0, m.n - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, q = (j * m.n + i) * 4, w = m.n * 4, o = []; for (let c = 0; c < 3; c++) o.push(lerp(lerp(m.d[q + c], m.d[q + 4 + c], a), lerp(m.d[q + w + c], m.d[q + w + 4 + c], a), b) / 255); return o; }
  // what lies beside the road, once per road: rails where it drops, walls where it was cut
  side(r) {
    let o = this.info.get(r.id); if (o) return o; const n = r.n, w = this.w, half = r.hw + r.sh; o = [-1, 1].map(s => {
      const rail = new Uint8Array(n), wall = new Float32Array(n), drop = new Float32Array(n), rise = new Float32Array(n); const town = TOWN.test(r.cls), hard = r.cls === 'touge' || r.cls === 'country' || r.cls === 'high' || r.cls === 'exp', shut = new Uint8Array(n), pave = new Uint8Array(n);
      for (let i = 0; i < n; i++) { const nx = -r.tz[i] * s, nz = r.tx[i] * s; let c = 0; for (const d of [.1, 1.4]) { const x = r.x[i] + nx * (half + d), z = r.z[i] + nz * (half + d); if (w.over(r, i, x, z, r.y[i], .8) || w.pads.length && w.pad(x, z, 1.2)) c = 1; } if (c) for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) shut[j] = 1; if (town && !r.kind[i]) { const e = PAVE[r.cls]; let k = 0; for (const d of [.1, e]) if (w.over(r, i, r.x[i] + nx * (half + d), r.z[i] + nz * (half + d), r.y[i], .05)) k = 1; pave[i] = k ? 0 : 1; } }
      for (let i = 0; i < n; i++) { const nx = -r.tz[i] * s, nz = r.tx[i] * s, y = r.y[i] - r.e[i] * s * half, g = (d => w.ground(r.x[i] + nx * (half + d), r.z[i] + nz * (half + d))); drop[i] = y - Math.min(g(6), g(9)); rise[i] = g(3.6) - y; }
      const run = (f, grow, min) => { const a = new Uint8Array(n); for (let i = 0; i < n; i++) if (f(i)) for (let j = Math.max(0, i - grow); j <= Math.min(n - 1, i + grow); j++) a[j] = 1; let s0 = -1; for (let i = 0; i <= n; i++) { if (i < n && a[i] && !r.kind[i]) { if (s0 < 0) s0 = i; } else if (s0 >= 0) { if (i - s0 < min) a.fill(0, s0, i); s0 = -1; } else if (i < n) a[i] = 0; } return a; };
      if (hard) { const a = run(i => drop[i] > 2.1, 6, 10); for (let i = 0; i < n; i++) if (shut[i]) a[i] = 0; rail.set(a); const b = run(i => rise[i] > .9 && !a[i], 3, 12); for (let i = 0; i < n; i++) if (shut[i]) b[i] = 0; for (let i = 0; i < n; i++) if (b[i] && !a[i]) wall[i] = clamp(rise[i] * .8, .5, 2.4); const t = wall.slice(); for (let i = 0; i < n; i++) if (wall[i]) { let q = 0, c = 0; for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) if (t[j]) { q += t[j]; c++; } wall[i] = q / c * Math.min(1, Math.min(this.gap(t, i, -1), this.gap(t, i, 1)) / 4 + .3); } }
      return { rail, wall, drop, rise, shut, pave };
    }); if (r.cls === 'exp') { const med = new Uint8Array(r.n).fill(1); for (let i = 0; i < r.n; i++) if (w.over(r, i, r.x[i], r.z[i], r.y[i], 1.5)) for (let j = i - 5; j <= i + 5; j++) med[(j + r.n) % r.n] = 0; o.med = med; } this.info.set(r.id, o); return o;
  }
  gap(a, i, d) { let k = 0; while (k < 5 && a[i + d * k]) k++; return k; }
  onOther(r, i, x, z, y) { // is this verge point on top of another piece of road?
    const m = this.w.over(r, i, x, z, y, .5); return m && !m.r.kind[m.i] ? this.w.deck(m.r, m.i, m.t, m.u) : null;
  }
  build(cx, cz) {
    const list = this.byCell.get((cx + 64) * 256 + cz + 64) || [], ox = cx * CS, oz = cz * CS, w = this.w; let oy = Math.round(w.ground(ox + CS / 2, oz + CS / 2)); if (list.length) oy = Math.round(list[0][0].y[list[0][1]]);
    const road = new Mesh(2048), side = new Mesh(4096), prop = new Mesh(2048), bld = new Mesh(1024); this.o = [ox, oy, oz]; this.lamps = []; this.solids = []; const key = (cx + 64) * 256 + cz + 64;
    for (const [r, a, b] of list) { this.ribbon(road, r, a, b); const tw = TOWN.test(r.cls); if (tw) this.street(prop, r, a, b); else { this.verge(side, r, a, b); this.dress(prop, r, a, b); this.country(prop, r, a, b); } this.tunnel(prop, r, a, b); this.bridge(prop, r, a, b); if (r.cls === 'exp') this.express(prop, r, a, b); this.signs(prop, r, a, b); }
    this.paved(road, cx, cz); if (this.towns) this.towns.build(key, this, bld, prop);
    return { cx, cz, o: this.o, road: road.pack(), side: side.pack(), prop: prop.pack(), bld: bld.pack(), lamps: new Float32Array(this.lamps), solids: new Float32Array(this.solids), trees: this.trees(cx, cz) };
  }
  ribbon(m, r, a, b) {
    const [ox, oy, oz] = this.o, hw = r.hw, sh = r.sh, U = [-hw - sh, -hw, -hw / 2, 0, hw / 2, hw, hw + sh], mk = markOf(r), sf = surfOf(r); let k0 = -1;
    for (let i = a; i <= b; i++) { const k = m.n, nx = -r.tz[i], nz = r.tx[i], j = Math.min(r.n - 2, i), g = (r.y[j + 1] - r.y[j]) / 2, kd = r.kind[i]; for (const u of U) { const cr = .017 * (1 - Math.min(1, Math.abs(r.e[i]) * 16)), y = w_deck(r, i, u) - (Math.abs(u) > hw ? .02 : 0) - r.low[i], s = -r.e[i] - Math.sign(u) * cr; m.col = [mk * 16, sf * 16, hw * 16, 255]; m.mat = [r.reg, kd * 60, r.id & 255, 0]; m.v(r.x[i] + nx * u - ox, y - oy, r.z[i] + nz * u - oz, -r.tx[i] * g - nx * s, 1, -r.tz[i] * g - nz * s, u, r.s[i]); } if (k0 >= 0) for (let q = 0; q < U.length - 1; q++) m.quad(k0 + q, k0 + q + 1, k + q + 1, k + q); k0 = k; }
  }
  deckY(r, i, u) { return w_deck(r, i, u); }
  // car parks, the port, the festival ground: one sheet of tarmac, concrete or gravel
  paved(m, cx, cz) {
    const [ox, oy, oz] = this.o; for (const p of this.w.pads) { const na = Math.max(2, Math.ceil(p.a / 5)), nb = Math.max(2, Math.ceil(p.b / 5)); m.col = [0, (p.k === 3 ? 1 : 0) * 16, 255, 255]; m.mat = [p.n === 'port' || p.k === 1 ? 5 : 1, 0, 200 + (p.x & 31), 0]; for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) { const l0 = -p.a + i * 2 * p.a / na, l1 = l0 + 2 * p.a / na, c0 = -p.b + j * 2 * p.b / nb, c1 = c0 + 2 * p.b / nb, lm = (l0 + l1) / 2, cm = (c0 + c1) / 2, X = p.x + p.tx * lm - p.tz * cm, Z = p.z + p.tz * lm + p.tx * cm; if (Math.floor(X / CS) !== cx || Math.floor(Z / CS) !== cz) continue; const v = (l, c) => m.v(p.x + p.tx * l - p.tz * c - ox, p.y + l * p.g - oy, p.z + p.tz * l + p.tx * c - oz, -p.tx * p.g, 1, -p.tz * p.g, c, l); const k = v(l0, c0); v(l0, c1); v(l1, c1); v(l1, c0); m.quad(k, k + 1, k + 2, k + 3); } }
  }
  verge(m, r, a, b) {
    const [ox, oy, oz] = this.o, half = r.hw + r.sh, W = this.w, O = [0, .7, 1.7, 3.2, APRON, APRON + .9], I = this.side(r);
    for (const s of [-1, 1]) { let k0 = -1; const wl = I[(s + 1) / 2].wall, sh = I[(s + 1) / 2].shut;
      for (let i = a; i <= b; i++) { if (r.kind[i]) { k0 = -1; continue; } const k = m.n, nx = -r.tz[i] * s, nz = r.tx[i] * s, ed = w_deck(r, i, s * half) - .03, P = [], wh = wl[i]; for (let q = 0; q < O.length; q++) { const d = half + O[q], x = r.x[i] + nx * d, z = r.z[i] + nz * d, g = W.ground(x, z); let y = q === O.length - 1 ? g - .25 : lerp(ed, g, smooth(0, 1, O[q] / APRON)); if (wh && q > 0) y = Math.max(y, ed + wh * (q > 1 ? .92 : .1)); if (q > 0) { const c = this.onOther(r, i, x, z, y); if (c !== null) y = Math.min(y, c - .35); const pd = this.w.pads.length ? this.w.pad(x, z, .6) : null; if (pd) y = Math.min(y, pd.y - .3); } P.push([x, y, z]); }
        for (let q = 0; q < O.length; q++) { const p = P[q], a0 = P[Math.max(0, q - 1)], b0 = P[Math.min(O.length - 1, q + 1)], dx = b0[0] - a0[0], dy = b0[1] - a0[1], dz = b0[2] - a0[2], l = Math.hypot(dx, dz) || 1, sl = dy / l, g2 = (r.y[Math.min(r.n - 1, i + 1)] - r.y[Math.max(0, i - 1)]) / 4; m.col = [255, 255, 255, 255]; m.mat = [255 * smooth(3.2, .3, O[q]) | 0, 0, 0, 0]; m.v(p[0] - ox, p[1] - oy, p[2] - oz, -nx * sl - r.tx[i] * g2, 1, -nz * sl - r.tz[i] * g2, 0, 0); }
        if (k0 >= 0) for (let q = 0; q < O.length - 1; q++) s > 0 ? m.quad(k0 + q, k0 + q + 1, k + q + 1, k + q) : m.quad(k0 + q + 1, k0 + q, k + q, k + q + 1); k0 = k; } }
  }
  dress(m, r, a, b) {
    const [ox, oy, oz] = this.o, half = r.hw + r.sh, I = this.side(r), jp = JP(r.reg), P = (i, u, h) => [r.x[i] - r.tz[i] * u - ox, w_deck(r, i, clamp(u, -half, half)) + h - oy, r.z[i] + r.tx[i] * u - oz];
    // W-shaped steel rail: heights and how far each fold sticks out
    const prof = [[.40, .0], [.43, .035], [.49, .035], [.55, .0], [.61, .035], [.67, .035], [.70, .0]];
    for (const s of [-1, 1]) { const S = I[(s + 1) / 2], u0 = s * (half + .22);
      let k0 = -1; for (let i = a; i <= b; i++) { if (!S.rail[i]) { k0 = -1; continue; } const k = m.n, tx = r.tx[i], tz = r.tz[i], nx = -tz * -s, nz = tx * -s, edge = !S.rail[i - 1] || !S.rail[i + 1], bend = edge ? .28 : 0; m.paint(L.metal, jp ? [.93, .92, .88] : [.72, .74, .76], jp ? .62 : .5, jp ? .12 : .55); for (let side = 0; side < 2; side++) for (const [h, d] of prof) { const p = P(i, u0 - s * (d - (side ? .006 : 0) - bend), h), f = side ? -1 : 1; m.v(p[0], p[1], p[2], nx * f, (h - .55) * .8, nz * f, r.s[i] * .5, h); }
        if (k0 >= 0) for (let q = 0; q < 6; q++) { const f = s > 0; for (let side = 0; side < 2; side++) { const o0 = k0 + side * 7 + q, o1 = k + side * 7 + q; (f ^ side) ? m.quad(o0, o0 + 1, o1 + 1, o1) : m.quad(o0, o1, o1 + 1, o0 + 1); } } k0 = k;
        if (i % 2 === 0) { const c = P(i, u0 + s * .10, .33); m.paint(L.metal, [.66, .67, .68], .6, .4); m.box(c, [.055, .40, .055], [tx, 0, tz], [0, 1, 0], [-tz, 0, tx], 1, 'd'); if (i % 12 === 0) { m.paint(L.plain, [1, .42, .08], .3, 0, .0); m.box(P(i, u0 - s * .05, .78), [.035, .05, .012], [-tz, 0, tx], [0, 1, 0], [tx, 0, tz]); } } }
      // retaining wall with a gutter at its foot
      k0 = -1; const stone = hash2(r.id, s, 3) < .5 || r.reg > 5; for (let i = a; i <= b; i++) { const h = S.wall[i]; if (!h) { k0 = -1; continue; } const k = m.n, nx = -r.tz[i] * -s, nz = r.tx[i] * -s, uw = s * (half + .62), v = r.s[i] * .34, c = stone ? [L.stone, [1.15, 1.12, 1.05], .9] : [L.concrete, [.78, .77, .72], .85]; m.paint(...c); const lean = h * .10, p0 = P(i, uw, -.25), p1 = P(i, uw + s * lean, h), p2 = P(i, uw + s * (lean + .32), h), p3 = P(i, uw + s * (lean + .32), h - .7), y0 = 0, y1 = (h + .25) * .34; m.v(...p0, nx, .1, nz, v, y1, .45); m.v(...p1, nx, .1, nz, v, y0, 1); m.paint(L.concrete, [.8, .79, .74], .85); m.v(...p1, 0, 1, 0, v, 0, 1); m.v(...p2, 0, 1, 0, v, .11, 1); m.v(...p2, -nx, 0, -nz, v, 0, .8); m.v(...p3, -nx, 0, -nz, v, .25, .5); if (k0 >= 0) for (const q of [0, 2, 4]) s > 0 ? m.quad(k0 + q, k0 + q + 1, k + q + 1, k + q) : m.quad(k0 + q, k + q, k + q + 1, k0 + q + 1); k0 = k; }
      if (jp) { k0 = -1; for (let i = a; i <= b; i++) { if (!S.wall[i]) { k0 = -1; continue; } const k = m.n, v = r.s[i] * .4; m.paint(L.concrete, [.62, .61, .57], .8); const q = [P(i, s * (half - .02), -.015), P(i, s * (half + .1), -.015), P(i, s * (half + .13), -.2), P(i, s * (half + .5), -.2), P(i, s * (half + .53), .02), P(i, s * (half + .64), .02)], N = [[0, 1, 0], [0, 1, 0], [r.tz[i] * -s, .3, -r.tx[i] * -s], [0, 1, 0], [r.tz[i] * s, .3, -r.tx[i] * s], [0, 1, 0]], A = [1, 1, .4, .35, .6, 1]; q.forEach((p, j) => m.v(...p, ...N[j], v, j * .1, A[j])); if (k0 >= 0) for (let j = 0; j < 5; j++) s > 0 ? m.quad(k0 + j, k0 + j + 1, k + j + 1, k + j) : m.quad(k0 + j + 1, k0 + j, k + j, k + j + 1); k0 = k; } }
      // slim white posts with reflectors on open bends
      for (let i = a; i < b; i++) if (!S.rail[i] && !S.wall[i] && !r.kind[i] && r.cls !== 'dirt' && r.cls !== 'gravel' && i % 12 === 0 && Math.abs(r.k[i]) > .004) { const c = P(i, s * (half + .3), 0), T = [r.tx[i], 0, r.tz[i]]; m.paint(L.plain, WHITE, .55); m.tube([c[0], c[1] - .3, c[2]], [c[0], c[1] + .82, c[2]], .05, .05, 8); m.paint(L.plain, [1, .45, .08], .25); m.box([c[0], c[1] + .7, c[2]], [.053, .05, .053], T, [0, 1, 0], [-T[2], 0, T[0]]); }
      // bend mirrors and arrows on the outside of tight corners
      if (r.cls === 'touge' && jp) for (let i = a; i < b; i++) if (Math.abs(r.k[i]) > .036 && Math.sign(r.k[i]) === -s && Math.abs(r.k[i]) >= Math.abs(r.k[Math.max(0, i - 8)]) && Math.abs(r.k[i]) > Math.abs(r.k[Math.min(r.n - 1, i + 8)]) && i > 9 && Math.abs(r.k[i]) >= Math.max(...r.k.slice(i - 8, i + 9).map(Math.abs)) - 1e-9) { this.mirror(m, P(i, s * (half + .85), 0), [r.tz[i] * s, -r.tx[i] * s], [r.tx[i], r.tz[i]]); for (const d of [-7, -4, 4, 7]) { const j = clamp(i + d, 0, r.n - 1), c = P(j, s * (half + .75), 0); this.arrow(m, c, [-r.tz[j] * -s, r.tx[j] * -s], s * Math.sign(1)); } }
    }
  }
  mirror(m, p, f, t) { m.paint(L.plain, [.95, .36, .05], .4); m.tube([p[0], p[1] - .4, p[2]], [p[0], p[1] + 2.5, p[2]], .045, .045, 10); for (const s of [-1, 1]) { const d = [f[0] * .8 + t[0] * s * .6, 0, f[1] * .8 + t[1] * s * .6], l = Math.hypot(d[0], d[2]), n = [d[0] / l, -.12, d[2] / l], c = [p[0] + t[0] * s * .36, p[1] + 2.25, p[2] + t[1] * s * .36]; m.paint(L.plain, [.95, .36, .05], .4); m.tube([c[0] - n[0] * .08, c[1], c[2] - n[2] * .08], [c[0], c[1], c[2]], .33, .33, 20); m.paint(L.plain, [.95, .97, 1], .02, 1); const x = [n[2], 0, -n[0]], y = [0, 1, 0], k = m.v(c[0] + n[0] * .03, c[1], c[2] + n[2] * .03, ...n, 0, 0); for (let i = 0; i <= 20; i++) { const a = i / 20 * 6.283, q = [Math.cos(a) * .29, Math.sin(a) * .29]; m.v(c[0] + x[0] * q[0] + n[0] * .006, c[1] + q[1], c[2] + x[2] * q[0] + n[2] * .006, n[0] + x[0] * q[0] * 1.6, n[1] + q[1] * 1.6, n[2] + x[2] * q[0] * 1.6, 0, 0); if (i) m.tri(k, k + i, k + i + 1); } } }
  arrow(m, p, f, s) { const X = [f[1], 0, -f[0]], Z = [f[0], 0, f[1]]; m.paint(L.metal, [.7, .7, .7], .5, .4); m.tube([p[0], p[1] - .3, p[2]], [p[0], p[1] + 1.1, p[2]], .03, .03, 6); m.paint(L.plain, [.98, .72, .04], .35); const c = [p[0] + Z[0] * .045, p[1] + 1.15, p[2] + Z[2] * .045]; m.box(c, [.24, .3, .012], X, [0, 1, 0], Z); m.paint(L.plain, [.03, .03, .035], .5); const q = (x, y) => [c[0] + X[0] * x * s + Z[0] * .016, c[1] + y, c[2] + X[2] * x * s + Z[2] * .016]; for (const o of [-.1]) { const A = q(o, .22), B = q(o + .1, .22), C = q(o + .24, 0), D = q(o + .14, 0), E = q(o, -.22), F2 = q(o + .1, -.22); s > 0 ? (m.face(D, C, B, A), m.face(E, F2, C, D)) : (m.face(A, B, C, D), m.face(D, C, F2, E)); } }
  // ---- trees: x, y, z, packed(model, turn, size, tone) ----
  trees(cx, cz) {
    const out = [], ox = cx * CS, oz = cz * CS, W = this.w, R = rng(hash2(cx, cz, 77) * 4e9), f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
    const put = (x, z, kind, s, sink = .15) => { const l = MODELS[kind], mo = l[R() * l.length | 0], y = W.surface(x, z).y - sink; u32[0] = 0; const pk = (mo | ((R() * 255 | 0) << 5) | ((clamp(s / 2, 0, 1) * 255 | 0) << 13) | ((R() * 255 | 0) << 21)) >>> 0; out.push(x, y, z, pk); };
    const step = 5.2, n = Math.floor(CS / step); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = ox + (i + R()) * step, z = oz + (j + R()) * step, q = R(), q2 = R(); if (Math.abs(x) > 8150 || Math.abs(z) > 8150) continue; const [fo, lush, field] = this.map('a', x, z); if (fo < .06 && q > .012) continue; const y = W.ground(x, z); if (y < 1.4) continue; const m = W.near(x, z, 14), d = m ? Math.abs(m.u) - m.r.hw - m.r.sh : 99; if (d < 2.2 || W.pads.length && W.pad(x, z, 3) || this.blocked(x, z, 1.8) || this.inLake(x, z, y)) continue;
      const s = Math.hypot(W.ground(x + 3, z) - W.ground(x - 3, z), W.ground(x, z + 3) - W.ground(x, z - 3)) / 6; if (s > 1.15) continue; const reg = this.region(x, z), den = fo * (d < 8 ? .75 : 1); const kind = this.kind(reg, x, z, y, q2, d); if (!kind) continue;
      if (kind === 'redwood') { if (q < den * .075 && d > 3.4) put(x, z, kind, .8 + R() * .5, .6); else if (q > .82) put(x, z, 'fern', .9 + R() * .9, .05); continue; }
      if (q < den * (kind === 'cedar' ? .62 : .42) && d > (kind === 'cedar' ? 2.6 : 3)) put(x, z, kind, kind === 'cedar' ? .62 + R() * .62 : .7 + R() * .55, .25); else if (q > 1 - fo * .30) put(x, z, R() < .6 ? 'bush' : 'fern', .8 + R() * .9, .06);
    }
    // cherry trees lining the road
    for (const [r, a, b] of this.byCell.get((cx + 64) * 256 + cz + 64) || []) { if (!JP(r.reg) || r.cls === 'high') continue; const half = r.hw + r.sh, amt = r.reg === 0 ? .5 : r.reg === 1 ? .82 : .3; for (let i = a; i < b; i++) for (const s of [-1, 1]) { if (r.kind[i] || (i + (s > 0 ? 2 : 0)) % 4) continue; if (vnoise(r.s[i] / 150, r.id * 7.1 + s * 3.3, 5) > amt) continue; const I = this.side(r)[(s + 1) / 2]; if (I.wall[i] > .1) continue; const u = s * (half + 2.3 + R() * 1.1), p = [r.x[i] - r.tz[i] * u, r.z[i] + r.tx[i] * u], q = W.near(p[0], p[1], 12); if (q && Math.abs(q.u) < q.r.hw + q.r.sh + 1.8 || W.pad(p[0], p[1], 3) || this.blocked(p[0], p[1], 2)) continue; const sl = Math.abs(W.ground(p[0], p[1]) - w_deck(r, i, s * half)); if (sl > 4.5) continue; put(p[0], p[1], 'cherry', .82 + R() * .42, .2); } }
    const o = new Float32Array(out.length), k = new Uint32Array(o.buffer); for (let i = 0; i < out.length; i += 4) { o[i] = out[i]; o[i + 1] = out[i + 1]; o[i + 2] = out[i + 2]; k[i + 3] = out[i + 3]; } return o;
  }
  inLake(x, z, y) { const l = this.w.meta.lake; return y < l.y + .8 && Math.hypot(x / 1000 - l.c[0], z / 1000 - l.c[1]) < 1.6; }
  blocked(x, z, m) { if (!this.towns) return false; for (const b of this.towns.hash.get(Math.floor(x / 64) * 4096 + Math.floor(z / 64)) || []) { const dx = x - b.x, dz = z - b.z; if (Math.abs(dx * b.X[0] + dz * b.X[1]) < b.hw + m && Math.abs(dx * b.Z[0] + dz * b.Z[1]) < b.hd + m + 2) return true; } return false; }
  region(x, z) { let b = 0, bd = 1e9; const wx = x / 1000 + (vnoise(x / 700, z / 700, 1) - .5) * .5, wz = z / 1000 + (vnoise(x / 700, z / 700, 2) - .5) * .5; for (const c of this.w.meta.regions) { const d = Math.hypot(wx - c[1], wz - c[2]) / c[3]; if (d < bd) { bd = d; b = c[0]; } } return b; }
  kind(reg, x, z, y, q, d) {
    const n = vnoise(x / 170, z / 170, 9), e = d < 14 ? .2 : 0; switch (reg) {
      case 'pass': case 'snow': return q < .66 - e + (n - .5) * .5 ? 'cedar' : q < .90 ? 'broad' : 'maple'; case 'jcoast': return q < .5 ? 'pine' : q < .7 ? 'cedar' : 'broad'; case 'valley': return q < .35 ? 'cedar' : q < .85 ? 'broad' : 'maple'; case 'alps': case 'lake': return q < .72 ? 'cedar' : 'broad';
      case 'redwood': return 'redwood'; case 'cliff': case 'ocean': return q < .8 ? 'pine' : 'bush'; case 'vine': return q < .3 ? 'pine' : 'broad'; case 'ghat': return q < .7 ? 'broad' : 'pine'; case 'city': case 'port': return q < .7 ? 'broad' : 'cherry'; case 'salt': return null; case 'desert': case 'canyon': return q < .3 ? 'bush' : null; default: return 'broad'; }
  }
}
Object.assign(Builder.prototype, roadside);
function w_deck(r, i, u) { const e = r.e[i], c = Math.max(-r.hw - .4, Math.min(r.hw + .4, u)); return r.y[i] - e * u - .017 * Math.abs(c) * (1 - Math.min(1, Math.abs(e) * 16)); }
