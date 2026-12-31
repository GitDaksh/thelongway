"""Fast noise helpers (numba). Units: metres in, unit-range out."""
import numpy as np
from numba import njit, prange
import math

@njit(inline='always')
def _h(ix, iz, seed):
    n = (ix * 374761393 + iz * 668265263 + seed * 362437) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
    n = n ^ (n >> 16)
    return n

@njit(inline='always')
def grad(ix, iz, x, z, seed):
    a = _h(ix, iz, seed) * (6.283185307179586 / 4294967296.0)
    return math.cos(a) * x + math.sin(a) * z

@njit(inline='always')
def gnoise(x, z, seed):
    ix = math.floor(x); iz = math.floor(z)
    fx = x - ix; fz = z - iz
    ix = int(ix); iz = int(iz)
    u = fx * fx * fx * (fx * (fx * 6 - 15) + 10); v = fz * fz * fz * (fz * (fz * 6 - 15) + 10)
    a = grad(ix, iz, fx, fz, seed); b = grad(ix + 1, iz, fx - 1, fz, seed)
    c = grad(ix, iz + 1, fx, fz - 1, seed); d = grad(ix + 1, iz + 1, fx - 1, fz - 1, seed)
    return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5

@njit(parallel=True)
def fbm(X, Z, scale, octaves, seed, gain=0.5, lac=2.03):
    out = np.zeros(X.shape, np.float32)
    for i in prange(X.shape[0]):
        for j in range(X.shape[1]):
            f = 1.0 / scale; a = 1.0; s = 0.0; n = 0.0
            for o in range(octaves):
                s += a * gnoise(X[i, j] * f + o * 17.3, Z[i, j] * f - o * 9.1, seed + o)
                n += a; a *= gain; f *= lac
            out[i, j] = s / n
    return out

@njit(parallel=True)
def ridged(X, Z, scale, octaves, seed, gain=0.5, lac=2.07, sharp=1.0):
    out = np.zeros(X.shape, np.float32)
    for i in prange(X.shape[0]):
        for j in range(X.shape[1]):
            f = 1.0 / scale; a = 1.0; s = 0.0; n = 0.0; w = 1.0
            for o in range(octaves):
                v = 1.0 - abs(gnoise(X[i, j] * f + o * 13.7, Z[i, j] * f + o * 5.3, seed + o)) * 1.35
                if v < 0: v = 0.0
                v = v ** (1.0 + sharp)
                s += a * v * w; n += a
                w = min(1.0, max(0.0, v * 1.6))
                a *= gain; f *= lac
            out[i, j] = s / n
    return out

@njit(parallel=True)
def erode(H, drops, seed, cell, hard, inertia=0.06, capacity=5.0, deposit=0.28, erosion=0.32, evap=0.015, life=64, minslope=0.008, radius=2):
    """Droplet erosion. hard in 0..1 scales how much material may leave. Returns the flow map."""
    n = H.shape[0]
    flow = np.zeros(H.shape, np.float32)
    nt = 64
    for t in prange(nt):
        np.random.seed(seed + t)
        for k in range(drops // nt):
            x = np.random.random() * (n - 4) + 1.5; z = np.random.random() * (n - 4) + 1.5
            dx = 0.0; dz = 0.0; vel = 1.0; water = 1.0; sed = 0.0
            for s in range(life):
                ix = int(x); iz = int(z); u = x - ix; v = z - iz
                h00 = H[iz, ix]; h10 = H[iz, ix + 1]; h01 = H[iz + 1, ix]; h11 = H[iz + 1, ix + 1]
                gx = (h10 - h00) * (1 - v) + (h11 - h01) * v
                gz = (h01 - h00) * (1 - u) + (h11 - h10) * u
                h = h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v
                if h < 0.5: break
                dx = dx * inertia - gx * (1 - inertia); dz = dz * inertia - gz * (1 - inertia)
                l = math.sqrt(dx * dx + dz * dz)
                if l < 1e-6: break
                dx /= l; dz /= l
                nx = x + dx; nz = z + dz
                if nx < 2 or nz < 2 or nx > n - 4 or nz > n - 4: break
                jx = int(nx); jz = int(nz); a = nx - jx; b = nz - jz
                nh = H[jz, jx] * (1 - a) * (1 - b) + H[jz, jx + 1] * a * (1 - b) + H[jz + 1, jx] * (1 - a) * b + H[jz + 1, jx + 1] * a * b
                dh = nh - h
                flow[iz, ix] += water
                cap = max(-dh / cell, minslope) * vel * water * capacity
                if sed > cap or dh > 0:
                    dep = min(dh, sed) if dh > 0 else (sed - cap) * deposit
                    sed -= dep
                    H[iz, ix] += dep * (1 - u) * (1 - v); H[iz, ix + 1] += dep * u * (1 - v)
                    H[iz + 1, ix] += dep * (1 - u) * v; H[iz + 1, ix + 1] += dep * u * v
                else:
                    er = min((cap - sed) * erosion, -dh) * hard[iz, ix]
                    sed += er
                    tw = 0.0
                    for oz in range(-radius, radius + 1):
                        for ox in range(-radius, radius + 1):
                            w = radius + 0.5 - math.sqrt((ox + ix - x) ** 2 + (oz + iz - z) ** 2)
                            if w > 0: tw += w
                    for oz in range(-radius, radius + 1):
                        for ox in range(-radius, radius + 1):
                            w = radius + 0.5 - math.sqrt((ox + ix - x) ** 2 + (oz + iz - z) ** 2)
                            if w > 0:
                                qz = min(n - 1, max(0, iz + oz)); qx = min(n - 1, max(0, ix + ox))
                                H[qz, qx] -= er * w / tw
                vel = math.sqrt(max(0.05, vel * vel - dh * 0.35))
                if vel > 6: vel = 6.0
                water *= 1 - evap
                x = nx; z = nz
    return flow

@njit(parallel=True)
def thermal(H, cell, talus, k, iters):
    n = H.shape[0]
    for it in range(iters):
        D = np.zeros(H.shape, np.float32)
        for i in prange(1, n - 1):
            for j in range(1, n - 1):
                h = H[i, j]; t = talus[i, j] * cell; s = 0.0
                for (a, b) in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    d = H[i + a, j + b] - h
                    if d > t: s += (d - t)
                    elif d < -t: s += (d + t)
                D[i, j] = s * k
        H += D
    return H
