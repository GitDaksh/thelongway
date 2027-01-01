import { wgsl } from '../core/gpu.js';
// Full-screen steps of the picture, in WGSL.
export const FSV = `struct FS { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> FS { let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return FS(vec4f(q * 2. - 1., 0., 1.), vec2f(q.x, 1. - q.y)); }
`;
export const HALFZ = `#include "frame"
@group(1) @binding(0) var D: texture_depth_2d;
` + FSV + `@fragment fn fs(v: FS) -> @location(0) f32 { let p = vec2i(v.p.xy) * 2; let m = vec2i(F.res.xy) - 1; let a = textureLoad(D, min(p, m), 0); let b = textureLoad(D, min(p + vec2i(1, 1), m), 0); let c = textureLoad(D, min(p + vec2i(1, 0), m), 0); let d = textureLoad(D, min(p + vec2i(0, 1), m), 0); let q = (i32(v.p.x) + i32(v.p.y)) & 1; let z = select(min(min(a, b), min(c, d)), max(max(a, b), max(c, d)), q == 1); return select(F.cam.w / z, 1e5, z <= 0.); }`;
// ground-truth style ambient occlusion on half the pixels
export const GTAO = `#include "frame"
@group(1) @binding(0) var Z: texture_2d<f32>;
@group(1) @binding(1) var NN: texture_2d<f32>;
` + FSV + `
fn vp(uv: vec2f, z: f32) -> vec3f { return vec3f((uv * 2. - 1.) * vec2f(1., -1.) * vec2f(F.misc.z, F.misc.x) * z, -z); }
fn zl(p: vec2i) -> f32 { return textureLoad(Z, clamp(p, vec2i(0), vec2i(textureDimensions(Z)) - 1), 0).r; }
@fragment fn fs(v: FS) -> @location(0) vec2f { let hr = vec2f(textureDimensions(Z)); let p = vec2i(v.p.xy); let z = zl(p); if (z > 900.) { return vec2f(1., z); } let P = vp(v.uv, z); let n4 = textureLoad(NN, min(p * 2, vec2i(F.res.xy) - 1), 0); let N = normalize((F.view * vec4f(octD(n4.xy), 0.)).xyz); let V = normalize(-P);
 let rad = clamp(.9 + z * .012, .5, 3.5); let pr = min(rad * hr.y / (2. * F.misc.x * z), hr.y * .18); let rot = ignT(v.p.xy); let off = fract(rot * 7.13 + F.time.z * .618); var occ = 0.; if (pr < 1.2) { return vec2f(1., z); }
 for (var s = 0; s < 2; s++) { let ph = (f32(s) + rot) * PI * .5; let om = vec2f(cos(ph), sin(ph)); let dV = vec3f(om.x, -om.y, 0.); let oD = dV - dot(dV, V) * V; let ax = normalize(cross(oD, V)); let pN = N - ax * dot(N, ax); let ln = length(pN); let sg = sign(dot(oD, pN)); let cn = sat(dot(pN, V) / max(ln, 1e-4)); let n = sg * acos(cn); var h = vec2f(-1.);
  for (var k = 0; k < 2; k++) { let sd = f32(k) * 2. - 1.; var ch = cos(n + sd * PI * .5); for (var i = 0; i < 4; i++) { let t = (f32(i) + off) / 4.; let q = v.p.xy + sd * om * max(1.3 * f32(i + 1) * .6, t * t * pr); let qi = vec2i(q); let S = vp((vec2f(qi) + .5) / hr, zl(qi)); let dl = S - P; let l = length(dl); let sh = dot(dl / l, V); let w = sat(1.6 - 1.6 * l / rad); ch = max(ch, mix(cos(n + sd * PI * .5), sh, w)); } if (k == 0) { h.x = ch; } else { h.y = ch; } }
  let h0 = n + max(-acos(clamp(h.x, -1., 1.)) - n, -PI * .5); let h1 = n + min(acos(clamp(h.y, -1., 1.)) - n, PI * .5); occ += ln * ((cn + 2. * h0 * sin(n) - cos(2. * h0 - n)) + (cn + 2. * h1 * sin(n) - cos(2. * h1 - n))) * .25; }
 return vec2f(pow(sat(occ * .5), 1.25), z); }`;
