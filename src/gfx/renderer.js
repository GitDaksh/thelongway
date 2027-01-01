import { G, tex, buf, layout, group, render, compute, Timers, UB, SB, pipelinesReady } from '../core/gpu.js';
import { M, V, clamp, lerp, smooth, rng } from '../core/math.js';
import { Frame as F } from './frame.js';
import './light.js';
import { GB_FORMATS, DEPTH } from './gbuffer.js';
import { Sky } from './sky.js';
import * as P from './passes.js';
import { mipmaps } from './textures.js';
export const MAXL = 256, CLX = 16, CLY = 9, CLZ = 24, CSTR = 25;
const HALTON = (() => { const h = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = i / b | 0; } return r; }; return Array.from({ length: 32 }, (_, i) => [h(i + 1, 2) - .5, h(i + 1, 3) - .5]); })();
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas; this.T = new Timers(); this.frame = 0; this.things = []; this.q = { scale: +(new URLSearchParams(location.search).get('scale') || .5), out: 1, shadow: 2048, ao: 1, fog: 1, ssr: 1, blur: 1 };
    this.off = new Set(); this.cam = { pos: [0, 100, 0], fwd: [0, 0, -1], up: [0, 1, 0], fov: 60 * Math.PI / 180, near: .08 }; this.prev = null; this.lampList = [];
    this.env = { sun: [0, 1, 0], sunE: [1, 1, 1], exposure: .2 };
    this.g0 = layout('vfc', 'u'); this.gLV = layout('v', 'u'); this.fb = buf('frame', F.size, UB()); this.bg0 = group(this.g0, this.fb);
    this.sky = new Sky(this.g0, this.bg0); this.noise = this.makeNoise();
    const S = this.q.shadow; this.sm = tex('shadows', DEPTH, [S, S, 4], { rt: 1, view: { dimension: '2d-array' } }); this.smv = [0, 1, 2, 3].map(i => this.sm.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 }));
    this.cas = [15, 52, 180, 640].map((r, i) => ({ r, i, ub: buf('cascade' + i, 64, UB()), every: [1, 2, 3, 8][i], M: null })); this.cas.forEach(c => c.bg = group(this.gLV, c.ub));
    this.ridge = tex('ridge', 'r16float', [1024, 1024], { rt: 1 }); this.lp = buf('lamps', MAXL * 64, SB()); this.li = buf('clusters', CLX * CLY * CLZ * CSTR * 4, SB()); this.lpA = new Float32Array(MAXL * 16); this.liA = new Uint32Array(CLX * CLY * CLZ * CSTR);
    this.ex = buf('exposure', 16, SB() | GPUBufferUsage.COPY_SRC); this.exU = buf('exu', 16, UB()); this.postU = buf('postu', 96, UB());
    this.black = tex('black', 'rgba8unorm', [1, 1]); G.queue.writeTexture({ texture: this.black }, new Uint8Array(4), {}, [1, 1]);
    const fs = (n, code, targets, l, x = {}) => render(n, { groups: [this.g0, l], code, targets, ...x }); const L = this.L = {
      hz: layout('f', 'dep'), ao: layout('f', 'nof', 'tex'), aob: layout('f', 'nof'), ridge: layout('f', 'uint'),
      light: layout('f', 'tex', 'tex', 'tex', 'dep', 'nof', 'deparr', 'tex', 'cube', 'tex', 'tex', '3d', '3d', 'tex', 'tex', 'ro', 'ro', 'ro', 's', 'cmp', 'sn', 's'),
      fog: layout('c', 'st3:rgba16float', '3d', 'deparr', 'tex', '3d', 'ro', 'ro', 'ro', 's', 'cmp', 'sn', 's', 'uint'), fogi: layout('c', 'st3:rgba16float', '3d'),
      prep: layout('f', 'tex', 'dep', 'nof'), ssr: layout('f', 'nof', 'tex', 'tex', 'tex', 'dep', 's'), taa: layout('f', 'tex', 'tex', 'nof', 'tex', 's', 'tex', 'tex'), down: layout('f', 'tex', 's', 'u'), ex: layout('c', 'nof', 'rw', 'u'), post: layout('f', 'tex', 'tex', 'nof', 'tex', 'ro', 's', 'tex', 's', 'u'),
    };
    this.p = { hz: fs('half depth', P.HALFZ, ['r32float'], L.hz), ao: fs('gtao', P.GTAO, ['rg16float'], L.ao), aob: fs('ao blur', P.AOBLUR, ['rg16float'], L.aob), ridge: fs('ridge shadow', P.RIDGE, ['r16float'], L.ridge), light: fs('light', P.LIGHT, [G.hdr], L.light),
      fog: compute('fog', { code: P.FOG, groups: [this.g0, L.fog] }), fogi: compute('fog sum', { code: P.FOGI, groups: [this.g0, L.fogi] }), ssr: fs('reflections', P.SSR, ['rgba16float'], L.ssr), prep: fs('prep', P.PREP, ['rg16float', 'rgb10a2unorm', 'rgb10a2unorm'], L.prep), taa: fs('upscale', P.TAA, ['rgb10a2unorm'], L.taa),
      down: render('bloom down', { code: P.DOWN, groups: [this.g0, L.down], targets: [G.hdr] }), up: render('bloom up', { code: P.DOWN, fs: 'up', groups: [this.g0, L.down], targets: [{ format: G.hdr, blend: { color: { srcFactor: 'one', dstFactor: 'src-alpha', operation: 'add' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }] }),
      ex: compute('exposure', { code: P.EXPO, groups: [L.ex] }), post: fs('film', P.POST, [G.format], L.post) };
    this.grade = { lift: [0, 0, 0], gamma: [.86, .86, .86], gain: [1, 1, 1], sat: 1.28, con: 1.10, vig: .5, grain: .02, blur: 1, ca: .0011, drops: 0, fade: 1, bloom: .06, key: .19, emin: .004, emax: 30, espeed: .05 };
    this.blitL = layout('f', 'tex', 's'); this.blit = render('resize', { groups: [this.blitL], targets: ['rgb10a2unorm'], code: P.FSV + '@group(0) @binding(0) var T: texture_2d<f32>; @group(0) @binding(1) var S: sampler; @fragment fn fs(v: FS) -> @location(0) vec4f { return textureSampleLevel(T, S, v.uv, 0.); }' });
    this.resize(true);
  }
  makeNoise() {
    // r, g: two soft tileable noises; b, a: fine random values
    const n = G.soft ? 256 : 512, d = new Uint8Array(n * n * 4), R = rng(5), layer = seed => { const out = new Float32Array(n * n); let amp = 1, tot = 0; for (let f = 4; f <= n / 4; f *= 2) { const g = new Float32Array(f * f), q = rng(seed * 31 + f); for (let i = 0; i < f * f; i++) g[i] = q(); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / n * f, v = y / n * f, i = u | 0, j = v | 0, a = u - i, b = v - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b), i1 = (i + 1) % f, j1 = (j + 1) % f; out[y * n + x] += amp * lerp(lerp(g[j * f + i], g[j * f + i1], s), lerp(g[j1 * f + i], g[j1 * f + i1], s), t); } tot += amp; amp *= .55; } let lo = 9, hi = -9; for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); } return out.map(v => (v - lo) / (hi - lo)); };
    const a = layer(1), b = layer(2); for (let i = 0; i < n * n; i++) { d[i * 4] = a[i] * 255; d[i * 4 + 1] = b[i] * 255; d[i * 4 + 2] = R() * 255; d[i * 4 + 3] = R() * 255; }
    const t = tex('noise', 'rgba8unorm', [n, n], { rt: 1, mips: true }); G.queue.writeTexture({ texture: t }, d, { bytesPerRow: n * 4 }, [n, n]); this.noiseMips = () => { const e = G.device.createCommandEncoder(), j = mipmaps(e, t, [0], Math.log2(n) + 1, 'rgba8unorm'); return pipelinesReady().then(() => { j(); G.queue.submit([e.finish()]); }); }; return t;
  }
  resize(force) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.q.out, cw = this.canvas.clientWidth || innerWidth, ch = this.canvas.clientHeight || innerHeight, W = Math.max(64, Math.round(cw * dpr)), H = Math.max(64, Math.round(ch * dpr)), w = Math.max(64, Math.round(W * this.q.scale / 2) * 2), h = Math.max(64, Math.round(H * this.q.scale / 2) * 2);
    if (!force && W === this.W && H === this.H && w === this.w && h === this.h) return; const outCh = W !== this.W || H !== this.H; Object.assign(this, { W, H, w, h }); this.ssrDirty = 1; if (outCh) { this.canvas.width = W; this.canvas.height = H; }
    for (const k of ['ra', 'rn', 'rm', 'rv', 'dep', 'hz', 'ao', 'aob', 'hdr', 'rx', 'ssr', 'pv', 'plo', 'phi']) this[k] && this[k].destroy();
    const t = (n, f, s, o) => tex(n, f, s, { rt: 1, ...o }); this.ra = t('g albedo', GB_FORMATS[0], [w, h]); this.rn = t('g normal', GB_FORMATS[1], [w, h]); this.rm = t('g material', GB_FORMATS[2], [w, h]); this.rv = t('g motion', GB_FORMATS[3], [w, h]); this.dep = t('depth', DEPTH, [w, h], { src: 1 });
    this.hz = t('half z', 'r32float', [w >> 1, h >> 1]); this.ao = t('ao', 'rg16float', [w >> 1, h >> 1]); this.aob = t('ao b', 'rg16float', [w >> 1, h >> 1]); this.hdr = t('light', G.hdr, [w, h], { src: 1 }); this.rx = t('reactive', 'r8unorm', [w, h]); this.pv = t('motion', 'rg16float', [w, h]); this.plo = t('box lo', 'rgb10a2unorm', [w, h]); this.phi = t('box hi', 'rgb10a2unorm', [w, h]); this.ssr = t('ssr', 'rgba16float', [w >> 1, h >> 1]); 
    if (outCh || force) { const old = !force && this.hist && this.blit && this.blit.p ? this.hist : null; if (!old && this.hist) this.hist.forEach(x => x.destroy()); this.bloom && this.bloom.forEach(x => x.destroy()); this.hist = [0, 1].map(i => t('history' + i, 'rgb10a2unorm', [W, H], { src: 1 })); this.bloom = []; let a = W >> 2, b = H >> 2; for (let i = 0; i < 6 && b > 3; i++) { this.bloom.push(t('bloom' + i, G.hdr, [a, b])); a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); } if (old) { const e = G.device.createCommandEncoder(); this.hist.forEach((x, i) => { const r = e.beginRenderPass({ colorAttachments: [{ view: x.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }); r.setPipeline(this.blit.p); r.setBindGroup(0, group(this.blitL, old[i], G.samp.lin)); r.draw(3); r.end(); }); G.queue.submit([e.finish()]); old.forEach(x => x.destroy()); } else this.reset = true; }
    if (!this.fogA) { const fz = G.soft ? [80, 45, 48] : [160, 90, 64]; this.fogA = [0, 1].map(i => tex('fog' + i, 'rgba16float', fz, { st: 1, dim: '3d' })); this.fogI = tex('fog sum', 'rgba16float', fz, { st: 1, dim: '3d' }); this.fz = fz; }
    this.bind();
  }
  bind() {
    if (!this.terrain || !this.terrain.ht) return; const L = this.L, S = G.samp, b = this.b = {}; b.hz = group(L.hz, this.dep); b.ao = group(L.ao, this.hz, this.rn); b.aob = group(L.aob, this.ao); b.ridge = group(L.ridge, this.terrain.ht);
    b.light = group(L.light, this.ra, this.rn, this.rm, this.dep, this.aob, this.sm, this.ridge, this.sky.env, this.sky.view, this.sky.dome, this.sky.ap, this.fogI, this.ssr, this.noise, this.sky.sh, this.lp, this.li, S.lin, S.cmp, S.near, S.rep);
    b.fog = [0, 1].map(i => group(L.fog, this.fogA[i], this.fogA[1 - i], this.sm, this.ridge, this.sky.noise, this.sky.sh, this.lp, this.li, S.lin, S.cmp, S.near, S.rep, this.terrain.ht)); b.fogi = [0, 1].map(i => group(L.fogi, this.fogI, this.fogA[i]));
    b.taa = [0, 1].map(i => group(L.taa, this.hdr, this.hist[1 - i], this.pv, this.plo, S.lin, this.rx, this.phi)); b.prep = group(L.prep, this.hdr, this.dep, this.rv); b.ssr = [0, 1].map(i => group(L.ssr, this.hz, this.rn, this.hist[1 - i], this.bloom[0], this.dep, S.lin)); this.bu = this.bloom.map((t, i) => buf('bu', 16, UB(), new Float32Array([i === 0 ? 1 : 0, 0, 0, 0]))); this.buU = this.bloom.map((t, i) => buf('buu', 16, UB(), new Float32Array([0, 1.1 / t.width, 1.1 / t.height, .58])));
    b.down = [0, 1].map(k => this.bloom.map((t, i) => group(L.down, i ? this.bloom[i - 1] : this.hist[k], S.lin, this.bu[i]))); b.up = this.bloom.map((t, i) => group(L.down, t, S.lin, this.buU[i])); b.ex = group(L.ex, this.bloom[Math.min(4, this.bloom.length - 1)], this.ex, this.exU);
    b.post = [0, 1].map(i => group(L.post, this.hist[i], this.bloom[0], this.pv, this.black, this.ex, S.lin, this.noise, S.rep, this.postU)); for (const t of this.things) t.bind && t.bind(this);
  }
  setCamera(c) { Object.assign(this.cam, c); }
  // n = how many pictures are already in the average; 0 switches back to normal drawing
  accum(n) { this.acN = n; if (!n && this.act && !this.acKeep) { this.act.destroy(); this.act = null; this.acW = 0; } if (n) this.reset = true; }
  accumulate(enc, h) {
    if (!this.acp) { const l = this.acl = layout('f', 'nof'); this.acp = render('average', { groups: [l], targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } } }], code: P.FSV + '@group(0) @binding(0) var T: texture_2d<f32>; @fragment fn fs(v: FS) -> @location(0) vec4f { return vec4f(textureLoad(T, vec2i(v.p.xy), 0).rgb, 1.); }' }); }
    if (!this.acp.p) return false; if (!this.act || this.acW !== this.W || this.acH !== this.H) { this.act && this.act.destroy(); this.act = tex('average', 'rgba16float', [this.W, this.H], { rt: 1 }); this.acW = this.W; this.acH = this.H; this.acN = 1; this.acb = null; } if (!this.acb || this.acb.t !== this.hist[0]) { const S = G.samp; this.acb = { t: this.hist[0], in: [0, 1].map(i => group(this.acl, this.hist[i])), post: group(this.L.post, this.act, this.bloom[0], this.pv, this.black, this.ex, S.lin, this.noise, S.rep, this.postU) }; this.acN = Math.max(1, this.acN); this.first = 1; }
    const k = this.first ? 1 : 1 / this.acN, r = enc.beginRenderPass({ colorAttachments: [{ view: this.act.v, loadOp: this.first ? 'clear' : 'load', storeOp: 'store' }] }); if (this.acN === 1) this.first = 1; r.setPipeline(this.acp.p); r.setBlendConstant([this.acN === 1 ? 1 : k, this.acN === 1 ? 1 : k, this.acN === 1 ? 1 : k, 1]); r.setBindGroup(0, this.acb.in[h]); r.draw(3); r.end(); this.first = 0; return true;
  }
  // Fill the frame constants. e = everything about sky, light and weather (see world/weather.js)
  constants(e, dt) {
    const c = this.cam, asp = this.W / this.H, back = V.mul(V.norm(c.fwd), -1), R = V.norm(V.cross(c.up, back)), Up = V.cross(back, R), view = M.view(R, Up, back), proj = M.persp(c.fov, asp, c.near), vpNJ = M.mul(proj, view);
    const n = 8 * Math.ceil((this.W / this.w) ** 2), j = this.noJit ? [0, 0] : HALTON[this.frame % Math.min(32, n)], jx = j[0] * 2 / this.w, jy = -j[1] * 2 / this.h, vp = vpNJ.slice(); for (let i = 0; i < 4; i++) { vp[i * 4] += jx * vp[i * 4 + 3]; vp[i * 4 + 1] += jy * vp[i * 4 + 3]; }
    const pv = this.prev && !this.reset ? this.prev : { vp: vpNJ, pos: c.pos }, d = V.sub(c.pos, pv.pos), T = M.id(); T[12] = d[0]; T[13] = d[1]; T[14] = d[2]; const hi = c.pos.map(x => Math.round(x * 16) / 16);
    this.right = R; this.upv = Up; this.back = back; this.vpNJ = vpNJ; this.view = view;
    F.set('vp', vp); F.set('vpNJ', vpNJ); F.set('pvp', M.mul(pv.vp, T)); F.set('ivp', M.inv(vp)); F.set('ivpNJ', M.inv(vpNJ)); F.set('view', view); F.set('cam', [...c.pos, c.near]); F.set('camHi', [...hi, 0]); F.set('camLo', [...V.sub(c.pos, hi), 0]); F.set('camD', [...d, 0]);
    F.set('res', [this.w, this.h, 1 / this.w, 1 / this.h]); F.set('out', [this.W, this.H, 1 / this.W, 1 / this.H]); F.set('jit', [j[0], j[1], 0, 0]);
    F.set('time', [e.t % 3600, dt, this.frame % 1024, e.exposure]); for (const k of ['sun', 'sunE', 'moon', 'moonE', 'key', 'keyC', 'wind', 'wx', 'wx2', 'air', 'fogA', 'fogB', 'fogC', 'cloud', 'season', 'car', 'carF', 'dash']) if (e[k]) F.set(k, e[k]);
    const th = Math.tan(c.fov / 2); F.set('misc', [th, e.sunUp ? 1 : 0, th * asp, Math.max(.40, Math.min(1, this.w / this.W * 1.12))]); F.set('clus', [CLX, CLY, CLZ, CLZ / Math.log2(400)]); F.set('dbg', [...(this.storm || [0, 0, 0]), this.reset ? 1 : 0]); this.prev = { vp: vpNJ, pos: [...c.pos] };
    // view frustum, camera-relative planes
    const m = vpNJ, pl = (a, s) => { const p = [m[3] + s * m[a], m[7] + s * m[4 + a], m[11] + s * m[8 + a], m[15] + s * m[12 + a]], l = Math.hypot(p[0], p[1], p[2]); return p.map(x => x / l); }; this.planes = [pl(0, 1), pl(0, -1), pl(1, 1), pl(1, -1)];
    // light slices, snapped to their own pixels
    const L = V.norm(e.key.slice(0, 3)), Lr = V.norm(V.cross(Math.abs(L[1]) > .95 ? [1, 0, 0] : [0, 1, 0], L)), Lu = V.cross(L, Lr), S = this.q.shadow;
    for (const k of this.cas) {
      k.due = !k.M || this.reset || (this.frame + k.i) % k.every === 0 || V.dot(k.L, L) < .99995; if (k.due) { const f = V.mul(c.fwd, k.i === 0 ? k.r * .35 : k.r * .62), ctr = V.add(c.pos, [f[0], f[1] * .5, f[2]]), px = 2 * k.r / S, u = Math.round(V.dot(ctr, Lr) / px) * px, v = Math.round(V.dot(ctr, Lu) / px) * px, w = V.dot(ctr, L), zf = Math.max(60, k.r * 1.6), zn = k.i === 3 ? 900 : k.i === 2 ? 500 : 220; Object.assign(k, { L, Lr, Lu, u, v, w, zn, zf, M: 1, px }); }
      const q = c.pos, ax = (A, s, o) => [A[0] * s, A[1] * s, A[2] * s, (V.dot(A, q) - o) * s], x = ax(k.Lr, .5 / k.r, k.u), y = ax(k.Lu, -.5 / k.r, k.v), rg = k.zn + k.zf, z = ax(k.L, 1 / rg, k.w - k.zf);
      const sm = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, x[3] + .5, y[3] + .5, z[3], 1]); F.set('sh', sm, k.i * 16); F.set('shP', [k.r * 2, k.px, 1 / S, rg], k.i * 4);
      if (k.due) { const a = new Float32Array([2 * x[0], -2 * y[0], z[0], 0, 2 * x[1], -2 * y[1], z[1], 0, 2 * x[2], -2 * y[2], z[2], 0, 2 * x[3], -2 * y[3], z[3], 1]); G.queue.writeBuffer(k.ub, 0, a); k.mat = a;
        const p2 = (r, s) => { const v = [s * a[r], s * a[4 + r], s * a[8 + r], 1 + s * a[12 + r]], l = Math.hypot(v[0], v[1], v[2]); return v.map(t => t / l); }; k.planes = [p2(0, 1), p2(0, -1), p2(1, 1), p2(1, -1)]; }
    }
    { const o = new Float32Array(64); (this.occ || []).slice(0, 8).forEach((k, i) => o.set([k.p[0] - c.pos[0], k.p[1] - c.pos[1], k.p[2] - c.pos[2], k.yaw, k.hw, k.hl, 0, k.a], i * 8)); F.set('occ', o); }
    this.lamps(); G.queue.writeBuffer(this.fb, 0, F.data);
    const g = this.grade; G.queue.writeBuffer(this.postU, 0, new Float32Array([...g.lift, 0, ...g.gamma.map(x => 1 / x), 0, ...g.gain, 0, g.sat, g.con, g.vig, g.grain, g.blur * this.q.blur * (dt > 0 ? clamp(.55 / 60 / dt, .15, 1) : 0), g.ca, g.drops, g.fade, g.bloom, 0, 0, 0]));
    G.queue.writeBuffer(this.exU, 0, new Float32Array([this.reset ? 1 : 1 - Math.exp(-dt / g.espeed / 12), g.key, g.emin, g.emax]));
  }
  // sort lamps into view boxes on the CPU; a few hundred lamps cost well under a millisecond
  lamps() {
    const L = this.lampList, A = this.lpA, I = this.liA, c = this.cam, N = CLX * CLY * CLZ; I.fill(0); if (!L.length) { G.queue.writeBuffer(this.li, 0, I); return; }
    for (const l of L) { const d = V.sub(l.p, c.pos); l.z = -V.dot(d, this.back); l.d2 = V.dot(d, d); } let list = L.filter(l => l.z > -l.r && l.z - l.r < 400); if (list.length > MAXL) list = list.sort((a, b) => a.d2 / a.r - b.d2 / b.r).slice(0, MAXL);
    const th = Math.tan(c.fov / 2), asp = this.W / this.H, sl = z => clamp(Math.log2(Math.max(z, 1)) * CLZ / Math.log2(400), 0, CLZ - 1) | 0;
    list.forEach((l, i) => { const o = i * 16, d = V.sub(l.p, c.pos); A.set([d[0], d[1], d[2], l.r, l.c[0], l.c[1], l.c[2], l.kind || 0, ...(l.dir || [0, -1, 0]), l.cos ?? -1, l.soft || 8, 0, 0, 0], o);
      const x = V.dot(d, this.right), y = V.dot(d, this.upv), z = l.z, r = l.r, z0 = sl(z - r), z1 = sl(z + r); for (let k = z0; k <= z1; k++) { const zz = k === 0 ? .05 : 2 ** (k * Math.log2(400) / CLZ), zf = 2 ** ((k + 1) * Math.log2(400) / CLZ), zn = Math.max(zz, Math.min(zf, Math.max(z - r, .05))); const ext = (p, t) => { const a = (p - r) / t, b = (p + r) / t; return [Math.min(a / zn, a / zf), Math.max(b / zn, b / zf)]; }, [xa, xb] = ext(x, th * asp), [ya, yb] = ext(y, th); if (xa > 1 || xb < -1 || ya > 1 || yb < -1) continue; const X0 = clamp((xa * .5 + .5) * CLX, 0, CLX - 1) | 0, X1 = clamp((xb * .5 + .5) * CLX, 0, CLX - 1) | 0, Y0 = clamp((.5 - yb * .5) * CLY, 0, CLY - 1) | 0, Y1 = clamp((.5 - ya * .5) * CLY, 0, CLY - 1) | 0; for (let yy = Y0; yy <= Y1; yy++) for (let xx = X0; xx <= X1; xx++) { const q = ((k * CLY + yy) * CLX + xx) * CSTR, n = I[q]; if (n < CSTR - 1) { I[q + 1 + n] = i; I[q] = n + 1; } } } });
    G.queue.writeBuffer(this.lp, 0, A, 0, list.length * 16); G.queue.writeBuffer(this.li, 0, I); this.lampN = list.length;
  }
  draw(e, dt) {
    const off = this.off; this.resize(); this.T.active = this.frame % 4 === 0; this.T.begin(); this.constants(e, dt); const D = G.device, T = this.T, full = this.reset || e.jump, ter = this.terrain;
    // ground patches: one list for the eye, one per light slice
    const pl = this.plist ||= new Float32Array(4096); let n = ter.select(this.cam.pos, this.planes, pl, 0), o = n; const cs = this.cas.filter(k => k.due); for (const k of cs) { k.t0 = o; k.tn = ter.select(this.cam.pos, k.planes, pl, o, k.i === 3 ? .4 : .7); o += k.tn; } G.queue.writeBuffer(ter.patch, 0, pl, 0, o * 4);
    let enc = D.createCommandEncoder(); for (const t of this.things) t.prepare && !off.has('p:' + t.nm) && t.prepare(enc, this, e, dt); this.sky.gc = e.groundCol || this.sky.gc; this.sky.airKey = e.air[0].toFixed(2); off.has('sky') || this.sky.run(enc, T, full);
    const pass = (name, views, bg, pipe, o = {}) => { if (off.has(name)) return; const r = enc.beginRenderPass({ label: name, colorAttachments: views.map(v => ({ view: v.v || v, loadOp: o.load || 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })), timestampWrites: T.w(name) }); r.setPipeline(pipe.p); r.setBindGroup(0, this.bg0); r.setBindGroup(1, bg); if (o.sc) r.setScissorRect(...o.sc); r.draw(3); r.end(); };
    { const K = 32, i = this.frame % K; pass('ridge', [this.ridge], this.b.ridge, this.p.ridge, full ? {} : { load: 'load', sc: [0, i * (1024 / K), 1024, 1024 / K] }); }
    for (const k of cs) { if (off.has('shadow') || off.has('shadow' + k.i)) continue; const r = enc.beginRenderPass({ label: 'shadow' + k.i, colorAttachments: [], depthStencilAttachment: { view: this.smv[k.i], depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' }, timestampWrites: T.w('shadow') }); r.setBindGroup(0, this.bg0); r.setBindGroup(2, k.bg); off.has('s:land') || ter.draw(r, k.t0, k.tn, ter.shp); for (const t of this.things) t.shadow && !off.has('s:' + t.nm) && t.shadow(r, this, k); r.end(); }
    if (!off.has('scene')) { const r = enc.beginRenderPass({ label: 'gbuffer', colorAttachments: [this.ra, this.rn, this.rm, this.rv].map((t, i) => ({ view: t.v, loadOp: 'clear', storeOp: 'store', clearValue: i === 3 ? [30000, 30000, 0, 0] : [0, 0, 0, 0] })), depthStencilAttachment: { view: this.dep.v, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' }, timestampWrites: T.w('scene') }); r.setBindGroup(0, this.bg0); for (const t of this.things) t.gbuffer && !off.has(t.nm) && t.gbuffer(r, this); off.has('land') || ter.draw(r, 0, n, ter.pipe); r.end(); }
    pass('ao', [this.hz], this.b.hz, this.p.hz); pass('ao', [this.ao], this.b.ao, this.p.ao); pass('ao', [this.aob], this.b.aob, this.p.aob);
    if (!off.has('fog')) { const c = enc.beginComputePass({ label: 'fog', timestampWrites: T.w('fog') }), i = this.frame & 1; c.setPipeline(this.p.fog.p); c.setBindGroup(0, this.bg0); c.setBindGroup(1, this.b.fog[i]); c.dispatchWorkgroups(Math.ceil(this.fz[0] / 8), Math.ceil(this.fz[1] / 8), this.fz[2]); c.setPipeline(this.p.fogi.p); c.setBindGroup(1, this.b.fogi[i]); c.dispatchWorkgroups(Math.ceil(this.fz[0] / 8), Math.ceil(this.fz[1] / 8)); c.end(); }
    for (const t of this.things) t.beforeLight && t.beforeLight(enc, this, e);
    { const want = (e.wx[0] > .02 || this.mirrors) && this.q.ssr && !this.reset && this.p.ssr.p; if (want) { pass('mirrors', [this.ssr], this.b.ssr[this.frame & 1], this.p.ssr); this.ssrDirty = 1; } else if (this.ssrDirty !== 0) { enc.beginRenderPass({ colorAttachments: [{ view: this.ssr.v, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }).end(); this.ssrDirty = 0; } }
    pass('light', [this.hdr], this.b.light, this.p.light);
    for (const t of this.things) t.afterLight && t.afterLight(enc, this, e);
    if (!off.has('forward')) { const r = enc.beginRenderPass({ label: 'forward', colorAttachments: [{ view: this.hdr.v, loadOp: 'load', storeOp: 'store' }, { view: this.rx.v, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }], depthStencilAttachment: { view: this.dep.v, depthReadOnly: true }, timestampWrites: T.w('forward') }); r.setBindGroup(0, this.bg0); for (const t of this.things) t.forward && !off.has('f:' + t.nm) && t.forward(r, this); r.end(); }
    const h = this.frame & 1; this.cur = h; pass('prep', [this.pv, this.plo, this.phi], this.b.prep, this.p.prep); pass('upscale', [this.hist[h]], this.b.taa[h], this.p.taa);
    if (!off.has('bloom')) this.bloom.forEach((t, i) => { const r = enc.beginRenderPass({ colorAttachments: [{ view: t.v, loadOp: 'clear', storeOp: 'store' }], timestampWrites: T.w('bloom') }); r.setPipeline(this.p.down.p); r.setBindGroup(0, this.bg0); r.setBindGroup(1, this.b.down[h][i]); r.draw(3); r.end(); });
    { const c = enc.beginComputePass(); c.setPipeline(this.p.ex.p); c.setBindGroup(0, this.b.ex); c.dispatchWorkgroups(1); c.end(); }
    if (!off.has('bloom')) for (let i = this.bloom.length - 2; i >= 0; i--) { const r = enc.beginRenderPass({ colorAttachments: [{ view: this.bloom[i].v, loadOp: 'load', storeOp: 'store' }], timestampWrites: T.w('bloom') }); r.setPipeline(this.p.up.p); r.setBindGroup(0, this.bg0); r.setBindGroup(1, this.b.up[i + 1]); r.draw(3); r.end(); }
    const avg = this.acN > 0 && this.accumulate(enc, h), target = this.capture || G.ctx.getCurrentTexture(); pass('film', [target.createView()], avg ? this.acb.post : this.b.post[h], this.p.post); T.end(enc); G.queue.submit([enc.finish()]); T.after && T.after(); this.frame++; this.reset = false; return target;
  }
  // read the finished picture back (photo mode, tests)
  async shot(avg) {
    const t = G.device.createTexture({ size: [this.W, this.H], format: G.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }), W = this.W, H = this.H, row = Math.ceil(W * 4 / 256) * 256, b = G.device.createBuffer({ size: row * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), h = (this.frame + 1) & 1, enc = G.device.createCommandEncoder();
    const r = enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store' }] }); r.setPipeline(this.p.post.p); r.setBindGroup(0, this.bg0); r.setBindGroup(1, avg && this.act && this.acb ? this.acb.post : this.b.post[h]); r.draw(3); r.end(); enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [W, H]); G.queue.submit([enc.finish()]); await b.mapAsync(GPUMapMode.READ);
    const s = new Uint8Array(b.getMappedRange()), im = new ImageData(W, H), sw = G.format.startsWith('bgra'); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * row + x * 4, k = (y * W + x) * 4; im.data[k] = s[i + (sw ? 2 : 0)]; im.data[k + 1] = s[i + 1]; im.data[k + 2] = s[i + (sw ? 0 : 2)]; im.data[k + 3] = 255; } b.unmap(); t.destroy(); b.destroy();
    const c = new OffscreenCanvas(W, H); c.getContext('2d').putImageData(im, 0, 0); return c;
  }
}
