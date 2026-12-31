import { G, tex, buf, layout, group, render, compute, SB, IB, DB, UB } from '../core/gpu.js';
import { V } from '../core/math.js';
import { GB_STATIC, DEPTH } from './gbuffer.js';
import { VLAYOUT } from '../world/mesh.js';
// Grass: the ground around the car is photographed from above (height + where grass may grow); the graphics card then plants scanned tufts on it.
const TOPO = 140, TN = 1024, MAXG = 44000;
const THEAD = `#include "frame"
@group(2) @binding(0) var<uniform> LV: mat4x4f;
struct T { @builtin(position) p: vec4f, @location(0) a: f32 }
`;
const TVERGE = THEAD + `@group(1) @binding(0) var<storage, read> CO: array<vec4f>;
@vertex fn vs(@location(0) p: vec3f, @location(4) m: vec4u, @builtin(instance_index) ii: u32) -> T { return T(LV * vec4f(relOf(CO[ii].xyz) + p, 1.), 1. - f32(m.x) / 255.); }
@fragment fn fs(v: T) -> @location(0) vec4f { return vec4f(v.a, 0., 0., 1.); }`;
const TROAD = THEAD + `@group(1) @binding(0) var<storage, read> CO: array<vec4f>;
@vertex fn vs(@location(0) p: vec3f, @builtin(instance_index) ii: u32) -> T { return T(LV * vec4f(relOf(CO[ii].xyz) + p, 1.), 0.); }
@fragment fn fs(v: T) -> @location(0) vec4f { return vec4f(0., 0., 0., 1.); }`;
const PLANT = `#include "frame"
struct U0 { c: vec4f, g: vec4f, o: vec4f } // topo centre xz, top y, range; spacing, cells, radius, level; first slot, capacity, density
@group(1) @binding(0) var<uniform> U: U0;
@group(1) @binding(1) var<storage, read_write> OUT: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> AR: array<atomic<u32>>;
@group(1) @binding(3) var TD: texture_depth_2d;
@group(1) @binding(4) var TA: texture_2d<f32>;
@group(1) @binding(5) var M1: texture_2d<f32>;
@group(1) @binding(6) var M2: texture_2d<f32>;
@group(1) @binding(7) var NZ: texture_2d<f32>;
@group(1) @binding(8) var LS: sampler;
@group(1) @binding(9) var RS: sampler;
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = U.g.y; if (f32(g.x) >= n || f32(g.y) >= n) { return; } let sp = U.g.x; let base = floor(F.cam.xz / sp); let cell = base + vec2f(g.xy) - floor(n * .5); let h = hash22(cell); let h2 = hash22(cell + 31.7); let w = (cell + h) * sp; let d = w - F.cam.xz; let dl = length(d); if (dl > U.g.z) { return; }
 let uv = (w - U.c.xy) / ${TOPO.toFixed(1)} + .5; if (any(uv < vec2f(.004)) || any(uv > vec2f(.996))) { return; } let tp = vec2f(uv.x, uv.y) * ${TN.toFixed(1)}; let q = vec2i(tp); let z = textureLoad(TD, q, 0); if (z <= 0.) { return; } let y = U.c.z - (1. - z) * U.c.w; let al = textureLoad(TA, q, 0).r; let e = 5; let zx = textureLoad(TD, min(q + vec2i(e, 0), vec2i(${TN - 1})), 0); let zy = textureLoad(TD, min(q + vec2i(0, e), vec2i(${TN - 1})), 0); let ex = f32(e) * ${(TOPO / TN).toFixed(5)}; let nx = -(zx - z) * U.c.w / ex; let nz = -(zy - z) * U.c.w / ex; let sl = sqrt(nx * nx + nz * nz);
 let P = vec3f(d.x, y - F.cam.y, d.y); for (var k = 0; k < 2; k++) { let cl = F.vpNJ * vec4f(P + vec3f(0., .3, 0.), 1.); if (cl.w < -.6 || abs(cl.x) > cl.w * 1.06 + 1. || cl.y < -cl.w * 1.1 - 1.) { return; } }
 let m = textureSampleLevel(M1, LS, (w + 8192.) / 16384., 0.).rgb; let s2 = textureSampleLevel(M2, LS, (w + 8192.) / 16384., 0.).rgb; let a = textureSampleLevel(NZ, RS, w * .021, 0.).rg; let b = textureSampleLevel(NZ, RS, w * .13, 0.).rg; let fo = sat((m.r - .12) * 1.5);
 var den = mix(1.1, .62, fo) * smoothstep(.95, .45, sl) * smoothstep(.12, .62, al + (b.x - .5) * .3) * mix(.35, 1.1, smoothstep(.22, .62, a.x * .6 + b.x * .4)) * (1. - s2.g) * (1. - s2.r * .86) * (1. - s2.b * .8) * mix(.5, 1., m.g) * U.o.z; den *= 1. - F.wx.w * .7; if (h2.x > den) { return; } if (y < .9) { return; }
 let fade = smoothstep(U.g.z, U.g.z * .74, dl) * select(1., smoothstep(U.g.w, U.g.w * 1.25, dl), U.g.w > 0.); let ht = (.62 + .62 * h2.y) * mix(.75, 1.25, a.y) * mix(1., .72, fo) * mix(.5, 1., smoothstep(.2, .75, al)) * fade; if (ht < .08) { return; } let i = atomicAdd(&AR[1], 1u); if (i >= u32(U.o.y)) { atomicStore(&AR[1], u32(U.o.y)); return; }
 let k = u32(h.x * 255.) | (u32(sat(ht * .5) * 255.) << 8u) | (u32(sat(m.g * .8 + (b.y - .5) * .5 + .1) * 255.) << 16u) | (u32(step(.52, fract(h.x * 7.3 + a.x)) * 1. + step(.78, b.y) * 2.) << 24u); OUT[u32(U.o.x) + i] = vec4f(w.x, y, w.y, bitcast<f32>(k)); }`;