export const AOBLUR = `#include "frame"
@group(1) @binding(0) var A: texture_2d<f32>;
` + FSV + `@fragment fn fs(v: FS) -> @location(0) vec2f { let p = vec2i(v.p.xy); let m = vec2i(textureDimensions(A)) - 1; let c = textureLoad(A, p, 0).rg; var s = 0.; var w = 0.; for (var y = -2; y <= 1; y++) { for (var x = -2; x <= 1; x++) { let q = textureLoad(A, clamp(p + vec2i(x, y), vec2i(0), m), 0).rg; let k = exp(-abs(q.y - c.y) / (c.y * .03 + .02)); s += q.x * k; w += k; } } return vec2f(s / w, c.y); }`;
// altitude up to which each spot of the map lies in a mountain's shadow
export const RIDGE = `#include "frame"
@group(1) @binding(0) var HT: texture_2d<u32>;
` + FSV + `fn h(w: vec2f) -> f32 { let u = (w + 8192.) / 4. - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let m = vec2i(4095); let z = vec2i(0); let a = f32(textureLoad(HT, clamp(p, z, m), 0).r); let b = f32(textureLoad(HT, clamp(p + vec2i(1, 0), z, m), 0).r); let c = f32(textureLoad(HT, clamp(p + vec2i(0, 1), z, m), 0).r); let d = f32(textureLoad(HT, clamp(p + vec2i(1, 1), z, m), 0).r); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * .03125 - 64.; }
@fragment fn fs(v: FS) -> @location(0) f32 { let w = v.uv * 16384. - 8192.; let e = max(F.key.y, .012); let hl = length(F.key.xz); let d = F.key.xz / max(hl, 1e-3); let k = e / max(hl, 1e-3); var top = -100.; var t = 26.; for (var i = 0; i < 46; i++) { let q = w + d * t; if (max(abs(q.x), abs(q.y)) > 8190.) { break; } top = max(top, h(q) - t * k); t *= 1.135; if (t * k > 1850.) { break; } } return top; }`;
export const LIGHT = `#include "frame"
#include "brdf"
@group(1) @binding(0) var RA: texture_2d<f32>;
@group(1) @binding(1) var RN: texture_2d<f32>;
@group(1) @binding(2) var RM: texture_2d<f32>;
@group(1) @binding(3) var DP: texture_depth_2d;
@group(1) @binding(4) var AO: texture_2d<f32>;
@group(1) @binding(5) var SM: texture_depth_2d_array;
@group(1) @binding(6) var TS: texture_2d<f32>;
@group(1) @binding(7) var ENV: texture_cube<f32>;
@group(1) @binding(8) var SV: texture_2d<f32>;
@group(1) @binding(9) var CD: texture_2d<f32>;
@group(1) @binding(10) var AP: texture_3d<f32>;
@group(1) @binding(11) var FG: texture_3d<f32>;
@group(1) @binding(12) var SR: texture_2d<f32>;
@group(1) @binding(13) var NZ: texture_2d<f32>;
@group(1) @binding(14) var<storage, read> SHB: array<vec4f>;
@group(1) @binding(15) var<storage, read> LP: array<Lamp>;
@group(1) @binding(16) var<storage, read> LI: array<u32>;
@group(1) @binding(17) var LS: sampler;
@group(1) @binding(18) var SC: sampler_comparison;
@group(1) @binding(19) var SN: sampler;
@group(1) @binding(20) var RS: sampler;
#include "lamps"
#include "shlight"
#include "skycol"
#include "shadow"
` + FSV + `
fn contact(P: vec3f, N: vec3f, z: f32, rot: f32) -> f32 { if (z > 90.) { return 1.; } let len = min(.10 + z * .035, 1.6); let a = P + N * (.004 + z * .0012); let dt = len / 9.; let c0 = F.vp * vec4f(a + F.key.xyz * dt * (.35 + rot * .65), 1.); let c1 = F.vp * vec4f(F.key.xyz * dt, 0.); for (var i = 0.; i < 9.; i += 1.) { let c = c0 + c1 * i; let uv = c.xy / c.w * vec2f(.5, -.5) + .5; if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) { return 1.; } let d = textureLoad(DP, vec2i(uv * F.res.xy), 0); if (d <= 0.) { continue; } let sz = F.cam.w / d; let g = c.w - sz; if (g > .006 + z * .0016 && g < .28 + z * .02) { return smoothstep(.2, 1., i / 9.) * .7; } } return 1.; }
fn stars(d: vec3f) -> vec3f { if (d.y < 0.) { return vec3f(0.); } let a = F.time.x * .0004; let q = vec3f(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a), d.z) * 170.; let i = floor(q); let h = hash33(i); let f = q - i - .5 - (h - .5) * .6; let b = pow(h.x, 38.) * 9.; let s = b * exp(-dot(f, f) * 38.); let mw = pow(sat(1. - abs(dot(d, normalize(vec3f(.4, .35, -.75))))), 5.) * vn3(d * 7.) * .012; return (mix(vec3f(1., .8, .62), vec3f(.7, .82, 1.), h.y) * s + vec3f(.7, .75, 1.) * mw) * .06 * smoothstep(0., .22, d.y); }
@fragment fn fs(v: FS) -> @location(0) vec4f { let px = vec2i(v.p.xy); let d = textureLoad(DP, px, 0); let uv = v.uv; let ray = viewRay(uv);
 if (d <= 0.) { var c = skyColor(ray); let cl = textureSampleLevel(CD, LS, hemiUV(vec3f(ray.x, max(ray.y, .001), ray.z)), 0.).a; let day = F.sunE.w;
  let cs = dot(ray, F.sun.xyz); let disc = smoothstep(.99992, .999965, cs); c += F.keyC.rgb * select(0., 1., F.misc.y > .5) * disc * 900. * cl * smoothstep(-.02, .01, ray.y);
  let cm = dot(ray, F.moon.xyz); if (cm > .9997) { let r = sqrt(max(0., 1. - cm * cm)) / .0122; if (r < 1.) { let tx = textureSampleLevel(NZ, RS, ray.xz * 9. + .3, 2.).rg; c = mix(c, vec3f(1., .96, .88) * (.55 + .7 * tx.x) * sqrt(1. - r * r) * .42, cl); } }
  c += stars(ray) * cl * (1. - day); let f = textureSampleLevel(FG, LS, vec3f(uv, 1.), 0.); let fa = mix(1., f.a, smoothstep(.55, -.02, ray.y)); return vec4f(c * fa + f.rgb, 1.); }
 let P = clipToP(uv, d); let z = F.cam.w / d; let ga = textureLoad(RA, px, 0); let gn = textureLoad(RN, px, 0); let gm = textureLoad(RM, px, 0); let N = octD(gn.xy); let V = -normalize(P); var rough = clamp(gn.z, .045, 1.); let cls = i32(gn.w * 3. + .5); var alb = ga.rgb; let metal = gm.r;
 if (cls == 2) { let e = exp2(gm.g * 16. - 9.) * alb * mix(1., .30, F.sunE.w); let ap2 = textureSampleLevel(AP, LS, vec3f(uv, sqrt(z / 28000.)), 0.); let f2 = fogAt(uv, z); return vec4f((e * ap2.a + ap2.rgb) * f2.a + f2.rgb, 1.); }
 let rot = ignT(v.p.xy) * 6.2831853; let ao0 = aoAt(v.p.xy, z); let ao = max(min(ao0, ga.a), select(0., .34 + .3 * ga.a, cls == 1)); let skyv = mix(.25, 1., gm.a);
 // rain: porous ground darkens, everything gets a thin film
 let wet = F.wx.x; let up = sat(N.y); let film = wet * mix(.55, 1., up) * select(1., 0., cls == 2); alb *= mix(1., .52, film * gm.b); rough = mix(rough, max(.09, rough * .42), film * mix(.45, .85, 1. - gm.b * .5));
 let f0 = mix(vec3f(.04 * select(1., .6, cls == 1)), alb, metal); let dif = alb * (1. - metal); let nv = sat(dot(N, V));
 var c = vec3f(0.); let nl = dot(N, F.key.xyz); var sh = 0.; let kE = F.keyC.rgb * F.key.w;
 if (nl > 0. || cls == 1) { let bN = select(N, F.key.xyz, cls == 1); sh = sunShadow(P, bN, rot, 8); if (sh > 0.) { sh *= mix(contact(P, bN, z, fract(rot * .159 + .37)), 1., select(0., .35, cls == 1)); }
  let E = kE * sh; c += E * sat(nl) * (dif / PI + specL(N, V, F.key.xyz, f0, rough) * min(1., ga.a * 1.6));
  if (cls == 1) { let t = gm.g; let wrap = sat((nl + .45) / 1.45); let thru = pow(sat(dot(-V, F.key.xyz)), 5.) * 1.4 + .42; c += E * alb * vec3f(1.12, 1.1, .5) * (wrap * .10 + sat(-nl * .8 + .25) * thru * t * .42) * mix(.35, 1., ga.a); } }
 // sky light, bounce from the sunlit ground, and what the surface mirrors
 let under = undercar(P, N); let bent = normalize(N + vec3f(0., .25, 0.)); let sky = irradiance(bent) * mix(skyv, 1., .15) * under; let bounce = F.fogC.rgb * kE * sat(F.key.y + .12) * (.5 - .5 * N.y) * (.45 + .55 * sh) ; let ma = ao / (1. - (1. - ao) * luma(alb) * .9);
 c += dif / PI * (sky + bounce) * ma; if (cls == 1) { c += alb * gm.g * irradiance(-N) * .22 * ma; }
 let R0 = reflect(-V, N); let R = normalize(mix(R0, N, rough * rough * .6)); let hz = sat(1. + dot(R, N)); var spc = textureSampleLevel(ENV, LS, vec3f(R.x, max(R.y, -.06), R.z), rough * 5.).rgb * mix(1., skyv, .8); let sr = textureSampleLevel(SR, LS, uv, 0.); spc = spc * (1. - sr.a) + sr.rgb; let so = sat(pow(nv + ao, exp2(-16. * rough - 1.)) - 1. + ao); c += spc * envB(f0, rough, nv) * so * hz * hz;
 // lamps
 let ci = cluster(uv, z) * 25u; let cn = LI[ci]; for (var i = 1u; i <= cn; i++) { let l = LP[LI[ci + i]]; let q = lampAt(l, P); if (q.w > 1e-5) { let n2 = dot(N, q.xyz); var s2 = 1.; if (l.c.w > 1.5) { s2 = headShadow(P + N * .03); } let sc = select(sat(n2), sat(n2 * .6 + .4) * .8, cls == 1); c += l.c.rgb * q.w * s2 * (dif / PI * sc + specL(N, V, q.xyz, f0, max(rough, .12)) * sat(n2)) ; } }
 let ap = textureSampleLevel(AP, LS, vec3f(uv, sqrt(sat(z / 28000.))), 0.); c = c * ap.a + ap.rgb; let f = fogAt(uv, z); return vec4f(max(vec3f(0.), c * f.a + f.rgb), 1.); }
fn fogAt(uv: vec2f, z: f32) -> vec4f { return textureSampleLevel(FG, LS, vec3f(uv, sat(log2(1. + z * F.fogA.w) / F.fogB.w) - .5 / f32(textureDimensions(FG).z)), 0.); }
fn headShadow(P: vec3f) -> f32 { return 1.; }
// soft shade under and around cars where the sky cannot reach
fn undercar(P: vec3f, N: vec3f) -> f32 { var o = 1.; if (length(P) > 90.) { return o; } for (var i = 0; i < 8; i++) { let a = F.occ[i * 2]; let b = F.occ[i * 2 + 1]; if (b.w <= 0.) { break; } let d = P - a.xyz; if (dot(d, d) > 30.) { continue; } let c = cos(a.w); let s = sin(a.w); let q = vec2f(abs(d.x * c + d.z * s), abs(-d.x * s + d.z * c)) - b.xy; let k = length(max(q, vec2f(0.))) + min(max(q.x, q.y), 0.); let h = smoothstep(.75, .02, d.y); o = min(o, 1. - b.w * smoothstep(.62, -.42, k) * h * smoothstep(-.2, .5, N.y)); } return o; }
fn aoAt(p: vec2f, z: f32) -> f32 { let h = p * .5 - .5; let i = floor(h); let f = h - i; var s = 0.; var w = 0.; for (var k = 0; k < 4; k++) { let o = vec2f(f32(k & 1), f32(k >> 1)); let q = textureLoad(AO, clamp(vec2i(i + o), vec2i(0), vec2i(textureDimensions(AO)) - 1), 0).rg; let b = mix(1. - f.x, f.x, o.x) * mix(1. - f.y, f.y, o.y) * exp(-abs(q.y - z) / (z * .02 + .01)) + 1e-4; s += q.x * b; w += b; } return s / w; }
`;
export const FOG = `#include "frame"
@group(1) @binding(0) var o: texture_storage_3d<rgba16float, write>;
@group(1) @binding(1) var H: texture_3d<f32>;
@group(1) @binding(2) var SM: texture_depth_2d_array;
@group(1) @binding(3) var TS: texture_2d<f32>;
@group(1) @binding(4) var CN: texture_3d<f32>;
@group(1) @binding(5) var<storage, read> SHB: array<vec4f>;
@group(1) @binding(6) var<storage, read> LP: array<Lamp>;
@group(1) @binding(7) var<storage, read> LI: array<u32>;
@group(1) @binding(8) var LS: sampler;
@group(1) @binding(9) var SC: sampler_comparison;
@group(1) @binding(10) var SN: sampler;
@group(1) @binding(11) var RS: sampler;
@group(1) @binding(12) var HT: texture_2d<u32>;
#include "lamps"
#include "shlight"
#include "shadow"
#include "fogdens"
fn zOf(k: f32) -> f32 { return (exp2(k * F.fogB.w) - 1.) / F.fogA.w; }
@compute @workgroup_size(8, 8, 1) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = vec3f(textureDimensions(o));
 let c2 = (vec3f(g) + .5) / sz; let zc = zOf(c2.z); let rc = viewRay(c2.xy); let vc = dot(rc, -vec3f(F.view[0].z, F.view[1].z, F.view[2].z)); let Pc = rc * zc / max(vc, .1); let hq = F.pvp * vec4f(Pc, 1.); let hu = vec3f(hq.xy / hq.w * vec2f(.5, -.5) + .5, log2(1. + hq.w * F.fogA.w) / F.fogB.w); let old = F.dbg.w < .5 && hq.w > 0. && all(hu > vec3f(0.)) && all(hu < vec3f(1.)); var h = vec4f(0.); if (old) { h = textureSampleLevel(H, LS, hu, 0.); if (((g.z + u32(F.time.z)) & 1u) == 1u) { textureStore(o, g, h); return; } }
 let j = hash33(vec3f(vec2f(g.xy), F.time.z % 32.)); let uvz = (vec3f(g) + vec3f(.5, .5, j.z)) / sz; let uv = uvz.xy + (j.xy - .5) / sz.xy; let ray = viewRay(uv); let vz = dot(ray, -vec3f(F.view[0].z, F.view[1].z, F.view[2].z)); let z = zOf(uvz.z); let P = ray * z / max(vz, .1); let W = worldOf(P); let den = fogDensity(W, z); var L = vec3f(0.);
 if (den.w > 1e-7) { let s = hardShadow(P); let c = dot(ray, F.key.xyz); let ph = mix(hg(c, .72), hg(c, .1), .45); L = F.keyC.rgb * F.key.w * s * ph + (irradiance(vec3f(0., 1., 0.)) * .7 + irradiance(vec3f(0., -.2, 0.)) * .3) / (4. * PI) * 1.0;
  if (F.clus.x > 0. && z < 160.) { let ci = cluster(uv, z) * 25u; let n = min(LI[ci], 10u); for (var i = 1u; i <= n; i++) { let l = LP[LI[ci + i]]; let q = lampAt(l, P); L += l.c.rgb * q.w * hg(dot(ray, q.xyz), .45) * 1.0; } } L += vec3f(.7, .8, 1.) * F.wx2.z * .25; }
 var r = vec4f(L * den.rgb * den.w, den.w);
 if (old) { r = mix(r, h, .84); }
 textureStore(o, g, r); }`;
