"""Step 3: cut the roads, river and fields into the land and write everything the game loads."""
import numpy as np, sys, os, time, pickle, math, json, gzip, struct
sys.path.insert(0, os.path.dirname(__file__))
from numba import njit, prange
from noise import fbm, ridged
from layout import *
from terrain import grid, up, smooth, shade, W
from route import bil, resample, smooth_line
from scipy.ndimage import gaussian_filter, uniform_filter, zoom, map_coordinates
OUT = os.path.join(os.path.dirname(__file__), '../../public/data/'); HALF = 8192.0

@njit(cache=True)
def stamp(P, n, cell, R, LB, UB, D1, Y1, CORE):
    # P: x, z, y, core half width, fill slope, cut slope, kind
    for k in range(P.shape[0]):
        x, z, y, e, fs, cs, kd = P[k]
        i0 = max(0, int((z - R + HALF) / cell - .5)); i1 = min(n - 1, int((z + R + HALF) / cell + .5)); j0 = max(0, int((x - R + HALF) / cell - .5)); j1 = min(n - 1, int((x + R + HALF) / cell + .5))
        for i in range(i0, i1 + 1):
            for j in range(j0, j1 + 1):
                d = math.hypot((j + .5) * cell - HALF - x, (i + .5) * cell - HALF - z)
                if d > R: continue
                o = max(0.0, d - e)
                if kd == 0:
                    LB[i, j] = max(LB[i, j], y - fs * o); UB[i, j] = min(UB[i, j], y + cs * o)
                    if d < D1[i, j]: D1[i, j] = d; Y1[i, j] = y; CORE[i, j] = e
                elif kd == 2: UB[i, j] = min(UB[i, j], y - 2.2 + cs * o)

