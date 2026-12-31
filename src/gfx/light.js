import { wgsl } from '../core/gpu.js';
// Shading shared by the deferred light pass, the car paint, water and particles.
wgsl('brdf', `
fn dGGX(a: f32, nh: f32) -> f32 { let a2 = a * a; let d = (nh * a2 - nh) * nh + 1.; return a2 / (PI * d * d + 1e-7); }
fn vSm(a: f32, nv: f32, nl: f32) -> f32 { let k = a * .5 + .0; return .25 / max(1e-4, mix(mix(nl, 1., k) * nv + mix(nv, 1., k) * nl, 2. * nl * nv, 0.) * .5 + 1e-4) * .5; }
fn fSch(f0: vec3f, vh: f32) -> vec3f { let f = pow(1. - vh, 5.); return f0 + (max(vec3f(sat(50. * f0.g)), f0) - f0) * f; }
fn envB(f0: vec3f, r: f32, nv: f32) -> vec3f { let c0 = vec4f(-1., -.0275, -.572, .022); let c1 = vec4f(1., .0425, 1.04, -.04); let q = r * c0 + c1; let a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y; let ab = vec2f(-1.04, 1.04) * a + q.zw; return f0 * ab.x + sat(50. * f0.g) * ab.y; }
fn specL(N: vec3f, V: vec3f, L: vec3f, f0: vec3f, rough: f32) -> vec3f { let H = normalize(V + L); let nh = sat(dot(N, H)); let nl = sat(dot(N, L)); let nv = abs(dot(N, V)) + 1e-4; let a = max(.002, rough * rough); return dGGX(a, nh) * vSm(a, nv, nl) * fSch(f0, sat(dot(V, H))); }
`);
// shadow slices + mountain shadow height; needs SM, SC (compare), SN (nearest), TS, LS
wgsl('shadow', `
fn vogel(i: f32, n: f32, r: f32) -> vec2f { let t = i * 2.39996323 + r; return sqrt((i + .5) / n) * vec2f(cos(t), sin(t)); }
fn ridge(P: vec3f) -> f32 { let W = worldOf(P); let uv = (W.xz + 8192.) / 16384.; let t = textureSampleLevel(TS, LS, uv, 0.).r; let s = 7. + length(P) * .01; return smoothstep(-s, s, W.y + 3. - t); }
fn slice(P: vec3f, N: vec3f, c: i32) -> vec4f { let sp = F.shP[c]; let q = F.sh[c] * vec4f(P + N * sp.y * (1.6 + 1.2 * f32(c == 0)), 1.); return vec4f(q.xyz, max(abs(q.x - .5), abs(q.y - .5)) * 2.); }
fn pcf(q: vec3f, c: i32, rot: f32, soft: f32, n: i32) -> f32 { let sp = F.shP[c]; var b = 0.; var bn = 0.; let sr = min(soft * 26. / sp.x, .02) + 1.2 * sp.z; for (var i = 0; i < 5; i++) { let d = textureSampleLevel(SM, SN, q.xy + vogel(f32(i), 5., rot) * sr, c, 0); if (d > q.z + .0002) { b += d; bn += 1.; } } if (bn < .5) { return 1.; } let gap = (b / bn - q.z) * sp.w; let r = clamp(gap * soft / sp.x, 1.1 * sp.z, .02); var s = 0.; for (var i = 0; i < n; i++) { s += textureSampleCompareLevel(SM, SC, q.xy + vogel(f32(i), f32(n), rot) * r, c, q.z); } return s / f32(n); }
fn sunShadow(P: vec3f, N: vec3f, rot: f32, n: i32) -> f32 { let m = ridge(P); if (m <= 0.) { return 0.; } let j = rot * .012; for (var c = 0; c < 4; c++) { let q = slice(P, N, c); if (q.w < .96 - j && q.z > 0. && q.z < 1.) { var s = pcf(q.xyz, c, rot, F.keyC.w, n); if (c == 3) { s = mix(s, 1., smoothstep(.75, .95, q.w)); } return s * m; } } return m; }
fn hardShadow(P: vec3f) -> f32 { let m = ridge(P); for (var c = 1; c < 4; c++) { let q = slice(P, vec3f(0.), c); if (q.w < .97 && q.z > 0. && q.z < 1.) { return m * textureSampleCompareLevel(SM, SC, q.xy, c, q.z); } } return m; }
`);
// lamps, neon and headlights sorted into boxes in front of the camera
wgsl('lamps', `
struct Lamp { p: vec4f, c: vec4f, d: vec4f, e: vec4f } // position + reach, colour + kind, direction + cone, extra
fn cluster(uv: vec2f, z: f32) -> u32 { let k = clamp(log2(max(z, 1.) / 1.) * F.clus.w, 0., F.clus.z - 1.); let c = vec3u(vec3f(min(uv * F.clus.xy, F.clus.xy - 1.), k)); return (c.z * u32(F.clus.y) + c.y) * u32(F.clus.x) + c.x; }
fn lampAt(l: Lamp, P: vec3f) -> vec4f { let v = l.p.xyz - P; let d2 = dot(v, v); let d = sqrt(d2); let L = v / max(d, 1e-3); let r = sat(1. - sq(d2 / (l.p.w * l.p.w))); var a = r * r / (d2 + .25); if (l.c.w > 1.5) { let h = normalize(-L.xz + vec2f(1e-5)); let e = normalize(l.d.xz); let c = dot(h, e); let dep = L.y + l.d.y + .045; let cw = sat(c * .5 + .5); let c2 = cw * cw; let c4 = c2 * c2; let c12 = c4 * c4 * c4; a = r * r / (d2 + 22.); a *= (c12 * .42 + .62 * c12 * c12 * c12 * c12 * c12) * mix(.05, 1., smoothstep(.30, .015, dep)) * mix(1., .05, smoothstep(.004, -.035, dep)); } else if (l.c.w > .5) { let c = dot(-L, l.d.xyz); let k = sat((c - l.d.w) * l.e.x); a *= k * k; } return vec4f(L, a); }
`);