export const FOGI = `#include "frame"
@group(1) @binding(0) var o: texture_storage_3d<rgba16float, write>;
@group(1) @binding(1) var S: texture_3d<f32>;
fn zOf(k: f32) -> f32 { return (exp2(k * F.fogB.w) - 1.) / F.fogA.w; }
@compute @workgroup_size(8, 8, 1) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = textureDimensions(o); let ray = viewRay((vec2f(g.xy) + .5) / vec2f(sz.xy)); let vz = max(.1, dot(ray, -vec3f(F.view[0].z, F.view[1].z, F.view[2].z))); var a = vec4f(0., 0., 0., 1.); var pz = 0.; for (var k = 0u; k < sz.z; k++) { let z = zOf((f32(k) + 1.) / f32(sz.z)); let dt = (z - pz) / vz; pz = z; let s = textureLoad(S, vec3u(g.xy, k), 0); let t = exp(-s.a * dt); a = vec4f(a.rgb + a.a * (s.rgb - s.rgb * t) / max(s.a, 1e-7), a.a * t); textureStore(o, vec3u(g.xy, k), a); } }`;
// colours are kept in a compressed 0..1 space (square root of a soft shoulder) while pictures are blended over time
wgsl('tmap', `
fn tm(c: vec3f) -> vec3f { let e = c * F.time.w; return sqrt(e / (1. + luma(e))); }
fn itm(t: vec3f) -> vec3f { let s = t * t; return s / max(1e-3, 1. - luma(s)) / F.time.w; }
fn yc(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(.25, .5, .25)), dot(c, vec3f(.5, 0., -.5)), dot(c, vec3f(-.25, .5, -.25))); }
fn cy(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
`);
// follows a mirrored ray over the picture; needs HZ (half-size distance), HC (last finished picture), HB (its blurred copy), LS and tmap
wgsl('ssr', `
fn hzAt(uv: vec2f) -> f32 { let d = vec2f(textureDimensions(HZ)); return textureLoad(HZ, vec2i(clamp(uv * d, vec2f(0.), d - 1.)), 0).r; }
fn ssr(P: vec3f, R: vec3f, j: f32, n: i32, maxd: f32, blur: f32) -> vec4f { let c0 = F.vpNJ * vec4f(P, 1.); let cR = F.vpNJ * vec4f(R, 0.); var L = maxd; if (c0.w + cR.w * L < .15) { L = (.15 - c0.w) / min(cR.w, -1e-4); } var pt = 0.; var pw = c0.w; var hit = -1.;
 for (var i = 0; i < n; i++) { let s = (f32(i) + j) / f32(n); let t = L * s * s + .02; let c = c0 + cR * t; let uv = c.xy / c.w * vec2f(.5, -.5) + .5; if (any(uv < vec2f(0.)) || any(uv > vec2f(1.))) { break; } let z = hzAt(uv); let d = c.w - z; if (d > .012 * c.w * .3 && d < max(.35, abs(c.w - pw) * 1.8) + c.w * .012) { var a = pt; var b = t; for (var k = 0; k < 4; k++) { let m = (a + b) * .5; let q = c0 + cR * m; if (q.w - hzAt(q.xy / q.w * vec2f(.5, -.5) + .5) > 0.) { b = m; } else { a = m; } } hit = b; break; } pt = t; pw = c.w; }
 if (hit < 0.) { return vec4f(0.); } let H = P + R * hit; let c = c0 + cR * hit; let uv = c.xy / c.w * vec2f(.5, -.5) + .5; let q = F.pvp * vec4f(H, 1.); let pu = q.xy / q.w * vec2f(.5, -.5) + .5; if (any(pu < vec2f(0.)) || any(pu > vec2f(1.))) { return vec4f(0.); } let e = min(uv, 1. - uv); let a = sat(e.x * 9.) * sat(e.y * 9.) * smoothstep(1., .7, hit / maxd); let h = itm(textureSampleLevel(HC, LS, pu, 0.).rgb); let b = textureSampleLevel(HB, LS, pu, 0.).rgb; return vec4f(min(mix(h, b, blur), vec3f(60.)), a); }
`);
export const SSR = `#include "frame"
@group(1) @binding(0) var HZ: texture_2d<f32>;
@group(1) @binding(1) var RN: texture_2d<f32>;
@group(1) @binding(2) var HC: texture_2d<f32>;
@group(1) @binding(3) var HB: texture_2d<f32>;
@group(1) @binding(4) var DP: texture_depth_2d;
@group(1) @binding(5) var LS: sampler;
#include "tmap"
#include "ssr"
` + FSV + `
@fragment fn fs(v: FS) -> @location(0) vec4f { let p = min(vec2i(v.p.xy) * 2, vec2i(F.res.xy) - 1); let g = textureLoad(RN, p, 0); if (g.z > .36) { return vec4f(0.); } let d = textureLoad(DP, p, 0); if (d <= 0. || g.w > .5) { return vec4f(0.); } let P = clipToP((vec2f(p) + .5) * F.res.zw, d); let z = F.cam.w / d; if (z > 220.) { return vec4f(0.); } let N = octD(g.xy); let V = normalize(P); let h = hash33(vec3f(v.p.xy, F.time.z % 64.)) - .5; var R = reflect(V, N); R = normalize(R + h * g.z * g.z * 1.1); if (dot(R, N) < .02) { return vec4f(0.); }
 let r = ssr(P + N * (.01 + z * .0015), R, h.x + .5, 24, min(150., 26. + z * 6.), smoothstep(.05, .30, g.z)); return vec4f(r.rgb * r.a, r.a) * smoothstep(.36, .26, g.z); }`;
