var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/core/gpu.js
function expand(src, seen = /* @__PURE__ */ new Set()) {
  return src.replace(/^[ \t]*#include "([^"]+)"[ \t]*$/gm, (_, n) => {
    if (seen.has(n)) return "";
    seen.add(n);
    if (!SRC[n]) throw new Error("No shader part " + n);
    return expand(SRC[n], seen);
  });
}
async function initGPU(canvas2, onLost) {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }) || await navigator.gpu.requestAdapter();
  if (!adapter) return null;
  const want = ["shader-f16", "timestamp-query", "float32-filterable", "rg11b10ufloat-renderable", "texture-compression-bc", "texture-compression-astc", "indirect-first-instance", "bgra8unorm-storage"].filter((f) => adapter.features.has(f));
  const L = adapter.limits, lim = {};
  for (const [k, v] of [["maxSampledTexturesPerShaderStage", 48], ["maxStorageBuffersPerShaderStage", 10], ["maxStorageTexturesPerShaderStage", 8], ["maxBufferSize", 1 << 30], ["maxStorageBufferBindingSize", 1 << 29], ["maxColorAttachmentBytesPerSample", 64], ["maxTextureArrayLayers", 2048]]) if (L[k]) lim[k] = Math.min(L[k], v);
  const device = await adapter.requestDevice({ requiredFeatures: want, requiredLimits: lim });
  Object.assign(G, { adapter, device, queue: device.queue, features: new Set(want), limits: device.limits, info: adapter.info || {}, soft: !!(adapter.info && /swiftshader|lavapipe|llvmpipe/i.test((adapter.info.architecture || "") + (adapter.info.description || ""))) });
  device.lost.then((i) => {
    G.lost = i;
    if (i.reason !== "destroyed") onLost && onLost(i);
  });
  device.addEventListener("uncapturederror", (e) => {
    G.errors.push(e.error.message);
    if (G.errors.length < 12 && !/parsing WGSL|due to a previous error/.test(e.error.message)) console.error("GPU: " + e.error.message.slice(0, 700));
  });
  G.hdr = G.features.has("rg11b10ufloat-renderable") ? "rg11b10ufloat" : "rgba16float";
  G.format = navigator.gpu.getPreferredCanvasFormat();
  if (canvas2) {
    G.ctx = canvas2.getContext("webgpu");
    G.ctx.configure({ device, format: G.format, alphaMode: "opaque", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  }
  G.samp = {
    lin: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" }),
    rep: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" }),
    ani: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", maxAnisotropy: 8 }),
    near: device.createSampler({}),
    cmp: device.createSampler({ magFilter: "linear", minFilter: "linear", compare: "greater-equal" })
  };
  return G;
}
function tex(label, format, size, o = {}) {
  const [w, h = 1, d = 1] = size, mips = o.mips === true ? 1 + Math.floor(Math.log2(Math.max(w, h))) : o.mips || 1;
  let usage = U().TEXTURE_BINDING | U().COPY_DST | (o.usage || 0);
  if (o.rt) usage |= U().RENDER_ATTACHMENT;
  if (o.st) usage |= U().STORAGE_BINDING;
  if (o.src) usage |= U().COPY_SRC;
  const t = G.device.createTexture({ label, format, size: [w, h, d], usage, mipLevelCount: mips, dimension: o.dim || "2d", viewFormats: o.viewFormats || [] });
  t.bytes = w * h * d * (BPP[format] || 4) * (mips > 1 ? 1.333 : 1);
  G.mem += t.bytes;
  const kill = t.destroy.bind(t);
  t.destroy = () => {
    if (!t.dead) {
      t.dead = 1;
      G.mem -= t.bytes;
    }
    kill();
  };
  t.v = t.createView(o.view || {});
  return t;
}
function buf(label, size, usage, data) {
  const n = Math.max(16, Math.ceil(size / 4) * 4), b = G.device.createBuffer({ label, size: n, usage: usage | GPUBufferUsage.COPY_DST });
  G.mem += n;
  const kill = b.destroy.bind(b);
  b.destroy = () => {
    if (!b.dead) {
      b.dead = 1;
      G.mem -= n;
    }
    kill();
  };
  if (data) G.queue.writeBuffer(b, 0, data.buffer || data, data.byteOffset || 0, data.byteLength);
  return b;
}
function layout(stages, ...items) {
  const key = stages + "|" + items.join("|");
  if (LAY.has(key)) return LAY.get(key);
  const V0 = vis(stages), entries = items.map((it, binding) => {
    let [k, x] = it.split(":"), visibility = V0;
    if (k.includes("@")) {
      const [a, b] = k.split("@");
      k = a;
      visibility = vis(b);
    }
    const e = { binding, visibility };
    if (k === "u") e.buffer = { type: "uniform" };
    else if (k === "ud") e.buffer = { type: "uniform", hasDynamicOffset: true };
    else if (k === "ro") e.buffer = { type: "read-only-storage" };
    else if (k === "rw") {
      e.buffer = { type: "storage" };
      e.visibility &= ~1;
    } else if (k === "tex") e.texture = {};
    else if (k === "nof") e.texture = { sampleType: "unfilterable-float" };
    else if (k === "uint") e.texture = { sampleType: "uint" };
    else if (k === "arr") e.texture = { viewDimension: "2d-array" };
    else if (k === "cube") e.texture = { viewDimension: "cube" };
    else if (k === "3d") e.texture = { viewDimension: "3d" };
    else if (k === "dep") e.texture = { sampleType: "depth" };
    else if (k === "deparr") e.texture = { sampleType: "depth", viewDimension: "2d-array" };
    else if (k === "s") e.sampler = {};
    else if (k === "sn") e.sampler = { type: "non-filtering" };
    else if (k === "cmp") e.sampler = { type: "comparison" };
    else if (k === "st") e.storageTexture = { access: "write-only", format: x };
    else if (k === "st3") e.storageTexture = { access: "write-only", format: x, viewDimension: "3d" };
    else if (k === "sta") e.storageTexture = { access: "write-only", format: x, viewDimension: "2d-array" };
    else throw new Error("layout " + it);
    return e;
  });
  const l = G.device.createBindGroupLayout({ label: key.slice(0, 60), entries });
  l.kinds = items;
  LAY.set(key, l);
  return l;
}
function group(l, ...res) {
  return G.device.createBindGroup({ layout: l, entries: res.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r instanceof GPUTexture ? r.v : r })) });
}
function module(label, src) {
  const code = expand(src);
  if (MODS.has(code)) return MODS.get(code);
  const m = G.device.createShaderModule({ label, code });
  MODS.set(code, m);
  m.getCompilationInfo().then((i) => {
    for (const e of i.messages) if (e.type === "error") {
      const ls = code.split("\n");
      const L = ls[e.lineNum - 1] || "", t = `WGSL ${label}:${e.lineNum}:${e.linePos} ${e.message}
    ${L.slice(Math.max(0, e.linePos - 90), e.linePos - 1)}>>>${L.slice(e.linePos - 1, e.linePos + 90)}`;
      G.errors.push(t);
      console.error(t);
    }
  });
  return m;
}
function render(label, d) {
  const o = { label, p: null }, m = module(label, d.code), depth = d.depth;
  const desc = {
    label,
    layout: pl(d.groups),
    vertex: { module: m, entryPoint: d.vs || "vs", buffers: d.buffers || [], constants: d.consts },
    primitive: { topology: d.topology || "triangle-list", cullMode: d.cull ?? "none", frontFace: "ccw", stripIndexFormat: d.strip },
    multisample: d.a2c ? { count: 1 } : void 0
  };
  if (d.targets) desc.fragment = { module: d.fcode ? module(label + " fs", d.fcode) : m, entryPoint: d.fs || "fs", targets: d.targets.map((t) => typeof t === "string" ? { format: t } : t), constants: d.consts };
  else if (d.fs) desc.fragment = { module: m, entryPoint: d.fs, targets: [], constants: d.consts };
  if (depth) desc.depthStencil = { format: depth.format || "depth32float", depthWriteEnabled: depth.write ?? true, depthCompare: depth.cmp || "greater", depthBias: depth.bias || 0, depthBiasSlopeScale: depth.slope || 0, depthBiasClamp: 0 };
  pending.push(G.device.createRenderPipelineAsync(desc).then((p) => {
    o.p = p;
    G.pipelines++;
  }, (e) => {
    G.errors.push(label + ": " + e.message);
    /previous error/.test(e.message) || console.error("Pipeline " + label + ": " + e.message.slice(0, 900));
  }));
  return o;
}
function compute(label, d) {
  const o = { label, p: null }, m = module(label, d.code);
  pending.push(G.device.createComputePipelineAsync({ label, layout: pl(d.groups), compute: { module: m, entryPoint: d.cs || "cs", constants: d.consts } }).then((p) => {
    o.p = p;
    G.pipelines++;
  }, (e) => {
    G.errors.push(label + ": " + e.message);
    /previous error/.test(e.message) || console.error("Pipeline " + label + ": " + e.message.slice(0, 900));
  }));
  return o;
}
async function pipelinesReady(tick) {
  let n = 0;
  while (n < pending.length) {
    await pending[n++];
    tick && tick(n / pending.length);
  }
}
function struct(name, fields) {
  let off = 0;
  const F = {}, lines = [];
  const T = { f32: [4, 4, "f32"], vec2: [8, 8, "vec2f"], vec4: [16, 16, "vec4f"], mat4: [64, 16, "mat4x4f"] };
  for (const [n, t, count] of fields) {
    const [s, al, w] = T[t];
    off = Math.ceil(off / al) * al;
    F[n] = off / 4;
    lines.push(` ${n}: ${count ? `array<${w},${count}>` : w},`);
    off += s * (count || 1);
  }
  const size = Math.ceil(off / 16) * 16, data = new Float32Array(size / 4);
  return { name, size, data, F, wgsl: `struct ${name} {
${lines.join("\n")}
}
`, set(n, v, i = 0) {
    if (typeof v === "number") data[F[n] + i] = v;
    else data.set(v, F[n] + i);
  } };
}
var G, SRC, wgsl, BPP, U, UB, SB, VB, IB, DB, vis, LAY, MODS, pending, pl, Timers;
var init_gpu = __esm({
  "src/core/gpu.js"() {
    G = { device: null, queue: null, features: /* @__PURE__ */ new Set(), limits: null, mem: 0, errors: [], pipelines: 0 };
    SRC = {};
    wgsl = (name, src) => {
      SRC[name] = src;
    };
    BPP = { rgba8unorm: 4, "rgba8unorm-srgb": 4, bgra8unorm: 4, rgb10a2unorm: 4, rg11b10ufloat: 4, rgba16float: 8, rg16float: 4, r16float: 2, r8unorm: 1, rg8unorm: 2, rg8snorm: 2, r32float: 4, depth32float: 4, depth24plus: 4, r16uint: 2, "bc7-rgba-unorm": 1, "bc7-rgba-unorm-srgb": 1, "bc1-rgba-unorm-srgb": 0.5, "bc5-rg-unorm": 1, "bc4-r-unorm": 0.5, r8uint: 1, rgba32float: 16, r8snorm: 1, rgba8snorm: 4, rg32float: 8 };
    U = () => GPUTextureUsage;
    UB = () => GPUBufferUsage.UNIFORM;
    SB = () => GPUBufferUsage.STORAGE;
    VB = () => GPUBufferUsage.VERTEX;
    IB = () => GPUBufferUsage.INDEX;
    DB = () => GPUBufferUsage.INDIRECT;
    vis = (s) => (s.includes("v") ? 1 : 0) | (s.includes("f") ? 2 : 0) | (s.includes("c") ? 4 : 0);
    LAY = /* @__PURE__ */ new Map();
    MODS = /* @__PURE__ */ new Map();
    pending = [];
    pl = (ls) => G.device.createPipelineLayout({ bindGroupLayouts: ls });
    Timers = class {
      constructor() {
        this.on = G.features.has("timestamp-query");
        this.ms = {};
        this.names = [];
        this.pool = [];
        if (this.on) {
          this.max = 64;
          this.qs = G.device.createQuerySet({ type: "timestamp", count: this.max * 2 });
          this.res = buf("ts", this.max * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
        }
      }
      begin() {
        this.names = [];
      }
      w(name) {
        if (!this.on || !this.active || this.names.length >= this.max) return void 0;
        const i = this.names.length;
        this.names.push(name);
        return { querySet: this.qs, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 };
      }
      end(enc) {
        if (!this.on || !this.active || !this.names.length) return;
        const names = this.names, n = names.length;
        const b = this.pool.pop() || G.device.createBuffer({ size: this.max * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        enc.resolveQuerySet(this.qs, 0, n * 2, this.res, 0);
        enc.copyBufferToBuffer(this.res, 0, b, 0, n * 16);
        this.after = () => {
          this.after = null;
          b.mapAsync(GPUMapMode.READ).then(() => {
            const a = new BigInt64Array(b.getMappedRange()), cur = {};
            let lo = null, hi = null;
            for (let i = 0; i < n; i++) {
              const s = a[i * 2], e = a[i * 2 + 1], d = Number(e - s) / 1e6;
              if (d < 0 || d > 200) continue;
              cur[names[i]] = (cur[names[i]] || 0) + d;
              if (lo === null || s < lo) lo = s;
              if (hi === null || e > hi) hi = e;
            }
            for (const k in cur) this.ms[k] = this.ms[k] === void 0 ? cur[k] : this.ms[k] * 0.9 + cur[k] * 0.1;
            if (lo !== null) {
              const t = Number(hi - lo) / 1e6;
              if (t > 0 && t < 400) {
                this.last = t;
                this.total = this.total === void 0 ? t : this.total * 0.9 + t * 0.1;
              }
            }
            b.unmap();
            this.pool.push(b);
          }).catch(() => {
          });
        };
      }
    };
  }
});

// src/gfx/textures.js
var textures_exports = {};
__export(textures_exports, {
  loadArray: () => loadArray,
  loadOne: () => loadOne,
  loadTex: () => loadTex,
  mipmaps: () => mipmaps,
  texStats: () => texStats
});
function mipmaps(enc, t, layers, levels, format) {
  const l = layout("f", "tex", "s");
  const p = mipP[format] ||= render("mip " + format, { groups: [l], targets: [format], code: FULL + `@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
   @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { let n = vec2f(textureDimensions(t)); let uv = p.xy * 2. / n; let o = .5 / n; return (textureSampleLevel(t, s, uv + vec2f(-o.x, -o.y), 0.) + textureSampleLevel(t, s, uv + vec2f(o.x, -o.y), 0.) + textureSampleLevel(t, s, uv + vec2f(-o.x, o.y), 0.) + textureSampleLevel(t, s, uv + o, 0.)) * .25; }` });
  const v = (m, a) => t.createView({ dimension: "2d", baseMipLevel: m, mipLevelCount: 1, baseArrayLayer: a, arrayLayerCount: 1, format });
  return () => {
    for (const a of layers) for (let m = 1; m < levels; m++) {
      const r = enc.beginRenderPass({ colorAttachments: [{ view: v(m, a), loadOp: "clear", storeOp: "store" }] });
      r.setPipeline(p.p);
      r.setBindGroup(0, group(l, v(m - 1, a), G.samp.lin));
      r.draw(3);
      r.end();
    }
  };
}
async function bitmap(url, noResize, size) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + " " + r.status);
  const b = await r.blob();
  texStats.bytes += b.size;
  texStats.count++;
  const o = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
  if (size) {
    o.resizeWidth = o.resizeHeight = size;
    o.resizeQuality = "high";
  }
  return createImageBitmap(b, o);
}
async function loadArray(label, urls, size, srgb, onEach) {
  const D = G.device, compress = G.features.has("texture-compression-bc"), work = "rgba8unorm" + (srgb ? "-srgb" : ""), levels = Math.log2(size) + 1, keep = compress ? levels - 2 : levels;
  const out = tex(label, compress ? "bc7-rgba-unorm" + (srgb ? "-srgb" : "") : work, [size, size, urls.length], { mips: keep, rt: !compress, view: { dimension: "2d-array" } });
  const tmp = compress ? tex(label + " work", "rgba8unorm", [size, size], { mips: levels, rt: 1, viewFormats: srgb ? ["rgba8unorm-srgb"] : [], view: { format: "rgba8unorm" } }) : null;
  const l = compress && layout("c", "tex", "rw", "u");
  if (compress) bc ||= compute("bc7", { code: BC7, groups: [l] });
  let blocks = 0;
  const off = [];
  for (let m = 0; m < keep; m++) {
    off.push(blocks);
    const n = Math.max(1, (size >> m) / 4), row = Math.ceil(n * 16 / 256) * 16;
    blocks += row * n;
  }
  const st = compress && buf(label + " bc", blocks * 16, SB() | GPUBufferUsage.COPY_SRC), us = [];
  let mipJob = null;
  await Promise.all(urls.map(async (u, i) => {
    if (!u) return;
    const bm = await bitmap(u, 0, 0).catch((e) => {
      console.error("Texture " + e.message);
      return null;
    });
    if (!bm) return;
    await (loadArray.q = (loadArray.q || Promise.resolve()).then(async () => {
      let src = bm;
      if (bm.width !== size || bm.height !== size) {
        src = await createImageBitmap(bm, { premultiplyAlpha: "none", resizeWidth: size, resizeHeight: size, resizeQuality: "high" });
      }
      const target = compress ? tmp : out;
      D.queue.copyExternalImageToTexture({ source: src }, { texture: target, origin: [0, 0, compress ? 0 : i], premultipliedAlpha: false }, [size, size]);
      const enc = D.createCommandEncoder(), job = mipmaps(enc, target, [compress ? 0 : i], levels, work);
      for (let k = 0; k < 400 && !(mipP[work].p && (!compress || bc.p)); k++) await new Promise((r) => setTimeout(r, 25));
      job();
      if (compress) {
        const c = enc.beginComputePass();
        c.setPipeline(bc.p);
        for (let m = 0; m < keep; m++) {
          const n = Math.max(1, (size >> m) / 4), row = Math.ceil(n * 16 / 256) * 16;
          if (!us[m]) us[m] = buf("bcu", 16, UB(), new Uint32Array([row, n, off[m], srgb ? 1 : 0]));
          c.setBindGroup(0, group(l, tmp.createView({ baseMipLevel: m, mipLevelCount: 1, format: work }), st, us[m]));
          c.dispatchWorkgroups(Math.ceil(n / 8), Math.ceil(n / 8));
        }
        c.end();
        for (let m = 0; m < keep; m++) {
          const s = size >> m, n = Math.max(1, s / 4), row = Math.ceil(n * 16 / 256) * 256;
          enc.copyBufferToTexture({ buffer: st, offset: off[m] * 16, bytesPerRow: row, rowsPerImage: n }, { texture: out, mipLevel: m, origin: [0, 0, i] }, [Math.max(4, s), Math.max(4, s)]);
        }
      }
      D.queue.submit([enc.finish()]);
      if (src !== bm) src.close();
      bm.close();
      onEach && onEach();
      if (!G.soft) await D.queue.onSubmittedWorkDone();
    }));
  }));
  if (compress) {
    tmp.destroy();
    st.destroy();
    us.forEach((u) => u && u.destroy());
  }
  return out;
}
async function loadTex(label, url, srgb, o = {}) {
  const bm = await bitmap(url), a = await loadOne(label, bm, srgb, o);
  return a;
}
async function loadOne(label, bm, srgb, o = {}) {
  const f = "rgba8unorm" + (srgb ? "-srgb" : ""), lv = o.nomip ? 1 : 1 + Math.floor(Math.log2(Math.max(bm.width, bm.height))), t = tex(label, f, [bm.width, bm.height], { rt: 1, mips: lv });
  G.queue.copyExternalImageToTexture({ source: bm }, { texture: t, premultipliedAlpha: false }, [bm.width, bm.height]);
  if (lv > 1) {
    const enc = G.device.createCommandEncoder(), job = mipmaps(enc, t, [0], lv, f);
    for (let k = 0; k < 400 && !mipP[f].p; k++) await new Promise((r) => setTimeout(r, 25));
    job();
    G.queue.submit([enc.finish()]);
  }
  return t;
}
var FULL, mipP, bc, BC7, texStats;
var init_textures = __esm({
  "src/gfx/textures.js"() {
    init_gpu();
    FULL = `@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2. - 1., f32(i & 2u) * 2. - 1., 0., 1.); }`;
    mipP = {};
    bc = null;
    BC7 = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<vec4u>;
@group(0) @binding(2) var<uniform> par: vec4u; // blocks x, blocks y, first block, srgb
fn enc(c: vec4f) -> vec4f { if (par.w == 0u) { return c; } return vec4f(select(1.055 * pow(max(c.rgb, vec3f(1e-6)), vec3f(1. / 2.4)) - .055, c.rgb * 12.92, c.rgb <= vec3f(.0031308)), c.a); }
var<private> B: array<u32, 4>;
var<private> pos: u32;
fn put(v: u32, n: u32) { let w = pos >> 5u; let o = pos & 31u; B[w] |= v << o; if (o + n > 32u) { B[w + 1u] |= v >> (32u - o); } pos += n; }
const W = array<f32, 16>(0., 4., 9., 13., 17., 21., 26., 30., 34., 38., 43., 47., 51., 55., 60., 64.);
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { if (g.x >= par.x || g.y >= par.y) { return; } var px: array<vec4f, 16>; var mn = vec4f(1e9); var mx = vec4f(-1e9); var av = vec4f(0.); let dim = textureDimensions(src);
 for (var i = 0u; i < 16u; i++) { let c = enc(textureLoad(src, min(g.xy * 4u + vec2u(i & 3u, i >> 2u), dim - 1u), 0)) * 255.; px[i] = c; mn = min(mn, c); mx = max(mx, c); av += c / 16.; }
 var ax = mx - mn; for (var k = 0; k < 4; k++) { var n = vec4f(0.); for (var i = 0; i < 16; i++) { let d = px[i] - av; n += d * dot(d, ax); } let l = max(abs(n.x), max(abs(n.y), max(abs(n.z), abs(n.w)))); if (l < 1e-6) { break; } ax = n / l; }
 let al = dot(ax, ax); var lo = 0.; var hi = 0.; if (al > 1e-9) { for (var i = 0; i < 16; i++) { let t = dot(px[i] - av, ax) / al; lo = min(lo, t); hi = max(hi, t); } } var e0 = clamp(av + ax * lo, vec4f(0.), vec4f(255.)); var e1 = clamp(av + ax * hi, vec4f(0.), vec4f(255.)); var ix: array<u32, 16>; var q0: vec4u; var q1: vec4u; var p0 = 0u; var p1 = 0u;
 for (var it = 0; it < 2; it++) { p0 = u32(dot(fract(e0 * .5), vec4f(1.)) >= 1.); p1 = u32(dot(fract(e1 * .5), vec4f(1.)) >= 1.); q0 = vec4u(clamp((e0 - f32(p0)) * .5 + .5, vec4f(0.), vec4f(127.))); q1 = vec4u(clamp((e1 - f32(p1)) * .5 + .5, vec4f(0.), vec4f(127.))); let a = vec4f(q0 * 2u + p0); let b = vec4f(q1 * 2u + p1); let d = b - a; let dl = max(dot(d, d), 1e-6);
  var aa = 0.; var ab = 0.; var bb = 0.; var xa = vec4f(0.); var xb = vec4f(0.);
  for (var i = 0; i < 16; i++) { let t = clamp(dot(px[i] - a, d) / dl, 0., 1.); let j = u32(t * 15. + .5); ix[i] = j; let w = W[j] / 64.; aa += (1. - w) * (1. - w); ab += w * (1. - w); bb += w * w; xa += px[i] * (1. - w); xb += px[i] * w; }
  if (it == 0) { let det = aa * bb - ab * ab; if (abs(det) > 1e-4) { e0 = clamp((xa * bb - xb * ab) / det, vec4f(0.), vec4f(255.)); e1 = clamp((xb * aa - xa * ab) / det, vec4f(0.), vec4f(255.)); } else { break; } } }
 if (ix[0] > 7u) { let t = q0; q0 = q1; q1 = t; let p = p0; p0 = p1; p1 = p; for (var i = 0; i < 16; i++) { ix[i] = 15u - ix[i]; } }
 B = array<u32, 4>(0u, 0u, 0u, 0u); pos = 0u; put(64u, 7u); for (var c = 0; c < 4; c++) { put(q0[c], 7u); put(q1[c], 7u); } put(p0, 1u); put(p1, 1u); put(ix[0], 3u); for (var i = 1; i < 16; i++) { put(ix[i], 4u); }
 dst[par.z + g.y * par.x + g.x] = vec4u(B[0], B[1], B[2], B[3]); }`;
    texStats = { bytes: 0, count: 0 };
  }
});

// src/main.js
init_gpu();

// src/core/math.js
var TAU = Math.PI * 2;
var DEG = Math.PI / 180;
var clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
var lerp = (a, b, t) => a + (b - a) * t;
var smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
var V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  mad: (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
};
var M = {
  id: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  mul(a, b, o = new Float32Array(16)) {
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  },
  // reverse-Z, infinite far
  persp(fovY, aspect, near) {
    const f = 1 / Math.tan(fovY / 2);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, 0, -1, 0, 0, near, 0]);
  },
  // 0..1 depth, 1 at the near side
  ortho(l, r, b, t, n, f) {
    return new Float32Array([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, 1 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), f / (f - n), 1]);
  },
  // rows are right, up, back (camera looks along -back); eye is in the space you want to view
  view(R, U2, B, eye = [0, 0, 0]) {
    return new Float32Array([R[0], U2[0], B[0], 0, R[1], U2[1], B[1], 0, R[2], U2[2], B[2], 0, -V.dot(R, eye), -V.dot(U2, eye), -V.dot(B, eye), 1]);
  },
  look(eye, fwd, up = [0, 1, 0]) {
    const B = V.mul(V.norm(fwd), -1), R = V.norm(V.cross(up, B)), U2 = V.cross(B, R);
    return M.view(R, U2, B, eye);
  },
  basis(x, y, z, t = [0, 0, 0]) {
    return new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, t[0], t[1], t[2], 1]);
  },
  inv(m, o = new Float32Array(16)) {
    const a = m, b = new Array(12);
    b[0] = a[0] * a[5] - a[1] * a[4];
    b[1] = a[0] * a[6] - a[2] * a[4];
    b[2] = a[0] * a[7] - a[3] * a[4];
    b[3] = a[1] * a[6] - a[2] * a[5];
    b[4] = a[1] * a[7] - a[3] * a[5];
    b[5] = a[2] * a[7] - a[3] * a[6];
    b[6] = a[8] * a[13] - a[9] * a[12];
    b[7] = a[8] * a[14] - a[10] * a[12];
    b[8] = a[8] * a[15] - a[11] * a[12];
    b[9] = a[9] * a[14] - a[10] * a[13];
    b[10] = a[9] * a[15] - a[11] * a[13];
    b[11] = a[10] * a[15] - a[11] * a[14];
    const d = 1 / (b[0] * b[11] - b[1] * b[10] + b[2] * b[9] + b[3] * b[8] - b[4] * b[7] + b[5] * b[6]);
    o[0] = (a[5] * b[11] - a[6] * b[10] + a[7] * b[9]) * d;
    o[1] = (a[2] * b[10] - a[1] * b[11] - a[3] * b[9]) * d;
    o[2] = (a[13] * b[5] - a[14] * b[4] + a[15] * b[3]) * d;
    o[3] = (a[10] * b[4] - a[9] * b[5] - a[11] * b[3]) * d;
    o[4] = (a[6] * b[8] - a[4] * b[11] - a[7] * b[7]) * d;
    o[5] = (a[0] * b[11] - a[2] * b[8] + a[3] * b[7]) * d;
    o[6] = (a[14] * b[2] - a[12] * b[5] - a[15] * b[1]) * d;
    o[7] = (a[8] * b[5] - a[10] * b[2] + a[11] * b[1]) * d;
    o[8] = (a[4] * b[10] - a[5] * b[8] + a[7] * b[6]) * d;
    o[9] = (a[1] * b[8] - a[0] * b[10] - a[3] * b[6]) * d;
    o[10] = (a[12] * b[4] - a[13] * b[2] + a[15] * b[0]) * d;
    o[11] = (a[9] * b[2] - a[8] * b[4] - a[11] * b[0]) * d;
    o[12] = (a[5] * b[7] - a[4] * b[9] - a[6] * b[6]) * d;
    o[13] = (a[0] * b[9] - a[1] * b[7] + a[2] * b[6]) * d;
    o[14] = (a[13] * b[1] - a[12] * b[3] - a[14] * b[0]) * d;
    o[15] = (a[8] * b[3] - a[9] * b[1] + a[10] * b[0]) * d;
    return o;
  },
  xf: (m, p, w = 1) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12] * w, m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13] * w, m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14] * w, m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15] * w]
};
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = s + 1831565813 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// src/gfx/renderer.js
init_gpu();

// src/gfx/frame.js
init_gpu();
var Frame = struct("Frame", [
  ["vp", "mat4"],
  ["vpNJ", "mat4"],
  ["pvp", "mat4"],
  ["ivp", "mat4"],
  ["ivpNJ", "mat4"],
  ["view", "mat4"],
  ["sh", "mat4", 4],
  ["shP", "vec4", 4],
  ["hlM", "mat4"],
  ["cam", "vec4"],
  ["camHi", "vec4"],
  ["camLo", "vec4"],
  ["camD", "vec4"],
  ["res", "vec4"],
  ["out", "vec4"],
  ["jit", "vec4"],
  ["sun", "vec4"],
  ["sunE", "vec4"],
  ["moon", "vec4"],
  ["moonE", "vec4"],
  ["key", "vec4"],
  ["keyC", "vec4"],
  ["time", "vec4"],
  ["wind", "vec4"],
  ["wx", "vec4"],
  ["wx2", "vec4"],
  ["air", "vec4"],
  ["fogA", "vec4"],
  ["fogB", "vec4"],
  ["fogC", "vec4"],
  ["cloud", "vec4"],
  ["season", "vec4"],
  ["clus", "vec4"],
  ["car", "vec4"],
  ["carF", "vec4"],
  ["misc", "vec4"],
  ["dbg", "vec4"]
]);
wgsl("frame", Frame.wgsl + `
@group(0) @binding(0) var<uniform> F: Frame;
const PI = 3.14159265359;
fn sq(x: f32) -> f32 { return x * x; }
fn sat(x: f32) -> f32 { return clamp(x, 0., 1.); }
fn sat3(x: vec3f) -> vec3f { return clamp(x, vec3f(0.), vec3f(1.)); }
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(.2126, .7152, .0722)); }
fn hash12(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn hash22(p: vec2f) -> vec2f { var q = fract(vec3f(p.xyx) * vec3f(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
fn hash13(p: vec3f) -> f32 { var q = fract(p * .1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn hash33(p: vec3f) -> vec3f { var q = fract(p * vec3f(.1031, .1030, .0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
fn vn2(p: vec2f) -> f32 { let i = floor(p); let f = p - i; let u = f * f * (3. - 2. * f); return mix(mix(hash12(i), hash12(i + vec2f(1, 0)), u.x), mix(hash12(i + vec2f(0, 1)), hash12(i + vec2f(1, 1)), u.x), u.y); }
fn vn3(p: vec3f) -> f32 { let i = floor(p); let f = p - i; let u = f * f * (3. - 2. * f);
 return mix(mix(mix(hash13(i), hash13(i + vec3f(1, 0, 0)), u.x), mix(hash13(i + vec3f(0, 1, 0)), hash13(i + vec3f(1, 1, 0)), u.x), u.y), mix(mix(hash13(i + vec3f(0, 0, 1)), hash13(i + vec3f(1, 0, 1)), u.x), mix(hash13(i + vec3f(0, 1, 1)), hash13(i + vec3f(1, 1, 1)), u.x), u.y), u.z); }
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(.06711056, .00583715)))); }
fn ignT(p: vec2f) -> f32 { return ign(p + 5.588238 * (F.time.z % 64.)); }
fn octE(n: vec3f) -> vec2f { let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z)); return select(p, (1. - abs(p.yx)) * select(vec2f(-1.), vec2f(1.), p >= vec2f(0.)), n.z < 0.) * .5 + .5; }
fn octD(e: vec2f) -> vec3f { let f = e * 2. - 1.; var n = vec3f(f, 1. - abs(f.x) - abs(f.y)); let t = sat(-n.z); n = vec3f(n.xy + select(vec2f(t), vec2f(-t), n.xy >= vec2f(0.)), n.z); return normalize(n); }
fn hg(c: f32, g: f32) -> f32 { let g2 = g * g; return (1. - g2) / (4. * PI * pow(max(1e-4, 1. + g2 - 2. * g * c), 1.5)); }
fn clipToP(uv: vec2f, d: f32) -> vec3f { let h = F.ivp * vec4f(uv.x * 2. - 1., 1. - uv.y * 2., d, 1.); return h.xyz / h.w; }
fn viewRay(uv: vec2f) -> vec3f { let h = F.ivp * vec4f(uv.x * 2. - 1., 1. - uv.y * 2., .5, 1.); return normalize(h.xyz / h.w); }
fn worldOf(P: vec3f) -> vec3f { return P + F.cam.xyz; }
fn relOf(w: vec3f) -> vec3f { return (w - F.camHi.xyz) - F.camLo.xyz; }
`);

// src/gfx/light.js
init_gpu();
wgsl("brdf", `
fn dGGX(a: f32, nh: f32) -> f32 { let a2 = a * a; let d = (nh * a2 - nh) * nh + 1.; return a2 / (PI * d * d + 1e-7); }
fn vSm(a: f32, nv: f32, nl: f32) -> f32 { let k = a * .5 + .0; return .25 / max(1e-4, mix(mix(nl, 1., k) * nv + mix(nv, 1., k) * nl, 2. * nl * nv, 0.) * .5 + 1e-4) * .5; }
fn fSch(f0: vec3f, vh: f32) -> vec3f { let f = pow(1. - vh, 5.); return f0 + (max(vec3f(sat(50. * f0.g)), f0) - f0) * f; }
fn envB(f0: vec3f, r: f32, nv: f32) -> vec3f { let c0 = vec4f(-1., -.0275, -.572, .022); let c1 = vec4f(1., .0425, 1.04, -.04); let q = r * c0 + c1; let a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y; let ab = vec2f(-1.04, 1.04) * a + q.zw; return f0 * ab.x + sat(50. * f0.g) * ab.y; }
fn specL(N: vec3f, V: vec3f, L: vec3f, f0: vec3f, rough: f32) -> vec3f { let H = normalize(V + L); let nh = sat(dot(N, H)); let nl = sat(dot(N, L)); let nv = abs(dot(N, V)) + 1e-4; let a = max(.002, rough * rough); return dGGX(a, nh) * vSm(a, nv, nl) * fSch(f0, sat(dot(V, H))); }
`);
wgsl("shadow", `
fn vogel(i: f32, n: f32, r: f32) -> vec2f { let t = i * 2.39996323 + r; return sqrt((i + .5) / n) * vec2f(cos(t), sin(t)); }
fn ridge(P: vec3f) -> f32 { let W = worldOf(P); let uv = (W.xz + 8192.) / 16384.; let t = textureSampleLevel(TS, LS, uv, 0.).r; let s = 7. + length(P) * .01; return smoothstep(-s, s, W.y + 3. - t); }
fn slice(P: vec3f, N: vec3f, c: i32) -> vec4f { let sp = F.shP[c]; let q = F.sh[c] * vec4f(P + N * sp.y * (1.6 + 1.2 * f32(c == 0)), 1.); return vec4f(q.xyz, max(abs(q.x - .5), abs(q.y - .5)) * 2.); }
fn pcf(q: vec3f, c: i32, rot: f32, soft: f32, n: i32) -> f32 { let sp = F.shP[c]; var b = 0.; var bn = 0.; let sr = min(soft * 26. / sp.x, .02) + 1.2 * sp.z; for (var i = 0; i < 5; i++) { let d = textureSampleLevel(SM, SN, q.xy + vogel(f32(i), 5., rot) * sr, c, 0); if (d > q.z + .0002) { b += d; bn += 1.; } } if (bn < .5) { return 1.; } let gap = (b / bn - q.z) * sp.w; let r = clamp(gap * soft / sp.x, 1.1 * sp.z, .02); var s = 0.; for (var i = 0; i < n; i++) { s += textureSampleCompareLevel(SM, SC, q.xy + vogel(f32(i), f32(n), rot) * r, c, q.z); } return s / f32(n); }
fn sunShadow(P: vec3f, N: vec3f, rot: f32, n: i32) -> f32 { let m = ridge(P); if (m <= 0.) { return 0.; } let j = rot * .012; for (var c = 0; c < 4; c++) { let q = slice(P, N, c); if (q.w < .96 - j && q.z > 0. && q.z < 1.) { var s = pcf(q.xyz, c, rot, F.keyC.w, n); if (c == 3) { s = mix(s, 1., smoothstep(.75, .95, q.w)); } return s * m; } } return m; }
fn hardShadow(P: vec3f) -> f32 { let m = ridge(P); for (var c = 1; c < 4; c++) { let q = slice(P, vec3f(0.), c); if (q.w < .97 && q.z > 0. && q.z < 1.) { return m * textureSampleCompareLevel(SM, SC, q.xy, c, q.z); } } return m; }
`);
wgsl("lamps", `
struct Lamp { p: vec4f, c: vec4f, d: vec4f, e: vec4f } // position + reach, colour + kind, direction + cone, extra
fn cluster(uv: vec2f, z: f32) -> u32 { let k = clamp(log2(max(z, 1.) / 1.) * F.clus.w, 0., F.clus.z - 1.); let c = vec3u(vec3f(min(uv * F.clus.xy, F.clus.xy - 1.), k)); return (c.z * u32(F.clus.y) + c.y) * u32(F.clus.x) + c.x; }
fn lampAt(l: Lamp, P: vec3f) -> vec4f { let v = l.p.xyz - P; let d2 = dot(v, v); let d = sqrt(d2); let L = v / max(d, 1e-3); let r = sat(1. - sq(d2 / (l.p.w * l.p.w))); var a = r * r / (d2 + .25); if (l.c.w > .5) { let c = dot(-L, l.d.xyz); let k = sat((c - l.d.w) * l.e.x); a *= k * k; if (l.c.w > 1.5) { let up = dot(-L, vec3f(0., 1., 0.)); a *= mix(1., .12, smoothstep(-.012, .03, up - l.d.y)) * (1. + 1.6 * smoothstep(.965, 1., c)); } } return vec4f(L, a); }
`);
wgsl("fogdens", `
fn fogDensity(W: vec3f, z: f32) -> vec4f { let m = F.wind.xy * F.time.x; let q = W + vec3f(m.x, 0., m.y) * .8; let lod = clamp(log2(z * .004), 0., 3.); let n1 = textureSampleLevel(CN, RS, q * vec3f(.00052, .0011, .00052), lod).r; let n2 = textureSampleLevel(CN, RS, q * vec3f(.0031, .0052, .0031) + n1 * .2, lod).g; let n = n1 * .65 + n2 * .35;
 let top = F.fogA.z + (n1 - .45) * F.fogB.y * 2.2; let lay = F.fogA.y * smoothstep(top + F.fogB.x, top - F.fogB.x, W.y) * mix(.35, 1.5, smoothstep(.25, .7, n)); var mist = 0.; if (F.fogB.z > 0. && z < 2500.) { let u = vec2i((W.xz + 8192.) * .25); let g = f32(textureLoad(HT, clamp(u, vec2i(0), vec2i(4095)), 0).r) * .03125 - 64.; mist = F.fogB.z * exp(-max(0., W.y - g) * .16) * smoothstep(.38, .68, n2 + (n1 - .5) * .6) * 1.6; }
 let d = F.fogA.x * exp(-max(0., W.y - 60.) * .0011) * mix(.7, 1.3, n) + lay + mist + F.wx2.w * .012 * mix(.4, 1.6, n2); return vec4f(mix(vec3f(.98), vec3f(.95, .72, .48), sat(F.wx2.w * 2.)), d); }
`);

// src/gfx/gbuffer.js
init_gpu();
var GB_FORMATS = ["rgba8unorm-srgb", "rgb10a2unorm", "rgba8unorm", "rg16float"];
var GB_STATIC = GB_FORMATS.map((format, i) => i === 3 ? { format, writeMask: 0 } : { format });
var DEPTH = "depth32float";
wgsl("gbuf", `
struct GB { @location(0) a: vec4f, @location(1) n: vec4f, @location(2) m: vec4f }
struct GBV { @location(0) a: vec4f, @location(1) n: vec4f, @location(2) m: vec4f, @location(3) v: vec2f }
fn pack(alb: vec3f, ao: f32, n: vec3f, rough: f32, cls: f32, metal: f32, trans: f32, poro: f32, sky: f32) -> GB { return GB(vec4f(alb, ao), vec4f(octE(n), rough, cls / 3.), vec4f(metal, trans, poro, sky)); }
fn velo(cur: vec4f, prev: vec4f) -> vec2f { return (cur.xy / cur.w - prev.xy / prev.w) * vec2f(.5, -.5); }
fn nmap(N: vec3f, P: vec3f, uv: vec2f, t: vec2f) -> vec3f { let dp1 = dpdx(P); let dp2 = -dpdy(P); let d1 = dpdx(uv); let d2 = -dpdy(uv); let a = cross(dp2, N); let b = cross(N, dp1); let T = a * d1.x + b * d2.x; let B = a * d1.y + b * d2.y; let m = inverseSqrt(max(1e-20, max(dot(T, T), dot(B, B)))); return normalize((T * t.x - B * t.y) * m + N * sqrt(max(.05, 1. - dot(t, t)))); }
`);

// src/gfx/sky.js
init_gpu();
wgsl("atmo", `
const RG = 6360.0; const RT = 6460.0;
struct Med { sca: vec3f, ext: vec3f, ray: vec3f, mie: vec3f }
fn medium(h: f32) -> Med { let r = vec3f(5.802, 13.558, 33.1) * 1e-3 * exp(-h / 8.); let dm = exp(-h / 1.25) * F.air.x; let ms = vec3f(3.996e-3) * dm; let o = vec3f(.65, 1.881, .085) * 1e-3 * max(0., 1. - abs(h - 25.) / 15.);
 return Med(r + ms, r + ms + vec3f(.444e-3) * dm + o, r, ms); }
fn raySphere(r: f32, mu: f32, R: f32) -> f32 { let d = r * r * (mu * mu - 1.) + R * R; if (d < 0.) { return -1.; } let s = sqrt(d); let a = -r * mu - s; let b = -r * mu + s; return select(select(b, a, a > 0.), -1., b < 0.); }
fn tUV(r: f32, mu: f32) -> vec2f { let H = sqrt(RT * RT - RG * RG); let rho = sqrt(max(0., r * r - RG * RG)); let d = max(0., -r * mu + sqrt(max(0., r * r * (mu * mu - 1.) + RT * RT))); let a = RT - r; let b = rho + H; return vec2f((d - a) / (b - a), rho / H); }
fn phR(c: f32) -> f32 { return 3. / (16. * PI) * (1. + c * c); }
fn phM(c: f32) -> f32 { let g = .8; let g2 = g * g; return 3. / (8. * PI) * (1. - g2) * (1. + c * c) / ((2. + g2) * pow(max(1e-4, 1. + g2 - 2. * g * c), 1.5)); }
`);
wgsl("skyuv", `
fn skyUV(d: vec3f, r: f32) -> vec2f { let vh = sqrt(max(0., r * r - 6360. * 6360.)); let beta = acos(clamp(vh / r, -1., 1.)); let zh = PI - beta; let ang = acos(clamp(d.y, -1., 1.)); var v = 0.;
 if (ang < zh) { v = (1. - sqrt(max(0., 1. - ang / zh))) * .5; } else { v = sqrt(max(0., (ang - zh) / beta)) * .5 + .5; }
 return vec2f(atan2(d.z, d.x) / (2. * PI) + .5, clamp(v, .5 / 144., 1. - .5 / 144.)); }
fn camR() -> f32 { return 6360. + max(.002, F.cam.y * .001 + .002); }
`);
var TRANS = `#include "frame"
#include "atmo"
@group(1) @binding(0) var o: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = vec2f(256., 64.); let uv = (vec2f(g.xy) + .5) / sz; let H = sqrt(RT * RT - RG * RG); let rho = H * uv.y; let r = sqrt(rho * rho + RG * RG);
 let a = RT - r; let b = rho + H; let d = a + uv.x * (b - a); var mu = 1.; if (d > 0.) { mu = clamp((H * H - rho * rho - d * d) / (2. * r * d), -1., 1.); }
 var od = vec3f(0.); let N = 40.; let L = raySphere(r, mu, RT); for (var i = 0.; i < N; i += 1.) { let t = (i + .5) / N * L; let h = sqrt(r * r + t * t + 2. * r * t * mu) - RG; od += medium(max(0., h)).ext * L / N; }
 textureStore(o, g.xy, vec4f(exp(-od), 1.)); }`;
var MULTI = `#include "frame"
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
wgsl("skymarch", `
@group(1) @binding(1) var T: texture_2d<f32>;
@group(1) @binding(2) var S: sampler;
@group(1) @binding(3) var MS: texture_2d<f32>;
fn litM(p: vec3f, rr: f32, m: Med, d: vec3f, sd: vec3f, E: vec3f) -> vec3f { let ms = dot(p / rr, sd); let sh = smoothstep(-.012, .004, ms + sqrt(max(0., 1. - sq(RG / rr)))); let ts = textureSampleLevel(T, S, tUV(rr, ms), 0.).rgb * sh; let c = dot(d, sd);
 let mu = textureSampleLevel(MS, S, vec2f(ms * .5 + .5, sat((rr - RG) / (RT - RG))), 0.).rgb; return E * (ts * (m.ray * phR(c) + m.mie * phM(c)) + mu * m.sca); }
fn march(d: vec3f, r: f32, Lmax: f32, N: f32) -> array<vec3f, 2> { let mu = d.y; let tg = raySphere(r, mu, RG); let tt = raySphere(r, mu, RT); let L = min(Lmax, select(tt, tg, tg > 0.)); var tr = vec3f(1.); var l = vec3f(0.); var pt = 0.;
 for (var i = 0.; i < N; i += 1.) { let t1 = sq((i + 1.) / N) * L; let t = mix(pt, t1, .4); let dt = t1 - pt; pt = t1; let p = vec3f(0., r, 0.) + d * t; let rr = length(p); let m = medium(max(0., rr - RG)); let st = exp(-m.ext * dt);
  let sI = litM(p, rr, m, d, F.sun.xyz, F.sunE.rgb) + litM(p, rr, m, d, F.moon.xyz, F.moonE.rgb) + m.sca * F.air.y * .02; l += tr * (sI - sI * st) / m.ext; tr *= st; }
 if (tg > 0. && tg <= Lmax) { let p = vec3f(0., r, 0.) + d * tg; let up = normalize(p); l += tr * F.sunE.rgb * textureSampleLevel(T, S, tUV(RG, dot(up, F.sun.xyz)), 0.).rgb * sat(dot(up, F.sun.xyz)) * .12 / PI; }
 return array<vec3f, 2>(l, tr); }
`);
var VIEW = `#include "frame"
#include "atmo"
#include "skymarch"
#include "skyuv"
@group(1) @binding(0) var o: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = vec2f(256., 144.); let uv = (vec2f(g.xy) + .5) / sz; let r = camR(); let az = (uv.x - .5) * 2. * PI; let vh = sqrt(max(0., r * r - RG * RG)); let beta = acos(vh / r); let zh = PI - beta; var ang = 0.;
 if (uv.y < .5) { let c = 1. - uv.y * 2.; ang = zh * (1. - c * c); } else { let c = uv.y * 2. - 1.; ang = zh + beta * c * c; }
 let d = vec3f(cos(az) * sin(ang), cos(ang), sin(az) * sin(ang)); let a = march(d, r, 1e6, 32.); textureStore(o, g.xy, vec4f(a[0], 1.)); }`;
var AP = `#include "frame"
#include "atmo"
#include "skymarch"
#include "skyuv"
@group(1) @binding(0) var o: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4) fn cs(@builtin(global_invocation_id) g: vec3u) { let uv = (vec2f(g.xy) + .5) / 32.; let d = viewRay(uv); let z = sq((f32(g.z) + 1.) / 32.) * 28.; let a = march(d, camR(), z, 4. + f32(g.z) * .35); textureStore(o, g, vec4f(a[0], dot(a[1], vec3f(.3334)))); }`;
var NOISE = `
fn h3(p: vec3f) -> vec3f { var q = fract(p * vec3f(.1031, .1030, .0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
fn worley(p: vec3f, per: f32) -> f32 { let i = floor(p); let f = p - i; var d = 1.; for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let c = vec3f(f32(x), f32(y), f32(z)); let q = (i + c + per) % per; let v = c + h3(q + 7.) - f; d = min(d, dot(v, v)); } } } return 1. - sqrt(d); }
fn gr(i: vec3f, f: vec3f, per: f32) -> f32 { return dot(h3((i + per) % per + 3.) * 2. - 1., f); }
fn perlin(p: vec3f, per: f32) -> f32 { let i = floor(p); let f = p - i; let u = f * f * f * (f * (f * 6. - 15.) + 10.);
 return mix(mix(mix(gr(i, f, per), gr(i + vec3f(1, 0, 0), f - vec3f(1, 0, 0), per), u.x), mix(gr(i + vec3f(0, 1, 0), f - vec3f(0, 1, 0), per), gr(i + vec3f(1, 1, 0), f - vec3f(1, 1, 0), per), u.x), u.y), mix(mix(gr(i + vec3f(0, 0, 1), f - vec3f(0, 0, 1), per), gr(i + vec3f(1, 0, 1), f - vec3f(1, 0, 1), per), u.x), mix(gr(i + vec3f(0, 1, 1), f - vec3f(0, 1, 1), per), gr(i + vec3f(1, 1, 1), f - vec3f(1, 1, 1), per), u.x), u.y), u.z); }
@group(0) @binding(0) var o: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(4, 4, 4) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = f32(textureDimensions(o).x); let p = (vec3f(g) + .5) / n; var pf = 0.; var a = 1.; var fr = 4.; for (var i = 0; i < 4; i++) { pf += a * perlin(p * fr + 9.7, fr); a *= .5; fr *= 2.; }
 let w1 = worley(p * 4., 4.); let w2 = worley(p * 8., 8.); let w3 = worley(p * 16., 16.); let w4 = worley(p * 24., 24.); let pw = clamp(pf * .62 + .5, 0., 1.); let wf = w1 * .625 + w2 * .25 + w3 * .125;
 textureStore(o, g, vec4f(clamp((pw - (1. - wf)) / max(.05, wf) * .85 + .15 * pw, 0., 1.), w1 * .6 + w2 * .3 + w3 * .1, w2 * .6 + w3 * .3 + w4 * .1, pw)); }`;
wgsl("clouddens", `
// p in km relative to the map centre, h 0..1 inside the layer
fn cloudCov(p: vec2f) -> f32 { let w = F.wind.xy * F.time.x * .00028 * 14.; let q = p + w; let a = textureSampleLevel(CN, CS, vec3f(q * .021, .37), 0.).a; let b = textureSampleLevel(CN, CS, vec3f(q * .067 + .31, .71), 0.).a; return smoothstep(1. - F.cloud.x * 1.08, 1.32 - F.cloud.x * .86, a * .66 + b * .42); }
fn cloudD(p: vec3f, h: f32, cov: f32, lod: f32, fine: bool) -> f32 { if (cov < .01) { return 0.; } let w = F.wind.xy * F.time.x * .00028 * 14.; let q = vec3f(p.x + w.x, p.y, p.z + w.y); let n = textureSampleLevel(CN, CS, q * vec3f(.165, .22, .165), lod);
 let prof = smoothstep(0., .09, h) * smoothstep(1., mix(.25, .7, cov), h); var d = sat((n.r * .72 + n.g * .28) * prof - (1. - cov * .92)) ; d = sat(d / max(.12, cov) * 1.7);
 if (fine && d > 0.) { let e = textureSampleLevel(CN, CS, q * vec3f(.92, 1.1, .92) + vec3f(0., F.time.x * .0009, 0.), 0.); d = sat(d - (1. - d) * mix(e.b, 1. - e.b, sat(h * 4.)) * .42); } return d * cov; }
`);
var DOME = `#include "frame"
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
wgsl("hemi", `
fn hemiUV(d: vec3f) -> vec2f { let v = d / (abs(d.x) + abs(d.y) + abs(d.z)); return vec2f(v.x + v.z, v.x - v.z) * .5 + .5; }
`);
wgsl("skycol", `
#include "hemi"
#include "skyuv"
// sky without the sun disc; needs SV (sky view), CD (cloud dome), LS (linear sampler)
fn skyColor(d: vec3f) -> vec3f { let s = textureSampleLevel(SV, LS, skyUV(d, camR()), 0.).rgb; if (d.y < .0) { return s; } let c = textureSampleLevel(CD, LS, hemiUV(d), 0.); let f = smoothstep(0., .03, d.y); return mix(s, s * c.a + c.rgb, f); }
`);
var ENV = `#include "frame"
@group(1) @binding(0) var o: texture_storage_2d_array<rgba16float, write>;
@group(1) @binding(1) var SV: texture_2d<f32>;
@group(1) @binding(2) var CD: texture_2d<f32>;
@group(1) @binding(3) var LS: sampler;
@group(1) @binding(4) var<uniform> par: vec4f; // rgb ground colour under the car
#include "skycol"
fn face(i: u32, uv: vec2f) -> vec3f { let u = uv.x * 2. - 1.; let v = 1. - uv.y * 2.; switch (i) { case 0u: { return vec3f(1., v, -u); } case 1u: { return vec3f(-1., v, u); } case 2u: { return vec3f(u, 1., -v); } case 3u: { return vec3f(u, -1., v); } case 4u: { return vec3f(u, v, 1.); } default: { return vec3f(-u, v, -1.); } } }
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = f32(textureDimensions(o).x); let d = normalize(face(g.z, (vec2f(g.xy) + .5) / n)); var c = skyColor(vec3f(d.x, max(d.y, .012), d.z)); let up = skyColor(vec3f(0., 1., 0.)); let gc = par.rgb * (F.keyC.rgb * sat(F.key.y) * F.key.w + up * PI * .8) / PI; c = mix(gc, c, smoothstep(-.09, .02, d.y)); textureStore(o, g.xy, g.z, vec4f(min(c, vec3f(300.)), 1.)); }`;
var PREF = `
@group(0) @binding(0) var o: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(1) var src: texture_cube<f32>;
@group(0) @binding(2) var S: sampler;
@group(0) @binding(3) var<uniform> par: vec4f; // roughness, samples
fn face(i: u32, uv: vec2f) -> vec3f { let u = uv.x * 2. - 1.; let v = 1. - uv.y * 2.; switch (i) { case 0u: { return vec3f(1., v, -u); } case 1u: { return vec3f(-1., v, u); } case 2u: { return vec3f(u, 1., -v); } case 3u: { return vec3f(u, -1., v); } case 4u: { return vec3f(u, v, 1.); } default: { return vec3f(-u, v, -1.); } } }
@compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = f32(textureDimensions(o).x); let N = normalize(face(g.z, (vec2f(g.xy) + .5) / n)); let up = select(vec3f(0., 1., 0.), vec3f(1., 0., 0.), abs(N.y) > .9); let X = normalize(cross(up, N)); let Y = cross(N, X); let a = par.x * par.x; var c = vec3f(0.); var w = 0.; let K = u32(par.y);
 for (var i = 0u; i < K; i++) { let u1 = (f32(i) + .5) / par.y; let u2 = fract(f32(i) * .61803398875); let ct = sqrt((1. - u1) / (1. + (a * a - 1.) * u1)); let st = sqrt(1. - ct * ct); let ph = 6.2831853 * u2; let H = X * cos(ph) * st + Y * sin(ph) * st + N * ct; let L = 2. * dot(N, H) * H - N; let nl = dot(N, L); if (nl > 0.) { let D = a * a / (3.14159 * pow(ct * ct * (a * a - 1.) + 1., 2.)); let pdf = D * .25; let om = 1. / (par.y * pdf + 1e-4); let op = 4. * 3.14159 / (6. * 128. * 128.); let l = max(0., .5 * log2(om / op) + .7); c += min(textureSampleLevel(src, S, L, l).rgb, vec3f(60.)) * nl; w += nl; } }
 textureStore(o, g.xy, g.z, vec4f(c / max(w, 1e-4), 1.)); }`;
var SH = `
@group(0) @binding(0) var<storage, read_write> o: array<vec4f>;
@group(0) @binding(1) var src: texture_cube<f32>;
@group(0) @binding(2) var S: sampler;
@compute @workgroup_size(1) fn cs() { var c = array<vec3f, 9>(); let N = 512.; for (var i = 0.; i < N; i += 1.) { let z = 1. - 2. * (i + .5) / N; let r = sqrt(1. - z * z); let ph = 2.39996323 * i; let d = vec3f(r * cos(ph), z, r * sin(ph)); let l = min(textureSampleLevel(src, S, d, 3.).rgb, vec3f(60.)) * 4. * 3.14159265 / N;
  c[0] += l * .282095; c[1] += l * .488603 * d.y; c[2] += l * .488603 * d.z; c[3] += l * .488603 * d.x; c[4] += l * 1.092548 * d.x * d.y; c[5] += l * 1.092548 * d.y * d.z; c[6] += l * .315392 * (3. * d.z * d.z - 1.); c[7] += l * 1.092548 * d.x * d.z; c[8] += l * .546274 * (d.x * d.x - d.y * d.y); }
 let k = array<f32, 9>(3.141593, 2.094395, 2.094395, 2.094395, .785398, .785398, .785398, .785398, .785398); for (var i = 0; i < 9; i++) { o[i] = vec4f(mix(c[i] * k[i], o[i].rgb, select(0., .9, o[9].x > .5)), 0.); } o[9] = vec4f(1.); }`;
wgsl("shlight", `
fn irradiance(n: vec3f) -> vec3f { let a = SHB[0].rgb * .282095 + (SHB[1].rgb * n.y + SHB[2].rgb * n.z + SHB[3].rgb * n.x) * .488603 + (SHB[4].rgb * n.x * n.y + SHB[5].rgb * n.y * n.z + SHB[7].rgb * n.x * n.z) * 1.092548 + SHB[6].rgb * .315392 * (3. * n.z * n.z - 1.) + SHB[8].rgb * .546274 * (n.x * n.x - n.y * n.y); return max(a, vec3f(0.)); }
`);
var Sky = class {
  constructor(g0, bg0) {
    this.bg0 = bg0;
    const st = "st:rgba16float", S = G.samp.lin, f16 = "rgba16float";
    this.trans = tex("transmittance", f16, [256, 64], { st: 1 });
    this.multi = tex("multiscatter", f16, [32, 32], { st: 1 });
    this.view = tex("skyview", f16, [256, 144], { st: 1 });
    this.ap = tex("aerial", f16, [32, 32, 32], { st: 1, dim: "3d" });
    const nn = G.soft ? 64 : 128;
    this.noise = tex("cloudnoise", "rgba8unorm", [nn, nn, nn], { st: 1, dim: "3d" });
    this.domeN = G.soft ? 512 : 1024;
    this.dome = tex("clouddome", f16, [this.domeN, this.domeN], { st: 1 });
    this.env = tex("env", f16, [128, 128, 6], { st: 1, mips: 6, view: { dimension: "cube" } });
    this.raw = tex("envraw", f16, [128, 128, 6], { st: 1, mips: 6, view: { dimension: "cube" } });
    this.sh = buf("sh", 160, SB());
    const l1 = layout("c", st), l2 = layout("c", st, "tex", "s"), l3 = layout("c", st, "tex", "s", "tex"), l4 = layout("c", "st3:rgba16float", "tex", "s", "tex"), l5 = layout("c", "st3:rgba8unorm");
    const l6 = layout("c", st, "3d", "s", "tex", "s", "tex", "u"), l7 = layout("c", "sta:rgba16float", "tex", "tex", "s", "u"), l8 = layout("c", "sta:rgba16float", "cube", "s", "u"), l9 = layout("c", "rw", "cube", "s");
    this.p = { trans: compute("transmittance", { code: TRANS, groups: [g0, l1] }), multi: compute("multiscatter", { code: MULTI, groups: [g0, l2] }), view: compute("skyview", { code: VIEW, groups: [g0, l3] }), ap: compute("aerial", { code: AP, groups: [g0, l4] }), noise: compute("cloudnoise", { code: NOISE, groups: [l5] }), dome: compute("clouddome", { code: DOME, groups: [g0, l6] }), env: compute("env", { code: ENV, groups: [g0, l7] }), pref: compute("envpref", { code: PREF, groups: [l8] }), sh: compute("envsh", { code: SH, groups: [l9] }) };
    this.b = { trans: group(l1, this.trans), multi: group(l2, this.multi, this.trans, S), view: group(l3, this.view, this.trans, S, this.multi), ap: group(l4, this.ap, this.trans, S, this.multi), noise: group(l5, this.noise) };
    this.tiles = G.soft ? 1 : 64;
    this.tu = [];
    this.b.dome = [];
    const side = Math.sqrt(this.tiles);
    this.tsz = this.domeN / side;
    for (let i = 0; i < this.tiles; i++) {
      const u = buf("tile", 16, UB());
      this.tu.push(u);
      this.b.dome.push(group(l6, this.dome, this.noise, G.samp.rep, this.trans, S, this.view, u));
    }
    this.order = [...Array(this.tiles).keys()].map((i) => [i * 37 % this.tiles % side, i * 37 % this.tiles / side | 0]);
    this.envU = buf("envu", 16, UB());
    const v2 = (t, m) => t.createView({ dimension: "2d-array", baseMipLevel: m, mipLevelCount: 1 });
    this.b.env = group(l7, v2(this.raw, 0), this.view, this.dome, S, this.envU);
    this.b.rawMip = [];
    this.b.pref = [];
    this.pu = [];
    for (let m = 0; m < 6; m++) {
      const u = buf("pref", 16, UB(), new Float32Array([m / 5, m === 0 ? 1 : 48, 0, 0]));
      this.b.pref.push(group(l8, v2(this.env, m), this.raw, S, u));
    }
    this.b.sh = group(l9, this.sh, this.raw, S);
    this.once = false;
    this.k = 0;
    this.gc = [0.09, 0.1, 0.06];
    const lm = layout("c", "sta:rgba16float", "arr", "s");
    this.p.mip = compute("cubemip", { groups: [lm], code: `@group(0) @binding(0) var o: texture_storage_2d_array<rgba16float, write>; @group(0) @binding(1) var s: texture_2d_array<f32>; @group(0) @binding(2) var S: sampler;
     @compute @workgroup_size(8, 8) fn cs(@builtin(global_invocation_id) g: vec3u) { let n = vec2f(textureDimensions(o).xy); textureStore(o, g.xy, g.z, textureSampleLevel(s, S, (vec2f(g.xy) + .5) / n, g.z, 0.)); }` });
    for (let m = 1; m < 6; m++) this.b.rawMip.push(group(lm, v2(this.raw, m), v2(this.raw, m - 1), S));
  }
  // Called every frame. full = redo everything now (time jumps, first frame).
  run(enc, T, full) {
    const first = !this.once;
    if (first || full) this.airOld = void 0;
    let c = enc.beginComputePass({ label: "sky", timestampWrites: T.w("sky") });
    const d = (p, b, x, y, z = 1) => {
      c.setPipeline(p.p);
      c.setBindGroup(1, b);
      c.dispatchWorkgroups(x, y, z);
    };
    c.setBindGroup(0, this.bg0);
    if (first || this.airOld !== this.airKey) {
      d(this.p.trans, this.b.trans, 32, 8);
      d(this.p.multi, this.b.multi, 4, 4);
      this.airOld = this.airKey;
    }
    d(this.p.view, this.b.view, 32, 18);
    d(this.p.ap, this.b.ap, 8, 8, 8);
    if (first) {
      c.setPipeline(this.p.noise.p);
      c.setBindGroup(0, this.b.noise);
      const n = this.noise.width / 4;
      c.dispatchWorkgroups(n, n, n);
      c.setBindGroup(0, this.bg0);
      this.once = true;
    }
    const cnt = first || full ? this.tiles : 1;
    const w = Math.ceil(this.tsz / 8);
    c.setPipeline(this.p.dome.p);
    for (let i = 0; i < cnt; i++) {
      const j = this.k % this.tiles;
      const [x, y] = this.order[j];
      G.queue.writeBuffer(this.tu[j], 0, new Float32Array([x * this.tsz, y * this.tsz, this.domeN, (this.k / this.tiles | 0) % 8]));
      c.setBindGroup(1, this.b.dome[j]);
      c.dispatchWorkgroups(w, w);
      this.k++;
    }
    const step = this.step = ((this.step ?? -1) + 1) % 8;
    if (first || full || step === 0) {
      G.queue.writeBuffer(this.envU, 0, new Float32Array([...this.gc, 0]));
      d(this.p.env, this.b.env, 16, 16, 6);
      for (let m = 1; m < 6; m++) {
        const n = Math.ceil((128 >> m) / 8);
        c.setPipeline(this.p.mip.p);
        c.setBindGroup(0, this.b.rawMip[m - 1]);
        c.dispatchWorkgroups(n, n, 6);
      }
    }
    const run = (m) => {
      const n = Math.ceil((128 >> m) / 8);
      c.setPipeline(this.p.pref.p);
      c.setBindGroup(0, this.b.pref[m]);
      c.dispatchWorkgroups(n, n, 6);
    };
    if (first || full) for (let m = 0; m < 6; m++) run(m);
    else if (step >= 1 && step <= 6) run(step - 1);
    if (first || full || step === 7) {
      if (first || full) {
        c.end();
        enc.clearBuffer(this.sh);
        c = enc.beginComputePass({ label: "sh" });
      }
      c.setPipeline(this.p.sh.p);
      c.setBindGroup(0, this.b.sh);
      c.dispatchWorkgroups(1);
    }
    c.end();
  }
};

// src/gfx/passes.js
var FSV = `struct FS { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> FS { let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return FS(vec4f(q * 2. - 1., 0., 1.), vec2f(q.x, 1. - q.y)); }
`;
var HALFZ = `#include "frame"
@group(1) @binding(0) var D: texture_depth_2d;
` + FSV + `@fragment fn fs(v: FS) -> @location(0) f32 { let p = vec2i(v.p.xy) * 2; let m = vec2i(F.res.xy) - 1; let a = textureLoad(D, min(p, m), 0); let b = textureLoad(D, min(p + vec2i(1, 1), m), 0); let c = textureLoad(D, min(p + vec2i(1, 0), m), 0); let d = textureLoad(D, min(p + vec2i(0, 1), m), 0); let q = (i32(v.p.x) + i32(v.p.y)) & 1; let z = select(min(min(a, b), min(c, d)), max(max(a, b), max(c, d)), q == 1); return select(F.cam.w / z, 1e5, z <= 0.); }`;
var GTAO = `#include "frame"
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
var AOBLUR = `#include "frame"
@group(1) @binding(0) var A: texture_2d<f32>;
` + FSV + `@fragment fn fs(v: FS) -> @location(0) vec2f { let p = vec2i(v.p.xy); let m = vec2i(textureDimensions(A)) - 1; let c = textureLoad(A, p, 0).rg; var s = 0.; var w = 0.; for (var y = -2; y <= 1; y++) { for (var x = -2; x <= 1; x++) { let q = textureLoad(A, clamp(p + vec2i(x, y), vec2i(0), m), 0).rg; let k = exp(-abs(q.y - c.y) / (c.y * .03 + .02)); s += q.x * k; w += k; } } return vec2f(s / w, c.y); }`;
var RIDGE = `#include "frame"
@group(1) @binding(0) var HT: texture_2d<u32>;
` + FSV + `fn h(w: vec2f) -> f32 { let u = (w + 8192.) / 4. - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let m = vec2i(4095); let z = vec2i(0); let a = f32(textureLoad(HT, clamp(p, z, m), 0).r); let b = f32(textureLoad(HT, clamp(p + vec2i(1, 0), z, m), 0).r); let c = f32(textureLoad(HT, clamp(p + vec2i(0, 1), z, m), 0).r); let d = f32(textureLoad(HT, clamp(p + vec2i(1, 1), z, m), 0).r); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * .03125 - 64.; }
@fragment fn fs(v: FS) -> @location(0) f32 { let w = v.uv * 16384. - 8192.; let e = max(F.key.y, .012); let hl = length(F.key.xz); let d = F.key.xz / max(hl, 1e-3); let k = e / max(hl, 1e-3); var top = -100.; var t = 26.; for (var i = 0; i < 46; i++) { let q = w + d * t; if (max(abs(q.x), abs(q.y)) > 8190.) { break; } top = max(top, h(q) - t * k); t *= 1.135; if (t * k > 1850.) { break; } } return top; }`;
var LIGHT = `#include "frame"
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
fn contact(P: vec3f, N: vec3f, z: f32, rot: f32) -> f32 { if (z > 90.) { return 1.; } let len = min(.10 + z * .035, 1.6); let a = P + N * (.004 + z * .0012); let dt = len / 9.; for (var i = 0.; i < 9.; i += 1.) { let q = a + F.key.xyz * dt * (i + .35 + rot * .65); let c = F.vp * vec4f(q, 1.); let uv = c.xy / c.w * vec2f(.5, -.5) + .5; if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) { return 1.; } let d = textureLoad(DP, vec2i(uv * F.res.xy), 0); if (d <= 0.) { continue; } let sz = F.cam.w / d; let g = c.w - sz; if (g > .006 + z * .0016 && g < .28 + z * .02) { return smoothstep(.2, 1., i / 9.) * .7; } } return 1.; }
fn stars(d: vec3f) -> vec3f { if (d.y < 0.) { return vec3f(0.); } let a = F.time.x * .0004; let q = vec3f(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a), d.z) * 170.; let i = floor(q); let h = hash33(i); let f = q - i - .5 - (h - .5) * .6; let b = pow(h.x, 38.) * 9.; let s = b * exp(-dot(f, f) * 38.); let mw = pow(sat(1. - abs(dot(d, normalize(vec3f(.4, .35, -.75))))), 5.) * vn3(d * 7.) * .012; return (mix(vec3f(1., .8, .62), vec3f(.7, .82, 1.), h.y) * s + vec3f(.7, .75, 1.) * mw) * .06 * smoothstep(0., .22, d.y); }
@fragment fn fs(v: FS) -> @location(0) vec4f { let px = vec2i(v.p.xy); let d = textureLoad(DP, px, 0); let uv = v.uv; let ray = viewRay(uv);
 if (d <= 0.) { var c = skyColor(ray); let cl = textureSampleLevel(CD, LS, hemiUV(vec3f(ray.x, max(ray.y, .001), ray.z)), 0.).a; let day = F.sunE.w;
  let cs = dot(ray, F.sun.xyz); let disc = smoothstep(.99992, .999965, cs); c += F.keyC.rgb * select(0., 1., F.misc.y > .5) * disc * 900. * cl * smoothstep(-.02, .01, ray.y);
  let cm = dot(ray, F.moon.xyz); if (cm > .9997) { let r = sqrt(max(0., 1. - cm * cm)) / .0122; if (r < 1.) { let tx = textureSampleLevel(NZ, RS, ray.xz * 9. + .3, 2.).rg; c = mix(c, vec3f(1., .96, .88) * (.55 + .7 * tx.x) * sqrt(1. - r * r) * .42, cl); } }
  c += stars(ray) * cl * (1. - day); let f = textureSampleLevel(FG, LS, vec3f(uv, 1.), 0.); let fa = mix(1., f.a, smoothstep(.55, -.02, ray.y)); return vec4f(c * fa + f.rgb, 1.); }
 let P = clipToP(uv, d); let z = F.cam.w / d; let ga = textureLoad(RA, px, 0); let gn = textureLoad(RN, px, 0); let gm = textureLoad(RM, px, 0); let N = octD(gn.xy); let V = -normalize(P); var rough = clamp(gn.z, .045, 1.); let cls = i32(gn.w * 3. + .5); var alb = ga.rgb; let metal = gm.r;
 if (cls == 2) { let e = exp2(gm.g * 14. - 4.) * alb; let ap2 = textureSampleLevel(AP, LS, vec3f(uv, sqrt(z / 28000.)), 0.); let f2 = fogAt(uv, z); return vec4f((e * ap2.a + ap2.rgb) * f2.a + f2.rgb, 1.); }
 let rot = ignT(v.p.xy) * 6.2831853; let ao0 = aoAt(v.p.xy, z); let ao = min(ao0, ga.a); let skyv = mix(.25, 1., gm.a);
 // rain: porous ground darkens, everything gets a thin film
 let wet = F.wx.x; let up = sat(N.y); let film = wet * mix(.55, 1., up) * select(1., 0., cls == 2); alb *= mix(1., .52, film * gm.b); rough = mix(rough, max(.09, rough * .42), film * mix(.45, .85, 1. - gm.b * .5));
 let f0 = mix(vec3f(.04 * select(1., .6, cls == 1)), alb, metal); let dif = alb * (1. - metal); let nv = sat(dot(N, V));
 var c = vec3f(0.); let nl = dot(N, F.key.xyz); var sh = 0.; let kE = F.keyC.rgb * F.key.w;
 if (nl > 0. || cls == 1) { let bN = select(N, F.key.xyz, cls == 1); sh = sunShadow(P, bN, rot, 8); if (sh > 0.) { sh *= mix(contact(P, bN, z, fract(rot * .159 + .37)), 1., select(0., .35, cls == 1)); }
  let E = kE * sh; c += E * sat(nl) * (dif / PI + specL(N, V, F.key.xyz, f0, rough) * min(1., ga.a * 1.6));
  if (cls == 1) { let t = gm.g; let wrap = sat((nl + .45) / 1.45); let thru = pow(sat(dot(-V, F.key.xyz)), 5.) * 1.4 + .42; c += E * alb * vec3f(1.12, 1.1, .5) * (wrap * .10 + sat(-nl * .8 + .25) * thru * t * .42) * mix(.35, 1., ga.a); } }
 // sky light, bounce from the sunlit ground, and what the surface mirrors
 let bent = normalize(N + vec3f(0., .25, 0.)); let sky = irradiance(bent) * mix(skyv, 1., .15); let bounce = F.fogC.rgb * kE * sat(F.key.y + .12) * (.5 - .5 * N.y) * (.45 + .55 * sh) ; let ma = ao / (1. - (1. - ao) * luma(alb) * .9);
 c += dif / PI * (sky + bounce) * ma; if (cls == 1) { c += alb * gm.g * irradiance(-N) * .22 * ma; }
 let R0 = reflect(-V, N); let R = normalize(mix(R0, N, rough * rough * .6)); let hz = sat(1. + dot(R, N)); var spc = textureSampleLevel(ENV, LS, vec3f(R.x, max(R.y, -.06), R.z), rough * 5.).rgb * mix(1., skyv, .8); let sr = textureSampleLevel(SR, LS, uv, 0.); spc = mix(spc, sr.rgb, sr.a); let so = sat(pow(nv + ao, exp2(-16. * rough - 1.)) - 1. + ao); c += spc * envB(f0, rough, nv) * so * hz * hz;
 // lamps
 let ci = cluster(uv, z) * 25u; let cn = LI[ci]; for (var i = 1u; i <= cn; i++) { let l = LP[LI[ci + i]]; let q = lampAt(l, P); if (q.w > 1e-5) { let n2 = dot(N, q.xyz); var s2 = 1.; if (l.c.w > 1.5) { s2 = headShadow(P + N * .03); } let sc = select(sat(n2), sat(n2 * .6 + .4) * .8, cls == 1); c += l.c.rgb * q.w * s2 * (dif / PI * sc + specL(N, V, q.xyz, f0, max(rough, .12)) * sat(n2)) ; } }
 let ap = textureSampleLevel(AP, LS, vec3f(uv, sqrt(sat(z / 28000.))), 0.); c = c * ap.a + ap.rgb; let f = fogAt(uv, z); return vec4f(max(vec3f(0.), c * f.a + f.rgb), 1.); }
fn fogAt(uv: vec2f, z: f32) -> vec4f { return textureSampleLevel(FG, LS, vec3f(uv, sat(log2(1. + z * F.fogA.w) / F.fogB.w) - .5 / f32(textureDimensions(FG).z)), 0.); }
fn headShadow(P: vec3f) -> f32 { return 1.; }
fn aoAt(p: vec2f, z: f32) -> f32 { let h = p * .5 - .5; let i = floor(h); let f = h - i; var s = 0.; var w = 0.; for (var k = 0; k < 4; k++) { let o = vec2f(f32(k & 1), f32(k >> 1)); let q = textureLoad(AO, clamp(vec2i(i + o), vec2i(0), vec2i(textureDimensions(AO)) - 1), 0).rg; let b = mix(1. - f.x, f.x, o.x) * mix(1. - f.y, f.y, o.y) * exp(-abs(q.y - z) / (z * .02 + .01)) + 1e-4; s += q.x * b; w += b; } return s / w; }
`;
var FOG = `#include "frame"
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
@compute @workgroup_size(8, 8, 1) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = vec3f(textureDimensions(o)); let j = hash33(vec3f(vec2f(g.xy), F.time.z % 32.)); let uvz = (vec3f(g) + vec3f(.5, .5, j.z)) / sz; let uv = uvz.xy + (j.xy - .5) / sz.xy; let ray = viewRay(uv); let vz = dot(ray, -vec3f(F.view[0].z, F.view[1].z, F.view[2].z)); let z = zOf(uvz.z); let P = ray * z / max(vz, .1); let W = worldOf(P); let den = fogDensity(W, z); var L = vec3f(0.);
 if (den.w > 1e-7) { let s = hardShadow(P); let c = dot(ray, F.key.xyz); let ph = mix(hg(c, .72), hg(c, .1), .45); L = F.keyC.rgb * F.key.w * s * ph + (irradiance(vec3f(0., 1., 0.)) * .7 + irradiance(vec3f(0., -.2, 0.)) * .3) / (4. * PI) * 1.0;
  if (F.clus.x > 0. && z < 160.) { let ci = cluster(uv, z) * 25u; let n = min(LI[ci], 10u); for (var i = 1u; i <= n; i++) { let l = LP[LI[ci + i]]; let q = lampAt(l, P); L += l.c.rgb * q.w * hg(dot(ray, q.xyz), .45) * 1.0; } } L += vec3f(.7, .8, 1.) * F.wx2.z * .25; }
 var r = vec4f(L * den.rgb * den.w, den.w);
 let c2 = (vec3f(g) + .5) / sz; let zc = zOf(c2.z); let rc = viewRay(c2.xy); let vc = dot(rc, -vec3f(F.view[0].z, F.view[1].z, F.view[2].z)); let Pc = rc * zc / max(vc, .1); let q = F.pvp * vec4f(Pc, 1.); let hu = vec3f(q.xy / q.w * vec2f(.5, -.5) + .5, log2(1. + q.w * F.fogA.w) / F.fogB.w); if (F.dbg.w < .5 && q.w > 0. && all(hu > vec3f(0.)) && all(hu < vec3f(1.))) { let h = textureSampleLevel(H, LS, hu, 0.); r = mix(r, h, .9); }
 textureStore(o, g, r); }`;
var FOGI = `#include "frame"
@group(1) @binding(0) var o: texture_storage_3d<rgba16float, write>;
@group(1) @binding(1) var S: texture_3d<f32>;
fn zOf(k: f32) -> f32 { return (exp2(k * F.fogB.w) - 1.) / F.fogA.w; }
@compute @workgroup_size(8, 8, 1) fn cs(@builtin(global_invocation_id) g: vec3u) { let sz = textureDimensions(o); let ray = viewRay((vec2f(g.xy) + .5) / vec2f(sz.xy)); let vz = max(.1, dot(ray, -vec3f(F.view[0].z, F.view[1].z, F.view[2].z))); var a = vec4f(0., 0., 0., 1.); var pz = 0.; for (var k = 0u; k < sz.z; k++) { let z = zOf((f32(k) + 1.) / f32(sz.z)); let dt = (z - pz) / vz; pz = z; let s = textureLoad(S, vec3u(g.xy, k), 0); let t = exp(-s.a * dt); a = vec4f(a.rgb + a.a * (s.rgb - s.rgb * t) / max(s.a, 1e-7), a.a * t); textureStore(o, vec3u(g.xy, k), a); } }`;
var TAA = `#include "frame"
@group(1) @binding(0) var C: texture_2d<f32>;
@group(1) @binding(1) var H: texture_2d<f32>;
@group(1) @binding(2) var D: texture_depth_2d;
@group(1) @binding(3) var VL: texture_2d<f32>;
@group(1) @binding(4) var LS: sampler;
@group(1) @binding(5) var RX: texture_2d<f32>;
` + FSV + `
fn yc(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(.25, .5, .25)), dot(c, vec3f(.5, 0., -.5)), dot(c, vec3f(-.25, .5, -.25))); }
fn cy(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
fn tm(c: vec3f) -> vec3f { let e = c * F.time.w; return e / (1. + luma(e)); }
fn itm(c: vec3f) -> vec3f { return c / max(1e-3, 1. - luma(c)) / F.time.w; }
fn hist(uv: vec2f) -> vec4f { let s = F.out.xy; let p = uv * s - .5; let i = floor(p); let f = p - i; let w0 = f * (-.5 + f * (1. - .5 * f)); let w1 = 1. + f * f * (-2.5 + 1.5 * f); let w2 = f * (.5 + f * (2. - 1.5 * f)); let w3 = f * f * (-.5 + .5 * f); let w12 = w1 + w2; let t0 = (i - .5) / s; let t3 = (i + 2.5) / s; let t12 = (i + .5 + w2 / w12) / s;
 var r = textureSampleLevel(H, LS, vec2f(t12.x, t0.y), 0.) * w12.x * w0.y + textureSampleLevel(H, LS, vec2f(t0.x, t12.y), 0.) * w0.x * w12.y + textureSampleLevel(H, LS, t12, 0.) * w12.x * w12.y + textureSampleLevel(H, LS, vec2f(t3.x, t12.y), 0.) * w3.x * w12.y + textureSampleLevel(H, LS, vec2f(t12.x, t3.y), 0.) * w12.x * w3.y; let w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y; return r / w; }
@fragment fn fs(v: FS) -> @location(0) vec4f { let uv = v.uv; let ip = uv * F.res.xy + F.jit.xy; let ic = floor(ip); let m = vec2i(F.res.xy) - 1; let sc = F.out.x * F.res.z; var s = vec3f(0.); var w = 0.; var m1 = vec3f(0.); var m2 = vec3f(0.); var mw = 0.; var mn = vec3f(1e9); var mx = vec3f(-1e9); var bd = -1.; var bp = vec2i(ic); var near = 0.;
 for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let q = clamp(vec2i(ic) + vec2i(x, y), vec2i(0), m); let c = yc(tm(min(textureLoad(C, q, 0).rgb, vec3f(4000.)))); let d = (vec2f(q) + .5 - ip); let dd = dot(d, d); let k = exp(-dd * 2.29 * min(sc, 1.6)); s += c * k; w += k; let kb = exp(-dd * .5); m1 += c * kb; m2 += c * c * kb; mw += kb; mn = min(mn, c); mx = max(mx, c); near = max(near, exp(-dd * 2.29 * sc * sc)); let z = textureLoad(D, q, 0); if (z > bd) { bd = z; bp = q; } } }
 let cur = s / w; m1 /= mw; m2 /= mw; let sd = sqrt(max(vec3f(0.), m2 - m1 * m1)); let vl = textureLoad(VL, bp, 0).rg; var vel = vec2f(0.); if (vl.x < 100.) { vel = vl; } else { let P = clipToP((vec2f(bp) + .5) * F.res.zw, max(bd, 1e-7)); let q = F.pvp * vec4f(P, 1.); let c0 = F.vpNJ * vec4f(P, 1.); vel = (c0.xy / c0.w - q.xy / q.w) * vec2f(.5, -.5); }
 let hu = uv - vel; let off = any(hu < vec2f(0.)) || any(hu > vec2f(1.)); if (off || F.dbg.w > .5) { return vec4f(itm(cy(cur)), 0.); } let h = hist(hu); let rx = textureLoad(RX, vec2i(ic), 0).r; let mv = length(vel * F.out.xy); let g = mix(1.35, .85, sat(mv * .04)) ; let lo = max(mn, m1 - sd * g); let hi = min(mx, m1 + sd * g); let hy = yc(tm(max(h.rgb, vec3f(0.)))); let hc = clamp(hy, min(lo, cur), max(hi, cur)); let clip = sat(length(hy - hc) * 6. / (sd.x * 2. + .05));
 var age = min(h.a + 1., 24.); var a = max(1. / (age + 1.), .055) * mix(.32, 1., near) ; a = max(a, sat(mv * .0016) * .12); a = mix(a, .4, sat(rx) * .8); a = max(a, clip * .06); let o = mix(hc, cur, a); return vec4f(max(vec3f(0.), itm(cy(o))), mix(age, age * .8, clip)); }`;
var DOWN = `@group(0) @binding(0) var T: texture_2d<f32>;
@group(0) @binding(1) var S: sampler;
@group(0) @binding(2) var<uniform> U: vec4f;
` + FSV + `
@fragment fn fs(v: FS) -> @location(0) vec4f { let o = 1. / vec2f(textureDimensions(T)); let uv = v.uv; let a = textureSampleLevel(T, S, uv + o * vec2f(-1., -1.), 0.).rgb; let b = textureSampleLevel(T, S, uv + o * vec2f(1., -1.), 0.).rgb; let c = textureSampleLevel(T, S, uv + o * vec2f(-1., 1.), 0.).rgb; let d = textureSampleLevel(T, S, uv + o, 0.).rgb; let e = textureSampleLevel(T, S, uv, 0.).rgb;
 if (U.x > 0.) { let k = vec3f(.2126, .7152, .0722) * U.x; let wa = 1. / (1. + dot(a, k)); let wb = 1. / (1. + dot(b, k)); let wc = 1. / (1. + dot(c, k)); let wd = 1. / (1. + dot(d, k)); let we = 1. / (1. + dot(e, k)) * 2.; return vec4f((a * wa + b * wb + c * wc + d * wd + e * we) / (wa + wb + wc + wd + we), 1.); }
 let l = textureSampleLevel(T, S, uv + o * vec2f(-2., 0.), 0.).rgb + textureSampleLevel(T, S, uv + o * vec2f(2., 0.), 0.).rgb + textureSampleLevel(T, S, uv + o * vec2f(0., -2.), 0.).rgb + textureSampleLevel(T, S, uv + o * vec2f(0., 2.), 0.).rgb; return vec4f((a + b + c + d) * .15 + e * .2 + l * .05, 1.); }
@fragment fn up(v: FS) -> @location(0) vec4f { let o = U.yz; var c = vec3f(0.); for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { c += textureSampleLevel(T, S, v.uv + vec2f(f32(x), f32(y)) * o, 0.).rgb * f32((2 - abs(x)) * (2 - abs(y))) / 16.; } } return vec4f(c * (1. - U.w), U.w); }`;
var EXPO = `
@group(0) @binding(0) var T: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> E: array<f32>;
@group(0) @binding(2) var<uniform> U: vec4f; // speed, target, min, max
@compute @workgroup_size(1) fn cs() { let n = textureDimensions(T); var s = 0.; var w = 0.; for (var y = 0u; y < n.y; y++) { for (var x = 0u; x < n.x; x++) { let uv = (vec2f(f32(x), f32(y)) + .5) / vec2f(n) - vec2f(.5, .58); let k = exp(-dot(uv, uv) * 5.); s += log2(max(1e-6, dot(textureLoad(T, vec2u(x, y), 0).rgb, vec3f(.2126, .7152, .0722)))) * k; w += k; } } let a = exp2(s / w); let e = clamp(U.y / a, U.z, U.w); let old = E[0]; E[0] = select(old * pow(e / old, U.x), e, old <= 0. || U.x >= 1.); E[1] = a; }`;
var POST = `#include "frame"
@group(1) @binding(0) var T: texture_2d<f32>;
@group(1) @binding(1) var B: texture_2d<f32>;
@group(1) @binding(2) var D: texture_depth_2d;
@group(1) @binding(3) var VL: texture_2d<f32>;
@group(1) @binding(4) var<storage, read> E: array<f32>;
@group(1) @binding(5) var LS: sampler;
@group(1) @binding(6) var NZ: texture_2d<f32>;
@group(1) @binding(7) var RS: sampler;
@group(1) @binding(8) var<uniform> G: array<vec4f, 6>; // lift, gamma, gain, sat/contrast/vignette/grain, blur/ca/drops/fade, speed centre
` + FSV + `
fn agx(c: vec3f) -> vec3f { let m = mat3x3f(.842479062253094, .0423282422610123, .0423756549057051, .0784335999999992, .878468636469772, .0784336, .0792237451477643, .0791661274605434, .879142973793104); var v = m * max(c, vec3f(1e-9)); v = clamp((log2(v) + 12.47393) / 16.5, vec3f(0.), vec3f(1.)); let x2 = v * v; let x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + .4298 * x2 + .1191 * v - .00232; }
fn agxOut(c: vec3f) -> vec3f { let m = mat3x3f(1.19687900512017, -.0528968517574562, -.0529716355144438, -.0980208811401368, 1.15190312990417, -.0980434501171241, -.0990297440797205, -.0989611768448433, 1.15107367264116); return m * c; }
fn velAt(uv: vec2f) -> vec2f { let p = vec2i(uv * F.res.xy); let vl = textureLoad(VL, p, 0).rg; if (vl.x < 100.) { return vl; } let z = max(textureLoad(D, p, 0), 1e-7); let P = clipToP((vec2f(p) + .5) * F.res.zw, z); let q = F.pvp * vec4f(P, 1.); let c0 = F.vpNJ * vec4f(P, 1.); return (c0.xy / c0.w - q.xy / q.w) * vec2f(.5, -.5); }
@fragment fn fs(v: FS) -> @location(0) vec4f { var uv = v.uv; let asp = F.out.x * F.out.w; let ct = uv - .5; var drop = 0.;
 if (G[4].z > .01) { for (var k = 0; k < 2; k++) { let s = select(9., 17., k == 1); let gr = vec2f(asp, 1.) * s; var q = v.uv * gr; let id0 = floor(q.x); q.y -= F.time.x * (.12 + .5 * hash12(vec2f(id0, f32(k)))) * (.4 + .6 * F.wx.z); let id = floor(q); let h = hash33(vec3f(id, f32(k) * 7. + 1.)); if (h.z < .34 * G[4].z) { let r = (.10 + .22 * h.x); let o = fract(q) - .5 - (h.xy - .5) * .5; let d = length(o * vec2f(1., .8)); if (d < r) { let n = o / r; uv += -n * (1. - sqrt(max(0., 1. - dot(n, n)))) * .05 * smoothstep(r, r * .7, d); drop = max(drop, smoothstep(r, r * .8, d)); } } } }
 let vel = velAt(v.uv) * G[4].x; var ml = length(vel * F.out.xy); let mv = vel * min(1., F.out.y * .035 / max(ml, 1e-3)); var c = vec3f(0.);
 if (ml > 1.5) { let r = ignT(v.p.xy) - .5; for (var i = 0; i < 7; i++) { let t = (f32(i) + r) / 7. - .43; c += textureSampleLevel(T, LS, uv + mv * t, 0.).rgb; } c /= 7.; } else { c = textureSampleLevel(T, LS, uv, 0.).rgb; let o = F.out.zw; let nb = textureSampleLevel(T, LS, uv + vec2f(o.x, 0.), 0.).rgb + textureSampleLevel(T, LS, uv - vec2f(o.x, 0.), 0.).rgb + textureSampleLevel(T, LS, uv + vec2f(0., o.y), 0.).rgb + textureSampleLevel(T, LS, uv - vec2f(0., o.y), 0.).rgb; let shp = c + (c - nb * .25) * .32; c = clamp(shp, c * .72, c * 1.32); }
 let ca = G[4].y * dot(ct, ct); if (ca > .0002) { c.r = textureSampleLevel(T, LS, uv + ct * ca, 0.).r; c.b = textureSampleLevel(T, LS, uv - ct * ca, 0.).b; }
 let bl = textureSampleLevel(B, LS, uv, 0.).rgb; c = mix(c, bl, G[5].x); c *= E[0]; let vg = 1. - G[3].z * smoothstep(.25, 1.05, length(ct * vec2f(1.15, 1.)) * 1.35); c *= vg;
 // grade in the wide space, then the film curve
 c *= G[2].rgb; var l = agx(c); l = max(vec3f(0.), l + G[0].rgb * (1. - l)); l = pow(l, G[1].rgb); l = mix(vec3f(.42), l, G[3].y); let y = dot(l, vec3f(.2126, .7152, .0722)); l = mix(vec3f(y), l, G[3].x); var s = agxOut(l); let n = hash12(v.p.xy + (F.time.z % 61.) * 7.7) - .5; s += n * G[3].w * (1. - y * .6); s = clamp(s, vec3f(0.), vec3f(1.)) * G[4].w; return vec4f(s + (hash12(v.p.yx + 3.1) - .5) / 255., 1.); }`;

// src/gfx/renderer.js
init_textures();
var MAXL = 256;
var CLX = 16;
var CLY = 9;
var CLZ = 24;
var CSTR = 25;
var HALTON = (() => {
  const h = (i, b) => {
    let f = 1, r = 0;
    while (i > 0) {
      f /= b;
      r += f * (i % b);
      i = i / b | 0;
    }
    return r;
  };
  return Array.from({ length: 32 }, (_, i) => [h(i + 1, 2) - 0.5, h(i + 1, 3) - 0.5]);
})();
var Renderer = class {
  constructor(canvas2) {
    this.canvas = canvas2;
    this.T = new Timers();
    this.frame = 0;
    this.things = [];
    this.q = { scale: 0.5, out: 1, shadow: 2048, ao: 1, fog: 1, ssr: 1, blur: 1 };
    this.cam = { pos: [0, 100, 0], fwd: [0, 0, -1], up: [0, 1, 0], fov: 60 * Math.PI / 180, near: 0.08 };
    this.prev = null;
    this.lampList = [];
    this.env = { sun: [0, 1, 0], sunE: [1, 1, 1], exposure: 0.2 };
    this.g0 = layout("vfc", "u");
    this.gLV = layout("v", "u");
    this.fb = buf("frame", Frame.size, UB());
    this.bg0 = group(this.g0, this.fb);
    this.sky = new Sky(this.g0, this.bg0);
    this.noise = this.makeNoise();
    const S = this.q.shadow;
    this.sm = tex("shadows", DEPTH, [S, S, 4], { rt: 1, view: { dimension: "2d-array" } });
    this.smv = [0, 1, 2, 3].map((i) => this.sm.createView({ dimension: "2d", baseArrayLayer: i, arrayLayerCount: 1 }));
    this.cas = [15, 52, 180, 640].map((r, i) => ({ r, i, ub: buf("cascade" + i, 64, UB()), every: [1, 1, 2, 6][i], M: null }));
    this.cas.forEach((c) => c.bg = group(this.gLV, c.ub));
    this.ridge = tex("ridge", "r16float", [1024, 1024], { rt: 1 });
    this.lp = buf("lamps", MAXL * 64, SB());
    this.li = buf("clusters", CLX * CLY * CLZ * CSTR * 4, SB());
    this.lpA = new Float32Array(MAXL * 16);
    this.liA = new Uint32Array(CLX * CLY * CLZ * CSTR);
    this.ex = buf("exposure", 16, SB() | GPUBufferUsage.COPY_SRC);
    this.exU = buf("exu", 16, UB());
    this.postU = buf("postu", 96, UB());
    this.black = tex("black", "rgba8unorm", [1, 1]);
    G.queue.writeTexture({ texture: this.black }, new Uint8Array(4), {}, [1, 1]);
    const fs = (n, code, targets, l, x = {}) => render(n, { groups: [this.g0, l], code, targets, ...x });
    const L = this.L = {
      hz: layout("f", "dep"),
      ao: layout("f", "nof", "tex"),
      aob: layout("f", "nof"),
      ridge: layout("f", "uint"),
      light: layout("f", "tex", "tex", "tex", "dep", "nof", "deparr", "tex", "cube", "tex", "tex", "3d", "3d", "tex", "tex", "ro", "ro", "ro", "s", "cmp", "sn", "s"),
      fog: layout("c", "st3:rgba16float", "3d", "deparr", "tex", "3d", "ro", "ro", "ro", "s", "cmp", "sn", "s", "uint"),
      fogi: layout("c", "st3:rgba16float", "3d"),
      taa: layout("f", "tex", "tex", "dep", "nof", "s", "tex"),
      down: layout("f", "tex", "s", "u"),
      ex: layout("c", "nof", "rw", "u"),
      post: layout("f", "tex", "tex", "dep", "nof", "ro", "s", "tex", "s", "u")
    };
    this.p = {
      hz: fs("half depth", HALFZ, ["r32float"], L.hz),
      ao: fs("gtao", GTAO, ["rg16float"], L.ao),
      aob: fs("ao blur", AOBLUR, ["rg16float"], L.aob),
      ridge: fs("ridge shadow", RIDGE, ["r16float"], L.ridge),
      light: fs("light", LIGHT, [G.hdr], L.light),
      fog: compute("fog", { code: FOG, groups: [this.g0, L.fog] }),
      fogi: compute("fog sum", { code: FOGI, groups: [this.g0, L.fogi] }),
      taa: fs("upscale", TAA, ["rgba16float"], L.taa),
      down: render("bloom down", { code: DOWN, groups: [L.down], targets: [G.hdr] }),
      up: render("bloom up", { code: DOWN, fs: "up", groups: [L.down], targets: [{ format: G.hdr, blend: { color: { srcFactor: "one", dstFactor: "src-alpha", operation: "add" }, alpha: { srcFactor: "zero", dstFactor: "one" } } }] }),
      ex: compute("exposure", { code: EXPO, groups: [L.ex] }),
      post: fs("film", POST, [G.format], L.post)
    };
    this.grade = { lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], sat: 1.12, con: 1.06, vig: 0.5, grain: 0.02, blur: 1, ca: 4e-3, drops: 0, fade: 1, bloom: 0.06, key: 0.16, emin: 4e-3, emax: 30, espeed: 0.05 };
    this.resize(true);
  }
  makeNoise() {
    const n = G.soft ? 256 : 512, d = new Uint8Array(n * n * 4), R = rng(5), layer = (seed) => {
      const out = new Float32Array(n * n);
      let amp = 1, tot = 0;
      for (let f = 4; f <= n / 4; f *= 2) {
        const g = new Float32Array(f * f), q = rng(seed * 31 + f);
        for (let i = 0; i < f * f; i++) g[i] = q();
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
          const u = x / n * f, v = y / n * f, i = u | 0, j = v | 0, a2 = u - i, b2 = v - j, s = a2 * a2 * (3 - 2 * a2), t2 = b2 * b2 * (3 - 2 * b2), i1 = (i + 1) % f, j1 = (j + 1) % f;
          out[y * n + x] += amp * lerp(lerp(g[j * f + i], g[j * f + i1], s), lerp(g[j1 * f + i], g[j1 * f + i1], s), t2);
        }
        tot += amp;
        amp *= 0.55;
      }
      let lo = 9, hi = -9;
      for (const v of out) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      return out.map((v) => (v - lo) / (hi - lo));
    };
    const a = layer(1), b = layer(2);
    for (let i = 0; i < n * n; i++) {
      d[i * 4] = a[i] * 255;
      d[i * 4 + 1] = b[i] * 255;
      d[i * 4 + 2] = R() * 255;
      d[i * 4 + 3] = R() * 255;
    }
    const t = tex("noise", "rgba8unorm", [n, n], { rt: 1, mips: true });
    G.queue.writeTexture({ texture: t }, d, { bytesPerRow: n * 4 }, [n, n]);
    this.noiseMips = () => {
      const e = G.device.createCommandEncoder(), j = mipmaps(e, t, [0], Math.log2(n) + 1, "rgba8unorm");
      return pipelinesReady().then(() => {
        j();
        G.queue.submit([e.finish()]);
      });
    };
    return t;
  }
  resize(force) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.q.out, cw = this.canvas.clientWidth || innerWidth, ch = this.canvas.clientHeight || innerHeight, W = Math.max(64, Math.round(cw * dpr)), H = Math.max(64, Math.round(ch * dpr)), w = Math.max(64, Math.round(W * this.q.scale / 2) * 2), h = Math.max(64, Math.round(H * this.q.scale / 2) * 2);
    if (!force && W === this.W && H === this.H && w === this.w && h === this.h) return;
    const outCh = W !== this.W || H !== this.H;
    Object.assign(this, { W, H, w, h });
    if (outCh) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    for (const k of ["ra", "rn", "rm", "rv", "dep", "hz", "ao", "aob", "hdr", "rx", "ssr", "ssrb"]) this[k] && this[k].destroy();
    const t = (n, f, s, o) => tex(n, f, s, { rt: 1, ...o });
    this.ra = t("g albedo", GB_FORMATS[0], [w, h]);
    this.rn = t("g normal", GB_FORMATS[1], [w, h]);
    this.rm = t("g material", GB_FORMATS[2], [w, h]);
    this.rv = t("g motion", GB_FORMATS[3], [w, h]);
    this.dep = t("depth", DEPTH, [w, h], { src: 1 });
    this.hz = t("half z", "r32float", [w >> 1, h >> 1]);
    this.ao = t("ao", "rg16float", [w >> 1, h >> 1]);
    this.aob = t("ao b", "rg16float", [w >> 1, h >> 1]);
    this.hdr = t("light", G.hdr, [w, h], { src: 1 });
    this.rx = t("reactive", "r8unorm", [w, h]);
    this.ssr = t("ssr", "rgba16float", [w >> 1, h >> 1]);
    this.ssrb = t("ssr b", "rgba16float", [w >> 1, h >> 1]);
    if (outCh || force) {
      this.hist && this.hist.forEach((x) => x.destroy());
      this.bloom && this.bloom.forEach((x) => x.destroy());
      this.hist = [0, 1].map((i) => t("history" + i, "rgba16float", [W, H], { src: 1 }));
      this.bloom = [];
      let a = W >> 1, b = H >> 1;
      for (let i = 0; i < 7 && b > 3; i++) {
        this.bloom.push(t("bloom" + i, G.hdr, [a, b]));
        a = Math.max(2, a >> 1);
        b = Math.max(2, b >> 1);
      }
      this.reset = true;
    }
    if (!this.fogA) {
      const fz = G.soft ? [80, 45, 48] : [160, 90, 64];
      this.fogA = [0, 1].map((i) => tex("fog" + i, "rgba16float", fz, { st: 1, dim: "3d" }));
      this.fogI = tex("fog sum", "rgba16float", fz, { st: 1, dim: "3d" });
      this.fz = fz;
    }
    this.bind();
  }
  bind() {
    if (!this.terrain || !this.terrain.ht) return;
    const L = this.L, S = G.samp, b = this.b = {};
    b.hz = group(L.hz, this.dep);
    b.ao = group(L.ao, this.hz, this.rn);
    b.aob = group(L.aob, this.ao);
    b.ridge = group(L.ridge, this.terrain.ht);
    b.light = group(L.light, this.ra, this.rn, this.rm, this.dep, this.aob, this.sm, this.ridge, this.sky.env, this.sky.view, this.sky.dome, this.sky.ap, this.fogI, this.ssrOn ? this.ssrb : this.black, this.noise, this.sky.sh, this.lp, this.li, S.lin, S.cmp, S.near, S.rep);
    b.fog = [0, 1].map((i) => group(L.fog, this.fogA[i], this.fogA[1 - i], this.sm, this.ridge, this.sky.noise, this.sky.sh, this.lp, this.li, S.lin, S.cmp, S.near, S.rep, this.terrain.ht));
    b.fogi = [0, 1].map((i) => group(L.fogi, this.fogI, this.fogA[i]));
    b.taa = [0, 1].map((i) => group(L.taa, this.hdr, this.hist[1 - i], this.dep, this.rv, S.lin, this.rx));
    this.bu = this.bloom.map((t, i) => buf("bu", 16, UB(), new Float32Array([i === 0 ? 1 : 0, 0, 0, 0])));
    this.buU = this.bloom.map((t, i) => buf("buu", 16, UB(), new Float32Array([0, 1.1 / t.width, 1.1 / t.height, 0.58])));
    b.down = [0, 1].map((k) => this.bloom.map((t, i) => group(L.down, i ? this.bloom[i - 1] : this.hist[k], S.lin, this.bu[i])));
    b.up = this.bloom.map((t, i) => group(L.down, t, S.lin, this.buU[i]));
    b.ex = group(L.ex, this.bloom[Math.min(5, this.bloom.length - 1)], this.ex, this.exU);
    b.post = [0, 1].map((i) => group(L.post, this.hist[i], this.bloom[0], this.dep, this.rv, this.ex, S.lin, this.noise, S.rep, this.postU));
    for (const t of this.things) t.bind && t.bind(this);
  }
  setCamera(c) {
    Object.assign(this.cam, c);
  }
  // Fill the frame constants. e = everything about sky, light and weather (see world/weather.js)
  constants(e, dt) {
    const c = this.cam, asp = this.w / this.h, back = V.mul(V.norm(c.fwd), -1), R = V.norm(V.cross(c.up, back)), Up = V.cross(back, R), view = M.view(R, Up, back), proj = M.persp(c.fov, asp, c.near), vpNJ = M.mul(proj, view);
    const n = 8 * Math.ceil((this.W / this.w) ** 2), j = this.noJit ? [0, 0] : HALTON[this.frame % Math.min(32, n)], jx = j[0] * 2 / this.w, jy = -j[1] * 2 / this.h, vp = vpNJ.slice();
    for (let i = 0; i < 4; i++) {
      vp[i * 4] += jx * vp[i * 4 + 3];
      vp[i * 4 + 1] += jy * vp[i * 4 + 3];
    }
    const pv = this.prev && !this.reset ? this.prev : { vp: vpNJ, pos: c.pos }, d = V.sub(c.pos, pv.pos), T = M.id();
    T[12] = d[0];
    T[13] = d[1];
    T[14] = d[2];
    const hi = c.pos.map((x) => Math.round(x * 16) / 16);
    this.right = R;
    this.upv = Up;
    this.back = back;
    this.vpNJ = vpNJ;
    this.view = view;
    Frame.set("vp", vp);
    Frame.set("vpNJ", vpNJ);
    Frame.set("pvp", M.mul(pv.vp, T));
    Frame.set("ivp", M.inv(vp));
    Frame.set("ivpNJ", M.inv(vpNJ));
    Frame.set("view", view);
    Frame.set("cam", [...c.pos, c.near]);
    Frame.set("camHi", [...hi, 0]);
    Frame.set("camLo", [...V.sub(c.pos, hi), 0]);
    Frame.set("camD", [...d, 0]);
    Frame.set("res", [this.w, this.h, 1 / this.w, 1 / this.h]);
    Frame.set("out", [this.W, this.H, 1 / this.W, 1 / this.H]);
    Frame.set("jit", [j[0], j[1], 0, 0]);
    Frame.set("time", [e.t % 3600, dt, this.frame % 1024, e.exposure]);
    for (const k of ["sun", "sunE", "moon", "moonE", "key", "keyC", "wind", "wx", "wx2", "air", "fogA", "fogB", "fogC", "cloud", "season", "car", "carF"]) if (e[k]) Frame.set(k, e[k]);
    const th = Math.tan(c.fov / 2);
    Frame.set("misc", [th, e.sunUp ? 1 : 0, th * asp, 0]);
    Frame.set("clus", [CLX, CLY, CLZ, CLZ / Math.log2(400)]);
    Frame.set("dbg", [0, 0, 0, this.reset ? 1 : 0]);
    this.prev = { vp: vpNJ, pos: [...c.pos] };
    const m = vpNJ, pl2 = (a, s) => {
      const p = [m[3] + s * m[a], m[7] + s * m[4 + a], m[11] + s * m[8 + a], m[15] + s * m[12 + a]], l = Math.hypot(p[0], p[1], p[2]);
      return p.map((x) => x / l);
    };
    this.planes = [pl2(0, 1), pl2(0, -1), pl2(1, 1), pl2(1, -1)];
    const L = V.norm(e.key.slice(0, 3)), Lr = V.norm(V.cross(Math.abs(L[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], L)), Lu = V.cross(L, Lr), S = this.q.shadow;
    for (const k of this.cas) {
      k.due = !k.M || this.reset || (this.frame + k.i) % k.every === 0 || V.dot(k.L, L) < 0.99995;
      if (k.due) {
        const f = V.mul(c.fwd, k.i === 0 ? k.r * 0.35 : k.r * 0.62), ctr = V.add(c.pos, [f[0], f[1] * 0.5, f[2]]), px = 2 * k.r / S, u = Math.round(V.dot(ctr, Lr) / px) * px, v = Math.round(V.dot(ctr, Lu) / px) * px, w = V.dot(ctr, L), zf = Math.max(60, k.r * 1.6), zn = k.i === 3 ? 900 : k.i === 2 ? 500 : 220;
        Object.assign(k, { L, Lr, Lu, u, v, w, zn, zf, M: 1, px });
      }
      const q = c.pos, ax = (A, s, o) => [A[0] * s, A[1] * s, A[2] * s, (V.dot(A, q) - o) * s], x = ax(k.Lr, 0.5 / k.r, k.u), y = ax(k.Lu, -0.5 / k.r, k.v), rg = k.zn + k.zf, z = ax(k.L, 1 / rg, k.w - k.zf);
      const sm = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, x[3] + 0.5, y[3] + 0.5, z[3], 1]);
      Frame.set("sh", sm, k.i * 16);
      Frame.set("shP", [k.r * 2, k.px, 1 / S, rg], k.i * 4);
      if (k.due) {
        const a = new Float32Array([2 * x[0], -2 * y[0], z[0], 0, 2 * x[1], -2 * y[1], z[1], 0, 2 * x[2], -2 * y[2], z[2], 0, 2 * x[3], -2 * y[3], z[3], 1]);
        G.queue.writeBuffer(k.ub, 0, a);
        k.mat = a;
        const p2 = (r, s) => {
          const v = [s * a[r], s * a[4 + r], s * a[8 + r], 1 + s * a[12 + r]], l = Math.hypot(v[0], v[1], v[2]);
          return v.map((t) => t / l);
        };
        k.planes = [p2(0, 1), p2(0, -1), p2(1, 1), p2(1, -1)];
      }
    }
    this.lamps();
    G.queue.writeBuffer(this.fb, 0, Frame.data);
    const g = this.grade;
    G.queue.writeBuffer(this.postU, 0, new Float32Array([...g.lift, 0, ...g.gamma.map((x) => 1 / x), 0, ...g.gain, 0, g.sat, g.con, g.vig, g.grain, g.blur * this.q.blur * (dt > 0 ? clamp(0.55 / 60 / dt, 0.15, 1) : 0), g.ca, g.drops, g.fade, g.bloom, 0, 0, 0]));
    G.queue.writeBuffer(this.exU, 0, new Float32Array([this.reset ? 1 : 1 - Math.exp(-dt / g.espeed / 12), g.key, g.emin, g.emax]));
  }
  // sort lamps into view boxes on the CPU; a few hundred lamps cost well under a millisecond
  lamps() {
    const L = this.lampList, A = this.lpA, I = this.liA, c = this.cam, N2 = CLX * CLY * CLZ;
    I.fill(0);
    if (!L.length) {
      G.queue.writeBuffer(this.li, 0, I);
      return;
    }
    for (const l of L) {
      const d = V.sub(l.p, c.pos);
      l.z = -V.dot(d, this.back);
      l.d2 = V.dot(d, d);
    }
    let list = L.filter((l) => l.z > -l.r && l.z - l.r < 400);
    if (list.length > MAXL) list = list.sort((a, b) => a.d2 / a.r - b.d2 / b.r).slice(0, MAXL);
    const th = Math.tan(c.fov / 2), asp = this.w / this.h, sl = (z) => clamp(Math.log2(Math.max(z, 1)) * CLZ / Math.log2(400), 0, CLZ - 1) | 0;
    list.forEach((l, i) => {
      const o = i * 16, d = V.sub(l.p, c.pos);
      A.set([d[0], d[1], d[2], l.r, l.c[0], l.c[1], l.c[2], l.kind || 0, ...l.dir || [0, -1, 0], l.cos ?? -1, l.soft || 8, 0, 0, 0], o);
      const x = V.dot(d, this.right), y = V.dot(d, this.upv), z = l.z, r = l.r, z0 = sl(z - r), z1 = sl(z + r);
      for (let k = z0; k <= z1; k++) {
        const zz = k === 0 ? 0.05 : 2 ** (k * Math.log2(400) / CLZ), zf = 2 ** ((k + 1) * Math.log2(400) / CLZ), zn = Math.max(zz, Math.min(zf, Math.max(z - r, 0.05)));
        const ext = (p, t) => {
          const a = (p - r) / t, b = (p + r) / t;
          return [Math.min(a / zn, a / zf), Math.max(b / zn, b / zf)];
        }, [xa, xb] = ext(x, th * asp), [ya, yb] = ext(y, th);
        if (xa > 1 || xb < -1 || ya > 1 || yb < -1) continue;
        const X0 = clamp((xa * 0.5 + 0.5) * CLX, 0, CLX - 1) | 0, X1 = clamp((xb * 0.5 + 0.5) * CLX, 0, CLX - 1) | 0, Y0 = clamp((0.5 - yb * 0.5) * CLY, 0, CLY - 1) | 0, Y1 = clamp((0.5 - ya * 0.5) * CLY, 0, CLY - 1) | 0;
        for (let yy = Y0; yy <= Y1; yy++) for (let xx = X0; xx <= X1; xx++) {
          const q = ((k * CLY + yy) * CLX + xx) * CSTR, n = I[q];
          if (n < CSTR - 1) {
            I[q + 1 + n] = i;
            I[q] = n + 1;
          }
        }
      }
    });
    G.queue.writeBuffer(this.lp, 0, A, 0, list.length * 16);
    G.queue.writeBuffer(this.li, 0, I);
    this.lampN = list.length;
  }
  draw(e, dt) {
    this.resize();
    this.T.active = this.frame % 4 === 0;
    this.T.begin();
    this.constants(e, dt);
    const D = G.device, T = this.T, full = this.reset || e.jump, ter = this.terrain;
    const pl2 = this.plist ||= new Float32Array(4096);
    let n = ter.select(this.cam.pos, this.planes, pl2, 0), o = n;
    const cs = this.cas.filter((k) => k.due);
    for (const k of cs) {
      k.t0 = o;
      k.tn = ter.select(this.cam.pos, k.planes, pl2, o, k.i === 3 ? 0.4 : 0.7);
      o += k.tn;
    }
    G.queue.writeBuffer(ter.patch, 0, pl2, 0, o * 4);
    let enc = D.createCommandEncoder();
    for (const t of this.things) t.prepare && t.prepare(enc, this, e, dt);
    this.sky.gc = e.groundCol || this.sky.gc;
    this.sky.airKey = e.air[0].toFixed(2);
    this.sky.run(enc, T, full);
    const pass = (name, views, bg, pipe, o2 = {}) => {
      const r = enc.beginRenderPass({ label: name, colorAttachments: views.map((v) => ({ view: v.v || v, loadOp: o2.load || "clear", storeOp: "store", clearValue: [0, 0, 0, 0] })), timestampWrites: T.w(name) });
      r.setPipeline(pipe.p);
      r.setBindGroup(0, this.bg0);
      r.setBindGroup(1, bg);
      if (o2.sc) r.setScissorRect(...o2.sc);
      r.draw(3);
      r.end();
    };
    {
      const K = 32, i = this.frame % K;
      pass("ridge", [this.ridge], this.b.ridge, this.p.ridge, full ? {} : { load: "load", sc: [0, i * (1024 / K), 1024, 1024 / K] });
    }
    for (const k of cs) {
      const r = enc.beginRenderPass({ label: "shadow" + k.i, colorAttachments: [], depthStencilAttachment: { view: this.smv[k.i], depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" }, timestampWrites: T.w("shadow") });
      r.setBindGroup(0, this.bg0);
      r.setBindGroup(2, k.bg);
      ter.draw(r, k.t0, k.tn, ter.shp);
      for (const t of this.things) t.shadow && t.shadow(r, this, k);
      r.end();
    }
    {
      const r = enc.beginRenderPass({ label: "gbuffer", colorAttachments: [this.ra, this.rn, this.rm, this.rv].map((t, i) => ({ view: t.v, loadOp: "clear", storeOp: "store", clearValue: i === 3 ? [3e4, 3e4, 0, 0] : [0, 0, 0, 0] })), depthStencilAttachment: { view: this.dep.v, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" }, timestampWrites: T.w("scene") });
      r.setBindGroup(0, this.bg0);
      for (const t of this.things) t.gbuffer && t.gbuffer(r, this);
      ter.draw(r, 0, n, ter.pipe);
      r.end();
    }
    pass("ao", [this.hz], this.b.hz, this.p.hz);
    pass("ao", [this.ao], this.b.ao, this.p.ao);
    pass("ao", [this.aob], this.b.aob, this.p.aob);
    {
      const c = enc.beginComputePass({ label: "fog", timestampWrites: T.w("fog") }), i = this.frame & 1;
      c.setPipeline(this.p.fog.p);
      c.setBindGroup(0, this.bg0);
      c.setBindGroup(1, this.b.fog[i]);
      c.dispatchWorkgroups(Math.ceil(this.fz[0] / 8), Math.ceil(this.fz[1] / 8), this.fz[2]);
      c.setPipeline(this.p.fogi.p);
      c.setBindGroup(1, this.b.fogi[i]);
      c.dispatchWorkgroups(Math.ceil(this.fz[0] / 8), Math.ceil(this.fz[1] / 8));
      c.end();
    }
    for (const t of this.things) t.beforeLight && t.beforeLight(enc, this, e);
    pass("light", [this.hdr], this.b.light, this.p.light);
    for (const t of this.things) t.afterLight && t.afterLight(enc, this, e);
    {
      const r = enc.beginRenderPass({ label: "forward", colorAttachments: [{ view: this.hdr.v, loadOp: "load", storeOp: "store" }, { view: this.rx.v, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }], depthStencilAttachment: { view: this.dep.v, depthReadOnly: true }, timestampWrites: T.w("forward") });
      r.setBindGroup(0, this.bg0);
      for (const t of this.things) t.forward && t.forward(r, this);
      r.end();
    }
    const h = this.frame & 1;
    this.cur = h;
    pass("upscale", [this.hist[h]], this.b.taa[h], this.p.taa);
    this.bloom.forEach((t, i) => {
      const r = enc.beginRenderPass({ colorAttachments: [{ view: t.v, loadOp: "clear", storeOp: "store" }], timestampWrites: T.w("bloom") });
      r.setPipeline(this.p.down.p);
      r.setBindGroup(0, this.b.down[h][i]);
      r.draw(3);
      r.end();
    });
    {
      const c = enc.beginComputePass();
      c.setPipeline(this.p.ex.p);
      c.setBindGroup(0, this.b.ex);
      c.dispatchWorkgroups(1);
      c.end();
    }
    for (let i = this.bloom.length - 2; i >= 0; i--) {
      const r = enc.beginRenderPass({ colorAttachments: [{ view: this.bloom[i].v, loadOp: "load", storeOp: "store" }], timestampWrites: T.w("bloom") });
      r.setPipeline(this.p.up.p);
      r.setBindGroup(0, this.b.up[i + 1]);
      r.draw(3);
      r.end();
    }
    const target = this.capture || G.ctx.getCurrentTexture();
    pass("film", [target.createView()], this.b.post[h], this.p.post);
    T.end(enc);
    G.queue.submit([enc.finish()]);
    T.after && T.after();
    this.frame++;
    this.reset = false;
    return target;
  }
  // read the finished picture back (photo mode, tests)
  async shot() {
    const t = G.device.createTexture({ size: [this.W, this.H], format: G.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }), W = this.W, H = this.H, row = Math.ceil(W * 4 / 256) * 256, b = G.device.createBuffer({ size: row * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), h = this.frame + 1 & 1, enc = G.device.createCommandEncoder();
    const r = enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: "clear", storeOp: "store" }] });
    r.setPipeline(this.p.post.p);
    r.setBindGroup(0, this.bg0);
    r.setBindGroup(1, this.b.post[h]);
    r.draw(3);
    r.end();
    enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [W, H]);
    G.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const s = new Uint8Array(b.getMappedRange()), im = new ImageData(W, H), sw = G.format.startsWith("bgra");
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * row + x * 4, k = (y * W + x) * 4;
      im.data[k] = s[i + (sw ? 2 : 0)];
      im.data[k + 1] = s[i + 1];
      im.data[k + 2] = s[i + (sw ? 0 : 2)];
      im.data[k + 3] = 255;
    }
    b.unmap();
    t.destroy();
    b.destroy();
    const c = new OffscreenCanvas(W, H);
    c.getContext("2d").putImageData(im, 0, 0);
    return c;
  }
};

