import { G, buf, layout, group, render, SB, VB, IB, tex } from '../core/gpu.js';
import { GB_FORMATS, GB_STATIC, DEPTH } from './gbuffer.js';
import { M, V, Q, qmat } from '../core/math.js';
import { boxCar, BOXES } from './boxcars.js';
// Cars: base coat goes through the normal light pass, then clear coat, chrome and glass are laid on top with live reflections.
const MAXP = 768;
const STRUCT = `struct Part { m: mat4x4f, pm: mat4x4f, col: vec4f, fx: vec4f, li: vec4f, li2: vec4f, ex: vec4f } // paint rgb + kind; dirt, wet, snow, flake; head, tail, brake, reverse; blink left, blink right, neon, daylight lamps; ex: open sky, number plate row
@group(1) @binding(0) var<storage, read> PT: array<Part>;
@group(1) @binding(1) var NZ: texture_2d<f32>;
@group(1) @binding(2) var RS: sampler;
@group(1) @binding(3) var PLT: texture_2d<f32>;
struct VI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) m: vec4u }
fn unp(x: f32) -> vec3f { let v = u32(x - 1.); let q = vec3f(f32(v & 255u), f32((v >> 8u) & 255u), f32((v >> 16u) & 255u)) / 255.; return q * q; }
`;
const VSR = `struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) @interpolate(flat) m: vec2u, @location(4) l: vec3f, @location(5) cc: vec4f, @location(6) pc: vec4f }
@vertex fn vs(v: VI, @builtin(instance_index) ii: u32) -> V { let t = PT[ii]; let w = t.m * vec4f(v.p, 1.); let P = w.xyz; let o = t.pm * vec4f(v.p, 1.); return V(F.vp * vec4f(P, 1.), P, vec4f((t.m * vec4f(v.n.xyz, 0.)).xyz, v.n.w), v.uv, vec2u(v.m.x, ii), v.p, F.vpNJ * vec4f(P, 1.), F.pvp * vec4f(o.xyz, 1.)); }
`;
// colour, roughness, metal for each material number (order = tools/cars/export.py)
const TAB = [[1, 1, 1, .3, 0], [.02, .02, .022, .3, 0], [.018, .018, .02, .55, 0], [.012, .012, .014, .16, 0], [.006, .006, .007, .25, 0], [.003, .003, .003, .95, 0], [.014, .014, .015, .85, 0], [.42, .42, .44, .42, 1], [.86, .87, .89, .10, 1], [.85, .87, .9, .03, 1], [.035, .035, .04, .32, .6], [.012, .012, .013, .6, 0], [.9, .9, .88, .25, 0], [.8, .8, .8, .3, 0], [.65, .28, .04, .3, 0], [.30, .012, .012, .3, 0], [.26, .012, .012, .3, 0], [.7, .7, .7, .3, 0], [.72, .72, .70, .45, 0], [.020, .020, .021, .82, 0], [.55, .56, .58, .26, 1], [.38, .38, .39, .34, 1], [.02, .02, .022, .3, 0], [.45, .03, .02, .4, 0], [.03, .03, .032, .85, 0], [.034, .034, .037, .72, 0], [.05, .05, .055, .8, 0], [.16, .16, .165, .9, 0], [.01, .02, .024, .2, 0], [.01, .015, .02, .1, 0], [.03, .03, .033, .35, 0], [.9, .9, .9, .05, 0], [.1, .1, .1, .05, 0], [.6, .6, .6, .05, 0], [.3, .02, .02, .05, 0], [1, 1, 1, .3, 0], [.74, .46, .03, .4, 0], [.03, .10, .34, .4, 0], [.03, .22, .10, .4, 0], [.74, .74, .71, .4, 0], [.50, .03, .02, .4, 0], [.20, .11, .05, .8, 0]];
const MATW = `const TAB = array<vec4f, ${TAB.length}>(${TAB.map(t => `vec4f(${t.slice(0, 3).join(',')},${t[3] + t[4] * 10})`).join(',')});\n`;
const GFS = `#include "frame"
#include "gbuf"
` + STRUCT + VSR + MATW + `
@fragment fn fs(v: V) -> GBV { let t = PT[v.m.y]; let mi = v.m.x; let q = TAB[mi]; var a = q.rgb; var me = floor(q.w * .1 + .001); var ro = q.w - me * 10.; var N = normalize(v.n.xyz); var ao = sat(v.n.w); if (mi == 10u) { me = .6; ro = .32; }
 var glow = 0.; var gc = vec3f(0.); let left = v.l.x < 0.; switch (mi) { case 12u: { glow = t.li.x; gc = vec3f(1., .95, .86); } case 13u: { glow = max(t.li.x * .5, t.li2.w * .10); gc = vec3f(.92, .96, 1.); } case 14u: { glow = select(t.li2.y, t.li2.x, left); gc = vec3f(1., .42, .03); } case 15u: { glow = t.li.y * .35; gc = vec3f(1., .03, .015); } case 16u: { glow = max(t.li.z, t.li.y * .10); gc = vec3f(1., .035, .02); } case 17u: { glow = t.li.w; gc = vec3f(1., .98, .95); } case 28u: { glow = t.li2.w * .004; gc = vec3f(.6, .9, 1.); } case 35u: { glow = t.li2.z; gc = select(t.col.rgb, unp(t.ex.w), t.ex.w > .5); } default: {} }
 let n1 = textureSample(NZ, RS, v.l.zy * .55 + v.l.x * .3).rg; let n2 = textureSample(NZ, RS, v.l.zy * 3.1 + v.l.x).rg; let vv = velo(v.cc, v.pc); if (glow > .0005) { let g = pack(gc, 1., N, .4, 2., 0., sat((log2(glow * mix(16., 70., F.sunE.w)) + 9.) / 16.), 0., 1.); return GBV(g.a, g.n, g.m, vv); }
 if (mi == 0u) { a = t.col.rgb; let k = t.col.w; me = select(select(0., .55, k > .5), 0., k > 1.5); ro = select(select(.42, .34, k > .5), .55, k > 1.5); if (k > 2.5) { me = .45; ro = .36; a = mix(a, a.brg * 1.1, .35 * pow(1. - sat(abs(dot(N, normalize(v.P)))), 1.5)); } let fl = hash33(floor(v.l * 2100.)); let near = smoothstep(7., 1.5, length(v.P)); N = normalize(N + (fl - .5) * .055 * near * t.fx.w); }
 if (mi == 20u && t.ex.z > .5) { a = unp(t.ex.z); me = .5; ro = .3; } if (mi == 21u) { let r = length(v.l.yz); a *= .8 + .2 * sin(r * 900.); } if (mi == 18u) { a = textureSampleLevel(PLT, RS, vec2f(v.uv.x, (v.uv.y * .97 + .015 + t.ex.y) / 16.), 0.).rgb * .85; }
 // road dirt climbs from the sills and behind the wheels; rain washes, snow sticks on top
 let low = smoothstep(.85, .15, v.l.y); let dirt = sat(t.fx.x * (low * 1.3 + .25) * (.35 + n1.x) - .18 * n2.x) * select(1., .35, mi == 19u || mi > 23u); a = mix(a, vec3f(.20, .165, .125), dirt * .82); ro = mix(ro, .88, dirt); me *= 1. - dirt; let sn = sat(t.fx.z * smoothstep(.35, .85, N.y) * 1.5 - (1. - n1.y) * .5) * step(f32(mi), 11.); a = mix(a, vec3f(.8, .83, .87), sn); ro = mix(ro, .7, sn); me *= 1. - sn;
 let g = pack(sat3(a), ao, N, sat(ro), 0., me, 0., 0., mix(.55, 1., ao) * t.ex.x); return GBV(g.a, g.n, g.m, vv); }`;
