import { G, tex, layout, group, render, compute, buf, UB, SB } from '../core/gpu.js';
// Downloads AVIF/WebP, builds mip chains on the GPU and packs them to BC7/BC5-size blocks so a texture takes a quarter of the memory.
const FULL = `@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2. - 1., f32(i & 2u) * 2. - 1., 0., 1.); }`;
let mipP = {}, bc = null;
export function mipmaps(enc, t, layers, levels, format) {
  const l = layout('f', 'tex', 's');
  const p = mipP[format] ||= render('mip ' + format, { groups: [l], targets: [format], code: FULL + `@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
   @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { let n = vec2f(textureDimensions(t)); let uv = p.xy * 2. / n; let o = .5 / n; return (textureSampleLevel(t, s, uv + vec2f(-o.x, -o.y), 0.) + textureSampleLevel(t, s, uv + vec2f(o.x, -o.y), 0.) + textureSampleLevel(t, s, uv + vec2f(-o.x, o.y), 0.) + textureSampleLevel(t, s, uv + o, 0.)) * .25; }` });
  const v = (m, a) => t.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1, baseArrayLayer: a, arrayLayerCount: 1, format });
  return () => { for (const a of layers) for (let m = 1; m < levels; m++) { const r = enc.beginRenderPass({ colorAttachments: [{ view: v(m, a), loadOp: 'clear', storeOp: 'store' }] }); r.setPipeline(p.p); r.setBindGroup(0, group(l, v(m - 1, a), G.samp.lin)); r.draw(3); r.end(); } };
}
// BC7 mode 6 encoder: one endpoint pair per block along the main axis, 4-bit weights, then one least-squares pass.
const BC7 = `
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
export const texStats = { bytes: 0, count: 0 };
const cache = new Map();
async function bitmap(url, noResize, size) {
  if (typeof url !== 'string') return createImageBitmap(url, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); const b = await r.blob(); texStats.bytes += b.size; texStats.count++;
  const o = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }; if (size) { o.resizeWidth = o.resizeHeight = size; o.resizeQuality = 'high'; }
  return createImageBitmap(b, o);
}
// names -> one texture_2d_array. kind 'c' colour (sRGB) or 'n' data.
export async function loadArray(label, urls, size, srgb, onEach) {
  const D = G.device, compress = G.features.has('texture-compression-bc'), work = 'rgba8unorm' + (srgb ? '-srgb' : ''), levels = Math.log2(size) + 1, keep = compress ? levels - 2 : levels;
  const out = tex(label, compress ? 'bc7-rgba-unorm' + (srgb ? '-srgb' : '') : work, [size, size, urls.length], { mips: keep, rt: !compress, view: { dimension: '2d-array' } });
  const tmp = compress ? tex(label + ' work', 'rgba8unorm', [size, size], { mips: levels, rt: 1, viewFormats: srgb ? ['rgba8unorm-srgb'] : [], view: { format: 'rgba8unorm' } }) : null;
  const l = compress && layout('c', 'tex', 'rw', 'u'); if (compress) bc ||= compute('bc7', { code: BC7, groups: [l] });
  let blocks = 0; const off = []; for (let m = 0; m < keep; m++) { off.push(blocks); const n = Math.max(1, (size >> m) / 4), row = Math.ceil(n * 16 / 256) * 16; blocks += row * n; }
  const st = compress && buf(label + ' bc', blocks * 16, SB() | GPUBufferUsage.COPY_SRC), us = []; let mipJob = null;
  await Promise.all(urls.map(async (u, i) => { if (!u) return; const bm = await bitmap(u, 0, 0).catch(e => { console.error('Texture ' + e.message); return null; }); if (!bm) return; await (loadArray.q = (loadArray.q || Promise.resolve()).then(async () => {
    let src = bm; if (bm.width !== size || bm.height !== size) { src = await createImageBitmap(bm, { premultiplyAlpha: 'none', resizeWidth: size, resizeHeight: size, resizeQuality: 'high' }); }
    const target = compress ? tmp : out; D.queue.copyExternalImageToTexture({ source: src }, { texture: target, origin: [0, 0, compress ? 0 : i], premultipliedAlpha: false }, [size, size]);
    const enc = D.createCommandEncoder(), job = mipmaps(enc, target, [compress ? 0 : i], levels, work); for (let k = 0; k < 400 && !(mipP[work].p && (!compress || bc.p)); k++) await new Promise(r => setTimeout(r, 25)); job();
    if (compress) { const c = enc.beginComputePass(); c.setPipeline(bc.p); for (let m = 0; m < keep; m++) { const n = Math.max(1, (size >> m) / 4), row = Math.ceil(n * 16 / 256) * 16; if (!us[m]) us[m] = buf('bcu', 16, UB(), new Uint32Array([row, n, off[m], srgb ? 1 : 0])); c.setBindGroup(0, group(l, tmp.createView({ baseMipLevel: m, mipLevelCount: 1, format: work }), st, us[m])); c.dispatchWorkgroups(Math.ceil(n / 8), Math.ceil(n / 8)); } c.end();
      for (let m = 0; m < keep; m++) { const s = size >> m, n = Math.max(1, s / 4), row = Math.ceil(n * 16 / 256) * 256; enc.copyBufferToTexture({ buffer: st, offset: off[m] * 16, bytesPerRow: row, rowsPerImage: n }, { texture: out, mipLevel: m, origin: [0, 0, i] }, [Math.max(4, s), Math.max(4, s)]); } }
    D.queue.submit([enc.finish()]); if (src !== bm) src.close(); bm.close(); onEach && onEach(); if (!G.soft) await D.queue.onSubmittedWorkDone(); })); }));
  if (compress) { tmp.destroy(); st.destroy(); us.forEach(u => u && u.destroy()); }
  return out;
}
export async function loadTex(label, url, srgb, o = {}) { const bm = await bitmap(url), a = await loadOne(label, bm, srgb, o); return a; }
export async function loadOne(label, bm, srgb, o = {}) {
  const f = 'rgba8unorm' + (srgb ? '-srgb' : ''), lv = o.nomip ? 1 : 1 + Math.floor(Math.log2(Math.max(bm.width, bm.height))), t = tex(label, f, [bm.width, bm.height], { rt: 1, mips: lv });
  G.queue.copyExternalImageToTexture({ source: bm }, { texture: t, premultipliedAlpha: false }, [bm.width, bm.height]);
  if (lv > 1) { const enc = G.device.createCommandEncoder(), job = mipmaps(enc, t, [0], lv, f); for (let k = 0; k < 400 && !mipP[f].p; k++) await new Promise(r => setTimeout(r, 25)); job(); G.queue.submit([enc.finish()]); }
  return t;
}