// src/world/data.js
var N = 4096;
var CELL = 4;
var HALF = 8192;
var APRON = 5;
var gun = async (u, tick) => {
  const r = await fetch(u);
  if (!r.ok) throw new Error(u + " " + r.status);
  const ds = new DecompressionStream("gzip");
  return new Uint8Array(await new Response(r.body.pipeThrough(ds)).arrayBuffer());
};
async function loadHeights(base) {
  const b = await gun(base + "height.bin"), n = N, T = n * n, H = new Uint16Array(T);
  let p = 0;
  for (let i = 0; i < n; i++) {
    const up = p - n;
    let L = i ? H[up] : 0, C = L;
    for (let j = 0; j < n; j++, p++) {
      const z = b[p] | b[T + p] << 8, e = z >>> 1 ^ -(z & 1);
      let pr;
      if (i === 0) pr = L;
      else {
        const t = H[up + j];
        pr = C >= (L > t ? L : t) ? L < t ? L : t : C <= (L < t ? L : t) ? L > t ? L : t : L + t - C;
        C = t;
      }
      L = H[p] = pr + (e << 16 >> 16) & 65535;
    }
  }
  return H;
}
var World = class {
  constructor(base = "data/") {
    this.base = base;
  }
  async load(H) {
    this.H = H || await loadHeights(this.base);
    const [meta, rb] = await Promise.all([fetch(this.base + "world.json").then((r) => r.json()), gun(this.base + "roads.bin")]);
    this.meta = meta;
    const tot = meta.roads.reduce((a, r) => a + r.n, 0), I = new Int32Array(rb.buffer, 0, tot * 3), K = rb.subarray(tot * 12);
    let o = 0;
    this.roads = [];
    for (const [id, m] of meta.roads.entries()) {
      const P = new Float64Array(m.n * 3);
      let a = 0, b = 0, c = 0;
      for (let i = 0; i < m.n; i++) {
        a += I[(o + i) * 3];
        b += I[(o + i) * 3 + 1];
        c += I[(o + i) * 3 + 2];
        P[i * 3] = a / 100;
        P[i * 3 + 1] = b / 100;
        P[i * 3 + 2] = c / 100;
      }
      this.roads.push(this.curve(id, m, P, K.subarray(o, o + m.n)));
      o += m.n;
    }
    this.index();
    return this;
  }
  curve(id, m, P, K) {
    const n = m.n, S = (n - 1) * 3 + 1, r = { id, name: m.name, cls: m.cls, reg: m.reg, hw: m.hw, sh: m.sh, n: S, ds: 2, nodes: m.nodes, x: new Float64Array(S), y: new Float32Array(S), z: new Float64Array(S), tx: new Float32Array(S), tz: new Float32Array(S), k: new Float32Array(S), e: new Float32Array(S), s: new Float32Array(S), kind: new Uint8Array(S) };
    const at = (i, c) => P[clamp(i, 0, n - 1) * 3 + c];
    for (let i = 0; i < S; i++) {
      const j = Math.min(n - 2, i / 3 | 0), t = i / 3 - j;
      for (const [c, a] of [[0, r.x], [1, r.y], [2, r.z]]) {
        const p0 = at(j - 1, c), p1 = at(j, c), p2 = at(j + 1, c), p3 = at(j + 2, c);
        a[i] = 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
      }
      r.kind[i] = K[Math.min(n - 1, Math.round(i / 3))];
    }
    for (let i = 0; i < S; i++) {
      const a = Math.max(0, i - 1), b = Math.min(S - 1, i + 1), dx = r.x[b] - r.x[a], dz = r.z[b] - r.z[a], l = Math.hypot(dx, dz) || 1;
      r.tx[i] = dx / l;
      r.tz[i] = dz / l;
      if (i) r.s[i] = r.s[i - 1] + Math.hypot(r.x[i] - r.x[i - 1], r.z[i] - r.z[i - 1]);
    }
    const k0 = new Float32Array(S);
    for (let i = 1; i < S - 1; i++) {
      const c = r.tx[i - 1] * r.tz[i + 1] - r.tz[i - 1] * r.tx[i + 1];
      k0[i] = Math.asin(clamp(c, -1, 1)) / Math.max(0.5, r.s[i + 1] - r.s[i - 1]);
    }
    const W = 5;
    for (let i = 0; i < S; i++) {
      let a = 0, w = 0;
      for (let j = -W; j <= W; j++) {
        const q = clamp(i + j, 0, S - 1), g = 1 - Math.abs(j) / (W + 1);
        a += k0[q] * g;
        w += g;
      }
      r.k[i] = a / w;
    }
    const mx = m.cls === "high" ? 0.05 : m.cls === "gravel" || m.cls === "dirt" ? 0.035 : 0.068;
    for (let i = 0; i < S; i++) r.e[i] = mx * Math.tanh(r.k[i] * 46);
    r.len = r.s[S - 1];
    return r;
  }
  index() {
    this.bk = /* @__PURE__ */ new Map();
    for (const r of this.roads) for (let i = 0; i < r.n; i += 2) {
      const cx = Math.floor(r.x[i] / 32), cz = Math.floor(r.z[i] / 32), key = cx * 4096 + cz;
      let l = this.bk.get(key);
      if (!l) this.bk.set(key, l = []);
      l.push(r.id, i);
    }
  }
  // plain ground, exactly as the triangles of the terrain mesh run
  ground(x, z) {
    const u = clamp((x + HALF) / CELL - 0.5, 0, N - 1.001), v = clamp((z + HALF) / CELL - 0.5, 0, N - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, p = j * N + i, H = this.H, h10 = H[p + 1], h01 = H[p + N];
    const q = a + b < 1 ? H[p] + (h10 - H[p]) * a + (h01 - H[p]) * b : H[p + N + 1] + (h01 - H[p + N + 1]) * (1 - a) + (h10 - H[p + N + 1]) * (1 - b);
    return q / 32 - 64;
  }
  // closest road; y picks the deck when one road runs over another
  near(x, z, R = 30, y) {
    let best = null, bd = R * R, cx = Math.floor(x / 32), cz = Math.floor(z / 32), w = Math.ceil(R / 32);
    for (let a = -w; a <= w; a++) for (let b = -w; b <= w; b++) {
      const l = this.bk.get((cx + a) * 4096 + cz + b);
      if (l) for (let k = 0; k < l.length; k += 2) {
        const r2 = this.roads[l[k]], i2 = l[k + 1], dx = x - r2.x[i2], dz = z - r2.z[i2];
        let d = dx * dx + dz * dz;
        if (y !== void 0) {
          const dy = y - r2.y[i2];
          if (dy < -2.5) d += 400;
          else if (dy > 6) d += 100;
        }
        if (d < bd) {
          bd = d;
          best = best || {};
          best.r = r2;
          best.i = i2;
        }
      }
    }
    if (!best) return null;
    const r = best.r;
    let i = best.i, bestT = 0, bu = 0, bd2 = 1e18, bi = i;
    for (let j = Math.max(0, i - 2); j < Math.min(r.n - 1, i + 2); j++) {
      const ex = r.x[j + 1] - r.x[j], ez = r.z[j + 1] - r.z[j], l2 = ex * ex + ez * ez || 1, t = clamp(((x - r.x[j]) * ex + (z - r.z[j]) * ez) / l2), px = x - r.x[j] - ex * t, pz = z - r.z[j] - ez * t, d = px * px + pz * pz;
      if (d < bd2) {
        bd2 = d;
        bi = j;
        bestT = t;
        const tx = lerp(r.tx[j], r.tx[j + 1], t), tz = lerp(r.tz[j], r.tz[j + 1], t);
        bu = Math.sign(-tz * px + tx * pz) * Math.sqrt(d);
      }
    }
    return { r, i: bi, t: bestT, u: bu, s: lerp(r.s[bi], r.s[bi + 1], bestT), f: bi + bestT };
  }
  deck(r, i, t, u) {
    const y = lerp(r.y[i], r.y[i + 1], t), e = lerp(r.e[i], r.e[i + 1], t), c = Math.max(-r.hw - 0.4, Math.min(r.hw + 0.4, u));
    return y - e * u - 0.017 * Math.abs(c) * (1 - Math.min(1, Math.abs(e) * 16));
  }
  at(r, s, u = 0) {
    let i = clamp(s / r.len * (r.n - 1), 0, r.n - 1.001) | 0;
    while (i > 0 && r.s[i] > s) i--;
    while (i < r.n - 2 && r.s[i + 1] < s) i++;
    const t = clamp((s - r.s[i]) / (r.s[i + 1] - r.s[i] || 1)), tx = lerp(r.tx[i], r.tx[i + 1], t), tz = lerp(r.tz[i], r.tz[i + 1], t);
    return { x: lerp(r.x[i], r.x[i + 1], t) - tz * u, z: lerp(r.z[i], r.z[i + 1], t) + tx * u, y: this.deck(r, i, t, u), tx, tz, k: r.k[i], i, t };
  }
  // Where a wheel would touch: { y, on: 'road' | 'side' | 'land', road, u, s }
  surface(x, z, y) {
    const g = this.ground(x, z), n = this.near(x, z, 16, y);
    if (!n) return { y: g, on: "land" };
    const r = n.r, half = r.hw + r.sh, au = Math.abs(n.u), kd = r.kind[n.i], over = y === void 0 || y > this.deck(r, n.i, n.t, 0) - 3;
    if (au <= half + (kd ? 0.6 : 0) && (over || kd === 0)) return { y: this.deck(r, n.i, n.t, n.u), on: au <= r.hw + 0.15 ? "road" : "side", road: r, u: n.u, s: n.s, near: n, kind: kd };
    if (kd === 0 && au < half + APRON) {
      const ed = this.deck(r, n.i, n.t, Math.sign(n.u) * half) - 0.03;
      return { y: lerp(ed, g, smooth(0, 1, (au - half) / APRON)), on: "land", road: r, u: n.u, s: n.s, near: n };
    }
    return { y: g, on: "land", road: r, u: n.u, s: n.s, near: n };
  }
};

// src/gfx/terrain.js
init_gpu();
init_textures();
var Q = 32;
var LEAF = 128;
var LODS = 7;
wgsl("heights", `
fn hAt(i: vec2i) -> f32 { return f32(textureLoad(HT, clamp(i, vec2i(0), vec2i(4095)), 0).r) * .03125 - 64.; }
fn hGrid(w: vec2f) -> f32 { let u = (w + 8192.) * .25 - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let a = hAt(p); let b = hAt(p + vec2i(1, 0)); let c = hAt(p + vec2i(0, 1)); let d = hAt(p + vec2i(1, 1)); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
fn hTri(w: vec2f) -> f32 { let u = (w + 8192.) * .25 - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let b = hAt(p + vec2i(1, 0)); let c = hAt(p + vec2i(0, 1)); if (f.x + f.y < 1.) { let a = hAt(p); return a + (b - a) * f.x + (c - a) * f.y; } let d = hAt(p + vec2i(1, 1)); return d + (c - d) * (1. - f.x) + (b - d) * (1. - f.y); }
fn hFar(w: vec2f) -> f32 { let u = (w / 65536. + .5) * 256. - .5; let i = floor(u); let f = u - i; let p = vec2i(i); let z = vec2i(0); let m = vec2i(255); let a = f32(textureLoad(FT, clamp(p, z, m), 0).r); let b = f32(textureLoad(FT, clamp(p + vec2i(1, 0), z, m), 0).r); let c = f32(textureLoad(FT, clamp(p + vec2i(0, 1), z, m), 0).r); let d = f32(textureLoad(FT, clamp(p + vec2i(1, 1), z, m), 0).r); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * .03125 - 64.; }
fn hWorld(w: vec2f) -> f32 { let o = max(abs(w.x), abs(w.y)) - 8186.; if (o <= 0.) { return hGrid(w); } let e = hGrid(clamp(w, vec2f(-8188.), vec2f(8188.))); let k = smoothstep(0., 1800., length(max(abs(w) - 8186., vec2f(0.)))); return mix(e, hFar(w), k); }
`);
wgsl("groundmat", `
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
 let red = g2.b; let snowLine = mix(1550., 640., g3.b) + (n2.x - .5) * 160.; let winter = F.wx.w;
 let sn = sat(smoothstep(-60., 120., W.y - snowLine) * smoothstep(.62, .25, slope) + winter * smoothstep(.7, .35, slope + (n3.x - .5) * .3) * smoothstep(.02, .5, winter * 1.3 - (1. - g3.r) * .4 + (n2.y - .5) * .5 + .15));
 let rock = smoothstep(.20, .34, slope + (nn - .5) * .16 + red * .03 + g1.r * -.05); let salt = g2.g; let sand = g2.r * (1. - salt); let field = g1.b; let forest = sat((g1.r - .12) * 1.5 + (n2.y - .5) * .5) * (1. - verge * .5); let lush = g1.g;
 // base: grass, tinted by season and dryness
 let sea = F.season; let gsum = vec3f(.86, 1.02, .52); let gspr = vec3f(.98, 1.18, .5); let gaut = vec3f(1.5, 1.12, .48); let gwin = vec3f(1.25, 1.02, .66); let gt = gspr * sea.x + gsum * sea.y + gaut * sea.z + gwin * sea.w; let dryT = vec3f(2.4, 1.78, .92);
 var m = Mix(vec3f(.08), vec3f(0.), .9, 1., 0., 0.); let gl = layT(${"0"}, w, dx, dy, .36, far); let gtint = mix(dryT, gt, sat(lush * 1.3 - .15 + (n2.x - .5) * .6)) * (.78 + .44 * n1.y) * (.86 + .28 * n3.y);
 m.al = gl.a.rgb * gtint; m.nt = wn(gl.n.xy, .9); m.ro = gl.n.z; m.ao = gl.n.w; m.h = .5 + gl.a.a * .4;
 if (forest > .02) { let l = layT(1, w, dx, dy, .42, far); blend(&m, l, forest * .95, mix(vec3f(.95, .95, .8), vec3f(.62, .78, .42), sat(n2.y * 1.6 - .5) * .6), wn(l.n.xy, 1.1)); }
 let dirt = sat(smoothstep(.1, .2, slope + (n3.x - .5) * .14) * .75 * (1. - rock) + smoothstep(.62, .75, n2.x) * .45 * (1. - forest * .6) + field * .5 * (1. - lush * .3) + verge * .55 * smoothstep(.35, .6, n3.y + verge * .4)); if (dirt > .02) { let l = layT(5, w, dx, dy, .4, far); blend(&m, l, dirt * .8, mix(vec3f(1.), vec3f(1.9, 1.05, .62), red), wn(l.n.xy, 1.)); }
 if (sand > .02) { let l = layT(7, w, dx, dy, .24, far); blend(&m, l, sand * (.75 + .3 * n2.x), mix(vec3f(.92, .95, 1.), vec3f(1.05, .82, .62), red), wn(l.n.xy, .8)); }
 if (verge > .02) { let l = layT(4, w, dx, dy, .62, far); blend(&m, l, sat(verge * 1.5 - .45 + (n3.x - .5) * .7) * .9, mix(vec3f(.62, .58, .52), vec3f(.95, .6, .42), red * .8), wn(l.n.xy, 1.2)); }
 if (rock > .02) { // cliffs: pick a side to project from, per pixel; the time filter blends them
  let a = abs(N0); let sx = pow(a, vec3f(4.)); let r = ignT(px); let tot = sx.x + sx.z + sx.y; var u = W.zy; var ux = dWx.zy; var uy = dWy.zy; var ax = 0; if (r > sx.x / tot) { u = W.xy; ux = dWx.xy; uy = dWy.xy; ax = 1; } if (r > (sx.x + sx.z) / tot) { u = W.xz; ux = dWx.xz; uy = dWy.xz; ax = 2; } if (ax < 2) { u.y = -u.y; ux.y = -ux.y; uy.y = -uy.y; }
  let kind = select(2, 3, n1.x + (n2.x - .5) * .3 > .56 && red < .4); let l = layT(kind, u, ux, uy, select(.115, .19, kind == 3), far * .8); let q = l.n.xy * 2. - 1.; var nt = vec3f(0.); if (ax == 0) { nt = vec3f(0., q.y, q.x); } else if (ax == 1) { nt = vec3f(q.x, q.y, 0.); } else { nt = vec3f(q.x, 0., -q.y); }
  let band = sin(W.y * .42 + n2.x * 3. + n1.x * 5.) * .5 + .5; let band2 = sin(W.y * 1.9 + n2.y * 4.) * .5 + .5; let rr = mix(vec3f(2.6, 1.08, .56), vec3f(3.1, 1.6, .95), band) * (.82 + .3 * band2); let grey = mix(vec3f(.92, .9, .84), vec3f(.7, .72, .64), n2.y) * mix(vec3f(1.), vec3f(.82, .92, .66), sat(forest * .8 + lush * .3) * smoothstep(.62, .3, slope));
  blend(&m, l, rock * 1.25, mix(grey, rr, sat(red * 1.6)), nt * 1.35); }
 if (salt > .02) { let l = layT(8, w, dx, dy, .105, far * .7); blend(&m, l, salt * 1.4, vec3f(1.) * (.9 + .14 * n1.y), wn(l.n.xy, 1.)); }
 if (sn > .02) { let l = layT(6, w, dx, dy, .3, far); blend(&m, l, sn * 1.6, vec3f(1.), wn(l.n.xy, .55)); }
 // far away the forest is drawn as a dark, bumpy roof of trees
 let canopy = smoothstep(.25, .6, g1.r) * smoothstep(1500., 2600., dist) * (1. - rock * .6) * (1. - salt); if (canopy > 0.) { let cn = textureSampleLevel(NZ, RS, W.xz * .043, 0.).rg; let fg = F.season; let cc = (vec3f(.022, .042, .017) * (fg.x + fg.y) + vec3f(.05, .036, .014) * fg.z + vec3f(.04, .045, .04) * fg.w) * (.6 + .9 * cn.x); m.al = mix(m.al, mix(cc, vec3f(.75), winter * .55), canopy); m.nt = mix(m.nt, vec3f(cn.x - .5, 0., cn.y - .5) * 1.1, canopy); m.ro = mix(m.ro, .95, canopy); m.ao = mix(m.ao, .75, canopy); }
 let N = normalize(N0 + m.nt * mix(1., .55, far)); let wetdark = 0.; return pack(sat3(m.al), m.ao, N, sat(m.ro), 0., 0., 0., mix(.9, .35, rock) * (1. - sn) * (1. - salt * .6), g3.r); }
`);
var HEAD = `#include "frame"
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
@group(1) @binding(13) var<uniform> HOLE: array<vec4f, 8>;
#include "heights"
`;
var VERT = `
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) w: vec2f, @location(2) y: f32 }
fn place(vi: u32, ii: u32) -> vec3f { let t = PT[ii]; var g = vec2f(f32(vi % 33u), f32(vi / 33u)); var st = t.z / 32.; if (t.w < 0.) { g = floor(g * .5); st *= 2.; } var w = t.xy + g * st; let h0 = hWorld(w); let P0 = relOf(vec3f(w.x, h0, w.y)); let d = length(vec3f(P0.x, P0.y, P0.z)); let R = abs(t.w); let k = sat((d / R - .72) / .25); if (k > 0.) { let od = fract(g * .5) * 2.; w -= od * st * k; return vec3f(w.x, hWorld(w), w.y); } return vec3f(w.x, h0, w.y); }
`;
var CODE = HEAD + '#include "groundmat"\n' + VERT + `
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let w = place(vi, ii); let P = relOf(w); return V(F.vp * vec4f(P, 1.), P, w.xz, w.y); }
fn holes(W: vec3f) -> bool { for (var i = 0; i < 4; i++) { let a = HOLE[i * 2]; let b = HOLE[i * 2 + 1]; if (b.w > 0.) { let d = W - a.xyz; let l = dot(d.xz, b.xy); let s = dot(d.xz, vec2f(-b.y, b.x)); if (l > -b.w && l < a.w && abs(s) < b.z && d.y < 7.4 && d.y > -1.) { return true; } } } return false; }
fn macroN(w: vec2f, dist: f32) -> vec3f { let uv = (w + 8192.) / 16384.; let t = textureSample(NT, LS, uv); if (max(abs(uv.x - .5), abs(uv.y - .5)) < .4995) { let q = (t.xy * 2. - 1.); return normalize(vec3f(q.x, sqrt(max(.02, 1. - dot(q, q))), q.y)); } let e = 200.; return normalize(vec3f(hWorld(w - vec2f(e, 0.)) - hWorld(w + vec2f(e, 0.)), 2. * e, hWorld(w - vec2f(0., e)) - hWorld(w + vec2f(0., e)))); }
@fragment fn fs(v: V) -> GB { let W = vec3f(v.w.x, v.y, v.w.y); if (holes(W)) { discard; } let N = macroN(v.w, length(v.P)); return groundMat(v.P, W, N, 0., v.p.xy); }`;
var SHADOW = HEAD + VERT + `
@group(2) @binding(0) var<uniform> LV: mat4x4f;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f { return LV * vec4f(relOf(place(vi, ii)), 1.); }`;
var Terrain = class {
  constructor(world) {
    this.w = world;
    this.vis = [];
  }
  async load(R, arrays) {
    const D = G.device;
    this.ht = tex("height", "r16uint", [4096, 4096], { view: {} });
    G.queue.writeTexture({ texture: this.ht }, this.w.H, { bytesPerRow: 8192 }, [4096, 4096]);
    const far = new Uint16Array(await (await fetch(this.w.base + "far.bin")).arrayBuffer());
    this.ft = tex("far", "r16uint", [256, 256]);
    G.queue.writeTexture({ texture: this.ft }, far, { bytesPerRow: 512 }, [256, 256]);
    const l = layout("f", "uint"), p = render("normals", { groups: [l], targets: ["rgb10a2unorm"], code: `@group(0) @binding(0) var H: texture_2d<u32>; fn h(p: vec2i) -> f32 { return f32(textureLoad(H, clamp(p, vec2i(0), vec2i(4095)), 0).r) * .03125; }
     @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2. - 1., f32(i & 2u) * 2. - 1., 0., 1.); }
     @fragment fn fs(@builtin(position) q: vec4f) -> @location(0) vec4f { let p = vec2i(q.xy); let a = h(p + vec2i(-1, -1)); let b = h(p + vec2i(0, -1)); let c = h(p + vec2i(1, -1)); let d = h(p + vec2i(-1, 0)); let f = h(p + vec2i(1, 0)); let g = h(p + vec2i(-1, 1)); let e = h(p + vec2i(0, 1)); let i = h(p + vec2i(1, 1)); let n = normalize(vec3f((a + 2. * d + g - c - 2. * f - i) / 8., 4., (a + 2. * b + c - g - 2. * e - i) / 8.)); return vec4f(n.xz * .5 + .5, .5, 1.); }` });
    this.nt = tex("tnormal", "rgb10a2unorm", [4096, 4096], { rt: 1, mips: 11 });
    this.np = p;
    this.nl = l;
    const u = this.w.base;
    [this.m1, this.m2, this.m3] = await Promise.all(["ground1", "ground2", "ground3"].map((n) => loadTex(n, u + n + ".avif", false, { nomip: 1 })));
    this.patch = buf("patches", 1024 * 16, SB());
    this.hole = buf("holes", 128, GPUBufferUsage.UNIFORM);
    const ix = new Uint16Array(Q * Q * 6);
    let k = 0;
    for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
      const a = j * 33 + i;
      ix[k++] = a;
      ix[k++] = a + 33;
      ix[k++] = a + 1;
      ix[k++] = a + 1;
      ix[k++] = a + 33;
      ix[k++] = a + 34;
    }
    this.ib = buf("grid", ix.byteLength, IB(), ix);
    this.ni = k;
    const L = this.layout = layout("vf", "uint", "uint", "ro", "tex", "arr", "arr", "tex", "tex", "tex", "tex", "s", "s", "s", "u");
    this.arr = arrays;
    this.bg = group(L, this.ht, this.ft, this.patch, this.nt, arrays.ga, arrays.gn, this.m1, this.m2, this.m3, R.noise, G.samp.ani, G.samp.lin, G.samp.rep, this.hole);
    this.pipe = render("terrain", { groups: [R.g0, L], code: CODE, targets: GB_STATIC, depth: {}, cull: "back" });
    this.shp = render("terrain shadow", { groups: [R.g0, L, R.gLV], code: SHADOW, depth: { bias: -2, slope: -2.2 }, cull: "none" });
  }
  bakeNormals() {
    const enc = G.device.createCommandEncoder();
    let r = enc.beginRenderPass({ colorAttachments: [{ view: this.nt.createView({ mipLevelCount: 1 }), loadOp: "clear", storeOp: "store" }] });
    r.setPipeline(this.np.p);
    r.setBindGroup(0, group(this.nl, this.ht));
    r.draw(3);
    r.end();
    return enc;
  }
  // choose patches around the camera; returns [first, count] into the patch list for the view and for each shadow slice
  select(cam, planes, out, base, bias = 1) {
    const R0 = 330 * bias, list = out;
    let n = base;
    const H = this.w.H;
    const range = (l) => R0 * (1 << l), root = LEAF << LODS - 1;
    const mm = this.minmax ||= this.buildMinMax();
    const visit = (x, z, size, l) => {
      const [lo, hi] = mm(x, z, size), dx = Math.max(x - cam[0], 0, cam[0] - x - size), dz = Math.max(z - cam[2], 0, cam[2] - z - size), dy = Math.max(lo - cam[1], 0, cam[1] - hi), d = Math.hypot(dx, dy, dz);
      if (l > 0 && d > range(l) && l < LODS - 1) return false;
      if (planes) {
        const cx = x + size / 2 - cam[0], cy = (lo + hi) / 2 - cam[1], cz = z + size / 2 - cam[2], ex = size / 2 + 4, ey = (hi - lo) / 2 + 2;
        for (const p of planes) if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -(Math.abs(p[0]) * ex + Math.abs(p[1]) * ey + Math.abs(p[2]) * ex)) return true;
      }
      if (l > 0 && d < range(l - 1)) {
        const h = size / 2;
        for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) if (!visit(x + a * h, z + b * h, h, l - 1)) add(x + a * h, z + b * h, h, l, true);
        return true;
      }
      add(x, z, size, l, false);
      return true;
    };
    const add = (x, z, size, l, half) => {
      if (n >= 1023) return;
      if (planes) {
        const [lo, hi] = mm(x, z, size);
        const cx = x + size / 2 - cam[0], cy = (lo + hi) / 2 - cam[1], cz = z + size / 2 - cam[2], ex = size / 2 + 4, ey = (hi - lo) / 2 + 2;
        for (const p of planes) if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -(Math.abs(p[0]) * ex + Math.abs(p[1]) * ey + Math.abs(p[2]) * ex)) return;
      }
      list[n * 4] = x;
      list[n * 4 + 1] = z;
      list[n * 4 + 2] = size;
      list[n * 4 + 3] = (l >= LODS - 1 ? 1e9 : range(l)) * (half ? -1 : 1);
      n++;
    };
    const o = -HALF_ + 2;
    for (let i = -2; i < 4; i++) for (let j = -2; j < 4; j++) {
      const x = o + i * root, z = o + j * root;
      visit(x, z, root, LODS - 1);
    }
    return n - base;
  }
  buildMinMax() {
    const H = this.w.H, n = 128, lo = [new Float32Array(n * n)], hi = [new Float32Array(n * n)];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let a = 65535, b = 0;
      for (let y = 0; y <= 32; y += 2) {
        const r = Math.min(4095, j * 32 + y) * 4096;
        for (let x = 0; x <= 32; x += 2) {
          const h = H[r + Math.min(4095, i * 32 + x)];
          if (h < a) a = h;
          if (h > b) b = h;
        }
      }
      lo[0][j * n + i] = a / 32 - 66;
      hi[0][j * n + i] = b / 32 - 62;
    }
    for (let l = 1; l < 8; l++) {
      const m = n >> l, p = m * 2, L = new Float32Array(m * m), U2 = new Float32Array(m * m);
      for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
        const q = j * 2 * p + i * 2;
        L[j * m + i] = Math.min(lo[l - 1][q], lo[l - 1][q + 1], lo[l - 1][q + p], lo[l - 1][q + p + 1]);
        U2[j * m + i] = Math.max(hi[l - 1][q], hi[l - 1][q + 1], hi[l - 1][q + p], hi[l - 1][q + p + 1]);
      }
      lo.push(L);
      hi.push(U2);
    }
    return (x, z, size) => {
      const l = Math.log2(size / 128), m = 128 >> l, i = Math.round((x - 2 + 8192) / size), j = Math.round((z - 2 + 8192) / size);
      if (i < 0 || j < 0 || i >= m || j >= m) return [-64, 1950];
      return [lo[l][j * m + i], hi[l][j * m + i]];
    };
  }
  draw(r, first, count, pipe) {
    if (!count || !pipe.p) return;
    r.setPipeline(pipe.p);
    r.setBindGroup(1, this.bg);
    r.setIndexBuffer(this.ib, "uint16");
    r.drawIndexed(this.ni, count, 0, 0, first);
  }
};
var HALF_ = 8192;