const DRAW = `#include "frame"
#include "gbuf"
@group(1) @binding(0) var<storage, read> GI: array<vec4f>;
@group(1) @binding(1) var LA: texture_2d_array<f32>;
@group(1) @binding(2) var LS: sampler;
@group(1) @binding(3) var M3: texture_2d<f32>;
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) uv: vec2f, @location(2) N: vec3f, @location(3) @interpolate(flat) k: vec4f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let q = GI[ii]; let k = bitcast<u32>(q.w); let yaw = f32(k & 255u) * .024639; let h = f32((k >> 8u) & 255u) / 127.5; let card = vi / 6u; let c = vi % 6u; let sx = f32(c & 1u) * 2. - 1.; let t = f32(c >> 1u) * .5; let a = yaw + f32(card) * 1.0472; let r = vec3f(cos(a), 0., sin(a)); let f = vec3f(-r.z, 0., r.x); let big = 1.; let W = .36 * mix(1., 1.25, h * .5); let H = .50 * h; let root = relOf(q.xyz); let st = F.wind.z; let g = sin(F.time.x * 1.7 + q.x * .35 + q.z * .22) * .5 + .5 + .4 * sin(F.time.x * 4.1 + q.x * 1.3); var P = root + r * sx * W * h * .8 + f * ((f32(card) - 1.) * .07 + t * t * .16 * (f32(card) - .8)) + vec3f(0., t * H - .02, 0.); let wd = F.wind.xy / max(st, .1); P += vec3f(wd.x, 0., wd.y) * t * t * H * (.10 + .022 * st * g);
 // cars press and brush the grass aside
 let cr = P - F.car.xyz; let cd = length(cr.xz); let pr = smoothstep(1.9, .9, cd) * F.car.w; P += vec3f(cr.x, 0., cr.z) / max(cd, .1) * pr * t * .22; P.y -= pr * t * H * .6; let N = normalize(vec3f(0., 1., 0.) + r * sx * .35 + f * (f32(card) - 1.) * .25); return V(F.vp * vec4f(P, 1.), P, vec2f(sx * .5 + .5, 1. - t), N, vec4f(f32(k >> 24u), f32((k >> 16u) & 255u) / 255., h, f32(k & 255u) / 255.)); }
@fragment fn fs(v: V) -> GB { let ty = i32(v.k.x); let lay = 14 + (ty & 1); let c = textureSampleBias(LA, LS, v.uv, lay, -.7); if (c.a < .34) { discard; } let y = 1. - v.uv.y; let s = F.season; let W = worldOf(v.P); let vis = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).r; let gr = luma(c.rgb); let gt = vec3f(.80, 1.16, .30) * s.x + vec3f(.66, .98, .30) * s.y + vec3f(1.45, 1.10, .42) * s.z + vec3f(1.5, 1.28, .85) * s.w; let tint = mix(vec3f(1.95, 1.55, .85), gt, v.k.y); var a = mix(c.rgb, vec3f(gr) * 1.15, .55) * tint * (.62 + .55 * y) * (.82 + .36 * v.k.w); if ((ty & 2) == 2 && y > .72 && s.x + s.y > .4) { let fl = hash12(floor(v.uv * vec2f(26., 34.)) + v.k.w * 91.); if (fl > .93) { a = mix(vec3f(.80, .76, .60), vec3f(.62, .42, .70), step(.5, v.k.w)); } } a = mix(a, vec3f(.8, .83, .88), sat(F.wx.w * 1.2 - .3) * smoothstep(.4, .9, y)); return pack(sat3(a), .28 + .72 * smoothstep(0., .75, y), normalize(v.N), .62, 1., 0., .55, .3, vis); }`;
export class Grass {
  constructor(R, st, trees) {
    this.R = R; this.st = st; this.c = null; this.td = tex('topo depth', DEPTH, [TN, TN], { rt: 1 }); this.ta = tex('topo', 'rgba8unorm', [TN, TN], { rt: 1 }); this.lv = buf('topo m', 64, UB()); this.bLV = group(R.gLV, this.lv); this.out = buf('tufts', MAXG * 2 * 16, SB()); this.rings = [{ sp: .30, n: 232, r: 34, in: 0, cap: MAXG, d: 1.15 }, { sp: .80, n: 176, r: 70, in: 27, cap: MAXG, d: 1.0 }].map((k, i) => ({ ...k, i, u: buf('grass u', 48, UB()), cnt: buf('grass n', 20, SB() | GPUBufferUsage.COPY_SRC), args: buf('grass args', 20, DB()) }));
    const lc = layout('c', 'u', 'rw', 'rw', 'dep', 'tex', 'tex', 'tex', 'tex', 's', 's'), T = R.terrain; this.plant = compute('plant grass', { code: PLANT, groups: [R.g0, lc] }); this.rings.forEach(k => k.b = group(lc, k.u, this.out, k.cnt, this.td, this.ta, T.m1, T.m2, R.noise, G.samp.lin, G.samp.rep));
    const ld = layout('vf', 'ro', 'arr', 's', 'tex'); this.dbg = group(ld, this.out, trees.la, G.samp.lin, T.m3); this.draw = render('grass', { groups: [R.g0, ld], code: DRAW, targets: GB_STATIC, depth: {} }); const ix = []; for (let c = 0; c < 3; c++) for (let s = 0; s < 2; s++) { const a = c * 6 + s * 2; ix.push(a, a + 1, a + 3, a, a + 3, a + 2); } this.ib = buf('grass i', 72, IB(), new Uint16Array(ix));
    const lt = layout('v', 'ro'), tg = ['rgba8unorm'], g = [R.g0, lt, R.gLV]; this.tb = group(lt, st.co); this.p = { side: render('topo verge', { groups: g, code: TVERGE, buffers: VLAYOUT, targets: tg, depth: {} }), road: render('topo road', { groups: g, code: TROAD, buffers: VLAYOUT, targets: tg, depth: {} }), ter: render('topo land', { groups: [R.g0, T.layout, R.gLV], code: T.shadowCode.replace('-> @builtin(position) vec4f { return', '-> @builtin(position) vec4f { return') + '\n@fragment fn fs() -> @location(0) vec4f { return vec4f(1.); }', fs: 'fs', targets: tg, depth: {} }) }; this.age = 0;
  }
  prepare(enc, R) {
    if (!this.plant.p || !this.p.ter.p || !this.p.road.p || !this.p.side.p) return; const cam = R.cam.pos, c = this.c; if (!c || Math.hypot(cam[0] - c[0], cam[2] - c[2]) > 9 || Math.abs(cam[1] - c[1]) > 25 || this.st.dirtyTopo) { this.st.dirtyTopo = false; const step = TOPO / TN * 8, cx = Math.round(cam[0] / step) * step, cz = Math.round(cam[2] / step) * step, top = cam[1] + 70, rg = 190; this.c = [cx, cam[1], cz, top, rg]; this.age = 2; }
    const [cx, , cz, top, rg] = this.c; if (this.age > 0) { this.age--; const s = 2 / TOPO, ox = cam[0] - cx, oz = cam[2] - cz, oy = cam[1] - top; /* clip x = world x, clip y = -world z, depth 1 at the top */ G.queue.writeBuffer(this.lv, 0, new Float32Array([s, 0, 0, 0, 0, 0, 1 / rg, 0, 0, -s, 0, 0, ox * s, -oz * s, 1 + oy / rg, 1]));
      const pl = R.plist2 ||= new Float32Array(1600), T = R.terrain, h = TOPO / 2, planes = [[1, 0, 0, h], [-1, 0, 0, h], [0, 0, 1, h], [0, 0, -1, h]].map(p => [p[0], p[1], p[2], p[3] + (p[0] * (cam[0] - cx) + p[2] * (cam[2] - cz))]), n = Math.min(100, T.select(cam, planes, pl, 0, 1)); T.patch2 ||= buf('patches2', 1600 * 4, SB()); G.queue.writeBuffer(T.patch2, 0, pl, 0, n * 4); T.bg2 ||= T.makeGroup(T.patch2);
      const r = enc.beginRenderPass({ label: 'topo', colorAttachments: [{ view: this.ta.v, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }], depthStencilAttachment: { view: this.td.v, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' } }); r.setBindGroup(0, R.bg0); r.setBindGroup(2, this.bLV); r.setPipeline(this.p.ter.p); r.setBindGroup(1, T.bg2); r.setIndexBuffer(T.ib, 'uint16'); r.drawIndexed(T.ni, n); r.setBindGroup(1, this.tb); for (const k of ['side', 'road']) { r.setPipeline(this.p[k].p); for (const e of this.st.cells.values()) { const m = e.parts[k]; if (!m || Math.abs(e.cx * 256 + 128 - cx) > 200 || Math.abs(e.cz * 256 + 128 - cz) > 200) continue; r.setVertexBuffer(0, m.v); r.setIndexBuffer(m.i, 'uint32'); r.drawIndexed(m.n, 1, 0, 0, e.slot); } } r.end(); }
    const q = R.q.grass ?? 1; for (const k of this.rings) { G.queue.writeBuffer(k.u, 0, new Float32Array([cx, cz, top, rg, k.sp, k.n, k.r, k.in, k.i * MAXG, k.cap, k.d * q, 0])); enc.clearBuffer(k.cnt); } const p = enc.beginComputePass({ label: 'grass', timestampWrites: R.T.w('grass') }); p.setPipeline(this.plant.p); p.setBindGroup(0, R.bg0); for (const k of this.rings) { p.setBindGroup(1, k.b); p.dispatchWorkgroups(Math.ceil(k.n / 8), Math.ceil(k.n / 8)); } p.end(); for (const k of this.rings) { if (!k.ok) { G.queue.writeBuffer(k.args, 0, new Uint32Array([36, 0, 0, 0, k.i * MAXG])); k.ok = 1; } enc.copyBufferToBuffer(k.cnt, 4, k.args, 4, 4); } this.on = true;
  }
  gbuffer(r) { if (!this.on || !this.draw.p) return; r.setPipeline(this.draw.p); r.setBindGroup(1, this.dbg); r.setIndexBuffer(this.ib, 'uint16'); for (const k of this.rings) r.drawIndexedIndirect(k.args, 0); }
}
