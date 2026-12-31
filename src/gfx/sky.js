import { G, wgsl, tex, layout, group, compute, buf, UB, SB } from '../core/gpu.js';
// Physically based sky (after Hillaire 2020): two small tables once, one per frame, plus a cloud dome and the light it all throws on the world.
wgsl('atmo', `
const RG = 6360.0; const RT = 6460.0;
struct Med { sca: vec3f, ext: vec3f, ray: vec3f, mie: vec3f }
fn medium(h: f32) -> Med { let r = vec3f(5.802, 13.558, 33.1) * 1e-3 * exp(-h / 8.); let dm = exp(-h / 1.25) * F.air.x; let ms = vec3f(3.996e-3) * dm; let o = vec3f(.65, 1.881, .085) * 1e-3 * max(0., 1. - abs(h - 25.) / 15.);
 return Med(r + ms, r + ms + vec3f(.444e-3) * dm + o, r, ms); }
fn raySphere(r: f32, mu: f32, R: f32) -> f32 { let d = r * r * (mu * mu - 1.) + R * R; if (d < 0.) { return -1.; } let s = sqrt(d); let a = -r * mu - s; let b = -r * mu + s; return select(select(b, a, a > 0.), -1., b < 0.); }
fn tUV(r: f32, mu: f32) -> vec2f { let H = sqrt(RT * RT - RG * RG); let rho = sqrt(max(0., r * r - RG * RG)); let d = max(0., -r * mu + sqrt(max(0., r * r * (mu * mu - 1.) + RT * RT))); let a = RT - r; let b = rho + H; return vec2f((d - a) / (b - a), rho / H); }
fn phR(c: f32) -> f32 { return 3. / (16. * PI) * (1. + c * c); }
fn phM(c: f32) -> f32 { let g = .8; let g2 = g * g; return 3. / (8. * PI) * (1. - g2) * (1. + c * c) / ((2. + g2) * pow(max(1e-4, 1. + g2 - 2. * g * c), 1.5)); }
`);
wgsl('skyuv', `
fn skyUV(d: vec3f, r: f32) -> vec2f { let vh = sqrt(max(0., r * r - 6360. * 6360.)); let beta = acos(clamp(vh / r, -1., 1.)); let zh = PI - beta; let ang = acos(clamp(d.y, -1., 1.)); var v = 0.;
 if (ang < zh) { v = (1. - sqrt(max(0., 1. - ang / zh))) * .5; } else { v = sqrt(max(0., (ang - zh) / beta)) * .5 + .5; }
 return vec2f(atan2(d.z, d.x) / (2. * PI) + .5, clamp(v, .5 / 144., 1. - .5 / 144.)); }
fn camR() -> f32 { return 6360. + max(.002, F.cam.y * .001 + .002); }
`);
const TRANS = `#include "frame"
#include "atmo"
@group(1) @binding(0) var o: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = vec2f(256., 64.); let uv = (vec2f(g.xy) + .5) / sz; let H = sqrt(RT * RT - RG * RG); let rho = H * uv.y; let r = sqrt(rho * rho + RG * RG);
 let a = RT - r; let b = rho + H; let d = a + uv.x * (b - a); var mu = 1.; if (d > 0.) { mu = clamp((H * H - rho * rho - d * d) / (2. * r * d), -1., 1.); }
 var od = vec3f(0.); let N = 40.; let L = raySphere(r, mu, RT); for (var i = 0.; i < N; i += 1.) { let t = (i + .5) / N * L; let h = sqrt(r * r + t * t + 2. * r * t * mu) - RG; od += medium(max(0., h)).ext * L / N; }
 textureStore(o, g.xy, vec4f(exp(-od), 1.)); }`;