// src/main.js
init_textures();

// src/world/weather.js
var WEATHER = {
  clear: { cover: 0.34, dens: 0.9, base: 1.7, thick: 1.3, haze: 1.1, fog: 0, rain: 0, wet: 0, snow: 0, wind: 2.5, dark: 0, dust: 0, cirrus: 1 },
  cloudy: { cover: 0.72, dens: 1, base: 1.5, thick: 1.6, haze: 1.8, fog: 6e-5, rain: 0, wet: 0, snow: 0, wind: 4, dark: 0.15, dust: 0, cirrus: 0.4 },
  rain: { cover: 0.97, dens: 1.1, base: 1.1, thick: 2, haze: 3, fog: 55e-5, rain: 0.75, wet: 1, snow: 0, wind: 6, dark: 0.5, dust: 0, cirrus: 0 },
  storm: { cover: 1, dens: 1.5, base: 0.9, thick: 3, haze: 3, fog: 9e-4, rain: 1, wet: 1, snow: 0, wind: 12, dark: 0.85, dust: 0, cirrus: 0 },
  fog: { cover: 0.6, dens: 0.8, base: 1.4, thick: 1.2, haze: 3, fog: 55e-4, rain: 0, wet: 0.25, snow: 0, wind: 1, dark: 0.1, dust: 0, cirrus: 0.3 },
  snow: { cover: 0.95, dens: 0.9, base: 1.2, thick: 1.5, haze: 2, fog: 11e-4, rain: 0, wet: 0.15, snow: 1, wind: 4, dark: 0.2, dust: 0, cirrus: 0 },
  dust: { cover: 0.4, dens: 0.8, base: 2, thick: 1, haze: 4, fog: 6e-4, rain: 0, wet: 0, snow: 0, wind: 14, dark: 0.1, dust: 0.7, cirrus: 0.6 }
};
var RAY = [5802e-6, 0.013558, 0.0331];
var OZ = [65e-5, 1881e-6, 85e-6];
function transmit(mu, alt, haze) {
  const RG = 6360, RT = 6460, r = RG + alt, b = r * mu, disc = b * b - r * r + RG * RG;
  if (mu < 0 && disc > 0 && -b - Math.sqrt(disc) > 0) return [0, 0, 0];
  const L = -b + Math.sqrt(b * b - r * r + RT * RT), o = [0, 0, 0], n = 40;
  let p = 0;
  for (let i = 0; i < n; i++) {
    const t1 = ((i + 1) / n) ** 2 * L, t = (p + t1) / 2, dt = t1 - p;
    p = t1;
    const h = Math.max(0, Math.sqrt(r * r + t * t + 2 * r * t * mu) - RG), a = Math.exp(-h / 8), m = Math.exp(-h / 1.25) * haze * 444e-5, z = Math.max(0, 1 - Math.abs(h - 25) / 15);
    for (let c = 0; c < 3; c++) o[c] += (RAY[c] * a + m + OZ[c] * z) * dt;
  }
  return o.map((x) => Math.exp(-x));
}
function sunAt(hour, dec = 0, lat = 34) {
  const H = (hour - 12) / 12 * Math.PI, f = lat * DEG, d = dec * DEG, up = Math.sin(f) * Math.sin(d) + Math.cos(f) * Math.cos(d) * Math.cos(H), e = -Math.cos(d) * Math.sin(H), n = Math.cos(f) * Math.sin(d) - Math.sin(f) * Math.cos(d) * Math.cos(H);
  return V.norm([e, up, -n]);
}
var SEAS = ["spring", "summer", "autumn", "winter"];
var DEC = [4, 20, -4, -16];
var Sky24 = class {
  constructor() {
    this.hour = 6.3;
    this.day = 0;
    this.speed = 1 / 60;
    this.season = [1, 0, 0, 0];
    this.w = { ...WEATHER.clear };
    this.name = "clear";
    this.t = 0;
    this.flash = 0;
    this.snowCover = 0;
    this.wet = 0;
    this.puddle = 0;
    this.region = {};
    this.lamp = 1;
  }
  set(o) {
    if (o.hour !== void 0) this.hour = o.hour;
    if (o.season) this.season = SEAS.map((s) => +(s === o.season));
    if (o.weather) {
      this.name = o.weather;
      if (o.now) {
        Object.assign(this.w, WEATHER[o.weather]);
        this.wet = this.w.wet;
        this.puddle = this.w.rain;
        this.snowCover = Math.max(this.season[3] * 0.9, this.w.snow * 0.7);
      }
    }
    this.jump = !!o.now;
  }
  // cam altitude and the fog habits of the region change the result; returns the block of constants for the renderer
  step(dt, cam, reg = {}) {
    this.t += dt;
    this.hour = (this.hour + dt * this.speed) % 24;
    const T = WEATHER[this.name], k = 1 - Math.exp(-dt / 14);
    for (const q in T) this.w[q] = lerp(this.w[q], T[q], k);
    const w = this.w, s = this.season, dec = DEC.reduce((a2, d, i) => a2 + d * s[i], 0);
    this.wet = lerp(this.wet, w.wet, 1 - Math.exp(-dt / (w.wet > this.wet ? 9 : 45)));
    this.puddle = lerp(this.puddle, w.rain, 1 - Math.exp(-dt / (w.rain > this.puddle ? 20 : 60)));
    this.snowCover = lerp(this.snowCover, Math.max(s[3] * 0.9, w.snow * 0.7), 1 - Math.exp(-dt / 30));
    const sun = sunAt(this.hour, dec), moon = sunAt(this.hour + 11.3, -dec * 0.6 + 6), el = Math.asin(sun[1]) / DEG, pe = Math.exp(Math.log(110) * smooth(1.5, -11, el)), alt = Math.max(0, cam[1]) / 1e3, hz = w.haze * (reg.haze || 1) * (1 + 0.5 * smooth(12, 0, el));
    const block = 1 - 0.93 * smooth(0.55, 0.95, w.cover), tr = transmit(sun[1], alt, hz), day = smooth(-5.2, -2.5, el), E = 10 * pe, sunE = [E, E * 0.985, E * 0.96], mE = 32e-4 * pe * (1 - day), moonE = [mE * 0.74, mE * 0.88, mE * 1.1];
    let key, kc;
    if (el > -3) {
      const f = smooth(-0.9, 1.2, el) * block;
      key = [...sun[1] > 0.02 ? sun : V.norm([sun[0], 0.02, sun[2]]), f];
      kc = sunE.map((e, i) => e * tr[i]);
    } else {
      const tm = transmit(moon[1], alt, hz);
      key = [...moon[1] > 0.04 ? moon : V.norm([moon[0], 0.04, moon[2]]), smooth(-4, -7, el) * smooth(-0.02, 0.08, moon[1]) * block];
      kc = moonE.map((e, i) => e * tm[i]);
    }
    this.flash = Math.max(0, this.flash - dt * 3.2);
    if (w.dark > 0.7 && Math.random() < dt * 0.1) this.flash = 0.6 + Math.random() * 0.4;
    const a = this.windA = (this.windA || 0.6) + Math.sin(this.t * 0.013) * dt * 0.01, wx = Math.cos(a) * w.wind, wz = Math.sin(a) * w.wind, morn = smooth(3.5, 5.5, this.hour) * smooth(9.6, 7.2, this.hour), layer = (reg.layer || 0) * (0.25 + 0.75 * morn) * (1 - 0.5 * w.wind / 14);
    const out = this.out = {
      t: this.t,
      exposure: 1,
      sun: [...sun, 0],
      sunE: [...sunE, day],
      moon: [...moon, 0],
      moonE: [...moonE, 0],
      key,
      keyC: [...kc, lerp(65e-4, 0.03, smooth(0.5, 0.9, w.cover))],
      wind: [wx, wz, w.wind, this.t],
      wx: [this.wet, this.puddle, w.rain, this.snowCover],
      wx2: [w.cover, w.dark, this.flash * (this.flash > 0.5 ? 1 : 0.35) * pe * 0.02, w.dust],
      air: [hz, 4e-4 * pe * (1 - day), w.cirrus, 0],
      cloud: [clamp(w.cover, 0, 1), w.dens, w.base, w.thick],
      fogA: [w.fog + (reg.fog || 0) * 4e-5, layer, reg.top ?? 260, 0.25],
      fogB: [reg.soft ?? 45, reg.rough ?? 160, (reg.mist || 0) * (0.15 + 0.85 * morn) * 0.02 + w.rain * 6e-4, Math.log2(1 + 2e4 * 0.25)],
      fogC: [...reg.bounce || [0.1, 0.105, 0.055], 1],
      season: s,
      sunUp: el > -1,
      pe,
      el,
      day,
      night: 1 - smooth(-1, 5, el),
      jump: this.jump
    };
    this.jump = false;
    return out;
  }
};

