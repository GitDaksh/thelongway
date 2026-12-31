"""Trees and bushes: branch skeletons + photographed twigs -> public/data/trees.bin/.json and the leaf and bark picture sets."""
import numpy as np, math, os, json, gzip, sys
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter
D = os.path.join(os.path.dirname(__file__), '../../public/data/'); T = D + 'tex/'; UP = '/home/claude/vendor/up/'; RAW = '/home/claude/vendor/raw/'; TW = '/home/claude/work/twigs/'
LEAF = ['spray0', 'spray1', 'spray2', 'pine', 'cherry0', 'cherry1', 'cherry2', 'beech0', 'beech1', 'maple0', 'maple1', 'oak', 'ash', 'fern', 'clump0', 'clump1', 'palm', 'cypress', 'tea', 'bamboo']
BARK = [('Bark002', (1.0, .90, .80), .065), ('Bark006', (.80, .72, .68), .075), ('Bark001', (1, .93, .85), .11), ('Bark007', (.98, 1, .92), .17), ('Bark014', (1.25, .82, .62), .12), ('Bark015', (1, 1, 1), .16)]
lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4); srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 1e-6, None) ** (1 / 2.4) - .055)
def fit(im, n=512, m=6):
    a = np.asarray(im.convert('RGBA')); ys, xs = np.where(a[..., 3] > 24); im = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)); s = min((n - 2 * m) / im.size[0], (n - m) / im.size[1]); im = im.resize((max(1, int(im.size[0] * s)), max(1, int(im.size[1] * s))), Image.LANCZOS); o = Image.new('RGBA', (n, n)); o.paste(im, ((n - im.size[0]) // 2, n - im.size[1])); return o
def finish(im, name, gain=1.0, q=58):
    a = np.asarray(im, np.float32) / 255; al = a[..., 3]; ix = distance_transform_edt(al < .5, return_distances=False, return_indices=True); c = lin(a[..., :3])[ix[0], ix[1]] * gain; o = np.dstack([np.clip(srgb(np.clip(c, 0, 1)), 0, 1), np.clip((al - .5) * 1.25 + .5, 0, 1)]); Image.fromarray((o * 255 + .5).astype(np.uint8), 'RGBA').save(T + 'leaf_' + name + '.avif', quality=q, speed=7)
def pictures():
    c = Image.open(UP + 'LeafSet019_2K-JPG/LeafSet019_2K-JPG_Color.jpg').convert('RGB'); o = Image.open(UP + 'LeafSet019_2K-JPG/LeafSet019_2K-JPG_Opacity.jpg').convert('L'); c.putalpha(o); W = c.size[0]
    for i, b in enumerate([(.2, .02, .75, .29), (.02, .29, .95, .62), (.02, .62, .97, 1)]): finish(fit(c.crop(tuple(int(q * W) for q in b)).rotate(-90, expand=True)), f'spray{i}', .52)
    for n, f in (('pine', 'pine'), ('oak', 'oak'), ('ash', 'ash')): finish(fit(Image.open(RAW + f'leaves/{f}.png').convert('RGBA')), n, .45 if n != 'pine' else .38)
    for n in ('cherry0', 'cherry1', 'cherry2', 'beech0', 'beech1', 'maple0', 'maple1'): finish(fit(Image.open(TW + n + '.png').convert('RGBA')), n, dict(c=1.0, b=.42, m=.75)[n[0]])
    # grass tufts from the scanned clumps
    g = Image.open(UP + 'grass_medium_01_4k_blend/textures/grass_medium_01_diff_4k.jpg').convert('RGB'); a = Image.open(UP + 'grass_medium_01_4k_blend/textures/grass_medium_01_alpha_4k.png').convert('L'); g.putalpha(a); W = g.size[0]
    for i, b in enumerate([(.195, .74, .49, .925), (.55, .745, .79, .87)]): finish(fit(g.crop(tuple(int(q * W) for q in b))), f'clump{i}', .8)
    # fern: pinnate frond assembled from beech leaves is wrong, so draw one from the narrow ash leaflets
    s = Image.open(RAW + 'leaves/ash.png').convert('RGBA'); finish(fit(s), 'fern', .5)
    for i, (n, t, alb) in enumerate(BARK):
        im = lambda k: Image.open(RAW + f'bark/{n}_{k}.jpg').convert('RGB').resize((512, 1024), Image.LANCZOS).crop((0, 0, 512, 512)) if False else Image.open(RAW + f'bark/{n}_{k}.jpg').convert('RGB').resize((512, 512), Image.LANCZOS)
        c = lin(np.asarray(im('Color'), np.float32) / 255) * np.array(t); c *= alb / (c @ np.array([.2126, .7152, .0722])).mean(); nn = np.asarray(im('NormalGL'), np.float32) / 255; r = np.asarray(im('Roughness').convert('L'), np.float32) / 255
        Image.fromarray((np.dstack([np.clip(srgb(c), 0, 1), np.ones((512, 512))]) * 255).astype(np.uint8), 'RGBA').save(T + f'bark{i}_c.avif', quality=60, speed=7); Image.fromarray((np.dstack([nn[..., :2], np.clip(r, .6, 1), np.ones((512, 512))]) * 255).astype(np.uint8), 'RGBA').save(T + f'bark{i}_n.avif', quality=62, subsampling='4:4:4', speed=7)
def drawn():
    # leaves and skins that have no scan: painted here
    from PIL import ImageDraw, ImageFilter
    r = np.random.default_rng(5); N = 1536; im = Image.new('RGBA', (N, N), (0, 0, 0, 0)); d = ImageDraw.Draw(im); m = 58
    for k in range(m * 2):
        s = 1 if k % 2 else -1; t = (k // 2 + r.uniform(-.2, .2)) / m; y = N * (.985 - .90 * t); L = N * .47 * (math.sin(math.pi * min(1, .10 + .92 * t)) ** .62) * r.uniform(.86, 1.04); a = math.radians(38 + 26 * t + r.uniform(-4, 4)); dx = math.cos(a) * s; dy = -math.sin(a); w = N * .0082 * (1.15 - .5 * t); c = np.array([96, 128, 40]) * r.uniform(.62, 1.18) + np.array([26, 14, 0]) * r.uniform(0, 1); c = tuple(int(np.clip(v, 0, 255)) for v in c); pts = []; q = []
        for i in range(9): f = i / 8; x = N / 2 + dx * L * f; yy = y + dy * L * f + L * .16 * f * f; ww = w * (1 - f ** 3) * (.55 + .45 * min(1, f * 6)); pts.append((x + ww * -dy * .8, yy + ww * dx * .8 * s * s)); q.append((x - ww * -dy * .8, yy - ww * dx * .8))
        d.polygon(pts + q[::-1], fill=c + (255,)); d.line([((a_[0] + b_[0]) / 2, (a_[1] + b_[1]) / 2) for a_, b_ in zip(pts, q)], fill=tuple(int(min(255, v * 1.22)) for v in c) + (255,), width=3)
    d.polygon([(N / 2 - 15, N), (N / 2 + 15, N), (N / 2 + 3, N * .06), (N / 2 - 3, N * .06)], fill=(150, 142, 72, 255)); finish(im.resize((512, 512), Image.LANCZOS), 'palm', .62)
    im = Image.new('RGBA', (N, N), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    def sprig(x, y, a, L, w, lev):
        n = 5; pt = [(x, y)]
        for i in range(n): a += r.normal(0, .07); x += math.sin(a) * L / n; y -= math.cos(a) * L / n; pt.append((x, y))
        g = r.uniform(.55, 1.2); d.line(pt, fill=(int(52 * g), int(80 * g), int(38 * g), 255), width=max(2, int(w)), joint='curve')
        if lev < 3:
            for i in range(1, n + 1):
                for sg in (-1, 1): sprig(*pt[i], a + sg * r.uniform(.30, .62), L * r.uniform(.30, .44) * (1.25 - .16 * i), w * .74, lev + 1)
    for k in range(5): sprig(N * .5 + (k - 2) * 26, N * .99 - abs(k - 2) * 70, (k - 2) * .13, N * (.74 - .10 * abs(k - 2)), 17, 0)
    finish(fit(im), 'cypress', .62)
    finish(fit(Image.open(TW + 'beech0.png').convert('RGBA')), 'tea', .50); finish(fit(Image.open(RAW + 'leaves/ash.png').convert('RGBA')), 'bamboo', .62)
    # skins: colour, normal, roughness; they repeat both ways
    n = 512; u, v = np.meshgrid(np.arange(n) / n, np.arange(n) / n); R2 = np.random.default_rng(9); ns = gaussian_filter(R2.normal(0, 1, (n, n)), 5, mode='wrap') * 9; nf = gaussian_filter(R2.normal(0, 1, (n, n)), 1.2, mode='wrap') * 2.2
    def skin(i, h, c, ro, k):
        gy = np.roll(h, 1, 0) - np.roll(h, -1, 0); gx = np.roll(h, 1, 1) - np.roll(h, -1, 1); q = np.dstack([gx * k, -gy * k, np.ones_like(h)]); q /= np.linalg.norm(q, axis=2, keepdims=True)
        Image.fromarray((np.dstack([np.clip(srgb(np.clip(c, 0, 1)), 0, 1), np.ones((n, n))]) * 255).astype(np.uint8), 'RGBA').save(T + f'bark{i}_c.avif', quality=60, speed=7); Image.fromarray((np.dstack([q[..., 0] * .5 + .5, q[..., 1] * .5 + .5, np.full((n, n), ro), np.ones((n, n))]) * 255).astype(np.uint8), 'RGBA').save(T + f'bark{i}_n.avif', quality=72, speed=7)
    rib = np.abs(np.sin(u * 8 * np.pi)); sp = np.clip(1 - np.hypot((((u * 8) % 1) - .5) * 2.0, (((v * 11 + np.floor(u * 8) * .5) % 1) - .5) * 1.5) * 4.2, 0, 1); g = (.30 + .70 * rib ** .7)[..., None]; c = np.array([.115, .165, .062]) * g * (1 + .16 * ns[..., None]) ; c = c * (1 - sp[..., None]) + np.array([.52, .46, .30]) * sp[..., None]; skin(len(BARK), rib ** .8 * 14 + sp * 3, c, .78, .30)
    rg = (v * 10 + .05 * np.sin(u * 6.283 * 2) + ns * .05) % 1; h = np.minimum(rg * 1.0, (1 - rg) * 7) * 5 + nf * .9; c = np.array([.25, .205, .155]) * (.50 + .62 * np.clip(rg * 1.6, 0, 1))[..., None] * (1 + .30 * ns[..., None] + .14 * nf[..., None]); skin(len(BARK) + 1, h, c, .9, .5)
    nd = (v * 3) % 1; ed = np.exp(-((nd - .5) / .018) ** 2) + .5 * np.exp(-((nd - .55) / .012) ** 2); c = np.array([.17, .26, .055]) * (1 + .18 * ns[..., None] + .05 * nf[..., None]) * (1 - .45 * np.exp(-((nd - .53) / .03) ** 2))[..., None] + np.array([.16, .15, .09]) * ed[..., None] * .8; skin(len(BARK) + 2, ed * 6 + nf * .15, c, .42, .5)
nm = lambda v: v / max(1e-9, np.linalg.norm(v))
class Tree:
    def __init__(s, seed): s.r = np.random.default_rng(seed); s.br = []; s.tw = []
    def u(s, a, b): return s.r.uniform(a, b)
    def limb(s, p, d, L, r0, r1, n, wob, grav=0.0, up=0.0):
        pts = [np.array(p, float)]; d = nm(np.array(d, float)); dirs = [d]
        for i in range(n): d = nm(d + s.r.normal(0, wob, 3) + np.array([0, up - grav, 0])); pts.append(pts[-1] + d * L / n); dirs.append(d)
        rad = np.linspace(r0, r1, n + 1); s.br.append((np.array(pts), rad)); return pts, dirs, rad
    def twig(s, p, d, size, layers, up=None): s.tw.append((np.array(p, float), nm(np.array(d, float)), size, layers[s.r.integers(len(layers))], up))
def cedar(seed, H=22, L=3.4, base=.2, layers=(1, 2, 0), bark=0, r0=None, dens=1.0, droop=.35, card=1.55):
    t = Tree(seed); r0 = r0 or H * .0165; pts, _, rad = t.limb((0, -.4, 0), (0, 1, 0), H + .4, r0, r0 * .06, 12, .012); y = H * base; k = 0
    while y < H * .985:
        f = (y - H * base) / (H * (1 - base)); l = L * (1 - f) ** .78 * t.u(.75, 1.15) + .35; i = min(11, int((y + .4) / (H + .4) * 12)); q = (y + .4) / (H + .4) * 12 - i; c = pts[i] * (1 - q) + pts[i + 1] * q; a = k * 2.39996 + t.u(-.4, .4); up = .25 + .7 * f - droop * (1 - f) * .5; d = np.array([math.cos(a), up, math.sin(a)]); n = 5
        P, Dd, _ = t.limb(c, d, l, (.014 + .010 * l) * (H / 23) ** .8, .006, n, .05, grav=.10 * droop * 2.2 * (1 - f)); m = max(3, int(l / .27 * dens))
        for j in range(m):
            w = (j + .7) / m; z = min(n - 1, int(w * n)); p = P[z] + (P[z + 1] - P[z]) * (w * n - z); side = 1 if j % 2 else -1; dd = Dd[z]; lat = nm(np.cross(dd, [0, 1, 0])) * side; t.twig(p, dd * t.u(.5, 1.0) + lat * t.u(.35, 1.1) + np.array([0, t.u(-.55, .25), 0]), card * t.u(.7, 1.12) * (.60 + .40 * min(1, l / 2)), layers)
        t.twig(P[-1] - Dd[-1] * .25, Dd[-1] + np.array([0, -.1, 0]), card * .85 * (.6 + .4 * min(1, l / 2)), layers); y += H * .0118 / dens ** .5 * t.u(.7, 1.3); k += 1
    t.twig(pts[-1] - np.array([0, .7, 0]), (0, 1, 0), 1.2, layers); t.bark = bark; t.puff = (0, H * .55, 0); return t
def round_tree(seed, H=9, spread=5.2, fork=1.7, limbs=5, layers=(4, 5, 6), bark=1, r0=.24, card=.95, lean=.12, flat=.55, depth=3, dens=1.0):
    t = Tree(seed); tr, dr, _ = t.limb((0, -.3, 0), (t.u(-lean, lean), 1, t.u(-lean, lean)), fork + .3, r0, r0 * .78, 4, .07)
    def split(p, d, L, r, lev):
        n = 5 if lev < 3 else 3; P, Dd, R = t.limb(p, d, L, r, r * .55, n, .13, up=.05 if lev < 2 else -.02)
        if lev >= depth:
            m = max(3, int(L / .22 * dens))
            for j in range(m):
                w = (j + .5) / m; z = min(n - 1, int(w * n)); q = P[z] + (P[z + 1] - P[z]) * (w * n - z); a = t.r.normal(0, 1, 3); a -= Dd[z] * a.dot(Dd[z]); t.twig(q, Dd[z] * .7 + nm(a) * t.u(.5, 1.0) + np.array([0, .12, 0]), card * t.u(.75, 1.2), layers)
            t.twig(P[-1] - Dd[-1] * .1, Dd[-1], card * 1.05, layers); return
        c = 3 if lev < depth - 1 else 4
        for i in range(c):
            w = .45 + .55 * (i + 1) / c; z = min(n - 1, int(w * n - 1e-6)); q = P[z] + (P[z + 1] - P[z]) * (w * n - z); a = t.r.normal(0, 1, 3); a -= Dd[z] * a.dot(Dd[z]); dd = nm(Dd[z] * t.u(.7, 1.0) + nm(a) * t.u(.55, .95)); dd[1] = dd[1] * .8 + .10; split(q, dd, L * t.u(.55, .78), R[z] * .62, lev + 1)
    for i in range(limbs): a = i / limbs * 6.283 + t.u(-.4, .4); split(tr[-1] - np.array([0, t.u(0, .35), 0]), (math.cos(a) * (1 - flat * .0), t.u(.45, 1.05) / flat * .55, math.sin(a)), spread * t.u(.42, .56), r0 * .55, 1)
    # keep the crown inside its height
    top = max(p[0][1] for p in t.tw); k = H / top; t.br = [(p * np.array([1, k, 1]) if False else np.column_stack([p[:, 0], np.where(p[:, 1] > fork, fork + (p[:, 1] - fork) * (H - fork) / (top - fork), p[:, 1]), p[:, 2]]), r) for p, r in t.br]; t.tw = [(np.array([p[0], fork + (p[1] - fork) * (H - fork) / (top - fork) if p[1] > fork else p[1], p[2]]), d, s_, l, u) for p, d, s_, l, u in t.tw]; t.bark = bark; t.puff = (0, H * .45, 0); return t
def bush(seed, H=1.2, R=.9, layers=(7, 8), card=.7, n=26, bark=1):
    t = Tree(seed)
    for i in range(n): a = t.u(0, 6.283); q = math.sqrt(t.u(0, 1)) * .55; d = np.array([math.cos(a) * q * 1.5, t.u(.5, 1.1), math.sin(a) * q * 1.5]); p = np.array([math.cos(a) * q * R * .6, t.u(0, .12), math.sin(a) * q * R * .6]); t.twig(p, d, card * t.u(.8, 1.25) * H / 1.0, layers)
    t.bark = bark; t.puff = (0, H * .1, 0); return t
def palm(seed, H=11, n=24, L=4.1):
    t = Tree(seed); a = t.u(0, 6.283); P, D, R = t.limb((0, -.4, 0), (math.cos(a) * .16, 1, math.sin(a) * .16), H + .4, .20, .115, 12, .012, up=.035); top = P[-1]
    for i in range(n): a = i * 2.39996 + t.u(-.15, .15); f = i / n; e = math.radians(82 - 112 * f ** .85 + t.u(-5, 5)); d = np.array([math.cos(a) * math.cos(e), math.sin(e), math.sin(a) * math.cos(e)]); t.twig(top + d * .12, d, L * t.u(.86, 1.08), (16,))
    t.bark = len(BARK) + 1; t.puff = (0, H - 1.2, 0); t.frond = (.30, 7, .50); return t
def cypress(seed, H=11, R=.95):
    t = Tree(seed); t.limb((0, -.3, 0), (0, 1, 0), H * .96, .15, .02, 8, .006); n = 330
    for i in range(n): h = ((i + .5) / n) ** .86; a = i * 2.39996; w = R * min(1, (h * 7 + .25)) * (1 - h ** 2.6) ** .62 * t.u(.62, 1.0); p = np.array([math.cos(a) * w, .25 + h * (H - 1.1), math.sin(a) * w]); t.twig(p, (math.cos(a) * .22, 1, math.sin(a) * .22), 1.35 * t.u(.8, 1.15) * (1 - .35 * h), (17,))
    t.bark = 1; t.puff = (0, H * .4, 0); return t
def cactus(seed, H=5.2, arms=3):
    t = Tree(seed); r = .26; P, D, R = t.limb((0, -.3, 0), (0, 1, 0), H, r, r * .86, 9, .008); t.br.append((np.array([P[-1], P[-1] + D[-1] * .12, P[-1] + D[-1] * .2, P[-1] + D[-1] * .23]), np.array([r * .86, r * .72, r * .42, .01])))
    for i in range(arms):
        a = i / arms * 6.283 + t.u(-.6, .6); h = H * t.u(.34, .56); q = np.array([0, h, 0]); o = np.array([math.cos(a), 0, math.sin(a)]); u = H * t.u(.26, .42); pts = [q + o * .12, q + o * .5 + [0, .02, 0], q + o * .72 + [0, .18, 0], q + o * .80 + [0, .45, 0], q + o * .82 + [0, .45 + u * .5, 0], q + o * .82 + [0, .45 + u, 0], q + o * .82 + [0, .55 + u, 0], q + o * .82 + [0, .60 + u, 0]]; t.br.append((np.array(pts), np.array([.15, .16, .17, .175, .17, .155, .09, .01])))
    t.bark = len(BARK); t.puff = (0, H * .5, 0); t.plain = H; return t
def hedge(seed, L=2.35, W=.62, H=.92, n=120):
    t = Tree(seed)
    for i in range(n): a = t.u(0, math.pi); x = t.u(-L, L); y = math.sin(a) ** .7; z = math.cos(a); p = np.array([x, H * .62 * y + .02, W * z * .86]); t.twig(p, (t.u(-.35, .35), .55 + .5 * y, z * .8), .52 * t.u(.8, 1.2), (18,))
    t.bark = 1; t.puff = (0, -.4, 0); t.flat = 1; return t
def vine(seed, L=1.6, H=1.75):
    t = Tree(seed); t.br.append((np.array([[-L, -.3, 0], [-L, .6, 0], [-L, H * 1.02, 0]]), np.array([.045, .042, .040])))
    for x in (-L * .5, L * .5): t.br.append((np.array([[x, -.2, 0], [x + t.u(-.05, .05), .4, t.u(-.04, .04)], [x + t.u(-.08, .08), .86, 0]]), np.array([.045, .034, .026])))
    for i in range(74): x = t.u(-L, L); y = .72 + t.u(0, 1) ** .8 * (H - .95); z = t.u(-.20, .20); t.twig(np.array([x, y, z]), (t.u(-.6, .6), t.u(-.3, .9), np.sign(z) * t.u(.2, .9)), .46 * t.u(.8, 1.25), (9, 10))
    t.bark = 1; t.puff = (0, .6, 0); t.flat = 1; return t
def bamboo(seed, H=10.5, n=8):
    t = Tree(seed)
    for i in range(n):
        a = t.u(0, 6.283); q = math.sqrt(t.u(0, 1)) * 1.15; h = H * t.u(.78, 1.08); P, D, R = t.limb((math.cos(a) * q, -.3, math.sin(a) * q), (math.cos(a) * .05, 1, math.sin(a) * .05), h, .055, .012, 9, .012, grav=.0); b = np.array([math.cos(a), 0, math.sin(a)]); P = [p + b * (max(0, p[1] / H - .45) ** 2) * 3.4 - np.array([0, 1, 0]) * (max(0, p[1] / H - .5) ** 2) * 1.6 for p in P]; t.br[-1] = (np.array(P), R)
        for k in range(26): f = t.u(.36, 1) ** .8; z = min(8, int(f * 9)); p = P[z] + (P[z + 1] - P[z]) * (f * 9 - z); d = t.r.normal(0, 1, 3); d[1] = -abs(d[1]) * .35; t.twig(p, nm(d), .95 * t.u(.75, 1.2), (19,))
    t.bark = len(BARK) + 2; t.puff = (0, H * .6, 0); return t
def mesh(t, lod):
    """vertex: pos f32x3 | normal i8x4 (w = sway) | uv u16x2 | layer, ao, phase, tone"""
    V = []; NN = []; UV = []; EX = []; IB = []; IL = []; n = 0; r = np.random.default_rng(99); H = max(p[0][1] + p[2] * (.55 if hasattr(t, 'flat') or hasattr(t, 'frond') else 1) for p in t.tw) if t.tw else t.plain; Rm = max(1e-3, max(np.hypot(p[0][0], p[0][2]) for p in t.tw)) if t.tw else 1.15; fr = getattr(t, 'frond', None); Rm = 4.3 if fr else Rm; minr = (.020, .05, .03 if getattr(t, 'plain', 0) else 9)[lod]; seg0 = (9, 5, 4)[lod]
    for P, R in t.br:
        if R[0] < minr: continue
        if lod: k = np.linspace(0, len(P) - 1, max(2, len(P) // 3 + 1)).astype(int); P = P[k]; R = R[k]
        seg = max(3, min(seg0, int(3 + R[0] * 60))); d = np.gradient(P, axis=0); v = 0
        for i in range(len(P)):
            a = nm(d[i]); x = nm(np.cross(a, [0, 0, 1] if abs(a[2]) < .9 else [1, 0, 0])); y = np.cross(a, x); v += 0 if i == 0 else np.linalg.norm(P[i] - P[i - 1])
            for s in range(seg + 1):
                q = s / seg * 6.283185; o = x * math.cos(q) + y * math.sin(q); fl = 1 + (.55 * math.exp(-max(0, P[i][1]) / .35) if R[0] > .12 and P[i][1] < 1.5 else 0); V.append(P[i] + o * R[i] * fl); NN.append((*o, min(1, max(0, P[i][1]) / H * .25))); UV.append((s / seg * min(7, max(1, round(R[0] * 6.28 / .8))) / 8, v / max(1, H / 30) / 32)); EX.append((t.bark, int(255 * np.clip(.35 + .65 * np.hypot(P[i][0], P[i][2]) / Rm + (.45 if P[i][1] < H * .2 else 0), 0, 1)), 0, 128))
            if i:
                for s in range(seg): a0 = n + (i - 1) * (seg + 1) + s; b0 = a0 + seg + 1; IB += [a0, a0 + 1, b0, a0 + 1, b0 + 1, b0]
        n += len(P) * (seg + 1)
    keep = (1.0, .36, .10)[lod]; gr = (1.0, 1.55, 2.7)[lod]; pf = np.array(t.puff); order = r.permutation(len(t.tw))[:max(4, int(len(t.tw) * keep))]
    if fr:
        order = range(len(t.tw)) if lod < 2 else range(0, len(t.tw), 2)
        for i in order: # palm leaves: long arching strips with a raised middle
            p, d, s, l, u = t.tw[i]; rows = (fr[1], 4, 3)[lod]; side = nm(np.cross(d, [0, 1, 0]) if abs(d[1]) < .97 else np.cross(d, [1, 0, 0])); hw = s * fr[0] * (1, 1.1, 1.5)[lod]; ph = int(r.integers(256)); tone = int(np.clip(150 - 90 * (i / len(t.tw)) ** 2 + r.normal(0, 20), 10, 235)); c0 = None
            for j in range(rows):
                f = j / (rows - 1); c = p + d * s * f - np.array([0, 1, 0]) * s * fr[2] * f * f * (1.1 - .5 * abs(d[1])); tn = nm(d - np.array([0, 1, 0]) * 2 * fr[2] * f); nr = nm(np.cross(side, tn)); nr = nr if nr[1] > 0 else -nr
                for e in (-1, 0, 1): V.append(c + side * hw * e - nr * abs(e) * hw * .34); q = nm(nr + side * e * .5 + np.array([0, .25, 0])); NN.append((*q, min(1, .55 + .45 * f))); UV.append(((e * .5 + .5) * .999, (1 - f) * .999)); EX.append((l, int(255 * (.45 + .55 * f)), ph, tone))
                if j:
                    for e in (0, 1): a0 = n + (j - 1) * 3 + e; IL += [a0, a0 + 1, a0 + 4, a0, a0 + 4, a0 + 3]
            n += rows * 3
        order = []
    for i in order:
        p, d, s, l, u = t.tw[i]; s = s * gr; ref = p - pf; h = np.array([ref[0], 0, ref[2]]); out = nm(ref * np.array([1, .75, 1]) + 1e-6); w = r.normal(0, 1, 3); side = nm(np.cross(d, nm(out * .8 + w * .55))); nr = nm(np.cross(side, d)); rows = 3 if lod == 0 and s > 1.45 else 2; hw = s * .5; ph = int(r.integers(256)); tone = int(np.clip(128 + r.normal(0, 34), 20, 235)); depth = np.clip(np.hypot(p[0], p[2]) / Rm, 0, 1); hh = np.clip(p[1] / H, 0, 1); ao0 = np.clip(.16 + .60 * depth ** 1.3 + .32 * hh, .12, 1)
        for j in range(rows):
            f = j / (rows - 1); c = p + d * s * f - np.array([0, 1, 0]) * s * .10 * f * f
            for e in (-1, 1): V.append(c + side * hw * e); q = nm(out * .72 + nr * .22 * np.sign(nr.dot(out) or 1) + np.array([0, .32, 0]) + side * e * .18); NN.append((*q, min(1, .25 + .75 * hh) * (.4 + .6 * f))); UV.append(((e * .5 + .5) * .999, (1 - f) * .999)); EX.append((l, int(255 * min(1, ao0 * (.78 + .22 * f))), ph, tone))
            if j: a0 = n + (j - 1) * 2; IL += [a0, a0 + 1, a0 + 3, a0, a0 + 3, a0 + 2]
        n += rows * 2
    V = np.array(V, np.float32); NN = np.clip(np.array(NN) * 127, -127, 127).astype(np.int8); UV = (np.clip(np.array(UV), 0, 1) * 65535).astype(np.uint16); EX = np.array(EX, np.uint8); b = np.zeros(len(V), dtype=[('p', '<f4', 3), ('n', 'i1', 4), ('u', '<u2', 2), ('e', 'u1', 4)]); b['p'] = V; b['n'] = NN; b['u'] = UV; b['e'] = EX; return b, np.array(IB, np.uint32), np.array(IL, np.uint32), float(H), float(Rm)
def models():
    return [
        ('cedar', cedar(1, 23, 3.5)), ('cedar', cedar(2, 19, 3.1, .12)), ('cedar', cedar(3, 26, 3.6, .3)), ('cherry', round_tree(4, 7.6, 5.6, 1.6, 5, (4, 5, 6), 1, .21, 1.12, dens=2.1)), ('cherry', round_tree(5, 6.6, 5.0, 1.4, 5, (4, 5, 6), 1, .18, 1.06, dens=2.1)), ('cherry', round_tree(6, 8.4, 6.2, 1.9, 6, (4, 5, 6), 1, .24, 1.16, dens=1.9)),
        ('broad', round_tree(7, 11, 5.6, 2.6, 5, (7, 8), 3, .24, 1.25, dens=1.6)), ('broad', round_tree(8, 9, 4.8, 2.0, 5, (7, 8, 12), 3, .19, 1.15, dens=1.7)), ('maple', round_tree(9, 8, 4.8, 1.7, 5, (9, 10), 3, .17, 1.1, dens=1.7)), ('maple', round_tree(10, 6.4, 4.2, 1.3, 5, (9, 10), 3, .14, 1.05, dens=1.7)),
        ('pine', round_tree(11, 13, 5.2, 7.5, 5, (3,), 2, .27, 1.25, flat=.75, depth=2, dens=1.9)), ('pine', round_tree(12, 10, 4.6, 4.8, 5, (3,), 2, .23, 1.2, flat=.7, depth=2, dens=1.9)), ('redwood', cedar(13, 68, 7.5, .38, (1, 2), 4, 1.9, .62, .5, 3.4)), ('redwood', cedar(14, 54, 6.4, .33, (1, 2), 4, 1.45, .62, .5, 3.1)),
        ('bush', bush(15, 1.3, 1.0, (7, 8, 12))), ('bush', bush(16, .8, .8, (8, 12), .6, 20)), ('fern', bush(17, .7, .7, (13,), .8, 14)),
        ('palm', palm(21, 11.5)), ('palm', palm(22, 8.2, 21, 3.7)), ('cypress', cypress(23, 11, .92)), ('cactus', cactus(24)), ('tea', hedge(25)), ('vine', vine(26)), ('bamboo', bamboo(27))]
def main():
    if '--mesh' not in sys.argv and '--drawn' not in sys.argv: pictures()
    if '--drawn' in sys.argv: drawn()
    blobs = []; meta = []; vo = io = 0
    for name, t in models():
        L = []
        for lod in range(2 if name in ('bush', 'fern', 'tea', 'vine') else 3):
            b, ib, il, H, R = mesh(t, lod); L.append(dict(v=vo, bi=io, bn=len(ib), li=io + len(ib), ln=len(il))); blobs.append((b, np.concatenate([ib, il]))); vo += len(b); io += len(ib) + len(il)
        meta.append(dict(name=name, h=round(H, 2), r=round(R, 2), lod=L)); print(name, 'h', round(H, 1), 'r', round(R, 1), [((l['bn'] + l['ln']) // 3) for l in L], 'tris')
    raw = b''.join(b.tobytes() for b, _ in blobs) + b''.join(i.astype(np.uint32).tobytes() for _, i in blobs); open(D + 'trees.bin', 'wb').write(gzip.compress(raw, 9)); json.dump(dict(models=meta, verts=vo, idx=io, leaf=LEAF, bark=len(BARK) + 3), open(D + 'trees.json', 'w'), separators=(',', ':')); print('trees.bin', os.path.getsize(D + 'trees.bin') // 1024, 'KB', vo, 'verts', io // 3, 'tris')
main()