// once per small pixel: how it moved, and which colours its surroundings allow
export const PREP = `#include "frame"
@group(1) @binding(0) var C: texture_2d<f32>;
@group(1) @binding(1) var D: texture_depth_2d;
@group(1) @binding(2) var VL: texture_2d<f32>;
#include "tmap"
` + FSV + `
struct PO { @location(0) v: vec2f, @location(1) lo: vec4f, @location(2) hi: vec4f }
@fragment fn fs(v: FS) -> PO { let p = vec2i(v.p.xy); let m = vec2i(F.res.xy) - 1; var m1 = vec3f(0.); var m2 = vec3f(0.); var mn = vec3f(9.); var mx = vec3f(-9.);
 for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let c = yc(tm(min(textureLoad(C, clamp(p + vec2i(x, y), vec2i(0), m), 0).rgb, vec3f(4000.)))); m1 += c; m2 += c * c; mn = min(mn, c); mx = max(mx, c); } }
 var bd = textureLoad(D, p, 0); var bp = p; for (var i = 0; i < 4; i++) { let q = clamp(p + vec2i((i & 1) * 2 - 1, (i >> 1) * 2 - 1), vec2i(0), m); let z = textureLoad(D, q, 0); if (z > bd) { bd = z; bp = q; } }
 var vel = textureLoad(VL, bp, 0).rg; if (vel.x > 100.) { let P = clipToP((vec2f(bp) + .5) * F.res.zw, max(bd, 1e-7)); let q = F.pvp * vec4f(P, 1.); let c0 = F.vpNJ * vec4f(P, 1.); vel = (c0.xy / c0.w - q.xy / q.w) * vec2f(.5, -.5); }
 m1 /= 9.; let sd = sqrt(max(vec3f(0.), m2 / 9. - m1 * m1)); let g = mix(1.35, .85, sat(length(vel * F.out.xy) * .04)); let o = vec3f(0., .5, .5); return PO(vel, vec4f(max(mn, m1 - sd * g) + o, 1.), vec4f(min(mx, m1 + sd * g) + o, 1.)); }`;