// src/gfx/statics.js
init_gpu();

// src/world/mesh.js
var VLAYOUT = [{ arrayStride: 32, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "snorm8x4" }, { shaderLocation: 2, offset: 16, format: "float32x2" }, { shaderLocation: 3, offset: 24, format: "unorm8x4" }, { shaderLocation: 4, offset: 28, format: "uint8x4" }] }];

// src/world/cells.js
var CS = 256;

// src/gfx/statics.js
var VS = `
struct VI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) c: vec4f, @location(4) m: vec4u }
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) c: vec4f, @location(4) @interpolate(flat) m: vec4u }
@vertex fn vs(v: VI, @builtin(instance_index) ii: u32) -> V { let P = relOf(CO[ii].xyz) + v.p; return V(F.vp * vec4f(P, 1.), P, v.n.xyz, v.uv, v.c, v.m); }`;
var HEAD2 = `#include "frame"
@group(1) @binding(0) var<storage, read> CO: array<vec4f>;
@group(1) @binding(1) var GA: texture_2d_array<f32>;
@group(1) @binding(2) var GN: texture_2d_array<f32>;
@group(1) @binding(3) var RA: texture_2d_array<f32>;
@group(1) @binding(4) var RN: texture_2d_array<f32>;
@group(1) @binding(5) var M1: texture_2d<f32>;
@group(1) @binding(6) var M2: texture_2d<f32>;
@group(1) @binding(7) var M3: texture_2d<f32>;
@group(1) @binding(8) var NZ: texture_2d<f32>;
@group(1) @binding(9) var PE: texture_2d<f32>;
@group(1) @binding(10) var AS: sampler;
@group(1) @binding(11) var LS: sampler;
@group(1) @binding(12) var RS: sampler;
`;
var ROADFS = HEAD2 + '#include "gbuf"\n' + VS + `
fn ring(p: vec2f, t: f32) -> vec2f { let i = floor(p); var o = vec2f(0.); for (var y = 0; y <= 1; y++) { for (var x = 0; x <= 1; x++) { let c = i + vec2f(f32(x), f32(y)) - .5 * step(vec2f(.5), 1. - fract(p)) ; let h = hash33(vec3f(c, 3.)); let d = p - (c + .15 + .7 * h.xy); let l = length(d); let ph = fract(t * (1.1 + h.z * .6) + h.z * 9.); let w = sin(34. * (l - ph * .75)) * exp(-20. * abs(l - ph * .75)) * (1. - ph) * step(ph, .95); o += d / max(l, .02) * w; } } return o; }
@fragment fn fs(v: V) -> GB { let hw = v.c.b * 255. / 16.; let mark = i32(v.c.r * 255. / 16. + .5); let sf = i32(v.c.g * 255. / 16. + .5); let u = v.uv.x; let s = v.uv.y; let au = abs(u); let W = worldOf(v.P); let dist = length(v.P); let dx = vec2f(dpdx(u), dpdx(s)); let dy = vec2f(dpdy(u), dpdy(s)); let N = normalize(v.n); let id = f32(v.m.z); let wx = dpdx(v.P).xz; let wy = dpdy(v.P).xz;
 let q = vec2f(u, s); let n0 = textureSampleGrad(NZ, RS, vec2f(u * .021 + id * .37, s * .0083), dx * .021, dy * .021).rg; let n1 = textureSampleGrad(NZ, RS, q * .055 + id * .11, dx * .055, dy * .055).rg; let n2 = textureSampleGrad(NZ, RS, q * .31, dx * .31, dy * .31).rg; let n3 = textureSampleGrad(NZ, RS, q * 1.7, dx * 1.7, dy * 1.7).rg; let fade = smoothstep(140., 20., dist);
 // the tarmac: two looks, shifted every few metres so nothing repeats
 let k = .24; let seg = s / 11.; let i0 = floor(seg); let bl = smoothstep(.36, .64, fract(seg) + (n1.x - .5) * .25); let o0 = hash22(vec2f(i0, id)); let o1 = hash22(vec2f(i0 + 1., id)); let uv0 = q * k + o0; let uv1 = q * k + o1; let gx = dx * k; let gy = dy * k;
 let worn = sat(smoothstep(.42, .72, n0.x + (n1.y - .5) * .5)); let patchy = smoothstep(.60, .66, n0.y + (n1.x - .5) * .16) * .9; let la = select(0, 1, worn > .5 + (hash12(vec2f(i0, 7.)) - .5) * .3); let lb = select(la, 2, patchy > .5);
 let ca = textureSampleGrad(RA, AS, uv0, lb, gx, gy); let cb = textureSampleGrad(RA, AS, uv1, lb, gx, gy); let na = textureSampleGrad(RN, AS, uv0, lb, gx, gy); let nb = textureSampleGrad(RN, AS, uv1, lb, gx, gy); var c = mix(ca, cb, bl); var nr = mix(na, nb, bl); let hgt = c.a;
 let fine = textureSampleGrad(GN, AS, q * 1.35 + .3, 4, dx * 1.35, dy * 1.35); var t = (nr.xy * 2. - 1.) * 1.15 + (fine.xy * 2. - 1.) * .30 * fade; var alb = c.rgb * mix(vec3f(1.12, 1.10, 1.06), vec3f(.92, .94, .98), n0.y) * (.80 + .4 * n1.x); var ro = clamp(nr.z * .85 + .22, 0., 1.); var ao = mix(1., nr.w, .8);
 // wheels polish two bands in each lane and leave the middle oily
 let lane = select(hw * .5, 1.85, mark == 4); let cen = select(abs(au - lane), abs(fract((u + hw) / 3.7) - .5) * 3.7, mark == 4); let tr = exp(-sq((cen - .76) / .26)); let oil = exp(-sq(cen / .28)) * smoothstep(.35, .7, n1.y); alb *= 1. - .13 * tr - .22 * oil; ro -= .10 * tr + .06 * oil; t *= 1. - .35 * tr;
 var wetP = .8; var metal = 0.;
 if (sf > 0) { // white gravel or dirt track
  let g = textureSampleGrad(GA, AS, q * .42, 4, dx * .42, dy * .42); let gn = textureSampleGrad(GN, AS, q * .42, 4, dx * .42, dy * .42); let d = textureSampleGrad(GA, AS, q * .33 + .2, 5, dx * .33, dy * .33); let dn = textureSampleGrad(GN, AS, q * .33 + .2, 5, dx * .33, dy * .33); let rut = exp(-sq((au - .82) / .30)); let m = sat(select(.75, .18, sf == 2) + (n2.x - .5) * 1.1 - rut * .55 + (1. - smoothstep(.0, .35, au)) * .2); alb = mix(d.rgb * select(vec3f(2.3, 2.15, 1.9), vec3f(1.05), sf == 2), g.rgb * select(vec3f(1.25, 1.2, 1.08), vec3f(.7, .62, .5), sf == 2), m); t = mix(dn.xy, gn.xy, m) * 2. - 1.; ro = mix(dn.z, gn.z + .2, m); ao = mix(dn.w, gn.w, m); alb *= .85 + .3 * n1.x; let grassy = smoothstep(.22, .0, au) * step(1.5, f32(sf)) * smoothstep(.4, .6, n2.y); alb = mix(alb, vec3f(.05, .075, .02), grassy * .7); }
 // painted lines, chipped where the stones stand proud
 var ln = 0.; var yel = 0.; let px = max(fwidth(u) * .7, .004); let L = vec4f(.075, hw - .28, .0, .0); let edge = smoothstep(L.x + px, L.x - px, abs(au - L.y)); let mid = smoothstep(L.x + px, L.x - px, au); let ds = fract(s / 10.); let dash = smoothstep(.0, .01, ds) * smoothstep(.51, .5, ds); let two = smoothstep(.06 + px, .06 - px, abs(au - .14));
 if (mark == 1) { ln = max(edge, mid); yel = step(au, 1.) ; } if (mark == 2) { ln = max(edge, mid * dash); } if (mark == 3) { ln = max(edge, two); yel = step(au, 1.); } if (mark == 4) { let l4 = abs(fract((u + hw) / 3.7 + .5) - .5) * 3.7; ln = max(edge, smoothstep(L.x + px, L.x - px, l4) * dash * step(au, hw - 1.)); } if (mark == 5) { ln = mid * smoothstep(.31, .3, ds); }
 let wear = smoothstep(.12, .62, n2.x * .55 + n3.x * .25 + hgt * .35 + tr * .25 - .10 + (n0.x - .5) * .4); let pm = ln * mix(1., 1. - wear, .82); let paint = mix(vec3f(.70, .70, .67), vec3f(.74, .43, .05), yel) * (.78 + .3 * n2.y); alb = mix(alb, paint, pm); ro = mix(ro, .52, pm); t *= 1. - .6 * pm; wetP *= 1. - .5 * pm;
 // skid marks near bends, dirt washed in from the edge, crumbling border
 let grit = smoothstep(hw - .95 - .5 * n1.x, hw + .05, au + (n2.x - .5) * .7); let edg = smoothstep(hw - .02, hw + .10, au + (n2.y - .5) * .30 + (n3.x - .5) * .12);
 if (grit > .01 || edg > 0.) { let g = textureSampleGrad(GA, AS, W.xz * .62, 4, wx * .62, wy * .62); let gn = textureSampleGrad(GN, AS, W.xz * .62, 4, wx * .62, wy * .62); let gc = g.rgb * mix(vec3f(.60, .55, .47), vec3f(1.05, .62, .40), textureSampleLevel(M2, LS, (W.xz + 8192.) / 16384., 0.).b); let m = max(grit * smoothstep(.45, .62, n3.y * .5 + g.a * .5) * .55, edg); alb = mix(alb, gc, m); t = mix(t, (gn.xy * 2. - 1.) * 1.3, m); ro = mix(ro, .92, m); ao = mix(ao, gn.w, m); wetP = mix(wetP, .95, m); }
 // petals in spring, leaves in autumn: thick at the kerb, thin where cars pass
 let seaP = F.season.x * step(f32(v.m.x), 5.); let seaL = F.season.z * step(f32(v.m.x), 13.); if (seaP + seaL > .01 && dist < 160.) { let pe = textureSampleGrad(PE, AS, q * .62 + n1 * .05, dx * .62, dy * .62); let cover = sat(smoothstep(hw - 1.9, hw + .1, au + (n1.x - .5) * 1.8) * .95 + smoothstep(.55, .75, n1.y) * .30 - tr * .3 + .06); let th = 1. - cover * smoothstep(.25, .6, n0.x + .18); let a = smoothstep(th, th + .12, pe.a * (.55 + .6 * n3.x)) * smoothstep(160., 90., dist); let lc = mix(pe.rgb, vec3f(luma(pe.rgb)) * mix(vec3f(1.1, .42, .10), vec3f(1.0, .2, .08), n3.y), step(.5, seaL)); alb = mix(alb, lc, a * max(seaP, seaL)); ro = mix(ro, .7, a); t *= 1. - a * .5; wetP *= 1. - a * .3; }
 // snow: banked at the sides, two clear tracks
 let win = F.wx.w * smoothstep(-.4, .4, W.y * .002 + F.wx.w - .5); if (win > .01) { let sn = textureSampleGrad(GA, AS, q * .33, 6, dx * .33, dy * .33); let snn = textureSampleGrad(GN, AS, q * .33, 6, dx * .33, dy * .33); let m = sat(win * 1.5 * (smoothstep(.15, .9, abs(cen - .76) + (n2.x - .5) * .5) + smoothstep(hw - .5, hw, au)) - .25 + (n1.x - .5) * .5) * step(f32(v.m.y), 30.); alb = mix(alb, sn.rgb, m); t = mix(t, snn.xy * 2. - 1., m * .8); ro = mix(ro, .7, m); wetP *= 1. - m; }
 // rain: water fills the low spots first
 var wet = F.wx.x * step(f32(v.m.y), 30.); if (wet > .01) { let low = n1.x * .55 + n0.y * .35 + (1. - hgt) * .22 + tr * .10 + smoothstep(hw - .6, hw, au) * .10; let pud = smoothstep(.0, .07, low - (1.02 - F.wx.y * .46)) * step(f32(sf), .5); let film = wet * (1. - pud) ; alb *= mix(1., .50, wet * wetP); ro = mix(ro, .30 - .10 * (1. - hgt), film * .85); t *= mix(1., .55, film); ro = mix(ro, .035, pud); alb *= mix(1., .75, pud); t *= 1. - pud * .97; ao = mix(ao, 1., pud); if (F.wx.z > .02 && dist < 45.) { t += ring(W.xz * 3.1, F.time.x) * .5 * F.wx.z * smoothstep(45., 12., dist) * mix(.25, 1., pud); } wetP = 0.; }
 let Nf = nmap(N, v.P, q, clamp(t, vec2f(-.95), vec2f(.95)) * mix(1., .35, smoothstep(30., 300., dist))); ro = max(ro, smoothstep(60., 500., dist) * .32 * (1. - wet)); let vis = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).r; return pack(sat3(alb), ao, Nf, sat(ro), 0., metal, 0., wetP, vis); }`;
