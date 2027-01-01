import { G, tex, buf, layout, group, render, SB, VB, IB, UB } from '../core/gpu.js';
import { GB_STATIC, DEPTH } from './gbuffer.js';
import { VLAYOUT } from '../world/mesh.js';
import { CS } from '../world/cells.js';
import { facade } from './facade.js';
// Draws the squares of land the worker builds: road, verge and roadside things. One storage slot per square holds its offset.
const VS = `
struct VI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) c: vec4f, @location(4) m: vec4u }
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) c: vec4f, @location(4) @interpolate(flat) m: vec4u }
@vertex fn vs(v: VI, @builtin(instance_index) ii: u32) -> V { let P = relOf(CO[ii].xyz) + v.p; return V(F.vp * vec4f(P, 1.), P, v.n.xyz, v.uv, v.c, v.m); }`;
const HEAD = `#include "frame"
@group(1) @binding(0) var<storage, read> CO: array<vec4f>;
@group(1) @binding(1) var GA: texture_2d_array<f32>;
@group(1) @binding(2) var GN: texture_2d_array<f32>;
@group(1) @binding(3) var RA: texture_2d_array<f32>;
@group(1) @binding(4) var RN: texture_2d_array<f32>;
@group(1) @binding(5) var M1: texture_2d<f32>;
@group(1) @binding(6) var M2: texture_2d<f32>;
@group(1) @binding(7) var M3: texture_2d<f32>;
@group(1) @binding(8) var NZ: texture_2d<f32>;
@group(1) @binding(9) var PE: texture_2d<f32>;
@group(1) @binding(10) var AS: sampler;
@group(1) @binding(11) var LS: sampler;
@group(1) @binding(12) var RS: sampler;
@group(1) @binding(13) var SG: texture_2d_array<f32>;
`;
export const ROADFS = HEAD + '#include "gbuf"\n#include "snowcov"\n' + VS + `
fn sh0(hw: f32) -> f32 { return .95; }
fn ring(p: vec2f, t: f32) -> vec2f { let i = floor(p); var o = vec2f(0.); for (var y = 0; y <= 1; y++) { for (var x = 0; x <= 1; x++) { let c = i + vec2f(f32(x), f32(y)) - .5 * step(vec2f(.5), 1. - fract(p)) ; let h = hash33(vec3f(c, 3.)); let d = p - (c + .15 + .7 * h.xy); let l = length(d); let ph = fract(t * (1.1 + h.z * .6) + h.z * 9.); let w = sin(34. * (l - ph * .75)) * exp(-20. * abs(l - ph * .75)) * (1. - ph) * step(ph, .95); o += d / max(l, .02) * w; } } return o; }
@fragment fn fs(v: V) -> GB { let hw = v.c.b * 255. / 16.; let mark = i32(v.c.r * 255. / 16. + .5); let sf = i32(v.c.g * 255. / 16. + .5); let u = v.uv.x; let s = v.uv.y; let au = abs(u); let W = worldOf(v.P); let dist = length(v.P); let dx = vec2f(dpdx(u), dpdx(s)) * F.misc.w; let dy = vec2f(dpdy(u), dpdy(s)) * F.misc.w; let N = normalize(v.n); let id = f32(v.m.z); let wx = dpdx(v.P).xz * F.misc.w; let wy = dpdy(v.P).xz * F.misc.w;
 let q = vec2f(u, s); let n0 = textureSampleGrad(NZ, RS, vec2f(u * .021 + id * .37, s * .0083), dx * .021, dy * .021).rg; let n1 = textureSampleGrad(NZ, RS, q * .055 + id * .11, dx * .055, dy * .055).rg; let n2 = textureSampleGrad(NZ, RS, q * .31, dx * .31, dy * .31).rg; let n3 = textureSampleGrad(NZ, RS, q * 1.7, dx * 1.7, dy * 1.7).rg; let fade = smoothstep(140., 20., dist);
 // the tarmac: two looks, shifted every few metres so nothing repeats
 let k = .24; let seg = s / 11.; let i0 = floor(seg); let bl = smoothstep(.36, .64, fract(seg) + (n1.x - .5) * .25); let o0 = hash22(vec2f(i0, id)); let o1 = hash22(vec2f(i0 + 1., id)); let uv0 = q * k + o0; let uv1 = q * k + o1; let gx = dx * k; let gy = dy * k;
 let worn = sat(smoothstep(.42, .72, n0.x + (n1.y - .5) * .5)); let patchy = smoothstep(.60, .66, n0.y + (n1.x - .5) * .16) * .9; let la = select(0, 1, worn > .5 + (hash12(vec2f(i0, 7.)) - .5) * .3); let lb = select(la, 2, patchy > .5);
 let ca = textureSampleGrad(RA, AS, uv0, lb, gx, gy); let cb = textureSampleGrad(RA, AS, uv1, lb, gx, gy); let na = textureSampleGrad(RN, AS, uv0, lb, gx, gy); let nb = textureSampleGrad(RN, AS, uv1, lb, gx, gy); var c = mix(ca, cb, bl); var nr = mix(na, nb, bl); let hgt = c.a;
 let fine = textureSampleGrad(GN, AS, q * 1.35 + .3, 4, dx * 1.35, dy * 1.35); var t = (nr.xy * 2. - 1.) * 1.15 + (fine.xy * 2. - 1.) * .30 * fade; var alb = c.rgb * mix(vec3f(1.12, 1.10, 1.06), vec3f(.92, .94, .98), n0.y) * (.80 + .4 * n1.x); var ro = clamp(nr.z * .85 + .22, 0., 1.); var ao = mix(1., nr.w, .8);
 // wheels polish two bands in each lane and leave the middle oily
 let lane = select(hw * .5, 1.85, mark == 4); let cen = select(abs(au - lane), abs(fract((u + hw) / 3.7) - .5) * 3.7, mark == 4); let tr = exp(-sq((cen - .76) / .26)); let oil = exp(-sq(cen / .28)) * smoothstep(.35, .7, n1.y); alb *= 1. - .13 * tr - .22 * oil; ro -= .10 * tr + .06 * oil; t *= 1. - .35 * tr;
 var wetP = .8; var metal = 0.; let tun = step(30., f32(v.m.y)) * step(f32(v.m.y), 90.);
 if (sf > 0) { // white gravel or dirt track
  let g = textureSampleGrad(GA, AS, q * .42, 4, dx * .42, dy * .42); let gn = textureSampleGrad(GN, AS, q * .42, 4, dx * .42, dy * .42); let d = textureSampleGrad(GA, AS, q * .33 + .2, 5, dx * .33, dy * .33); let dn = textureSampleGrad(GN, AS, q * .33 + .2, 5, dx * .33, dy * .33); let rut = exp(-sq((au - .82) / .30)); let m = sat(select(.75, .18, sf == 2) + (n2.x - .5) * 1.1 - rut * .55 + (1. - smoothstep(.0, .35, au)) * .2); alb = mix(d.rgb * select(vec3f(2.3, 2.15, 1.9), vec3f(1.05), sf == 2), g.rgb * select(vec3f(1.25, 1.2, 1.08), vec3f(.7, .62, .5), sf == 2), m); t = mix(dn.xy, gn.xy, m) * 2. - 1.; ro = mix(dn.z, gn.z + .2, m); ao = mix(dn.w, gn.w, m); alb *= .85 + .3 * n1.x; let grassy = smoothstep(.22, .0, au) * step(1.5, f32(sf)) * smoothstep(.4, .6, n2.y); alb = mix(alb, vec3f(.05, .075, .02), grassy * .7); }
 // painted lines, chipped where the stones stand proud
 var ln = 0.; var yel = 0.; let px = max(fwidth(u) * .7, .004); let L = vec4f(.075, hw - .28, .0, .0); let edge = smoothstep(L.x + px, L.x - px, abs(au - L.y)); let mid = smoothstep(L.x + px, L.x - px, au); let ds = fract(s / 10.); let dash = smoothstep(.0, .01, ds) * smoothstep(.51, .5, ds); let two = smoothstep(.06 + px, .06 - px, abs(au - .14));
 if (mark == 1) { ln = max(edge, mid); yel = step(au, 1.) ; } if (mark == 2) { ln = max(edge, mid * dash); } if (mark == 3) { ln = max(edge, two); yel = step(au, 1.); } if (mark == 4) { let l4 = abs(fract((u + hw) / 3.7 + .5) - .5) * 3.7; ln = max(edge, smoothstep(L.x + px, L.x - px, l4) * dash * step(au, hw - 1.)); } if (mark == 5) { ln = mid * smoothstep(.31, .3, ds); }
 let wear = smoothstep(.12, .62, n2.x * .55 + n3.x * .25 + hgt * .35 + tr * .25 - .10 + (n0.x - .5) * .4); let pm = ln * mix(1., 1. - wear, .82); let paint = mix(vec3f(.70, .70, .67), vec3f(.74, .43, .05), yel) * (.78 + .3 * n2.y); alb = mix(alb, paint, pm); ro = mix(ro, .52, pm); t *= 1. - .6 * pm; wetP *= 1. - .5 * pm;
 // skid marks near bends, dirt washed in from the edge, crumbling border
 let grit = smoothstep(hw - .95 - .5 * n1.x, hw + .05, au + (n2.x - .5) * .7); let edg = smoothstep(hw - .02, hw + .10, au + (n2.y - .5) * .30 + (n3.x - .5) * .12);
 if (grit > .01 || edg > 0.) { let g = textureSampleGrad(GA, AS, W.xz * .62, 4, wx * .62, wy * .62); let gn = textureSampleGrad(GN, AS, W.xz * .62, 4, wx * .62, wy * .62); let gc = g.rgb * mix(select(vec3f(.60, .55, .47), vec3f(.50, .38, .27), sf == 2), vec3f(1.05, .62, .40), textureSampleLevel(M2, LS, (W.xz + 8192.) / 16384., 0.).b); let m = max(grit * smoothstep(.45, .62, n3.y * .5 + g.a * .5) * .55, edg); alb = mix(alb, gc, m); t = mix(t, (gn.xy * 2. - 1.) * 1.3, m); ro = mix(ro, .92, m); ao = mix(ao, gn.w, m); wetP = mix(wetP, .95, m); }
 // petals in spring, leaves in autumn: thick at the kerb, thin where cars pass
 let seaP = F.season.x * step(f32(v.m.x), 5.); let seaL = F.season.z * step(f32(v.m.x), 13.); if (seaP + seaL > .01 && dist < 160.) { let pe = textureSampleGrad(PE, AS, q * .62 + n1 * .05, dx * .62, dy * .62); let cover = sat(smoothstep(hw - 1.5, hw + .3, au + (n1.x - .5) * 2.4) * .72 * smoothstep(hw + sh0(hw), hw + .1, au + (n2.y - .5) * .5) + smoothstep(.60, .80, n1.y) * .26 - tr * .3 + .04); let th = 1. - cover * smoothstep(.36, .70, n0.x * .7 + n1.y * .35); let a = smoothstep(th, th + .12, pe.a * (.55 + .6 * n3.x)) * smoothstep(160., 90., dist); let lc = mix(pe.rgb, vec3f(luma(pe.rgb)) * mix(vec3f(1.1, .42, .10), vec3f(1.0, .2, .08), n3.y), step(.5, seaL)); alb = mix(alb, lc, a * max(seaP, seaL)); ro = mix(ro, .7, a); t *= 1. - a * .5; wetP *= 1. - a * .3; }
 // snow: banked at the sides, two clear tracks
 let m3 = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).rgb; let win = snowCov(W.y, m3.b) * smoothstep(-.4, .4, W.y * .002 + .4); if (win > .01) { let sn = textureSampleGrad(GA, AS, q * .33, 6, dx * .33, dy * .33); let snn = textureSampleGrad(GN, AS, q * .33, 6, dx * .33, dy * .33); let m = sat(win * 1.5 * (smoothstep(.15, .9, abs(cen - .76) + (n2.x - .5) * .5) + smoothstep(hw - .5, hw, au)) - .25 + (n1.x - .5) * .5) * (1. - tun); alb = mix(alb, sn.rgb, m); t = mix(t, snn.xy * 2. - 1., m * .8); ro = mix(ro, .7, m); wetP *= 1. - m; }
 // rain: water fills the low spots first
 var wet = F.wx.x * (1. - tun); if (wet > .01) { let low = n1.x * .55 + n0.y * .35 + (1. - hgt) * .22 + tr * .10 + smoothstep(hw - .6, hw, au) * .10 + select(0., .07, mark == 4); let pud = smoothstep(.0, .07, low - (1.02 - F.wx.y * .46)) * step(f32(sf), .5); let film = wet * (1. - pud) ; alb *= mix(1., .36, wet * wetP); ro = mix(ro, .25 - .10 * (1. - hgt), film * .9); t *= mix(1., .26, film); ro = mix(ro, .035, pud); alb *= mix(1., .75, pud); t *= 1. - pud * .97; ao = mix(ao, 1., pud); if (F.wx.z > .02 && dist < 45.) { t += ring(W.xz * 3.1, F.time.x) * .42 * F.wx.z * smoothstep(38., 8., dist) * mix(.10, 1., pud); } wetP = 0.; }
 let Nf = nmap(N, v.P, q, clamp(t, vec2f(-.95), vec2f(.95)) * mix(1., .35, smoothstep(30., 300., dist))); ro = max(ro, smoothstep(60., 500., dist) * .32 * (1. - wet)); let vis = m3.r * (1. - tun); return pack(sat3(alb), ao * (1. - .94 * tun), Nf, sat(ro), 0., metal, 0., wetP, vis); }`;