const MULTI = `#include "frame"
#include "atmo"
@group(1) @binding(0) var o: texture_storage_2d<rgba16float, write>;
@group(1) @binding(1) var T: texture_2d<f32>;
@group(1) @binding(2) var S: sampler;
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let uv = (vec2f(g.xy) + .5) / 32.; let mus = uv.x * 2. - 1.; let r = RG + .01 + uv.y * (RT - RG - .02); let sd = vec3f(sqrt(1. - mus * mus), mus, 0.);
 var L2 = vec3f(0.); var fm = vec3f(0.);
 for (var a = 0; a < 8; a++) { for (var b = 0; b < 8; b++) { let th = 2. * PI * (f32(a) + .5) / 8.; let ph = acos(1. - 2. * (f32(b) + .5) / 8.); let d = vec3f(cos(th) * sin(ph), cos(ph), sin(th) * sin(ph)); let mu = d.y;
  let tg = raySphere(r, mu, RG); let tt = raySphere(r, mu, RT); let hit = tg > 0.; let L = select(tt, tg, hit); var tr = vec3f(1.); var l = vec3f(0.); var f = vec3f(0.);
  for (var i = 0.; i < 20.; i += 1.) { let t = (i + .3) / 20. * L; let dt = L / 20.; let p = vec3f(0., r, 0.) + d * t; let rr = length(p); let m = medium(max(0., rr - RG)); let st = exp(-m.ext * dt); let up = p / rr; let ms = dot(up, sd);
   let sh = select(1., 0., raySphere(rr, ms, RG) > 0.); let ts = textureSampleLevel(T, S, tUV(rr, ms), 0.).rgb * sh; let sI = m.sca * ts / (4. * PI); l += tr * (sI - sI * st) / m.ext; f += tr * (m.sca - m.sca * st) / m.ext; tr *= st; }
  if (hit) { let p = vec3f(0., r, 0.) + d * L; let up = normalize(p); let ms = dot(up, sd); l += tr * textureSampleLevel(T, S, tUV(RG, ms), 0.).rgb * sat(ms) * .3 / PI; }
  L2 += l / 64.; fm += f / 64.; } }
 textureStore(o, g.xy, vec4f(L2 / (1. - fm), 1.)); }`;
wgsl('skymarch', `
@group(1) @binding(1) var T: texture_2d<f32>;
@group(1) @binding(2) var S: sampler;
@group(1) @binding(3) var MS: texture_2d<f32>;
fn litM(p: vec3f, rr: f32, m: Med, d: vec3f, sd: vec3f, E: vec3f) -> vec3f { let ms = dot(p / rr, sd); let sh = smoothstep(-.012, .004, ms + sqrt(max(0., 1. - sq(RG / rr)))); let ts = textureSampleLevel(T, S, tUV(rr, ms), 0.).rgb * sh; let c = dot(d, sd);
 let mu = textureSampleLevel(MS, S, vec2f(ms * .5 + .5, sat((rr - RG) / (RT - RG))), 0.).rgb; return E * (ts * (m.ray * phR(c) + m.mie * phM(c)) + mu * m.sca); }
fn march(d: vec3f, r: f32, Lmax: f32, N: f32) -> array<vec3f, 2> { let mu = d.y; let tg = raySphere(r, mu, RG); let tt = raySphere(r, mu, RT); let L = min(Lmax, select(tt, tg, tg > 0.)); var tr = vec3f(1.); var l = vec3f(0.); var pt = 0.;
 for (var i = 0.; i < N; i += 1.) { let t1 = sq((i + 1.) / N) * L; let t = mix(pt, t1, .4); let dt = t1 - pt; pt = t1; let p = vec3f(0., r, 0.) + d * t; let rr = length(p); let m = medium(max(0., rr - RG)); let st = exp(-m.ext * dt);
  let sI = litM(p, rr, m, d, F.sun.xyz, F.sunE.rgb) + litM(p, rr, m, d, F.moon.xyz, F.moonE.rgb) + m.sca * F.air.y * .02; l += tr * (sI - sI * st) / m.ext; tr *= st; }
 if (tg > 0. && Lmax > 1e5) { let p = vec3f(0., r, 0.) + d * tg; let up = normalize(p); l += tr * F.sunE.rgb * textureSampleLevel(T, S, tUV(RG, dot(up, F.sun.xyz)), 0.).rgb * sat(dot(up, F.sun.xyz)) * .12 / PI; }
 return array<vec3f, 2>(l, tr); }
`);
const VIEW = `#include "frame"
#include "atmo"
#include "skymarch"
#include "skyuv"
@group(1) @binding(0) var o: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = vec2f(256., 144.); let uv = (vec2f(g.xy) + .5) / sz; let r = camR(); let az = (uv.x - .5) * 2. * PI; let vh = sqrt(max(0., r * r - RG * RG)); let beta = acos(vh / r); let zh = PI - beta; var ang = 0.;
 if (uv.y < .5) { let c = 1. - uv.y * 2.; ang = zh * (1. - c * c); } else { let c = uv.y * 2. - 1.; ang = zh + beta * c * c; }
 let d = vec3f(cos(az) * sin(ang), cos(ang), sin(az) * sin(ang)); let a = march(d, r, 1e6, 32.); textureStore(o, g.xy, vec4f(a[0], 1.)); }`;
