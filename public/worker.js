// src/core/math.js
var TAU = Math.PI * 2;
var DEG = Math.PI / 180;
var clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
var lerp = (a, b, t) => a + (b - a) * t;
var smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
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
var hash2 = (x, z, s = 0) => {
  let n = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(s | 0, 362437) | 0;
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
};
function vnoise(x, z, s = 0) {
  const i = Math.floor(x), j = Math.floor(z), f = x - i, g = z - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return lerp(lerp(hash2(i, j, s), hash2(i + 1, j, s), u), lerp(hash2(i, j + 1, s), hash2(i + 1, j + 1, s), u), v);
}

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
    let L2 = i ? H[up] : 0, C = L2;
    for (let j = 0; j < n; j++, p++) {
      const z = b[p] | b[T + p] << 8, e = z >>> 1 ^ -(z & 1);
      let pr;
      if (i === 0) pr = L2;
      else {
        const t = H[up + j];
        pr = C >= (L2 > t ? L2 : t) ? L2 < t ? L2 : t : C <= (L2 < t ? L2 : t) ? L2 > t ? L2 : t : L2 + t - C;
        C = t;
      }
      L2 = H[p] = pr + (e << 16 >> 16) & 65535;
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

// src/world/mesh.js
var Mesh = class {
  constructor(cap = 4096) {
    this.n = 0;
    this.cap = cap;
    this.buf = new ArrayBuffer(cap * 32);
    this.f = new Float32Array(this.buf);
    this.i8 = new Int8Array(this.buf);
    this.u8 = new Uint8Array(this.buf);
    this.ix = [];
    this.col = [255, 255, 255, 255];
    this.mat = [0, 200, 0, 0];
  }
  grow() {
    this.cap *= 2;
    const b = new ArrayBuffer(this.cap * 32);
    new Uint8Array(b).set(this.u8);
    this.buf = b;
    this.f = new Float32Array(b);
    this.i8 = new Int8Array(b);
    this.u8 = new Uint8Array(b);
  }
  // paint(layer, colour 0..1 linear-ish, roughness 0..1, metal 0..1, glow 0..1)
  paint(layer, c = [1, 1, 1], r = 0.8, m = 0, g = 0, ao = 1) {
    this.mat = [layer, r * 255 | 0, m * 255 | 0, g * 255 | 0];
    this.col = [c[0] * 255 | 0, c[1] * 255 | 0, c[2] * 255 | 0, ao * 255 | 0];
    return this;
  }
  v(x, y, z, nx, ny, nz, u = 0, w = 0, ao) {
    if (this.n >= this.cap) this.grow();
    const k = this.n * 8, b = this.n * 32;
    this.f[k] = x;
    this.f[k + 1] = y;
    this.f[k + 2] = z;
    const l = 127 / (Math.hypot(nx, ny, nz) || 1);
    this.i8[b + 12] = nx * l;
    this.i8[b + 13] = ny * l;
    this.i8[b + 14] = nz * l;
    this.i8[b + 15] = 127;
    this.f[k + 4] = u;
    this.f[k + 5] = w;
    const c = this.col, m = this.mat;
    this.u8[b + 24] = c[0];
    this.u8[b + 25] = c[1];
    this.u8[b + 26] = c[2];
    this.u8[b + 27] = ao === void 0 ? c[3] : ao * 255;
    this.u8[b + 28] = m[0];
    this.u8[b + 29] = m[1];
    this.u8[b + 30] = m[2];
    this.u8[b + 31] = m[3];
    return this.n++;
  }
  tri(a, b, c) {
    this.ix.push(a, b, c);
  }
  quad(a, b, c, d) {
    this.ix.push(a, b, c, a, c, d);
  }
  // flat four-corner face, corners counter-clockwise seen from outside; uv in metres
  face(a, b, c, d, s = 1, ao) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2], n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], U = Math.hypot(ux, uy, uz) * s, Vv = Math.hypot(vx, vy, vz) * s;
    this.quad(this.v(...a, ...n, 0, Vv, ao), this.v(...b, ...n, U, Vv, ao), this.v(...c, ...n, U, 0, ao), this.v(...d, ...n, 0, 0, ao));
  }
  // box from a centre, half sizes and a frame (x, y, z axes)
  box(c, h, X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], s = 1, skip = "") {
    const p = (a, b, d) => [c[0] + X[0] * h[0] * a + Y[0] * h[1] * b + Z[0] * h[2] * d, c[1] + X[1] * h[0] * a + Y[1] * h[1] * b + Z[1] * h[2] * d, c[2] + X[2] * h[0] * a + Y[2] * h[1] * b + Z[2] * h[2] * d];
    const F = { f: [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], b: [p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)], r: [p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)], l: [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], t: [p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)], d: [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)] };
    for (const k in F) if (!skip.includes(k)) this.face(...F[k], s);
  }
  // round bar from a to b
  tube(a, b, r0, r1 = r0, seg = 8, cap = true, s = 1) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = Math.hypot(...d) || 1, w = d.map((x2) => x2 / L2), t = Math.abs(w[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], x = nrm(crs(t, w)), y = crs(w, x), k = this.n;
    for (let i = 0; i <= seg; i++) {
      const q = i / seg * 6.283185, c = Math.cos(q), n = Math.sin(q), v = [x[0] * c + y[0] * n, x[1] * c + y[1] * n, x[2] * c + y[2] * n], u = i / seg * 6.28 * r0 * s;
      this.v(a[0] + v[0] * r0, a[1] + v[1] * r0, a[2] + v[2] * r0, ...v, u, 0);
      this.v(b[0] + v[0] * r1, b[1] + v[1] * r1, b[2] + v[2] * r1, ...v, u, L2 * s);
    }
    for (let i = 0; i < seg; i++) {
      const q = k + i * 2;
      this.quad(q, q + 2, q + 3, q + 1);
    }
    if (cap && r1 > 0) {
      const m = this.v(...b, ...w, 0, 0), k2 = this.n;
      for (let i = 0; i <= seg; i++) {
        const q = i / seg * 6.283185, c = Math.cos(q), n = Math.sin(q);
        this.v(b[0] + (x[0] * c + y[0] * n) * r1, b[1] + (x[1] * c + y[1] * n) * r1, b[2] + (x[2] * c + y[2] * n) * r1, ...w, c * r1, n * r1);
      }
      for (let i = 0; i < seg; i++) this.tri(m, k2 + i, k2 + i + 1);
    }
  }
  // copy another mesh through a placement (position, heading, scale)
  add(m, p, yaw = 0, s = 1, tint) {
    const c = Math.cos(yaw), q = Math.sin(yaw), base = this.n;
    while (this.n + m.n > this.cap) this.grow();
    const k0 = base * 8;
    this.u8.set(m.u8.subarray(0, m.n * 32), base * 32);
    for (let i = 0; i < m.n; i++) {
      const k = k0 + i * 8, x = m.f[i * 8] * s, y = m.f[i * 8 + 1] * s, z = m.f[i * 8 + 2] * s;
      this.f[k] = p[0] + x * c + z * q;
      this.f[k + 1] = p[1] + y;
      this.f[k + 2] = p[2] - x * q + z * c;
      const b = (base + i) * 32, nx = this.i8[b + 12], nz = this.i8[b + 14];
      this.i8[b + 12] = nx * c + nz * q;
      this.i8[b + 14] = -nx * q + nz * c;
      if (tint) for (let t = 0; t < 3; t++) this.u8[b + 24 + t] = Math.min(255, this.u8[b + 24 + t] * tint[t]);
    }
    this.n += m.n;
    for (const i of m.ix) this.ix.push(i + base);
  }
  pack() {
    return { v: this.buf.slice(0, this.n * 32), i: new Uint32Array(this.ix), n: this.ix.length };
  }
};
var crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
var nrm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// src/world/cells.js
var CS = 256;
var L = { grass: 0, forest: 1, rockA: 2, rockB: 3, gravel: 4, dirt: 5, snow: 6, sand: 7, salt: 8, litter: 9, concrete: 10, rockC: 11, plain: 12, metal: 13, wood: 14, stone: 15 };
var JP = (r) => r <= 5;
var WHITE = [0.86, 0.86, 0.84];
var MODELS = { cedar: [0, 1, 2], cherry: [3, 4, 5], broad: [6, 7], maple: [8, 9], pine: [10, 11], redwood: [12, 13], bush: [14, 15], fern: [16] };
var markOf = (r) => r.cls === "gravel" || r.cls === "dirt" ? 0 : r.cls === "high" ? 4 : r.cls === "lane" ? 5 : JP(r.reg) ? 1 : r.reg >= 14 ? 3 : 2;
var surfOf = (r) => r.cls === "gravel" ? 1 : r.cls === "dirt" ? 2 : 0;
var Builder = class {
  constructor(world, maps) {
    this.w = world;
    this.maps = maps;
    this.info = /* @__PURE__ */ new Map();
    this.byCell = /* @__PURE__ */ new Map();
    for (const r of world.roads) {
      let a = 0, key = this.key(r.x[0], r.z[0]);
      for (let i = 1; i <= r.n - 1; i++) {
        const k = i < r.n - 1 ? this.key(r.x[i], r.z[i]) : -1;
        if (k !== key) {
          this.put(key, r, a, Math.min(i, r.n - 1));
          a = i;
          key = k;
        }
      }
    }
  }
  key(x, z) {
    return (Math.floor(x / CS) + 64) * 256 + Math.floor(z / CS) + 64;
  }
  put(k, r, a, b) {
    if (b <= a) return;
    let l = this.byCell.get(k);
    if (!l) this.byCell.set(k, l = []);
    l.push([r, a, b]);
  }
  map(n, x, z) {
    const m = this.maps[n], u = clamp((x + 8192) / 16384 * m.n - 0.5, 0, m.n - 1.001), v = clamp((z + 8192) / 16384 * m.n - 0.5, 0, m.n - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, q = (j * m.n + i) * 4, w = m.n * 4, o = [];
    for (let c = 0; c < 3; c++) o.push(lerp(lerp(m.d[q + c], m.d[q + 4 + c], a), lerp(m.d[q + w + c], m.d[q + w + 4 + c], a), b) / 255);
    return o;
  }
  // what lies beside the road, once per road: rails where it drops, walls where it was cut
  side(r) {
    let o = this.info.get(r.id);
    if (o) return o;
    const n = r.n, w = this.w, half = r.hw + r.sh;
    o = [-1, 1].map((s) => {
      const rail = new Uint8Array(n), wall = new Float32Array(n), drop = new Float32Array(n), rise = new Float32Array(n);
      const hard = r.cls === "touge" || r.cls === "country" || r.cls === "high";
      for (let i = 0; i < n; i++) {
        const nx = -r.tz[i] * s, nz = r.tx[i] * s, y = r.y[i] - r.e[i] * s * half, g = ((d) => w.ground(r.x[i] + nx * (half + d), r.z[i] + nz * (half + d)));
        drop[i] = y - Math.min(g(6), g(9));
        rise[i] = g(3.6) - y;
      }
      const run2 = (f, grow, min) => {
        const a = new Uint8Array(n);
        for (let i = 0; i < n; i++) if (f(i)) for (let j = Math.max(0, i - grow); j <= Math.min(n - 1, i + grow); j++) a[j] = 1;
        let s0 = -1;
        for (let i = 0; i <= n; i++) {
          if (i < n && a[i] && !r.kind[i]) {
            if (s0 < 0) s0 = i;
          } else if (s0 >= 0) {
            if (i - s0 < min) a.fill(0, s0, i);
            s0 = -1;
          } else if (i < n) a[i] = 0;
        }
        return a;
      };
      if (hard) {
        const a = run2((i) => drop[i] > 2.1, 6, 10);
        rail.set(a);
        const b = run2((i) => rise[i] > 0.9 && !a[i], 3, 12);
        for (let i = 0; i < n; i++) if (b[i] && !a[i]) wall[i] = clamp(rise[i] * 0.8, 0.5, 2.4);
        const t = wall.slice();
        for (let i = 0; i < n; i++) if (wall[i]) {
          let q = 0, c = 0;
          for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) if (t[j]) {
            q += t[j];
            c++;
          }
          wall[i] = q / c * Math.min(1, Math.min(this.gap(t, i, -1), this.gap(t, i, 1)) / 4 + 0.12);
        }
      }
      return { rail, wall, drop, rise };
    });
    this.info.set(r.id, o);
    return o;
  }
  gap(a, i, d) {
    let k = 0;
    while (k < 5 && a[i + d * k]) k++;
    return k;
  }
  onOther(r, i, x, z, y) {
    const m = this.w.near(x, z, 14);
    if (!m) return null;
    if (m.r === r && Math.abs(m.i - i) < 24) return null;
    return Math.abs(m.u) < m.r.hw + m.r.sh + 0.5 && !m.r.kind[m.i] ? this.w.deck(m.r, m.i, m.t, m.u) : null;
  }
  build(cx, cz) {
    const list = this.byCell.get((cx + 64) * 256 + cz + 64) || [], ox = cx * CS, oz = cz * CS, w = this.w;
    let oy = Math.round(w.ground(ox + CS / 2, oz + CS / 2));
    if (list.length) oy = Math.round(list[0][0].y[list[0][1]]);
    const road = new Mesh(2048), side = new Mesh(4096), prop = new Mesh(2048);
    this.o = [ox, oy, oz];
    for (const [r, a, b] of list) {
      this.ribbon(road, r, a, b);
      this.verge(side, r, a, b);
      this.dress(prop, r, a, b);
    }
    return { cx, cz, o: this.o, road: road.pack(), side: side.pack(), prop: prop.pack(), trees: this.trees(cx, cz) };
  }
  ribbon(m, r, a, b) {
    const [ox, oy, oz] = this.o, hw = r.hw, sh = r.sh, U = [-hw - sh, -hw, -hw / 2, 0, hw / 2, hw, hw + sh], mk = markOf(r), sf = surfOf(r);
    let k0 = -1;
    for (let i = a; i <= b; i++) {
      const k = m.n, nx = -r.tz[i], nz = r.tx[i], j = Math.min(r.n - 2, i), g = (r.y[j + 1] - r.y[j]) / 2, kd = r.kind[i];
      for (const u of U) {
        const cr = 0.017 * (1 - Math.min(1, Math.abs(r.e[i]) * 16)), y = w_deck(r, i, u) - (Math.abs(u) > hw ? 0.02 : 0), s = -r.e[i] - Math.sign(u) * cr;
        m.col = [mk * 16, sf * 16, hw * 16, 255];
        m.mat = [r.reg, kd * 60, r.id & 255, 0];
        m.v(r.x[i] + nx * u - ox, y - oy, r.z[i] + nz * u - oz, -r.tx[i] * g - nx * s, 1, -r.tz[i] * g - nz * s, u, r.s[i]);
      }
      if (k0 >= 0) for (let q = 0; q < U.length - 1; q++) m.quad(k0 + q, k0 + q + 1, k + q + 1, k + q);
      k0 = k;
    }
  }
  verge(m, r, a, b) {
    const [ox, oy, oz] = this.o, half = r.hw + r.sh, W = this.w, O = [0, 0.7, 1.7, 3.2, APRON, APRON + 0.9], I = this.side(r);
    for (const s of [-1, 1]) {
      let k0 = -1;
      const wl = I[(s + 1) / 2].wall;
      for (let i = a; i <= b; i++) {
        if (r.kind[i]) {
          k0 = -1;
          continue;
        }
        const k = m.n, nx = -r.tz[i] * s, nz = r.tx[i] * s, ed = w_deck(r, i, s * half) - 0.03, P = [], wh = wl[i];
        for (let q = 0; q < O.length; q++) {
          const d = half + O[q], x = r.x[i] + nx * d, z = r.z[i] + nz * d, g = W.ground(x, z);
          let y = q === O.length - 1 ? g - 0.25 : lerp(ed, g, smooth(0, 1, O[q] / APRON));
          if (wh && q > 0) y = Math.max(y, ed + wh * (q > 1 ? 0.92 : 0.1));
          if (q > 0) {
            const c = this.onOther(r, i, x, z, y);
            if (c !== null) y = Math.min(y, c - 0.35);
          }
          P.push([x, y, z]);
        }
        for (let q = 0; q < O.length; q++) {
          const p = P[q], a0 = P[Math.max(0, q - 1)], b0 = P[Math.min(O.length - 1, q + 1)], dx = b0[0] - a0[0], dy = b0[1] - a0[1], dz = b0[2] - a0[2], l = Math.hypot(dx, dz) || 1, sl = dy / l, g2 = (r.y[Math.min(r.n - 1, i + 1)] - r.y[Math.max(0, i - 1)]) / 4;
          m.col = [255, 255, 255, 255];
          m.mat = [255 * smooth(3.2, 0.3, O[q]) | 0, 0, 0, 0];
          m.v(p[0] - ox, p[1] - oy, p[2] - oz, -nx * sl - r.tx[i] * g2, 1, -nz * sl - r.tz[i] * g2, 0, 0);
        }
        if (k0 >= 0) for (let q = 0; q < O.length - 1; q++) s > 0 ? m.quad(k0 + q, k0 + q + 1, k + q + 1, k + q) : m.quad(k0 + q + 1, k0 + q, k + q, k + q + 1);
        k0 = k;
      }
    }
  }
  dress(m, r, a, b) {
    const [ox, oy, oz] = this.o, half = r.hw + r.sh, I = this.side(r), jp = JP(r.reg), P = (i, u, h) => [r.x[i] - r.tz[i] * u - ox, w_deck(r, i, clamp(u, -half, half)) + h - oy, r.z[i] + r.tx[i] * u - oz];
    const prof = [[0.4, 0], [0.43, 0.035], [0.49, 0.035], [0.55, 0], [0.61, 0.035], [0.67, 0.035], [0.7, 0]];
    for (const s of [-1, 1]) {
      const S = I[(s + 1) / 2], u0 = s * (half + 0.22);
      let k0 = -1;
      for (let i = a; i <= b; i++) {
        if (!S.rail[i]) {
          k0 = -1;
          continue;
        }
        const k = m.n, tx = r.tx[i], tz = r.tz[i], nx = -tz * -s, nz = tx * -s, edge = !S.rail[i - 1] || !S.rail[i + 1], bend = edge ? 0.28 : 0;
        m.paint(L.metal, jp ? [0.93, 0.92, 0.88] : [0.72, 0.74, 0.76], jp ? 0.62 : 0.5, jp ? 0.12 : 0.55);
        for (let side = 0; side < 2; side++) for (const [h, d] of prof) {
          const p = P(i, u0 - s * (d - (side ? 6e-3 : 0) - bend), h), f = side ? -1 : 1;
          m.v(p[0], p[1], p[2], nx * f, (h - 0.55) * 0.8, nz * f, r.s[i] * 0.5, h);
        }
        if (k0 >= 0) for (let q = 0; q < 6; q++) {
          const f = s > 0;
          for (let side = 0; side < 2; side++) {
            const o0 = k0 + side * 7 + q, o1 = k + side * 7 + q;
            f ^ side ? m.quad(o0, o1, o1 + 1, o0 + 1) : m.quad(o0, o0 + 1, o1 + 1, o1);
          }
        }
        k0 = k;
        if (i % 2 === 0) {
          const c = P(i, u0 + s * 0.1, 0.33);
          m.paint(L.metal, [0.66, 0.67, 0.68], 0.6, 0.4);
          m.box(c, [0.055, 0.4, 0.055], [tx, 0, tz], [0, 1, 0], [-tz, 0, tx], 1, "d");
          if (i % 12 === 0) {
            m.paint(L.plain, [1, 0.42, 0.08], 0.3, 0, 0);
            m.box(P(i, u0 - s * 0.05, 0.78), [0.035, 0.05, 0.012], [-tz, 0, tx], [0, 1, 0], [tx, 0, tz]);
          }
        }
      }
      k0 = -1;
      const stone = hash2(r.id, s, 3) < 0.5 || r.reg > 5;
      for (let i = a; i <= b; i++) {
        const h = S.wall[i];
        if (!h) {
          k0 = -1;
          continue;
        }
        const k = m.n, nx = -r.tz[i] * -s, nz = r.tx[i] * -s, uw = s * (half + 0.62), v = r.s[i] * 0.34, c = stone ? [L.stone, [1.15, 1.12, 1.05], 0.9] : [L.concrete, [0.78, 0.77, 0.72], 0.85];
        m.paint(...c);
        const lean = h * 0.1, p0 = P(i, uw, -0.25), p1 = P(i, uw + s * lean, h), p2 = P(i, uw + s * (lean + 0.32), h), p3 = P(i, uw + s * (lean + 0.32), h - 0.7), y0 = 0, y1 = (h + 0.25) * 0.34;
        m.v(...p0, nx, 0.1, nz, v, y1, 0.45);
        m.v(...p1, nx, 0.1, nz, v, y0, 1);
        m.paint(L.concrete, [0.8, 0.79, 0.74], 0.85);
        m.v(...p1, 0, 1, 0, v, 0, 1);
        m.v(...p2, 0, 1, 0, v, 0.11, 1);
        m.v(...p2, -nx, 0, -nz, v, 0, 0.8);
        m.v(...p3, -nx, 0, -nz, v, 0.25, 0.5);
        if (k0 >= 0) for (const q of [0, 2, 4]) s > 0 ? m.quad(k0 + q, k + q, k + q + 1, k0 + q + 1) : m.quad(k0 + q, k0 + q + 1, k + q + 1, k + q);
        k0 = k;
      }
      if (jp) {
        k0 = -1;
        for (let i = a; i <= b; i++) {
          if (!S.wall[i]) {
            k0 = -1;
            continue;
          }
          const k = m.n, v = r.s[i] * 0.4;
          m.paint(L.concrete, [0.62, 0.61, 0.57], 0.8);
          const q = [P(i, s * (half - 0.02), -0.015), P(i, s * (half + 0.1), -0.015), P(i, s * (half + 0.13), -0.2), P(i, s * (half + 0.5), -0.2), P(i, s * (half + 0.53), 0.02), P(i, s * (half + 0.64), 0.02)], N2 = [[0, 1, 0], [0, 1, 0], [r.tz[i] * -s, 0.3, -r.tx[i] * -s], [0, 1, 0], [r.tz[i] * s, 0.3, -r.tx[i] * s], [0, 1, 0]], A = [1, 1, 0.4, 0.35, 0.6, 1];
          q.forEach((p, j) => m.v(...p, ...N2[j], v, j * 0.1, A[j]));
          if (k0 >= 0) for (let j = 0; j < 5; j++) s > 0 ? m.quad(k0 + j, k0 + j + 1, k + j + 1, k + j) : m.quad(k0 + j + 1, k0 + j, k + j, k + j + 1);
          k0 = k;
        }
      }
      for (let i = a; i < b; i++) if (!S.rail[i] && !S.wall[i] && !r.kind[i] && r.cls !== "dirt" && r.cls !== "gravel" && i % 12 === 0 && Math.abs(r.k[i]) > 4e-3) {
        const c = P(i, s * (half + 0.3), 0), T = [r.tx[i], 0, r.tz[i]];
        m.paint(L.plain, WHITE, 0.55);
        m.tube([c[0], c[1] - 0.3, c[2]], [c[0], c[1] + 0.82, c[2]], 0.05, 0.05, 8);
        m.paint(L.plain, [1, 0.45, 0.08], 0.25);
        m.box([c[0], c[1] + 0.7, c[2]], [0.053, 0.05, 0.053], T, [0, 1, 0], [-T[2], 0, T[0]]);
      }
      if (r.cls === "touge" && jp) {
        for (let i = a; i < b; i++) if (Math.abs(r.k[i]) > 0.036 && Math.sign(r.k[i]) === -s && Math.abs(r.k[i]) >= Math.abs(r.k[Math.max(0, i - 8)]) && Math.abs(r.k[i]) > Math.abs(r.k[Math.min(r.n - 1, i + 8)]) && i > 9 && Math.abs(r.k[i]) >= Math.max(...r.k.slice(i - 8, i + 9).map(Math.abs)) - 1e-9) {
          this.mirror(m, P(i, s * (half + 0.85), 0), [r.tz[i] * s, -r.tx[i] * s], [r.tx[i], r.tz[i]]);
          for (const d of [-7, -4, 4, 7]) {
            const j = clamp(i + d, 0, r.n - 1), c = P(j, s * (half + 0.75), 0);
            this.arrow(m, c, [-r.tz[j] * -s, r.tx[j] * -s], s * Math.sign(1));
          }
        }
      }
    }
  }
  mirror(m, p, f, t) {
    m.paint(L.plain, [0.95, 0.36, 0.05], 0.4);
    m.tube([p[0], p[1] - 0.4, p[2]], [p[0], p[1] + 2.5, p[2]], 0.045, 0.045, 10);
    for (const s of [-1, 1]) {
      const d = [f[0] * 0.8 + t[0] * s * 0.6, 0, f[1] * 0.8 + t[1] * s * 0.6], l = Math.hypot(d[0], d[2]), n = [d[0] / l, -0.12, d[2] / l], c = [p[0] + t[0] * s * 0.36, p[1] + 2.25, p[2] + t[1] * s * 0.36];
      m.paint(L.plain, [0.95, 0.36, 0.05], 0.4);
      m.tube([c[0] - n[0] * 0.08, c[1], c[2] - n[2] * 0.08], [c[0], c[1], c[2]], 0.33, 0.33, 20);
      m.paint(L.plain, [0.95, 0.97, 1], 0.02, 1);
      const x = [n[2], 0, -n[0]], y = [0, 1, 0], k = m.v(c[0] + n[0] * 0.03, c[1], c[2] + n[2] * 0.03, ...n, 0, 0);
      for (let i = 0; i <= 20; i++) {
        const a = i / 20 * 6.283, q = [Math.cos(a) * 0.29, Math.sin(a) * 0.29];
        m.v(c[0] + x[0] * q[0] + n[0] * 6e-3, c[1] + q[1], c[2] + x[2] * q[0] + n[2] * 6e-3, n[0] + x[0] * q[0] * 1.6, n[1] + q[1] * 1.6, n[2] + x[2] * q[0] * 1.6, 0, 0);
        if (i) m.tri(k, k + i, k + i + 1);
      }
    }
  }
  arrow(m, p, f, s) {
    const X = [f[1], 0, -f[0]], Z = [f[0], 0, f[1]];
    m.paint(L.metal, [0.7, 0.7, 0.7], 0.5, 0.4);
    m.tube([p[0], p[1] - 0.3, p[2]], [p[0], p[1] + 1.1, p[2]], 0.03, 0.03, 6);
    m.paint(L.plain, [0.98, 0.72, 0.04], 0.35);
    const c = [p[0] + Z[0] * 0.045, p[1] + 1.15, p[2] + Z[2] * 0.045];
    m.box(c, [0.24, 0.3, 0.012], X, [0, 1, 0], Z);
    m.paint(L.plain, [0.03, 0.03, 0.035], 0.5);
    const q = (x, y) => [c[0] + X[0] * x * s + Z[0] * 0.016, c[1] + y, c[2] + X[2] * x * s + Z[2] * 0.016];
    for (const o of [-0.1]) {
      const A = q(o, 0.22), B2 = q(o + 0.1, 0.22), C = q(o + 0.24, 0), D = q(o + 0.14, 0), E = q(o, -0.22), F2 = q(o + 0.1, -0.22);
      s > 0 ? (m.face(D, C, B2, A), m.face(E, F2, C, D)) : (m.face(A, B2, C, D), m.face(D, C, F2, E));
    }
  }
  // ---- trees: x, y, z, packed(model, turn, size, tone) ----
  trees(cx, cz) {
    const out = [], ox = cx * CS, oz = cz * CS, W = this.w, R = rng(hash2(cx, cz, 77) * 4e9), f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
    const put = (x, z, kind, s, sink = 0.15) => {
      const l = MODELS[kind], mo = l[R() * l.length | 0], y = W.surface(x, z).y - sink;
      u32[0] = 0;
      const pk = (mo | (R() * 255 | 0) << 5 | (clamp(s / 2, 0, 1) * 255 | 0) << 13 | (R() * 255 | 0) << 21) >>> 0;
      out.push(x, y, z, pk);
    };
    const step = 5.2, n = Math.floor(CS / step);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = ox + (i + R()) * step, z = oz + (j + R()) * step, q = R(), q2 = R();
      if (Math.abs(x) > 8150 || Math.abs(z) > 8150) continue;
      const [fo, lush, field] = this.map("a", x, z);
      if (fo < 0.06 && q > 0.012) continue;
      const y = W.ground(x, z);
      if (y < 1.4) continue;
      const m = W.near(x, z, 14), d = m ? Math.abs(m.u) - m.r.hw - m.r.sh : 99;
      if (d < 2.2) continue;
      const s = Math.hypot(W.ground(x + 3, z) - W.ground(x - 3, z), W.ground(x, z + 3) - W.ground(x, z - 3)) / 6;
      if (s > 1.15) continue;
      const reg = this.region(x, z), den = fo * (d < 8 ? 0.75 : 1);
      const kind = this.kind(reg, x, z, y, q2, d);
      if (!kind) continue;
      if (kind === "redwood") {
        if (q < den * 0.075 && d > 3.4) put(x, z, kind, 0.8 + R() * 0.5, 0.6);
        else if (q > 0.82) put(x, z, "fern", 0.9 + R() * 0.9, 0.05);
        continue;
      }
      if (q < den * (kind === "cedar" ? 0.62 : 0.42) && d > (kind === "cedar" ? 2.6 : 3)) put(x, z, kind, kind === "cedar" ? 0.62 + R() * 0.62 : 0.7 + R() * 0.55, 0.25);
      else if (q > 1 - fo * 0.3) put(x, z, R() < 0.6 ? "bush" : "fern", 0.8 + R() * 0.9, 0.06);
    }
    for (const [r, a, b] of this.byCell.get((cx + 64) * 256 + cz + 64) || []) {
      if (!JP(r.reg) || r.cls === "high") continue;
      const half = r.hw + r.sh, amt = r.reg === 0 ? 0.5 : r.reg === 1 ? 0.82 : 0.3;
      for (let i = a; i < b; i++) for (const s of [-1, 1]) {
        if (r.kind[i] || (i + (s > 0 ? 2 : 0)) % 4) continue;
        if (vnoise(r.s[i] / 150, r.id * 7.1 + s * 3.3, 5) > amt) continue;
        const I = this.side(r)[(s + 1) / 2];
        if (I.wall[i] > 0.1) continue;
        const u = s * (half + 2.3 + R() * 1.1), p = [r.x[i] - r.tz[i] * u, r.z[i] + r.tx[i] * u], q = W.near(p[0], p[1], 12);
        if (q && Math.abs(q.u) < q.r.hw + q.r.sh + 1.8) continue;
        const sl = Math.abs(W.ground(p[0], p[1]) - w_deck(r, i, s * half));
        if (sl > 4.5) continue;
        put(p[0], p[1], "cherry", 0.82 + R() * 0.42, 0.2);
      }
    }
    const o = new Float32Array(out.length), k = new Uint32Array(o.buffer);
    for (let i = 0; i < out.length; i += 4) {
      o[i] = out[i];
      o[i + 1] = out[i + 1];
      o[i + 2] = out[i + 2];
      k[i + 3] = out[i + 3];
    }
    return o;
  }
  region(x, z) {
    let b = 0, bd = 1e9;
    const wx = x / 1e3 + (vnoise(x / 700, z / 700, 1) - 0.5) * 0.5, wz = z / 1e3 + (vnoise(x / 700, z / 700, 2) - 0.5) * 0.5;
    for (const c of this.w.meta.regions) {
      const d = Math.hypot(wx - c[1], wz - c[2]) / c[3];
      if (d < bd) {
        bd = d;
        b = c[0];
      }
    }
    return b;
  }
  kind(reg, x, z, y, q, d) {
    const n = vnoise(x / 170, z / 170, 9), e = d < 14 ? 0.2 : 0;
    switch (reg) {
      case "pass":
      case "snow":
        return q < 0.66 - e + (n - 0.5) * 0.5 ? "cedar" : q < 0.9 ? "broad" : "maple";
      case "jcoast":
        return q < 0.5 ? "pine" : q < 0.7 ? "cedar" : "broad";
      case "valley":
        return q < 0.35 ? "cedar" : q < 0.85 ? "broad" : "maple";
      case "alps":
      case "lake":
        return q < 0.72 ? "cedar" : "broad";
      case "redwood":
        return "redwood";
      case "cliff":
      case "ocean":
        return q < 0.8 ? "pine" : "bush";
      case "vine":
        return q < 0.3 ? "pine" : "broad";
      case "ghat":
        return q < 0.7 ? "broad" : "pine";
      case "city":
      case "port":
        return q < 0.7 ? "broad" : "cherry";
      case "salt":
        return null;
      case "desert":
      case "canyon":
        return q < 0.3 ? "bush" : null;
      default:
        return "broad";
    }
  }
};
function w_deck(r, i, u) {
  const e = r.e[i], c = Math.max(-r.hw - 0.4, Math.min(r.hw + 0.4, u));
  return r.y[i] - e * u - 0.017 * Math.abs(c) * (1 - Math.min(1, Math.abs(e) * 16));
}

