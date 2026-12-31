"""Eleven more cars, all our own shapes. make() turns a handful of side-view curves into the full description body.py needs."""
import numpy as np, math
from scipy.interpolate import PchipInterpolator as PC
from geo import *
from body import Car, ss
C = lambda a: PC(*np.array(a, float).T, extrapolate=True)
def surf(m, x, y): i = np.argmin((m.v[:, 0] - x) ** 2 + (m.v[:, 1] - y) ** 2); return m.v[i, 2]
def rings(p):
    T, W, K, B, S = (C(p[k]) for k in ('top', 'wid', 'cre', 'bot', 'sho')); zn, zt = p['zn'], p['zt']; out = []; hm, ht = p['hm'], p['ht']; bn, bt = p['bown'], p['bowt']; zc = lambda z: np.clip(z, zn + .05, zt - .05)
    z4 = zn + .055; T4, B4, W4, K4 = T(z4), B(z4), W(z4), K(z4)
    for dz, ft, fb, fw, sh, b in ((.004, .012, .005, .57, .5, .33), (0, .10, .07, .645, .55, .41), (-.002, .53, .44, .775, .62, .61), (.010, .82, .78, .905, .70, .82), (.055, 1, 1, 1, .78, 1)): out.append((zn + dz, hm + (T4 - hm) * ft, W4 * fw, sh + (S(z4) - .78) * ft, hm + (K4 - hm) * ft, hm - (hm - B4) * fb, bn * b))
    a, e = zn + .16, zt - .15
    for z in np.linspace(a, e, 14):
        u = (z - a) / (e - a); b = bn * max(0, 1 - (z - zn) / .95) ** 1.5 + bt * max(0, 1 - (zt - z) / .75) ** 1.5; out.append((float(z), float(T(z)), float(W(z)), float(S(z)), float(K(z)), float(B(z)), float(b)))
    z5 = zt - .05; T5, B5, W5, K5 = T(z5), B(z5), W(z5), K(z5)
    for dz, ft, fb, fw, sh, b in ((-.05, .985, .98, .99, .84, 1), (-.010, .84, .875, .935, .76, .97), (0, .56, .65, .845, .68, .81), (-.002, .19, .246, .70, .55, .58), (-.006, .0, .01, .60, .5, .45)): out.append((zt + dz, ht + (T5 - ht) * ft, W5 * fw, sh, ht + (K5 - ht) * ft, ht - (ht - B5) * fb, bt * b))
    return [tuple(float(x) for x in r) for r in out]
def cabin(p):
    Y = C(p['cab']); z0, z1 = p['cab'][0][0], p['cab'][-1][0]; W = C(p['wid']); T = C(p['top']); hr = max(y for _, y in p['cab']); n = 15; out = []; t = np.linspace(0, 1, n); t = t + .06 * np.sin(2 * math.pi * t) * 0
    for i, z in enumerate(z0 + (z1 - z0) * t): u = i / (n - 1); y = float(Y(z)); wb = float(W(z)) - p.get('inset', .105); tw = p.get('roofw', .72); wr = wb * (tw + (1 - u) * .10 * (u < .4) + .02); f = max(0, 1 - u / .35), max(0, 1 - (1 - u) / .35); out.append((float(z), y, wr, wb, min(float(T(z)) - .012, y - .012), .17 * f[0] ** .8 - p.get('bowr', .12) * f[1] ** .8))
    return out