var VERGEFS = HEAD2 + '#include "groundmat"\n' + VS + `@fragment fn fs(v: V) -> GB { let W = worldOf(v.P); let g = groundMat(v.P, W, normalize(v.n), v.c.a * f32(v.m.x) / 255., v.p.xy); return g; }`;
var PROPFS = HEAD2 + '#include "gbuf"\n' + VS + `
@fragment fn fs(v: V, @builtin(front_facing) ff: bool) -> GB { let lay = i32(v.m.x); let W = worldOf(v.P); let c = textureSample(GA, AS, v.uv, lay); let n = textureSample(GN, AS, v.uv, lay); var N = normalize(v.n); let rough = f32(v.m.y) / 255.; let metal = f32(v.m.z) / 255.; let glow = f32(v.m.w) / 255.; let vis = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).r; let nz = textureSampleLevel(NZ, RS, W.xz * .23 + W.y * .19, 0.).rg;
 N = nmap(N, v.P, v.uv, (n.xy * 2. - 1.) * smoothstep(120., 10., length(v.P))); var a = c.rgb * v.c.rgb * v.c.rgb; if (glow > .004) { return pack(v.c.rgb * v.c.rgb, 1., N, .5, 2., 0., glow, 0., vis); } let grime = smoothstep(.45, .8, nz.x) * .28; a *= 1. - grime * (1. - metal); let sn = F.wx.w * smoothstep(.55, .8, N.y + (nz.y - .5) * .3) * step(.02, F.wx.w); a = mix(a, vec3f(.78, .8, .84), sat(sn * 1.3)); return pack(sat3(a), n.w * v.c.a, N, sat(rough * mix(.85, 1.1, n.z)), 0., metal, 0., select(.75, .15, lay == 12 || lay == 13), vis); }`;
