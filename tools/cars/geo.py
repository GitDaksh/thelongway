"""Surface tools for car bodies: smooth lofts, exact cuts along curves, panel gaps, lathes."""
import numpy as np, math
from scipy.interpolate import PchipInterpolator, CubicSpline
from scipy.ndimage import gaussian_filter1d
class Msh:
    """v positions, n normals, f triangles, all numpy"""
    def __init__(s, v=None, n=None, f=None, uv=None): s.v = np.zeros((0, 3)) if v is None else np.asarray(v, float); s.n = np.zeros((0, 3)) if n is None else np.asarray(n, float); s.f = np.zeros((0, 3), int) if f is None else np.asarray(f, int); s.uv = np.zeros((len(s.v), 2)) if uv is None else np.asarray(uv, float)
    def copy(s): return Msh(s.v.copy(), s.n.copy(), s.f.copy(), s.uv.copy())
    def clean(s):
        if len(s.f) == 0: return Msh()
        a = s.v[s.f]; ar = np.linalg.norm(np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]), axis=1); f = s.f[ar > 1e-12]; u, i = np.unique(f, return_inverse=True); return Msh(s.v[u], s.n[u], i.reshape(-1, 3), s.uv[u])
    def mirror(s, ax=0): m = s.copy(); m.v[:, ax] *= -1; m.n[:, ax] *= -1; m.f = m.f[:, ::-1]; return m
    def move(s, d): m = s.copy(); m.v = m.v + np.asarray(d); return m
    def flip(s): m = s.copy(); m.f = m.f[:, ::-1]; m.n = -m.n; return m
    def xf(s, R, t=(0, 0, 0)): m = s.copy(); R = np.asarray(R, float); m.v = m.v @ R.T + np.asarray(t); m.n = m.n @ R.T; return m
def join(*ms):
    ms = [m for m in ms if len(m.f)];
    if not ms: return Msh()
    o = 0; F = []
    for m in ms: F.append(m.f + o); o += len(m.v)
    return Msh(np.vstack([m.v for m in ms]), np.vstack([m.n for m in ms]), np.vstack(F), np.vstack([m.uv for m in ms]))
def nrm(a): return a / np.maximum(1e-12, np.linalg.norm(a, axis=-1, keepdims=True))
def vnorm(m, angle=None):
    """area-weighted normals, welded by position; faces sharper than `angle` keep an edge"""
    a = m.v[m.f]; fn = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0])
    if angle is None:
        key = np.round(m.v * 20000).astype(np.int64); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel(); N = np.zeros((inv.max() + 1, 3)); [np.add.at(N, inv[m.f[:, k]], fn) for k in range(3)]; m.n = nrm(N[inv]); return m
    c = math.cos(math.radians(angle)); v = a.reshape(-1, 3); f = np.arange(len(v)).reshape(-1, 3); key = np.round(v * 20000).astype(np.int64); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel(); fu = nrm(fn); face = np.repeat(np.arange(len(fn)), 3); order = np.argsort(inv, kind='stable'); n = np.zeros_like(v); st = np.r_[0, np.where(np.diff(inv[order]))[0] + 1, len(order)]
    for i in range(len(st) - 1): g = order[st[i]:st[i + 1]]; fa = face[g]; U = fu[fa]; W = fn[fa]; D = U @ U.T > c; n[g] = D @ W
    return Msh(v, nrm(n), f, m.uv[m.f].reshape(-1, 2))
def grid(P, flip=False, uv=None):
    """surface from an array of points [i][j]"""
    P = np.asarray(P, float); a, b = P.shape[:2]; idx = np.arange(a * b).reshape(a, b); q = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4); f = np.vstack([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]); f = f[:, ::-1] if flip else f
    du = np.gradient(P, axis=0); dv = np.gradient(P, axis=1); n = nrm(np.cross(dv, du).reshape(-1, 3)); n = -n if flip else n; uu = np.stack(np.meshgrid(np.linspace(0, 1, a), np.linspace(0, 1, b), indexing='ij'), -1).reshape(-1, 2) if uv is None else uv; return Msh(P.reshape(-1, 3), n, f, uu)