const AP = `#include "frame"
#include "atmo"
#include "skymarch"
#include "skyuv"
@group(1) @binding(0) var o: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4) fn cs(@builtin(global_invocation_id) g: vec3u) { let uv = (vec2f(g.xy) + .5) / 32.; let d = viewRay(uv); let z = sq((f32(g.z) + 1.) / 32.) * 28.; let a = march(d, camR(), z, 4. + f32(g.z) * .35); textureStore(o, g, vec4f(a[0], dot(a[1], vec3f(.3334)))); }`;
// ---- clouds ----
const NOISE = `
fn h3(p: vec3f) -> vec3f { var q = fract(p * vec3f(.1031, .1030, .0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
fn worley(p: vec3f, per: f32) -> f32 { let i = floor(p); let f = p - i; var d = 1.; for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let c = vec3f(f32(x), f32(y), f32(z)); let q = (i + c + per) % per; let v = c + h3(q + 7.) - f; d = min(d, dot(v, v)); } } } return 1. - sqrt(d); }
fn gr(i: vec3f, f: vec3f, per: f32) -> f32 { return dot(h3((i + per) % per + 3.) * 2. - 1., f); }
fn perlin(p: vec3f, per: f32) -> f32 { let i = floor(p); let f = p - i; let u = f * f * f * (f * (f * 6. - 15.) + 10.);
 return mix(mix(mix(gr(i, f, per), gr(i + vec3f(1, 0, 0), f - vec3f(1, 0, 0), per), u.x), mix(gr(i + vec3f(0, 1, 0), f - vec3f(0, 1, 0), per), gr(i + vec3f(1, 1, 0), f - vec3f(1, 1, 0), per), u.x), u.y), mix(mix(gr(i + vec3f(0, 0, 1), f - vec3f(0, 0, 1), per), gr(i + vec3f(1, 0, 1), f - vec3f(1, 0, 1), per), u.x), mix(gr(i + vec3f(0, 1, 1), f - vec3f(0, 1, 1), per), gr(i + vec3f(1, 1, 1), f - vec3f(1, 1, 1), per), u.x), u.y), u.z); }
@group(0) @binding(0) var o: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(4, 4, 4) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = f32(textureDimensions(o).x); let p = (vec3f(g) + .5) / n; var pf = 0.; var a = 1.; var fr = 4.; for (var i = 0; i < 4; i++) { pf += a * perlin(p * fr + 9.7, fr); a *= .5; fr *= 2.; }
 let w1 = worley(p * 4., 4.); let w2 = worley(p * 8., 8.); let w3 = worley(p * 16., 16.); let w4 = worley(p * 24., 24.); let pw = clamp(pf * .62 + .5, 0., 1.); let wf = w1 * .625 + w2 * .25 + w3 * .125;
 textureStore(o, g, vec4f(clamp((pw - (1. - wf)) / max(.05, wf) * .85 + .15 * pw, 0., 1.), w1 * .6 + w2 * .3 + w3 * .1, w2 * .6 + w3 * .3 + w4 * .1, pw)); }`;
