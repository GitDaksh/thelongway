"""python export.py <module> ...  -> public/data/cars/<id>.bin (+ cars.json). Full model and two lighter ones, with soft shadowing baked per point."""
import sys, os, json, gzip, importlib, math, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from geo import *; from body import Car
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/data/cars/'); os.makedirs(OUT, exist_ok=True)
MATS = ['paint', 'paint2', 'trim', 'trimgloss', 'frit', 'gap', 'under', 'metal', 'chrome', 'mirror', 'lampin', 'mesh', 'head', 'drl', 'blink', 'tail', 'brake', 'reverse', 'plate', 'tyre', 'rim', 'disc', 'cap', 'caliper', 'dark', 'dash', 'seat', 'lining', 'dial', 'screen', 'carbon', 'lens', 'glass', 'lampglass', 'tailglass', 'neon']; GLASS = {'lens', 'glass', 'lampglass', 'tailglass'}
def occlusion(m, all_, rays=48, far=1.1):
    import bpy; from mathutils.bvhtree import BVHTree; from mathutils import Vector
    t = BVHTree.FromPolygons([tuple(v) for v in all_.v], [tuple(int(i) for i in f) for f in all_.f], all_triangles=True); k = np.arange(rays) + .5; ph = np.arccos(1 - k / rays * .98); th = math.pi * (1 + 5 ** .5) * k; D = np.stack([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)], 1); cw = D[:, 2] / D[:, 2].sum()
    key = np.round(np.hstack([m.v * 400, m.n * 4])).astype(np.int64); _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); o = np.zeros(len(first))
    for a, i in enumerate(first):
        n = m.n[i]; x = nrm(np.cross(n, [0, 1, 0] if abs(n[1]) < .9 else [1, 0, 0])); y = np.cross(n, x); R = D[:, :1] * x + D[:, 1:2] * y + D[:, 2:] * n; p = Vector(m.v[i] + n * .004); s = 0.0
        for r, w in zip(R, cw):
            if p.y + r[1] * far < 0 and r[1] < -.02: s += w * .35; 
            h = t.ray_cast(p, Vector(r), far)
            if h[0] is None: s += w * (1 if r[1] > -.02 else .4)
            else: s += w * min(1, (h[3] / far)) ** 1.5 * .5
        o[a] = min(1, s)
    return np.clip(o[inv.ravel()], .06, 1)
