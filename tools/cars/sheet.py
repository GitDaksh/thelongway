"""python sheet.py id1 id2 ... -> /tmp/cars_<n>.jpg: quick look at several cars from two sides"""
import sys, importlib, traceback; sys.path.insert(0, '.')
import preview as P; from body import Car; from fleet11 import ALL; from PIL import Image
ids = sys.argv[1:]; W, H = 560, 300; im = Image.new('RGB', (W * 2, H * len(ids)))
for i, k in enumerate(ids):
    try:
        sp = ALL[k]; c = Car(sp, .34).build(); from geo import join; parts = {n: join(*v) for n, v in c.parts.items()}; sc = P.scene(parts, sp, c.steer); d = 1 + .25 * (sp['zt'] if 'zt' in sp else 0)
        L = max(abs(sp['rings'][0][0]), abs(sp['rings'][-1][0])); k2 = L / 2.2; out = f'/tmp/sh_{k}.jpg'; P.shoot(sc, out, [((-4.6 * k2, 4.6 * k2, 1.55), (0, 0, .62), 44), ((4.5 * k2, -4.7 * k2, 1.75), (0, 0, .62), 44)], (W, H), 10); im.paste(Image.open(out).resize((W * 2, H)) if Image.open(out).size != (W * 2, H) else Image.open(out), (0, i * H)); print(k, 'ok', flush=True)
    except Exception as e: print(k, 'FAILED', traceback.format_exc()[-700:], flush=True)
im.save('/tmp/cars_%s.jpg' % ids[0], quality=85)
