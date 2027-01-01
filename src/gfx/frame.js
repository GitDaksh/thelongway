import { struct, wgsl } from '../core/gpu.js';
// Everything a shader needs to know about this frame. Positions in shaders are relative to the camera.
export const Frame = struct('Frame', [
  ['vp', 'mat4'], ['vpNJ', 'mat4'], ['pvp', 'mat4'], ['ivp', 'mat4'], ['ivpNJ', 'mat4'], ['view', 'mat4'],
  ['sh', 'mat4', 4], ['shP', 'vec4', 4], ['hlM', 'mat4'],
  ['cam', 'vec4'], ['camHi', 'vec4'], ['camLo', 'vec4'], ['camD', 'vec4'],
  ['res', 'vec4'], ['out', 'vec4'], ['jit', 'vec4'],
  ['sun', 'vec4'], ['sunE', 'vec4'], ['moon', 'vec4'], ['moonE', 'vec4'], ['key', 'vec4'], ['keyC', 'vec4'],
  ['time', 'vec4'], ['wind', 'vec4'], ['wx', 'vec4'], ['wx2', 'vec4'], ['air', 'vec4'],
  ['fogA', 'vec4'], ['fogB', 'vec4'], ['fogC', 'vec4'], ['cloud', 'vec4'], ['season', 'vec4'], ['clus', 'vec4'], ['car', 'vec4'], ['carF', 'vec4'], ['misc', 'vec4'], ['dbg', 'vec4'], ['dash', 'vec4'], ['occ', 'vec4', 16],
]);
wgsl('frame', Frame.wgsl + `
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
