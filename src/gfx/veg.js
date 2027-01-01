import { G, tex, buf, layout, group, render, compute, SB, VB, IB, UB, DB, wgsl } from '../core/gpu.js';
import { M } from '../core/math.js';
import { GB_FORMATS, GB_STATIC, DEPTH } from './gbuffer.js';
import { loadArray, mipmaps } from './textures.js';
import './facade.js';
// Trees: the graphics card itself decides which ones are visible and how detailed each must be.
const MAXT = 1 << 17, NM = 24; // instances, models
// room for each model at each level: [full, medium, low]
const CAP = [96, 768, 1536], IMP = 65536, SHC = [96, 640, 2048, 2048]; // the last slice shares one list of 2048 * 24
wgsl('tree', `
struct Tree { p: vec3f, k: u32 }
fn tMod(k: u32) -> u32 { return k & 31u; }
fn tYaw(k: u32) -> f32 { return f32((k >> 5u) & 255u) * .0246399; }
fn tSize(k: u32) -> f32 { return f32((k >> 13u) & 255u) * .00784314; }
fn tTone(k: u32) -> f32 { return f32((k >> 21u) & 255u) * .00392157; }
fn rotY(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
// season picks the picture and tint for each kind of leaf: x layer, yzw tint, w>1 means "grey first"
fn leafRep(l: i32) -> f32 { return select(1., 2., (l >= 4 && l <= 12) || l == 18 || l == 19); }
struct Leaf { lay: i32, tint: vec3f, grey: f32, thin: f32 }
fn leafOf(l: i32, tone: f32, h: f32) -> Leaf { let s = F.season; var k = 0; var a = s.x; if (h > a) { k = 1; a += s.y; } if (k == 1 && h > a) { k = 2; a += s.z; } if (k == 2 && h > a) { k = 3; } let v = .72 + .56 * tone; var o = Leaf(l, vec3f(v), 0., 0.);
 if (l >= 4 && l <= 6) { if (k == 1) { o.lay = 7 + (l & 1); o.tint = vec3f(.80, .92, .62) * v; } if (k == 2) { o.lay = 7 + (l & 1); o.tint = mix(vec3f(5.2, 1.7, .5), vec3f(4.2, 2.5, .7), tone); o.grey = 1.; } if (k == 3) { o.thin = 1.; } }
 else if (l == 7 || l == 8 || l == 11 || l == 12) { if (k == 0) { o.tint = vec3f(1.15, 1.28, .75) * v; } if (k == 2) { o.tint = mix(vec3f(5.6, 2.3, .55), vec3f(4.4, 3.4, .8), tone) * (.8 + .4 * h); o.grey = 1.; } if (k == 3) { o.thin = 1.; } }
 else if (l == 9 || l == 10) { if (k < 2) { o.tint = select(vec3f(1.2, 1.55, .42), vec3f(1.7, 1.95, .5), k == 0) * v; o.grey = 1.; } if (k == 2) { o.tint = mix(vec3f(1.02, .56, .40), vec3f(1.12, .92, .62), tone); } if (k == 3) { o.thin = 1.; } }
 else if (l == 13) { o.tint = select(vec3f(.9, 1.1, .6), vec3f(2.2, 1.3, .5), k > 1) * v; o.grey = select(0., 1., k > 1); } else { o.tint = mix(vec3f(.92, .95, .80), vec3f(1.05, 1.0, .82), tone) * v; } return o; }
`);
const CULL = `#include "frame"
#include "tree"
struct View { pl: array<vec4f, 4>, d: vec4f, base: vec4u, info: vec4u } // d: level distances; base: first slot per level; info: args offset, instance count, mode
@group(1) @binding(0) var<storage, read> T: array<Tree>;
@group(1) @binding(1) var<storage, read_write> VIS: array<u32>;
@group(1) @binding(2) var<storage, read_write> AR: array<atomic<u32>>;
@group(1) @binding(3) var<uniform> U: View;
@group(1) @binding(4) var<storage, read> SZ: array<vec4f>; // height, radius
fn add(slot: u32, base: u32, cap: u32, i: u32) -> bool { let n = atomicAdd(&AR[slot * 5u + 1u], 1u); if (n < cap) { VIS[base + n] = i; return true; } atomicStore(&AR[slot * 5u + 1u], cap); return false; }
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) g: vec3u) { let i = g.x; if (i >= U.info.y) { return; } let t = T[i]; let m = tMod(t.k); let s = tSize(t.k); let P = relOf(t.p); let h = SZ[m].x * s; let r = SZ[m].y * s; let c = P + vec3f(0., h * .5, 0.); let rad = length(vec2f(h * .5, r)) + .4; for (var k = 0; k < 4; k++) { if (dot(U.pl[k].xyz, c) + U.pl[k].w < -rad) { return; } }
 let d = length(P) / max(.45, sqrt(h * .1)); let mode = U.info.z; let b = U.info.x;
 if (mode == 0u) { let j = hash12(t.p.xz) * .14 + .93; if (d < U.d.x * j) { if (add(b + m * 3u, U.base.x + m * ${CAP[0]}u, ${CAP[0]}u, i)) { return; } } if (d < U.d.y * j) { if (add(b + m * 3u + 1u, U.base.y + m * ${CAP[1]}u, ${CAP[1]}u, i)) { return; } } if (length(P) < U.d.w) { add(b + ${NM * 3}u, U.base.w, ${IMP}u, i); } }
 else { if (length(P) > U.d.w) { return; } let cp = U.base.y; if (mode == 2u) { add(b, U.base.x, cp, i); } else { add(b + m, U.base.x + m * cp, cp, i); } } }`;
