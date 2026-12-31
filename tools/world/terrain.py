"""Step 1: natural terrain for the whole map -> work/base.npz"""
import numpy as np, sys, time, os
sys.path.insert(0, os.path.dirname(__file__))
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import zoom, gaussian_filter, distance_transform_edt, map_coordinates
from PIL import Image, ImageDraw
from noise import fbm, ridged, erode, thermal
from layout import *
W = '/home/claude/work/'
SIZE = 16384.0
def grid(n):
    a = (np.arange(n) + 0.5) / n * SIZE - SIZE / 2
    X, Z = np.meshgrid(a, a); return X.astype(np.float32), Z.astype(np.float32)
def up(a, n): return zoom(a, n / a.shape[0], order=1 if n / a.shape[0] < 1 else 3, mode='nearest', grid_mode=True).astype(np.float32)
def smooth(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def coast_sd(n, warp=True):
    """signed distance to the shore in metres, + inland"""
    ss = 2; im = Image.new('L', (n * ss, n * ss), 0)
    pts = np.array(COAST) * 1000
    # Catmull-Rom so the shore is not a polygon
    P = []
    for i in range(len(pts)):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[(i + 1) % len(pts)], pts[(i + 2) % len(pts)]
        for t in np.linspace(0, 1, 12, endpoint=False):
            P.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    P = (np.array(P) + SIZE / 2) / SIZE * n * ss
    ImageDraw.Draw(im).polygon([tuple(p) for p in P], fill=255)
    m = np.array(im.resize((n, n), Image.BILINEAR), np.float32) / 255
    if warp:
        X, Z = grid(n); k = n / SIZE
        # straight quays in the city and port, wild shore elsewhere
        calm = np.exp(-(((X + 5900) / 1500) ** 2 + ((Z - 2300) / 2300) ** 2) ** 2)
        a = (1 - calm) * 1.0
        dx = fbm(X, Z, 900, 5, 11) * 210 * a + fbm(X, Z, 120, 3, 12) * 26 * a; dz = fbm(X, Z, 900, 5, 13) * 210 * a + fbm(X, Z, 120, 3, 14) * 26 * a
        gy, gx = np.mgrid[0:n, 0:n].astype(np.float32)
        m = map_coordinates(m, [gy + dz * k, gx + dx * k], order=1, mode='nearest')
    ins = m > 0.5; c = SIZE / n
    return ((distance_transform_edt(ins) - distance_transform_edt(~ins)) * c).astype(np.float32)

def weights(n):
    X, Z = grid(n)
    wx = X + fbm(X, Z, 1300, 4, 21) * 420; wz = Z + fbm(X, Z, 1300, 4, 22) * 420
    w = np.zeros((len(REG), n, n), np.float32)
    for name, cx, cz, r in CENTRES:
        d2 = ((wx - cx * 1000) ** 2 + (wz - cz * 1000) ** 2) / (r * 1000) ** 2
        w[RID[name]] = np.maximum(w[RID[name]], np.exp(-d2 * 1.6))
    w = (w + 1e-9) ** 4; w /= w.sum(0); return w

def main():
    t0 = time.time(); n = 1024; X, Z = grid(n)
    c = np.array(CTRL, np.float64); q = 192; a = (np.arange(q) + .5) / q * 16 - 8; QX, QZ = np.meshgrid(a, a); Q = np.stack([QX.ravel(), QZ.ravel()], 1)
    h = up(RBFInterpolator(c[:, :2], c[:, 2], kernel='thin_plate_spline', smoothing=1e-3)(Q).reshape(q, q).astype(np.float32), n)
    r = np.clip(up(RBFInterpolator(c[:, :2], c[:, 3], kernel='linear', smoothing=1e-3)(Q).reshape(q, q).astype(np.float32), n), 0, 480)
    W8 = weights(n); R = lambda *k: sum(W8[RID[i]] for i in k)
    print('rbf', time.time() - t0)
    wx = X + fbm(X, Z, 1500, 4, 31) * 260; wz = Z + fbm(X, Z, 1500, 4, 32) * 260
    rg = ridged(wx, wz, 2300, 7, 41, gain=.5, sharp=.55)
    rg2 = ridged(wx + 900, wz, 760, 5, 47, gain=.5, sharp=.4)
    f = fbm(X, Z, 700, 6, 43)
    H = h + r * ((rg - .34) * 1.75 + (rg2 - .33) * .55) + np.minimum(r, 60) * f * .7
    # soft hills for vineyards and redwoods
    H += R('vine') * (fbm(X, Z, 620, 3, 51) * 46) + R('redwood') * fbm(X, Z, 800, 4, 52) * 60
    # never let mountain noise dig under the plains
    sd = coast_sd(n); np.save(W + 'sd1024.npy', sd)
    # canyon: a plateau cut by winding gorges with stepped walls
    can = smooth(.25, .75, R('canyon')) * smooth(0, 500, sd)
    g1 = np.abs(fbm(X + fbm(X, Z, 700, 3, 62) * 260, Z, 1500, 3, 61, gain=.38)); g2 = np.abs(fbm(X, Z + fbm(X, Z, 500, 3, 64) * 200, 800, 3, 63, gain=.4))
    depth = 1 - smooth(.015, .16, np.minimum(g1, g2 * 1.35 + .02)); d2 = np.zeros_like(depth); steps = 5
    s = depth * steps; fl = np.floor(s); fr = s - fl; d2 = (fl + smooth(.32, .62, fr)) / steps
    plate = 292 + fbm(X, Z, 420, 4, 65) * 26; mes = plate - d2 * 168
    H = H * (1 - can) + mes * can
    # shore: beaches slope gently, cliffs rise at once
    steep = np.clip(R('cliff', 'ocean') * 1.4 + R('jcoast') * .75 + R('snow') + R('lake') + R('alps') + R('pass') * .8 + R('redwood'), 0, 1)
    L = 420 * (1 - steep) + 62 * steep + 1; L = np.where(R('city', 'port') > .5, 30, L); L = gaussian_filter(L, 3)
    land = 1 - np.exp(-np.maximum(sd, 0) / L)
    low = np.maximum(H, 1.8 + 3 * np.minimum(1, sd / 400))
    sea = -3.5 - 46 * (1 - np.exp(np.minimum(sd, 0) / 380))
    H = np.where(sd > 0, .6 + low * land, sea * (1 - np.exp(np.minimum(sd, 0) / 40)))
    # lake bowl
    lx, lz = LAKE_C; ang = np.arctan2(Z / 1000 - lz, X / 1000 - lx); rr = np.hypot((X / 1000 - lx) * 1.0, (Z / 1000 - lz) * .82)
    ro = 1.02 + .2 * np.sin(ang * 2 + .6) + .12 * np.sin(ang * 3 + 2) + fbm(X, Z, 500, 4, 71) * .16
    lk = rr / ro; H = np.where(lk < 1.35, np.minimum(H, LAKE + 6 + 240 * np.maximum(0, lk - 1.0) ** 1.15 * 1.9 + 200 * smooth(1.12, 1.35, lk)), H)
    H = np.where(lk < 1.0, np.minimum(H, LAKE - 1.0 - 26 * (1 - lk ** 2)), H)
    H = np.where((lk >= 1) & (lk < 1.4), np.maximum(H, LAKE + 1.5 + 14 * (lk - 1) / .4), H)
    np.save(W + 'h1024.npy', H.astype(np.float32)); print('macro', time.time() - t0, H.min(), H.max())
    # erosion at 8 m
    n2 = 2048; H2 = up(H, n2).copy(); X2, Z2 = grid(n2); r2 = np.maximum(up(r, n2), 0); H2 += fbm(X2, Z2, 90, 4, 81) * np.minimum(r2, 90) * .06
    rough = np.clip(r2 / 90, 0, 1); can2 = np.clip(up(can, n2), 0, 1); hard = np.clip(.04 + .9 * rough + .35 * can2, 0, 1).astype(np.float32)
    H2 = np.ascontiguousarray(H2.astype(np.float32)); pre = H2.copy()
    flow = erode(H2, 1500000, 5, 8.0, hard); print('erosion', time.time() - t0)
    tal = (.85 + 1.2 * can2).astype(np.float32); H2 = thermal(H2, 8.0, tal, .12, 14)
    H2 = pre + (H2 - pre) * np.clip(rough * 1.2 + can2, 0, 1)
    sd2 = up(sd, n2); H2 = np.where((sd2 > 4) & (H2 < 1.2), 1.2, H2)
    np.savez(W + 'base.npz', H=H2, flow=flow, rough=rough, can=can2, sd=sd2)
    np.save(W + 'w1024.npy', W8); print('done', time.time() - t0, H2.min(), H2.max())
def shade(H, cell, out, size=1024):
    gy, gx = np.gradient(H, cell); nx, ny, nz = -gx, np.ones_like(H), -gy; l = np.sqrt(nx * nx + 1 + nz * nz)
    s = np.clip((nx * -.5 + ny * .7 + nz * -.5) / l, 0, 1)
    c = np.zeros(H.shape + (3,)); t = np.clip(H / 1300, 0, 1)[..., None]
    col = np.array([.36, .46, .24]) * (1 - t) + np.array([.95, .95, .97]) * t
    c = col * s[..., None] * 1.25; w = H < 0; c[w] = np.array([.12, .25, .36]) * (1 + np.clip(H[w], -60, 0)[:, None] / 90)
    Image.fromarray((np.clip(c, 0, 1) ** .8 * 255).astype(np.uint8)).resize((size, size), Image.LANCZOS).save(out, quality=85)
if __name__ == '__main__':
    main(); d = np.load(W + 'base.npz'); shade(d['H'], 8, '/tmp/world.jpg')