def cut(m, d):
    """split along d = 0 (d: value per vertex). Returns (part where d > 0, part where d <= 0)"""
    d = np.asarray(d, float).copy(); d[np.abs(d) < 1e-7] = 1e-7; s = d > 0; t = s[m.f]; k = t.sum(1); P = m.f[k == 3]; Q = m.f[k == 0]; mix = m.f[(k == 1) | (k == 2)]
    if not len(mix): return Msh(m.v, m.n, P, m.uv).clean(), Msh(m.v, m.n, Q, m.uv).clean()
    V = [m.v]; N = [m.n]; UV = [m.uv]; base = len(m.v); E = {}; new = []; pf = []; qf = []
    def mid(a, b):
        e = (a, b) if a < b else (b, a); i = E.get(e)
        if i is None: w = d[a] / (d[a] - d[b]); new.append((a, b, w)); i = base + len(new) - 1; E[e] = i
        return i
    for tri in mix:
        S = s[tri]; o = int(np.argmax(S)) if S.sum() == 1 else int(np.argmin(S)); a, b, c = tri[o], tri[(o + 1) % 3], tri[(o + 2) % 3]; x, y = mid(a, b), mid(a, c); one = [(a, x, y)]; two = [(x, b, c), (x, c, y)]
        if S.sum() == 1: pf += one; qf += two
        else: qf += one; pf += two
    A = np.array([q[0] for q in new]); B = np.array([q[1] for q in new]); w = np.array([q[2] for q in new])[:, None]; v = np.vstack([m.v, m.v[A] * (1 - w) + m.v[B] * w]); n = np.vstack([m.n, nrm(m.n[A] * (1 - w) + m.n[B] * w)]); uv = np.vstack([m.uv, m.uv[A] * (1 - w) + m.uv[B] * w]); return Msh(v, n, np.vstack([P, np.array(pf, int).reshape(-1, 3)]), uv).clean(), Msh(v, n, np.vstack([Q, np.array(qf, int).reshape(-1, 3)]), uv).clean()
# ---- signed distances of flat outlines ----
def poly_sd(p, poly, closed=True):
    """distance to a polyline; negative inside when closed"""
    p = np.asarray(p, float); q = np.asarray(poly, float); a = q if closed else q[:-1]; b = np.roll(q, -1, 0) if closed else q[1:]; best = np.full(len(p), 1e9); ins = np.zeros(len(p), bool); side = np.ones(len(p))
    for u, v in zip(a, b):
        e = v - u; w = p - u; t = np.clip((w @ e) / max(1e-12, e @ e), 0, 1); d = np.hypot(*(w - t[:, None] * e).T); cr = e[0] * w[:, 1] - e[1] * w[:, 0]; side = np.where(d < best - 1e-9, np.where(cr < 0, -1, 1), side); best = np.minimum(best, d)
        if closed: c = (u[1] <= p[:, 1]) != (v[1] <= p[:, 1]); x = u[0] + (p[:, 1] - u[1]) * (e[0] / (e[1] if abs(e[1]) > 1e-12 else 1e-12)); ins ^= c & (p[:, 0] < x)
    return np.where(ins, -best, best) if closed else best * side
def round_poly(pts, r=.02, n=7):
    """rounded corners; pts may carry their own radius as a third number"""
    out = []; m = len(pts)
    for i in range(m):
        p = np.array(pts[i][:2], float); rr = pts[i][2] if len(pts[i]) > 2 else r; a = np.array(pts[i - 1][:2], float); b = np.array(pts[(i + 1) % m][:2], float); da, db = nrm(a - p), nrm(b - p); L = min(rr, np.linalg.norm(a - p) * .48, np.linalg.norm(b - p) * .48)
        if L < 1e-5: out.append(p); continue
        A, B = p + da * L, p + db * L
        for t in np.linspace(0, 1, n): out.append(A * (1 - t) ** 2 + 2 * p * t * (1 - t) + B * t * t)
    return np.array(out)
def curve(keys, vals, x, kind='pchip'): return PchipInterpolator(keys, vals)(x) if kind == 'pchip' else CubicSpline(keys, vals, bc_type='natural')(x)
def bspline(P, n, closed=False):
    """uniform cubic B-spline through control rows, ends pinned"""
    P = np.asarray(P, float); C = np.concatenate([[2 * P[0] - P[1]], P, [2 * P[-1] - P[-2]]]); k = len(P) - 1; t = np.linspace(0, k, n); i = np.clip(t.astype(int), 0, k - 1); u = (t - i).reshape(-1, *([1] * (P.ndim - 1))); a, b, c, d = C[i], C[i + 1], C[i + 2], C[i + 3]; return ((1 - u) ** 3 * a + (3 * u ** 3 - 6 * u ** 2 + 4) * b + (-3 * u ** 3 + 3 * u ** 2 + 3 * u + 1) * c + u ** 3 * d) / 6