wgsl('clouddens', `
// p in km relative to the map centre, h 0..1 inside the layer
fn cloudCov(p: vec2f) -> f32 { let w = F.wind.xy * F.time.x * .00028 * 14.; let q = p + w; let a = textureSampleLevel(CN, CS, vec3f(q * .021, .37), 0.).a; let b = textureSampleLevel(CN, CS, vec3f(q * .067 + .31, .71), 0.).a; return smoothstep(1. - F.cloud.x * 1.08, 1.32 - F.cloud.x * .86, a * .66 + b * .42); }
fn cloudD(p: vec3f, h: f32, cov: f32, lod: f32, fine: bool) -> f32 { if (cov < .01) { return 0.; } let w = F.wind.xy * F.time.x * .00028 * 14.; let q = vec3f(p.x + w.x, p.y, p.z + w.y); let n = textureSampleLevel(CN, CS, q * vec3f(.165, .22, .165), lod);
 let prof = smoothstep(0., .09, h) * smoothstep(1., mix(.25, .7, cov), h); var d = sat((n.r * .72 + n.g * .28) * prof - (1. - cov * .92)) ; d = sat(d / max(.12, cov) * 1.7);
 if (fine && d > 0.) { let e = textureSampleLevel(CN, CS, q * vec3f(.92, 1.1, .92) + vec3f(0., F.time.x * .0009, 0.), 0.); d = sat(d - (1. - d) * mix(e.b, 1. - e.b, sat(h * 4.)) * .42); } return d * cov; }
`);
const DOME = `#include "frame"
#include "atmo"
#include "skyuv"
@group(1) @binding(0) var o: texture_storage_2d<rgba16float, write>;
@group(1) @binding(1) var CN: texture_3d<f32>;
@group(1) @binding(2) var CS: sampler;
@group(1) @binding(3) var T: texture_2d<f32>;
@group(1) @binding(4) var S: sampler;
@group(1) @binding(5) var SV: texture_2d<f32>;
@group(1) @binding(6) var<uniform> tile: vec4f; // x0, y0, size, seed
#include "clouddens"
fn hemi(e: vec2f) -> vec3f { let f = e * 2. - 1.; let p = vec2f(f.x + f.y, f.x - f.y) * .5; return normalize(vec3f(p.x, 1. - abs(p.x) - abs(p.y), p.y)); }
fn litC(p: vec3f, h: f32, cov: f32, sd: vec3f, E: vec3f, c: f32, d: f32) -> vec3f { if (E.r + E.g + E.b < 1e-6) { return vec3f(0.); } var od = 0.; var t = 0.; let th = F.cloud.w; for (var i = 0; i < 5; i++) { let st = .07 * (1. + f32(i) * 1.15); t += st; let q = p + sd * t; let hh = h + sd.y * t / th; if (hh > 1. || hh < 0.) { break; } od += cloudD(q, hh, cov, 1., false) * st; }
 let s = od * F.cloud.y * 34.; let r = 6360. + F.cloud.z + h * th; let trs = textureSampleLevel(T, S, tUV(r, sd.y), 0.).rgb * smoothstep(-.02, .01, sd.y + .02); let ph = mix(hg(c, -.15), hg(c, .78), .55) + .35 * hg(c, .35);
 let beer = exp(-s) + .42 * exp(-s * .22) * .55 + .12 * exp(-s * .05); let powder = 1. - exp(-(s + d * 1.6) * 2.); return E * trs * ph * beer * mix(1., powder, .55 * sat(.5 - c * .5) + .25); }
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let px = vec2f(tile.xy) + vec2f(g.xy); let N = tile.z; if (px.x >= N || px.y >= N) { return; } let d = hemi((px + .5) / N); if (d.y < .003) { textureStore(o, vec2u(px), vec4f(0., 0., 0., 1.)); return; }
 let r = camR(); let b0 = F.cloud.z; let th = F.cloud.w; var t0 = raySphere(r, d.y, RG + b0); var t1 = raySphere(r, d.y, RG + b0 + th); var tr = 1.; var col = vec3f(0.); let amb = textureSampleLevel(SV, S, skyUV(vec3f(.05, 1., .05), r), 0.).rgb; let hz = textureSampleLevel(SV, S, skyUV(normalize(vec3f(d.x, .06, d.z)), r), 0.).rgb;
 let cs = dot(d, F.sun.xyz); let cm = dot(d, F.moon.xyz); var wd = 0.; var ws = 0.;
 if (F.cloud.x > .01 && t0 > 0. && t0 < 90.) { t1 = min(t1, t0 + 22.); let N2 = mix(64., 40., sat(d.y * 1.4)); let dt = (t1 - t0) / N2; var t = t0 + dt * hash12(px + tile.w * 17.3); let base = vec3f(F.cam.x, F.cam.y, F.cam.z) * .001;
  for (var i = 0.; i < N2; i += 1.) { let q = base + d * t; let rr = length(vec3f(0., r, 0.) + d * t); let h = (rr - RG - b0) / th; if (h >= 0. && h <= 1.) { let cov = cloudCov(q.xz); let de = cloudD(q, h, cov, 0., true);
    if (de > .002) { let s = de * F.cloud.y * 34.; let st = exp(-s * dt); let L = litC(q, h, cov, F.sun.xyz, F.sunE.rgb, cs, de) + litC(q, h, cov, F.moon.xyz, F.moonE.rgb, cm, de) + (mix(hz * .55, amb, .35 + .65 * h)) * (.42 + .5 * h) * mix(1., .55, F.wx2.y) + vec3f(.6, .7, 1.) * F.wx2.z * .8; col += tr * L * (1. - st); wd += t * tr * (1. - st); ws += tr * (1. - st); tr *= st; if (tr < .01) { break; } } }
   t += dt; }
  // clouds fade into the haze with distance
  if (ws > 0.) { let dist = wd / ws; let f = 1. - exp(-dist * .022 * (1. + F.air.x * .25)); let sk = textureSampleLevel(SV, S, skyUV(d, r), 0.).rgb; col = mix(col, sk * (1. - tr), f); } }
 // thin high ice cloud
 let th2 = raySphere(r, d.y, RG + 8.2); if (th2 > 0. && F.cloud.x < .98) { let q = (F.cam.xz * .001 + d.xz * th2) + F.wind.xy * F.time.x * .004; let s1 = textureSampleLevel(CN, CS, vec3f(q * vec2f(.012, .034), .2), 0.); let s2 = textureSampleLevel(CN, CS, vec3f(q * vec2f(.05, .13) + s1.ra * .12, .6), 0.); let a = sat((s1.a * .75 + s2.a * .5 - .62) * 1.6) * .42 * F.air.z * exp(-th2 * .011);
  let tr2 = textureSampleLevel(T, S, tUV(RG + 8.2, F.sun.y), 0.).rgb * smoothstep(-.06, -.01, F.sun.y); let L = F.sunE.rgb * tr2 * (hg(cs, .72) * .5 + .065) + amb * .4; col += tr * a * L; tr *= 1. - a; }
 textureStore(o, vec2u(px), vec4f(min(col, vec3f(400.)), tr)); }`;