const VERGEFS = HEAD + '#include "groundmat"\n' + VS + `@fragment fn fs(v: V) -> GB { let W = worldOf(v.P); let g = groundMat(v.P, W, normalize(v.n), v.c.a * f32(v.m.x) / 255., v.p.xy); return g; }`;
export const PROPFS = HEAD + '#include "gbuf"\n#include "snowcov"\n' + VS + `
@fragment fn fs(v: V, @builtin(front_facing) ff: bool) -> GB { let lay = i32(v.m.x); let W = worldOf(v.P); let c = textureSampleBias(GA, AS, v.uv, lay, log2(F.misc.w)); let n = textureSampleBias(GN, AS, v.uv, lay, log2(F.misc.w)); var N = normalize(v.n); let rough = f32(v.m.y) / 255.; let metal = f32(v.m.z) / 255.; let glow = f32(v.m.w) / 255.; let m3 = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).rgb; let vis = m3.r; let on = F.fogC.w; let ux = dpdx(v.uv) * F.misc.w; let uy = dpdy(v.uv) * F.misc.w;
 N = nmap(N, v.P, v.uv, (n.xy * 2. - 1.) * smoothstep(120., 10., length(v.P))); if (lay == 31) { let s = textureSampleGrad(SG, AS, vec2f(v.uv.x, fract(v.uv.y * 2.)), i32(v.uv.y * 2.), ux * vec2f(1., 2.) * .75, uy * vec2f(1., 2.) * .75).rgb; if (glow > .004 && on > .5) { let k = s * s * 1.15 + s * .05; return pack(k, 1., N, .5, 2., 0., glow, 0., vis); } return pack(s * .82, v.c.a, N, .42, 0., 0., 0., .1, vis); } let nz = textureSampleLevel(NZ, RS, W.xz * .23 + W.y * .19, 0.).rg; var a = c.rgb * v.c.rgb * v.c.rgb * select(1., 1.9, lay == 15); if (lay == 15) { let rd = textureSampleLevel(M2, LS, (W.xz + 8192.) / 16384., 0.).b; if (rd > .05) { a = mix(a, vec3f(luma(a)) * vec3f(1.95, .92, .55), sat(rd * 1.4) * .92); } } if (glow > .004) { if (v.m.y != 0u || on > .5) { return pack(v.c.rgb * v.c.rgb, 1., N, .5, 2., 0., glow, 0., vis); } return pack(mix(v.c.rgb * v.c.rgb, vec3f(.7), .6), 1., N, .3, 0., 0., 0., 0., vis); } let grime = smoothstep(.45, .8, nz.x) * .28; a *= 1. - grime * (1. - metal); let sw = snowCov(W.y, m3.b); let sn = sw * smoothstep(.55, .8, N.y + (nz.y - .5) * .3) * step(.02, sw); a = mix(a, vec3f(.78, .8, .84), sat(sn * 1.3)); return pack(sat3(a), n.w * v.c.a, N, sat(rough * mix(.85, 1.1, n.z)), 0., metal, 0., select(.75, .15, lay == 12 || lay == 13), vis); }`;