def lathe(prof, seg=48, axis=0, ang=2 * math.pi, start=0, uvr=1):
    """spin (offset along axis, radius) pairs"""
    prof = np.asarray(prof, float); a = np.linspace(0, ang, seg + 1) + start; P = np.zeros((len(prof), seg + 1, 3)); o = [i for i in range(3) if i != axis]; P[..., axis] = prof[:, None, 0]; P[..., o[0]] = prof[:, None, 1] * np.cos(a); P[..., o[1]] = prof[:, None, 1] * np.sin(a); return grid(P, flip=(axis == 1))
def extrude_edge(m, d, depth, dirv=None, taper=0):
    """walls from the open border of m (the part of it where `d` is about 0) going inwards"""
    e = np.vstack([m.f[:, [0, 1]], m.f[:, [1, 2]], m.f[:, [2, 0]]]); s = np.sort(e, 1); u, idx, c = np.unique(s, axis=0, return_index=True, return_counts=True); b = e[idx[c == 1]]; b = b[(np.abs(d[b]) < 1.5e-4).all(1)]
    if not len(b): return Msh()
    A, B = m.v[b[:, 0]], m.v[b[:, 1]]; na, nb = m.n[b[:, 0]], m.n[b[:, 1]]; da = -na * depth if dirv is None else np.tile(np.asarray(dirv, float) * depth, (len(b), 1)); db = -nb * depth if dirv is None else da; k = len(b); v = np.vstack([A, B, B + db, A + da]); f = np.vstack([np.stack([np.arange(k), np.arange(k) + 3 * k, np.arange(k) + 2 * k], 1), np.stack([np.arange(k), np.arange(k) + 2 * k, np.arange(k) + k], 1)]); return vnorm(Msh(v, np.zeros_like(v), f), 50)
def box(c, h, R=None, bevel=0):
    c = np.asarray(c, float); h = np.asarray(h, float); V = []; F = []; N = []
    for ax in range(3):
        for s in (-1, 1):
            u, w = [(1, 2), (2, 0), (0, 1)][ax]; q = []
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)): p = np.zeros(3); p[ax] = s * h[ax]; p[u] = a * h[u]; p[w] = b * h[w]; q.append(p)
            k = len(V); V += q; n = np.zeros(3); n[ax] = s; N += [n] * 4; F += [(k, k + 1, k + 2), (k, k + 2, k + 3)] if s > 0 else [(k, k + 2, k + 1), (k, k + 3, k + 2)]
    m = Msh(V, N, F)
    if R is not None: m = m.xf(R)
    return m.move(c)
def tube(pts, r, seg=10, closed=False, caps=True):
    pts = np.asarray(pts, float); n = len(pts); r = np.broadcast_to(np.asarray(r, float), (n,)); d = nrm(np.gradient(pts, axis=0)) if not closed else nrm(np.roll(pts, -1, 0) - np.roll(pts, 1, 0)); up = np.array([0, 1, 0.]) if abs(d[0][1]) < .9 else np.array([1., 0, 0]); P = []; x = nrm(np.cross(up, d[0]))
    for i in range(n): x = nrm(x - d[i] * (x @ d[i])); y = np.cross(d[i], x); a = np.linspace(0, 2 * math.pi, seg + 1); P.append(pts[i] + (np.cos(a)[:, None] * x + np.sin(a)[:, None] * y) * r[i])
    if closed: P.append(P[0])
    m = grid(np.array(P)); 
    if caps and not closed:
        for i, s in ((0, -1), (n - 1, 1)): k = np.vstack([[pts[i]], P[i][:-1]]); q = np.arange(seg); f = np.stack([np.zeros(seg, int), q + 1, (q + 1) % seg + 1], 1); m = join(m, Msh(k, np.tile(d[i] * s, (seg + 1, 1)), f if s > 0 else f[:, ::-1]))
    return m

def to(m, p):
    """turn the whole piece so that it faces the point p"""
    if not len(m.f): return m
    a = m.v[m.f]; c = a.mean(1); n = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]); return m if (n * (np.asarray(p, float) - c)).sum() > 0 else m.flip()
def away(m, p): return to(m, p).flip()
def fix(m):
    """make stored normals agree with the way each triangle faces"""
    a = m.v[m.f]; g = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]); d = (g * m.n[m.f].sum(1)).sum(1); bad = (d < 0).mean() if len(d) else 0; return bad