wgsl('hemi', `
fn hemiUV(d: vec3f) -> vec2f { let v = d / (abs(d.x) + abs(d.y) + abs(d.z)); return vec2f(v.x + v.z, v.x - v.z) * .5 + .5; }
`);
wgsl('skycol', `
#include "hemi"
#include "skyuv"
// sky without the sun disc; needs SV (sky view), CD (cloud dome), LS (linear sampler)
// a thunderstorm far away over the desert: dark tower, rain below it, light inside it now and then
fn storm(d: vec3f, c: vec3f) -> vec3f { let k = F.dbg.x; if (k < .01 || d.y < -.03 || d.y > .4) { return c; } var da = atan2(d.x, -d.z) - F.dbg.y; da -= 6.2831853 * round(da / 6.2831853); let w = smoothstep(1.15, .45, abs(da)) * k; if (w <= 0.) { return c; } let el = d.y; let t = F.time.x * .002;
 let n = vn2(vec2f(da * 4.5 + t, el * 9.)) * .55 + vn2(vec2f(da * 12. - t, el * 24. + 7.)) * .3 + vn2(vec2f(da * 31., el * 58. + 3.)) * .15; let base = .050 + .020 * (vn2(vec2f(da * 8., 2.)) - .5); let top = base + .10 + .17 * n * smoothstep(1.1, .1, abs(da)); let body = smoothstep(top, top - .035 - .05 * n, el) * smoothstep(base - .008, base + .010, el); let l = max(luma(c), 1e-5); let up = smoothstep(base, top, el);
 var o = c; let rs = vn2(vec2f(da * 26. + el * 7., 1.)) * .6 + vn2(vec2f(da * 71. + el * 16., 5.)) * .4; let rain = smoothstep(base + .012, base - .006, el) * smoothstep(.32, .70, rs) * smoothstep(-.03, .0, el); o = mix(o, vec3f(.40, .46, .58) * l, rain * w * .62); let cc = mix(vec3f(.17, .21, .30), vec3f(.62, .60, .64), up * up * (.35 + .9 * n)) * l; o = mix(o, cc, body * w * .94); return o + vec3f(.72, .78, 1.) * F.dbg.z * (body + rain * .5) * w * exp(-sq((da - F.dbg.w * 0. - .3 * sin(floor(F.time.x * .1) * 5.)) * 4.)) * (.25 + n) * .9; }
fn skyColor(d: vec3f) -> vec3f { let s = textureSampleLevel(SV, LS, skyUV(d, camR()), 0.).rgb; if (d.y < .0) { return storm(d, s); } let c = textureSampleLevel(CD, LS, hemiUV(d), 0.); let f = smoothstep(0., .03, d.y); return storm(d, mix(s, s * c.a + c.rgb, f)); }
`);
const ENV = `#include "frame"
@group(1) @binding(0) var o: texture_storage_2d_array<rgba16float, write>;
@group(1) @binding(1) var SV: texture_2d<f32>;
@group(1) @binding(2) var CD: texture_2d<f32>;
@group(1) @binding(3) var LS: sampler;
@group(1) @binding(4) var<uniform> par: vec4f; // rgb ground colour under the car
#include "skycol"
fn face(i: u32, uv: vec2f) -> vec3f { let u = uv.x * 2. - 1.; let v = 1. - uv.y * 2.; switch (i) { case 0u: { return vec3f(1., v, -u); } case 1u: { return vec3f(-1., v, u); } case 2u: { return vec3f(u, 1., -v); } case 3u: { return vec3f(u, -1., v); } case 4u: { return vec3f(u, v, 1.); } default: { return vec3f(-u, v, -1.); } } }
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = f32(textureDimensions(o).x); let d = normalize(face(g.z, (vec2f(g.xy) + .5) / n)); var c = skyColor(vec3f(d.x, max(d.y, .012), d.z)); let up = skyColor(vec3f(0., 1., 0.)); let gc = par.rgb * (F.keyC.rgb * sat(F.key.y) * F.key.w + up * PI * .8) / PI; c = mix(gc, c, smoothstep(-.09, .02, d.y)); textureStore(o, g.xy, g.z, vec4f(min(c, vec3f(300.)), 1.)); }`;
const PREF = `
@group(0) @binding(0) var o: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(1) var src: texture_cube<f32>;
@group(0) @binding(2) var S: sampler;
@group(0) @binding(3) var<uniform> par: vec4f; // roughness, samples
fn face(i: u32, uv: vec2f) -> vec3f { let u = uv.x * 2. - 1.; let v = 1. - uv.y * 2.; switch (i) { case 0u: { return vec3f(1., v, -u); } case 1u: { return vec3f(-1., v, u); } case 2u: { return vec3f(u, 1., -v); } case 3u: { return vec3f(u, -1., v); } case 4u: { return vec3f(u, v, 1.); } default: { return vec3f(-u, v, -1.); } } }
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = f32(textureDimensions(o).x); let N = normalize(face(g.z, (vec2f(g.xy) + .5) / n)); let up = select(vec3f(0., 1., 0.), vec3f(1., 0., 0.), abs(N.y) > .9); let X = normalize(cross(up, N)); let Y = cross(N, X); let a = par.x * par.x; var c = vec3f(0.); var w = 0.; let K = u32(par.y);
 for (var i = 0u; i < K; i++) { let u1 = (f32(i) + .5) / par.y; let u2 = fract(f32(i) * .61803398875); let ct = sqrt((1. - u1) / (1. + (a * a - 1.) * u1)); let st = sqrt(1. - ct * ct); let ph = 6.2831853 * u2; let H = X * cos(ph) * st + Y * sin(ph) * st + N * ct; let L = 2. * dot(N, H) * H - N; let nl = dot(N, L); if (nl > 0.) { let D = a * a / (3.14159 * pow(ct * ct * (a * a - 1.) + 1., 2.)); let pdf = D * .25; let om = 1. / (par.y * pdf + 1e-4); let op = 4. * 3.14159 / (6. * 128. * 128.); let l = max(0., .5 * log2(om / op) + .7); c += min(textureSampleLevel(src, S, L, l).rgb, vec3f(60.)) * nl; w += nl; } }
 textureStore(o, g.xy, g.z, vec4f(c / max(w, 1e-4), 1.)); }`;
