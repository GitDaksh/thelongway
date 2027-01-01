import { G, buf, layout, group, render, VB, IB, SB, tex } from '../core/gpu.js';
// Light columns over places to visit, the rings on the road, and the glowing line that shows the way.
const CODE = `#include "frame"
struct Mk { p: vec4f, c: vec4f } // position + radius, colour + height
@group(1) @binding(0) var<storage, read> MK: array<Mk>;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) c: vec4f, @location(2) P: vec3f, @location(3) @interpolate(flat) k: f32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let m = MK[ii >> 1u]; let ring = (ii & 1u) == 1u; let P0 = relOf(m.p.xyz); let i = vi / 2u; let a = f32(i) / 48. * 6.2831853; let t = f32(vi & 1u); let d = vec2f(cos(a), sin(a)); var P: vec3f; if (ring) { P = P0 + vec3f(d.x, 0., d.y) * m.p.w * mix(.72, 1.08, t) + vec3f(0., .10, 0.); } else { P = P0 + vec3f(d.x, 0., d.y) * min(1.15, m.p.w * .3) + vec3f(0., t * m.c.w, 0.); } return V(F.vp * vec4f(P, 1.), vec2f(a, t), m.c, P, select(0., 1., ring)); }
struct O { @location(0) c: vec4f, @location(1) r: f32 }
fn lv() -> f32 { return mix(.35, 5.5, F.sunE.w * smoothstep(-.02, .2, F.sun.y)) * mix(1., .6, F.wx2.y); }
@fragment fn fs(v: V) -> O { let d = length(v.P); var a = 0.; if (v.k > .5) { let x = abs(v.uv.y * 2. - 1.); a = (smoothstep(1., .55, x) * .55 + smoothstep(.22, .0, abs(x - .62)) * .7) * (.75 + .25 * sin(v.uv.x * 12. - F.time.x * 3.)); a *= smoothstep(420., 200., d); } else { let n = vec2f(cos(v.uv.x), sin(v.uv.x)); let e = abs(dot(n, normalize(v.P.xz))); a = pow(1. - v.uv.y, 1.5) * .085 * pow(e, 1.4) * smoothstep(9., 45., d) * (.85 + .15 * sin(F.time.x * 2. + v.uv.y * 9.)); } let L = lv(); return O(vec4f(v.c.rgb * a * L, a * .2), .35); }
struct VL { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) P: vec3f }
@vertex fn line(@location(0) p: vec3f, @location(1) uv: vec2f) -> VL { let P = relOf(p); var q = F.vp * vec4f(P, 1.); q.z *= 1.004; return VL(q, uv, P); }
@fragment fn lfs(v: VL) -> O { let x = abs(v.uv.x); let d = length(v.P); let ar = fract(v.uv.y * .16 - F.time.x * .9 + x * .5); let ch = smoothstep(.0, .05, ar) * smoothstep(.42, .36, ar); let a = (smoothstep(1., .80, x) * (.035 + .40 * ch) + .16 * smoothstep(.10, .03, abs(x - .93))) * smoothstep(3., 12., d) * smoothstep(230., 130., d); let L = lv(); return O(vec4f(vec3f(1., .52, .06) * a * L * 1.2, a * .4), .4); }`;
export class Beacons {
  constructor(R) {
    this.R = R; this.max = 48; this.b = buf('beacons', this.max * 32, SB()); const l = this.l = layout('v', 'ro'); this.bg = group(l, this.b); const tg = [{ format: G.hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }, { format: 'r8unorm' }], dp = { format: 'depth32float', write: false, cmp: 'greater' };
    this.p = render('beacons', { groups: [R.g0, l], code: CODE, targets: tg, depth: dp, topology: 'triangle-strip' }); this.pl = render('way line', { groups: [R.g0, l], code: CODE, vs: 'line', fs: 'lfs', targets: tg, depth: dp, buffers: [{ arrayStride: 20, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x2' }] }] }); this.lv = buf('way', 200 * 2 * 20, VB()); const ix = []; for (let i = 0; i < 199; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2); this.li = buf('way i', ix.length * 2, IB(), new Uint16Array(ix)); this.n = 0; this.ln = 0;
  }
  // list: [{ p, r, c, h }]
  set(list) { const A = new Float32Array(this.max * 8); this.n = Math.min(this.max, list.length); for (let i = 0; i < this.n; i++) { const m = list[i]; A.set([...m.p, m.r || 5, ...m.c, m.h || 26], i * 8); } if (this.n) G.queue.writeBuffer(this.b, 0, A, 0, this.n * 8); }
  // pts: [[x, y, z, nx, nz, along], ...]
  way(pts, w = .68) { const n = Math.min(200, pts.length), A = new Float32Array(n * 10); for (let i = 0; i < n; i++) { const p = pts[i]; for (const s of [0, 1]) { const o = i * 10 + s * 5, k = s ? 1 : -1; A[o] = p[0] + p[3] * w * k; A[o + 1] = p[1]; A[o + 2] = p[2] + p[4] * w * k; A[o + 3] = k; A[o + 4] = p[5]; } } this.ln = n; if (n > 1) G.queue.writeBuffer(this.lv, 0, A); }
  forward(r) { if (!this.p.p || !this.pl.p) return; r.setBindGroup(1, this.bg); if (this.n) { r.setPipeline(this.p.p); r.draw(98, this.n * 2); } if (this.ln > 1) { r.setPipeline(this.pl.p); r.setVertexBuffer(0, this.lv); r.setIndexBuffer(this.li, 'uint16'); r.drawIndexed((this.ln - 1) * 6); } }
}