// temporal upscaling: many small shifted pictures become one sharp one
export const TAA = `#include "frame"
@group(1) @binding(0) var C: texture_2d<f32>;
@group(1) @binding(1) var H: texture_2d<f32>;
@group(1) @binding(2) var VEL: texture_2d<f32>;
@group(1) @binding(3) var LO: texture_2d<f32>;
@group(1) @binding(4) var LS: sampler;
@group(1) @binding(5) var RX: texture_2d<f32>;
@group(1) @binding(6) var HI: texture_2d<f32>;
#include "tmap"
` + FSV + `
fn hist(uv: vec2f) -> vec4f { let s = F.out.xy; let p = uv * s - .5; let i = floor(p); let f = p - i; let w0 = f * (-.5 + f * (1. - .5 * f)); let w1 = 1. + f * f * (-2.5 + 1.5 * f); let w2 = f * (.5 + f * (2. - 1.5 * f)); let w3 = f * f * (-.5 + .5 * f); let w12 = w1 + w2; let t0 = (i - .5) * F.out.zw; let t3 = (i + 2.5) * F.out.zw; let t12 = (i + .5 + w2 / w12) * F.out.zw;
 let m = textureSampleLevel(H, LS, t12, 0.); let r = textureSampleLevel(H, LS, vec2f(t12.x, t0.y), 0.).rgb * w12.x * w0.y + textureSampleLevel(H, LS, vec2f(t0.x, t12.y), 0.).rgb * w0.x * w12.y + m.rgb * w12.x * w12.y + textureSampleLevel(H, LS, vec2f(t3.x, t12.y), 0.).rgb * w3.x * w12.y + textureSampleLevel(H, LS, vec2f(t12.x, t3.y), 0.).rgb * w12.x * w3.y; let w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y; return vec4f(r / w, m.a); }
@fragment fn fs(v: FS) -> @location(0) vec4f { let uv = v.uv; let ip = uv * F.res.xy + F.jit.xy; let ic = vec2i(ip); let b = floor(ip - .5); let f = ip - .5 - b; let m = vec2i(F.res.xy) - 1; let sc = F.out.x * F.res.z; let K = 2.29 * min(sc, 1.6); let bi = vec2i(b);
 let e0 = exp(-f * f * K); let e1 = exp(-(1. - f) * (1. - f) * K); let w4 = vec4f(e0.x * e0.y, e1.x * e0.y, e0.x * e1.y, e1.x * e1.y); let n2 = min(f, 1. - f); let near = exp(-dot(n2, n2) * 2.29 * sc * sc);
 let cur = (tm(min(textureLoad(C, clamp(bi, vec2i(0), m), 0).rgb, vec3f(4000.))) * w4.x + tm(min(textureLoad(C, clamp(bi + vec2i(1, 0), vec2i(0), m), 0).rgb, vec3f(4000.))) * w4.y + tm(min(textureLoad(C, clamp(bi + vec2i(0, 1), vec2i(0), m), 0).rgb, vec3f(4000.))) * w4.z + tm(min(textureLoad(C, clamp(bi + vec2i(1, 1), vec2i(0), m), 0).rgb, vec3f(4000.))) * w4.w) / dot(w4, vec4f(1.));
 let vel = textureLoad(VEL, ic, 0).rg; let hu = uv - vel; let dn = hash12(v.p.xy + (F.time.z % 64.) * 5.3); if (any(hu < vec2f(0.)) || any(hu > vec2f(1.)) || F.dbg.w > .5) { return vec4f(cur, 0.); }
 let h = hist(hu); let rx = textureLoad(RX, ic, 0).r; let mv = length(vel * F.out.xy); let bu = ip * F.res.zw; let o = vec3f(0., .5, .5); let c = yc(cur); let lo = textureSampleLevel(LO, LS, bu, 0.).rgb - o; let hi = textureSampleLevel(HI, LS, bu, 0.).rgb - o; let hy = yc(sat3(h.rgb)); let hc = clamp(hy, min(lo, c), max(hi, c)); let clip = sat(length(hy - hc) * 6. / (hi.x - lo.x + .04));
 let k = i32(h.a * 3. + .5); var a = array<f32, 4>(.7, .35, .15, .06)[k] * mix(.32, 1., near); a = max(a, sat(mv * .0016) * .12); a = mix(a, .72, sat(rx * 1.1) * .9); a = max(a, clip * .06); let up = array<f32, 4>(1., .5, .22, 1.)[k]; let kn = min(3, k + select(0, 1, dn < up)); let r = cy(mix(hc, c, a)); return vec4f(r + (dn - .5) / 1023., f32(select(kn, max(1, kn - 1), clip > .8 && dn < .3)) / 3.); }`;