const SHVS = `#include "frame"
@group(1) @binding(0) var<storage, read> CO: array<vec4f>;
@group(2) @binding(0) var<uniform> LV: mat4x4f;
@vertex fn vs(@location(0) p: vec3f, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f { return LV * vec4f(relOf(CO[ii].xyz) + p, 1.); }`;
export class Statics {
  constructor(R, worker, arrays) {
    this.R = R; this.wk = worker; this.cells = new Map(); this.req = new Map(); this.id = 1; this.free = Array.from({ length: 512 }, (_, i) => 511 - i); this.co = buf('squares', 512 * 16, SB()); this.near = 900; this.onTrees = null; this.queue = [];
    const L = this.L = layout('vf', 'ro', 'arr', 'arr', 'arr', 'arr', 'tex', 'tex', 'tex', 'tex', 'tex', 's', 's', 's', 'arr'), T = R.terrain; this.bg = group(L, this.co, arrays.ga, arrays.gn, arrays.ra, arrays.rn, T.m1, T.m2, T.m3, R.noise, arrays.pe, G.samp.ani, G.samp.lin, G.samp.rep, arrays.sg);
    const g = [R.g0, L], mk = (n, code, x = {}) => render(n, { groups: g, code, buffers: VLAYOUT, targets: GB_STATIC, depth: {}, cull: 'back', ...x }); this.p = { road: mk('road', ROADFS), side: mk('verge', VERGEFS), prop: mk('props', PROPFS), bld: mk('buildings', facade(HEAD, VS)), sh: render('static shadow', { groups: [R.g0, layout('v', 'ro'), R.gLV], code: SHVS, buffers: [{ arrayStride: 32, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }], depth: { bias: -2, slope: -2 }, cull: 'none' }) }; this.shb = group(layout('v', 'ro'), this.co);
  }
  message(m) { if (m.err) { console.error('Builder: ' + m.err); this.req.delete(m.id); return; } if (!m.c) return; const k = this.req.get(m.id); this.req.delete(m.id); if (k === undefined) return; this.queue.push([k, m.c]); }
  upload([k, c]) {
    if (!this.want.has(k)) return; const slot = this.free.pop(); if (slot === undefined) return; const e = { k, slot, cx: c.cx, cz: c.cz, o: c.o, trees: c.trees, lamps: c.lamps, solids: c.solids, parts: {} }; G.queue.writeBuffer(this.co, slot * 16, new Float32Array([...c.o, 0]));
    let lo = 1e9, hi = -1e9; for (const n of ['road', 'side', 'prop', 'bld']) { const m = c[n]; if (!m.n) continue; e.parts[n] = { v: buf(n + 'v', m.v.byteLength, VB(), new Uint8Array(m.v)), i: buf(n + 'i', m.i.byteLength, IB(), m.i), n: m.n }; const f = new Float32Array(m.v); for (let i = 1; i < f.length; i += 8) { if (f[i] < lo) lo = f[i]; if (f[i] > hi) hi = f[i]; } } e.lo = lo + c.o[1]; e.hi = hi + c.o[1]; this.cells.set(k, e); this.dirty = true;
  }
  // ask for what is near, drop what is far; at most `n` uploads per frame keeps the frame time flat
  stream(pos, vel = [0, 0, 0], n = 1) {
    const px = pos[0] + vel[0] * 2.2, pz = pos[2] + vel[2] * 2.2, R = this.near, c0 = Math.floor((px - R) / CS), c1 = Math.floor((px + R) / CS), d0 = Math.floor((pz - R) / CS), d1 = Math.floor((pz + R) / CS), want = this.want = new Map();
    for (let x = c0; x <= c1; x++) for (let z = d0; z <= d1; z++) { const dx = Math.max(x * CS - px, 0, px - x * CS - CS), dz = Math.max(z * CS - pz, 0, pz - z * CS - CS), d = Math.hypot(dx, dz); if (d < R) want.set((x + 64) * 256 + z + 64, d); }
    for (const [k, e] of this.cells) if (!want.has(k)) { const x = e.cx * CS + CS / 2 - px, z = e.cz * CS + CS / 2 - pz; if (Math.hypot(x, z) > R + CS * 1.3) { for (const p of Object.values(e.parts)) { p.v.destroy(); p.i.destroy(); } this.free.push(e.slot); this.cells.delete(k); this.dirty = true; } }
    const asked = new Set(this.req.values()), have = new Set(this.queue.map(q => q[0])), miss = [...want].filter(([k]) => !this.cells.has(k) && !asked.has(k) && !have.has(k)).sort((a, b) => a[1] - b[1]); for (const [k] of miss.slice(0, Math.max(0, 6 - asked.size))) { const id = this.id++; this.req.set(id, k); this.wk.postMessage({ id, cx: (k >> 8) - 64, cz: (k & 255) - 64 }); }
    for (let i = 0; i < n && this.queue.length; i++) this.upload(this.queue.shift()); this.pending = miss.length + this.req.size + this.queue.length; return this.pending;
  }
  // boxes standing in for every town that is not built in detail yet
  setFar(f, g) { const mk = (f, p) => ({ v: buf('far v', f.v.byteLength, VB(), new Uint8Array(f.v)), i: buf('far i', f.i.byteLength, IB(), f.i), rg: f.rg, p }); this.far = [mk(f, 'bld'), ...(g ? [mk(g, 'prop')] : [])]; G.queue.writeBuffer(this.co, 511 * 16, new Float32Array([0, 0, 0, 0])); this.free = this.free.filter(x => x !== 511); }
  drawFar(r, R) { for (const f of this.far || []) this.drawFar1(r, R, f); }
  drawFar1(r, R, f) { const pp = this.p[f.p].p; if (!pp) return; r.setPipeline(pp); r.setVertexBuffer(0, f.v); r.setIndexBuffer(f.i, 'uint32'); const c = R.cam.pos, pl = R.planes; for (const [k, i, n] of f.rg) { if (this.cells.has(k)) continue; const cx = ((k >> 8) - 64) * CS + CS / 2 - c[0], cz = ((k & 255) - 64) * CS + CS / 2 - c[2]; let ok = 1; for (const p of pl) if (p[0] * cx + p[2] * cz + p[3] + Math.abs(p[1]) * 900 < -190) { ok = 0; break; } if (ok) r.drawIndexed(n, 1, i, 0, 511); } }
  see(e, cam, planes) { const cx = e.cx * CS + CS / 2 - cam[0], cy = (e.lo + e.hi) / 2 - cam[1], cz = e.cz * CS + CS / 2 - cam[2], ex = CS / 2 + 8, ey = (e.hi - e.lo) / 2 + 1; for (const p of planes) if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -(Math.abs(p[0]) * ex + Math.abs(p[1]) * ey + Math.abs(p[2]) * ex)) return false; return true; }
  gbuffer(r, R) { r.setBindGroup(1, this.bg); const vis = [...this.cells.values()].filter(e => e.hi > -1e8 && this.see(e, R.cam.pos, R.planes)); this.drawFar(r, R); for (const n of ['bld', 'prop', 'road', 'side']) { const p = this.p[n].p; if (!p) continue; r.setPipeline(p); for (const e of vis) { const m = e.parts[n]; if (m) { r.setVertexBuffer(0, m.v); r.setIndexBuffer(m.i, 'uint32'); r.drawIndexed(m.n, 1, 0, 0, e.slot); } } } }
  shadow(r, R, k) { if (!this.p.sh.p) return; r.setPipeline(this.p.sh.p); r.setBindGroup(1, this.shb); for (const e of this.cells.values()) if (e.hi > -1e8 && this.see(e, R.cam.pos, k.planes)) for (const n of k.i < 2 ? ['bld', 'prop', 'side'] : ['bld', 'prop']) { const m = e.parts[n]; if (m) { r.setVertexBuffer(0, m.v); r.setIndexBuffer(m.i, 'uint32'); r.drawIndexed(m.n, 1, 0, 0, e.slot); } } }
}