def main():
    t0 = time.time(); b = np.load(W + 'base.npz'); n = 4096; cell = 4.0; X, Z = grid(n)
    H = up(b['H'], n); rough = np.clip(up(b['rough'], n), 0, 1); can = np.clip(up(b['can'], n), 0, 1); sd = up(b['sd'], n); W8 = np.load(W + 'w1024.npy'); w = lambda *k: np.clip(up(sum(W8[RID[i]] for i in k), n), 0, 1)
    H += fbm(X, Z, 34, 3, 91) * (rough * 1.1 + can * .5) * smooth(0, 60, sd)
    rd = pickle.load(open(W + 'roads.pkl', 'rb')); roads = rd['roads']; valley = w('valley')
    # river
    q = smooth_line(np.array(RIVER) * 1000, 4.0, 40); hr = np.array([bil(H, x, z, cell) for x, z in q]); hr = np.minimum.accumulate(gaussian_filter(hr, 12)); hr = np.maximum(hr - 2.6, .3); hr = np.minimum.accumulate(gaussian_filter(hr, 6)); rw = np.interp(np.arange(len(q)), [0, len(q)], [7, 17])
    river = np.column_stack([q, hr, rw])
    # flat terraces for the rice fields
    a = .32; u = (X * math.cos(a) + Z * math.sin(a)) / 46; v = (-X * math.sin(a) + Z * math.cos(a)) / 27; fu = np.floor(u + .13 * np.sin(np.floor(v) * 2.1)); fv = np.floor(v); fid = (fu * 7919 + fv * 104729)
    slope = np.hypot(*np.gradient(gaussian_filter(H, 4), cell)); farm = smooth(.45, .75, valley) * smooth(.12, .05, slope) * smooth(8, 14, H)
    cx = (fu + .5 - .13 * np.sin(fv * 2.1)) * 46; cz = (fv + .5) * 27; px = cx * math.cos(a) - cz * math.sin(a); pz = cx * math.sin(a) + cz * math.cos(a)
    Hs = gaussian_filter(H, 3); hc = map_coordinates(Hs, [(pz + HALF) / cell - .5, (px + HALF) / cell - .5], order=1, mode='nearest'); H = H * (1 - farm) + (np.round(hc / .35) * .35) * farm
    # roads
    LB = np.full((n, n), -1e9, np.float32); UB = np.full((n, n), 1e9, np.float32); D1 = np.full((n, n), 1e9, np.float32); Y1 = np.zeros((n, n), np.float32); CO = np.zeros((n, n), np.float32); P = []
    for r in roads.values():
        reg = r['reg']; e = r['hw'] + r['sh'] + (1.7 if r['cls'] != 'high' else 2.4); rk = min(1.0, float(np.mean(np.abs(np.gradient(r['ground'])) * .5) * 8 + .2)); cs = 1.35 if reg in (0, 3, 4, 13, 11, 10, 15, 6) else .9; r.setdefault('ground', r['y'])
        P.append(np.column_stack([r['xz'], r['y'] - .42, np.full(len(r['y']), e), np.full(len(r['y']), .68), np.full(len(r['y']), cs), r['kind']]))
    stamp(np.vstack(P).astype(np.float64), n, cell, 64.0, LB, UB, D1, Y1, CO)
    for p in rd['pads']: # flat paved places
        R2 = math.hypot(p['a'], p['b']) + 70; i0, i1 = int((p['z'] - R2 + HALF) / cell), int((p['z'] + R2 + HALF) / cell); j0, j1 = int((p['x'] - R2 + HALF) / cell), int((p['x'] + R2 + HALF) / cell); qq = (slice(i0, i1), slice(j0, j1)); dx = X[qq] - p['x']; dz = Z[qq] - p['z']; l = dx * p['tx'] + dz * p['tz']; c = -dx * p['tz'] + dz * p['tx']; o = np.hypot(np.maximum(0, np.abs(l) - p['a'] - 1.6), np.maximum(0, np.abs(c) - p['b'] - 1.6)); y = p['y'] - .34 + l * p['g']; road = D1[qq] < CO[qq] + .1
        LB[qq] = np.maximum(LB[qq], y - .6 * o); UB[qq] = np.minimum(UB[qq], y + .9 * o); inn = (o <= 0) & ~road; D1[qq] = np.where(inn, 0, np.where(o < 60, np.minimum(D1[qq], o + CO[qq]), D1[qq])); Y1[qq] = np.where(inn, y, Y1[qq]); CO[qq] = np.where(inn, 1.0, CO[qq])
    bad = LB > UB; mid = np.where(bad, Y1 + np.clip((LB + UB) * .5 - Y1, -.68 * np.maximum(0, D1 - CO), 1.35 * np.maximum(0, D1 - CO)), 0)
    H2 = np.where(bad, mid, np.clip(H, LB, UB)); core = D1 < CO; H2 = np.where(core, Y1, H2); cut = np.clip(H - H2, 0, 30); H = H2
    # river bed last, but never under a road
    LB2 = np.full((n, n), -1e9, np.float32); UB2 = np.full((n, n), 1e9, np.float32); DR = np.full((n, n), 1e9, np.float32); YR = np.zeros((n, n), np.float32); CR = np.zeros((n, n), np.float32)
    stamp(np.column_stack([river[:, 0], river[:, 1], river[:, 2] - 1.5, river[:, 3], np.full(len(q), .5), np.full(len(q), .62), np.zeros(len(q))]).astype(np.float64), n, cell, 40.0, LB2, UB2, DR, YR, CR); keep = smooth(9, 16, D1); H = np.minimum(H, UB2 * keep + H * (1 - keep)) if False else np.where(keep > .5, np.minimum(H, UB2), H)
    H = np.clip(H, -60, 1900); print('carved', round(time.time() - t0, 1), 's', H.min(), H.max())
    np.save(W + 'final.npy', H.astype(np.float32)); np.save(W + 'roaddist.npy', D1.astype(np.float32))
    # height file: u16, 1/32 m, offset 64 m, predicted from neighbours, split in two byte planes, gzip
    qh = np.round((H + 64) * 32).astype(np.int32); far2 = D1 > 34; far8 = D1 > 130; qh = np.where(far2, (qh + 1) // 2 * 2, qh); qh = np.where(far8, (qh + 2) // 4 * 4, qh); qh = np.where(H < -5, (qh + 16) // 32 * 32, qh); p = qh.copy(); L = np.zeros_like(p); T = np.zeros_like(p); C = np.zeros_like(p); L[:, 1:] = p[:, :-1]; T[1:] = p[:-1]; C[1:, 1:] = p[:-1, :-1]; L[:, 0] = T[:, 0]; T[0] = L[0]; C[0] = L[0]; C[:, 0] = T[:, 0]
    pred = np.where(C >= np.maximum(L, T), np.minimum(L, T), np.where(C <= np.minimum(L, T), np.maximum(L, T), L + T - C)); e = (p - pred); zz = ((e << 1) ^ (e >> 31)) & 0xffff
    raw = np.concatenate([(zz & 255).astype(np.uint8).ravel(), (zz >> 8).astype(np.uint8).ravel()]).tobytes(); g = gzip.compress(raw, 9); open(OUT + 'height.bin', 'wb').write(g); print('height.bin', len(g) / 1e6, 'MB')
    # ground maps, 8 m
    n2 = 2048; dn = lambda a: a.reshape(n2, 2, n2, 2).mean((1, 3)); X2, Z2 = grid(n2); h2 = dn(H); s2 = dn(slope) if False else np.hypot(*np.gradient(h2, 8)); w2 = lambda *k: np.clip(up(sum(W8[RID[i]] for i in k), n2), 0, 1); d2 = dn(np.minimum(D1, 400)); nz = fbm(X2, Z2, 260, 5, 101); nz2 = fbm(X2, Z2, 60, 4, 102); fl = np.log1p(b['flow']); fl = np.clip(fl / np.percentile(fl, 99.5), 0, 1)
    jp = w2('pass', 'snow', 'jcoast'); fm = dn(farm); near = smooth(5, 16, d2); city = w2('city', 'port')
    forest = np.clip(jp * 1.15 + w2('redwood') * 1.25 + w2('alps') * .8 * smooth(1500, 1150, h2) + w2('ghat') * .55 + w2('lake') * .7 + w2('cliff', 'ocean') * .45 + w2('valley') * .55 * smooth(.04, .12, s2) + w2('vine') * .22 + w2('palm') * .25 + w2('bazaar') * .12, 0, 1)
    forest *= smooth(-.62, -.15, nz + forest * .55 - .12) * smooth(1.25, .75, s2) * smooth(1.5, 9, h2) * (1 - fm) * (1 - city * .96) * (1 - w2('salt', 'desert', 'canyon') * .97); town = np.zeros_like(forest)
    for (tx, tz, tr) in ((-6.0, 1.6, 900), (-5.9, 3.4, 600), (-4.55, -6.0, 420), (-6.55, -2.4, 330), (1.05, 4.15, 420), (6.8, -5.3, 340), (-2.95, .1, 240), (5.2, 6.05, 160), (1.0, 1.45, 330)): town = np.maximum(town, smooth(tr, tr * .55, np.hypot(X2 - tx * 1000, Z2 - tz * 1000)))
    forest *= 1 - town * .85; forest = np.clip(forest, 0, 1)
    dry = np.clip(w2('desert') * .95 + w2('canyon') * .9 + w2('salt') + w2('vine') * .45 + w2('bazaar') * .5 + w2('cliff') * .35 + w2('ocean') * .3, 0, 1); lush = np.clip(1 - dry + nz * .18, 0, 1)
    # sky visibility from a coarse horizon scan
    n3 = 1024; h3 = h2.reshape(n3, 2, n3, 2).mean((1, 3)); vis = np.zeros((n3, n3), np.float32)
    for k in range(12):
        a = k / 12 * 2 * np.pi; hz = np.zeros((n3, n3), np.float32)
        for s in (1, 2, 3, 5, 8, 12, 18, 27, 40, 60): dx, dz = int(round(math.cos(a) * s)), int(round(math.sin(a) * s)); sh = np.roll(np.roll(h3, -dz, 0), -dx, 1); hz = np.maximum(hz, (sh - h3) / (16 * math.hypot(dx, dz) + 1e-6))
        vis += 1 - hz / np.sqrt(1 + hz * hz)
    vis = np.clip(up(vis / 12, n2), 0, 1)
    sand = np.clip(w2('desert') * .9 + smooth(3.2, 1.4, h2) * smooth(-30, 10, up(b['sd'], n2)) * (1 - city) + w2('salt') * .15 + w2('bazaar') * .25 + w2('palm') * .25 * smooth(.5, .0, nz + .5), 0, 1); salt = smooth(.42, .62, w2('salt') + nz * .06) * smooth(19, 14, h2); red = np.clip(w2('canyon') * 1.2 + w2('desert') * .35, 0, 1)
    # b channel: rice in the west, vines in the north-east, tea on the ghats
    from scipy.spatial import cKDTree
    tp = np.concatenate([roads[k]['xz'] for k in ('Tea Garden Road', 'Planters Lane')] + [roads['Hill Station Ghat']['xz'][-900:]]); bx = (np.abs(X2 - 1050) < 1500) & (np.abs(Z2 - 1400) < 1500); dr = np.full(X2.shape, 999., np.float32); dr[bx] = cKDTree(tp).query(np.stack([X2[bx], Z2[bx]], 1), distance_upper_bound=150)[0].clip(0, 999); nr = smooth(110, 60, dr)
    town2 = np.minimum(town, 1 - smooth(300, 200, np.hypot(X2 - 1000, Z2 - 1450)) * (1 - smooth(60, 35, np.hypot(X2 - 1503, Z2 - 1384)))); clear = smooth(2, 7, d2 - 4) * (1 - town2); tea = smooth(1500, 900, np.hypot(X2 - 1050, Z2 - 1230)) * np.maximum(smooth(-.30, .02, nz), nr) * smooth(.95, .70, s2) * np.maximum(smooth(.10, .17, s2), nr * smooth(.03, .08, s2)) * clear; vin = np.clip(w2('vine') * 1.25, 0, 1) * smooth(-.22, .06, nz) * smooth(.40, .26, s2) * clear * smooth(-1500, -1700, Z2); forest *= (1 - tea) * (1 - vin * .96); lush = np.maximum(lush, tea); field = np.clip(np.maximum(np.maximum(fm, tea), vin), 0, 1)
    from PIL import Image
    def png(name, *c): a = np.stack([np.clip(x, 0, 1) for x in c], -1); im = Image.fromarray((a * 255 + .5).astype(np.uint8), 'RGB'); im.save(OUT + name, quality=88, subsampling='4:4:4', speed=7); print(name, os.path.getsize(OUT + name) // 1024, 'KB')
    png('ground1.avif', forest, lush, field); png('ground2.avif', sand, salt, red); png('ground3.avif', vis, vis * 0 + .5, np.clip(w2('snow') * .9 + w2('alps') * .8, 0, 1))
    # far land around the map, 64 km wide
    m = 256; a = ((np.arange(m) + .5) / m - .5) * 65536; FX, FZ = np.meshgrid(a, a); FX = FX.astype(np.float32); FZ = FZ.astype(np.float32); north = smooth(-6500, -11500, FZ); south = smooth(7000, 11000, FZ) * smooth(1500, 4500, FX) * smooth(15000, 9000, FX); rg = ridged(FX, FZ, 5200, 6, 111, sharp=.5)
    fh = np.where(north > 0, north * (300 + 1900 * rg * smooth(17000, 7000, np.abs(FX) - 1500) - 260 * smooth(9000, 22000, np.abs(FX))), 0) - 40 * (1 - north) + south * (75 + 900 * rg * smooth(11000, 19000, FZ)); (np.clip(fh + 64, 0, 2040) * 32).astype(np.uint16).tofile(OUT + 'far.bin')
    # roads: a point every 6 m, runtime rebuilds the curve
    meta = []; blob = []
    for r in roads.values():
        step = 3; idx = np.unique(np.r_[np.arange(0, len(r['y']), step), len(r['y']) - 1]); xz = r['xz'][idx]; pts = np.column_stack([xz[:, 0], r['y'][idx], xz[:, 1]]).astype(np.float32); blob.append((pts, r['kind'][idx].astype(np.uint8))); meta.append(dict(name=r['name'], cls=r['cls'], reg=r['reg'], hw=r['hw'], sh=r['sh'], n=len(idx), len=round(2.0 * (len(r['y']) - 1), 1), nodes=r['nodes']))
    d = b''.join(np.round(np.diff(np.round(p * 100) / 100, axis=0, prepend=0) * 100).astype(np.int32).tobytes() for p, k in blob) + b''.join(k.tobytes() for p, k in blob); open(OUT + 'roads.bin', 'wb').write(gzip.compress(d, 9))
    json.dump(dict(roads=meta, nodes={k: [round(v[0] * 1000, 1), round(v[1] * 1000, 1)] for k, v in rd['nodes'].items()}, river=[[round(float(c), 2) for c in p] for p in river[::4]], pads=rd['pads'], regions=[list(c) for c in CENTRES if c[0] != 'city'] + [['city', -6.0, 1.5, 1.1], ['city', -5.9, 2.4, .7]], coast=COAST, lake=dict(y=LAKE, c=LAKE_C)), open(OUT + 'world.json', 'w'), separators=(',', ':')); print('roads.bin', os.path.getsize(OUT + 'roads.bin') // 1024, 'KB  world.json', os.path.getsize(OUT + 'world.json') // 1024, 'KB', round(time.time() - t0, 1), 's')
    shade(H, 4, '/tmp/final.jpg', 1024); Hc = H[600:1100, 1200:1700]; shade(np.kron(Hc, np.ones((2, 2))), 2, '/tmp/crop.jpg', 900)
if __name__ == '__main__': main()