var SHVS = `#include "frame"
@group(1) @binding(0) var<storage, read> CO: array<vec4f>;
@group(2) @binding(0) var<uniform> LV: mat4x4f;
@vertex fn vs(@location(0) p: vec3f, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f { return LV * vec4f(relOf(CO[ii].xyz) + p, 1.); }`;
var Statics = class {
  constructor(R, worker, arrays) {
    this.R = R;
    this.wk = worker;
    this.cells = /* @__PURE__ */ new Map();
    this.req = /* @__PURE__ */ new Map();
    this.id = 1;
    this.free = Array.from({ length: 512 }, (_, i) => 511 - i);
    this.co = buf("squares", 512 * 16, SB());
    this.near = 900;
    this.onTrees = null;
    this.queue = [];
    const L = this.L = layout("vf", "ro", "arr", "arr", "arr", "arr", "tex", "tex", "tex", "tex", "tex", "s", "s", "s"), T = R.terrain;
    this.bg = group(L, this.co, arrays.ga, arrays.gn, arrays.ra, arrays.rn, T.m1, T.m2, T.m3, R.noise, arrays.pe, G.samp.ani, G.samp.lin, G.samp.rep);
    const g = [R.g0, L], mk = (n, code, x = {}) => render(n, { groups: g, code, buffers: VLAYOUT, targets: GB_STATIC, depth: {}, cull: "back", ...x });
    this.p = { road: mk("road", ROADFS), side: mk("verge", VERGEFS), prop: mk("props", PROPFS), sh: render("static shadow", { groups: [R.g0, layout("v", "ro"), R.gLV], code: SHVS, buffers: [{ arrayStride: 32, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] }], depth: { bias: -2, slope: -2 }, cull: "none" }) };
    this.shb = group(layout("v", "ro"), this.co);
  }
  message(m) {
    if (m.err) {
      console.error("Builder: " + m.err);
      this.req.delete(m.id);
      return;
    }
    if (!m.c) return;
    const k = this.req.get(m.id);
    this.req.delete(m.id);
    if (k === void 0) return;
    this.queue.push([k, m.c]);
  }
  upload([k, c]) {
    if (!this.want.has(k)) return;
    const slot = this.free.pop();
    if (slot === void 0) return;
    const e = { k, slot, cx: c.cx, cz: c.cz, o: c.o, trees: c.trees, parts: {} };
    G.queue.writeBuffer(this.co, slot * 16, new Float32Array([...c.o, 0]));
    let lo = 1e9, hi = -1e9;
    for (const n of ["road", "side", "prop"]) {
      const m = c[n];
      if (!m.n) continue;
      e.parts[n] = { v: buf(n + "v", m.v.byteLength, VB(), new Uint8Array(m.v)), i: buf(n + "i", m.i.byteLength, IB(), m.i), n: m.n };
      const f = new Float32Array(m.v);
      for (let i = 1; i < f.length; i += 8) {
        if (f[i] < lo) lo = f[i];
        if (f[i] > hi) hi = f[i];
      }
    }
    e.lo = lo + c.o[1];
    e.hi = hi + c.o[1];
    this.cells.set(k, e);
    this.dirty = true;
  }
  // ask for what is near, drop what is far; at most `n` uploads per frame keeps the frame time flat
  stream(pos, vel = [0, 0, 0], n = 1) {
    const px = pos[0] + vel[0] * 2.2, pz = pos[2] + vel[2] * 2.2, R = this.near, c0 = Math.floor((px - R) / CS), c1 = Math.floor((px + R) / CS), d0 = Math.floor((pz - R) / CS), d1 = Math.floor((pz + R) / CS), want = this.want = /* @__PURE__ */ new Map();
    for (let x = c0; x <= c1; x++) for (let z = d0; z <= d1; z++) {
      const dx = Math.max(x * CS - px, 0, px - x * CS - CS), dz = Math.max(z * CS - pz, 0, pz - z * CS - CS), d = Math.hypot(dx, dz);
      if (d < R) want.set((x + 64) * 256 + z + 64, d);
    }
    for (const [k, e] of this.cells) if (!want.has(k)) {
      const x = e.cx * CS + CS / 2 - px, z = e.cz * CS + CS / 2 - pz;
      if (Math.hypot(x, z) > R + CS * 1.3) {
        for (const p of Object.values(e.parts)) {
          p.v.destroy();
          p.i.destroy();
        }
        this.free.push(e.slot);
        this.cells.delete(k);
        this.dirty = true;
      }
    }
    const asked = new Set(this.req.values()), have = new Set(this.queue.map((q) => q[0])), miss = [...want].filter(([k]) => !this.cells.has(k) && !asked.has(k) && !have.has(k)).sort((a, b) => a[1] - b[1]);
    for (const [k] of miss.slice(0, Math.max(0, 6 - asked.size))) {
      const id = this.id++;
      this.req.set(id, k);
      this.wk.postMessage({ id, cx: (k >> 8) - 64, cz: (k & 255) - 64 });
    }
    for (let i = 0; i < n && this.queue.length; i++) this.upload(this.queue.shift());
    this.pending = miss.length + this.req.size + this.queue.length;
    return this.pending;
  }
  see(e, cam, planes) {
    const cx = e.cx * CS + CS / 2 - cam[0], cy = (e.lo + e.hi) / 2 - cam[1], cz = e.cz * CS + CS / 2 - cam[2], ex = CS / 2 + 8, ey = (e.hi - e.lo) / 2 + 1;
    for (const p of planes) if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -(Math.abs(p[0]) * ex + Math.abs(p[1]) * ey + Math.abs(p[2]) * ex)) return false;
    return true;
  }
  gbuffer(r, R) {
    r.setBindGroup(1, this.bg);
    const vis2 = [...this.cells.values()].filter((e) => e.hi > -1e8 && this.see(e, R.cam.pos, R.planes));
    for (const n of ["prop", "road", "side"]) {
      const p = this.p[n].p;
      if (!p) continue;
      r.setPipeline(p);
      for (const e of vis2) {
        const m = e.parts[n];
        if (m) {
          r.setVertexBuffer(0, m.v);
          r.setIndexBuffer(m.i, "uint32");
          r.drawIndexed(m.n, 1, 0, 0, e.slot);
        }
      }
    }
  }
  shadow(r, R, k) {
    if (k.i > 2 || !this.p.sh.p) return;
    r.setPipeline(this.p.sh.p);
    r.setBindGroup(1, this.shb);
    for (const e of this.cells.values()) if (e.hi > -1e8 && this.see(e, R.cam.pos, k.planes)) for (const n of k.i < 2 ? ["prop", "side"] : ["prop"]) {
      const m = e.parts[n];
      if (m) {
        r.setVertexBuffer(0, m.v);
        r.setIndexBuffer(m.i, "uint32");
        r.drawIndexed(m.n, 1, 0, 0, e.slot);
      }
    }
  }
};

