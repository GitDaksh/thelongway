import { V, Q, clamp, smooth } from '../core/math.js';
import { G } from '../core/gpu.js';
// Street lamps, tunnel lights, windows, headlights: gathers what is near and hands it to the renderer. Also opens the land at tunnel mouths.
export class Lights {
  constructor(g) {
    this.g = g; this.n = 0; this.list = []; const w = g.world, P = this.portals = []; for (const r of w.roads) for (let i = 0; i < r.n; i++) { const a = i > 0 && r.kind[i - 1] === 1, b = r.kind[i] === 1; if (b && !a || !b && a) { const j = b ? i : i, d = b ? 1 : -1; P.push({ p: [r.x[j], r.y[j], r.z[j]], d: [r.tx[j] * d, r.tz[j] * d], w: r.hw + r.sh + .25, s: (r.y[Math.min(r.n - 1, j + 3)] - r.y[Math.max(0, j - 3)]) / 12 * d }); } }
  }
  update(dt, e) {
    const g = this.g, R = g.R, c = R.cam.pos, on = e.fogC[3]; if (this.n++ % 4 === 0) {
      const L = this.list = []; for (const q of g.st_.cells.values()) { if (!q.lamps || !q.lamps.length) continue; const dx = q.cx * 256 + 128 - c[0], dz = q.cz * 256 + 128 - c[2]; if (Math.abs(dx) > 470 || Math.abs(dz) > 470) continue; if (!q.lampL) { q.lampL = []; const a = q.lamps; for (let i = 0; i < a.length; i += 12) { const k = a[i + 7]; q.lampL.push({ p: [a[i], a[i + 1], a[i + 2]], r: a[i + 3], c0: [a[i + 4], a[i + 5], a[i + 6]], kind: k & 3, night: k > 3, dir: [a[i + 8], a[i + 9], a[i + 10]], cos: a[i + 11], soft: 3.2 }); } } for (const l of q.lampL) { if (l.night && on < .5) continue; const x = l.p[0] - c[0], z = l.p[2] - c[2], d = x * x + z * z; if (d < (300 + l.r) ** 2) { l.c = l.c0; L.push(l); } } }
      if (!this.hn || this.hn++ > 8) { this.hn = 1; const near = this.portals.map(p => [(p.p[0] - c[0]) ** 2 + (p.p[1] - c[1]) ** 2 + (p.p[2] - c[2]) ** 2, p]).sort((a, b) => a[0] - b[0]).slice(0, 4), A = new Float32Array(48); near.forEach(([d, p], i) => { if (d < 4e6) A.set([...p.p, 34, p.d[0], p.d[1], p.w, 2.2, p.s, 0, 0, 0], i * 12); }); G.queue.writeBuffer(R.terrain.hole, 0, A); }
    }
    const out = this.list.slice(); if (g.neon && g.st) { const s = g.st, k = .35 + .65 * on, f = Math.sin(this.n * .02) * .04 + 1; for (const z of [-1.25, 0, 1.25]) { const a = 2 * (s.q[0] * s.q[2] + s.q[3] * s.q[1]), c2 = 1 - 2 * (s.q[0] * s.q[0] + s.q[1] * s.q[1]); out.push({ p: [s.p[0] + a * z, s.p[1] - s.com + .16, s.p[2] + c2 * z], r: 4.2, c: g.neon.map(v => v * v * 1.15 * k * f), kind: 0, dir: [0, -1, 0], cos: 0, soft: .5 }); } } for (const k of g.beams || []) this.beam(out, k, on); R.lampList = out;
  }
  // head and tail lamps of one car: { p, f, x, head, tail, brake, col, far }
  beam(out, k, on) { const s = k.s || .62, up = [0, 1, 0], P = (x, y, z) => [k.p[0] + k.x[0] * x + up[0] * y - k.f[0] * z, k.p[1] + k.x[1] * x + y - k.f[1] * z, k.p[2] + k.x[2] * x - k.f[2] * z]; if (k.head) { const d = V.norm([k.f[0], k.f[1] - .045, k.f[2]]), c = k.col || [1, .93, .82], I = 330 * k.head; if (k.me) for (const q of [-1, 1]) out.push({ p: P(q * s, .62, k.z0), r: 130, c: c.map(v => v * I), kind: 2, dir: V.norm([d[0] + k.x[0] * q * .05, d[1], d[2] + k.x[2] * q * .05]), cos: .80, soft: 5.2 }); else out.push({ p: P(0, .65, k.z0), r: 75, c: c.map(v => v * I * 1.3), kind: 2, dir: d, cos: .80, soft: 5.2 }); } if ((k.tail || k.brake) && on > .2) out.push({ p: P(0, .75, k.z1), r: k.brake ? 7 : 4, c: [k.brake ? .42 : .12, .008, .005], kind: 0, dir: up, cos: -1, soft: 1 }); }
}