const SH = `
@group(0) @binding(0) var<storage, read_write> o: array<vec4f>;
@group(0) @binding(1) var src: texture_cube<f32>;
@group(0) @binding(2) var S: sampler;
@compute @workgroup_size(1) fn cs() { var c = array<vec3f, 9>(); let N = 512.; for (var i = 0.; i < N; i += 1.) { let z = 1. - 2. * (i + .5) / N; let r = sqrt(1. - z * z); let ph = 2.39996323 * i; let d = vec3f(r * cos(ph), z, r * sin(ph)); let l = min(textureSampleLevel(src, S, d, 3.).rgb, vec3f(60.)) * 4. * 3.14159265 / N;
  c[0] += l * .282095; c[1] += l * .488603 * d.y; c[2] += l * .488603 * d.z; c[3] += l * .488603 * d.x; c[4] += l * 1.092548 * d.x * d.y; c[5] += l * 1.092548 * d.y * d.z; c[6] += l * .315392 * (3. * d.z * d.z - 1.); c[7] += l * 1.092548 * d.x * d.z; c[8] += l * .546274 * (d.x * d.x - d.y * d.y); }
 let k = array<f32, 9>(3.141593, 2.094395, 2.094395, 2.094395, .785398, .785398, .785398, .785398, .785398); for (var i = 0; i < 9; i++) { o[i] = vec4f(mix(c[i] * k[i], o[i].rgb, select(0., .9, o[9].x > .5)), 0.); } o[9] = vec4f(1.); }`;