def make(p):
    Y = C(p['cab']); T = C(p['top']); hr = max(y for _, y in p['cab']); z0, z1 = p['cab'][0][0], p['cab'][-1][0]; W = C(p['wid']); inset = p.get('inset', .105); belt = lambda z: float(T(z)) + .030; zz = np.linspace(z0, z1, 120); th = p.get('pill', .058)
    up = [(z, float(Y(z)) - th) for z in zz if float(Y(z)) - th > belt(z) + .035 and p.get('wz0', -9) < z < p.get('wz1', 9)]; a, b = up[0][0], up[-1][0]; win = [(a + .02, belt(a))] + up[::8] + [up[-1], (b - .02, belt(b))] + [(z, belt(z)) for z in np.linspace(b, a, 5)[1:-1]]
    zp = zz[int(np.argmax([float(Y(z)) for z in zz]))]; wbf = float(W(zp)) - inset; tw = p.get('roofw', .72); y0 = float(T(z0)) + .018; wr = wbf * (tw + .02); zi = lambda y, back: (zz[::-1] if back else zz)[int(np.argmax([float(Y(z)) > y for z in (zz[::-1] if back else zz)]))]
    ws = dict(y0=y0, y1=hr - .045, x0=float(W(z0 + .1)) - inset - .085, x1=wr - .035, zc=zp - .08, dir=1, bow=.16); yr = max(float(T(z1)) + .055, p.get('rw0', 0)); rw = dict(y0=yr, y1=hr - p.get('rwt', .055), x0=float(W(z1 - .2)) - inset - .15, x1=wr - .055, zc=zp + .10, dir=-1, bow=-.1)
    ax = p['ax']; R = p['R']; dz0, dz1 = p['door']; yb = p['sill']; bel = lambda z: float(T(z)) - .012; hood = p.get('hood', (p['zn'] + .20, z0 + .02)); boot = p.get('boot', (z1 + .02, p['zt'] - .20))
    lines = [dict(on='side', p=[(dz0, bel(dz0)), (dz0 + .02, yb + .07), (dz0 + .10, yb), (dz1 - .12, yb), (dz1 - .02, yb + .07), (dz1 + .04, yb + .34), (dz1 + .02, bel(dz1) + .06), (dz1 + .02, 2.3), (dz0, 2.3)], r=.06, where=lambda m: m.v[:, 0] > .5)]
    if hood: wh = float(W(hood[0] + .25)) - .16; lines.append(dict(on='top', p=[(-.2, hood[0]), (wh * .74, hood[0] + .05), (wh * .97, hood[0] + .25), (float(W(hood[1])) - .15, hood[1]), (-.2, hood[1] - .06)], r=.09, where=lambda m: m.v[:, 1] > float(T(hood[0])) - .10))
    if boot: wb2 = float(W(boot[1])) - .13; lines.append(dict(on='top', p=[(-.2, boot[0]), (wb2 * .92, boot[0]), (wb2, boot[0] + .06), (wb2, boot[1] - .03), (-.2, boot[1])], r=.05, where=lambda m: m.v[:, 1] > float(T(boot[0])) - .06))
    split = [dict(mat='trim', f=lambda m: np.where(np.abs(m.v[:, 2]) < 2.9, yb - .05 - m.v[:, 1], -1))]
    if p.get('cladding'): split.append(dict(mat='trim', f=lambda m: np.where(m.v[:, 0] > .5, np.minimum.reduce([np.minimum(np.hypot(m.v[:, 2] - ax[0], np.maximum(0, m.v[:, 1] - R[0])), np.hypot(m.v[:, 2] - ax[1], np.maximum(0, m.v[:, 1] - R[1])))]) * -1 + R[1] + p['cladding'], -1)))
    fl = float(p.get('floor', p['bot'][len(p['bot']) // 2][1] - .02)); drv = p.get('drv', .36); s_ = p['seat']
    S = dict(name=p['name'], kind=p['kind'], text=p['text'], cost=p['cost'], order=p['order'], snd=p['snd'], **{'def': p['def']}, rings=rings(p), cabin=cabin(p), ax=ax, wy=R[0], arch=(R[0] + p.get('gap', .037), R[1] + p.get('gap', .037)), flare=p.get('flare', (.012, .016)), hip=p.get('hip', (.02, .035)), crease=p.get('crease', .012), tumble=p.get('tumble', .012), scoop=p.get('scoop', .010),
     tub=[(-.05, z0 + .16), (float(W(z0 + .35)) - inset - .045, z0 + .34), (float(W(z1 - .3)) - inset - .045, z1 - .38), (-.05, z1 - .20)], open=p['open'], lines=lines, split=split, win=win, bpillar=p.get('bp'), ws=ws, rw=rw, roofmat=p.get('roofmat', 'paint'),
     wheel=dict(f=dict(dict(R=R[0], w=.235, spokes=5, split=.03, sw=(.046, .036, .030, .040), face=.80, dish=.026, disc=.162), **p.get('wf', {})), r=dict(dict(R=R[1], w=.27, spokes=5, split=.03, sw=(.046, .036, .030, .040), face=.68, dish=.044, disc=.158), **p.get('wr', p.get('wf', {})))), extra=[p['extra']] if p.get('extra') else [], track=p['track'], eye=[drv, fl + .92 + s_[2] if len(s_) > 2 else fl + .92, s_[0] + .02], **{'in': dict(floor=fl, seat=s_[0], dash=s_[1], back=min(s_[0] + 1.0, z1 - .35), dtop=float(T(z0 + .3)) - .015, w=float(W(s_[0])) - inset - .08, drv=drv, mirror=hr - .12, **({'rear': s_[3]} if len(s_) > 3 else {}))})
    for w in S['wheel'].values(): w['rim'] = w.get('rim', w['R'] * .735)
    if len(S['in']) and p.get('dtop'): S['in']['dtop'] = p['dtop']
    return S
# ---- lamps and details shared by several cars ----
def round_lamps(pts, r, tri=False):
    def f(car, hole, dr, D):
        for x, y in pts:
            z = surf(hole, x, y) + .03; ring = lathe([(-.012, r + .012), (-.022, r + .007), (-.012, r + .001), (.030, r - .012), (.036, r * .45)], 32, axis=2).move((x, y, z)); car.both('chrome', to(ring, (x, y, z - 1))); a = np.linspace(0, math.pi * .5, 9); car.both('lampglass', to(lathe([(-math.sin(t) * r * .38 - .004, math.cos(t) * r) for t in a], 32, axis=2).move((x, y, z)), (x, y, z - 1))); car.both('head', to(lathe([(.030, r * .46), (.024, r * .30), (.022, .0005)], 24, axis=2).move((x, y, z)), (x, y, z - 1))); car.both('drl', tube([(x + math.cos(t) * r * .78, y + math.sin(t) * r * .78, z + .006) for t in np.linspace(0, 2 * math.pi, 28, endpoint=False)], .0045, 6, True))
    return f
def bar_lamps(x0, x1, y0, y1, n=4, drl=1, r=.018):
    def f(car, hole, dr, D):
        X = np.linspace(x0, x1, n)
        for i, x in enumerate(X): y = y0 + (y1 - y0) * (x - x0) / (x1 - x0); z = surf(hole, x, y) + .030; car.both('lens', to(lathe([(-math.sin(t) * r * .6, math.cos(t) * r) for t in np.linspace(0, math.pi / 2, 7)], 18, axis=2).move((x, y, z)), (x, y, z - 1))); car.both('head', to(lathe([(.006, r * .95), (.007, .0005)], 18, axis=2).move((x, y, z)), (x, y, z - 1))); car.both('lampin', to(lathe([(-.004, r + .007), (-.008, r + .003), (.0, r)], 18, axis=2).move((x, y, z)), (x, y, z - 1)))
        if drl: P = [(x, y0 + (y1 - y0) * (x - x0) / (x1 - x0) + drl * (r + .016), surf(hole, x, y0 + (y1 - y0) * (x - x0) / (x1 - x0)) + .012) for x in np.linspace(x0 - .02, x1 + .02, 14)]; car.both('drl', tube(P, .0055, 8)); x = x1 + .012; car.both('blink', tube([(x, y1 - r, surf(hole, x, y1) + .014), (x + .012, y1 + r, surf(hole, x, y1) + .014)], .007, 6))
    return f
def tail_bar(x0, x1, y, brake=(.4, .62), curve=0, thick=.010, two=0):
    def f(car, hole, dr, D):
        line = lambda a, b, yy, r, m, n=20: car.both(m, tube([(x, yy + curve * (x / x1) ** 2, surf(hole, x, yy + curve * (x / x1) ** 2) - .022) for x in np.linspace(a, b, n)], r, 8))
        line(x0, x1, y, thick, 'tail'); line(brake[0], brake[1], y - .034, thick * .8, 'brake', 8); line(x1 - .10, x1 - .01, y - .034, thick * .8, 'blink', 5); line(x0 + .02, x0 + .09, y - .034, thick * .8, 'reverse', 5)
        if two: line(x0, x1, y + two, thick * .7, 'tail')
    return f
def tail_rounds(pts, r, inner=True):
    def f(car, hole, dr, D):
        for i, (x, y) in enumerate(pts):
            z = surf(hole, x, y) - .024; m = 'tail' if i % 2 == 0 else 'brake'; car.both('trim', away(lathe([(.012, r + .010), (.020, r + .005), (.0, r)], 28, axis=2).move((x, y, z)), (x, y, z - 1))); car.both('tail', tube([(x + math.cos(t) * r * .80, y + math.sin(t) * r * .80, z + .006) for t in np.linspace(0, 2 * math.pi, 26, endpoint=False)], .010, 7, True)); car.both('brake', away(lathe([(.004, r * .55), (.010, r * .30), (.012, .0005)], 22, axis=2).move((x, y, z)), (x, y, z - 1)))
        x, y = pts[0]; z = surf(hole, x, y) - .02; car.both('blink', tube([(x - r, y - r - .022, z), (x + r, y - r - .022, z)], .008, 6)); x, y = pts[-1]; car.both('reverse', tube([(x - r * .7, y - r - .022, z), (x + r * .7, y - r - .022, z)], .008, 6))
    return f
def tail_blocks(xs, y0, y1, w=.05):
    def f(car, hole, dr, D):
        for i, x in enumerate(xs):
            z = surf(hole, x, (y0 + y1) / 2) - .024
            for k in np.linspace(-w / 2, w / 2, 4): car.both('tail' if i % 2 == 0 else 'brake', tube([(x + k, y0, z), (x + k, y1, z)], .0085, 6))
        x = xs[-1] + w; z = surf(hole, x, (y0 + y1) / 2) - .02; car.both('blink', tube([(x, y0, z), (x, y1, z)], .010, 6)); x = xs[0] - w; car.both('reverse', tube([(x, y0, z), (x, y1, z)], .009, 6))
    return f
def mirrors(c, x, y, z, k=1, mat='paint', stalk=.075):
    m = grid(np.stack([bspline(np.array([(0, .055, 0), (.10, .062, .004), (.165, .040, .02), (.17, -.02, .03), (.10, -.045, .02), (0, -.03, 0), (-.02, .01, 0), (0, .055, 0)], float) * np.array([q * k, q * k, 1]) + np.array([0, 0, zz]), 24) for q, zz in ((.05, -.075), (.55, -.066), (.86, -.040), (1.0, 0), (1.0, .028))])); m = vnorm(m, 60); c.both(mat, away(m.move((x, y, z)), (x + .08, y + .007, z - .02))); g = Msh(np.array([(0, .048, 0), (.155, .036, .012), (.158, -.018, .02), (0, -.026, 0)]) * [k, k, 1], [(0, 0, 1)] * 4, [(0, 1, 2), (0, 2, 3), (0, 2, 1), (0, 3, 2)]); c.both('mirror', g.move((x, y, z + .029))); c.both('trim', tube([(x - stalk, y - .055, z + .02), (x + .03, y - .03, z + .02)], [.018, .014], 8))
def plates(c, zf, yf, zr, yr):
    for z, s, y in ((zr, 1, yr), (zf, -1, yf)): c.put('plate', Msh([(-.165 * s, y - .0825, z), (.165 * s, y - .0825, z), (.165 * s, y + .0825, z), (-.165 * s, y + .0825, z)], [(0, 0, s)] * 4, [(0, 1, 2), (0, 2, 3)], [(0, 1), (1, 1), (1, 0), (0, 0)]))
def pipes(c, xs, y, z, r=.036, both=True, mat='chrome'):
    for x in xs:
        p = lathe([(-.10, r), (.035, r + .002), (.040, r + .005), (.034, r + .008), (-.10, r + .007)], 26, axis=2).flip().move((x, y, z)); g = lathe([(.0, r), (.001, .0005)], 22, axis=2).move((x, y, z))
        for m, q in ((mat, p), ('gap', g)): c.both(m, q) if both else c.put(m, q)
def wing(c, w, y, z, chord=.24, ends=.11, posts=.42, base=.86, mat='carbon', swan=0):
    P = []
    for x in np.linspace(-w, w, 25): P.append(bspline(np.array([(x, y, z - chord * .5), (x, y + .018, z - chord * .30), (x, y + .030, z), (x, y + .052, z + chord * .46), (x, y + .044, z + chord * .5), (x, y + .008, z + .02), (x, y - .010, z - chord * .30), (x, y, z - chord * .5)]), 18))
    c.put(mat, away(vnorm(grid(np.array(P)), 50), (0, y + .02, z)))
    for s in (-1, 1): c.put(mat, box((s * w, y + .02, z + .01), (.005, ends / 2 + .02, chord * .56))); c.put('trim', box((s * posts, (y + base) / 2, z - .02), (.008, (y - base) / 2 + .01, .055)))
def splitter(c, w, z, y, bow=.22, out=.05, mat='trim'):
    P = [bspline(np.array([(x, y + .014, z + bow * (abs(x) / w) ** 2.6 + .12), (x, y + .010, z + bow * (abs(x) / w) ** 2.6 - out), (x, y - .004, z + bow * (abs(x) / w) ** 2.6 - out), (x, y - .006, z + .40)]), 8) for x in np.linspace(-w, w, 31)]; m = vnorm(grid(np.array(P)), 40); c.put(mat, m); c.put(mat, m.flip())
def bumper(c, w, z, y, bow, r=.045, mat='chrome', dr=1):
    P = []
    for x in np.linspace(-w, w, 37): zz = z + dr * bow * (abs(x) / w) ** 2.4; P.append([(x, y + math.sin(t) * r * 1.35, zz - dr * math.cos(t) * r) for t in np.linspace(0, 2 * math.pi, 15)])
    c.put(mat, away(vnorm(grid(np.array(P)), 60), (0, y, z + dr * bow * .3)))
def handles(c, x, y, z, w=.16, mat='paint'): c.both(mat, tube([(x + .012 * math.sin(math.pi * t), y, z + w * t) for t in np.linspace(0, 1, 9)], .0105, 8))
def scoop(c, z0, z1, w, y, h, mat='paint'): P = [bspline(np.array([(-w, y - .02, z), (-w * .8, y + k * h * .8, z), (0, y + k * h, z), (w * .8, y + k * h * .8, z), (w, y - .02, z)]), 16) for z, k in zip(np.linspace(z0, z1, 12), np.r_[.92, 1, 1, .98, .94, .88, .80, .70, .56, .40, .20, 0])]; c.put(mat, away(vnorm(grid(np.array(P)), 60), (0, y - 1, (z0 + z1) / 2))); c.put('gap', to(Msh([(-w * .86, y, z0 + .004), (w * .86, y, z0 + .004), (w * .74, y + h * .80, z0 + .004), (-w * .74, y + h * .80, z0 + .004)], [(0, 0, -1)] * 4, [(0, 1, 2), (0, 2, 3)]), (0, y, z0 - 1)))