export const DOWN = `#include "frame"
#include "tmap"
@group(1) @binding(0) var T: texture_2d<f32>;
@group(1) @binding(1) var S: sampler;
@group(1) @binding(2) var<uniform> U: vec4f;
` + FSV + `
fn first(uv: vec2f) -> vec4f { let c = itm(textureSampleLevel(T, S, uv, 0.).rgb); let w = 1. / (1. + luma(c) * U.x); return vec4f(c * w, w); }
@fragment fn fs(v: FS) -> @location(0) vec4f { let o = 1. / vec2f(textureDimensions(T)); let uv = v.uv; if (U.x > 0.) { let s = first(uv + o * vec2f(-1., -1.)) + first(uv + o * vec2f(1., -1.)) + first(uv + o * vec2f(-1., 1.)) + first(uv + o); return vec4f(s.rgb / s.a, 1.); }
 let a = textureSampleLevel(T, S, uv + o * vec2f(-1., -1.), 0.).rgb; let b = textureSampleLevel(T, S, uv + o * vec2f(1., -1.), 0.).rgb; let c = textureSampleLevel(T, S, uv + o * vec2f(-1., 1.), 0.).rgb; let d = textureSampleLevel(T, S, uv + o, 0.).rgb; let e = textureSampleLevel(T, S, uv, 0.).rgb;
 let l = textureSampleLevel(T, S, uv + o * vec2f(-2., 0.), 0.).rgb + textureSampleLevel(T, S, uv + o * vec2f(2., 0.), 0.).rgb + textureSampleLevel(T, S, uv + o * vec2f(0., -2.), 0.).rgb + textureSampleLevel(T, S, uv + o * vec2f(0., 2.), 0.).rgb; return vec4f((a + b + c + d) * .15 + e * .2 + l * .05, 1.); }
@fragment fn up(v: FS) -> @location(0) vec4f { let o = U.yz; var c = vec3f(0.); for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { c += textureSampleLevel(T, S, v.uv + vec2f(f32(x), f32(y)) * o, 0.).rgb * f32((2 - abs(x)) * (2 - abs(y))) / 16.; } } return vec4f(c * (1. - U.w), U.w); }`;
export const EXPO = `
@group(0) @binding(0) var T: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> E: array<f32>;
@group(0) @binding(2) var<uniform> U: vec4f; // speed, target, min, max
@compute @workgroup_size(1) fn cs() { let n = textureDimensions(T); var s = 0.; var w = 0.; for (var y = 0u; y < n.y; y++) { for (var x = 0u; x < n.x; x++) { let uv = (vec2f(f32(x), f32(y)) + .5) / vec2f(n) - vec2f(.5, .58); let k = exp(-dot(uv, uv) * 5.); s += log2(max(1e-6, dot(textureLoad(T, vec2u(x, y), 0).rgb, vec3f(.2126, .7152, .0722)))) * k; w += k; } } let a = exp2(s / w); let e = clamp(U.y / a, U.z, U.w); let old = E[0]; E[0] = select(old * pow(e / old, U.x), e, old <= 0. || U.x >= 1.); E[1] = a; }`;
export const POST = `#include "frame"
@group(1) @binding(0) var T: texture_2d<f32>;
@group(1) @binding(1) var B: texture_2d<f32>;
@group(1) @binding(2) var VEL: texture_2d<f32>;
@group(1) @binding(3) var X0: texture_2d<f32>;
@group(1) @binding(4) var<storage, read> E: array<f32>;
@group(1) @binding(5) var LS: sampler;
@group(1) @binding(6) var NZ: texture_2d<f32>;
@group(1) @binding(7) var RS: sampler;
@group(1) @binding(8) var<uniform> G: array<vec4f, 6>; // lift, gamma, gain, sat/contrast/vignette/grain, blur/ca/drops/fade, speed centre
#include "tmap"
` + FSV + `
fn agx(c: vec3f) -> vec3f { let m = mat3x3f(.842479062253094, .0423282422610123, .0423756549057051, .0784335999999992, .878468636469772, .0784336, .0792237451477643, .0791661274605434, .879142973793104); var v = m * max(c, vec3f(1e-9)); v = clamp((log2(v) + 12.47393) / 16.5, vec3f(0.), vec3f(1.)); let x2 = v * v; let x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + .4298 * x2 + .1191 * v - .00232; }
fn agxOut(c: vec3f) -> vec3f { let m = mat3x3f(1.19687900512017, -.0528968517574562, -.0529716355144438, -.0980208811401368, 1.15190312990417, -.0980434501171241, -.0990297440797205, -.0989611768448433, 1.15107367264116); return m * c; }
fn pic(uv: vec2f) -> vec3f { return itm(textureSampleLevel(T, LS, uv, 0.).rgb); }
@fragment fn fs(v: FS) -> @location(0) vec4f { var uv = v.uv; let asp = F.out.x * F.out.w; let ct = uv - .5; var drop = 0.;
 if (G[4].z > .01) { for (var k = 0; k < 2; k++) { let s = select(9., 17., k == 1); let gr = vec2f(asp, 1.) * s; var q = v.uv * gr; let id0 = floor(q.x); q.y -= F.time.x * (.12 + .5 * hash12(vec2f(id0, f32(k)))) * (.4 + .6 * F.wx.z); let id = floor(q); let h = hash33(vec3f(id, f32(k) * 7. + 1.)); if (h.z < .34 * G[4].z) { let r = (.10 + .22 * h.x); let o = fract(q) - .5 - (h.xy - .5) * .5; let d = length(o * vec2f(1., .8)); if (d < r) { let n = o / r; uv += -n * (1. - sqrt(max(0., 1. - dot(n, n)))) * .05 * smoothstep(r, r * .7, d); drop = max(drop, smoothstep(r, r * .8, d)); } } } }
 let vel = textureLoad(VEL, vec2i(v.uv * F.res.xy), 0).rg * G[4].x; var ml = length(vel * F.out.xy); let mv = vel * min(1., F.out.y * .035 / max(ml, 1e-3)); var c = vec3f(0.);
 if (ml > 1.5) { let r = ignT(v.p.xy) - .5; for (var i = 0; i < 6; i++) { let t = (f32(i) + r) / 6. - .42; c += pic(uv + mv * t); } c /= 6.; } else { let t0 = textureSampleLevel(T, LS, uv, 0.).rgb; let o = F.out.zw; let nb = textureSampleLevel(T, LS, uv + vec2f(o.x, 0.), 0.).rgb + textureSampleLevel(T, LS, uv - vec2f(o.x, 0.), 0.).rgb + textureSampleLevel(T, LS, uv + vec2f(0., o.y), 0.).rgb + textureSampleLevel(T, LS, uv - vec2f(0., o.y), 0.).rgb; let l0 = luma(t0) + 1e-4; let ls = clamp(l0 + (l0 - luma(nb) * .25) * .55, l0 * .80, l0 * 1.20); c = itm(min(vec3f(.9995), t0 * (ls / l0))); }
 let bl = textureSampleLevel(B, LS, uv, 0.).rgb; c = mix(c, bl, G[5].x); c *= E[0]; let vg = 1. - G[3].z * smoothstep(.25, 1.05, length(ct * vec2f(1.15, 1.)) * 1.35); c *= vg;
 // grade in the wide space, then the film curve
 c *= G[2].rgb; var l = agx(c); l = max(vec3f(0.), l + G[0].rgb * (1. - l)); l = pow(l, G[1].rgb); l = mix(vec3f(.42), l, G[3].y); let y = dot(l, vec3f(.2126, .7152, .0722)); let hi = max(l.r, max(l.g, l.b)); let cs = (hi - min(l.r, min(l.g, l.b))) / max(hi, .08); let gk = sat((l.g - max(l.r, l.b)) / max(hi, .08) * 2.4); l = mix(vec3f(y), l, mix(G[3].x, 1., cs * cs) * (1. - .24 * gk)) * mix(vec3f(1.), vec3f(1.05, .985, .97), gk); l = mix(l, l * l * (3. - 2. * l), .35); var s = agxOut(l); let n = hash12(v.p.xy + (F.time.z % 61.) * 7.7) - .5; s += n * G[3].w * (1. - y * .6); s = clamp(s, vec3f(0.), vec3f(1.)) * G[4].w; return vec4f(s + (hash12(v.p.yx + 3.1) - .5) / 255., 1.); }`;
