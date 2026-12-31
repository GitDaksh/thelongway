"""Step 2b: adds the city streets, the expressway loop and the paved places to the road list, and irons out climbs that are too steep.
roads0.pkl (from roads.py) -> roads.pkl"""
import numpy as np, sys, os, pickle, math
sys.path.insert(0, os.path.dirname(__file__))
from route import *
from layout import *
from scipy.ndimage import gaussian_filter1d
W = '/home/claude/work/'
CLS = dict(exp=(7.4, 1.3, .050), avenue=(7.0, .5, .05), street=(3.6, .45, .06), alley=(2.7, .35, .06), country=(3.3, .9, .075))
X = [-6.42, -6.16, -5.90, -5.66, -5.42]; Z = [1.10, 1.35, 1.60, 1.85, 2.10]
# name, class, points (km), closed
ADD = [
 ('Neon Loop', 'exp', [(-5.18, 1.55), (-5.2, 1.95), (-5.36, 2.3), (-5.60, 2.50), (-5.84, 2.56), (-6.15, 2.55), (-6.45, 2.40), (-6.66, 2.1), (-6.72, 1.7), (-6.68, 1.3), (-6.50, .95), (-6.25, .78), (-5.98, .74), (-5.65, .78), (-5.38, .95), (-5.22, 1.22)], True),
 ('Hikari Avenue', 'avenue', [(X[2], Z[0]), (X[2], Z[2]), (X[2], Z[4]), (-5.86, 2.42), (-5.74, 2.72), (-5.45, 3.0)], False), ('North Gate Road', 'street', [(X[2], Z[0]), (-5.93, .95), (-6.02, .55), (-6.2, .15)], False), ('Skyline Descent', 'country', [(-4.55, 1.0), (-4.64, 1.2), (-4.54, 1.5), (-4.68, 1.8), (-4.59, 2.08), (-4.80, 2.36), (-5.08, 2.22), (X[4], Z[4])], False),
 ('Sakura Street', 'street', [(X[0], Z[0]), (X[2], Z[0]), (X[4], Z[0])], False), ('Lantern Street', 'street', [(X[0], Z[2]), (X[2], Z[2]), (X[4], Z[2])], False), ('Canal Street', 'street', [(X[0], Z[4]), (X[2], Z[4]), (X[4], Z[4])], False),
 ('Tower Street', 'street', [(X[0], Z[0]), (X[0], Z[2]), (X[0], Z[4])], False), ('Garden Street', 'street', [(X[4], Z[0]), (X[4], Z[2]), (X[4], Z[4])], False),
 ('Cat Alley', 'alley', [(X[0], Z[1]), (X[2], Z[1]), (X[4], Z[1])], False), ('Lucky Alley', 'alley', [(X[0], Z[3]), (X[2], Z[3]), (X[4], Z[3])], False), ('Record Lane', 'alley', [(X[1], Z[0]), (X[1], Z[2]), (X[1], Z[4])], False), ('Noodle Lane', 'alley', [(X[3], Z[0]), (X[3], Z[2]), (X[3], Z[4])], False),
 ('Container Road', 'country', [(-5.45, 3.0), (-5.46, 3.25), (-5.38, 3.55), (-5.1, 3.78), (-4.75, 3.85)], False)]
def lipschitz(y, g):
    a = y.copy(); b = y.copy()
    for i in range(1, len(y)): a[i] = min(a[i], a[i - 1] + g); b[i] = max(b[i], b[i - 1] - g)
    for i in range(len(y) - 2, -1, -1): a[i] = min(a[i], a[i + 1] + g); b[i] = max(b[i], b[i + 1] - g)
    return (a + b) / 2
