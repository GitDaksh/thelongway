"""Step 2: the road network -> work/roads.pkl. Every road is a list of points every 2 m with height, bank and what it is made of."""
import numpy as np, sys, os, time, pickle, math
sys.path.insert(0, os.path.dirname(__file__))
from route import *
from layout import *
from scipy.ndimage import gaussian_filter, maximum_filter
from PIL import Image, ImageDraw
W = '/home/claude/work/'
N = dict(V0=(-2.55,1.42), V1=(-2.95,.15), V2=(-1.72,-.1), V3=(-2.62,-1.02), P0=(-2.9,-3.45), S0=(-4.3,-5.5), S1=(-4.55,-6.0), S2=(-3.75,-6.2), F0=(-6.6,-2.35), C0=(-4.55,1.0), C2=(-6.2,.15),
 L0=(-2.3,4.65), L1=(-1.35,6.05), L2=(.5,6.75), Z0=(.4,4.25), Z1=(1.15,4.1), G0=(1.0,3.35), G1=(1.2,1.75), G2=(.95,.7), G3=(-.35,.9), T0=(2.0,5.0), T1=(3.0,6.4), H0=(3.9,7.75), H1=(6.55,4.35), X0=(5.7,4.35), X1=(4.75,2.95), X2=(4.3,1.35),
 R0=(5.25,.95), R1=(5.5,-.15), R2=(4.95,-1.3), O0=(6.85,3.6), O1=(6.95,1.72), O2=(7.0,.22), O3=(7.05,-1.75), W0=(4.95,-2.0), W1=(4.7,-2.85), Q0=(4.35,-3.8), Q1=(2.95,-4.8), Q2=(4.35,-6.2), Q3=(5.4,-5.05), E0=(6.85,-5.3), E1=(7.05,-3.6), A0=(1.6,-6.05), A1=(.35,-6.35), K0=(-5.45,3.0), B0=(-4.75,3.85))
# class: half width of tarmac, shoulder, steepest climb, tightest bend radius, search weights (grade, bend, side slope)
CL = dict(touge=(3.15,.7,.092,13,(1.1,.10,1.2)), country=(3.3,.9,.078,32,(1.2,.5,1.4)), high=(3.9,1.8,.055,90,(1.5,1.2,1.5)), gravel=(2.8,.7,.10,18,(1.0,.25,1.0)), dirt=(2.5,.6,.12,16,(1.0,.2,1.0)), lane=(2.6,.6,.09,16,(1.2,.3,1.4)))
# name, class, nodes ('T' marks a tunnel leg, 'B' a bridge leg, '-' a straight leg between nodes)
R = [
 ('Kumanami Pass','touge',['V3','P0','S0'],0), ('Valley Road West','country',['V0','V1','V3'],1), ('Riverside Road','country',['V0',(-1.95,.75),'V2',(-2.15,-.72),'V3'],1), ('Old Harbour Pass','touge',['P0',(-4.7,-2.9),'F0'],0),
 ('City Road','country',['V0',(-3.6,1.42),'C0'],2), ('West Coast Road','country',['C2',(-6.55,-.9),'F0',(-6.62,-3.5),(-6.45,-4.9),(-5.6,-5.75),'S1'],4), ('Yukimi Road','country',['S0','S1','S2'],3),
 ('Snow Gate Tunnel','country',['S2','T','A1'],3), ('Passo del Vento','touge',['A1','A0','Q1'],13), ('Lakeside Road','country',['Q1','Q2','Q3','Q0','Q1'],11), ('Strada del Lago','country',['Q3','E0'],10),
 ('Strada Azzurra','country',['E0','E1','O3','O2'],10), ('Tidewater Bridge','country',['O2','B','O1'],17), ('Ocean Road','country',['O1','O0','H1'],17), ('Vigna Road','country',['Q0','W1','W0','R2'],12),
 ('Strada Bianca','gravel',['W1',(5.6,-3.1),(5.85,-2.35),'W0'],12), ('Via dei Cipressi','gravel',['W1',(3.85,-2.7),(4.1,-1.9),'W0'],12), ('Colle Road','country',['W0',(6.15,-1.9),'O3'],12),
 ('Cathedral Grove Road','country',['R2','R1','R0'],16), ('Logger Trail','dirt',['R2',(6.25,-.75),(6.3,.15),'R0'],16), ('Redwood Link','country',['R0',(6.1,1.45),'O1'],16), ('Red Mesa Road','country',['R0','X2','X1','X0'],15), ('Slot Canyon Trail','dirt',['X1',(5.7,2.6),(6.2,3.2),'O0'],15),
 ('Mesa Junction Road','country',['X0','H1'],14), ('Long Straight','high',['H0','-','H1'],14), ('White Desert Causeway','country',['Z1','T0','T1','H0'],7), ('Border Track','dirt',['T0',(3.3,5.0),(4.4,4.95),'X0'],14),
 ('Palm Coast Road','country',['L0','L1','L2'],8), ('Coconut Road','country',['L2',(.75,5.4),'Z0'],8), ('Bazaar Road','country',['Z0','Z1'],9), ('Hill Station Ghat','touge',['Z1','G0','G1'],6), ('Tea Garden Road','lane',['G1',(1.7,1.2),'G2'],6), ('Planters Lane','lane',['G2',(.45,1.25),'G1'],6),
 ('Mist Tunnel Road','country',['G2','G3','T','V2'],6), ('Cloud Ridge Road','country',['G2',(2.2,.25),(3.3,-.55),'R2'],6), ('Bay Road','country',['V0',(-2.3,2.55),(-2.15,3.65),'L0'],1), ('Plains Road','country',['L0',(-1.1,4.05),'Z0'],8),
 ('Great Bay Bridge','high',['B0','B','L0'],5)]