from fleet11 import ALL as FL
def main(ids):
    J = {}; jf = OUT + 'cars.json'
    if os.path.exists(jf): J = json.load(open(jf))
    J['mats'] = MATS; J.setdefault('cars', {})
    for name in ids:
        sp = FL[name] if name in FL else importlib.import_module(name).SPEC; lods = []; V = []; I = []; vo = io = 0
        for q in (1.0, .46, .24):
            car = Car(sp, q).build(); P = {k: join(*v) for k, v in car.parts.items()}; solid = join(*[m for k, m in P.items() if ':' not in k and k not in GLASS]); groups = {}
            for grp, sel in (('body', lambda k: ':' not in k and k not in GLASS), ('glass', lambda k: ':' not in k and k in GLASS), ('wf', lambda k: k.startswith('w:f')), ('wr', lambda k: k.startswith('w:r')), ('cf', lambda k: k.startswith('c:f')), ('cr', lambda k: k.startswith('c:r')), ('steer', lambda k: k.startswith('s:'))):
                vs = []; ix = []; n0 = 0
                for k, m in sorted(P.items(), key=lambda t: MATS.index(t[0].split(':')[-1])):
                    if not sel(k): continue
                    mt = k.split(':')[-1]; drop = q < .3 and mt in ('lens', 'metal', 'dial', 'screen', 'seat', 'lining', 'dash') or q < .5 and mt in ('lining',)
                    if drop: continue
                    if q > .9: ao = occlusion(m, solid if grp in ('body', 'glass') else join(*[x for kk, x in P.items() if sel(kk)]), 40 if len(m.v) < 60000 else 28)
                    else: ao = np.where(np.isin([mt], ['under', 'gap', 'dark', 'lampin', 'mesh', 'seat', 'dash']), .3, .9) * np.ones(len(m.v))
                    if mt in ('paint', 'paint2', 'glass', 'trim', 'frit', 'carbon', 'tailglass', 'lampglass', 'trimgloss'): k0 = (np.abs(m.v[:, 0]) < 2e-3) & (np.abs(m.n[:, 0]) < .5); m.n[k0, 0] = 0; m.n[k0] /= np.linalg.norm(m.n[k0], axis=1, keepdims=True) + 1e-9
                    b = np.zeros(len(m.v), dtype=[('p', '<f4', 3), ('n', '<i2', 4), ('u', '<u2', 2), ('m', 'u1', 4)]); b['p'] = m.v; b['n'][:, :3] = np.clip(np.round(m.n * 32767), -32767, 32767); b['n'][:, 3] = (ao * 32767).astype(int); b['u'] = (np.clip(m.uv, 0, 1) * 65535).astype(int); b['m'][:, 0] = MATS.index(mt); vs.append(b); ix.append(m.f.ravel() + n0); n0 += len(m.v)
                if vs:
                    v = np.concatenate(vs); i = np.concatenate(ix); _, first, inv = np.unique(v.view('V28').ravel(), return_index=True, return_inverse=True); o = np.argsort(first); rk = np.empty_like(o); rk[o] = np.arange(len(o)); v = v[first[o]]; i = rk[inv.ravel()][i].astype(np.uint32); t = i.reshape(-1, 3); i = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])].ravel(); groups[grp] = dict(v=vo, i=io, n=len(i)); V.append(v); I.append(i); vo += len(v); io += len(i)
            lods.append(groups); print(name, 'q', q, {k: g['n'] // 3 for k, g in groups.items()}, flush=True)
            if q == 1.0: steer = car.steer; allv = solid.v; dims = [float(x) for x in (*allv.min(0), *allv.max(0))]
        v = np.concatenate(V); ix = []; o = 0
        for vv, ii in zip(V, I): ix.append((ii, len(vv)))
        pl = lambda a: np.concatenate([(a & 255).astype(np.uint8), ((a >> 8) & 255).astype(np.uint8)]).tobytes(); dz = lambda a: (lambda d: ((d << 1) ^ (d >> 31)) & 0xffff)(((np.diff(a.astype(np.int32), prepend=0) + 32768) & 0xffff) - 32768)
        P16 = np.clip(np.round(v['p'] * 8192), -32768, 32767).astype(np.int32); n3 = v['n'][:, :3].astype(float) / 32767; l1 = np.abs(n3).sum(1, keepdims=True) + 1e-9; q = n3[:, :2] / l1; f = n3[:, 2] < 0; qo = (1 - np.abs(q[:, ::-1])) * np.where(q >= 0, 1, -1); q = np.where(f[:, None], qo, q); O = np.round((q * .5 + .5) * 4095).astype(np.int32)
        raw = b''.join(pl(dz(P16[:, k])) for k in range(3)) + b''.join(pl(dz(O[:, k])) for k in range(2)) + (v['n'][:, 3].astype(np.int32) >> 7).astype(np.uint8).tobytes() + v['m'][:, 0].tobytes() + b''.join(pl(v['u'][:, k].astype(np.int32)) for k in range(2))
        for ii, nn in ix:
            hw = np.maximum.accumulate(np.r_[-1, ii.astype(np.int64)])[:-1]; d = (hw + 1 - ii.astype(np.int64)); raw += b''.join(((d >> (8 * k)) & 255).astype(np.uint8).tobytes() for k in range(3))
        open(OUT + name + '.bin', 'wb').write(gzip.compress(raw, 9)); w = sp['wheel']; J['cars'][name] = dict(name=sp['name'], kind=sp.get('kind', 'drift'), pack=[len(i) for i in I], verts=vo, idx=io, lods=lods, ax=list(sp['ax']), wy=sp['wy'], track=list(sp['track']), R=[w['f']['R'], w['r']['R']], W=[w['f']['w'], w['r']['w']], steer=steer, dims=dims, eye=sp.get('eye', [sp['in'].get('drv', .36), sp['in']['dtop'] + .28, sp['in']['seat'] - .02]), lamps=sp.get('lamps', {}), sim=sp.get('def', {}), snd=sp.get('snd', {}), text=sp.get('text', ''), cost=sp.get('cost', 0), order=sp.get('order', 0)); print(name, os.path.getsize(OUT + name + '.bin') // 1024, 'KB', vo, 'verts')
    json.dump(J, open(jf, 'w'), separators=(',', ':'))
main(sys.argv[1:])
