import { G, tex, buf, layout, group, render, VB, IB } from '../core/gpu.js';
import { mipmaps } from './textures.js';
import { pipelinesReady } from '../core/gpu.js';
import { DEPTH } from './gbuffer.js';
// Sea, lake and river: moving waves, reflections of the sky and of what stands behind, depth colour and foam at the shore.
const WAVES = `@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2. - 1., f32(i & 2u) * 2. - 1., 0., 1.); }
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { let u = p.xy / 512. * 6.2831853; var d = vec2f(0.); var h = 0.; for (var i = 0; i < 34; i++) { let f = f32(i); let a = f * 2.399963 + sin(f * 7.1) * .6; let k = floor(1.6 + f * .62 + .4 * sin(f * 3.)); let v = round(vec2f(cos(a), sin(a)) * k); let l = max(length(v), 1.); let am = 1. / pow(l, 1.25); let ph = dot(u, v) + f * 5.31; let s = sin(ph) * .5 + .5; let w = pow(s, 1.7); h += am * w; d += v * am * 1.7 * pow(max(s, 1e-3), .7) * cos(ph) * .5; } return vec4f(d * .115 + .5, h * .28, 1.); }`;
const CODE = `#include "frame"
#include "brdf"
@group(1) @binding(0) var WN: texture_2d<f32>;
@group(1) @binding(1) var RS: sampler;
@group(1) @binding(2) var LS: sampler;
@group(1) @binding(3) var ENV: texture_cube<f32>;
@group(1) @binding(4) var DP: texture_depth_2d;
@group(1) @binding(5) var AP: texture_3d<f32>;
@group(1) @binding(6) var FG: texture_3d<f32>;
@group(1) @binding(7) var HZ: texture_2d<f32>;
@group(1) @binding(8) var HC: texture_2d<f32>;
@group(1) @binding(9) var HB: texture_2d<f32>;
@group(1) @binding(10) var SM: texture_depth_2d_array;
@group(1) @binding(11) var SC: sampler_comparison;
@group(1) @binding(12) var SN: sampler;
@group(1) @binding(13) var TS: texture_2d<f32>;
@group(1) @binding(14) var<storage, read> SHB: array<vec4f>;
@group(1) @binding(15) var<storage, read> LP: array<Lamp>;
@group(1) @binding(16) var<storage, read> LI: array<u32>;
#include "tmap"
#include "ssr"
#include "shadow"
#include "shlight"
#include "lamps"
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) k: f32, @location(2) w: vec2f, @location(3) fl: vec2f }
fn swell(w: vec2f, t: f32) -> f32 { return sin(dot(w, vec2f(.061, .034)) + t * .78) * .30 + sin(dot(w, vec2f(-.043, .082)) + t * .93) * .19 + sin(dot(w, vec2f(.142, -.093)) + t * 1.5) * .075; }
@vertex fn sea(@location(0) a: vec4f) -> V { let r = a.z; var P = vec3f(a.x, 0., a.y); let w = vec2f(P.x, P.z) + F.cam.xz; let am = clamp(F.wind.z * .16 + .25, .3, 1.6) * smoothstep(420., 40., r); P.y = -F.cam.y + swell(w, F.time.x) * am; return V(F.vp * vec4f(P, 1.), P, 0., w, vec2f(0.)); }
@vertex fn body(@location(0) a: vec4f, @location(1) b: vec4f) -> V { let P = relOf(a.xyz); return V(F.vp * vec4f(P, 1.), P, a.w, a.xz, b.xy); }
struct O { @location(0) c: vec4f, @location(1) r: f32 }
@fragment fn fs(v: V) -> O { let px = vec2i(v.p.xy); let uv = v.p.xy * F.res.zw; let dist = length(v.P); let V0 = -v.P / dist; let t = F.time.x; let wd = clamp(F.wind.z * .10, .22, 1.3); var c: vec2f; let w = v.w; let calm = select(1., select(.42, .75, v.k > 1.5), v.k > .5);
 let d1 = textureSample(WN, RS, w * .0105 + vec2f(.011, .006) * t).rg - .5; let d2 = textureSample(WN, RS, w * .041 + vec2f(-.021, .017) * t + d1 * .05).rg - .5; let d3 = textureSample(WN, RS, w * .163 + vec2f(.035, -.05) * t).rg - .5; let flow = textureSample(WN, RS, w * .22 - v.fl * t * .22).rg - .5; var g = d1 * .55 + d2 * .75 + d3 * .55; if (v.k > 1.5) { g = d3 * .5 + flow * 1.1; } g *= wd * calm * 1.15; g += (textureSample(WN, RS, w * .61 + t * vec2f(.09, .07)).rg - .5) * F.wx.z * .5;
 var N = normalize(vec3f(-g.x, 1., -g.y)); let nv0 = max(dot(N, V0), .015); let far = smoothstep(80., 4000., dist); N = normalize(mix(N, vec3f(0., 1., 0.), far * .55)); let nv = clamp(dot(N, V0), .02, 1.); let ro = mix(.055, .24, far) + wd * .03; let fr = .02 + .98 * pow(1. - nv, 5.) * (1. - ro * .8); var R = reflect(-V0, N); R.y = abs(R.y) + .01; R = normalize(R); var rf = textureSampleLevel(ENV, LS, R, ro * 5.).rgb * mix(.45, 1., F.sunE.w);
 let hs = hash12(v.p.xy + F.time.z % 32.); if (F.dbg.w < .5) { let s = ssr(v.P + N * .05, normalize(vec3f(R.x, max(R.y, .03), R.z)), hs, 14, min(700., 20. + dist * 2.5), .15); rf = rf * (1. - s.a) + s.rgb * s.a; }
 var sh = ridge(v.P); if (dist < 600. && F.key.w > 0.) { sh = sunShadow(v.P, vec3f(0., 1., 0.), hs * 6.28, 3); } let sunE = F.keyC.rgb * F.key.w * sh; var c0 = rf * fr + sunE * specL(N, V0, F.key.xyz, vec3f(.02), ro + .035) * sat(dot(N, F.key.xyz)) * mix(.16, 1., F.sunE.w); 
 let ci = cluster(uv, v.p.w) * 25u; let cn = LI[ci]; for (var i = 1u; i <= cn; i++) { let l = LP[LI[ci + i]]; let q = lampAt(l, v.P); c0 += l.c.rgb * q.w * specL(N, V0, q.xyz, vec3f(.02), .16) * sat(dot(N, q.xyz)); }
 let d = textureLoad(DP, px, 0); let zs = F.cam.w / max(d, 1e-7); let zw = F.cam.w / v.p.z; let th = max(0., (zs - zw)) * dist / max(zw, .01); let Pf = v.P * (zs / max(zw, .01)); let hd = select(v.P.y - Pf.y, 60., d <= 0.); let ab = select(vec3f(.42, .105, .075), vec3f(.46, .14, .13), v.k > .5); let T = exp(-min(th, 80.) * ab); let deep = select(vec3f(.006, .040, .050), select(vec3f(.010, .045, .042), vec3f(.030, .050, .032), v.k > 1.5), v.k > .5); let L = (sunE * max(F.key.y, .08) + irradiance(vec3f(0., 1., 0.))) / PI; c0 += deep * L * 1.6 * (1. - T.g) * (1. - fr); c0 += vec3f(.02, .10, .085) * L * sat(g.x * 1.4 + .12) * .35 * (1. - far) * (1. - fr);
 // foam: a line that breathes along the shore, streaks in strong wind
 let fn1 = textureSample(WN, RS, w * .29 + vec2f(.02, .015) * t).b; let fn2 = textureSample(WN, RS, w * .083 - vec2f(.012, .01) * t).b; let edge = smoothstep(1.15 + .45 * sin(t * .5 + fn2 * 9.), 0., hd) * select(1., .25, v.k > .5); var foam = smoothstep(.62, .92, edge * .75 + fn1 * .55) * smoothstep(-.1, .06, hd); foam = max(foam, smoothstep(.93, 1.05, fn1 * .6 + fn2 * .55 + wd * .10) * (1. - far) * select(1., 0., v.k > .5) * .7); if (v.k > 1.5) { foam = max(foam, smoothstep(.86, 1.0, fn1 * .8 + length(v.fl) * .12) * .5); } c0 = mix(c0, vec3f(.80) * L, foam); let al = max(1. - (1. - fr) * T.g, foam);
 let ap = textureSampleLevel(AP, LS, vec3f(uv, sqrt(sat(v.p.w / 28000.))), 0.); let f = textureSampleLevel(FG, LS, vec3f(uv, sat(log2(1. + v.p.w * F.fogA.w) / F.fogB.w) - .5 / f32(textureDimensions(FG).z)), 0.); c0 = c0 * ap.a + ap.rgb * al; c0 = c0 * f.a + f.rgb * al; return O(vec4f(max(c0, vec3f(0.)), al), .28 * (1. - far)); }`;
