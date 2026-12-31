"""Road finding: a car-like search that only makes bends and climbs a real road could have, then smoothing and a drivable height profile."""
import numpy as np, math, heapq
from numba import njit
from scipy.ndimage import gaussian_filter1d
HALF = 8192.0

@njit(cache=True)
def bil(H, x, z, cell):
    n = H.shape[0]; u = (x + HALF) / cell - .5; v = (z + HALF) / cell - .5
    u = min(max(u, 0.0), n - 1.001); v = min(max(v, 0.0), n - 1.001); i = int(u); j = int(v); a = u - i; b = v - j
    return (H[j, i] * (1 - a) + H[j, i + 1] * a) * (1 - b) + (H[j + 1, i] * (1 - a) + H[j + 1, i + 1] * a) * b

@njit(cache=True)
def astar(H, cell, block, sx, sz, sth, gx, gz, gth, useg, kmax, gmax, wg, wk, ws, wcut, margin, step, maxn):
    """state = cell x heading. Returns list of (x, z, th, k)."""
    NH = 32; C = 8.0
    x0 = min(sx, gx) - margin; z0 = min(sz, gz) - margin; W = int((max(sx, gx) + margin - x0) / C) + 1; D = int((max(sz, gz) + margin - z0) / C) + 1
    best = np.full(W * D * NH, 1e18, np.float32); done = np.zeros(W * D * NH, np.bool_)
    X = np.zeros(maxn, np.float32); Z = np.zeros(maxn, np.float32); T = np.zeros(maxn, np.float32); K = np.zeros(maxn, np.float32); Gc = np.zeros(maxn, np.float32); P = np.full(maxn, -1, np.int32)
    ks = np.array([0.0, .2, -.2, .5, -.5, 1.0, -1.0]) * kmax
    X[0] = sx; Z[0] = sz; T[0] = sth; n = 1; q = [(0.0, 0)]; hg = bil(H, gx, gz, cell); found = -1; bestd = 1e18; besti = 0; it = 0
    while len(q) > 0:
        f, i = heapq.heappop(q); x = X[i]; z = Z[i]; th = T[i]; it += 1
        c = int((z - z0) / C) * W + int((x - x0) / C); hi = int((th % 6.283185307) / 6.283185307 * NH) % NH; s = c * NH + hi
        if done[s]: continue
        done[s] = True
        d = math.hypot(gx - x, gz - z)
        if d < bestd: bestd = d; besti = i
        if d < step * 1.1:
            dt = abs((th - gth + 3.14159265) % 6.283185307 - 3.14159265)
            if useg == 0 or dt < .55: found = i; break
        h0 = bil(H, x, z, cell)
        for k in ks:
            if abs(k - K[i]) > kmax * 1.55 and K[i] * k < 0: continue
            L = step; nt = th + k * L; mx = x + math.cos(th + k * L * .25) * L * .5; mz = z + math.sin(th + k * L * .25) * L * .5
            nx = mx + math.cos(th + k * L * .75) * L * .5; nz = mz + math.sin(th + k * L * .75) * L * .5
            ix = int((nx - x0) / C); iz = int((nz - z0) / C)
            if ix < 1 or iz < 1 or ix >= W - 1 or iz >= D - 1: continue
            bx = int((nx + HALF) / 16.0); bz = int((nz + HALF) / 16.0)
            if bx < 1 or bz < 1 or bx > 1022 or bz > 1022: continue
            b = block[bz, bx]
            if b >= 200: continue
            h1 = bil(H, nx, nz, cell); hm = bil(H, mx, mz, cell); g = abs(h1 - h0) / L; gm = max(abs(hm - h0), abs(h1 - hm)) / (L * .5)
            px = -math.sin(nt) * 9; pz = math.cos(nt) * 9; side = abs(bil(H, nx + px, nz + pz, cell) - bil(H, nx - px, nz - pz, cell)) / 18
            over = max(0.0, g - gmax) / gmax; cost = L * (1 + wg * (g / gmax) ** 2 + 26 * over + 90 * over * over + wk * (abs(k) / kmax) ** 1.5 + ws * side * side + wcut * max(0.0, gm - gmax * 1.6) + b * .08)
            ng = Gc[i] + cost; hh = int((nt % 6.283185307) / 6.283185307 * NH) % NH; ns = (iz * W + ix) * NH + hh
            if done[ns] or ng >= best[ns]: continue
            if n >= maxn: break
            best[ns] = ng; X[n] = nx; Z[n] = nz; T[n] = nt; K[n] = k; Gc[n] = ng; P[n] = i
            e = max(math.hypot(gx - nx, gz - nz), abs(hg - h1) / gmax * .92)
            heapq.heappush(q, (ng + e, n)); n += 1
        if n >= maxn: break
    i = found if found >= 0 else besti; out = []
    while i >= 0: out.append((float(X[i]), float(Z[i]), float(T[i]), float(K[i]))); i = P[i]
    return out[::-1], found >= 0, bestd, it