const COAT = `#include "frame"
#include "brdf"
` + STRUCT + `
@group(2) @binding(0) var ENV: texture_cube<f32>;
@group(2) @binding(1) var LS: sampler;
@group(2) @binding(2) var RF: texture_2d<f32>;
@group(2) @binding(3) var SM: texture_depth_2d_array;
@group(2) @binding(4) var SC: sampler_comparison;
@group(2) @binding(5) var SN: sampler;
@group(2) @binding(6) var TS: texture_2d<f32>;
@group(2) @binding(7) var FG: texture_3d<f32>;
#include "shadow"
#include "mirror"
` + VSR + MATW + `
fn fogA(P: vec3f, p: vec4f) -> f32 { let z = p.w; return 1.; }
struct O { @location(0) c: vec4f, @location(1) r: f32 }
@fragment fn fs(v: V) -> O { let t = PT[v.m.y]; let mi = v.m.x; var k = 0.; var ro = .03; if (mi == 0u) { k = select(1., .0, t.col.w > 1.5 && t.col.w < 2.5); } else if (mi == 3u || mi == 1u) { k = .9; } else if (mi > 35u) { k = .7; } else if (mi == 30u) { k = .8; } else if (mi == 4u) { k = .6; } if (k < .01) { discard; }
 var N = normalize(v.n.xyz); let V0 = -normalize(v.P); let low = smoothstep(.85, .15, v.l.y); let n1 = textureSampleLevel(NZ, RS, v.l.zy * .55 + v.l.x * .3, 0.).rg; let n2 = textureSampleLevel(NZ, RS, v.l.zy * 3.1 + v.l.x, 0.).rg; let dirt = sat(t.fx.x * (low * 1.3 + .25) * (.35 + n1.x) - .18 * n2.x); let sn = sat(t.fx.z * smoothstep(.35, .85, N.y) * 1.5 - (1. - n1.y) * .5); k *= (1. - dirt) * (1. - sn);
 // orange peel, rain beads
 N = normalize(N + (textureSampleLevel(NZ, RS, v.l.zy * 5.7 + v.l.x * 4.1, 1.).rgb - .5) * .010); if (t.fx.y > .05) { let q = v.l * 46.; let c = floor(q); let h = hash33(c); let f = fract(q) - .5 - (h - .5) * .5; let d = length(f); if (h.x < .42 * t.fx.y && d < .30) { N = normalize(N + f * 2.2 * smoothstep(.30, .1, d)); } }
 let nv = sat(dot(N, V0)); let Fr = min(.74, .078 + .922 * pow(1. - nv, 4.6)) * k; let R = reflect(-V0, N); let ao = sat(v.n.w); let occ = sat(ao * 1.5 - .05); var c = mirror(R, v.P, ro) * occ * mix(.12, 1., t.ex.x) * mix(.45, 1., smoothstep(-.08, .30, R.y)); let nl = sat(dot(N, F.key.xyz)); if (nl > 0.) { let s = sunShadow(v.P, N, .5, 6); c += F.keyC.rgb * F.key.w * s * specL(N, V0, F.key.xyz, vec3f(1.), .075) * nl * 1.6; } return O(vec4f(c * Fr, Fr), 0.); }
@fragment fn glass(v: V, @builtin(front_facing) ff: bool) -> O { let t = PT[v.m.y]; let mi = v.m.x; var N = normalize(v.n.xyz); let V0 = -normalize(v.P); if (dot(N, V0) < 0.) { N = -N; } let nv = sat(dot(N, V0)); let Fr = .07 + .93 * pow(1. - nv, 4.4); let R = reflect(-V0, N); var c = mirror(R, v.P, .02) * Fr * mix(.12, 1., t.ex.x); let nl = sat(dot(N, F.key.xyz)); if (nl > 0.) { c += F.keyC.rgb * F.key.w * sunShadow(v.P, N, .5, 4) * specL(N, V0, F.key.xyz, vec3f(.05), .06) * nl; } var tr = .30; if (mi == 33u) { tr = .90; } if (mi == 34u) { tr = .55; } if (mi == 31u) { tr = .8; } if (t.fx.y > .05 && mi == 32u) { let q = v.l * 60.; let h = hash33(floor(q)); let f = fract(q) - .5; if (h.x < .3 * t.fx.y && length(f) < .28) { c += mirror(normalize(R + f), v.P, .1) * .10; } } let dirt = sat(t.fx.x * .5 * textureSampleLevel(NZ, RS, v.l.xy * .9, 0.).r - .1); let a = 1. - tr * (1. - Fr) * (1. - dirt * .5); return O(vec4f(c + dirt * .02 * F.keyC.rgb * F.key.w * sat(F.key.y), a), 0.); }`;
const SHD = `#include "frame"
` + STRUCT + `@group(2) @binding(0) var<uniform> LV: mat4x4f;
@vertex fn vs(v: VI, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f { return LV * vec4f((PT[ii].m * vec4f(v.p, 1.)).xyz, 1.); }`;
const VL = [{ arrayStride: 28, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'snorm16x4' }, { shaderLocation: 2, offset: 20, format: 'unorm16x2' }, { shaderLocation: 3, offset: 24, format: 'uint8x4' }] }];
const pk = c => c ? 1 + Math.round(Math.sqrt(c[0]) * 255) + Math.round(Math.sqrt(c[1]) * 255) * 256 + Math.round(Math.sqrt(c[2]) * 255) * 65536 : 0;
export class Cars {
  constructor(R, base) { this.R = R; this.base = base; this.models = new Map(); this.parts = buf('car parts', MAXP * 208, SB()); this.A = new Float32Array(MAXP * 52); this.list = []; this.prev = new Map();
    const l1 = this.l1 = layout('vf', 'ro', 'tex', 's', 'tex'), l2 = this.l2 = layout('f', 'cube', 's', 'tex', 'deparr', 'cmp', 'sn', 'tex', '3d'); this.plates = tex('plates', 'rgba8unorm-srgb', [256, 1024], { rt: 1 }); this.b1 = group(l1, this.parts, R.noise, G.samp.rep, this.plates); this.plate(); const g = [R.g0, l1], D = { format: DEPTH, write: false, cmp: 'greater-equal' };
    this.p = { gb: render('car base', { groups: g, code: GFS, buffers: VL, targets: GB_FORMATS, depth: {}, cull: 'back' }), coat: render('car coat', { groups: [...g, l2], code: COAT, buffers: VL, depth: D, cull: 'back', targets: [{ format: G.hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }, { format: 'r8unorm', writeMask: 0 }] }), glass: render('car glass', { groups: [...g, l2], code: COAT, fs: 'glass', buffers: VL, depth: D, cull: 'back', targets: [{ format: G.hdr, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }, { format: 'r8unorm', writeMask: 0 }] }), sh: render('car shadow', { groups: [...g, R.gLV], code: SHD, buffers: VL, depth: { bias: -2, slope: -2 }, cull: 'none' }) };
  }
  bind(R) { this.b2 = group(this.l2, R.sky.env, G.samp.lin, R.mirror || R.black, R.sm, G.samp.cmp, G.samp.near, R.ridge, R.fogI); }
  // sixteen number plates in one picture; row 0 is the player's
  plate(text) { const c = this.pc ||= document.createElement('canvas'), first = !c.width || c.width !== 256; if (first) { c.width = 256; c.height = 1024; } const g = c.getContext('2d'), R = () => Math.random(), L = 'ABCDEFGHJKLMNPRSTUVWXYZ', row = (i, t) => { g.fillStyle = '#e9e9e2'; g.fillRect(0, i * 64, 256, 64); g.strokeStyle = '#1d3f2f'; g.lineWidth = 3; g.strokeRect(5, i * 64 + 5, 246, 54); g.fillStyle = '#17352a'; g.textAlign = 'center'; g.textBaseline = 'middle'; let f = 48; g.font = `700 ${f}px "Barlow Condensed",sans-serif`; while (g.measureText(t).width > 226 && f > 14) g.font = `700 ${f -= 2}px "Barlow Condensed",sans-serif`; g.fillText(t, 128, i * 64 + 34); }; if (first) for (let i = 1; i < 16; i++) row(i, L[R() * 23 | 0] + L[R() * 23 | 0] + ' ' + (R() * 90 + 10 | 0) + '-' + (R() * 90 + 10 | 0)); row(0, text || 'LONG WAY'); G.queue.copyExternalImageToTexture({ source: c }, { texture: this.plates }, [256, 1024]); }
  async meta() { return this.M ||= await (await fetch(this.base + 'cars/cars.json')).json(); }
  async model(id) { if (this.models.has(id)) return this.models.get(id); if (BOXES.includes(id)) { const m = boxCar(id); this.models.set(id, m); return m; } const p = (async () => { const M = await this.meta(), m = M.cars[id], raw = new Uint8Array(await new Response((await fetch(this.base + 'cars/' + id + '.bin')).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), N = m.verts, V = new ArrayBuffer(N * 28), f = new Float32Array(V), i16 = new Int16Array(V), u16 = new Uint16Array(V), u8 = new Uint8Array(V); let o = 0; const plane = d => { const a = new Uint16Array(N); for (let i = 0; i < N; i++) a[i] = raw[o + i] | raw[o + N + i] << 8; o += N * 2; if (d) { let c = 0; for (let i = 0; i < N; i++) { const z = a[i]; c = (c + ((z >>> 1) ^ -(z & 1))) & 0xffff; a[i] = c; } } return a; };
      for (let k = 0; k < 3; k++) { const a = new Int16Array(plane(1).buffer); for (let i = 0; i < N; i++) f[i * 7 + k] = a[i] / 8192; } const nx = plane(1), ny = plane(1); for (let i = 0; i < N; i++) { let x = nx[i] / 4095 * 2 - 1, y = ny[i] / 4095 * 2 - 1; const z = 1 - Math.abs(x) - Math.abs(y), t = Math.max(-z, 0); x += x >= 0 ? -t : t; y += y >= 0 ? -t : t; const l = 32767 / Math.hypot(x, y, z); i16[i * 14 + 6] = x * l; i16[i * 14 + 7] = y * l; i16[i * 14 + 8] = z * l; i16[i * 14 + 9] = raw[o + i] << 7; u8[i * 28 + 24] = raw[o + N + i]; } o += N * 2; const u = plane(0), v = plane(0); for (let i = 0; i < N; i++) { u16[i * 14 + 10] = u[i]; u16[i * 14 + 11] = v[i]; }
      const I = new Uint32Array(m.idx); let q = 0; for (const n of m.pack) { let h = -1; for (let i = 0; i < n; i++) { const d = (raw[o + i] | raw[o + n + i] << 8 | raw[o + 2 * n + i] << 16) << 8 >> 8, x = h + 1 - d; I[q++] = x; if (x > h) h = x; } o += n * 3; } return { ...m, id, vb: buf(id + ' v', V.byteLength, VB(), u8), ib: buf(id + ' i', I.byteLength, IB(), I) }; })(); this.models.set(id, p); const r = await p; this.models.set(id, r); return r; }
  // cars: [{ key, model, p, q, wheels: [{ y, steer, rot }], look, lights, lod }]
  set(list) { this.list = list; }
  prepare(enc, R, e) {
    const A = this.A, cam = R.cam.pos, cd = R.prevCam || cam; this.draws = []; let n = 0; const seen = new Set(); const put = (key, m, c) => { const o = n * 52, pv = this.prev.get(key) || m, L = c.lights || {}, k = c.look; for (let i = 0; i < 16; i++) { A[o + i] = m[i]; A[o + 16 + i] = pv[i]; } for (let i = 0; i < 3; i++) { A[o + 12 + i] = m[12 + i] - cam[i]; A[o + 28 + i] = pv[12 + i] - cam[i]; } A.set([...(k.col || [.5, .5, .5]), k.kind || 0, c.dirt || 0, c.wet || 0, c.snow || 0, k.flake ?? .5, L.head || 0, L.tail || 0, L.brake || 0, L.rev || 0, L.left || 0, L.right || 0, L.neon || 0, L.run ?? 1, c.sky ?? 1, c.plate || 0, pk(k.rim), pk(k.neon)], o + 32); this.prev.set(key, m.slice()); seen.add(key); return n++; };
    for (const c of this.list) { const m = c.model; if (!m || n > MAXP - 12) continue; const d = V.dist(c.p, cam), lod = c.lod ?? (d < 14 ? 0 : d < 55 ? 1 : 2), B = qmat(c.q, c.p), L = m.lods[lod]; const add = (g, i) => { if (L[g]) this.draws.push({ m, g: L[g], i, glass: g === 'glass', d, hero: c.hero, body: g === 'body' }); }; const b = put(c.key + 'b', B, c); add('body', b); add('glass', b);
      c.wheels.forEach((w, j) => { const ax = j >> 1, s = j & 1 ? 1 : -1, y = Q.axis([0, 1, 0], -w.steer), base = s > 0 ? y : Q.mul(y, Q.axis([0, 1, 0], Math.PI)), camb = Q.axis([0, 0, 1], (w.camber || 0) * -s), spin = Q.mul(base, Q.axis([1, 0, 0], -w.rot * s)), pos = V.add(c.p, Q.rot(c.q, [s * m.track[ax], w.y, m.ax[ax]])); const mk = q => qmat(Q.mul(c.q, Q.mul(camb, q)), pos); add(ax ? 'wr' : 'wf', put(c.key + 'w' + j, mk(spin), c)); if (d < 30) add(ax ? 'cr' : 'cf', put(c.key + 'c' + j, mk(base), c)); });
      if (d < 20 && L.steer) { const t = Q.mul(Q.axis([1, 0, 0], -.38), Q.axis([0, 0, 1], -(c.wheel || 0))); add('steer', put(c.key + 's', qmat(Q.mul(c.q, t), V.add(c.p, Q.rot(c.q, m.steer))), c)); }
    }
    for (const k of this.prev.keys()) if (!seen.has(k)) this.prev.delete(k); if (n) G.queue.writeBuffer(this.parts, 0, A, 0, n * 52);
  }
  run(r, f) { let last = null; for (const d of this.draws) { if (!f(d)) continue; if (last !== d.m) { r.setVertexBuffer(0, d.m.vb); r.setIndexBuffer(d.m.ib, 'uint32'); last = d.m; } r.drawIndexed(d.g.n, 1, d.g.i, d.g.v, d.i); } }
  gbuffer(r) { if (!this.p.gb.p || !this.draws) return; r.setPipeline(this.p.gb.p); r.setBindGroup(1, this.b1); this.run(r, d => !d.glass); }
  shadow(r, R, k) { if (k.i > 1 || !this.p.sh.p || !this.draws) return; r.setPipeline(this.p.sh.p); r.setBindGroup(1, this.b1); this.run(r, d => !d.glass || d.g.n > 0); }
  forward(r) { if (!this.p.coat.p || !this.p.glass.p || !this.b2 || !this.draws) return; r.setBindGroup(1, this.b1); r.setBindGroup(2, this.b2); r.setPipeline(this.p.coat.p); this.run(r, d => d.body && d.d < 60); r.setPipeline(this.p.glass.p); this.run(r, d => d.glass); }
}
