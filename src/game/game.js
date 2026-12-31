import { V, Q, clamp, lerp, smooth, damp, wrapPi, rng } from '../core/math.js';
import { G } from '../core/gpu.js';
import { CarSim, DT, GROUND } from '../car/physics.js';
import { Driver } from './ai.js';
import { Input } from './input.js';
import { Chase, VIEWS } from './camera.js';
import { Builder } from '../world/cells.js';
// The game itself: one player car, the camera, what the place feels like, and the step that moves it all.
export class Game {
  constructor(o) { Object.assign(this, o); this.input = new Input(); this.cam = new Chase(this.world); this.sides = new Builder(this.world, {}); this.acc = 0; this.t = 0; this.paused = false; this.env = { wet: 0, snow: 0, side: r => this.sides.side(r), posts: [] }; this.look = { col: [.42, .016, .018], kind: 1, flake: .6 }; this.dirt = 0; this.places = []; this.reg = { layer: 0, top: 200, mist: .2 }; }
  async car(id, look) { const m = await this.R.cars.model(id); this.model = m; const old = this.sim; this.sim = new CarSim(m.def || {}, m, this.world); if (old) { const f = Q.rot(old.q, [0, 0, -1]); this.sim.reset([old.p[0], old.p[1] - old.d.com, old.p[2]], Math.atan2(f[0], -f[2]), old.speed); } if (look) this.look = { ...this.look, ...look }; this.keep(); this.keep(); }
  place(road, s, dir = 1, v = 0) { const r = typeof road === 'string' ? this.world.roads.find(r => r.name === road) : road, a = this.world.at(r, s, -r.hw * .5 * dir); this.sim.reset([a.x, a.y, a.z], Math.atan2(a.tx * dir, -a.tz * dir), v); this.keep(); this.keep(); this.cam.snap(); this.road = r; }
  keep() { const s = this.sim, k = { p: s.p.slice(), q: s.q.slice(), v: s.v.slice(), wh: s.wh.map(w => [s.R[w.i >> 1] + (w.hit ? w.c : Math.max(0, w.c)) - s.sag[w.i >> 1], w.steer, w.rot]) }; this.s0 = this.s1 || k; this.s1 = k; }
  // one frame: read controls, step physics at 120 Hz, place camera, tell the renderer
  update(dt) {
    const s = this.sim; this.t += dt; const inp = this.robot ? null : this.input.poll(dt, s.speed); if (this.input.hit('cam')) { this.cam.mode = (this.cam.mode + 1) % VIEWS.length; this.cam.snap(); } this.env.wet = this.sky.wet; this.env.snow = this.sky.snowCover; this.acc += Math.min(dt, .1); let n = 0; while (this.acc >= DT && n < 14) { const c = this.robot ? this.robot.drive(s, DT) : { ...inp, assist: this.assist ?? 1, auto: this.auto !== false }; if (n === 0 && this.auto === false) { c.up = this.input.hit('gearUp'); c.down = this.input.hit('gearDown'); } s.step(c, this.env); this.ctl = c; this.keep(); this.acc -= DT; n++; } if (n >= 14) this.acc = 0;
    if ((this.tp = (this.tp || 0) - dt) < 0) { this.tp = .25; this.env.posts = this.posts(s.p); }
    const a = this.acc / DT, A = this.s0, B = this.s1, p = V.lerp(A.p, B.p, a), q = Q.nlerp(A.q, B.q, a), v = V.lerp(A.v, B.v, a), wh = A.wh.map((w, i) => w.map((x, k) => k === 2 && Math.abs(B.wh[i][2] - x) > 3 ? B.wh[i][2] : lerp(x, B.wh[i][k], a))); const st = this.st = { p, q, v, speed: s.speed, vf: s.vf, acc: s.acc, model: this.model, com: s.d.com, zc: s.zc, wh };
    this.R.setCamera(this.cam.update(dt, st, this.input.held('look'), this.env)); this.region(dt); return st;
  }
  // tree trunks near enough to hit: [x, y, z, radius]
  posts(p) { const out = [], f = new Float32Array(1), u = new Uint32Array(f.buffer), H = this.trees.meta ? this.trees.meta.models : []; if (!H.length) return out; for (const c of this.st_.cells.values()) { if (Math.abs(c.cx * 256 + 128 - p[0]) > 190 || Math.abs(c.cz * 256 + 128 - p[2]) > 190) continue; const T = c.trees, K = c.kk ||= new Uint32Array(T.buffer, T.byteOffset, T.length); for (let i = 0; i < T.length; i += 4) { const dx = T[i] - p[0], dz = T[i + 2] - p[2]; if (dx * dx + dz * dz > 1600) continue; const k = K[i + 3], m = H[k & 31], s = ((k >>> 13) & 255) / 127.5; if (!m || m.h < 2) continue; out.push([T[i], T[i + 1], T[i + 2], Math.min(2.2, (m.name === 'redwood' ? 1.9 : m.name === 'cedar' ? .30 : .24) * s)]); } } return out; }
  // fog habits, haze and bounce colour of the place we are in, blended while driving
  region(dt) { if ((this.tr = (this.tr || 0) - dt) < 0 || !this.regT) { this.tr = .5; const n = this.sides.region(this.sim.p[0], this.sim.p[2]); this.regName = n; this.regT = PLACE[n] || PLACE.pass; if (!this.regI) { Object.assign(this.reg, BASE, this.regT); this.regI = 1; } } const k = 1 - Math.exp(-dt / 5); for (const q of Object.keys(BASE)) { const a = this.reg[q], b = this.regT[q] ?? BASE[q]; this.reg[q] = Array.isArray(b) ? a.map((x, i) => lerp(x, b[i], k)) : lerp(a, b, k); } }
  // what the car renderer needs
  cars() { const s = this.sim, t = this.st, L = this.lights || {}; const br = s.gear < 0 ? s.thr : s.brk; return [{ key: 'me', hero: true, model: this.model, p: V.sub(t.p, Q.rot(t.q, [0, t.com, t.zc])), q: t.q, wheels: t.wh.map(w => ({ y: w[0], steer: w[1], rot: w[2], camber: .012 })), wheel: s.steer * 5.5, look: this.look, dirt: this.dirt, wet: this.sky.wet, snow: 0, lights: { head: L.on ? 1 : 0, tail: L.on ? 1 : 0, brake: this.ctl && this.ctl.brk > .05 && s.gear > 0 || s.gear < 0 && this.ctl && this.ctl.thr > .05 ? 1 : 0, rev: s.gear < 0 ? .7 : 0, left: 0, right: 0, run: 1 } }]; }
}
const BASE = { layer: 0, top: 200, rough: 160, soft: 45, mist: .15, haze: 1, fog: 0, bounce: [.09, .095, .05] };
const PLACE = {
  pass: { layer: .010, top: 395, rough: 170, soft: 55, mist: .7, haze: 1.1 }, valley: { layer: .0015, top: 130, rough: 60, soft: 25, mist: .9, haze: 1.3 }, snow: { layer: .004, top: 520, mist: .5, bounce: [.35, .37, .42] }, jcoast: { mist: .1, haze: 1.5, bounce: [.12, .12, .09] }, city: { haze: 2.2, fog: 1.5, mist: 0, bounce: [.12, .12, .12] }, port: { haze: 2.2, fog: 1.5, mist: 0, bounce: [.13, .13, .13] },
  ghat: { layer: .014, top: 430, rough: 230, soft: 70, mist: .4, haze: 1.4 }, salt: { haze: .8, mist: 0, bounce: [.62, .60, .56] }, palm: { haze: 1.8, mist: .1, bounce: [.16, .14, .09] }, bazaar: { haze: 2.6, fog: 2, mist: .1, bounce: [.18, .14, .09] }, cliff: { haze: 1.2, mist: 0, bounce: [.15, .14, .10] }, lake: { layer: .002, top: 230, soft: 14, rough: 40, mist: .3 }, vine: { mist: .5, haze: 1.6, bounce: [.14, .12, .06] },
  alps: { layer: .008, top: 700, rough: 260, mist: .1, bounce: [.4, .42, .46] }, desert: { haze: 1.3, mist: 0, bounce: [.24, .17, .11] }, canyon: { haze: .9, mist: 0, bounce: [.26, .13, .07] }, redwood: { mist: 1.3, haze: 1.6, fog: 3, bounce: [.05, .06, .03] }, ocean: { layer: .003, top: 60, soft: 20, mist: .2, haze: 1.7 },
};
