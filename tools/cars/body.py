"""Builds a complete car from one description. x = right, y = up, z = back (the nose points to -z). Metres."""
import numpy as np, math
from geo import *
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
class Car:
    def __init__(s, spec, q=1.0): s.s = spec; s.q = q; s.parts = {}
    def put(s, mat, m):
        m = m.clean()
        if len(m.f): s.parts.setdefault(mat, []).append(m)
    def both(s, mat, m): s.put(mat, m); s.put(mat, m.mirror())
    # ---- lower body ----
    def shell(s):
        S = s.s; K = np.array(S['rings'], float); n = int(132 * s.q); m = int(74 * s.q); z, yt, W, sh, yc, yb, bow = K.T; k = len(z); C = np.zeros((k, 13, 3)); cr = S.get('crease', .012); tum = S.get('tumble', .012)
        for i in range(k):
            w = W[i]; T, Y, B = yt[i], yc[i], yb[i]; H = T - B; ys = B + H * sh[i]; f = min(1, H / .35); e = .055 * f
            pts = [(0, T), (.40 * w, T - .003 * f), (.76 * w, T - (T - ys) * .32), (.945 * w, ys + e * .55), (w - .004, ys - e * .35), (w + tum * .5 * f, ys - (ys - Y) * .55), (w + (tum + cr) * f, Y + .012 * f), (w + (tum + cr * .15) * f, Y - .014 * f), (w - S.get('scoop', .010) * f, B + (Y - B) * .55), (w - .018 * f, B + .05 * f), (w - .06 * f, B + .004), (w * .62, B - .012 * f), (0, B - .012 * f)]
            for j, (x, y) in enumerate(pts): C[i, j] = (x, y, z[i] + bow[i] * (x / max(w, .05)) ** 2.6)
        P = bspline(C, n); P = np.stack([bspline(P[i], m) for i in range(n)]); P[:, 0, 0] = 0; P[:, -1, 0] = 0
        # wheel-arch lips and hips
        for (za, side) in ((S['ax'][0], 0), (S['ax'][1], 1)):
            R = S['arch'][side]; fl = S['flare'][side]; r = np.hypot(P[..., 2] - za, (P[..., 1] - S['wy']) * np.where(P[..., 1] < S['wy'], .55, 1)); a = np.exp(-(np.maximum(0, r - R) / .085) ** 2) * fl + np.exp(-(np.maximum(0, r - R) / .30) ** 2) * S['hip'][side]; side_w = ss(.55, .9, P[..., 0] / np.maximum(.2, P[..., 0].max(1, keepdims=True))) * ss(S['wy'] + R + .30, S['wy'] + R + .02, P[..., 1]); P[..., 0] += a * side_w
        return grid(P, flip=True)
    def canopy(s):
        S = s.s; K = np.array(S['cabin'], float); n = int(92 * s.q); m = int(56 * s.q); z, yr, Wr, Wb, yb, bow = K.T; C = np.zeros((len(z), 9, 3))
        for i in range(len(z)):
            H = yr[i] - yb[i]; f = min(1, H / .34); a, b = Wr[i], Wb[i]; pts = [(0, yr[i]), (.42 * a, yr[i] - .004 * f), (.78 * a, yr[i] - .024 * f), (.965 * a, yr[i] - .058 * f), (a + (b - a) * .10, yr[i] - .115 * f), (a + (b - a) * .34, yr[i] - H * .42), (a + (b - a) * .66, yr[i] - H * .70), (b, yb[i]), (b + .02, yb[i] - .09)]
            for j, (x, y) in enumerate(pts): C[i, j] = (x, y, z[i] + bow[i] * (x / max(b, .05)) ** 2.2)
        P = bspline(C, n); P = np.stack([bspline(P[i], m) for i in range(n)]); P[:, 0, 0] = 0; return grid(P, flip=True)
    # groove along an outline: two parallel cuts, the strip between sinks and turns black
    def seam(s, m, d, w=.0021, deep=.010, dark=None):
        A, B = cut(m, np.clip(d(m), -.9, .9)); m = join(A, B) # a line of points exactly on the seam first
        a = np.abs(d(m)); out, inn = cut(m, a - w); o = np.abs(d(out)); k = np.exp(-((o - w) / .0022) ** 2) * (o < .012); out.v = out.v - out.n * (k * .0011)[:, None]; inn.v = inn.v - inn.n * deep * .6; (dark if dark is not None else []).append(inn); return out
    def build(s):
        S = s.s; body = s.shell(); cab = s.canopy(); dark = []; Z = lambda m: m.v[:, [2, 1]]; F = lambda m: m.v[:, [0, 1]]; T = lambda m: m.v[:, [0, 2]]
        # wheel openings
        for (za, i) in ((S['ax'][0], 0), (S['ax'][1], 1)):
            R = S['arch'][i]
            def f(m, za=za, R=R): p = Z(m); y = np.maximum(p[:, 1] - S['wy'], 0); return np.where(m.v[:, 0] > .42, np.hypot(p[:, 0] - za, y) - R, 1.0)
            body, _ = cut(body, f(body)); s.both('trim', to(extrude_edge(body, f(body), .05, (-1, 0, 0)), (.7, S['wy'], za)))
            a = np.linspace(-.35, math.pi + .35, 40); prof = np.array([[za + math.cos(t) * (R + .012), max(.12, S['wy'] + math.sin(t) * (R + .012))] for t in a]); x0, x1 = .36, S['rings'][len(S['rings']) // 2][2] - .02; P = np.zeros((len(a), 6, 3)); P[..., 2] = prof[:, None, 0]; P[..., 1] = prof[:, None, 1]; P[..., 0] = np.linspace(x1, x0, 6); s.both('under', to(grid(P), (.6, S['wy'], za))); c = grid(np.stack([np.stack([np.full(40, x0), prof[:, 1], prof[:, 0]], 1), np.stack([np.full(40, x0), np.full(40, .2), prof[:, 0]], 1)])); s.both('under', c); s.both('under', c.flip())
        # the body under the cabin is never seen: open it so the inside is visible through the glass
        pl = round_poly(S['tub'], .12); d = poly_sd(T(body), pl); up = body.v[:, 1] > S['wy'] + .18; keep, _ = cut(body, np.where(up, d, 1.0)); body = keep
        # openings that go deep: grille, intakes, lamps, number plate
        for o in S['open']:
            pr = dict(front=lambda m: np.where(m.v[:, 2] < o.get('zlim', -1.2), 1, 0), rear=lambda m: np.where(m.v[:, 2] > o.get('zlim', 1.2), 1, 0), side=lambda m: np.where(m.v[:, 0] > .4, 1, 0), top=lambda m: np.where(m.v[:, 1] > .5, 1, 0))[o['on']]; pro = dict(front=F, rear=F, side=Z, top=T)[o['on']]; pl = round_poly(o['p'], o.get('r', .02)); fn = lambda m: np.where(pr(m) > 0, poly_sd(pro(m), pl), 1.0)
            body, hole = cut(body, fn(body)); D = o.get('deep', .05); dr = dict(front=(0, 0, 1), rear=(0, 0, -1), side=(-1, 0, 0), top=(0, -1, 0))[o['on']]; mat = o.get('wall', 'trim'); w = extrude_edge(hole, fn(hole), D, dr); s.both(mat, to(w, hole.v.mean(0)))
            if o.get('back'): b = hole.copy(); b.v = b.v + np.array(dr) * D; s.both(o['back'], b)
            if o.get('glass'): g = hole.copy(); g.v = g.v - g.n * .001; s.both(o['glass'], g)
            if o.get('fill'): o['fill'](s, hole, np.array(dr), D)
        # shut lines
        for l in S['lines']:
            pro = dict(side=Z, top=T, front=F, rear=F)[l['on']]; pl = np.array(l['p'], float) if l.get('open') else round_poly(l['p'], l.get('r', .05)); cond = l.get('where', lambda m: np.ones(len(m.v), bool)); fn = lambda m: np.where(cond(m), poly_sd(pro(m), pl, not l.get('open')), 1.0); body = s.seam(body, fn, l.get('w', .0021), l.get('deep', .010), dark)
        for m in dark: s.both('gap', m)
        for g in S.get('split', []): # areas in another material: sills, lips
            fn = g['f']; a, b = cut(body, fn(body)); body = b; s.both(g['mat'], a)
        s.both('paint', body)
        # cabin: glass panes, black borders, pillars and roof
        side = cab.v[:, 0]; win = round_poly(S['win'], .035); nxy = lambda m: np.abs(m.n[:, 0]); dsn = lambda m: np.where((m.v[:, 0] > .28), poly_sd(Z(m), win), 1.0); rest, pane = cut(cab, dsn(cab))
        def screen(m, k): # windscreen / rear window: outline in x against distance along the slope
            q = S[k]; zc = m.v[:, 2] - np.interp(np.abs(m.v[:, 0]) / .7, [0, 1], [0, q['bow']]); xl = np.interp(m.v[:, 1], [q['y0'], q['y1']], [q['x0'], q['x1']]); return np.maximum.reduce([m.v[:, 0] - xl, q['y0'] - m.v[:, 1], m.v[:, 1] - q['y1'], (m.v[:, 2] - q['zc']) * q['dir']])
        gl = []
        for k in ('ws', 'rw'):
            d = screen(rest, k); rest, g = cut(rest, d); gl.append((k, g))
        for k, g in gl:
            d = screen(g, k); edge, mid = cut(g, d + .028); mid.v = mid.v - mid.n * .003; edge.v = edge.v - edge.n * .003; s.both('frit', edge); s.both('glass', mid)
        d = dsn(pane); edge, mid = cut(pane, d + .013); s.both('trimgloss', edge); mid.v = mid.v - mid.n * .004; bp = S.get('bpillar'); 
        if bp: a, mid2 = cut(mid, bp[1] - np.abs(mid.v[:, 2] - bp[0] - (mid.v[:, 1] - .9) * bp[2])); s.both('trimgloss', a); mid = mid2
        s.both('glass', mid); s.both(S.get('roofmat', 'paint'), rest); s.body = body; s.cab = cab
        inner = rest.copy(); inner.v = inner.v - inner.n * .022; s.both('lining', inner.flip())
        s.under(); s.wheels(); s.cabin(); [f(s) for f in S.get('extra', [])]
        return s
    def under(s):
        S = s.s; z0, z1 = S['rings'][2][0] + .12, S['rings'][-3][0] - .12; s.put('under', box((0, .205, (z0 + z1) / 2), (.36, .03, (z1 - z0) / 2))); s.put('under', box((0, .23, (S['ax'][0] + S['ax'][1]) / 2), (.74, .035, (S['ax'][1] - S['ax'][0]) / 2 - .40)))
        for za in S['ax']: s.put('metal', tube([(-.62, S['wy'], za), (.62, S['wy'], za)], .028, 10)); s.both('metal', tube([(.25, .26, za - .16), (.66, S['wy'] - .05, za)], .02, 8)); s.both('metal', tube([(.55, S['wy'] + .30, za + .03), (.60, S['wy'] - .02, za + .02)], .035, 10))
    # ---- one wheel, axle along +x, outer face at +x; the game places four ----
    def wheels(s):
        for k, w in s.s['wheel'].items(): s.wheel(w, k)
    def wheel(s, w, tag=''):
        R, Rr, W = w['R'], w['rim'], w['w'] / 2; q = int(52 * max(.3, s.q)); P = lambda mat, m: s.put('w:' + tag + ':' + mat, m); b = W * .96
        tp = [(-W * .86, Rr + .004), (-W * .97, Rr + .018), (-W * 1.035, Rr + (R - Rr) * .45), (-W * 1.0, Rr + (R - Rr) * .78), (-W * .93, R - .010), (-W * .82, R - .0015), (-W * .4, R), (0, R + .0005), (W * .4, R), (W * .82, R - .0015), (W * .93, R - .010), (W * 1.0, Rr + (R - Rr) * .78), (W * 1.035, Rr + (R - Rr) * .45), (W * .97, Rr + .018), (W * .86, Rr + .004)]
        t = lathe(bspline(np.array(tp), int(34 * max(.4, s.q))), q); th = np.arctan2(t.v[:, 2], t.v[:, 1]); x = t.v[:, 0] / W; gro = np.zeros(len(t.v))
        for g in (-.52, -.18, .18, .52): gro = np.maximum(gro, np.exp(-((x - g) / .055) ** 2))
        rr = np.hypot(t.v[:, 1], t.v[:, 2]); on = rr > R - .006; k = 1 - gro * .007 / R * on; t.v[:, 1] *= k; t.v[:, 2] *= k; t.uv = np.stack([x, th / 6.2831853], 1); P('tyre', vnorm(t, 40))
        P('rim', lathe([(W * .90, Rr + .006), (W * .955, Rr + .004), (W * .965, Rr - .006), (W * .93, Rr - .014), (W * .80, Rr - .020), (W * .55, Rr - .032), (-W * .3, Rr - .030), (-W * .8, Rr - .012), (-W * .92, Rr + .002)], q)); P('rim', lathe([(W * .93, Rr - .0155), (W * .80, Rr - .0215), (W * .55, Rr - .034), (-W * .85, Rr - .014)], q).flip())
        n = w['spokes']; face = W * w.get('face', .72); dish = w.get('dish', .035); hub = .052; Ro = Rr - .022; two = w.get('split', 0)
        for i in range(n):
            a0 = i / n * 2 * math.pi
            for sgn in ((-1, 1) if two else (0,)):
                r = np.linspace(hub * .55, Ro, 14); u = (r - r[0]) / (r[-1] - r[0]); wd = np.interp(u, [0, .25, .75, 1], w['sw']); cx = sgn * two * u ** 1.1 + w.get('swirl', 0) * u ** 1.5; xo = face - dish * np.sin(u * math.pi * .5) * (1 - u) * 1.6 - dish * (1 - u) ** 1.5 + w.get('lip', 0) * u ** 3; dp = np.interp(u, [0, 1], [.030, .020]); rows = []
                for (f, dx) in ((-1, -1), (-1, -.30), (-.70, 0), (0, .06), (.70, 0), (1, -.30), (1, -1)): y = cx + f * wd / 2; rows.append(np.stack([xo + dx * dp, r, y], 1))
                m = grid(np.stack(rows, 1), flip=True); m = vnorm(m, 38); c, d = math.cos(a0), math.sin(a0); P('rim', m.xf([[1, 0, 0], [0, c, -d], [0, d, c]]))
        P('rim', lathe([(face - dish - .03, hub * 1.25), (face - dish + .004, hub * 1.12), (face - dish + .010, hub * .9), (face - dish + .008, .030)], 32)); P('cap', lathe([(face - dish + .008, .031), (face - dish + .020, .028), (face - dish + .023, .012), (face - dish + .023, .0005)], 24))
        for i in range(5): a = (i + .5) / 5 * 2 * math.pi; P('metal', tube([(face - dish - .004, math.cos(a) * .044, math.sin(a) * .044), (face - dish + .013, math.cos(a) * .044, math.sin(a) * .044)], .0085, 6))
        D = w['disc']; xd = W * .12; P('disc', lathe([(xd - .014, D * .52), (xd - .014, D), (xd + .014, D), (xd + .014, D * .52)], q)); P('disc', lathe([(xd - .014, D * .52), (xd - .014, D), (xd + .014, D), (xd + .014, D * .52)], q).flip()); P('metal', lathe([(xd + .013, D * .54), (xd + .03, D * .50), (xd + .055, .07), (xd + .055, .01)], 32)); P('under', lathe([(-W * .5, .01), (-W * .5, Rr * .80), (-W * .3, Rr * .82)], 32).flip())
        # caliper: a curved block hugging the disc (stays still while the wheel spins)
        a = np.linspace(-.55, .55, 14) + (math.pi if tag == 'f' else 0); sec = [(-.040, D * .62), (-.044, D * .80), (-.036, D * 1.06), (.036, D * 1.06), (.046, D * .98), (.048, D * .72), (.040, D * .60)]; m = grid(np.stack([np.stack([[xd + x, math.sin(t) * r * 1.0, math.cos(t) * r] for x, r in sec]) for t in a])); m = vnorm(m, 35); cp = [vnorm(Msh(np.array([[xd + x, math.sin(t) * r, math.cos(t) * r] for x, r in sec]), np.zeros((7, 3)), np.array([(0, i, i + 1) for i in range(1, 6)])), 30) for t in (a[0], a[-1])]; s.put('c:' + tag + ':caliper', join(m, m.flip(), *cp, *[c.flip() for c in cp]))
    # ---- what you see through the glass ----
    def cabin(s):
        S = s.s; c = S['in']; y, zs = c['floor'], c['seat']; w = c.get('w', .66)
        s.put('dark', box((0, y, (c['dash'] + c['back']) / 2), (w, .02, (c['back'] - c['dash']) / 2))); s.both('dark', box((w + .02, y + .24, (c['dash'] + c['back']) / 2), (.02, .26, (c['back'] - c['dash']) / 2))); s.put('dark', box((0, y + .22, c['dash'] - .12), (w, .26, .03))); s.put('dark', box((0, y + .24, c['back']), (w, .26, .03)))
        top = c['dtop']; prof = np.array([(top - .30, c['dash'] + .30), (top - .12, c['dash'] + .34), (top - .035, c['dash'] + .31), (top + .004, c['dash'] + .22), (top + .010, c['dash'] + .05), (top - .01, c['dash'] - .16)]); xs = np.linspace(-w - .03, w + .03, 25); P = np.stack([np.stack([np.full(24, x), bspline(prof[:, 0], 24) - .02 * (x / w) ** 2, bspline(prof[:, 1], 24) + .05 * (x / w) ** 2], 1) for x in xs]); s.put('dash', to(vnorm(grid(P, flip=True), 40), (0, top + 2, c['dash'] + 1))); d = c.get('drv', .36)
        # hooded dials, screen, centre console, lever
        h = [(d + math.cos(a) * .17, top - .005 + math.sin(a) * .075, c['dash'] + .27) for a in np.linspace(0, math.pi, 16)]; s.put('dash', tube(h, .016, 8)); s.put('dial', Msh([(d - .15, top - .055, c['dash'] + .29), (d + .15, top - .055, c['dash'] + .29), (d + .15, top + .05, c['dash'] + .262), (d - .15, top + .05, c['dash'] + .262)], [(0, .2, 1)] * 4, [(0, 1, 2), (0, 2, 3)], [(0, 1), (1, 1), (1, 0), (0, 0)])); s.put('screen', Msh([(-.12, top - .19, c['dash'] + .352), (.12, top - .19, c['dash'] + .352), (.12, top - .06, c['dash'] + .338), (-.12, top - .06, c['dash'] + .338)], [(0, .1, 1)] * 4, [(0, 1, 2), (0, 2, 3)], [(0, 1), (1, 1), (1, 0), (0, 0)])); s.put('dash', box((0, y + .13, zs - .05), (.105, .13, .42))); s.put('metal', tube([(0, y + .24, zs - .22), (0, y + .37, zs - .20)], .008, 8)); s.put('trimgloss', tube([(0, y + .36, zs - .20), (0, y + .41, zs - .195)], [.022, .024], 12))
        for x in (d, -d): s.seat(x, y, zs, c.get('seatmat', 'seat'))
        if c.get('rear'): s.put('dark', box((0, y + .20, c['rear']), (w - .05, .10, .20))); s.put('dark', box((0, y + .46, c['rear'] + .24), (w - .05, .24, .05), [[1, 0, 0], [0, .96, -.26], [0, .26, .96]]))
        # steering wheel, own part so it can turn: centre at the origin, facing +z
        r = .178; ring = [(math.cos(a) * r, math.sin(a) * r, 0) for a in np.linspace(0, 2 * math.pi, 40, endpoint=False)]; st = [tube(ring, .0165, 10, True)]
        for a in (0, math.pi, -math.pi / 2): st.append(box((math.cos(a) * .10, math.sin(a) * .10, .004), (.075, .016, .006), [[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1]]))
        s.put('s::dash', join(*st)); s.put('s::trimgloss', lathe([(-.02, .05), (.012, .05), (.022, .034), (.024, .001)], 24, axis=2)); s.steer = [d, top - .06, c['dash'] + .46]
        for sx in (1,): # mirror on the windscreen
            s.put('trim', box((0, c.get('mirror', 1.10), c['dash'] + .33), (.10, .028, .012)))
    def seat(s, x, y, z, mat):
        def loft(rows, n=22, m=26): C = np.array(rows, float); P = bspline(C, n); return grid(np.stack([bspline(p, m) for p in P]))
        c = lambda zz, w, yy, b, t: [(-w, yy - t, zz), (-w - .02, yy + b, zz), (-w * .72, yy + b + .012, zz), (-w * .45, yy + .01, zz), (0, yy, zz), (w * .45, yy + .01, zz), (w * .72, yy + b + .012, zz), (w + .02, yy + b, zz), (w, yy - t, zz)]
        base = loft([c(-.29, .19, .20, .00, .06), c(-.27, .22, .245, .03, .10), c(-.10, .235, .235, .055, .16), c(.10, .24, .215, .06, .16), c(.22, .22, .22, .05, .16)]); s.put(mat, to(base.move((x, y, z)), (x, y + 2, z)))
        b = lambda yy, w, zz, k, t: [(-w * .9, yy, zz + t), (-w - .015, yy, zz - k), (-w * .72, yy, zz - k - .012), (-w * .42, yy, zz - .008), (0, yy, zz), (w * .42, yy, zz - .008), (w * .72, yy, zz - k - .012), (w + .015, yy, zz - k), (w * .9, yy, zz + t)]
        bk = loft([b(.20, .22, .23, .05, .08), b(.34, .245, .245, .085, .09), b(.52, .25, .29, .09, .09), b(.66, .235, .33, .05, .08), b(.74, .15, .352, .02, .06), b(.86, .125, .375, .012, .05), b(.93, .11, .392, .0, .03), b(.945, .06, .40, -.01, .01)], 34); s.put(mat, to(bk.move((x, y, z)), (x, y + .8, z - 3))); bb = bk.copy(); bb.v[:, 2] = np.maximum(bb.v[:, 2], .26 + (bb.v[:, 1] - .2) * .22) + .035; s.put('dark', to(bb.move((x, y, z)), (x, y + .5, z + 3)))
