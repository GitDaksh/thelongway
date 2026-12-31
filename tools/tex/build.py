"""Turns the free scans into the game's texture sets (AVIF): *_c = colour + height in alpha, *_n = normal xy, roughness, occlusion in alpha."""
import numpy as np, os, sys, json
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
V = '/home/claude/vendor/'; UP = V + 'up/'; RAW = V + 'raw/'; OUT = os.path.join(os.path.dirname(__file__), '../../public/data/tex/'); os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)
def im(p, n, mode='RGB'):
    a = Image.open(p).convert(mode)
    if a.size[0] != a.size[1]: s = min(a.size); a = a.crop((0, 0, s, s))
    return np.asarray(a.resize((n, n), Image.LANCZOS), np.float32) / 255
lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 1e-6, None) ** (1 / 2.4) - .055)
def lum(c): return c @ np.array([.2126, .7152, .0722], np.float32)
def flat(c, k=.6, s=90):
    """remove large light/dark blotches so tiling does not show"""
    l = lum(c); b = gaussian_filter(l, s, mode='wrap'); return c * ((1 - k) + k * l.mean() / np.maximum(b, 1e-3))[..., None]
def level(c, target): return c * (target / lum(c).mean())
def n_from_h(h, k): gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k; l = np.sqrt(gx * gx + gy * gy + 1); return np.stack([-gx / l, gy / l], -1)
def save(name, col, hgt, nxy, rough, ao, q=62, qn=66):
    hgt = (hgt - np.percentile(hgt, .5)) / max(1e-4, np.percentile(hgt, 99.5) - np.percentile(hgt, .5))
    c = np.concatenate([np.clip(srgb(np.clip(col, 0, 1)), 0, 1), np.clip(hgt, 0, 1)[..., None]], -1); n = np.stack([nxy[..., 0] * .5 + .5, nxy[..., 1] * .5 + .5, rough, ao], -1)
    Image.fromarray((np.clip(c, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA').save(OUT + name + '_c.avif', quality=q, subsampling='4:2:0', speed=7)
    Image.fromarray((np.clip(n, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA').save(OUT + name + '_n.avif', quality=qn, subsampling='4:4:4', speed=7)
    print(name, col.shape, 'alb', lum(col).mean().round(3), 'rough', float(np.mean(rough)).__round__(2), os.path.getsize(OUT + name + '_c.avif') // 1024, os.path.getsize(OUT + name + '_n.avif') // 1024, 'KB')
def acg(d, n, ao=True):
    b = f'{UP}{d}/{d}_'; c = lin(im(b + 'Color.jpg', n)); N = im(b + 'NormalGL.jpg', n)[..., :2] * 2 - 1; r = im(b + 'Roughness.jpg', n, 'L'); h = im(b + 'Displacement.jpg', n, 'L'); a = im(b + 'AmbientOcclusion.jpg', n, 'L') if ao and os.path.exists(b + 'AmbientOcclusion.jpg') else np.ones((n, n), np.float32); return c, N, r, h, a
def sprites(d, cells, n=2048, mode='grid'):
    b = f'{UP}{d}/{d}_'; c = np.asarray(Image.open(b + 'Color.jpg').convert('RGB')); o = np.asarray(Image.open(b + 'Opacity.jpg').convert('L')); H, W = o.shape; out = []
    for (x0, y0, x1, y1) in cells:
        s = np.dstack([c[int(y0 * H):int(y1 * H), int(x0 * W):int(x1 * W)], o[int(y0 * H):int(y1 * H), int(x0 * W):int(x1 * W)]]); a = s[..., 3] > 40; ys, xs = np.where(a)
        if len(ys): out.append(Image.fromarray(s[ys.min():ys.max() + 1, xs.min():xs.max() + 1], 'RGBA'))
    return out
def scatter(base, h, items, count, size, tint, lift=.05, n=1024, seed=1, bright=(.6, 1.2)):
    """drop thousands of real leaves on a ground texture; returns colour and height"""
    r = np.random.default_rng(seed); col = base.copy(); hh = h.copy()
    for k in range(count):
        s = items[r.integers(len(items))]; L = int(size * r.uniform(.6, 1.35)); w = max(3, int(L * s.size[0] / max(s.size))); q = max(3, int(L * s.size[1] / max(s.size)))
        a = np.asarray(s.resize((w, q), Image.LANCZOS).rotate(r.uniform(0, 360), expand=True, resample=Image.BICUBIC), np.float32) / 255
        t = np.array(tint[r.integers(len(tint))], np.float32) * r.uniform(*bright); c = lin(a[..., :3]); l = lum(c)[..., None]; c = (c * .35 + l * .65) * t; al = a[..., 3]
        x, y = r.integers(n, size=2); ys = (y + np.arange(a.shape[0])) % n; xs = (x + np.arange(a.shape[1])) % n; ix = np.ix_(ys, xs)
        sh = gaussian_filter(np.pad(al, 3), 2.2)[3:-3, 3:-3] * .45 * (1 - al); col[ix] *= (1 - sh)[..., None]; col[ix] = col[ix] * (1 - al[..., None]) + c * al[..., None]
        z = hh[ix]; top = (z * al).max() * .5 + z * .5 + lift; hh[ix] = z * (1 - al) + (top + lum(c) * .1) * al
    return col, hh
def noise_t(n, f, seed, octs=5):
    r = np.random.default_rng(seed); out = np.zeros((n, n), np.float32); a = 1; t = 0
    for o in range(octs):
        g = r.standard_normal((f, f)).astype(np.float32); y, x = np.mgrid[0:n, 0:n] * (f / n); out += a * map_coordinates(g, [y, x], order=3, mode='grid-wrap'); t += a; a *= .5; f *= 2
        if f > n // 2: break
    out -= out.min(); return out / out.max()
def main(only=None):
    todo = {}
    def add(f): todo[f.__name__] = f; return f
    n = 1024
    @add
    def road_a(): c, N, r, h, a = acg('Road012A_2K-JPG', 2048); save('road_a', level(c, .058), h, N, r, a, 60, 62)
    @add
    def road_b(): c, N, r, h, a = acg('Road012B_2K-JPG', 2048); save('road_b', level(c, .062), h, N, r, a, 60, 62)
    @add
    def road_c(): c, N, r, h, a = acg('Road015C_2K-JPG', 2048); save('road_c', level(c, .060), h, N, r, a, 60, 62)
    @add
    def grass():
        a = np.asarray(Image.open(RAW + 'ground/ground037_alb_ht.png'), np.float32) / 255; b = np.asarray(Image.open(RAW + 'ground/ground037_nrm_rgh.png'), np.float32) / 255
        c = flat(lin(a[..., :3]), .8); g = lin(im(RAW + 'ground/Grass001_Color.jpg', n)); l = lum(c); c = c * np.array([.78, .92, .62]); c = c * .62 + level(g, .085) * .75
        save('grass', level(c, .092), a[..., 3], b[..., :2] * 2 - 1, .72 + .25 * b[..., 3], np.clip(.55 + a[..., 3] * .7, 0, 1))
    leaves = lambda: sprites('LeafSet024_2K-JPG', [(i / 3, j / 3, (i + 1) / 3, (j + 1) / 3) for i in range(3) for j in range(3)])
    maple = lambda: sprites('LeafSet028_2K-JPG', [(i / 4, j / 4, (i + 1) / 4, (j + 1) / 4) for i in range(4) for j in range(4)])
    spray = lambda: sprites('LeafSet019_2K-JPG', [(.2, .02, .75, .29), (.02, .29, .95, .62), (.02, .62, .97, 1)])
    @add
    def forest():
        a = np.asarray(Image.open(RAW + 'ground/ground037_alb_ht.png'), np.float32) / 255; c = level(flat(lin(a[..., :3]), .9), .05) * np.array([1.15, .95, .7]); h = a[..., 3] * .3
        c, h = scatter(c, h, spray(), 520, 150, [(.95, .55, .3), (.7, .42, .24), (1.1, .72, .4)], .035, seed=2); c, h = scatter(c, h, leaves(), 900, 46, [(1.0, .62, .32), (.75, .42, .2), (1.2, .85, .5), (.55, .34, .2)], .05, seed=3)
        save('forest', level(c, .075), h, n_from_h(gaussian_filter(h, .7, mode='wrap'), 5.0), np.full((n, n), .86) - .12 * (h / h.max()), np.clip(.45 + .75 * h / np.percentile(h, 90), 0, 1))
    @add
    def rock_a():
        a = np.asarray(Image.open(RAW + 'ground/rock023_alb_ht.png'), np.float32) / 255; b = np.asarray(Image.open(RAW + 'ground/rock023_nrm_rgh.png'), np.float32) / 255
        save('rock_a', level(flat(lin(a[..., :3]), .5), .17), a[..., 3], b[..., :2] * 2 - 1, .62 + .33 * b[..., 3], np.clip(.35 + a[..., 3] * .95, 0, 1))
    @add
    def rock_b(): c, N, r, h, a = acg('Rock030_2K-JPG', n); save('rock_b', level(flat(c, .5), .13), h, N, np.clip(r, .5, 1), a)
    @add
    def rock_c():
        b = RAW + 'rock/Rock020_'; save('rock_c', level(flat(lin(im(b + 'Color.jpg', n)), .5), .10), im(b + 'Displacement.jpg', n, 'L'), (im(b + 'Normal.jpg', n)[..., :2] * 2 - 1) * np.array([1, 1]), np.clip(im(b + 'Roughness.jpg', n, 'L'), .45, 1), im(b + 'AmbientOcclusion.jpg', n, 'L'))
    @add
    def gravel(): c, N, r, h, a = acg('Gravel023_2K-JPG', n); save('gravel', level(flat(c, .5), .26), h, N, np.clip(r, .6, 1), a)
    @add
    def snow(): c, N, r, h, a = acg('Snow010A_2K-JPG', n); save('snow', level(c * .3 + .7, .80), h, N * 1.2, np.clip(r * .5 + .35, 0, 1), a)
    @add
    def concrete(): c, N, r, h, a = acg('Concrete034_2K-JPG', n); save('concrete', level(flat(c, .5), .30), h, N, np.clip(r, .5, 1), a)
    @add
    def dirt():
        c = lin(im(RAW + 'ground/ez_dirt_color.jpg', n)); N = im(RAW + 'ground/ez_dirt_normal.jpg', n)[..., :2] * 2 - 1; h = noise_t(n, 24, 4, 6) * .6 + lum(c) / lum(c).max() * .4
        g, Ng, r, hg, a = acg('Gravel023_2K-JPG', n); m = np.clip((noise_t(n, 10, 9, 4) - .52) * 7, 0, 1) * np.clip((hg - .45) * 4, 0, 1); c = level(flat(c, .8), .115) * np.array([1.05, .97, .86]); c = c * (1 - m[..., None]) + level(g, .2) * np.array([.95, .88, .78]) * m[..., None]
        save('dirt', c, h + m * .4, N * (1 - m[..., None]) + Ng * m[..., None], .9 - .08 * m, np.clip(.6 + h * .5, 0, 1))
    @add
    def sand():
        y, x = np.mgrid[0:n, 0:n] / n * 2 * np.pi; w = noise_t(n, 5, 21, 4) * 6; rip = np.sin(x * 2 + y * 13 + w * 2.2) * .5 + .5; rip = rip ** 1.4; h = rip * .55 + noise_t(n, 60, 22, 5) * .25; gr = rng.random((n, n)).astype(np.float32)
        c = np.array([.42, .325, .215], np.float32) * (.86 + .2 * gr + .12 * (rip - .5))[..., None]; save('sand', level(c, .33), h, n_from_h(gaussian_filter(h, 1.2, mode='wrap'), 5), .82 + gr * .14, np.clip(.8 + rip * .2, 0, 1))
    @add
    def salt():
        # dried salt polygons: cell borders pushed up into white ridges
        r = np.random.default_rng(31); k = 7; P = np.stack(np.meshgrid(np.arange(k), np.arange(k)), -1).reshape(-1, 2) + r.uniform(.12, .88, (k * k, 2)); P = P / k * n; y, x = np.mgrid[0:n, 0:n].astype(np.float32)
        wx = x + (noise_t(n, 14, 32, 5) - .5) * 60; wy = y + (noise_t(n, 14, 33, 5) - .5) * 60; d1 = np.full((n, n), 1e9, np.float32); d2 = d1.copy()
        for p in P:
            for ox in (-n, 0, n):
                for oy in (-n, 0, n):
                    d = np.hypot(wx - p[0] - ox, wy - p[1] - oy); m = d < d1; d2 = np.where(m, d1, np.minimum(d2, d)); d1 = np.where(m, d, d1)
        e = np.exp(-((d2 - d1) / 9.0) ** 1.3); cr = noise_t(n, 90, 34, 4); h = e * (.6 + .6 * cr) + noise_t(n, 40, 35, 5) * .18; g = rng.random((n, n)).astype(np.float32)
        c = np.array([.78, .77, .745], np.float32) * (.9 + .12 * e + .06 * cr + .05 * g)[..., None]; c *= (1 - .10 * np.exp(-((d2 - d1 - 20) / 14.0) ** 2))[..., None]
        save('salt', level(c, .70), h, n_from_h(gaussian_filter(h, .9, mode='wrap'), 9), .62 + .25 * cr, np.clip(.8 + h * .25, 0, 1))
    @add
    def litter():
        a = np.asarray(Image.open(RAW + 'ground/ground037_alb_ht.png'), np.float32) / 255; c = level(flat(lin(a[..., :3]), .9), .055) * np.array([1.05, .95, .75]); h = a[..., 3] * .3
        c, h = scatter(c, h, maple(), 1500, 54, [(1.6, .42, .16), (1.7, .75, .2), (1.3, .3, .14), (1.0, .55, .3), (1.8, 1.05, .3)], .05, seed=5, bright=(.7, 1.3)); save('litter', level(c, .115), h, n_from_h(gaussian_filter(h, .7, mode='wrap'), 5), np.full((n, n), .8), np.clip(.45 + .7 * h / np.percentile(h, 90), 0, 1))
    @add
    def plain():
        g = noise_t(n, 8, 51, 6); f = noise_t(n, 120, 52, 3); h = f * .5 + g * .5; c = np.repeat((.80 + .12 * g + .06 * f)[..., None], 3, -1); save('plain', level(c, .82), h, n_from_h(gaussian_filter(f, 1, mode='wrap'), .5), .9 + .1 * f, np.ones((n, n)), 50, 55)
    @add
    def metal():
        g = noise_t(n, 6, 53, 6); f = noise_t(n, 200, 54, 2); st = gaussian_filter(rng.random((n, n)).astype(np.float32), (0, 14), mode='wrap'); st = (st - st.min()) / (st.max() - st.min()); rust = np.clip((noise_t(n, 9, 55, 6) - .62) * 6, 0, 1); c = np.array([.60, .61, .62]) * (.82 + .2 * g + .1 * st)[..., None]; c = c * (1 - rust[..., None] * .7) + np.array([.24, .11, .05]) * rust[..., None] * .7
        save('metal', c, g * .5 + rust, n_from_h(gaussian_filter(f, .8, mode='wrap') * .4 + rust * .4, 1.0), .75 + .2 * g + rust * .3, np.ones((n, n)), 55, 55)
    @add
    def wood():
        y, x = np.mgrid[0:n, 0:n] / n; pl = 6; k = np.floor(x * pl); fx = x * pl - k; r = np.random.default_rng(56); off = r.random(pl); br = r.uniform(.75, 1.2, pl); w = noise_t(n, 4, 57, 4); grain = np.zeros((n, n), np.float32)
        ln = gaussian_filter(np.random.default_rng(58).random((n, n)).astype(np.float32), (40, .8), mode='wrap'); ln = (ln - ln.min()) / (ln.max() - ln.min()); grain = ln * .7 + .3 * noise_t(n, 24, 59, 4); gap = np.exp(-(np.minimum(fx, 1 - fx) / .018) ** 2); c = np.array([.235, .165, .11]) * ((.62 + .75 * grain) * br[k.astype(int) % pl])[..., None]; c = c * (1 - .75 * gap[..., None])
        save('wood', c, grain * .5 + (1 - gap) * .5, n_from_h(gaussian_filter(grain * .5 + (1 - gap) * 1.2, .7, mode='wrap'), 3), .72 + .22 * grain, 1 - gap * .7, 58, 58)
    @add
    def stonewall():
        # fitted stones, as in old mountain retaining walls
        r = np.random.default_rng(61); kx, ky = 7, 9; P = np.stack(np.meshgrid(np.arange(kx), np.arange(ky)), -1).reshape(-1, 2).astype(np.float32); P[:, 0] += (P[:, 1] % 2) * .5; P += r.uniform(.2, .8, P.shape); P = P / np.array([kx, ky]) * n; y, x = np.mgrid[0:n, 0:n].astype(np.float32); wx = x + (noise_t(n, 20, 62, 4) - .5) * 26; wy = y + (noise_t(n, 20, 63, 4) - .5) * 26; d1 = np.full((n, n), 1e9, np.float32); d2 = d1.copy(); ID = np.zeros((n, n), int)
        for i, p in enumerate(P):
            for ox in (-n, 0, n):
                for oy in (-n, 0, n): d = np.maximum(np.abs(wx - p[0] - ox) * .92, np.abs(wy - p[1] - oy) * 1.12) * .6 + np.hypot(wx - p[0] - ox, (wy - p[1] - oy) * 1.15) * .4; m = d < d1; d2 = np.where(m, d1, np.minimum(d2, d)); ID = np.where(m, i, ID); d1 = np.where(m, d, d1)
        e = np.clip((d2 - d1) / 9, 0, 1); dome = np.clip((d2 - d1) / 60, 0, 1) ** .5; c0, N0, r0, h0, a0 = acg('Rock030_2K-JPG', n); tone = r.uniform(.72, 1.3, len(P))[ID]; moss = np.clip((noise_t(n, 6, 64, 5) - .5) * 3, 0, 1) * (1 - e * .6); c = level(c0, .17) * tone[..., None] * (.35 + .65 * e)[..., None]; c = c * (1 - moss[..., None] * .75) + np.array([.055, .085, .025]) * moss[..., None] * .75; h = dome * .8 + h0 * .25; nn = n_from_h(gaussian_filter(h, 1.2, mode='wrap'), 7) + N0 * .5
        save('stonewall', c, h, nn, .8 + .1 * h0, np.clip(.3 + e * .7, 0, 1), 60, 58)
    @add
    def petals():
        # fallen cherry petals: alpha = coverage, tiled over anything
        from PIL import ImageDraw
        r = np.random.default_rng(41); S = 2; m = Image.new('L', (n * S, n * S), 0); shade = Image.new('L', (n * S, n * S), 128); d = ImageDraw.Draw(m); ds = ImageDraw.Draw(shade)
        for i in range(5200):
            x, y = r.uniform(0, n * S, 2); L = r.uniform(9, 16) * S * .8; a = r.uniform(0, 6.283); w = L * r.uniform(.5, .8); t = np.linspace(0, 1, 9); half = np.sin(np.pi * t ** .8) * .5; pts = [(L * (q - .5), w * hh) for q, hh in zip(t, half)] + [(L * (q - .5) * (1 if q < .99 else .86), -w * hh) for q, hh in zip(t[::-1], half[::-1])]
            v = int(r.uniform(90, 255)); al = int(r.uniform(150, 255))
            for ox in (-n * S, 0, n * S):
                for oy in (-n * S, 0, n * S):
                    if -40 < x + ox < n * S + 40 and -40 < y + oy < n * S + 40: P = [(x + ox + p * np.cos(a) - q * np.sin(a), y + oy + p * np.sin(a) + q * np.cos(a)) for p, q in pts]; d.polygon(P, fill=al); ds.polygon(P, fill=v)
        m = np.asarray(m.resize((n, n), Image.LANCZOS), np.float32) / 255; s = np.asarray(shade.resize((n, n), Image.LANCZOS), np.float32) / 255; col = np.array([.80, .50, .55]) * (.75 + .5 * s)[..., None]
        c = np.concatenate([np.clip(srgb(np.clip(col, 0, 1)), 0, 1), m[..., None]], -1); Image.fromarray((c * 255).astype(np.uint8), 'RGBA').save(OUT + 'petals_c.avif', quality=60, speed=7); print('petals', os.path.getsize(OUT + 'petals_c.avif') // 1024, 'KB', m.mean())
    for k, f in todo.items():
        if not only or k in only: f()
if __name__ == '__main__': main(sys.argv[1:] or None)