// src/worker.js
var B = null;
var wait = [];
var mapOf = async (u, n) => {
  const b = await createImageBitmap(await (await fetch(u)).blob(), { resizeWidth: n, resizeHeight: n, colorSpaceConversion: "none" }), c = new OffscreenCanvas(n, n), x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(b, 0, 0);
  return { n, d: x.getImageData(0, 0, n, n).data };
};
var run = ({ id, cx, cz }) => {
  let c;
  try {
    c = B.build(cx, cz);
  } catch (e) {
    postMessage({ id, err: String(e.stack || e) });
    return;
  }
  const tr = [c.trees.buffer];
  for (const k of ["road", "side", "prop"]) tr.push(c[k].v, c[k].i.buffer);
  postMessage({ id, c }, tr);
};
onmessage = async (e) => {
  const m = e.data;
  if (m.init) {
    const H = await loadHeights(m.base);
    const copy = H.slice();
    postMessage({ H: copy }, [copy.buffer]);
    const w = new World(m.base);
    await w.load(H);
    const [a, b] = await Promise.all([mapOf(m.base + "ground1.avif", 1024), mapOf(m.base + "ground2.avif", 512)]);
    B = new Builder(w, { a, b });
    postMessage({ ready: 1 });
    wait.splice(0).forEach(run);
    return;
  }
  if (!B) wait.push(m);
  else run(m);
};
