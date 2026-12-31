import { G, tex, buf, layout, group, render, SB, IB, wgsl } from '../core/gpu.js';
import { GB_STATIC, DEPTH } from './gbuffer.js';
import { loadTex } from './textures.js';
// Ground: a quadtree of 32x32 patches whose corners slide together where detail levels meet, so nothing pops.
const Q = 32, LEAF = 128, LODS = 7;
wgsl('heights', `
fn hAt(i: vec2i) -> f32 { return f32(textureLoad(HT, clamp(i, vec2i(0), vec2i(4095)), 0).r) * .03125 - 64.; }
fn hGrid(w: vec2f) -> f32 { let u = (w + 8192.) * .25 - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let a = hAt(p); let b = hAt(p + vec2i(1, 0)); let c = hAt(p + vec2i(0, 1)); let d = hAt(p + vec2i(1, 1)); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
fn hTri(w: vec2f) -> f32 { let u = (w + 8192.) * .25 - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let b = hAt(p + vec2i(1, 0)); let c = hAt(p + vec2i(0, 1)); if (f.x + f.y < 1.) { let a = hAt(p); return a + (b - a) * f.x + (c - a) * f.y; } let d = hAt(p + vec2i(1, 1)); return d + (c - d) * (1. - f.x) + (b - d) * (1. - f.y); }
fn hFar(w: vec2f) -> f32 { let u = (w / 65536. + .5) * 256. - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let z = vec2i(0); let m = vec2i(255); let a = f32(textureLoad(FT, clamp(p, z, m), 0).r); let b = f32(textureLoad(FT, clamp(p + vec2i(1, 0), z, m), 0).r); let c = f32(textureLoad(FT, clamp(p + vec2i(0, 1), z, m), 0).r); let d = f32(textureLoad(FT, clamp(p + vec2i(1, 1), z, m), 0).r); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * .03125 - 64.; }
fn hWorld(w: vec2f) -> f32 { let o = max(abs(w.x), abs(w.y)) - 8186.; if (o <= 0.) { return hGrid(w); } let e = hGrid(clamp(w, vec2f(-8188.), vec2f(8188.))); let k = smoothstep(0., 1800., length(max(abs(w) - 8186., vec2f(0.)))); return mix(e, hFar(w), k); }
`);
// what the ground is made of; shared by the terrain and the verges beside the road
wgsl('groundmat', `
#include "gbuf"
struct Lay { a: vec4f, n: vec4f }
fn lay(i: i32, uv: vec2f, dx: vec2f, dy: vec2f) -> Lay { return Lay(textureSampleGrad(GA, AS, uv, i, dx, dy), textureSampleGrad(GN, AS, uv, i, dx, dy)); }
// two scales mixed so the pattern never lines up with itself
fn layT(i: i32, w: vec2f, dx: vec2f, dy: vec2f, k: f32, r: f32) -> Lay { let a = lay(i, w * k, dx * k, dy * k); let s = k * .137; let ro = mat2x2f(.8, .6, -.6, .8); let b = lay(i, ro * w * s, ro * dx * s, ro * dy * s); let m = mix(.32, .72, r); return Lay(vec4f(mix(a.a.rgb, b.a.rgb, m * .7), mix(a.a.a, b.a.a, m * .5)), vec4f(mix(a.n.xy, b.n.xy, m * .45), mix(a.n.z, b.n.z, m), mix(a.n.w, b.n.w, m * .5))); }
struct Mix { al: vec3f, nt: vec3f, ro: f32, ao: f32, w: f32, h: f32 }
fn blend(m: ptr<function, Mix>, l: Lay, w: f32, tint: vec3f, nt: vec3f) { if (w < .004) { return; } let h = l.a.a * .55 + w * 1.6; let k = sat((h - (*m).h) * 5. + .5) * step(.004, w); (*m).al = mix((*m).al, l.a.rgb * tint, k); (*m).nt = mix((*m).nt, nt, k); (*m).ro = mix((*m).ro, l.n.z, k); (*m).ao = mix((*m).ao, l.n.w, k); (*m).h = max((*m).h, h * k); (*m).w = mix((*m).w, w, k); }
fn wn(t: vec2f, k: f32) -> vec3f { let q = (t * 2. - 1.) * k; return vec3f(q.x, 0., -q.y); }
// P relative position, W world position, N macro normal, vtype 0 land, >0 verge blend towards gravel
fn groundMat(P: vec3f, W: vec3f, N0: vec3f, verge: f32, px: vec2f) -> GB {
 let dist = length(P); let dWx = dpdx(P); let dWy = dpdy(P); let g1 = textureSampleLevel(M1, LS, (W.xz + 8192.) / 16384., 0.).rgb; let g2 = textureSampleLevel(M2, LS, (W.xz + 8192.) / 16384., 0.).rgb; let g3 = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).rgb;
 let n1 = textureSampleLevel(NZ, RS, W.xz * .0021, 0.).rg; let n2 = textureSampleLevel(NZ, RS, W.xz * .017, 0.).rg; let n3 = textureSampleLevel(NZ, RS, W.xz * .13, 0.).rg; let nn = n1.x * .5 + n2.x * .3 + n3.x * .2;
 let slope = 1. - N0.y; let far = smoothstep(60., 700., dist); let w = W.xz; let dx = dWx.xz; let dy = dWy.xz;
 let red = g2.b; let snowLine = mix(1550., 455., g3.b) + (n2.x - .5) * 160.; let winter = F.wx.w;
 let sn = sat(smoothstep(-60., 120., W.y - snowLine) * smoothstep(.62, .25, slope) + winter * smoothstep(.7, .35, slope + (n3.x - .5) * .3) * smoothstep(.02, .5, winter * 1.3 - (1. - g3.r) * .4 + (n2.y - .5) * .5 + .15));
 let rock = smoothstep(.20, .34, slope + (nn - .5) * .16 + red * .03 + g1.r * -.05 - sat(g1.g * 1.3 - .3) * .07); let salt = g2.g; let sand = g2.r * (1. - salt); let field = g1.b; let forest = sat((g1.r - .12) * 1.5 + (n2.y - .5) * .5) * (1. - verge * .5); let lush = g1.g;
 // base: grass, tinted by season and dryness
 let sea = F.season; let gsum = vec3f(.86, 1.02, .52); let gspr = vec3f(.98, 1.18, .5); let gaut = vec3f(1.5, 1.12, .48); let gwin = vec3f(1.25, 1.02, .66); let gt = gspr * sea.x + gsum * sea.y + gaut * sea.z + gwin * sea.w; let dryT = vec3f(2.4, 1.78, .92);
 var m = Mix(vec3f(.08), vec3f(0.), .9, 1., 0., 0.); let gl = layT(${'0'}, w, dx, dy, .36, far); let gtint = mix(dryT, gt, sat(lush * 1.3 - .15 + (n2.x - .5) * .6)) * (.78 + .44 * n1.y) * (.86 + .28 * n3.y);
 m.al = gl.a.rgb * gtint; m.nt = wn(gl.n.xy, .9); m.ro = gl.n.z; m.ao = gl.n.w; m.h = .5 + gl.a.a * .4;
 if (forest > .02) { let l = layT(1, w, dx, dy, .42, far); blend(&m, l, forest * .95, mix(vec3f(.95, .95, .8), vec3f(.62, .78, .42), sat(n2.y * 1.6 - .5) * .6), wn(l.n.xy, 1.1)); }
 let dirt = sat(smoothstep(.1, .2, slope + (n3.x - .5) * .14) * .75 * (1. - rock) * mix(1., .12, sat(lush * 1.5 - .2) * (1. - red)) + smoothstep(.62, .75, n2.x) * .45 * (1. - forest * .6) + field * .5 * (1. - lush * .3) + verge * .55 * smoothstep(.35, .6, n3.y + verge * .4)); if (dirt > .02) { let l = layT(5, w, dx, dy, .4, far); blend(&m, l, dirt * .8, mix(vec3f(1.), vec3f(1.9, 1.05, .62), red), wn(l.n.xy, 1.)); }
 if (sand > .02) { let l = layT(7, w, dx, dy, .24, far); blend(&m, l, sand * (.75 + .3 * n2.x), mix(vec3f(.92, .95, 1.), vec3f(1.05, .82, .62), red), wn(l.n.xy, .8)); }
 if (verge > .02) { let l = layT(4, w, dx, dy, .62, far); blend(&m, l, sat(verge * 1.5 - .45 + (n3.x - .5) * .7) * .9, mix(vec3f(.62, .58, .52), vec3f(.95, .6, .42), red * .8), wn(l.n.xy, 1.2)); }
 if (rock > .02) { // cliffs: pick a side to project from, per pixel; the time filter blends them
  let a = abs(N0); let sx = pow(a, vec3f(4.)); let r = ignT(px); let tot = sx.x + sx.z + sx.y; var u = W.zy; var ux = dWx.zy; var uy = dWy.zy; var ax = 0; if (r > sx.x / tot) { u = W.xy; ux = dWx.xy; uy = dWy.xy; ax = 1; } if (r > (sx.x + sx.z) / tot) { u = W.xz; ux = dWx.xz; uy = dWy.xz; ax = 2; } if (ax < 2) { u.y = -u.y; ux.y = -ux.y; uy.y = -uy.y; }
  let kind = select(2, 3, n1.x + (n2.x - .5) * .3 > .56 && red < .4); let l = layT(kind, u, ux, uy, select(.115, .19, kind == 3), far * .8); let q = l.n.xy * 2. - 1.; var nt = vec3f(0.); if (ax == 0) { nt = vec3f(0., q.y, q.x); } else if (ax == 1) { nt = vec3f(q.x, q.y, 0.); } else { nt = vec3f(q.x, 0., -q.y); }
  let band = sin(W.y * .42 + n2.x * 3. + n1.x * 5.) * .5 + .5; let band2 = sin(W.y * 1.9 + n2.y * 4.) * .5 + .5; let rr = mix(vec3f(2.6, 1.08, .56), vec3f(3.1, 1.6, .95), band) * (.82 + .3 * band2); let grey = mix(vec3f(.92, .9, .84), vec3f(.7, .72, .64), n2.y) * mix(vec3f(1.), vec3f(.82, .92, .66), sat(forest * .8 + lush * .3) * smoothstep(.62, .3, slope));
  blend(&m, l, rock * 1.25, mix(grey, rr, sat(red * 1.6)), nt * 1.35); }
 if (salt > .02) { let l = layT(8, w, dx, dy, .105, far * .7); blend(&m, l, salt * 1.4, vec3f(1.) * (.9 + .14 * n1.y), wn(l.n.xy, 1.)); }
 if (sn > .02) { let l = layT(6, w, dx, dy, .3, far); blend(&m, l, sn * 1.6, vec3f(1.), wn(l.n.xy, .55)); }
 { let mo = sat(lush * 1.5 - .35) * sat(.35 + forest * .5 + n2.x * .9 - .3) * (1. - verge) * (1. - sn) * (1. - salt) * (1. - red) * (F.season.x + F.season.y + F.season.z * .55 + F.season.w * .4); m.al = mix(m.al, m.al * vec3f(.70, .98, .44) * 1.12, mo * .8); }
 // far away the forest is drawn as a dark, bumpy roof of trees
 let canopy = smoothstep(.25, .6, g1.r) * smoothstep(1500., 2600., dist) * (1. - rock * .6) * (1. - salt); if (canopy > 0.) { let cn = textureSampleLevel(NZ, RS, W.xz * .043, 0.).rg; let fg = F.season; let cc = (vec3f(.022, .042, .017) * (fg.x + fg.y) + vec3f(.05, .036, .014) * fg.z + vec3f(.04, .045, .04) * fg.w) * (.6 + .9 * cn.x); m.al = mix(m.al, mix(cc, vec3f(.75), winter * .55), canopy); m.nt = mix(m.nt, vec3f(cn.x - .5, 0., cn.y - .5) * 1.1, canopy); m.ro = mix(m.ro, .95, canopy); m.ao = mix(m.ao, .75, canopy); }
 let N = normalize(N0 + m.nt * mix(1., .55, far)); let wetdark = 0.; return pack(sat3(m.al), m.ao, N, sat(m.ro), 0., 0., 0., mix(.9, .35, rock) * (1. - sn) * (1. - salt * .6), g3.r); }
`);
const HEAD = `#include "frame"
@group(1) @binding(0) var HT: texture_2d<u32>;
@group(1) @binding(1) var FT: texture_2d<u32>;
@group(1) @binding(2) var<storage, read> PT: array<vec4f>;
@group(1) @binding(3) var NT: texture_2d<f32>;
@group(1) @binding(4) var GA: texture_2d_array<f32>;
@group(1) @binding(5) var GN: texture_2d_array<f32>;
@group(1) @binding(6) var M1: texture_2d<f32>;
@group(1) @binding(7) var M2: texture_2d<f32>;
@group(1) @binding(8) var M3: texture_2d<f32>;
@group(1) @binding(9) var NZ: texture_2d<f32>;
@group(1) @binding(10) var AS: sampler;
@group(1) @binding(11) var LS: sampler;
@group(1) @binding(12) var RS: sampler;
@group(1) @binding(13) var<uniform> HOLE: array<vec4f, 12>;
#include "heights"
`;
const VERT = `
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) w: vec2f, @location(2) y: f32 }
fn place(vi: u32, ii: u32) -> vec3f { let t = PT[ii]; var g = vec2f(f32(vi % 33u), f32(vi / 33u)); var st = t.z / 32.; if (t.w < 0.) { g = floor(g * .5); st *= 2.; } var w = t.xy + g * st; let h0 = hWorld(w); let P0 = relOf(vec3f(w.x, h0, w.y)); let d = length(vec3f(P0.x, P0.y, P0.z)); let R = abs(t.w); let k = sat((d / R - .72) / .25); if (k > 0.) { let od = fract(g * .5) * 2.; w -= od * st * k; return vec3f(w.x, hWorld(w), w.y); } return vec3f(w.x, h0, w.y); }
`;
const CODE = HEAD + '#include "groundmat"\n' + VERT + `
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let w = place(vi, ii); let P = relOf(w); return V(F.vp * vec4f(P, 1.), P, w.xz, w.y); }
fn holes(W: vec3f) -> bool { for (var i = 0; i < 4; i++) { let a = HOLE[i * 3]; let b = HOLE[i * 3 + 1]; if (b.w > 0.) { let d = W - a.xyz; let l = dot(d.xz, b.xy); let s = dot(d.xz, vec2f(-b.y, b.x)); let y = d.y - l * HOLE[i * 3 + 2].x; if (l > -b.w && l < a.w && abs(s) < b.z && y < 7.6 && y > -1.6) { return true; } } } return false; }
fn macroN(w: vec2f, dist: f32) -> vec3f { let uv = (w + 8192.) / 16384.; let t = textureSample(NT, LS, uv); if (max(abs(uv.x - .5), abs(uv.y - .5)) < .4995) { let q = (t.xy * 2. - 1.); return normalize(vec3f(q.x, sqrt(max(.02, 1. - dot(q, q))), q.y)); } let e = 200.; return normalize(vec3f(hWorld(w - vec2f(e, 0.)) - hWorld(w + vec2f(e, 0.)), 2. * e, hWorld(w - vec2f(0., e)) - hWorld(w + vec2f(0., e)))); }
@fragment fn fs(v: V) -> GB { let W = vec3f(v.w.x, v.y, v.w.y); if (holes(W)) { discard; } let N = macroN(v.w, length(v.P)); return groundMat(v.P, W, N, 0., v.p.xy); }`;
const SHADOW = HEAD + VERT + `
@group(2) @binding(0) var<uniform> LV: mat4x4f;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f { return LV * vec4f(relOf(place(vi, ii)), 1.); }`;
export class Terrain {
  constructor(world) { this.w = world; this.vis = []; }
  async load(R, arrays) {
    const D = G.device; this.ht = tex('height', 'r16uint', [4096, 4096], { view: {} }); G.queue.writeTexture({ texture: this.ht }, this.w.H, { bytesPerRow: 8192 }, [4096, 4096]);
    const far = new Uint16Array(await (await fetch(this.w.base + 'far.bin')).arrayBuffer()); this.ft = tex('far', 'r16uint', [256, 256]); G.queue.writeTexture({ texture: this.ft }, far, { bytesPerRow: 512 }, [256, 256]);
    // normals from heights, on the GPU, with mips
    const l = layout('f', 'uint'), p = render('normals', { groups: [l], targets: ['rgb10a2unorm'], code: `@group(0) @binding(0) var H: texture_2d<u32>; fn h(p: vec2i) -> f32 { return f32(textureLoad(H, clamp(p, vec2i(0), vec2i(4095)), 0).r) * .03125; }
     @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2. - 1., f32(i & 2u) * 2. - 1., 0., 1.); }
     @fragment fn fs(@builtin(position) q: vec4f) -> @location(0) vec4f { let p = vec2i(q.xy); let a = h(p + vec2i(-1, -1)); let b = h(p + vec2i(0, -1)); let c = h(p + vec2i(1, -1)); let d = h(p + vec2i(-1, 0)); let f = h(p + vec2i(1, 0)); let g = h(p + vec2i(-1, 1)); let e = h(p + vec2i(0, 1)); let i = h(p + vec2i(1, 1)); let n = normalize(vec3f((a + 2. * d + g - c - 2. * f - i) / 8., 4., (a + 2. * b + c - g - 2. * e - i) / 8.)); return vec4f(n.xz * .5 + .5, .5, 1.); }` });
    this.nt = tex('tnormal', 'rgb10a2unorm', [4096, 4096], { rt: 1, mips: 11 }); this.np = p; this.nl = l;
    const u = this.w.base; [this.m1, this.m2, this.m3] = await Promise.all(['ground1', 'ground2', 'ground3'].map(n => loadTex(n, u + n + '.avif', false, { nomip: 1 })));
    this.patch = buf('patches', 1024 * 16, SB()); this.hole = buf('holes', 192, GPUBufferUsage.UNIFORM);
    const ix = new Uint16Array(Q * Q * 6); let k = 0; for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const a = j * 33 + i; ix[k++] = a; ix[k++] = a + 33; ix[k++] = a + 1; ix[k++] = a + 1; ix[k++] = a + 33; ix[k++] = a + 34; } this.ib = buf('grid', ix.byteLength, IB(), ix); this.ni = k;
    const L = this.layout = layout('vf', 'uint', 'uint', 'ro', 'tex', 'arr', 'arr', 'tex', 'tex', 'tex', 'tex', 's', 's', 's', 'u'); this.arr = arrays;
    this.R = R; this.shadowCode = SHADOW; this.headCode = HEAD; this.vertCode = VERT; this.makeGroup = pt => group(L, this.ht, this.ft, pt, this.nt, arrays.ga, arrays.gn, this.m1, this.m2, this.m3, R.noise, G.samp.ani, G.samp.lin, G.samp.rep, this.hole);
    this.bg = group(L, this.ht, this.ft, this.patch, this.nt, arrays.ga, arrays.gn, this.m1, this.m2, this.m3, R.noise, G.samp.ani, G.samp.lin, G.samp.rep, this.hole);
    this.pipe = render('terrain', { groups: [R.g0, L], code: CODE, targets: GB_STATIC, depth: {}, cull: 'back' });
    this.shp = render('terrain shadow', { groups: [R.g0, L, R.gLV], code: SHADOW, depth: { bias: -2, slope: -2.2 }, cull: 'none' });
  }
  bakeNormals() { const enc = G.device.createCommandEncoder(); let r = enc.beginRenderPass({ colorAttachments: [{ view: this.nt.createView({ mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] }); r.setPipeline(this.np.p); r.setBindGroup(0, group(this.nl, this.ht)); r.draw(3); r.end(); return enc; }
  // choose patches around the camera; returns [first, count] into the patch list for the view and for each shadow slice
  select(cam, planes, out, base, bias = 1) {
    const R0 = 330 * bias, list = out; let n = base; const H = this.w.H;
    const range = l => R0 * (1 << l), root = LEAF << (LODS - 1);
    const mm = this.minmax ||= this.buildMinMax();
    const visit = (x, z, size, l) => {
      const [lo, hi] = mm(x, z, size), dx = Math.max(x - cam[0], 0, cam[0] - x - size), dz = Math.max(z - cam[2], 0, cam[2] - z - size), dy = Math.max(lo - cam[1], 0, cam[1] - hi), d = Math.hypot(dx, dy, dz);
      if (l > 0 && d > range(l) && l < LODS - 1) return false;
      if (planes) { const cx = x + size / 2 - cam[0], cy = (lo + hi) / 2 - cam[1], cz = z + size / 2 - cam[2], ex = size / 2 + 4, ey = (hi - lo) / 2 + 2; for (const p of planes) if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -(Math.abs(p[0]) * ex + Math.abs(p[1]) * ey + Math.abs(p[2]) * ex)) return true; }
      if (l > 0 && d < range(l - 1)) { const h = size / 2; for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) if (!visit(x + a * h, z + b * h, h, l - 1)) add(x + a * h, z + b * h, h, l, true); return true; }
      add(x, z, size, l, false); return true;
    };
    const add = (x, z, size, l, half) => { if (n >= 1023) return; if (planes) { const [lo, hi] = mm(x, z, size); const cx = x + size / 2 - cam[0], cy = (lo + hi) / 2 - cam[1], cz = z + size / 2 - cam[2], ex = size / 2 + 4, ey = (hi - lo) / 2 + 2; for (const p of planes) if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -(Math.abs(p[0]) * ex + Math.abs(p[1]) * ey + Math.abs(p[2]) * ex)) return; } list[n * 4] = x; list[n * 4 + 1] = z; list[n * 4 + 2] = size; list[n * 4 + 3] = (l >= LODS - 1 ? 1e9 : range(l)) * (half ? -1 : 1); n++; };
    const o = -HALF_ + 2; for (let i = -2; i < 4; i++) for (let j = -2; j < 4; j++) { const x = o + i * root, z = o + j * root; visit(x, z, root, LODS - 1); }
    return n - base;
  }
  buildMinMax() {
    const H = this.w.H, n = 128, lo = [new Float32Array(n * n)], hi = [new Float32Array(n * n)]; // 128 m blocks
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let a = 65535, b = 0; for (let y = 0; y <= 32; y += 2) { const r = Math.min(4095, j * 32 + y) * 4096; for (let x = 0; x <= 32; x += 2) { const h = H[r + Math.min(4095, i * 32 + x)]; if (h < a) a = h; if (h > b) b = h; } } lo[0][j * n + i] = a / 32 - 66; hi[0][j * n + i] = b / 32 - 62; }
    for (let l = 1; l < 8; l++) { const m = n >> l, p = m * 2, L = new Float32Array(m * m), U = new Float32Array(m * m); for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const q = j * 2 * p + i * 2; L[j * m + i] = Math.min(lo[l - 1][q], lo[l - 1][q + 1], lo[l - 1][q + p], lo[l - 1][q + p + 1]); U[j * m + i] = Math.max(hi[l - 1][q], hi[l - 1][q + 1], hi[l - 1][q + p], hi[l - 1][q + p + 1]); } lo.push(L); hi.push(U); }
    return (x, z, size) => { const l = Math.log2(size / 128), m = 128 >> l, i = Math.round((x - 2 + 8192) / size), j = Math.round((z - 2 + 8192) / size); if (i < 0 || j < 0 || i >= m || j >= m) return [-64, 1950]; return [lo[l][j * m + i], hi[l][j * m + i]]; };
  }
  draw(r, first, count, pipe) { if (!count || !pipe.p) return; r.setPipeline(pipe.p); r.setBindGroup(1, this.bg); r.setIndexBuffer(this.ib, 'uint16'); r.drawIndexed(this.ni, count, 0, 0, first); }
}
const HALF_ = 8192;