wgsl('shlight', `
fn irradiance(n: vec3f) -> vec3f { let a = SHB[0].rgb * .282095 + (SHB[1].rgb * n.y + SHB[2].rgb * n.z + SHB[3].rgb * n.x) * .488603 + (SHB[4].rgb * n.x * n.y + SHB[5].rgb * n.y * n.z + SHB[7].rgb * n.x * n.z) * 1.092548 + SHB[6].rgb * .315392 * (3. * n.z * n.z - 1.) + SHB[8].rgb * .546274 * (n.x * n.x - n.y * n.y); return max(mix(vec3f(luma(a)), a, .76), vec3f(0.)); }
`);
export class Sky {
  constructor(g0, bg0) {
    this.bg0 = bg0; const st = 'st:rgba16float', S = G.samp.lin, f16 = 'rgba16float';
    this.trans = tex('transmittance', f16, [256, 64], { st: 1 }); this.multi = tex('multiscatter', f16, [32, 32], { st: 1 });
    this.view = tex('skyview', f16, [256, 144], { st: 1 }); this.ap = tex('aerial', f16, [32, 32, 32], { st: 1, dim: '3d' });
    const nn = G.soft ? 64 : 128; this.noise = tex('cloudnoise', 'rgba8unorm', [nn, nn, nn], { st: 1, dim: '3d' });
    this.domeN = G.soft ? 512 : 1024; this.dome = tex('clouddome', f16, [this.domeN, this.domeN], { st: 1 });
    this.env = tex('env', f16, [128, 128, 6], { st: 1, mips: 6, view: { dimension: 'cube' } }); this.raw = tex('envraw', f16, [128, 128, 6], { st: 1, mips: 6, view: { dimension: 'cube' } });
    this.sh = buf('sh', 160, SB());
    const l1 = layout('c', st), l2 = layout('c', st, 'tex', 's'), l3 = layout('c', st, 'tex', 's', 'tex'), l4 = layout('c', 'st3:rgba16float', 'tex', 's', 'tex'), l5 = layout('c', 'st3:rgba8unorm');
    const l6 = layout('c', st, '3d', 's', 'tex', 's', 'tex', 'u'), l7 = layout('c', 'sta:rgba16float', 'tex', 'tex', 's', 'u'), l8 = layout('c', 'sta:rgba16float', 'cube', 's', 'u'), l9 = layout('c', 'rw', 'cube', 's');
    this.p = { trans: compute('transmittance', { code: TRANS, groups: [g0, l1] }), multi: compute('multiscatter', { code: MULTI, groups: [g0, l2] }), view: compute('skyview', { code: VIEW, groups: [g0, l3] }), ap: compute('aerial', { code: AP, groups: [g0, l4] }), noise: compute('cloudnoise', { code: NOISE, groups: [l5] }), dome: compute('clouddome', { code: DOME, groups: [g0, l6] }), env: compute('env', { code: ENV, groups: [g0, l7] }), pref: compute('envpref', { code: PREF, groups: [l8] }), sh: compute('envsh', { code: SH, groups: [l9] }) };
    this.b = { trans: group(l1, this.trans), multi: group(l2, this.multi, this.trans, S), view: group(l3, this.view, this.trans, S, this.multi), ap: group(l4, this.ap, this.trans, S, this.multi), noise: group(l5, this.noise) };
    this.tiles = G.soft ? 1 : 64; this.tu = []; this.b.dome = [];
    const side = Math.sqrt(this.tiles); this.tsz = this.domeN / side;
    for (let i = 0; i < this.tiles; i++) { const u = buf('tile', 16, UB()); this.tu.push(u); this.b.dome.push(group(l6, this.dome, this.noise, G.samp.rep, this.trans, S, this.view, u)); }
    this.order = [...Array(this.tiles).keys()].map(i => [((i * 37) % this.tiles) % side, ((i * 37) % this.tiles) / side | 0]);
    this.envU = buf('envu', 16, UB()); const v2 = (t, m) => t.createView({ dimension: '2d-array', baseMipLevel: m, mipLevelCount: 1 });
    this.b.env = group(l7, v2(this.raw, 0), this.view, this.dome, S, this.envU);
    this.b.rawMip = []; this.b.pref = []; this.pu = [];
    for (let m = 0; m < 6; m++) { const u = buf('pref', 16, UB(), new Float32Array([m / 5, m === 0 ? 1 : 48, 0, 0])); this.b.pref.push(group(l8, v2(this.env, m), this.raw, S, u)); }
    this.b.sh = group(l9, this.sh, this.raw, S); this.once = false; this.k = 0; this.gc = [.09, .1, .06];
    // simple box mips of the raw cube
    const lm = layout('c', 'sta:rgba16float', 'arr', 's');
    this.p.mip = compute('cubemip', { groups: [lm], code: `@group(0) @binding(0) var o: texture_storage_2d_array<rgba16float, write>; @group(0) @binding(1) var s: texture_2d_array<f32>; @group(0) @binding(2) var S: sampler;
     @compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = vec2f(textureDimensions(o).xy); textureStore(o, g.xy, g.z, textureSampleLevel(s, S, (vec2f(g.xy) + .5) / n, g.z, 0.)); }` });
    for (let m = 1; m < 6; m++) this.b.rawMip.push(group(lm, v2(this.raw, m), v2(this.raw, m - 1), S));
  }
  // Called every frame. full = redo everything now (time jumps, first frame).
  run(enc, T, full) {
    const first = !this.once; if (first || full) this.airOld = undefined;
    let c = enc.beginComputePass({ label: 'sky', timestampWrites: T.w('sky') }); const d = (p, b, x, y, z = 1) => { c.setPipeline(p.p); c.setBindGroup(1, b); c.dispatchWorkgroups(x, y, z); };
    c.setBindGroup(0, this.bg0);
    if (first || this.airOld !== this.airKey) { d(this.p.trans, this.b.trans, 32, 8); d(this.p.multi, this.b.multi, 4, 4); this.airOld = this.airKey; }
    if (first || full || this.k % 3 === 0) d(this.p.view, this.b.view, 32, 18); d(this.p.ap, this.b.ap, 8, 8, 8);
    if (first) { c.setPipeline(this.p.noise.p); c.setBindGroup(0, this.b.noise); const n = this.noise.width / 4; c.dispatchWorkgroups(n, n, n); c.setBindGroup(0, this.bg0); this.once = true; }
    const cnt = first || full ? this.tiles : 1; const w = Math.ceil(this.tsz / 8); c.setPipeline(this.p.dome.p);
    for (let i = 0; i < cnt; i++) { const j = this.k % this.tiles; const [x, y] = this.order[j]; G.queue.writeBuffer(this.tu[j], 0, new Float32Array([x * this.tsz, y * this.tsz, this.domeN, (this.k / this.tiles | 0) % 8])); c.setBindGroup(1, this.b.dome[j]); c.dispatchWorkgroups(w, w); this.k++; }
    // environment light: spread over frames, everything at once when the time of day jumps
    const step = this.step = ((this.step ?? -1) + 1) % 8;
    if (first || full || step === 0) { G.queue.writeBuffer(this.envU, 0, new Float32Array([...this.gc, 0])); d(this.p.env, this.b.env, 16, 16, 6); for (let m = 1; m < 6; m++) { const n = Math.ceil((128 >> m) / 8); c.setPipeline(this.p.mip.p); c.setBindGroup(0, this.b.rawMip[m - 1]); c.dispatchWorkgroups(n, n, 6); } }
    const run = m => { const n = Math.ceil((128 >> m) / 8); c.setPipeline(this.p.pref.p); c.setBindGroup(0, this.b.pref[m]); c.dispatchWorkgroups(n, n, 6); };
    if (first || full) for (let m = 0; m < 6; m++) run(m); else if (step >= 1 && step <= 6) run(step - 1);
    if (first || full || step === 7) { if (first || full) { c.end(); enc.clearBuffer(this.sh); c = enc.beginComputePass({ label: 'sh' }); } c.setPipeline(this.p.sh.p); c.setBindGroup(0, this.b.sh); c.dispatchWorkgroups(1); }
    c.end();
  }
}
