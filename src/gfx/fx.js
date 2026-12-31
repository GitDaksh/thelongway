import { G, buf, layout, group, render, SB, VB, UB, IB, tex } from '../core/gpu.js';
import { V, clamp, lerp } from '../core/math.js';
import { DEPTH } from './gbuffer.js';
// Things in the air: petals, leaves, snow, rain, dust; tyre smoke, spray and sparks; and the black marks left on the road.
const TARGETS = [{ format: G.hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }, { format: 'r8unorm', blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src' }, alpha: { srcFactor: 'one', dstFactor: 'one' } } }];
const LITE = `
@group(1) @binding(0) var<storage, read> SHB: array<vec4f>;
@group(1) @binding(1) var SM: texture_depth_2d_array;
@group(1) @binding(2) var SC: sampler_comparison;
@group(1) @binding(3) var SN: sampler;
@group(1) @binding(4) var TS: texture_2d<f32>;
@group(1) @binding(5) var LS: sampler;
@group(1) @binding(6) var FG: texture_3d<f32>;
@group(1) @binding(7) var NZ: texture_2d<f32>;
@group(1) @binding(8) var RS: sampler;
@group(1) @binding(9) var<storage, read> LP: array<Lamp>;
@group(1) @binding(10) var<storage, read> LI: array<u32>;
@group(1) @binding(11) var DP: texture_depth_2d;
#include "lamps"
#include "shlight"
#include "shadow"
fn fogP(p: vec4f) -> vec4f { let z = p.w; let uv = p.xy / p.w * vec2f(.5, -.5) + .5; return textureSampleLevel(FG, LS, vec3f(uv, sat(log2(1. + z * F.fogA.w) / F.fogB.w)), 0.); }
fn lampSum(P: vec3f, p: vec4f, V0: vec3f) -> vec3f { var s = vec3f(0.); let uv = sat(p.xy / p.w * vec2f(.5, -.5) + .5) ; if (F.clus.x < 1. || p.w > 200.) { return s; } let ci = cluster(vec2f(sat(p.x / p.w * .5 + .5), sat(.5 - p.y / p.w * .5)), p.w) * 25u; let n = min(LI[ci], 8u); for (var i = 1u; i <= n; i++) { let l = LP[LI[ci + i]]; let q = lampAt(l, P); s += l.c.rgb * q.w * (.25 + 2.2 * hg(dot(-V0, q.xyz) , .55)); } return s; }
fn sat2(x: vec2f) -> vec2f { return clamp(x, vec2f(0.), vec2f(1.)); }
`.replace('sat(p.xy / p.w * vec2f(.5, -.5) + .5) ;', 'clamp(p.xy / p.w, vec2f(-1.), vec2f(1.));');
const AIR = `#include "frame"
` + LITE + `
struct U0 { box: vec4f, a: vec4f, b: vec4f, wind: vec4f } // box size, kind; size, fall, spin, bright; colour, alpha
@group(2) @binding(0) var<uniform> U: U0;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) c: vec4f, @location(2) @interpolate(flat) k: vec2f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let s = hash33(vec3f(f32(ii), f32(ii / 97u), 5.)); let s2 = hash33(vec3f(f32(ii) + .5, 9., f32(ii / 31u))); let kind = U.box.w; let t = F.time.x; let B = U.box.xyz; var vel = vec3f(U.wind.x, -U.a.y * (.7 + .6 * s2.x), U.wind.y); var q = s * B + vel * t; if (kind < 2.5) { q += vec3f(sin(t * (1.1 + s2.y) + s2.z * 40.), sin(t * 1.7 + s2.x * 30.) * .4, cos(t * (.9 + s2.x) + s2.y * 40.)) * select(.55, .30, kind > 1.5); }
 let c = F.cam.xyz; var P = q - c - B * .5; P = P - floor(P / B + .5) * B; let edge = smoothstep(.5, .36, max(abs(P.x / B.x), abs(P.z / B.z))) * smoothstep(.5, .4, abs(P.y / B.y));
 // the car's wake stirs them up
 let rc = P - F.car.xyz; let bk = dot(rc.xz, -F.carF.xy); let sd = dot(rc.xz, vec2f(-F.carF.y, F.carF.x)); let sp = F.carF.z; let wk = smoothstep(9., 1., bk) * smoothstep(-2.4, -.5, bk) * smoothstep(1.9, .5, abs(sd)) * smoothstep(2.2, .3, rc.y) * sat(sp * .04) * F.car.w; if (kind < 2.5) { P += vec3f(F.carF.x, 0., F.carF.y) * wk * 1.2 + vec3f(sin(s2.x * 60. + t * 9.), 1.1 + s2.y, cos(s2.y * 60. + t * 8.)) * wk * .8; }
 let cr = vec2f(f32(vi & 1u) * 2. - 1., f32(vi >> 1u) * 2. - 1.); let sz = U.a.x * (.7 + .6 * s2.z); let d = length(P); let V0 = -P / max(d, .01); var X: vec3f; var Y: vec3f; if (kind > 2.5) { let vr = vel - F.camD.xyz / max(F.time.y, .004); Y = normalize(vr); X = normalize(cross(Y, V0)); let L = min(length(vr) * .018, .85); P += X * cr.x * max(.0014, d * .0007) + Y * cr.y * L * .5; } else { let a = t * U.a.z * (.5 + s.x) + s.y * 6.28; let b = t * U.a.z * .7 * (.5 + s.z) + s.x * 6.28; X = vec3f(cos(a), sin(a) * sin(b), sin(a) * cos(b)); Y = normalize(cross(X, vec3f(sin(b), cos(a), cos(b)))); if (kind > 1.5) { X = normalize(cross(vec3f(0., 1., 0.), V0)); Y = cross(V0, X); } let e = max(sz, d * .0011); P += X * cr.x * e + Y * cr.y * e; }
 let cp = F.vp * vec4f(P, 1.); let n = normalize(cross(X, Y)); let sh = hardShadow(P); let c0 = dot(-V0, F.key.xyz); let E = F.keyC.rgb * F.key.w * sh; let sky = irradiance(vec3f(0., 1., 0.)); var L = U.b.rgb * (E * (abs(dot(n, F.key.xyz)) * .5 + .28 + 1.5 * pow(sat(c0), 6.)) + sky * .75) / PI; if (kind > 1.5) { L = U.b.rgb * (E * (.10 + 1.3 * hg(c0, .75)) + sky * select(.30, .62, kind < 2.5)); } L += U.b.rgb * lampSum(P, cp, V0) * U.a.w; let f = fogP(cp); L = L * f.a + f.rgb * U.b.w * .5; var al = U.b.w * edge * smoothstep(.15, .7, d); if (kind > 1.5) { al *= smoothstep(B.x * .5, B.x * .3, d) * smoothstep(.4, 1.8, d); } return V(cp, cr, vec4f(L, al), vec2f(kind, s.z)); }
struct O { @location(0) c: vec4f, @location(1) r: vec4f }
@fragment fn fs(v: V) -> O { var a = 1.; let q = v.uv; if (v.k.x < .5) { let w = sqrt(max(0., 1. - q.y * q.y)) * .62 * (1. + .25 * q.y); a = smoothstep(w, w - .12, abs(q.x)) * (1. - smoothstep(.75, .9, q.y) * smoothstep(.25, .05, abs(q.x))); } else if (v.k.x < 1.5) { let an = atan2(q.y, q.x); a = smoothstep(.0, .1, .62 + .26 * cos(an * 5.) + .06 * cos(an * 10.) - length(q)); } else if (v.k.x < 2.5) { a = exp(-dot(q, q) * 2.6) * smoothstep(1., .7, length(q)); } else { a = (1. - q.x * q.x) * (1. - q.y * q.y); } a *= v.c.a; if (a < .004) { discard; } return O(vec4f(v.c.rgb * a, a), vec4f(a * .8)); }`;
const PUFF = `#include "frame"
` + LITE + `
struct P0 { p: vec4f, v: vec4f, c: vec4f } // position + size, stretch + turn, colour + alpha
@group(2) @binding(0) var<storage, read> PB: array<P0>;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) L: vec3f, @location(2) @interpolate(flat) c: vec4f, @location(3) P: vec3f, @location(4) @interpolate(flat) s: vec4f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let q = PB[ii]; let cr = vec2f(f32(vi & 1u) * 2. - 1., f32(vi >> 1u) * 2. - 1.); let P0 = q.p.xyz; let V0 = -normalize(P0); let X = normalize(cross(vec3f(0., 1., 0.), V0)); let Y = cross(V0, X); var P = P0; if (q.c.a < 0.) { let d = q.v.xyz; let l = length(d); let y = d / max(l, 1e-3); let x = normalize(cross(y, V0)); P += x * cr.x * q.p.w + y * cr.y * l * .5; } else { P += (X * cr.x + Y * cr.y) * q.p.w; } let cp = F.vp * vec4f(P, 1.); var L = vec3f(1.); if (q.c.a > 0.) { let sh = hardShadow(P0); let c0 = dot(-V0, F.key.xyz); L = F.keyC.rgb * F.key.w * sh * (.16 + .9 * hg(c0, .55)) + irradiance(vec3f(0., 1., 0.)) * .28 + lampSum(P0, cp, V0) * .35; let f = fogP(cp); L = L * f.a; } return V(cp, cr, L, q.c, P, vec4f(q.v.w, q.p.w, smoothstep(.5, 2.6, length(P0) - q.p.w * .7), 0.)); }
struct O { @location(0) c: vec4f, @location(1) r: vec4f }
@fragment fn fs(v: V) -> O { if (v.c.a < 0.) { let a = (1. - v.uv.x * v.uv.x) * (1. - v.uv.y * v.uv.y); return O(vec4f(v.c.rgb * a * -v.c.a, 0.), vec4f(a)); } let r = length(v.uv); if (r > 1.) { discard; } let ca = cos(v.s.x); let sa = sin(v.s.x); let q = mat2x2f(ca, sa, -sa, ca) * v.uv; let n = textureSampleLevel(NZ, RS, q * .19 + v.s.x * .37, 0.).r * .6 + textureSampleLevel(NZ, RS, q * .47 + v.s.x, 0.).g * .4; let d = textureLoad(DP, vec2i(v.p.xy), 0); let sz = select(F.cam.w / d, 1e5, d <= 0.); let soft = sat((sz - F.cam.w / v.p.z) / (.25 + v.s.y * .4)); var a = smoothstep(1., .1, r + (n - .5) * 1.1) * v.c.a * soft * v.s.z; if (a < .003) { discard; } let up = .78 + .22 * -v.uv.y * -1.; return O(vec4f(v.c.rgb * v.L * up * a, a), vec4f(a * .7)); }`;
const SKID = `#include "frame"
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) a: f32, @location(2) @interpolate(flat) k: f32 }
@vertex fn vs(@location(0) p: vec3f, @location(1) d: vec4f) -> V { let P = relOf(p); var c = F.vp * vec4f(P, 1.); c.z += .00035 * c.w * F.cam.w / max(c.w, .1) * 6.; return V(c, vec2f(d.x * 2. - 1., d.y), d.z, d.w); }
struct O { @location(0) c: vec4f, @location(1) r: vec4f }
@fragment fn fs(v: V) -> O { let e = smoothstep(1., .72, abs(v.uv.x)); let g = .55 + .45 * smoothstep(.2, .5, abs(fract(v.uv.x * 2.2 + .5) - .5)); let a = v.a * e * g * .78; return O(vec4f(vec3f(0.), a), vec4f(0.)); }`;
export class Fx {
  constructor(R) {
    this.R = R; const l = this.l = layout('vf', 'ro', 'deparr', 'cmp', 'sn', 'tex', 's', '3d', 'tex', 's', 'ro', 'ro', 'dep'), lu = layout('vf', 'u'), lp = layout('vf', 'ro'); TARGETS[0].format = G.hdr; const D = { format: DEPTH, write: false, cmp: 'greater' }, g = [R.g0, l];
    this.p = { air: render('air', { groups: [...g, lu], code: AIR, targets: TARGETS, depth: D, topology: 'triangle-strip' }), puff: render('puffs', { groups: [...g, lp], code: PUFF, targets: TARGETS, depth: D, topology: 'triangle-strip' }), skid: render('skid marks', { groups: [R.g0], code: SKID, targets: [{ format: G.hdr, blend: { color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }, { format: 'r8unorm', writeMask: 0 }], depth: D, buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'unorm8x4' }] }] }) };
    this.air = [0, 1, 2].map(i => { const u = buf('air' + i, 64, UB()); return { u, b: group(lu, u), n: 0 }; }); this.MP = 900; this.pb = buf('puffs', this.MP * 48, SB()); this.pbg = group(lp, this.pb); this.pa = new Float32Array(this.MP * 12); this.ps = []; this.np = 0; this.MS = 6000; this.sv = buf('skids', this.MS * 6 * 16, VB()); this.sn = 0; this.sfull = false; this.last = {}; this.sb = new ArrayBuffer(96); this.sf = new Float32Array(this.sb); this.su = new Uint8Array(this.sb);
  }
  bind(R) { const S = G.samp; this.b1 = group(this.l, R.sky.sh, R.sm, S.cmp, S.near, R.ridge, S.lin, R.fogI, R.noise, S.rep, R.lp, R.li, R.dep); }
  // one piece of rubber on the road; id keeps the four wheels apart
  skid(id, p, right, w, a) { const L = this.last[id]; if (!L || a < .04 || Math.hypot(p[0] - L.p[0], p[2] - L.p[2]) > 2.5) { this.last[id] = a < .04 ? null : { p, r: right, a, d: 0 }; return; } const len = Math.hypot(p[0] - L.p[0], p[2] - L.p[2]); if (len < .22) return; const y = .012, A = [V.mad(L.p, L.r, -w), V.mad(L.p, L.r, w), V.mad(p, right, -w), V.mad(p, right, w)], o = [0, 1, 2, 1, 3, 2]; o.forEach((k, i) => { this.sf.set([A[k][0], A[k][1] + y, A[k][2]], i * 4); const b = i * 16 + 12; this.su[b] = k & 1 ? 255 : 0; this.su[b + 1] = 128; this.su[b + 2] = 255 * clamp(k > 1 ? a : L.a); this.su[b + 3] = 0; }); G.queue.writeBuffer(this.sv, this.sn * 96, this.sb); if (++this.sn >= this.MS) { this.sn = 0; this.sfull = true; } this.last[id] = { p, r: right, a }; }
  puff(o) { if (this.ps.length >= this.MP) this.ps.shift(); this.ps.push({ t: 0, life: 1.4, size: .3, grow: 1.6, rise: .5, drag: 1.4, a: .5, c: [.8, .8, .8], spin: Math.random() * 6, ...o }); }
  spark(p, v) { if (this.ps.length < this.MP) this.ps.push({ t: 0, life: .25 + Math.random() * .5, size: .006, p, v, c: [1, .55, .2], a: -30, spark: 1 }); }
  step(dt, wind) { const w = wind || [0, 0]; let k = 0; for (const q of this.ps) { q.t += dt; if (q.t > q.life) continue; const d = Math.exp(-dt * (q.spark ? .6 : q.drag)); q.v = [q.v[0] * d + (q.spark ? 0 : w[0] * (1 - d)), q.v[1] * d + (q.spark ? -9.8 * dt : q.rise * dt - (q.fall || 0) * dt), q.v[2] * d + (q.spark ? 0 : w[1] * (1 - d))]; q.p = V.mad(q.p, q.v, dt); this.ps[k++] = q; } this.ps.length = k; }
  prepare(enc, R, e, dt) {
    const c = R.cam.pos, A = this.pa; this.np = 0; const list = this.ps.map(q => [q, (q.p[0] - c[0]) ** 2 + (q.p[1] - c[1]) ** 2 + (q.p[2] - c[2]) ** 2]).sort((a, b) => b[1] - a[1]); for (const [q] of list) { const f = q.t / q.life, o = this.np++ * 12; A[o] = q.p[0] - c[0]; A[o + 1] = q.p[1] - c[1]; A[o + 2] = q.p[2] - c[2]; A[o + 3] = q.spark ? q.size : q.size + q.grow * Math.sqrt(q.t); if (q.spark) { A[o + 4] = q.v[0] * .022; A[o + 5] = q.v[1] * .022; A[o + 6] = q.v[2] * .022; } A[o + 7] = q.spin; A[o + 8] = q.c[0]; A[o + 9] = q.c[1]; A[o + 10] = q.c[2]; A[o + 11] = q.spark ? q.a * (1 - f) * (e.night > .5 ? .35 : 1) : q.a * Math.min(1, f * 8) * (1 - f) ** 1.5; } if (this.np) G.queue.writeBuffer(this.pb, 0, A, 0, this.np * 12);
    const L = this.layers || []; this.air.forEach((a, i) => { const k = L[i]; a.n = k ? k.n | 0 : 0; if (k && a.n) G.queue.writeBuffer(a.u, 0, new Float32Array([...k.box, k.kind, k.size, k.fall, k.spin, k.lamp ?? .5, ...k.c, k.a, e.wind[0] * k.wind, e.wind[1] * k.wind, 0, 0])); });
  }
  forward(r) {
    if (!this.b1) return; if (this.p.skid.p && (this.sn || this.sfull)) { r.setPipeline(this.p.skid.p); r.setVertexBuffer(0, this.sv); r.draw((this.sfull ? this.MS : this.sn) * 6); } r.setBindGroup(1, this.b1); if (this.p.puff.p && this.np) { r.setPipeline(this.p.puff.p); r.setBindGroup(2, this.pbg); r.draw(4, this.np); } if (this.p.air.p) for (const a of this.air) if (a.n) { r.setPipeline(this.p.air.p); r.setBindGroup(2, a.b); r.draw(4, a.n); }
  }
}