export class Water {
  constructor(R, world) {
    this.R = R; const D = G.device, t = this.t = tex('waves', 'rgba8unorm', [512, 512], { rt: 1, mips: true }), l0 = layout('f', 'u'), p = render('waves', { groups: [], targets: ['rgba8unorm'], code: WAVES }); this.job = pipelinesReady().then(async () => { const e = D.createCommandEncoder(), r = e.beginRenderPass({ colorAttachments: [{ view: t.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] }); r.setPipeline(p.p); r.draw(3); r.end(); const j = mipmaps(e, t, [0], 10, 'rgba8unorm'); await pipelinesReady(); j(); D.queue.submit([e.finish()]); });
    // rings around the camera, tight close by and wide far away
    const A = 144, B = 92, v = new Float32Array((A + 1) * B * 4), ix = []; for (let j = 0; j < B; j++) { const f = j / (B - 1), r = 1.2 + 46000 * f ** 5.2 + f * 120; for (let i = 0; i <= A; i++) { const a = i / A * Math.PI * 2, k = (j * (A + 1) + i) * 4; v[k] = Math.cos(a) * r; v[k + 1] = Math.sin(a) * r; v[k + 2] = r; if (j && i < A) { const q = j * (A + 1) + i; ix.push(q, q + 1, q - A - 1, q + 1, q - A, q - A - 1); } } } for (let i = 1; i < A - 1; i++) ix.push(0, i + 1, i); this.sv = buf('sea v', v.byteLength, VB(), v); this.si = buf('sea i', ix.length * 4, IB(), new Uint32Array(ix)); this.sn = ix.length;
    const b = [], bi = [], put = (x, y, z, k, fx = 0, fz = 0) => (b.push(x, y, z, k, fx, fz, 0, 0), b.length / 8 - 1), M = world.meta; { const [cx, cz] = M.lake.c.map(q => q * 1000), n = 40, k0 = b.length / 8; for (let j = 0; j <= 14; j++) for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, r = 1780 * j / 14; put(cx + Math.cos(a) * r, M.lake.y, cz + Math.sin(a) * r, 1); if (j && i < n) { const q = k0 + j * (n + 1) + i; bi.push(q, q + 1, q - n - 1, q + 1, q - n, q - n - 1); } } }
    { const q = M.river; let k0 = -1; q.forEach((p, i) => { const a = q[Math.max(0, i - 1)], c = q[Math.min(q.length - 1, i + 1)], dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l, w = p[3] + 5, y = p[2] - .62, k = b.length / 8, sp = 1 + Math.min(2, Math.abs(a[2] - c[2]) * .5); for (const s of [-1, -.4, .4, 1]) put(p[0] + nx * w * s, y, p[1] + nz * w * s, 2, dx / l * sp, dz / l * sp); if (k0 >= 0) for (let e = 0; e < 3; e++) bi.push(k0 + e, k0 + e + 1, k + e + 1, k0 + e, k + e + 1, k + e); k0 = k; }); }
    const B2 = new Float32Array(b); this.bv = buf('lake v', B2.byteLength, VB(), B2); this.bi = buf('lake i', bi.length * 4, IB(), new Uint32Array(bi)); this.bn = bi.length;
    const L = this.L = layout('f', 'tex', 's', 's', 'cube', 'dep', '3d', '3d', 'nof', 'tex', 'tex', 'deparr', 'cmp', 'sn', 'tex', 'ro', 'ro', 'ro'), tg = [{ format: G.hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }, { format: 'r8unorm' }], dp = { format: DEPTH, write: false, cmp: 'greater' };
    this.p1 = render('sea', { groups: [R.g0, L], code: CODE, vs: 'sea', targets: tg, depth: dp, buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }] }); this.p2 = render('lake', { groups: [R.g0, L], code: CODE, vs: 'body', targets: tg, depth: dp, buffers: [{ arrayStride: 32, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] });
  }
  bind(R) { this.bg = [0, 1].map(i => group(this.L, this.t, G.samp.rep, G.samp.lin, R.sky.env, R.dep, R.sky.ap, R.fogI, R.hz, R.hist[1 - i], R.bloom[0], R.sm, G.samp.cmp, G.samp.near, R.ridge, R.sky.sh, R.lp, R.li)); }
  forward(r, R) { if (!this.p1.p || !this.p2.p || !this.bg) return; const c = R.cam.pos; r.setBindGroup(1, this.bg[R.frame & 1]); if (this.near(c) || c[1] > 60) { r.setPipeline(this.p1.p); r.setVertexBuffer(0, this.sv); r.setIndexBuffer(this.si, 'uint32'); r.drawIndexed(this.sn); } r.setPipeline(this.p2.p); r.setVertexBuffer(0, this.bv); r.setIndexBuffer(this.bi, 'uint32'); r.drawIndexed(this.bn); }
  near() { return true; }
}
