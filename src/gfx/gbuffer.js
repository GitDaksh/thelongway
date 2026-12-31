import { wgsl } from '../core/gpu.js';
export const GB_FORMATS = ['rgba8unorm-srgb', 'rgb10a2unorm', 'rgba8unorm', 'rg16float'];
export const GB_STATIC = GB_FORMATS.map((format, i) => i === 3 ? { format, writeMask: 0 } : { format });
export const DEPTH = 'depth32float';
// class: 0 solid, 1 leaf (light passes through), 2 glowing, 3 skin/cloth
wgsl('gbuf', `
struct GB { @location(0) a: vec4f, @location(1) n: vec4f, @location(2) m: vec4f }
struct GBV { @location(0) a: vec4f, @location(1) n: vec4f, @location(2) m: vec4f, @location(3) v: vec2f }
fn pack(alb: vec3f, ao: f32, n: vec3f, rough: f32, cls: f32, metal: f32, trans: f32, poro: f32, sky: f32) -> GB { return GB(vec4f(alb, ao), vec4f(octE(n), rough, cls / 3.), vec4f(metal, trans, poro, sky)); }
fn velo(cur: vec4f, prev: vec4f) -> vec2f { return (cur.xy / cur.w - prev.xy / prev.w) * vec2f(.5, -.5); }
fn nmap(N: vec3f, P: vec3f, uv: vec2f, t: vec2f) -> vec3f { let dp1 = dpdx(P); let dp2 = -dpdy(P); let d1 = dpdx(uv); let d2 = -dpdy(uv); let a = cross(dp2, N); let b = cross(N, dp1); let T = a * d1.x + b * d2.x; let B = a * d1.y + b * d2.y; let m = inverseSqrt(max(1e-20, max(dot(T, T), dot(B, B)))); return normalize((T * t.x - B * t.y) * m + N * sqrt(max(.05, 1. - dot(t, t)))); }
`);