const VSH = `
@group(1) @binding(0) var<storage, read> T: array<Tree>;
@group(1) @binding(1) var<storage, read> VIS: array<u32>;
@group(1) @binding(2) var LA: texture_2d_array<f32>;
@group(1) @binding(3) var BA: texture_2d_array<f32>;
@group(1) @binding(4) var BN: texture_2d_array<f32>;
@group(1) @binding(5) var AS: sampler;
@group(1) @binding(6) var M3: texture_2d<f32>;
@group(1) @binding(7) var LS: sampler;
struct TI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) e: vec4u }
fn sway(p: vec3f, w: f32, ph: f32, root: vec3f, t: f32) -> vec3f { let wd = F.wind.xy; let st = F.wind.z; let g = sin(t * 1.15 + root.x * .05 + root.z * .043) * .5 + sin(t * 2.3 + root.x * .11) * .25 + .55; let a = w * w * (.012 + .018 * p.y * .1) * st * g; let fl = w * .012 * st * sin(t * (5. + ph * 3.) + ph * 40. + p.x * 2.); return p + vec3f(wd.x / max(st, .1) * a + fl, fl * .6, wd.y / max(st, .1) * a - fl * .7); }
struct Pl { P: vec3f, N: vec3f, h: f32, tone: f32 }
fn put(v: TI, i: u32) -> Pl { let t = T[i]; let s = tSize(t.k); let y = tYaw(t.k); let q = rotY(v.p * s, y); let n = rotY(v.n.xyz, y); let P = relOf(t.p) + sway(q, v.n.w, f32(v.e.z) / 255., t.p, F.time.x); return Pl(P, n, hash12(t.p.xz * 1.37), tTone(t.k)); }
`;
const TREE = `#include "frame"
#include "gbuf"
#include "tree"
#include "snowcov"
` + VSH + `
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) @interpolate(flat) lay: i32, @location(4) tint: vec4f, @location(5) ao: f32 }
@vertex fn vsBark(v: TI, @builtin(instance_index) ii: u32) -> V { let q = put(v, VIS[ii]); return V(F.vp * vec4f(q.P, 1.), q.P, q.N, v.uv * vec2f(8., 32.), i32(v.e.x), vec4f(vec3f(.8 + .4 * q.tone), 0.), f32(v.e.y) / 255.); }
@vertex fn vsLeaf(v: TI, @builtin(instance_index) ii: u32) -> V { let q = put(v, VIS[ii]); let l = leafOf(i32(v.e.x), f32(v.e.w) / 255. * .6 + q.tone * .4, q.h); var pos = F.vp * vec4f(q.P, 1.); if (l.thin > .5) { pos = vec4f(0., 0., 0., 0.); } return V(pos, q.P, q.N, v.uv * leafRep(l.lay), l.lay, vec4f(l.tint, l.grey), f32(v.e.y) / 255.); }
@fragment fn fsBark(v: V) -> GB { let c = textureSampleBias(BA, AS, v.uv, v.lay, log2(F.misc.w)); let n = textureSampleBias(BN, AS, v.uv, v.lay, log2(F.misc.w)); let N = nmap(normalize(v.n), v.P, v.uv, (n.xy * 2. - 1.) * 1.3); let W = worldOf(v.P); let m3 = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).rgb; let vis = m3.r; let sn = snowCov(W.y, m3.b) * smoothstep(.35, .8, N.y); return pack(mix(sat3(c.rgb * v.tint.rgb), vec3f(.8), sn), v.ao, N, n.z, 0., 0., 0., .85, vis); }
fn leafPix(v: V, th: f32) -> vec4f { let c = textureSampleBias(LA, LS, v.uv, v.lay, log2(F.misc.w) - .25); let g = luma(c.rgb); return vec4f(select(c.rgb, vec3f(g), v.tint.w > .5) * v.tint.rgb, c.a); }
@fragment fn fsLeaf(v: V) -> GB { let cd = length(v.P); if (cd < 4.8 && ignT(v.p.xy) > smoothstep(1.7, 4.8, cd)) { discard; } /* leaves that would cover the camera melt away */ let c = leafPix(v, 0.); if (c.a < .40) { discard; } let W = worldOf(v.P); let m3 = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).rgb; let vis = m3.r; let N = normalize(v.n); let sn = snowCov(W.y, m3.b) * smoothstep(.15, .75, N.y) * .85; let pink = step(4., f32(v.lay)) * step(f32(v.lay), 6.); return pack(mix(sat3(c.rgb), vec3f(.82, .85, .9), sn), v.ao, N, mix(.62, .75, pink), 1., 0., mix(.75, .95, pink), .35, vis); }`;
const SHADOW = `#include "frame"
#include "tree"
` + VSH + `
@group(2) @binding(0) var<uniform> LV: mat4x4f;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) lay: i32 }
@vertex fn vsBark(v: TI, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f { let q = put(v, VIS[ii]); return LV * vec4f(q.P, 1.); }
@vertex fn vsLeaf(v: TI, @builtin(instance_index) ii: u32) -> V { let q = put(v, VIS[ii]); let l = leafOf(i32(v.e.x), .5, q.h); var p = LV * vec4f(q.P, 1.); if (l.thin > .5) { p = vec4f(0.); } return V(p, v.uv * leafRep(l.lay), l.lay); }
@fragment fn fsLeaf(v: V) { if (textureSample(LA, LS, v.uv, v.lay).a < .42) { discard; } }`;
// pictures of whole trees from eight sides, taken once by the game itself
const SNAP = `#include "frame"
#include "tree"
@group(1) @binding(0) var LA: texture_2d_array<f32>;
@group(1) @binding(1) var BA: texture_2d_array<f32>;
@group(1) @binding(2) var AS: sampler;
struct S { m: mat4x4f, k: vec4f }
@group(1) @binding(3) var<uniform> U: S;
struct TI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) e: vec4u }
struct V { @builtin(position) p: vec4f, @location(0) n: vec3f, @location(1) uv: vec2f, @location(2) @interpolate(flat) lay: i32, @location(3) tint: vec4f, @location(4) ao: f32 }
@vertex fn vs(v: TI) -> V { var o: V; o.p = U.m * vec4f(v.p, 1.); o.n = v.n.xyz; o.ao = f32(v.e.y) / 255.; if (U.k.x > .5) { let l = leafOf(i32(v.e.x), f32(v.e.w) / 255., .5); o.uv = v.uv * leafRep(l.lay); o.lay = l.lay; o.tint = vec4f(l.tint, l.grey); if (l.thin > .5) { o.p = vec4f(0.); } } else { o.uv = v.uv * vec2f(8., 32.); o.lay = i32(v.e.x); o.tint = vec4f(1., 1., 1., 0.); } return o; }
struct O { @location(0) a: vec4f, @location(1) n: vec4f }
@fragment fn fs(v: V) -> O { let l = textureSample(LA, AS, v.uv, v.lay); let b = textureSample(BA, AS, v.uv, min(v.lay, 8)); let leaf = U.k.x > .5; if (leaf && l.a < .4) { discard; } var c = select(b.rgb, l.rgb, leaf); if (v.tint.w > .5) { c = vec3f(luma(c)); } let n = octE(normalize(v.n)); return O(vec4f(sat3(c * v.tint.rgb), 1.), vec4f(n, v.ao, select(0., 1., leaf))); }`;
const FAR = `#include "frame"
#include "gbuf"
#include "tree"
#include "snowcov"
@group(1) @binding(0) var<storage, read> T: array<Tree>;
@group(1) @binding(1) var<storage, read> VIS: array<u32>;
@group(1) @binding(2) var<storage, read> SZ: array<vec4f>;
@group(1) @binding(3) var IA: texture_2d_array<f32>;
@group(1) @binding(4) var IN: texture_2d_array<f32>;
@group(1) @binding(5) var LS: sampler;
@group(1) @binding(6) var M3: texture_2d<f32>;
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) uv: vec2f, @location(2) @interpolate(flat) lay: i32, @location(3) @interpolate(flat) k: vec4f, @location(4) @interpolate(flat) yaw: f32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let t = T[VIS[ii]]; let m = tMod(t.k); let s = tSize(t.k); let z = SZ[m]; let P = relOf(t.p); let q = vec2f(f32(vi & 1u), f32(vi >> 1u)); let f = normalize(vec3f(-P.x, 0., -P.z)); let r = vec3f(f.z, 0., -f.x); let W = z.y * z.z * s; let H = z.x * z.w * s; var p = P + r * (q.x * 2. - 1.) * W + vec3f(0., (q.y - .02) * H, 0.); p += f * z.y * s * .35; let yaw = tYaw(t.k); let a = atan2(f.x, f.z) - yaw; let v = fract(a / 6.2831853 + 1.) * 8.; let v0 = floor(v); return V(F.vp * vec4f(p, 1.), p, vec2f(q.x, 1. - q.y), i32(m), vec4f(v0, v - v0, tTone(t.k), hash12(t.p.xz * 1.37)), yaw); }
@fragment fn fs(v: V) -> GB { let j = ignT(v.p.xy); let vi = (v.k.x + select(0., 1., j < smoothstep(.2, .8, v.k.y))) % 8.; let uv = vec2f((vi + clamp(v.uv.x, .004, .996)) / 8., v.uv.y); let dx = dpdx(v.uv) * vec2f(.125, 1.); let dy = dpdy(v.uv) * vec2f(.125, 1.); let c = textureSampleGrad(IA, LS, uv, v.lay, dx * F.misc.w, dy * F.misc.w); if (c.a < .36) { discard; } let n = textureSampleGrad(IN, LS, uv, v.lay, dx, dy); let N = rotY(octD(n.xy), v.yaw); let W = worldOf(v.P); let m3 = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).rgb; let vis = m3.r; let sn = snowCov(W.y, m3.b) * smoothstep(.1, .7, N.y) * .8; return pack(mix(sat3(c.rgb / max(c.a, .5) * (.74 + .5 * v.k.z)), vec3f(.8, .83, .88), sn), n.z, N, .75, select(0., 1., n.w > .4), 0., .7, .35, vis); }`;
const FARS = FAR.slice(0, FAR.indexOf('struct V {')) + `@group(2) @binding(0) var<uniform> LV: mat4x4f;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) lay: i32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let t = T[VIS[ii]]; let m = tMod(t.k); let s = tSize(t.k); let z = SZ[m]; let P = relOf(t.p); let q = vec2f(f32(vi & 1u), f32(vi >> 1u)); let f = normalize(vec3f(F.key.x, 0., F.key.z)); let r = vec3f(f.z, 0., -f.x); let p = P + r * (q.x * 2. - 1.) * z.y * z.z * s + vec3f(0., (q.y - .02) * z.x * z.w * s, 0.); let v = floor(fract((atan2(f.x, f.z) - tYaw(t.k)) / 6.2831853 + 1.) * 8.); return V(LV * vec4f(p, 1.), vec2f((v + clamp(q.x, .01, .99)) / 8., 1. - q.y), i32(m)); }
@fragment fn fs(v: V) { if (textureSample(IA, LS, v.uv, v.lay).a < .4) { discard; } }`;
export class Trees {
  async load(R, base) {
    this.R = R; const meta = this.meta = await (await fetch(base + 'trees.json')).json(), raw = new Uint8Array(await new Response((await fetch(base + 'trees.bin')).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), nv = meta.verts * 24;
    // positions, normals, uv, extras share one buffer
    this.vb = buf('tree v', nv, VB(), raw.subarray(0, nv)); const ix = new Uint32Array(raw.buffer.slice(nv, nv + meta.idx * 4)); this.ib = buf('tree i', ix.byteLength, IB(), ix); const T = base + 'tex/', sz = G.soft ? 256 : 512;
    [this.la, this.ba, this.bn] = await Promise.all([loadArray('leaves', meta.leaf.map(n => T + 'leaf_' + n + '.avif'), sz, true), loadArray('bark c', Array.from({ length: meta.bark }, (_, i) => `${T}bark${i}_c.avif`), sz, true), loadArray('bark n', Array.from({ length: meta.bark }, (_, i) => `${T}bark${i}_n.avif`), sz, false)]);
    this.inst = buf('trees', MAXT * 16, SB()); const views = 6, main = NM * CAP[0] + NM * CAP[1] + IMP; let off = main; this.shBase = SHC.map(c => { const o = off; off += c * NM; return o; }); this.ringBase = off; off += 4096; this.vis = buf('tree visible', off * 4, SB());
    this.slots = NM * 3 + 1 + 4 * NM + 1; this.args0 = new Uint32Array(this.slots * 2 * 5); this.args = buf('tree args', this.args0.byteLength, SB() | DB()); this.count = buf('tree counts', this.slots * 20, SB() | GPUBufferUsage.COPY_SRC);
    const sz4 = new Float32Array(NM * 4); meta.models.forEach((m, i) => sz4.set([m.h, m.r, 1.12, 1.03], i * 4)); this.sz = buf('tree sizes', sz4.byteLength, SB(), sz4);
    // counting args: one slot per level; draw args (bark + leaf) are copied from them
    this.fill = new Uint32Array(this.slots * 5); this.views = Array.from({ length: views }, (_, i) => ({ u: buf('tree view' + i, 128, UB()), data: new ArrayBuffer(128) }));
    const lc = this.lc = layout('c', 'ro', 'rw', 'rw', 'u', 'ro'); this.cull = compute('tree cull', { code: CULL, groups: [R.g0, lc] }); this.views.forEach(v => v.bg = group(lc, this.inst, this.vis, this.count, v.u, this.sz));
    const VL = [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'snorm8x4' }, { shaderLocation: 2, offset: 16, format: 'unorm16x2' }, { shaderLocation: 3, offset: 20, format: 'uint8x4' }] }];
    const l = this.l = layout('vf', 'ro', 'ro', 'arr', 'arr', 'arr', 's', 'tex', 's'); this.bg = group(l, this.inst, this.vis, this.la, this.ba, this.bn, G.samp.ani, R.terrain.m3, G.samp.lin); const g = [R.g0, l];
    this.p = { bark: render('bark', { groups: g, code: TREE, vs: 'vsBark', fs: 'fsBark', buffers: VL, targets: GB_STATIC, depth: {}, cull: 'back' }), leaf: render('leaves', { groups: g, code: TREE, vs: 'vsLeaf', fs: 'fsLeaf', buffers: VL, targets: GB_STATIC, depth: {} }), sb: render('bark shadow', { groups: [...g, R.gLV], code: SHADOW, vs: 'vsBark', buffers: VL, depth: { bias: -2, slope: -2 } }), sl: render('leaf shadow', { groups: [...g, R.gLV], code: SHADOW, vs: 'vsLeaf', fs: 'fsLeaf', targets: [], buffers: VL, depth: { bias: -2, slope: -2 } }) };
    const TW = G.soft ? 96 : 192, TH = G.soft ? 128 : 256; this.tw = TW; this.th = TH; this.ia = tex('tree pictures', 'rgba8unorm-srgb', [TW * 8, TH, NM], { rt: 1, mips: 6, view: { dimension: '2d-array' } }); this.in = tex('tree picture normals', 'rgba8unorm', [TW * 8, TH, NM], { rt: 1, mips: 6, view: { dimension: '2d-array' } }); this.zt = tex('snap z', DEPTH, [TW * 8, TH], { rt: 1 });
    const ls = layout('vf', 'arr', 'arr', 's', 'ud'); this.ls = ls; this.snap = render('tree picture', { groups: [R.g0, ls], code: SNAP, buffers: VL, targets: ['rgba8unorm-srgb', 'rgba8unorm'], depth: {} }); this.su = buf('snap u', 256 * NM * 8 * 2, UB()); this.sbg = G.device.createBindGroup({ layout: ls, entries: [{ binding: 0, resource: this.la.v }, { binding: 1, resource: this.ba.v }, { binding: 2, resource: G.samp.ani }, { binding: 3, resource: { buffer: this.su, size: 80 } }] });
    const lf = this.lf = layout('vf', 'ro', 'ro', 'ro', 'arr', 'arr', 's', 'tex'); this.far = render('far trees', { groups: [R.g0, lf], code: FAR, targets: GB_STATIC, depth: {}, topology: 'triangle-strip' }); this.fbg = group(lf, this.inst, this.vis, this.sz, this.ia, this.in, G.samp.lin, R.terrain.m3); this.fars = render('far tree shadow', { groups: [R.g0, lf, R.gLV], code: FARS, fs: 'fs', targets: [], depth: { bias: -2, slope: -2 }, topology: 'triangle-strip' }); this.n = 0; this.reach = 1500; this.season = ''; this.farHead = FAR.slice(0, FAR.indexOf('struct V {'));
    this.mipJob = null;
  }
  // take the pictures again whenever the season changes
  pictures(enc, e) {
    const key = e.season.map(x => x.toFixed(2)).join(); if (key === this.season || !this.snap.p) return; this.season = key; const D = this.meta.models, A = new Float32Array(this.su.size / 4);
    D.forEach((m, i) => { for (let v = 0; v < 8; v++) { const a = v / 8 * Math.PI * 2, f = [Math.sin(a), 0, Math.cos(a)], r = [f[2], 0, -f[0]], W = m.r * 1.12, H = m.h * 1.03, x0 = 0, sx = 1 / W, sy = 2 / H; for (let b = 0; b < 2; b++) { const o = (i * 16 + v * 2 + b) * 64; A.set([r[0] * sx, 0, f[0] * .02, 0, 0, sy, 0, 0, r[2] * sx, 0, f[2] * .02, 0, x0, -1 + .02 * 2, .5, 1, b, 0, 0, 0], o); } } }); G.queue.writeBuffer(this.su, 0, A);
    D.forEach((m, i) => { const v = (t, mm = 0) => t.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1, baseMipLevel: mm, mipLevelCount: 1 }), r = enc.beginRenderPass({ colorAttachments: [this.ia, this.in].map(t => ({ view: v(t), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })), depthStencilAttachment: { view: this.zt.v, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' } }); r.setPipeline(this.snap.p); r.setBindGroup(0, this.R.bg0); r.setVertexBuffer(0, this.vb); r.setIndexBuffer(this.ib, 'uint32'); const L = m.lod[0]; for (let k = 0; k < 8; k++) { r.setViewport(k * this.tw, 0, this.tw, this.th, 0, 1); /* clip space is per picture */ for (let b = 0; b < 2; b++) { r.setBindGroup(1, this.sbg, [(i * 16 + k * 2 + b) * 256]); b ? r.drawIndexed(L.ln, 1, L.li, L.v) : r.drawIndexed(L.bn, 1, L.bi, L.v); } } r.end(); });
    const all = [...Array(NM).keys()]; this.j1 = mipmaps(enc, this.ia, all, 6, 'rgba8unorm-srgb'); this.j2 = mipmaps(enc, this.in, all, 6, 'rgba8unorm'); this.j1(); this.j2();
  }
  set(cells) { let n = 0; const A = this.A ||= new Float32Array(MAXT * 4); for (const c of cells) { if (n + c.trees.length > A.length) break; A.set(c.trees, n); n += c.trees.length; } this.n = n / 4; if (n) G.queue.writeBuffer(this.inst, 0, A, 0, n); }
  prepare(enc, R, e) {
    this.pictures(enc, e); if (!this.n || !this.cull.p) return; enc.clearBuffer(this.count);
    const put = (v, planes, d, base, info) => { const f = new Float32Array(v.data), u = new Uint32Array(v.data); planes.forEach((p, i) => f.set(p, i * 4)); f.set(d, 16); u.set(base, 20); u.set(info, 24); G.queue.writeBuffer(v.u, 0, v.data); };
    const q = R.q.trees || 1; put(this.views[0], R.planes, [32 * q, 105 * q, 0, this.reach], [0, NM * CAP[0], 0, NM * (CAP[0] + CAP[1])], [0, this.n, 0, 0]); const due = R.cas.filter(k => k.due); for (const k of due) put(this.views[1 + k.i], k.planes, [0, 0, 0, [90, 160, 420, 1100][k.i]], [this.shBase[k.i], k.i === 3 ? SHC[3] * NM : SHC[k.i], 0, 0], [NM * 3 + 1 + k.i * NM, this.n, k.i === 3 ? 2 : 1, 0]);
    const RS = NM * 3 + 1 + 4 * NM; put(this.views[5], [[0, 1, 0, 1e6], [0, 1, 0, 1e6], [0, 1, 0, 1e6], [0, 1, 0, 1e6]], [0, 0, 0, 150], [this.ringBase, 4096, 0, 0], [RS, this.n, 2, 0]);
    const c = enc.beginComputePass({ label: 'tree cull', timestampWrites: R.T.w('trees') }); c.setPipeline(this.cull.p); c.setBindGroup(0, R.bg0); const w = Math.ceil(this.n / 64); for (const v of [this.views[0], this.views[5], ...due.map(k => this.views[1 + k.i])]) { c.setBindGroup(1, v.bg); c.dispatchWorkgroups(w); } c.end();
    // turn counts into draw calls
    if (!this.argReady) { const A = this.args0, D = this.meta.models, S = (slot, L, first) => { A.set([L.bn, 0, L.bi, L.v, first], slot * 10); A.set([L.ln, 0, L.li, L.v, first], slot * 10 + 5); }; D.forEach((m, i) => { const l = m.lod; S(i * 3, l[0], i * CAP[0]); S(i * 3 + 1, l[1], NM * CAP[0] + i * CAP[1]); S(i * 3 + 2, l[l.length - 1], 0); for (let k = 0; k < 4; k++) S(NM * 3 + 1 + k * NM + i, l[k < 1 ? 0 : k < 2 ? 1 : l.length - 1], this.shBase[k] + i * SHC[k]); }); A.set([4, 0, 0, NM * (CAP[0] + CAP[1]), 0], NM * 3 * 10); A.set([4, 0, 0, this.shBase[3], 0], (NM * 3 + 1 + 3 * NM) * 10); A.set([4, 0, 0, this.ringBase, 0], RS * 10); this.ringArgs = RS * 40; G.queue.writeBuffer(this.args, 0, A); this.argReady = 1; }
    const cp = (s, b) => enc.copyBufferToBuffer(this.count, s * 20 + 4, this.args, (s * 10 + b * 5 + 1) * 4, 4); for (let i = 0; i < NM; i++) for (let l = 0; l < 2; l++) { cp(i * 3 + l, 0); cp(i * 3 + l, 1); } cp(NM * 3, 0); cp(RS, 0); for (const k of due) { if (k.i === 3) { cp(NM * 3 + 1 + 3 * NM, 0); continue; } for (let i = 0; i < NM; i++) { const s = NM * 3 + 1 + k.i * NM + i; cp(s, 0); cp(s, 1); } }
  }
  gbuffer(r) {
    if (!this.n || !this.p.leaf.p) return; r.setBindGroup(1, this.bg); r.setVertexBuffer(0, this.vb); r.setIndexBuffer(this.ib, 'uint32'); r.setPipeline(this.p.bark.p); for (let i = 0; i < NM; i++) for (let l = 0; l < 2; l++) r.drawIndexedIndirect(this.args, (i * 3 + l) * 40);
    r.setPipeline(this.p.leaf.p); for (let i = 0; i < NM; i++) for (let l = 0; l < 2; l++) r.drawIndexedIndirect(this.args, (i * 3 + l) * 40 + 20); r.setPipeline(this.far.p); r.setBindGroup(1, this.fbg); r.drawIndirect(this.args, NM * 3 * 40);
  }
  shadow(r, R, k) { if (!this.n || !this.p.sl.p) return; r.setBindGroup(1, this.bg); r.setVertexBuffer(0, this.vb); r.setIndexBuffer(this.ib, 'uint32'); const o = (NM * 3 + 1 + k.i * NM) * 40; if (k.i === 3) { if (!this.fars.p) return; r.setPipeline(this.fars.p); r.setBindGroup(1, this.fbg); r.drawIndirect(this.args, o); return; } if (k.i < 3) { r.setPipeline(this.p.sb.p); for (let i = 0; i < NM; i++) r.drawIndexedIndirect(this.args, o + i * 40); } r.setPipeline(this.p.sl.p); for (let i = 0; i < NM; i++) r.drawIndexedIndirect(this.args, o + i * 40 + 20); }
}