def main():
    t0 = time.time(); H = np.load(W + 'base.npz')['H']; cell = 8.0; Hs = gaussian_filter(H, 2.2).astype(np.float32); h16 = H.reshape(1024, 2, 1024, 2).mean((1, 3)); sd = np.load(W + 'sd1024.npy')
    base = np.zeros((1024, 1024), np.uint8); base[(h16 < 2.0) | (sd < 26)] = 255; ang = np.mgrid[0:1024, 0:1024]; lx = ((ang[1] + .5) * 16 - 8192) / 1000 - LAKE_C[0]; lz = ((ang[0] + .5) * 16 - 8192) / 1000 - LAKE_C[1]; base[(np.hypot(lx, lz) < 1.7) & (h16 < LAKE + 3.0)] = 255
    occ = np.zeros((1024, 1024), np.uint8); out = {}; heading = {}; total = 0
    def pose(p): return np.array(N[p] if isinstance(p, str) else p, float) * 1000
    def mark(q, w=2, v=70):
        for x, z in q[::6]: i = int((z + HALF) / 16); j = int((x + HALF) / 16); occ[max(0, i - w):i + w + 1, max(0, j - w):j + w + 1] = np.maximum(occ[max(0, i - w):i + w + 1, max(0, j - w):j + w + 1], v)
    nodeh = {}
    for name, cls, seq, reg in R:
        hw, sh, gm, rmin, (wg, wk, ws) = CL[cls]; pts = []; kinds = []; k = 0; prev = None; legs = []
        while k < len(seq) - 1:
            a = seq[k]
            if seq[k + 1] in ('T', 'B', '-'): legs.append((a, seq[k + 2], seq[k + 1])); k += 2
            else: legs.append((a, seq[k + 1], 'A')); k += 1
        # leave a junction at right angles to the road already there, pass through inner nodes in one sweep
        for li, (a, b, m) in enumerate(legs):
            A, B = pose(a), pose(b); d = B - A; th = math.atan2(d[1], d[0]); ta, tb = th, th; ug = 0
            if prev is not None: ta = prev
            elif isinstance(a, str) and a in heading: h = heading[a]; c = [h + math.pi / 2, h - math.pi / 2]; ta = min(c, key=lambda t: abs((t - th + math.pi) % (2 * math.pi) - math.pi))
            last = li == len(legs) - 1
            if last and isinstance(b, str) and b in heading: h = heading[b]; c = [h + math.pi / 2, h - math.pi / 2]; tb = min(c, key=lambda t: abs((t - th + math.pi) % (2 * math.pi) - math.pi)); ug = 1
            elif not last: n2 = pose(legs[li + 1][1]); d2 = n2 - B; t2 = math.atan2(d2[1], d2[0]); tb = th + ((t2 - th + math.pi) % (2 * math.pi) - math.pi) * .5; ug = 0
            if m == 'A':
                ok = False
                for att, (mg, bl) in enumerate([(700, 1), (1300, 1), (1300, 0)]):
                    block = base.copy(); o = occ.copy()
                    for P in (A, B): i = int((P[1] + HALF) / 16); j = int((P[0] + HALF) / 16); o[i - 4:i + 5, j - 4:j + 5] = 0; block[i - 3:i + 4, j - 3:j + 4] = 0
                    if bl: block = np.maximum(block, o)
                    path, ok, bd, it = astar(Hs, cell, block, A[0], A[1], ta, B[0], B[1], tb, ug, 1 / rmin, gm, wg, wk, ws, 2.0, mg, 12.0 if rmin < 30 else 16.0, 9000000)
                    if ok: break
                if not ok: print('  !!', name, a, b, 'missed by', round(bd))
                q = np.array([(p[0], p[1]) for p in path] + [tuple(B)]); q = q[:-2] if False else q
                if len(q) > 3 and np.hypot(*(q[-2] - q[-1])) < 9: q = np.delete(q, -2, 0)
            else: q = np.stack([A, B]); q = resample(q, 12)
            seg = resample(q, 6.0); prev = math.atan2(*(seg[-1] - seg[-2])[::-1])
            pts.append(seg if not pts else seg[1:]); kinds += [m] * (len(seg) if len(pts) == 1 else len(seg) - 1)
        P = np.vstack(pts); q = smooth_line(P, 2.0, 7.0 if rmin < 30 else 16.0); n = len(q); s0 = np.linspace(0, 1, len(kinds)); kk = np.array([0 if m in 'A-' else 1 if m == 'T' else 2 for m in kinds])[np.clip((np.linspace(0, 1, n) * len(kinds)).astype(int), 0, len(kinds) - 1)]
        s, e = seq[0], seq[-1]; hh = lambda p: nodeh.get(p) if isinstance(p, str) else None
        lo = 3.0 if name != 'Great Bay Bridge' else None
        y = profile(H, cell, q, 2.0, gm * 1.05, 34 if rmin < 30 else 60, hh(s), hh(e), lo)
        if (kk > 0).any():  # tunnels and bridges run straight from portal to portal
            i0, i1 = np.where(kk > 0)[0][[0, -1]]; t = np.linspace(0, 1, i1 - i0 + 1); y[i0:i1 + 1] = y[i0] * (1 - t) + y[i1] * t
            if kk[i0] == 2: y[i0:i1 + 1] += (22 if cls == 'high' else 3) * np.sin(np.pi * t) ** .8
            y = gaussian_filter1d(y, 12, mode='nearest')
        cur = curvature(q, 2.0); g = np.array([bil(H, x, z, cell) for x, z in q]); kind = np.where(kk > 0, kk, np.where(g - y > 17, 1, np.where(y - g > 11, 2, 0)))
        out[name] = dict(name=name, cls=cls, reg=reg, hw=hw, sh=sh, xz=q, y=y, cur=cur, kind=kind, ground=g, nodes=[p for p in seq if isinstance(p, str) and p in N]); mark(q); L = 2.0 * (n - 1) / 1000; total += L
        for p in seq:
            if isinstance(p, str) and p in N:
                i = int(np.argmin(np.hypot(*(q - pose(p)).T)));
                if p not in heading: d = q[min(n - 1, i + 3)] - q[max(0, i - 3)]; heading[p] = math.atan2(d[1], d[0]); nodeh[p] = float(y[i]); N[p] = tuple(q[i] / 1000)
        print(f'{name:24s} {L:5.2f} km  climb {np.abs(np.diff(y)).max() / 2 * 100:4.1f}%  tightest {1 / max(1e-6, np.abs(cur).max()):5.0f} m  cut {np.max((g - y)[kind == 0], initial=0):4.1f} fill {np.max((y - g)[kind == 0], initial=0):4.1f}  tunnel {np.mean(kind == 1) * L * 1000:5.0f} bridge {np.mean(kind == 2) * L * 1000:5.0f}  t{time.time() - t0:5.0f}s', flush=True)
    print('total km', round(total, 1)); pickle.dump(dict(roads=out, heading=heading, nodes=N, nodeh=nodeh), open(W + 'roads.pkl', 'wb'))
    im = Image.open('/tmp/world.jpg').resize((1600, 1600)); d = ImageDraw.Draw(im); C = {0: (255, 240, 60), 1: (255, 60, 60), 2: (60, 220, 255)}
    for r in out.values():
        p = (r['xz'] + HALF) / 16384 * 1600
        for i in range(0, len(p) - 3, 3): d.line([tuple(p[i]), tuple(p[i + 3])], fill=C[int(r['kind'][i])] if r['cls'] not in ('dirt', 'gravel') else (255, 170, 90), width=3)
    im.save('/tmp/roads.jpg', quality=86)
if __name__ == '__main__': main()
