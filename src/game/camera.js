import { V, Q, clamp, lerp, damp, smooth, wrapPi } from '../core/math.js';
export const VIEWS = ['chase', 'near', 'bonnet', 'cockpit'];
// The camera: follows the car's path more than its nose, so a slide is seen from outside; never passes through land or walls.
export class Chase {
  constructor(world) { this.w = world; this.mode = 0; this.yaw = 0; this.pitch = 0; this.fov = 58; this.dist = 5.4; this.h = 1.5; this.shake = 0; this.init = false; this.back = 0; this.pos = [0, 0, 0]; }
  snap() { this.init = false; }
  update(dt, s, look, env) {
    const f = Q.rot(s.q, [0, 0, -1]), sp = s.speed, hv = Math.hypot(s.v[0], s.v[2]), heading = Math.atan2(f[0], -f[2]), path = hv > 3 ? Math.atan2(s.v[0], -s.v[2]) : heading, rev = s.vf < -1.5; const k = rev ? 0 : smooth(4, 14, hv) * .62, tgt = heading + clamp(wrapPi(path - heading), -1.1, 1.1) * k; if (!this.init) { this.yaw = tgt; this.y = s.p[1]; this.init = true; this.roll = 0; this.accS = 0; }
    this.yaw += wrapPi(tgt - this.yaw) * (1 - Math.exp(-dt * lerp(3.2, 6.5, smooth(3, 40, sp)))); const acc = V.dot(s.acc || [0, 0, 0], f); this.accS = damp(this.accS, clamp(acc, -14, 12), 4, dt); this.shake = Math.max(0, this.shake - dt * 2.6); const t = performance.now() / 1000, sh = this.shake * this.shake; const up = [0, 1, 0]; let pos, fwd, u = up, fov; const mode = VIEWS[this.mode], q = s.q, at = l => V.add(s.p, Q.rot(q, l));
    if (mode === 'chase' || mode === 'near') { const near = mode === 'near', D = (near ? 4.2 : 5.5) + this.accS * .035 + smooth(20, 85, sp) * .5, H = near ? 1.22 : 1.62, yaw = this.yaw + (look ? Math.PI : 0); const d = [Math.sin(yaw), 0, -Math.cos(yaw)], slope = clamp(f[1], -.35, .35); this.sl = damp(this.sl || 0, slope, 3.5, dt); this.y = damp(this.y, s.p[1], 14, dt); const c = [s.p[0], this.y, s.p[2]]; pos = [c[0] - d[0] * D, c[1] + H - (look ? -1 : 1) * this.sl * D * .85, c[2] - d[2] * D]; const aim = [c[0] + d[0] * 3.2, c[1] + (near ? .62 : .72) + (look ? -1 : 1) * this.sl * 3.2, c[2] + d[2] * 3.2]; pos = this.free(pos, c, s); fwd = V.norm(V.sub(aim, pos)); fov = 56 + 17 * smooth(12, 90, sp) + (near ? 4 : 0); }
    else { const m = s.model, dr = mode === 'cockpit', e = dr ? [m.eye[0], m.eye[1] - s.com, m.eye[2] - s.zc] : [0, .96 - s.com, -.62 - s.zc]; pos = at(e); const lk = look ? Math.PI : clamp(wrapPi(path - heading), -.5, .5) * .35 * smooth(4, 12, hv); fwd = Q.rot(q, [Math.sin(lk), dr ? -.055 : -.035, -Math.cos(lk)]); u = V.norm(V.lerp(Q.rot(q, [0, 1, 0]), up, dr ? .25 : .35)); fov = (dr ? 66 : 60) + 14 * smooth(15, 90, sp); if (look && dr) pos = at([0, m.eye[1] + .55 - s.com, m.eye[2] + 2.6 - s.zc]); }
    const buz = smooth(35, 95, sp) * .0016 + sh * .02; fwd = V.norm([fwd[0] + Math.sin(t * 47) * buz, fwd[1] + Math.sin(t * 61 + 1) * buz, fwd[2] + Math.sin(t * 53 + 2) * buz]); this.fov = damp(this.fov, fov, 3.5, dt); this.pos = pos; return { pos, fwd, up: u, fov: this.fov * Math.PI / 180, near: mode === 'cockpit' ? .05 : .1 };
  }
  // pull the camera in when land, a tunnel wall or a retaining wall is in the way
  free(p, c, s) {
    const w = this.w; for (let i = 0; i < 6; i++) { const n = w.near(p[0], p[2], 18, c[1]); let ok = true; if (n) { const r = n.r, kd = r.kind[n.i], half = r.hw + r.sh; if (kd === 1) { const lim = half - .1; if (Math.abs(n.u) > lim) { const o = Math.abs(n.u) - lim, sg = Math.sign(n.u); p = [p[0] + r.tz[n.i] * sg * o, p[1], p[2] - r.tx[n.i] * sg * o]; } p[1] = Math.min(p[1], r.y[n.i] + 4.6); } }
      const g = Math.max(w.surface(p[0], p[2], c[1] + 1).y) + .42; if (p[1] < g) { if (g - p[1] > 1.6) { ok = false; p = V.lerp(p, [c[0], c[1] + 1.3, c[2]], .22); } else p = [p[0], g, p[2]]; } if (ok) break; } return p;
  }
}
