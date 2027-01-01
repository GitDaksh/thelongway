import { G, tex, buf, layout, group, render, SB, IB, wgsl } from '../core/gpu.js';
import { GB_STATIC, DEPTH } from './gbuffer.js';
import { loadTex } from './textures.js';
// Ground: a quadtree of 32x32 patches whose corners slide together where detail levels meet, so nothing pops.
const Q = 32, LEAF = 128, LODS = 7;
wgsl('heights', `
fn hAt(i: vec2i) -> f32 { return f32(textureLoad(HT, clamp(i, vec2i(0), vec2i(4095)), 0).r) * .03125 - 64.; }
fn hGrid(w: vec2f) -> f32 { let u = (w + 8192.) * .25 - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let a = hAt(p); let b = hAt(p + vec2i(1, 0)); let c = hAt(p + vec2i(0, 1)); let d = hAt(p + vec2i(1, 1)); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
fn hTri(w: vec2f) -> f32 { let u = (w + 8192.) * .25 - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let b = hAt(p + vec2i(1, 0)); let c = hAt(p + vec2i(0, 1)); if (f.x + f.y < 1.) { let a = hAt(p); return a + (b - a) * f.x + (c - a) * f.y; } let d = hAt(p + vec2i(1, 1)); return d + (c - d) * (1. - f.x) + (b - d) * (1. - f.y); }
fn hFar(w: vec2f) -> f32 { let u = (w / 65536. + .5) * 256. - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let z = vec2i(0); let m = vec2i(255); let a = f32(textureLoad(FT, clamp(p, z, m), 0).r); let b = f32(textureLoad(FT, clamp(p + vec2i(1, 0), z, m), 0).r); let c = f32(textureLoad(FT, clamp(p + vec2i(0, 1), z, m), 0).r); let d = f32(textureLoad(FT, clamp(p + vec2i(1, 1), z, m), 0).r); let s = f * f * (3. - 2. * f); let h = mix(mix(a, b, s.x), mix(c, d, s.x), s.y) * .03125 - 64.; /* rough mountains out of a coarse grid */ let n = (vn2(w * .00047) - .5) + (vn2(w * .00117 + 7.) - .5) * .55 + (vn2(w * .0029 + 3.) - .5) * .28; return h + n * clamp(h * .62, 0., 460.); }
fn hWorld(w: vec2f) -> f32 { let o = max(abs(w.x), abs(w.y)) - 8186.; if (o <= 0.) { return hGrid(w); } let e = hGrid(clamp(w, vec2f(-8188.), vec2f(8188.))); let k = smoothstep(0., 1800., length(max(abs(w) - 8186., vec2f(0.)))); return mix(e, hFar(w), k); }
`);
// what the ground is made of; shared by the terrain and the verges beside the road
wgsl('groundmat', `
#include "gbuf"
struct Lay { a: vec4f, n: vec4f }
fn lay(i: i32, uv: vec2f, dx: vec2f, dy: vec2f) -> Lay { return Lay(textureSampleGrad(GA, AS, uv, i, dx, dy), textureSampleGrad(GN, AS, uv, i, dx, dy)); }
// two scales mixed so the pattern never lines up with itself
fn layT(i: i32, w: vec2f, dx: vec2f, dy: vec2f, k: f32, r: f32) -> Lay { let a = lay(i, w * k, dx * k, dy * k); let s = k * .137; let ro = mat2x2f(.8, .6, -.6, .8); let b = lay(i, ro * w * s, ro * dx * s, ro * dy * s); let m = mix(.32, .72, r); return Lay(vec4f(mix(a.a.rgb, b.a.rgb, m * .7), mix(a.a.a, b.a.a, m * .5)), vec4f(mix(a.n.xy, b.n.xy, m * .45), mix(a.n.z, b.n.z, m), mix(a.n.w, b.n.w, m * .5))); }
fn hexE(p: vec2f) -> f32 { let r = vec2f(1., 1.7320508); let h = r * .5; let a = p - r * floor(p / r) - h; let q = p - h; let b = q - r * floor(q / r) - h; let k = abs(select(b, a, dot(a, a) < dot(b, b))); return .5 - max(dot(k, h), k.x); }
struct Mix { al: vec3f, nt: vec3f, ro: f32, ao: f32, w: f32, h: f32 }
fn blend(m: ptr<function, Mix>, l: Lay, w: f32, tint: vec3f, nt: vec3f) { if (w < .004) { return; } let h = l.a.a * .55 + w * 1.6; let k = sat((h - (*m).h) * 5. + .5) * step(.004, w); (*m).al = mix((*m).al, l.a.rgb * tint, k); (*m).nt = mix((*m).nt, nt, k); (*m).ro = mix((*m).ro, l.n.z, k); (*m).ao = mix((*m).ao, l.n.w, k); (*m).h = max((*m).h, h * k); (*m).w = mix((*m).w, w, k); }
fn wn(t: vec2f, k: f32) -> vec3f { let q = (t * 2. - 1.) * k; return vec3f(q.x, 0., -q.y); }
// rice fields in the west, vineyards in the north-east, tea on the ghats; the same rules place the real plants near the road (world/cells.js)
fn parcel(w: vec2f) -> vec3f { let i = floor(w / 118.); let x = i32(i.x); let y = i32(i.y); let a = f32((((x * 7 + y * 13) % 8) + 8) % 8) * .3926991; return vec3f(cos(a), sin(a), f32((((x * 5 + y * 11) % 7) + 7) % 7) / 7.); }
fn crops(m: ptr<function, Mix>, P: vec3f, W: vec3f, N: vec3f, kf: f32, n2: vec2f, n3: vec2f, winter: f32) { let S = F.season; let w = W.xz; let V = normalize(-P); let nv = max(.05, dot(N, V)); let dist = length(P);
 if (W.x < -1200.) { let q = vec2f(w.x * .956 + w.y * .292, -w.x * .292 + w.y * .956); let c = vec2f(36., 21.); let i = floor(q / c); let f = q - i * c; let h = hash22(i); let e = min(min(f.x, c.x - f.x), min(f.y, c.y - f.y)) + (n3.x - .5) * .25; let bund = smoothstep(.85, .45, e); let dry = step(.86, h.y);
  let grow = S.x * mix(.05, .22, h.x) + S.y * .75 + S.z * .85 + S.w * .06; var cov = sat(1. - exp(-grow * 1.5 / nv)); cov = max(cov * (.75 + .5 * smoothstep(.3, .1, abs(fract(f.y / .30) - .5)) * smoothstep(40., 10., dist)), dry * .8); let pc = vec3f(.075, .150, .022) * S.x + vec3f(.060, .125, .018) * S.y + vec3f(.36, .255, .055) * S.z + vec3f(.20, .15, .085) * S.w; var a = mix(vec3f(.030, .027, .019), pc * (.75 + .5 * n2.y) * mix(.9, 1.15, h.x), cov); var ro = mix(.045, .82, sat(cov * 1.4)); a = mix(a, (*m).al, bund); ro = mix(ro, .9, bund);
  let k = kf * (1. - winter * .9); (*m).al = mix((*m).al, a, k); (*m).ro = mix((*m).ro, ro, k); (*m).nt = mix((*m).nt, vec3f((n3.x - .5) * .012, 0., (n3.y - .5) * .012) * (1. - bund), k * (1. - bund)); (*m).ao = mix((*m).ao, 1., k); }
 else if (W.z < -1500.) { let p = parcel(w); let u = w.x * p.x + w.y * p.y; let fw = 2.4; let x = abs(fract(u / fw) - .5) * 2.; let path = smoothstep(3.2, 2.2, min(min(fract(w.x / 118.), 1. - fract(w.x / 118.)), min(fract(w.y / 118.), 1. - fract(w.y / 118.))) * 118.); let aa = smoothstep(900., 260., dist); let vf = S.x * .7 + S.y + S.z + S.w * .1; let side = -(p.x * V.x + p.y * V.z); let wide = mix(.34, .9, sat(sqrt(1. - nv * nv) / nv * .35 * abs(side))) * vf; let row = mix(wide * .8, smoothstep(wide + .12, wide - .12, x), aa); let vc = vec3f(.055, .115, .020) * (S.x + S.y) + mix(vec3f(.36, .17, .045), vec3f(.27, .085, .035), step(.55, p.z)) * S.z + vec3f(.13, .10, .07) * S.w; let soil = mix(vec3f(.24, .17, .105), (*m).al, step(.4, p.z) * .7); let lit = .6 + .55 * n3.x; let a = mix(mix(soil, vc * lit, row), (*m).al, path); (*m).al = mix((*m).al, a, kf); (*m).ro = mix((*m).ro, .9, kf); (*m).ao = mix((*m).ao, mix(.62, 1., row), kf * (1. - path) * aa); }
 else { let sl = sqrt(max(1e-5, 1. - N.y * N.y)) / max(N.y, .1); let t = W.y / .5; let x = abs(fract(t) - .5) * 2.; let aa = smoothstep(420., 90., dist); let rnd = 1. - smoothstep(.62, .95, x); let row = mix(.85, rnd, aa); let g = vec2f(-N.x, -N.z) / max(1e-4, length(N.xz)); let dome = (fract(t) - .5) * 2.; let a = mix(vec3f(.075, .055, .035), vec3f(.050, .098, .022) * mix(.75, 1.3, n3.y) * mix(vec3f(1.), vec3f(1.25, 1.1, .9), S.x * n2.x), row); (*m).al = mix((*m).al, a, kf); (*m).nt = mix((*m).nt, vec3f(g.x, 0., g.y) * dome * .75 * aa + vec3f(n3.x - .5, 0., n3.y - .5) * .5, kf); (*m).ao = mix((*m).ao, mix(.45, 1., row), kf); (*m).ro = mix((*m).ro, .75, kf); } }
// P relative position, W world position, N macro normal, vtype 0 land, >0 verge blend towards gravel
fn groundMat(P: vec3f, W: vec3f, N0: vec3f, verge: f32, px: vec2f) -> GB {
 let dist = length(P); let bl = F.misc.w * (1. + smoothstep(1300., 4200., dist) * 22.); /* far away a repeating picture would show */ let dWx = dpdx(P) * bl; let dWy = dpdy(P) * bl; var g1 = textureSampleLevel(M1, LS, (W.xz + 8192.) / 16384., 0.).rgb; var g2 = textureSampleLevel(M2, LS, (W.xz + 8192.) / 16384., 0.).rgb; var g3 = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).rgb;
 let lb = log2(max(dist, 1.) * .0016 * 512.) - .7; /* blurrier noise far away: calmer picture, less memory traffic */ let n1 = textureSampleLevel(NZ, RS, W.xz * .0021, max(0., lb - 8.9)).rg; let n2 = textureSampleLevel(NZ, RS, W.xz * .017, max(0., lb - 5.9)).rg; let n3 = textureSampleLevel(NZ, RS, W.xz * .13, max(0., lb - 2.9)).rg; let nn = n1.x * .5 + n2.x * .3 + n3.x * .2;
 // beyond the edge of the map the painted masks end: forest low down, bare rock higher, snow in the north
 let oo = smoothstep(-60., 420., max(abs(W.x), abs(W.z)) - 8150.); if (oo > 0.) { g1 = mix(g1, vec3f(sat(smoothstep(1050., 450., W.y + (n2.y - .5) * 300.) * (.35 + n1.y)) * step(6., W.y), .62, 0.), oo); g2 = mix(g2, vec3f(0.), oo); g3 = mix(g3, vec3f(.92, .5, smoothstep(-3500., -8600., W.z) * .9), oo); }
 let slope = 1. - N0.y; let far = smoothstep(60., 700., dist); let w = W.xz; let dx = dWx.xz; let dy = dWy.xz;
 let nb = textureSampleLevel(NZ, RS, vec2f(W.x * .8 - W.z * .6, W.x * .6 + W.z * .8) * .0071, max(0., lb - 7.1)).rg; /* turned and a little larger than n2, so that the two together never line up */ let nq = mix(n2, nb * .75 + n1 * .25, smoothstep(150., 1100., dist) * .8); let red = g2.b; let snowLine = mix(1550., 455., g3.b) + (nq.x - .5) * 200.; let winter = F.wx.w;
 let sn = sat(smoothstep(-60., 120., W.y - snowLine) * smoothstep(.62, .25, slope) + winter * smoothstep(.7, .35, slope + (n3.x - .5) * .3) * smoothstep(.02, .5, winter * 1.3 - (1. - g3.r) * .4 + (nq.y - .5) * .5 + .15));
 let rock = smoothstep(.20, .34, slope + (nn - .5) * .16 + red * .03 + g1.r * -.05 - sat(g1.g * 1.3 - .3) * .07); let salt = g2.g; let sand = g2.r * (1. - salt); let field = g1.b * (1. - g2.b); let forest = sat((g1.r - .12) * 1.5 + (nq.y - .5) * .5) * (1. - verge * .5); let lush = g1.g * (1. - red * .92);
 // base: grass, tinted by season and dryness
 let sea = F.season; let gsum = vec3f(.86, 1.02, .52); let gspr = vec3f(.98, 1.18, .5); let gaut = vec3f(1.5, 1.12, .48); let gwin = vec3f(1.25, 1.02, .66); let gt = gspr * sea.x + gsum * sea.y + gaut * sea.z + gwin * sea.w; let dryT = vec3f(2.4, 1.78, .92);
 var m = Mix(vec3f(.08), vec3f(0.), .9, 1., 0., 0.); let gl = layT(${'0'}, w, dx, dy, .36, far); let green = sat(lush * 1.3 - .15 + (nq.x - .5) * .6); let gvar = (.78 + .44 * n1.y) * (.86 + .28 * n3.y);
 m.al = mix(vec3f(luma(gl.a.rgb)) * mix(vec3f(2.05, 1.58, .92), vec3f(1.75, 1.05, .62), red), gl.a.rgb * gt, green) * gvar; m.nt = wn(gl.n.xy, .9); m.ro = gl.n.z; m.ao = gl.n.w; m.h = .5 + gl.a.a * .4;
 if (forest > .02) { let l = layT(1, w, dx, dy, .42, far); blend(&m, l, forest * .95, mix(vec3f(.95, .95, .8), vec3f(.62, .78, .42), sat(n2.y * 1.6 - .5) * .6), wn(l.n.xy, 1.1)); }
 let dirt = sat(smoothstep(.1, .2, slope + (n3.x - .5) * .14) * .75 * (1. - rock) * mix(1., .12, sat(lush * 1.5 - .2) * (1. - red)) + smoothstep(.62, .75, nq.x) * .45 * (1. - forest * .6)  + verge * .55 * smoothstep(.35, .6, n3.y + verge * .4) + red * (1. - rock) * smoothstep(.16, .52, nq.y * .6 + n3.x * .4 + red * .25) * 1.1); if (dirt > .02) { let l = layT(5, w, dx, dy, .4, far); blend(&m, l, dirt * .8, mix(vec3f(1.), vec3f(1.66, 1.02, .70), red), wn(l.n.xy, 1.)); }
 if (sand > .02) { let l = layT(7, w, dx, dy, .24, far); blend(&m, l, sand * (.75 + .3 * n2.x), mix(vec3f(.92, .95, 1.), vec3f(1.0, .80, .64), red), wn(l.n.xy, .8)); }
 if (verge > .02) { let l = layT(4, w, dx, dy, .62, far); blend(&m, l, sat(verge * 1.5 - .45 + (n3.x - .5) * .7) * .9, mix(mix(vec3f(.62, .58, .52), vec3f(.46, .36, .26), sat(g1.r * 1.2)), vec3f(.95, .6, .42), red * .8), wn(l.n.xy, 1.2)); }
 if (rock > .02) { // cliffs: pick a side to project from, per pixel; the time filter blends them
  let a = abs(N0); let sx = pow(a, vec3f(4.)); let r = ignT(px); let tot = sx.x + sx.z + sx.y; var u = W.zy; var ux = dWx.zy; var uy = dWy.zy; var ax = 0; if (r > sx.x / tot) { u = W.xy; ux = dWx.xy; uy = dWy.xy; ax = 1; } if (r > (sx.x + sx.z) / tot) { u = W.xz; ux = dWx.xz; uy = dWy.xz; ax = 2; } if (ax < 2) { u.y = -u.y; ux.y = -ux.y; uy.y = -uy.y; } let wp = textureSampleLevel(NZ, RS, u * .011 + .37, 0.).rg; u += (wp - .5) * vec2f(7., 4.5);
  let kind = select(2, 3, n1.x + (n2.x - .5) * .3 > .56 && red < .4); let l = layT(kind, u, ux, uy, select(.115, .19, kind == 3), far * .8); let q = l.n.xy * 2. - 1.; var nt = vec3f(0.); if (ax == 0) { nt = vec3f(0., q.y, q.x); } else if (ax == 1) { nt = vec3f(q.x, q.y, 0.); } else { nt = vec3f(q.x, 0., -q.y); }
  let ly = W.y + n2.x * 5. + n1.x * 9.; let band = textureSampleLevel(NZ, RS, vec2f(.31, ly * .0061), 0.).r * 1.5 - .25; let band2 = mix(.5, textureSampleLevel(NZ, RS, vec2f(.73, ly * .043), 0.).g, smoothstep(900., 200., dist)); let cream = smoothstep(.60, .68, textureSampleLevel(NZ, RS, vec2f(.57, ly * .0033 + .21), 0.).g); let vs = textureSampleLevel(NZ, RS, vec2f((w.x + w.y) * .021, W.y * .0021), 0.).rg; let varnish = smoothstep(.50, .72, vs.x * .65 + wp.y * .35) * smoothstep(.45, .75, slope); let rr = mix(mix(vec3f(2.15, .80, .40), vec3f(3.0, 1.45, .84), sat(band)), vec3f(3.1, 2.05, 1.35), cream * .7) * (.66 + .62 * band2) * mix(vec3f(1.), vec3f(.58, .50, .52), varnish * .75); let grey = mix(vec3f(.92, .9, .84), vec3f(.7, .72, .64), n2.y) * mix(vec3f(1.), vec3f(.82, .92, .66), sat(forest * .8 + lush * .3) * smoothstep(.62, .3, slope));
  blend(&m, l, rock * 1.25, mix(grey, rr, sat(red * 1.6)), nt * 1.35); }
 if (salt > .02) { let l = layT(8, w, dx, dy, .105, far * .7); blend(&m, l, salt * 1.4, vec3f(1.) * (.9 + .14 * n1.y), wn(l.n.xy, .55)); let hw = vec2f(n3.x + n2.x * .8, n3.y + n2.y * .8) * .55; let hx = hexE(w * .46 + hw); let aa = smoothstep(150., 30., dist); let rg = smoothstep(.085, .012, hx) * aa; let film = smoothstep(.47, .60, n1.y * .55 + n2.x * .45) * (1. - verge); m.al = mix(m.al, vec3f(.80, .79, .77) * mix(.80, 1.12, rg), salt * .75); m.al *= mix(1., mix(.42, .85, rg), film * salt); m.ro = mix(m.ro, mix(.045, .5, rg), film * salt); m.nt = mix(m.nt, vec3f(0.), film * salt * (1. - rg)); m.ao = mix(m.ao, 1., salt * .5); }
 if (sn > .02) { let l = layT(6, w, dx, dy, .3, far); blend(&m, l, sn * 1.6, vec3f(1.), wn(l.n.xy, .55)); }
 if (field > .2) { let kf = smoothstep(.36, .60, field + (n3.x - .5) * .2) * (1. - verge) * (1. - sn); if (kf > .01) { crops(&m, P, W, N0, kf, n2, n3, winter); } }
 { let mo = (1. - smoothstep(.2, .5, field)) * sat(lush * 1.5 - .35) * sat(.35 + forest * .5 + n2.x * .9 - .3) * (1. - verge) * (1. - sn) * (1. - salt) * (1. - red) * (F.season.x + F.season.y + F.season.z * .55 + F.season.w * .4); m.al = mix(m.al, m.al * vec3f(.70, .98, .44) * 1.12, mo * .8); }
 // far away the forest is drawn as a dark, bumpy roof of trees
 let canopy = smoothstep(.25, .6, g1.r) * smoothstep(1500., 2600., dist) * (1. - rock * .6) * (1. - salt); if (canopy > 0.) { let cn = textureSampleLevel(NZ, RS, W.xz * .043, max(0., lb - 4.5)).rg; let fg = F.season; let cc = (vec3f(.022, .042, .017) * (fg.x + fg.y) + vec3f(.05, .036, .014) * fg.z + vec3f(.04, .045, .04) * fg.w) * (.6 + .9 * cn.x); m.al = mix(m.al, mix(cc, vec3f(.75), winter * .55), canopy); m.nt = mix(m.nt, vec3f(cn.x - .5, 0., cn.y - .5) * 1.1, canopy); m.ro = mix(m.ro, .95, canopy); m.ao = mix(m.ao, .75, canopy); }
 let N = normalize(mix(N0, vec3f(0., 1., 0.), salt * .94) + m.nt * mix(1., .55, far)); let wetdark = 0.; return pack(sat3(m.al), m.ao, N, sat(m.ro), 0., 0., 0., mix(.9, .35, rock) * (1. - sn) * (1. - salt * .6), g3.r); }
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
fn macroN(w: vec2f, dist: f32) -> vec3f { let uv = (w + 8192.) / 16384.; let t = textureSample(NT, LS, uv); if (max(abs(uv.x - .5), abs(uv.y - .5)) < .4995) { let q = (t.xy * 2. - 1.); return normalize(vec3f(q.x, sqrt(max(.02, 1. - dot(q, q))), q.y)); } let e = 110.; return normalize(vec3f(hWorld(w - vec2f(e, 0.)) - hWorld(w + vec2f(e, 0.)), 2. * e, hWorld(w - vec2f(0., e)) - hWorld(w + vec2f(0., e)))); }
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