def resample(p, ds):
    p = np.asarray(p, float); d = np.r_[0, np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))]; keep = np.r_[True, np.diff(d) > 1e-6]; p = p[keep]; d = d[keep]; n = max(2, int(round(d[-1] / ds)) + 1); s = np.linspace(0, d[-1], n)
    return np.stack([np.interp(s, d, p[:, i]) for i in range(p.shape[1])], 1)

def smooth_line(p, ds=2.0, sig=9.0, fix=True):
    """smooth the heading so bends tighten and open gradually, then pin both ends"""
    p = resample(p, ds); a, b = p[0].copy(), p[-1].copy(); d = np.diff(p[:, :2], axis=0); th = np.unwrap(np.arctan2(d[:, 1], d[:, 0])); L = np.hypot(d[:, 0], d[:, 1])
    th2 = gaussian_filter1d(th, sig / ds, mode='nearest'); q = np.vstack([a[:2], a[:2] + np.cumsum(np.stack([np.cos(th2) * L, np.sin(th2) * L], 1), 0)])
    # pull back towards the found path so long roads do not drift
    e = p[:, :2] - q; e = np.stack([gaussian_filter1d(e[:, i], 60 / ds, mode='nearest') for i in (0, 1)], 1); q += e
    if fix:
        n = len(q); w = min(n // 2, int(40 / ds)); t = np.linspace(1, 0, w) ** 2 * (3 - 2 * np.linspace(1, 0, w)); q[:w] += (a[:2] - q[0]) * t[:, None]; q[-w:] += (b[:2] - q[-1]) * t[::-1][:, None]
    return resample(q, ds)

def curvature(q, ds):
    d = np.gradient(q, axis=0); th = np.unwrap(np.arctan2(d[:, 1], d[:, 0])); return gaussian_filter1d(np.gradient(th) / np.maximum(1e-6, np.hypot(d[:, 0], d[:, 1])), 3, mode='nearest')

def profile(H, cell, q, ds, gmax, sig=45, h0=None, h1=None, lo=None):
    h = np.array([bil(H, x, z, cell) for x, z in q]); n = len(h)
    if lo is not None: h = np.maximum(h, lo)
    y = gaussian_filter1d(h, sig / ds, mode='nearest')
    pin = np.zeros(n); tgt = y.copy()
    for (v, i0) in ((h0, 0), (h1, n - 1)):
        if v is not None: s = np.abs(np.arange(n) - i0) * ds; w = np.exp(-(s / 55) ** 2); y = y * (1 - w) + v * w
    m = gmax * ds
    for it in range(400):
        d = np.diff(y); o = np.abs(d) - m
        if o.max() < 1e-4: break
        f = np.where(o > 0, np.sign(d) * o * .5, 0); y[:-1] += f; y[1:] -= f
        if h0 is not None: y[0] = h0
        if h1 is not None: y[-1] = h1
    y = gaussian_filter1d(y, 14 / ds, mode='nearest')
    if h0 is not None: w = np.exp(-(np.arange(n) * ds / 16) ** 2); y = y * (1 - w) + h0 * w
    if h1 is not None: w = np.exp(-(np.arange(n)[::-1] * ds / 16) ** 2); y = y * (1 - w) + h1 * w
    return y
