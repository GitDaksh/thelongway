// Thin layer over WebGPU: device, memory accounting, layouts, pipelines, shader includes, timers.
export const G = { device: null, queue: null, features: new Set(), limits: null, mem: 0, errors: [], pipelines: 0 };
const SRC = {};
export const wgsl = (name, src) => { SRC[name] = src; };
export function expand(src, seen = new Set()) {
  return src.replace(/^[ \t]*#include "([^"]+)"[ \t]*$/gm, (_, n) => { if (seen.has(n)) return ''; seen.add(n); if (!SRC[n]) throw new Error('No shader part ' + n); return expand(SRC[n], seen); });
}
export async function initGPU(canvas, onLost) {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }) || await navigator.gpu.requestAdapter();
  if (!adapter) return null;
  const want = ['shader-f16', 'timestamp-query', 'float32-filterable', 'rg11b10ufloat-renderable', 'texture-compression-bc', 'texture-compression-astc', 'indirect-first-instance', 'bgra8unorm-storage'].filter(f => adapter.features.has(f));
  const L = adapter.limits, lim = {};
  for (const [k, v] of [['maxSampledTexturesPerShaderStage', 48], ['maxStorageBuffersPerShaderStage', 10], ['maxStorageTexturesPerShaderStage', 8], ['maxBufferSize', 1 << 30], ['maxStorageBufferBindingSize', 1 << 29], ['maxColorAttachmentBytesPerSample', 64], ['maxTextureArrayLayers', 2048]]) if (L[k]) lim[k] = Math.min(L[k], v);
  const device = await adapter.requestDevice({ requiredFeatures: want, requiredLimits: lim });
  Object.assign(G, { adapter, device, queue: device.queue, features: new Set(want), limits: device.limits, info: adapter.info || {}, soft: !!(adapter.info && /swiftshader|lavapipe|llvmpipe/i.test((adapter.info.architecture || '') + (adapter.info.description || ''))) });
  device.lost.then(i => { G.lost = i; if (i.reason !== 'destroyed') onLost && onLost(i); });
  device.addEventListener('uncapturederror', e => { G.errors.push(e.error.message); if (G.errors.length < 12 && !/parsing WGSL|due to a previous error/.test(e.error.message)) console.error('GPU: ' + e.error.message.slice(0, 700)); });
  G.hdr = G.features.has('rg11b10ufloat-renderable') ? 'rg11b10ufloat' : 'rgba16float';
  G.format = navigator.gpu.getPreferredCanvasFormat();
  if (canvas) { G.ctx = canvas.getContext('webgpu'); G.ctx.configure({ device, format: G.format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }); }
  G.samp = {
    lin: device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' }),
    rep: device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' }),
    ani: device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', maxAnisotropy: 8 }),
    near: device.createSampler({}), cmp: device.createSampler({ magFilter: 'linear', minFilter: 'linear', compare: 'greater-equal' }),
  };
  return G;
}
const BPP = { rgba8unorm: 4, 'rgba8unorm-srgb': 4, bgra8unorm: 4, rgb10a2unorm: 4, rg11b10ufloat: 4, rgba16float: 8, rg16float: 4, r16float: 2, r8unorm: 1, rg8unorm: 2, rg8snorm: 2, r32float: 4, depth32float: 4, depth24plus: 4, r16uint: 2, 'bc7-rgba-unorm': 1, 'bc7-rgba-unorm-srgb': 1, 'bc1-rgba-unorm-srgb': .5, 'bc5-rg-unorm': 1, 'bc4-r-unorm': .5, r8uint: 1, rgba32float: 16, r8snorm: 1, rgba8snorm: 4, rg32float: 8 };
const U = () => GPUTextureUsage;
export function tex(label, format, size, o = {}) {
  const [w, h = 1, d = 1] = size, mips = o.mips === true ? 1 + Math.floor(Math.log2(Math.max(w, h))) : o.mips || 1;
  let usage = U().TEXTURE_BINDING | U().COPY_DST | (o.usage || 0);
  if (o.rt) usage |= U().RENDER_ATTACHMENT; if (o.st) usage |= U().STORAGE_BINDING; if (o.src) usage |= U().COPY_SRC;
  const t = G.device.createTexture({ label, format, size: [w, h, d], usage, mipLevelCount: mips, dimension: o.dim || '2d', viewFormats: o.viewFormats || [] });
  t.bytes = w * h * d * (BPP[format] || 4) * (mips > 1 ? 1.333 : 1); G.mem += t.bytes; const kill = t.destroy.bind(t); t.destroy = () => { if (!t.dead) { t.dead = 1; G.mem -= t.bytes; } kill(); };
  t.v = t.createView(o.view || {}); return t;
}
export function buf(label, size, usage, data) {
  const n = Math.max(16, Math.ceil(size / 4) * 4), b = G.device.createBuffer({ label, size: n, usage: usage | GPUBufferUsage.COPY_DST });
  G.mem += n; const kill = b.destroy.bind(b); b.destroy = () => { if (!b.dead) { b.dead = 1; G.mem -= n; } kill(); };
  if (data) G.queue.writeBuffer(b, 0, data.buffer || data, data.byteOffset || 0, data.byteLength); return b;
}
export const UB = () => GPUBufferUsage.UNIFORM, SB = () => GPUBufferUsage.STORAGE, VB = () => GPUBufferUsage.VERTEX, IB = () => GPUBufferUsage.INDEX, DB = () => GPUBufferUsage.INDIRECT;
// layout('vf', 'u', 'tex', 'arr', ...) -> bind group layout, one entry per binding in order
const vis = s => (s.includes('v') ? 1 : 0) | (s.includes('f') ? 2 : 0) | (s.includes('c') ? 4 : 0);
const LAY = new Map();
export function layout(stages, ...items) {
  const key = stages + '|' + items.join('|'); if (LAY.has(key)) return LAY.get(key);
  const V0 = vis(stages), entries = items.map((it, binding) => {
    let [k, x] = it.split(':'), visibility = V0; if (k.includes('@')) { const [a, b] = k.split('@'); k = a; visibility = vis(b); }
    const e = { binding, visibility };
    if (k === 'u') e.buffer = { type: 'uniform' }; else if (k === 'ud') e.buffer = { type: 'uniform', hasDynamicOffset: true };
    else if (k === 'ro') e.buffer = { type: 'read-only-storage' }; else if (k === 'rw') { e.buffer = { type: 'storage' }; e.visibility &= ~1; }
    else if (k === 'tex') e.texture = {}; else if (k === 'nof') e.texture = { sampleType: 'unfilterable-float' }; else if (k === 'uint') e.texture = { sampleType: 'uint' };
    else if (k === 'arr') e.texture = { viewDimension: '2d-array' }; else if (k === 'cube') e.texture = { viewDimension: 'cube' }; else if (k === '3d') e.texture = { viewDimension: '3d' };
    else if (k === 'dep') e.texture = { sampleType: 'depth' }; else if (k === 'deparr') e.texture = { sampleType: 'depth', viewDimension: '2d-array' };
    else if (k === 's') e.sampler = {}; else if (k === 'sn') e.sampler = { type: 'non-filtering' }; else if (k === 'cmp') e.sampler = { type: 'comparison' };
    else if (k === 'st') e.storageTexture = { access: 'write-only', format: x }; else if (k === 'st3') e.storageTexture = { access: 'write-only', format: x, viewDimension: '3d' }; else if (k === 'sta') e.storageTexture = { access: 'write-only', format: x, viewDimension: '2d-array' };
    else throw new Error('layout ' + it);
    return e;
  });
  const l = G.device.createBindGroupLayout({ label: key.slice(0, 60), entries }); l.kinds = items; LAY.set(key, l); return l;
}
export function group(l, ...res) {
  return G.device.createBindGroup({ layout: l, entries: res.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r instanceof GPUTexture ? r.v : r })) });
}
const MODS = new Map();
export function module(label, src) {
  const code = expand(src); if (MODS.has(code)) return MODS.get(code);
  const m = G.device.createShaderModule({ label, code }); MODS.set(code, m);
  m.getCompilationInfo().then(i => { for (const e of i.messages) if (e.type === 'error') { const ls = code.split('\n'); const L = ls[e.lineNum - 1] || '', t = `WGSL ${label}:${e.lineNum}:${e.linePos} ${e.message}\n    ${L.slice(Math.max(0, e.linePos - 90), e.linePos - 1)}>>>${L.slice(e.linePos - 1, e.linePos + 90)}`; G.errors.push(t); console.error(t); } });
  return m;
}
const pending = [];
const pl = ls => G.device.createPipelineLayout({ bindGroupLayouts: ls });
// Both return an object whose .p is filled in when the driver has finished compiling.
export function render(label, d) {
  const o = { label, p: null }, m = module(label, d.code), depth = d.depth;
  const desc = {
    label, layout: pl(d.groups), vertex: { module: m, entryPoint: d.vs || 'vs', buffers: d.buffers || [], constants: d.consts },
    primitive: { topology: d.topology || 'triangle-list', cullMode: d.cull ?? 'none', frontFace: 'ccw', stripIndexFormat: d.strip },
    multisample: d.a2c ? { count: 1 } : undefined,
  };
  if (d.targets) desc.fragment = { module: d.fcode ? module(label + ' fs', d.fcode) : m, entryPoint: d.fs || 'fs', targets: d.targets.map(t => typeof t === 'string' ? { format: t } : t), constants: d.consts };
  else if (d.fs) desc.fragment = { module: m, entryPoint: d.fs, targets: [], constants: d.consts };
  if (depth) desc.depthStencil = { format: depth.format || 'depth32float', depthWriteEnabled: depth.write ?? true, depthCompare: depth.cmp || 'greater', depthBias: depth.bias || 0, depthBiasSlopeScale: depth.slope || 0, depthBiasClamp: 0 };
  pending.push(G.device.createRenderPipelineAsync(desc).then(p => { o.p = p; G.pipelines++; }, e => { G.errors.push(label + ': ' + e.message); /previous error/.test(e.message) || console.error('Pipeline ' + label + ': ' + e.message.slice(0, 900)); }));
  return o;
}
export function compute(label, d) {
  const o = { label, p: null }, m = module(label, d.code);
  pending.push(G.device.createComputePipelineAsync({ label, layout: pl(d.groups), compute: { module: m, entryPoint: d.cs || 'cs', constants: d.consts } }).then(p => { o.p = p; G.pipelines++; }, e => { G.errors.push(label + ': ' + e.message); /previous error/.test(e.message) || console.error('Pipeline ' + label + ': ' + e.message.slice(0, 900)); }));
  return o;
}
export async function pipelinesReady(tick) { let n = 0; while (n < pending.length) { await pending[n++]; tick && tick(n / pending.length); } }
// Uniform structs written once in JS: gives the WGSL text and a typed writer.
export function struct(name, fields) {
  let off = 0; const F = {}, lines = [];
  const T = { f32: [4, 4, 'f32'], vec2: [8, 8, 'vec2f'], vec4: [16, 16, 'vec4f'], mat4: [64, 16, 'mat4x4f'] };
  for (const [n, t, count] of fields) { const [s, al, w] = T[t]; off = Math.ceil(off / al) * al; F[n] = off / 4; lines.push(` ${n}: ${count ? `array<${w},${count}>` : w},`); off += s * (count || 1); }
  const size = Math.ceil(off / 16) * 16, data = new Float32Array(size / 4);
  return { name, size, data, F, wgsl: `struct ${name} {\n${lines.join('\n')}\n}\n`, set(n, v, i = 0) { if (typeof v === 'number') data[F[n] + i] = v; else data.set(v, F[n] + i); } };
}
// GPU timers, averaged; silent where the browser has none.
export class Timers {
  constructor() { this.on = G.features.has('timestamp-query'); this.ms = {}; this.names = []; this.pool = []; if (this.on) { this.max = 64; this.qs = G.device.createQuerySet({ type: 'timestamp', count: this.max * 2 }); this.res = buf('ts', this.max * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC); } }
  begin() { this.names = []; }
  w(name) { if (!this.on || !this.active || this.names.length >= this.max) return undefined; const i = this.names.length; this.names.push(name); return { querySet: this.qs, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 }; }
  end(enc) {
    if (!this.on || !this.active || !this.names.length) return; const names = this.names, n = names.length;
    const b = this.pool.pop() || G.device.createBuffer({ size: this.max * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    enc.resolveQuerySet(this.qs, 0, n * 2, this.res, 0); enc.copyBufferToBuffer(this.res, 0, b, 0, n * 16);
    this.after = () => { this.after = null; b.mapAsync(GPUMapMode.READ).then(() => {
      const a = new BigInt64Array(b.getMappedRange()), cur = {}; let lo = null, hi = null;
      for (let i = 0; i < n; i++) { const s = a[i * 2], e = a[i * 2 + 1], d = Number(e - s) / 1e6; if (d < 0 || d > 200) continue; cur[names[i]] = (cur[names[i]] || 0) + d; if (lo === null || s < lo) lo = s; if (hi === null || e > hi) hi = e; }
      for (const k in cur) this.ms[k] = this.ms[k] === undefined ? cur[k] : this.ms[k] * .9 + cur[k] * .1;
      if (lo !== null) { const t = Number(hi - lo) / 1e6; if (t > 0 && t < 400) { this.seq = (this.seq || 0) + 1; this.last = t; this.total = this.total === undefined ? t : this.total * .9 + t * .1; } }
      b.unmap(); this.pool.push(b);
    }).catch(() => {}); };
  }
}