// src/gfx/veg.js
init_gpu();
init_textures();
var MAXT = 1 << 17;
var NM = 17;
var CAP = [48, 512, 1536];
var IMP = 65536;
var SHC = [64, 512, 2048, 2048];
wgsl("tree", `
struct Tree { p: vec3f, k: u32 }
fn tMod(k: u32) -> u32 { return k & 31u; }
fn tYaw(k: u32) -> f32 { return f32((k >> 5u) & 255u) * .0246399; }
fn tSize(k: u32) -> f32 { return f32((k >> 13u) & 255u) * .00784314; }
fn tTone(k: u32) -> f32 { return f32((k >> 21u) & 255u) * .00392157; }
fn rotY(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
// season picks the picture and tint for each kind of leaf: x layer, yzw tint, w>1 means "grey first"
struct Leaf { lay: i32, tint: vec3f, grey: f32, thin: f32 }
fn leafOf(l: i32, tone: f32, h: f32) -> Leaf { let s = F.season; var k = 0; var a = s.x; if (h > a) { k = 1; a += s.y; } if (k == 1 && h > a) { k = 2; a += s.z; } if (k == 2 && h > a) { k = 3; } let v = .72 + .56 * tone; var o = Leaf(l, vec3f(v), 0., 0.);
 if (l >= 4 && l <= 6) { if (k == 1) { o.lay = 7 + (l & 1); o.tint = vec3f(.80, .92, .62) * v; } if (k == 2) { o.lay = 7 + (l & 1); o.tint = mix(vec3f(5.2, 1.7, .5), vec3f(4.2, 2.5, .7), tone); o.grey = 1.; } if (k == 3) { o.thin = 1.; } }
 else if (l == 7 || l == 8 || l == 11 || l == 12) { if (k == 0) { o.tint = vec3f(1.15, 1.28, .75) * v; } if (k == 2) { o.tint = mix(vec3f(5.6, 2.3, .55), vec3f(4.4, 3.4, .8), tone) * (.8 + .4 * h); o.grey = 1.; } if (k == 3) { o.thin = 1.; } }
 else if (l == 9 || l == 10) { if (k < 2) { o.tint = select(vec3f(1.2, 1.55, .42), vec3f(1.7, 1.95, .5), k == 0) * v; o.grey = 1.; } if (k == 2) { o.tint = mix(vec3f(1.35, .55, .42), vec3f(1.3, 1.0, .7), tone); } if (k == 3) { o.thin = 1.; } }
 else if (l == 13) { o.tint = select(vec3f(.9, 1.1, .6), vec3f(2.2, 1.3, .5), k > 1) * v; o.grey = select(0., 1., k > 1); } else { o.tint = mix(vec3f(.92, .95, .80), vec3f(1.05, 1.0, .82), tone) * v; } return o; }
`);
var CULL = `#include "frame"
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
var VSH = `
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
var TREE = `#include "frame"
#include "gbuf"
#include "tree"
` + VSH + `
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) @interpolate(flat) lay: i32, @location(4) tint: vec4f, @location(5) ao: f32 }
@vertex fn vsBark(v: TI, @builtin(instance_index) ii: u32) -> V { let q = put(v, VIS[ii]); return V(F.vp * vec4f(q.P, 1.), q.P, q.N, v.uv * vec2f(8., 32.), i32(v.e.x), vec4f(vec3f(.8 + .4 * q.tone), 0.), f32(v.e.y) / 255.); }
@vertex fn vsLeaf(v: TI, @builtin(instance_index) ii: u32) -> V { let q = put(v, VIS[ii]); let l = leafOf(i32(v.e.x), f32(v.e.w) / 255. * .6 + q.tone * .4, q.h); var pos = F.vp * vec4f(q.P, 1.); if (l.thin > .5) { pos = vec4f(0., 0., 0., 0.); } return V(pos, q.P, q.N, v.uv, l.lay, vec4f(l.tint, l.grey), f32(v.e.y) / 255.); }
@fragment fn fsBark(v: V) -> GB { let c = textureSample(BA, AS, v.uv, v.lay); let n = textureSample(BN, AS, v.uv, v.lay); let N = nmap(normalize(v.n), v.P, v.uv, (n.xy * 2. - 1.) * 1.3); let W = worldOf(v.P); let vis = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).r; let sn = F.wx.w * smoothstep(.35, .8, N.y); return pack(mix(sat3(c.rgb * v.tint.rgb), vec3f(.8), sn), v.ao, N, n.z, 0., 0., 0., .85, vis); }
fn leafPix(v: V, th: f32) -> vec4f { let c = textureSampleBias(LA, LS, v.uv, v.lay, -.6); let g = luma(c.rgb); return vec4f(select(c.rgb, vec3f(g), v.tint.w > .5) * v.tint.rgb, c.a); }
@fragment fn fsLeaf(v: V) -> GB { let c = leafPix(v, 0.); if (c.a < .40) { discard; } let W = worldOf(v.P); let vis = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).r; let N = normalize(v.n); let sn = F.wx.w * smoothstep(.15, .75, N.y) * .85; let pink = step(4., f32(v.lay)) * step(f32(v.lay), 6.); return pack(mix(sat3(c.rgb), vec3f(.82, .85, .9), sn), v.ao, N, mix(.62, .75, pink), 1., 0., mix(.75, .95, pink), .35, vis); }`;
var SHADOW2 = `#include "frame"
#include "tree"
` + VSH + `
@group(2) @binding(0) var<uniform> LV: mat4x4f;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) lay: i32 }
@vertex fn vsBark(v: TI, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f { let q = put(v, VIS[ii]); return LV * vec4f(q.P, 1.); }
@vertex fn vsLeaf(v: TI, @builtin(instance_index) ii: u32) -> V { let q = put(v, VIS[ii]); let l = leafOf(i32(v.e.x), .5, q.h); var p = LV * vec4f(q.P, 1.); if (l.thin > .5) { p = vec4f(0.); } return V(p, v.uv, l.lay); }
@fragment fn fsLeaf(v: V) { if (textureSample(LA, LS, v.uv, v.lay).a < .42) { discard; } }`;
var SNAP = `#include "frame"
#include "tree"
@group(1) @binding(0) var LA: texture_2d_array<f32>;
@group(1) @binding(1) var BA: texture_2d_array<f32>;
@group(1) @binding(2) var AS: sampler;
struct S { m: mat4x4f, k: vec4f }
@group(1) @binding(3) var<uniform> U: S;
struct TI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) e: vec4u }
struct V { @builtin(position) p: vec4f, @location(0) n: vec3f, @location(1) uv: vec2f, @location(2) @interpolate(flat) lay: i32, @location(3) tint: vec4f, @location(4) ao: f32 }
@vertex fn vs(v: TI) -> V { var o: V; o.p = U.m * vec4f(v.p, 1.); o.n = v.n.xyz; o.ao = f32(v.e.y) / 255.; if (U.k.x > .5) { let l = leafOf(i32(v.e.x), f32(v.e.w) / 255., .5); o.uv = v.uv; o.lay = l.lay; o.tint = vec4f(l.tint, l.grey); if (l.thin > .5) { o.p = vec4f(0.); } } else { o.uv = v.uv * vec2f(8., 32.); o.lay = i32(v.e.x); o.tint = vec4f(1., 1., 1., 0.); } return o; }
struct O { @location(0) a: vec4f, @location(1) n: vec4f }
@fragment fn fs(v: V) -> O { let l = textureSample(LA, AS, v.uv, v.lay); let b = textureSample(BA, AS, v.uv, min(v.lay, 5)); let leaf = U.k.x > .5; if (leaf && l.a < .4) { discard; } var c = select(b.rgb, l.rgb, leaf); if (v.tint.w > .5) { c = vec3f(luma(c)); } let n = octE(normalize(v.n)); return O(vec4f(sat3(c * v.tint.rgb), 1.), vec4f(n, v.ao, select(0., 1., leaf))); }`;
var FAR = `#include "frame"
#include "gbuf"
#include "tree"
@group(1) @binding(0) var<storage, read> T: array<Tree>;
@group(1) @binding(1) var<storage, read> VIS: array<u32>;
@group(1) @binding(2) var<storage, read> SZ: array<vec4f>;
@group(1) @binding(3) var IA: texture_2d_array<f32>;
@group(1) @binding(4) var IN: texture_2d_array<f32>;
@group(1) @binding(5) var LS: sampler;
@group(1) @binding(6) var M3: texture_2d<f32>;
struct V { @builtin(position) p: vec4f, @location(0) P: vec3f, @location(1) uv: vec2f, @location(2) @interpolate(flat) lay: i32, @location(3) @interpolate(flat) k: vec4f, @location(4) @interpolate(flat) yaw: f32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let t = T[VIS[ii]]; let m = tMod(t.k); let s = tSize(t.k); let z = SZ[m]; let P = relOf(t.p); let q = vec2f(f32(vi & 1u), f32(vi >> 1u)); let f = normalize(vec3f(-P.x, 0., -P.z)); let r = vec3f(f.z, 0., -f.x); let W = z.y * z.z * s; let H = z.x * z.w * s; var p = P + r * (q.x * 2. - 1.) * W + vec3f(0., (q.y - .02) * H, 0.); p += f * z.y * s * .35; let yaw = tYaw(t.k); let a = atan2(f.x, f.z) - yaw; let v = fract(a / 6.2831853 + 1.) * 8.; let v0 = floor(v); return V(F.vp * vec4f(p, 1.), p, vec2f(q.x, 1. - q.y), i32(m), vec4f(v0, v - v0, tTone(t.k), hash12(t.p.xz * 1.37)), yaw); }
@fragment fn fs(v: V) -> GB { let j = ignT(v.p.xy); let vi = (v.k.x + select(0., 1., j < smoothstep(.2, .8, v.k.y))) % 8.; let uv = vec2f((vi + clamp(v.uv.x, .004, .996)) / 8., v.uv.y); let dx = dpdx(v.uv) * vec2f(.125, 1.); let dy = dpdy(v.uv) * vec2f(.125, 1.); let c = textureSampleGrad(IA, LS, uv, v.lay, dx * .7, dy * .7); if (c.a < .36) { discard; } let n = textureSampleGrad(IN, LS, uv, v.lay, dx, dy); let N = rotY(octD(n.xy), v.yaw); let W = worldOf(v.P); let vis = textureSampleLevel(M3, LS, (W.xz + 8192.) / 16384., 0.).r; let sn = F.wx.w * smoothstep(.1, .7, N.y) * .8; return pack(mix(sat3(c.rgb / max(c.a, .5) * (.74 + .5 * v.k.z)), vec3f(.8, .83, .88), sn), n.z, N, .75, select(0., 1., n.w > .4), 0., .7, .35, vis); }`;
var FARS = FAR.slice(0, FAR.indexOf("struct V {")) + `@group(2) @binding(0) var<uniform> LV: mat4x4f;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) lay: i32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { let t = T[VIS[ii]]; let m = tMod(t.k); let s = tSize(t.k); let z = SZ[m]; let P = relOf(t.p); let q = vec2f(f32(vi & 1u), f32(vi >> 1u)); let f = normalize(vec3f(F.key.x, 0., F.key.z)); let r = vec3f(f.z, 0., -f.x); let p = P + r * (q.x * 2. - 1.) * z.y * z.z * s + vec3f(0., (q.y - .02) * z.x * z.w * s, 0.); let v = floor(fract((atan2(f.x, f.z) - tYaw(t.k)) / 6.2831853 + 1.) * 8.); return V(LV * vec4f(p, 1.), vec2f((v + clamp(q.x, .01, .99)) / 8., 1. - q.y), i32(m)); }
@fragment fn fs(v: V) { if (textureSample(IA, LS, v.uv, v.lay).a < .4) { discard; } }`;
var Trees = class {
  async load(R, base) {
    this.R = R;
    const meta = this.meta = await (await fetch(base + "trees.json")).json(), raw = new Uint8Array(await new Response((await fetch(base + "trees.bin")).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()), nv = meta.verts * 24;
    this.vb = buf("tree v", nv, VB(), raw.subarray(0, nv));
    const ix = new Uint32Array(raw.buffer.slice(nv, nv + meta.idx * 4));
    this.ib = buf("tree i", ix.byteLength, IB(), ix);
    const T = base + "tex/", sz = G.soft ? 256 : 512;
    [this.la, this.ba, this.bn] = await Promise.all([loadArray("leaves", meta.leaf.map((n) => T + "leaf_" + n + ".avif"), sz, true), loadArray("bark c", Array.from({ length: meta.bark }, (_, i) => `${T}bark${i}_c.avif`), sz, true), loadArray("bark n", Array.from({ length: meta.bark }, (_, i) => `${T}bark${i}_n.avif`), sz, false)]);
    this.inst = buf("trees", MAXT * 16, SB());
    const views = 5, main = NM * CAP[0] + NM * CAP[1] + IMP;
    let off = main;
    this.shBase = SHC.map((c) => {
      const o = off;
      off += c * NM;
      return o;
    });
    this.vis = buf("tree visible", off * 4, SB());
    this.slots = NM * 3 + 1 + 4 * NM;
    this.args0 = new Uint32Array(this.slots * 2 * 5);
    this.args = buf("tree args", this.args0.byteLength, SB() | DB());
    this.count = buf("tree counts", this.slots * 20, SB() | GPUBufferUsage.COPY_SRC);
    const sz4 = new Float32Array(NM * 4);
    meta.models.forEach((m, i) => sz4.set([m.h, m.r, 1.12, 1.03], i * 4));
    this.sz = buf("tree sizes", sz4.byteLength, SB(), sz4);
    this.fill = new Uint32Array(this.slots * 5);
    this.views = Array.from({ length: views }, (_, i) => ({ u: buf("tree view" + i, 128, UB()), data: new ArrayBuffer(128) }));
    const lc = this.lc = layout("c", "ro", "rw", "rw", "u", "ro");
    this.cull = compute("tree cull", { code: CULL, groups: [R.g0, lc] });
    this.views.forEach((v) => v.bg = group(lc, this.inst, this.vis, this.count, v.u, this.sz));
    const VL = [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "snorm8x4" }, { shaderLocation: 2, offset: 16, format: "unorm16x2" }, { shaderLocation: 3, offset: 20, format: "uint8x4" }] }];
    const l = this.l = layout("vf", "ro", "ro", "arr", "arr", "arr", "s", "tex", "s");
    this.bg = group(l, this.inst, this.vis, this.la, this.ba, this.bn, G.samp.ani, R.terrain.m3, G.samp.lin);
    const g = [R.g0, l];
    this.p = { bark: render("bark", { groups: g, code: TREE, vs: "vsBark", fs: "fsBark", buffers: VL, targets: GB_STATIC, depth: {}, cull: "back" }), leaf: render("leaves", { groups: g, code: TREE, vs: "vsLeaf", fs: "fsLeaf", buffers: VL, targets: GB_STATIC, depth: {} }), sb: render("bark shadow", { groups: [...g, R.gLV], code: SHADOW2, vs: "vsBark", buffers: VL, depth: { bias: -2, slope: -2 } }), sl: render("leaf shadow", { groups: [...g, R.gLV], code: SHADOW2, vs: "vsLeaf", fs: "fsLeaf", targets: [], buffers: VL, depth: { bias: -2, slope: -2 } }) };
    const TW = G.soft ? 96 : 192, TH = G.soft ? 128 : 256;
    this.tw = TW;
    this.th = TH;
    this.ia = tex("tree pictures", "rgba8unorm-srgb", [TW * 8, TH, NM], { rt: 1, mips: 6, view: { dimension: "2d-array" } });
    this.in = tex("tree picture normals", "rgba8unorm", [TW * 8, TH, NM], { rt: 1, mips: 6, view: { dimension: "2d-array" } });
    this.zt = tex("snap z", DEPTH, [TW * 8, TH], { rt: 1 });
    const ls = layout("vf", "arr", "arr", "s", "ud");
    this.ls = ls;
    this.snap = render("tree picture", { groups: [R.g0, ls], code: SNAP, buffers: VL, targets: ["rgba8unorm-srgb", "rgba8unorm"], depth: {} });
    this.su = buf("snap u", 256 * NM * 8 * 2, UB());
    this.sbg = G.device.createBindGroup({ layout: ls, entries: [{ binding: 0, resource: this.la.v }, { binding: 1, resource: this.ba.v }, { binding: 2, resource: G.samp.ani }, { binding: 3, resource: { buffer: this.su, size: 80 } }] });
    const lf = layout("vf", "ro", "ro", "ro", "arr", "arr", "s", "tex");
    this.far = render("far trees", { groups: [R.g0, lf], code: FAR, targets: GB_STATIC, depth: {}, topology: "triangle-strip" });
    this.fbg = group(lf, this.inst, this.vis, this.sz, this.ia, this.in, G.samp.lin, R.terrain.m3);
    this.fars = render("far tree shadow", { groups: [R.g0, lf, R.gLV], code: FARS, fs: "fs", targets: [], depth: { bias: -2, slope: -2 }, topology: "triangle-strip" });
    this.n = 0;
    this.reach = 1500;
    this.season = "";
    this.mipJob = null;
  }
  // take the pictures again whenever the season changes
  pictures(enc, e) {
    const key = e.season.map((x) => x.toFixed(2)).join();
    if (key === this.season || !this.snap.p) return;
    this.season = key;
    const D = this.meta.models, A = new Float32Array(this.su.size / 4);
    D.forEach((m, i) => {
      for (let v = 0; v < 8; v++) {
        const a = v / 8 * Math.PI * 2, f = [Math.sin(a), 0, Math.cos(a)], r = [f[2], 0, -f[0]], W = m.r * 1.12, H = m.h * 1.03, x0 = 0, sx = 1 / W, sy = 2 / H;
        for (let b = 0; b < 2; b++) {
          const o = (i * 16 + v * 2 + b) * 64;
          A.set([r[0] * sx, 0, f[0] * 0.02, 0, 0, sy, 0, 0, r[2] * sx, 0, f[2] * 0.02, 0, x0, -1 + 0.02 * 2, 0.5, 1, b, 0, 0, 0], o);
        }
      }
    });
    G.queue.writeBuffer(this.su, 0, A);
    D.forEach((m, i) => {
      const v = (t, mm = 0) => t.createView({ dimension: "2d", baseArrayLayer: i, arrayLayerCount: 1, baseMipLevel: mm, mipLevelCount: 1 }), r = enc.beginRenderPass({ colorAttachments: [this.ia, this.in].map((t) => ({ view: v(t), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] })), depthStencilAttachment: { view: this.zt.v, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "discard" } });
      r.setPipeline(this.snap.p);
      r.setBindGroup(0, this.R.bg0);
      r.setVertexBuffer(0, this.vb);
      r.setIndexBuffer(this.ib, "uint32");
      const L = m.lod[0];
      for (let k = 0; k < 8; k++) {
        r.setViewport(k * this.tw, 0, this.tw, this.th, 0, 1);
        for (let b = 0; b < 2; b++) {
          r.setBindGroup(1, this.sbg, [(i * 16 + k * 2 + b) * 256]);
          b ? r.drawIndexed(L.ln, 1, L.li, L.v) : r.drawIndexed(L.bn, 1, L.bi, L.v);
        }
      }
      r.end();
    });
    const all = [...Array(NM).keys()];
    this.j1 = mipmaps(enc, this.ia, all, 6, "rgba8unorm-srgb");
    this.j2 = mipmaps(enc, this.in, all, 6, "rgba8unorm");
    this.j1();
    this.j2();
  }
  set(cells) {
    let n = 0;
    const A = this.A ||= new Float32Array(MAXT * 4);
    for (const c of cells) {
      if (n + c.trees.length > A.length) break;
      A.set(c.trees, n);
      n += c.trees.length;
    }
    this.n = n / 4;
    if (n) G.queue.writeBuffer(this.inst, 0, A, 0, n);
  }
  prepare(enc, R, e) {
    this.pictures(enc, e);
    if (!this.n || !this.cull.p) return;
    enc.clearBuffer(this.count);
    const put = (v, planes, d, base, info) => {
      const f = new Float32Array(v.data), u = new Uint32Array(v.data);
      planes.forEach((p, i) => f.set(p, i * 4));
      f.set(d, 16);
      u.set(base, 20);
      u.set(info, 24);
      G.queue.writeBuffer(v.u, 0, v.data);
    };
    const q = R.q.trees || 1;
    put(this.views[0], R.planes, [32 * q, 105 * q, 0, this.reach], [0, NM * CAP[0], 0, NM * (CAP[0] + CAP[1])], [0, this.n, 0, 0]);
    const due = R.cas.filter((k) => k.due);
    for (const k of due) put(this.views[1 + k.i], k.planes, [0, 0, 0, [90, 160, 420, 1100][k.i]], [this.shBase[k.i], k.i === 3 ? SHC[3] * NM : SHC[k.i], 0, 0], [NM * 3 + 1 + k.i * NM, this.n, k.i === 3 ? 2 : 1, 0]);
    const c = enc.beginComputePass({ label: "tree cull", timestampWrites: R.T.w("trees") });
    c.setPipeline(this.cull.p);
    c.setBindGroup(0, R.bg0);
    const w = Math.ceil(this.n / 64);
    for (const v of [this.views[0], ...due.map((k) => this.views[1 + k.i])]) {
      c.setBindGroup(1, v.bg);
      c.dispatchWorkgroups(w);
    }
    c.end();
    if (!this.argReady) {
      const A = this.args0, D = this.meta.models, S = (slot, L, first) => {
        A.set([L.bn, 0, L.bi, L.v, first], slot * 10);
        A.set([L.ln, 0, L.li, L.v, first], slot * 10 + 5);
      };
      D.forEach((m, i) => {
        const l = m.lod;
        S(i * 3, l[0], i * CAP[0]);
        S(i * 3 + 1, l[1], NM * CAP[0] + i * CAP[1]);
        S(i * 3 + 2, l[l.length - 1], 0);
        for (let k = 0; k < 4; k++) S(NM * 3 + 1 + k * NM + i, l[k < 1 ? 0 : k < 2 ? 1 : l.length - 1], this.shBase[k] + i * SHC[k]);
      });
      A.set([4, 0, 0, NM * (CAP[0] + CAP[1]), 0], NM * 3 * 10);
      A.set([4, 0, 0, this.shBase[3], 0], (NM * 3 + 1 + 3 * NM) * 10);
      G.queue.writeBuffer(this.args, 0, A);
      this.argReady = 1;
    }
    const cp = (s, b) => enc.copyBufferToBuffer(this.count, s * 20 + 4, this.args, (s * 10 + b * 5 + 1) * 4, 4);
    for (let i = 0; i < NM; i++) for (let l = 0; l < 2; l++) {
      cp(i * 3 + l, 0);
      cp(i * 3 + l, 1);
    }
    cp(NM * 3, 0);
    for (const k of due) {
      if (k.i === 3) {
        cp(NM * 3 + 1 + 3 * NM, 0);
        continue;
      }
      for (let i = 0; i < NM; i++) {
        const s = NM * 3 + 1 + k.i * NM + i;
        cp(s, 0);
        cp(s, 1);
      }
    }
  }
  gbuffer(r) {
    if (!this.n || !this.p.leaf.p) return;
    r.setBindGroup(1, this.bg);
    r.setVertexBuffer(0, this.vb);
    r.setIndexBuffer(this.ib, "uint32");
    r.setPipeline(this.p.bark.p);
    for (let i = 0; i < NM; i++) for (let l = 0; l < 2; l++) r.drawIndexedIndirect(this.args, (i * 3 + l) * 40);
    r.setPipeline(this.p.leaf.p);
    for (let i = 0; i < NM; i++) for (let l = 0; l < 2; l++) r.drawIndexedIndirect(this.args, (i * 3 + l) * 40 + 20);
    r.setPipeline(this.far.p);
    r.setBindGroup(1, this.fbg);
    r.drawIndirect(this.args, NM * 3 * 40);
  }
  shadow(r, R, k) {
    if (!this.n || !this.p.sl.p) return;
    r.setBindGroup(1, this.bg);
    r.setVertexBuffer(0, this.vb);
    r.setIndexBuffer(this.ib, "uint32");
    const o = (NM * 3 + 1 + k.i * NM) * 40;
    if (k.i === 3) {
      if (!this.fars.p) return;
      r.setPipeline(this.fars.p);
      r.setBindGroup(1, this.fbg);
      r.drawIndirect(this.args, o);
      return;
    }
    if (k.i < 3) {
      r.setPipeline(this.p.sb.p);
      for (let i = 0; i < NM; i++) r.drawIndexedIndirect(this.args, o + i * 40);
    }
    r.setPipeline(this.p.sl.p);
    for (let i = 0; i < NM; i++) r.drawIndexedIndirect(this.args, o + i * 40 + 20);
  }
};