wgsl('fogdens', `
fn fogDensity(W: vec3f, z: f32) -> vec4f { let m = F.wind.xy * F.time.x; let q = W + vec3f(m.x, 0., m.y) * .8; let lod = clamp(log2(z * .004), 0., 3.); let n1 = textureSampleLevel(CN, RS, q * vec3f(.00052, .0011, .00052), lod).r; let n2 = textureSampleLevel(CN, RS, q * vec3f(.0031, .0052, .0031) + n1 * .2, lod).g; let n = n1 * .65 + n2 * .35;
 let top = F.fogA.z + (n1 - .45) * F.fogB.y * 2.2; let lay = F.fogA.y * smoothstep(top + F.fogB.x, top - F.fogB.x, W.y) * mix(.35, 1.5, smoothstep(.25, .7, n)); var mist = 0.; if (F.fogB.z > 0. && z < 2500.) { let u = vec2i((W.xz + 8192.) * .25); let g = f32(textureLoad(HT, clamp(u, vec2i(0), vec2i(4095)), 0).r) * .03125 - 64.; mist = F.fogB.z * exp(-max(0., W.y - g) * .16) * smoothstep(.38, .68, n2 + (n1 - .5) * .6) * 1.6; }
 let d = F.fogA.x * exp(-max(0., W.y - 60.) * .0011) * mix(.7, 1.3, n) + lay + mist + F.wx2.w * .012 * mix(.4, 1.6, n2); return vec4f(mix(vec3f(.98), vec3f(.95, .72, .48), sat(F.wx2.w * 2.)), d); }
`);
wgsl('mirror', `
fn mirror(R: vec3f, P: vec3f, ro: f32) -> vec3f { var c = textureSampleLevel(ENV, LS, R, ro * 5.).rgb; let q = R / (abs(R.x) + abs(R.y) + abs(R.z)); let sz = vec2f(textureDimensions(RF)); if (sz.x > 2.) { let l = length(R.xz); let e = asin(clamp(R.y, -1., 1.)); let r = (1.5707963 - e) / 2.2; if (r < 1.) { let uv = R.xz / max(l, 1e-4) * r * .5 + .5; let t = textureSampleLevel(RF, LS, uv, 0.); c = mix(c, t.rgb, t.a * smoothstep(1., .93, r)); } } return c; }
`);