def main():
    d = pickle.load(open(W + 'roads0.pkl', 'rb')); R = d['roads']; H = np.load(W + 'base.npz')['H']; cell = 8.0; LIM = dict(touge=.098, country=.088, high=.055, gravel=.11, dirt=.13, lane=.10)
    for r in R.values():
        y = r['y'].copy(); g = {'Mist Tunnel Road': .118, 'Snow Gate Tunnel': .15}.get(r['name'], LIM[r['cls']]) * 2; n = len(y); t = np.linspace(0, 1, n)
        if len(r['nodes']) > 1 and r['nodes'][0] == r['nodes'][-1]: y -= (y[-1] - y[0]) * np.clip((t - .75) / .25, 0, 1) ** 1
        e0, e1 = y[0], y[-1]; y2 = lipschitz(y, g); br = r['kind'] == 2
        u = np.arange(n); g = max(g, abs(e1 - e0) / (n - 1) * 1.12); y2 = np.clip(y2, e0 - g * u, e0 + g * u); y2 = np.clip(y2, e1 - g * (n - 1 - u), e1 + g * (n - 1 - u)); y3 = gaussian_filter1d(y2, 5, mode='nearest'); w = np.clip(np.minimum(u, n - 1 - u) / 14, 0, 1); y2 = y3 * w + y2 * (1 - w)
        if r['name'] not in ('Great Bay Bridge', 'Tidewater Bridge'): r['y'] = y2
        gr = r['ground']; kd = r['kind']; kd2 = np.where(kd == 1, 1, np.where(kd == 2, 2, np.where(gr - r['y'] > 18, 1, np.where(r['y'] - gr > 12, 2, 0)))) if r['name'] in ('Snow Gate Tunnel', 'Mist Tunnel Road', 'Great Bay Bridge', 'Tidewater Bridge') else np.where(gr - r['y'] > 18, 1, np.where(r['y'] - gr > 11, 2, 0)); m = np.zeros(n, int); s = 0 # short tunnels and bridges only where they are long enough to look like one
        while s < n:
            e = s
            while e < n and kd2[e] == kd2[s]: e += 1
            if kd2[s] and (e - s) * 2 > 36: m[s:e] = kd2[s]
            s = e
        r['kind'] = m
        print(f"{r['name']:24s} climb {np.abs(np.diff(r['y'])).max() / 2 * 100:4.1f}%  cut {np.max((gr - r['y'])[m == 0], initial=0):4.1f} fill {np.max((r['y'] - gr)[m == 0], initial=0):4.1f} tunnel {np.sum(m == 1) * 2} bridge {np.sum(m == 2) * 2}")
    for name, cls, pts, closed in ADD:
        hw, sh, g = CLS[cls]; P = np.array(pts) * 1000
        if closed: P = np.vstack([P, P[:1]]); k = len(P); from scipy.interpolate import CubicSpline; t = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]; q = np.stack([CubicSpline(t, P[:, c], bc_type='periodic')(np.linspace(0, t[-1], int(t[-1] / 2) + 1)) for c in (0, 1)], 1)
        else: q = smooth_line(P, 2.0, 9.0 if cls != 'country' else 24.0)
        gr = np.array([bil(H, x, z, cell) for x, z in q]); y = gaussian_filter1d(gr, 40, mode='wrap' if closed else 'nearest') + .25; n = len(q); kind = np.zeros(n, int)
        if name == 'Neon Loop':
            s = np.arange(n) * 2.0; L = s[-1]; ig = [int(np.argmin(np.hypot(q[:, 0] + 5840, q[:, 1] - 2560))), int(np.argmin(np.hypot(q[:, 0] + 5980, q[:, 1] - 740)))]; dist = np.min([np.minimum(np.abs(s - s[i]), L - np.abs(s - s[i])) for i in ig], 0); u = np.clip((dist - 70) / 260, 0, 1); lift = 10.8 * u * u * (3 - 2 * u); y = y + lift; kind = np.where(lift > 1.4, 2, 0)
        if not closed: # meet the roads that are already there at their height
            for e, i in ((pts[0], 0), (pts[-1], n - 1)):
                for nm, (nx, nz) in d['nodes'].items():
                    if math.hypot(nx - e[0], nz - e[1]) < .03 and nm in d['nodeh']: u = np.abs(np.arange(n) - i) * 2.0; y += (d['nodeh'][nm] - y[i]) * np.clip(1 - u / 60, 0, 1)
        e0, e1, u = y[0], y[-1], np.arange(n); y = lipschitz(y, g * 2)
        if not closed: y = np.clip(y, e0 - g * 2 * u, e0 + g * 2 * u); y = np.clip(y, e1 - g * 2 * (n - 1 - u), e1 + g * 2 * (n - 1 - u))
        y = gaussian_filter1d(y, 6, mode='wrap' if closed else 'nearest')
        R[name] = dict(name=name, cls=cls, reg=5 if 'Container' in name else 2, hw=hw, sh=sh, xz=q, y=y, cur=curvature(q, 2.0), kind=kind, ground=gr, nodes=[]); print(f"{name:24s} {n * 2 / 1000:5.2f} km climb {np.abs(np.diff(y)).max() / 2 * 100:4.1f}% bridge {np.sum(kind == 2) * 2} y {y.min():.1f}..{y.max():.1f}")
    # where roads meet, run over or beside each other: bring them to one height, spread over a good distance
    names = list(R); from scipy.spatial import cKDTree
    A = np.vstack([np.column_stack([r['xz'], np.full(len(r['y']), k), np.arange(len(r['y'])), np.full(len(r['y']), r['hw'] + r['sh'])]) for k, r in enumerate(R.values())]); off = np.r_[0, np.cumsum([len(r['y']) for r in R.values()])]; Y = np.concatenate([r['y'] for r in R.values()]); K = np.concatenate([r['kind'] for r in R.values()]); pr = cKDTree(A[:, :2]).query_pairs(16.0, output_type='ndarray'); a, b = A[pr[:, 0]], A[pr[:, 1]]; same = a[:, 2] == b[:, 2]
    ok = ~(same & (np.abs(a[:, 3] - b[:, 3]) < 40)) & (np.hypot(a[:, 0] - b[:, 0], a[:, 1] - b[:, 1]) < np.minimum(a[:, 4] + b[:, 4], np.maximum(a[:, 4], b[:, 4]) + 2.5)) & (np.abs(Y[pr[:, 0]] - Y[pr[:, 1]]) < 8.5); pr = pr[ok]; print('touching pairs', len(pr)); u, v = pr[:, 0], pr[:, 1]; cn = np.bincount(np.r_[u, v], minlength=len(Y)).astype(float); m = (cn > 0).astype(float)
    for it in range(80):
        d2 = (Y[v] - Y[u]) / 2; c = np.bincount(u, d2, len(Y)) - np.bincount(v, d2, len(Y)); c = c / np.maximum(cn, 1); corr = np.zeros(len(Y))
        for k in range(len(names)):
            q = slice(off[k], off[k + 1]); w = gaussian_filter1d(m[q], 22, mode='nearest'); corr[q] = gaussian_filter1d(c[q] * m[q], 22, mode='nearest') / (w + 1e-6) * np.clip(w * 5, 0, 1)
        Y += corr
        for k in range(len(names)): q = slice(off[k], off[k + 1]); e = Y[q]; f = gaussian_filter1d(e, 2.0, mode='nearest'); wr = np.clip(np.minimum(np.arange(len(e)), np.arange(len(e))[::-1]) / 10, 0, 1); Y[q] = e * (1 - wr) + f * wr
    print('largest gap left %.2f' % np.abs(Y[v] - Y[u]).max())
    for k, r in enumerate(R.values()): r['y'] = Y[off[k]:off[k + 1]].copy(); g = np.abs(np.diff(r['y'])).max() / 2 * 100; g > 11.5 and print('  steep', r['name'], '%.1f%%' % g)
    # paved places beside a road: name, road, near (km), side (0 = whichever is flatter), along, deep, kind, gap to the road edge
    PAD = [('port', 'Container Road', (-5.45, 3.35), 0, 300, 230, 1), ('fest', 'Plains Road', (-.9, 4.05), 0, 260, 190, 2), ('diner', 'Long Straight', (5.2, 6.05), 0, 110, 52, 0), ('summit', 'Kumanami Pass', (-2.95, -3.42), 0, 70, 34, 0), ('snowpark', 'Yukimi Road', (-4.45, -5.85), 0, 60, 32, 0), ('harbour', 'West Coast Road', (-6.6, -2.35), 0, 120, 60, 1),
     ('tea', 'Tea Garden Road', (1.5, 1.4), 0, 40, 22, 3), ('salt', 'White Desert Causeway', (2.6, 5.8), 0, 120, 60, 3), ('grove', 'Cathedral Grove Road', (5.4, -.5), 0, 44, 24, 3), ('mesa', 'Red Mesa Road', (4.6, 2.4), 0, 50, 26, 3), ('cliff', 'Strada Azzurra', (7.0, -4.6), 0, 40, 18, 0), ('vine', 'Vigna Road', (4.85, -2.5), 0, 44, 26, 3), ('alps', 'Passo del Vento', (1.6, -6.05), 0, 60, 30, 0), ('ocean', 'Ocean Road', (6.95, 2.6), 0, 46, 22, 0), ('valley', 'Riverside Road', (-2.0, .8), 0, 46, 24, 0), ('palm', 'Palm Coast Road', (-1.35, 6.0), 0, 60, 26, 3), ('bazaar', 'Bazaar Road', (.8, 4.15), 0, 50, 30, 3), ('lake', 'Lakeside Road', (3.4, -4.4), 0, 44, 22, 0)]
    pads = []
    for nm, rn, (px, pz), side, al, dp, kd in PAD:
        r = R[rn]; q = r['xz']; n = len(q); best = None; m = int(al / 4) + 6
        for i in range(m, n - m, 3):
            if np.any(r['kind'][i - m:i + m] > 0): continue
            dd = math.hypot(q[i, 0] / 1000 - px, q[i, 1] / 1000 - pz)
            if dd > 1.1: continue
            t = q[min(n - 1, i + 6)] - q[i - 6]; t = t / np.hypot(*t); cur = np.abs(r['cur'][i - m:i + m]).max(); clm = abs(r['y'][i + m // 2] - r['y'][i - m // 2]) / (m * 2.0)
            for s in (-1, 1):
                nx = np.array([-t[1], t[0]]) * s; C = q[i] + nx * (r['hw'] + dp / 2 + .2); rel = 0
                for a in (-.5, 0, .5):
                    for b in (-.4, .2, .7): p = C + t * a * al + nx * b * dp; rel = max(rel, abs(bil(H, p[0], p[1], cell) - r['y'][i]))
                clash = any(o is not r and np.min(np.hypot(o['xz'][::4, 0] - C[0], o['xz'][::4, 1] - C[1])) < math.hypot(al, dp) / 2 + 6 for o in R.values()) or np.min(np.hypot(*(np.delete(q, slice(max(0, i - m * 2), i + m * 2), 0)[::4] - C).T), initial=1e9) < math.hypot(al, dp) / 2 + 6
                c = dd * 14 + cur * al * 24 + clm * 260 + rel * .5 + (60 if clash else 0)
                if best is None or c < best[0]: best = (c, i, s, C, t, rel, cur, clm)
        c, i, s, C, t, rel, cur, clm = best; g2 = (r['y'][i + 3] - r['y'][i - 3]) / 12; pads.append(dict(n=nm, road=rn, s=round(i * 2.0, 1), x=float(C[0]), z=float(C[1]), y=float(r['y'][i] - .06), tx=float(t[0]), tz=float(t[1]), a=al / 2, b=dp / 2, g=float(g2), side=s, k=kd)); print('pad', nm, 'at', (C / 1000).round(2), 'cost %.1f relief %.1f bend %.4f climb %.3f' % (c, rel, cur, g2))
    # places where two roads touch at almost the same height but not quite: worth knowing
    A = np.vstack([np.column_stack([r['xz'], r['y'], np.full(len(r['y']), k), np.arange(len(r['y'])), np.full(len(r['y']), r['hw'] + r['sh'])]) for k, r in enumerate(R.values())]); from scipy.spatial import cKDTree; T = cKDTree(A[:, :2]); names = list(R); seen = {}
    for i, j in T.query_pairs(9.0, output_type='ndarray'):
        a, b = A[i], A[j]
        if a[3] == b[3] and abs(a[4] - b[4]) < 40: continue
        dd = math.hypot(a[0] - b[0], a[1] - b[1]); dy = abs(a[2] - b[2])
        if dd < (a[5] + b[5]) * .9 and .5 < dy < 7: key = (int(a[3]), int(b[3]), int(a[0] // 60), int(a[1] // 60)); seen[key] = max(seen.get(key, (0,))[0], dy), a[0], a[1]
    for k, v in seen.items(): print('  clash', names[k[0]], '/', names[k[1]], 'height gap %.1f at (%.0f, %.0f)' % v)
    d['pads'] = pads; print('total km', round(sum(len(r['y']) * 2 for r in R.values()) / 1000, 1)); pickle.dump(d, open(W + 'roads.pkl', 'wb'))
if __name__ == '__main__': main()
