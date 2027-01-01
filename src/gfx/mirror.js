import { G, tex, buf, layout, group, render, compute, UB, SB } from '../core/gpu.js';
import { V } from '../core/math.js';
import { DEPTH } from './gbuffer.js';
import { VLAYOUT } from '../world/mesh.js';
// What the car sees around it, drawn once per frame into a round 180-degree picture and used for reflections in paint, glass and wet roads.
const PROJ = () => `
@group(2) @binding(0) var<uniform> EYE: vec4f; // relative to the camera
fn dome(P: vec3f) -> vec4f { let d = P - EYE.xyz; let l = length(d); let e = asin(clamp(d.y / max(l, 1e-3), -1., 1.)); let r = (1.5707963 - e) / 2.2; let h = max(length(d.xz), 1e-4); let q = d.xz / h * r; return vec4f(q.x, -q.y, clamp(1. - l / 1500., 0., 1.), 1.); }
// a flat triangle close under the car would be bent across the whole picture; drop every pixel that does not lie where its point belongs
fn off(p: vec4f, P: vec3f) -> bool { return distance(dome(P).xy, vec2f(p.x, -p.y) / ${(G.soft ? 96 : 192).toFixed(1)} + vec2f(-1., 1.)) > .07; }
fn lit(alb: vec3f, N: vec3f, P: vec3f, k: f32) -> vec3f { let m = ridge(P); let s = m * k; return alb / PI * (F.keyC.rgb * F.key.w * s * sat(dot(N, F.key.xyz) * .7 + .3) + irradiance(N) * .55); }
fn airf(c: vec3f, d: f32) -> vec3f { let f = exp(-d * (.00035 * F.air.x + F.fogA.x * 2.)); return mix(irradiance(vec3f(0., 1., 0.)) / PI * 1.2, c, f); }
`;
const SHR = `
@group(3) @binding(0) var<storage, read> SHB: array<vec4f>;
@group(3) @binding(1) var TS: texture_2d<f32>;
@group(3) @binding(2) var LQ: sampler;
#include "shlight"
fn ridge(P: vec3f) -> f32 { let W = worldOf(P); let t = textureSampleLevel(TS, LQ, (W.xz + 8192.) / 16384., 0.).r; return smoothstep(-8., 8., W.y + 3. - t); }
`;
export class Mirror {
  constructor(R, trees, st) {
    this.R = R; this.trees = trees; this.st = st; const n = this.n = G.soft ? 192 : 384; this.t = R.mirror = tex('mirror', 'rgba16float', [n, n], { rt: 1 }); this.z = tex('mirror z', DEPTH, [n, n], { rt: 1 }); this.u = buf('mirror eye', 16, UB()); const lu = layout('vf', 'u'), ls = layout('vf', 'ro', 'tex', 's'); this.bu = group(lu, this.u); this.bs = group(ls, R.sky.sh, R.ridge, G.samp.lin); const T = R.terrain, tg = ['rgba16float'];
    this.pt = render('mirror land', { groups: [R.g0, T.layout, lu, ls], code: T.headCode + T.vertCode + PROJ() + SHR + `struct VM { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) w: vec2f }
     @vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VM { let w = place(vi, ii); let P = relOf(w); return VM(dome(P), P, w.xz); }
     @fragment fn fs(v: VM) -> @location(0) vec4f { if (off(v.p, v.P)) { discard; } let uv = (v.w + 8192.) / 16384.; let q = textureSampleLevel(NT, LS, uv, 0.).xy * 2. - 1.; let N = normalize(vec3f(q.x, sqrt(max(.02, 1. - dot(q, q))), q.y)); let a = textureSampleLevel(M1, LS, uv, 0.).rgb; let b = textureSampleLevel(M2, LS, uv, 0.).rgb; var c = mix(vec3f(.16, .13, .07), vec3f(.055, .075, .025), a.g); c = mix(c, vec3f(.03, .036, .016), a.r); c = mix(c, vec3f(.33, .27, .18), b.r); c = mix(c, vec3f(.72), b.g); c = mix(c, vec3f(.36, .16, .08), b.b); c = mix(c, vec3f(.15, .145, .135), smoothstep(.22, .34, 1. - N.y) * (1. - b.b)); c = mix(c, vec3f(.78), F.wx.w * .8); c = mix(c, vec3f(.13, .13, .135), EYE.w * .85); return vec4f(airf(lit(c, N, v.P, mix(.7, .12, EYE.w)), length(v.P)), 1.); }`, targets: tg, depth: {} });
    const lc = layout('v', 'ro'); this.bc = group(lc, st.co); const wall = (kind) => render('mirror ' + kind, { groups: [R.g0, lc, lu, ls], buffers: VLAYOUT, targets: tg, depth: {}, code: `#include "frame"
@group(1) @binding(0) var<storage, read> CO: array<vec4f>;
` + PROJ() + SHR + `struct VM { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) N: vec3f, @location(2) uv: vec2f, @location(3) c: vec4f, @location(4) @interpolate(flat) m: vec4u }
     @vertex fn vs(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) c: vec4f, @location(4) m: vec4u, @builtin(instance_index) ii: u32) -> VM { let P = relOf(CO[ii].xyz) + p; return VM(dome(P), P, n.xyz, uv, c, m); }
     fn wall(v: VM) -> vec4f { let N = normalize(v.N); var a = v.c.rgb * v.c.rgb * .8; let cell = floor(v.uv / vec2f(3., 3.4)); let f = abs(fract(v.uv / vec2f(3., 3.4)) - .5) * 2.; let win = step(max(f.x - .25, f.y - .1), .55) * step(abs(N.y), .5); let h = hash12(cell + f32(v.m.z)); let on = F.fogC.w * step(h, f32(v.m.w) / 255. * .8 + select(0., .5, v.m.x == 3u && v.uv.y < 3.4)); a = mix(a, vec3f(.05, .07, .08), win * .8); let c = lit(a, N, v.P, mix(.6, .7 * smoothstep(5., 38., v.P.y - EYE.y), EYE.w)) + win * on * mix(vec3f(1., .62, .30), vec3f(.75, .88, 1.), step(.5, fract(h * 9.))) * select(.05, .22, v.m.x == 3u && v.uv.y < 3.4); return vec4f(airf(c, length(v.P)), 1.); }
     fn road(v: VM) -> vec4f { return vec4f(lit(vec3f(.058, .058, .062) * mix(1., .6, F.wx.x), vec3f(0., 1., 0.), v.P, mix(.55, .10, EYE.w)), 1.); }
     @fragment fn fs(v: VM) -> @location(0) vec4f { if (off(v.p, v.P)) { discard; } return ${kind}(v); }` }); this.pw = wall('wall'); this.pr = wall('road');
    const lf = trees.lf; this.pf = render('mirror trees', { groups: [R.g0, lf, lu, ls], code: trees.farHead + PROJ() + SHR + `struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) lay: i32, @location(2) P: vec3f, @location(3) @interpolate(flat) yaw: f32 }
     @vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let t = T[VIS[ii]]; let m = tMod(t.k); let s = tSize(t.k); let z = SZ[m]; let P = relOf(t.p); let q = vec2f(f32(vi & 1u), f32(vi >> 1u)); let f = normalize(vec3f(EYE.x - P.x, 0., EYE.z - P.z)); let r = vec3f(f.z, 0., -f.x); let p = P + r * (q.x * 2. - 1.) * z.y * z.z * s + vec3f(0., (q.y - .02) * z.x * z.w * s, 0.); let v = floor(fract((atan2(f.x, f.z) - tYaw(t.k)) / 6.2831853 + 1.) * 8.); var c = dome(p); if (length(P - EYE.xyz) < z.y * s * .7) { c = vec4f(0.); } return V(c, vec2f((v + clamp(q.x, .01, .99)) / 8., 1. - q.y), i32(m), p, tYaw(t.k)); }
     @fragment fn fs(v: V) -> @location(0) vec4f { let c = textureSample(IA, LS, v.uv, v.lay); if (c.a < .4) { discard; } let n = textureSampleLevel(IN, LS, v.uv, v.lay, 1.); let N = rotY(octD(n.xy), v.yaw); return vec4f(airf(lit(c.rgb / max(c.a, .5) * mix(.5, 1., n.z), N, v.P, .55 * n.z), length(v.P)), 1.); }`, targets: tg, depth: {}, topology: 'triangle-strip' });
  }
  prepare(enc, R) {
    if (!this.pt.p || !this.pf.p || !this.eye) return; const cam = R.cam.pos, e = this.eye, T = R.terrain; G.queue.writeBuffer(this.u, 0, new Float32Array([e[0] - cam[0], e[1] - cam[1], e[2] - cam[2], this.urban || 0])); if (!(R.frame % 8) || !this.np) { const pl = this.pl ||= new Float32Array(1600); this.np = Math.min(400, T.select(e, null, pl, 0, .22)); T.patch3 ||= buf('patches3', 6400, SB()); G.queue.writeBuffer(T.patch3, 0, pl, 0, this.np * 4); T.bg3 ||= T.makeGroup(T.patch3); }
    const r = enc.beginRenderPass({ label: 'mirror', colorAttachments: [{ view: this.t.v, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }], depthStencilAttachment: { view: this.z.v, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' }, timestampWrites: R.T.w('mirror') }); r.setBindGroup(0, R.bg0); r.setBindGroup(2, this.bu); r.setBindGroup(3, this.bs); r.setPipeline(this.pt.p); r.setBindGroup(1, T.bg3); r.setIndexBuffer(T.ib, 'uint16'); r.drawIndexed(T.ni, this.np); if (this.pw.p && this.pr.p) { r.setBindGroup(1, this.bc); for (const [n, p, rad] of [['road', this.pr, 150], ['bld', this.pw, 260]]) { r.setPipeline(p.p); for (const c of this.st.cells.values()) { const m = c.parts[n]; if (!m || Math.max(Math.abs(c.cx * 256 + 128 - e[0]), Math.abs(c.cz * 256 + 128 - e[2])) > rad) continue; r.setVertexBuffer(0, m.v); r.setIndexBuffer(m.i, 'uint32'); r.drawIndexed(m.n, 1, 0, 0, c.slot); } } } const t = this.trees; if (t.n && t.ringArgs) { r.setPipeline(this.pf.p); r.setBindGroup(1, t.fbg); r.drawIndirect(t.args, t.ringArgs); } r.end();
  }
}