// src/main.js
init_textures();
var Q2 = new URLSearchParams(location.search);
var num = (k, d) => Q2.has(k) ? +Q2.get(k) : d;
var canvas = document.getElementById("gl");
var GROUND = ["grass", "forest", "rock_a", "rock_b", "gravel", "dirt", "snow", "sand", "salt", "litter", "concrete", "rock_c", "plain", "metal", "wood", "stonewall"];
async function boot() {
  const t0 = performance.now(), log = (...a) => {
    if (Q2.has("test")) console.log(((performance.now() - t0) / 1e3).toFixed(1) + "s", ...a);
  };
  if (!await initGPU(canvas)) {
    document.getElementById("ui").textContent = "WebGPU is not available";
    window.done = 1;
    return;
  }
  const R = new Renderer(canvas), world = new World();
  window.game = { R, world, G };
  log("gpu", G.info && G.info.architecture);
  const wk = new Worker("worker.js", { type: "module" });
  let gotH;
  const Hp = new Promise((r) => gotH = r), rdy = {};
  rdy.p = new Promise((r) => rdy.r = r);
  let st = null;
  wk.onmessage = (e) => {
    const m = e.data;
    if (m.H) gotH(m.H);
    else if (m.ready) rdy.r();
    else st && st.message(m);
  };
  wk.onerror = (e) => console.error("Worker: " + e.message);
  wk.postMessage({ init: 1, base: "data/" });
  const size = G.soft ? 512 : 1024, u = "data/tex/", arrays = {};
  const tl = Promise.all([loadArray("ground colour", GROUND.map((n2) => u + n2 + "_c.avif"), size, true).then((t) => arrays.ga = t), loadArray("ground detail", GROUND.map((n2) => u + n2 + "_n.avif"), size, false).then((t) => arrays.gn = t), loadArray("road colour", ["road_a", "road_b", "road_c"].map((n2) => u + n2 + "_c.avif"), size * 2, true).then((t) => arrays.ra = t), loadArray("road detail", ["road_a", "road_b", "road_c"].map((n2) => u + n2 + "_n.avif"), size * 2, false).then((t) => arrays.rn = t), loadTex("petals", u + "petals_c.avif", true).then((t) => arrays.pe = t)]);
  await world.load(await Hp);
  log("world", world.roads.length);
  await tl;
  log("textures", (G.mem / 1e6 | 0) + " MB");
  const ter = R.terrain = new Terrain(world);
  await ter.load(R, arrays);
  st = new Statics(R, wk, arrays);
  const trees = new Trees();
  await trees.load(R, "data/");
  R.things.push(st, trees);
  game.st = st;
  game.trees = trees;
  await rdy.p;
  await R.noiseMips();
  await pipelinesReady();
  G.queue.submit([ter.bakeNormals().finish()]);
  {
    const { mipmaps: mipmaps2 } = await Promise.resolve().then(() => (init_textures(), textures_exports));
    const e = G.device.createCommandEncoder(), j = mipmaps2(e, ter.nt, [0], 11, "rgb10a2unorm");
    await pipelinesReady();
    j();
    G.queue.submit([e.finish()]);
  }
  R.bind();
  log("pipelines", G.pipelines);
  const sky = new Sky24();
  sky.set({ hour: num("t", 6.4), season: Q2.get("s") || "spring", weather: Q2.get("w") || "clear", now: 1 });
  sky.speed = 0;
  const p = (Q2.get("p") || "-2900,0,-3450").split(",").map(Number), yaw = num("yaw", 0) * DEG, pit = num("pit", -4) * DEG;
  p[1] = world.ground(p[0], p[2]) + num("h", 3);
  R.setCamera({ pos: p, fwd: [Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)], fov: num("fov", 55) * DEG });
  const settle = async () => {
    while (st.stream(p, [0, 0, 0], 50) > 0) await new Promise((r) => setTimeout(r, 20));
    trees.set(st.cells.values());
  };
  await settle();
  log("cells", st.cells.size, "trees", trees.n);
  const reg = { layer: 0.012, top: 380, rough: 190, soft: 40, mist: 1 }, n = num("n", 6);
  if (Q2.has("test")) {
    for (let i = 0; i < n; i++) {
      const e = sky.step(1 / 60, p, reg);
      R.draw(e, 1 / 60);
      await G.queue.onSubmittedWorkDone();
      if (i < 2) log("frame", i);
    }
    const c = await R.shot();
    const b = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    const f = new Uint8Array(await b.arrayBuffer());
    let s = "";
    for (let i = 0; i < f.length; i += 32768) s += String.fromCharCode(...f.subarray(i, i + 32768));
    window.shot = btoa(s);
    log("done", G.errors.length, "errors", (G.mem / 1e6 | 0) + " MB");
    window.done = 1;
    return;
  }
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1e3);
    last = now;
    st.stream(R.cam.pos);
    if (st.dirty) {
      st.dirty = false;
      trees.set(st.cells.values());
    }
    R.draw(sky.step(dt, R.cam.pos, reg), dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
boot().catch((e) => {
  console.error(e.stack || e);
  window.done = 1;
});
export {
  GROUND
};
