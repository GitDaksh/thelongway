"""Blender: grows real 3D twigs (cherry blossom, maple, beech) and photographs them flat for the leaf cards."""
import bpy, math, random, sys, os, numpy as np
from mathutils import Vector, Matrix
OUT = '/home/claude/work/twigs/'; os.makedirs(OUT, exist_ok=True); UP = '/home/claude/vendor/up/'
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.samples = 48; sc.cycles.use_denoising = False; sc.render.film_transparent = True; sc.render.resolution_x = sc.render.resolution_y = 1024; sc.view_settings.view_transform = 'Standard'; sc.cycles.max_bounces = 3; sc.cycles.transparent_max_bounces = 16
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; cam.ortho_scale = 1.0; co = bpy.data.objects.new('c', cam); co.location = (0, 0, 5); sc.collection.objects.link(co); sc.camera = co
def mat(name, col=None, attr=False, img=None, opa=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; n = m.node_tree.nodes; l = m.node_tree.links; n.clear(); o = n.new('ShaderNodeOutputMaterial'); d = n.new('ShaderNodeBsdfDiffuse'); t = n.new('ShaderNodeBsdfTranslucent'); mx = n.new('ShaderNodeMixShader'); mx.inputs[0].default_value = .35; l.new(d.outputs[0], mx.inputs[1]); l.new(t.outputs[0], mx.inputs[2]); last = mx
    if attr: a = n.new('ShaderNodeVertexColor'); a.layer_name = 'Col'; l.new(a.outputs[0], d.inputs[0]); l.new(a.outputs[0], t.inputs[0])
    elif img:
        i = n.new('ShaderNodeTexImage'); i.image = bpy.data.images.load(img); al = n.new('ShaderNodeTexImage'); al.image = bpy.data.images.load(opa); al.image.colorspace_settings.name = 'Non-Color'; hs = n.new('ShaderNodeHueSaturation'); at = n.new('ShaderNodeVertexColor'); at.layer_name = 'Col'; mu = n.new('ShaderNodeMix'); mu.data_type = 'RGBA'; mu.blend_type = 'MULTIPLY'; mu.inputs[0].default_value = 1
        l.new(i.outputs[0], mu.inputs[6]); l.new(at.outputs[0], mu.inputs[7]); l.new(mu.outputs[2], d.inputs[0]); l.new(mu.outputs[2], t.inputs[0]); tr = n.new('ShaderNodeBsdfTransparent'); m2 = n.new('ShaderNodeMixShader'); gt = n.new('ShaderNodeMath'); gt.operation = 'GREATER_THAN'; gt.inputs[1].default_value = .5; l.new(al.outputs[0], gt.inputs[0]); l.new(gt.outputs[0], m2.inputs[0]); l.new(tr.outputs[0], m2.inputs[1]); l.new(mx.outputs[0], m2.inputs[2]); last = m2
    else: d.inputs[0].default_value = (*col, 1); t.inputs[0].default_value = (*col, 1); mx.inputs[0].default_value = 0
    l.new(last.outputs[0], o.inputs[0]); return m
class Geo:
    def __init__(s): s.v = []; s.f = []; s.c = []; s.uv = []
    def grid(s, P, C, UV=None):
        nu, nv = len(P), len(P[0]); b = len(s.v)
        for i in range(nu):
            for j in range(nv): s.v.append(P[i][j]); s.c.append(C[i][j]); s.uv.append(UV[i][j] if UV else (0, 0))
        for i in range(nu - 1):
            for j in range(nv - 1): s.f.append((b + i * nv + j, b + i * nv + j + 1, b + (i + 1) * nv + j + 1, b + (i + 1) * nv + j))
    def tube(s, pts, rad, col, seg=6):
        P = [];C = []
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized(); x = d.cross(Vector((0, 0, 1)));  x = x.normalized() if x.length > .01 else Vector((1, 0, 0)); y = d.cross(x)
            P.append([p + (x * math.cos(a) + y * math.sin(a)) * rad[i] for a in [k / seg * 2 * math.pi for k in range(seg + 1)]]); C.append([(*[c * random.uniform(.8, 1.15) for c in col], 1)] * (seg + 1))
        s.grid(P, C)
    def obj(s, name, m):
        me = bpy.data.meshes.new(name); me.from_pydata(s.v, [], s.f); a = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT'); a.data.foreach_set('color', np.array(s.c, np.float32).ravel()); u = me.uv_layers.new(name='uv'); idx = np.zeros(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', idx); u.data.foreach_set('uv', np.array(s.uv, np.float32)[idx].ravel()); me.materials.append(m); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); return o
def flower(g, c, up, size, open_, tint):
    z = up.normalized(); x = z.orthogonal().normalized(); x = Matrix.Rotation(random.uniform(0, 6.28), 3, z) @ x
    for k in range(5):
        a = Matrix.Rotation(k * 2 * math.pi / 5 + random.uniform(-.08, .08), 3, z) @ x; b = z.cross(a); P = []; C = []; L = size * random.uniform(.92, 1.08); cup = open_ * random.uniform(.8, 1.2)
        for i in range(7):
            u = i / 6; wd = math.sin(math.pi * min(1, u * .93 + .03) ** .62) ** .8 * .47 * L; row = []; cr = []
            for j in range(5):
                v = j / 2 - 1; uu = u - (.10 * math.exp(-(v / .22) ** 2) if i == 6 else 0) - .05 * v * v * (i > 4); h = math.sin(uu * 1.5) * cup * L * .55 - v * v * .06 * L; row.append(c + a * (uu * L * math.cos(cup * .7) + .012 * size) + b * v * wd + z * h); t = uu ** .8; cr.append((*[(q0 * (1 - t) + q1 * t) * tint for q0, q1 in zip((.86, .36, .46), (.93, .735, .79))], 1))
            P.append(row); C.append(cr)
        g.grid(P, C)
    for k in range(9): # stamens
        a = random.uniform(0, 6.28); d = (x * math.cos(a) + z.cross(x) * math.sin(a)) * random.uniform(.2, .5) + z; p = c + d.normalized() * size * random.uniform(.32, .5); g.tube([c, p], [size * .014, size * .02], (.85, .55, .35), 3)
def stem(L, bend, n=9, start=Vector((0, -.47, 0)), a0=0):
    pts = [start]; a = a0
    for i in range(n): a += random.uniform(-bend, bend); pts.append(pts[-1] + Vector((math.sin(a), math.cos(a), random.uniform(-.08, .08))) * L / n)
    return pts
def cherry(seed, dens):
    random.seed(seed); g = Geo(); wd = Geo(); st = Geo(); main = stem(.86, .16); allp = [(main, .0085)]
    for i in range(2, len(main) - 1):
        if random.random() < .85: s = 1 if i % 2 else -1; allp.append((stem(random.uniform(.2, .38) * (1.15 - i / len(main) * .6), .2, 5, main[i], s * random.uniform(.55, 1.05)), .0045))
    for pts, r in allp:
        n = len(pts); wd.tube(pts, [r * (1 - .7 * i / n) for i in range(n)], (.115, .075, .06), 6)
        for i in range(1, n):
            for q in range(dens):
                p = pts[i - 1].lerp(pts[i], random.random()); out = Vector((random.uniform(-1, 1), random.uniform(-.6, 1), random.uniform(-.25, 1))).normalized()
                for f in range(random.randint(2, 4)):
                    d = (out + Vector((random.uniform(-.8, .8), random.uniform(-.8, .8), random.uniform(-.4, .8))) * .8).normalized(); L = random.uniform(.016, .036); e = p + d * L; st.tube([p, p + d * L * .5 + Vector((0, 0, .002)), e], [.0011, .0009, .0012], (.28, .30, .10), 3); up = (d * .7 + Vector((0, 0, random.uniform(.4, 1.3)))).normalized()
                    if random.random() < .9: flower(g, e, up, random.uniform(.0155, .0205), random.uniform(.25, .8), random.uniform(.88, 1.06))
                    else: flower(g, e, up, .008, 1.7, .85)
                if random.random() < .10: # bronze young leaves
                    t = p + out * .035; b = out.cross(Vector((0, 0, 1))).normalized(); st.grid([[p - b * .001, p + b * .001], [p.lerp(t, .5) - b * .007, p.lerp(t, .5) + b * .007], [t, t]], [[(.32, .20, .08, 1)] * 2] * 3)
    return [g.obj('fl', M_attr), wd.obj('wd', M_attr), st.obj('st', M_attr)]
def leafy(seed, kind, tints, cells, size, n_side, droop=0):
    """twig of photographed leaves"""
    random.seed(seed); L = Geo(); wd = Geo(); main = stem(.84, .13); allp = [(main, .006)]
    for i in range(1, len(main) - 1): s = 1 if i % 2 else -1; allp.append((stem(random.uniform(.24, .42) * (1.1 - i / len(main) * .5), .16, 6, main[i], s * random.uniform(.6, 1.0)), .003))
    for pts, r in allp:
        n = len(pts); wd.tube(pts, [r * (1 - .7 * i / n) for i in range(n)], (.13, .10, .06), 5)
        for i in range(1, n):
            for q in range(n_side):
                p = pts[i - 1].lerp(pts[i], random.random()); d0 = (pts[i] - pts[i - 1]).normalized(); s = 1 if (i + q) % 2 else -1; a = s * random.uniform(.5, 1.25); d = Matrix.Rotation(a, 3, 'Z') @ d0; d = (d + Vector((0, 0, random.uniform(-.5, .5)))).normalized(); S = size * random.uniform(.7, 1.2); b = d.cross(Vector((random.uniform(-.4, .4), random.uniform(-.4, .4), 1))).normalized(); z = b.cross(d); (x0, y0, x1, y1, rot) = cells[random.randrange(len(cells))]; o = p + d * S * .12 + Vector((0, 0, random.uniform(0, .03))); t = tints[random.randrange(len(tints))]; k = random.uniform(.8, 1.15); P = []; U = []; C = []
                for iu in range(4):
                    u = iu / 3; row = []; ur = []; cr = []
                    for iv in range(3): v = iv / 2 - .5; row.append(o + d * u * S + b * v * S * (x1 - x0 if not rot else y1 - y0) / max(1e-6, (y1 - y0 if not rot else x1 - x0)) + z * (abs(v) * .25 - u * u * .18 * (1 + droop)) * S); ur.append((x0 + (v + .5) * (x1 - x0), y0 + u * (y1 - y0)) if not rot else (x0 + u * (x1 - x0), y0 + (v + .5) * (y1 - y0))); cr.append((t[0] * k, t[1] * k, t[2] * k, 1))
                    P.append(row); U.append(ur); C.append(cr)
                L.grid(P, C, U)
    return [L.obj('lv', kind), wd.obj('wd', M_attr)]
M_attr = mat('attr', attr=True)
def acg(n): return mat(n, img=f'{UP}{n}_2K-JPG/{n}_2K-JPG_Color.jpg', opa=f'{UP}{n}_2K-JPG/{n}_2K-JPG_Opacity.jpg')
def shoot(name, objs):
    sc.render.filepath = OUT + name + '.png'; bpy.ops.render.render(write_still=True)
    for o in objs: bpy.data.objects.remove(o)
    print('shot', name, flush=True)
if __name__ == '__main__':
    which = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not which or 'cherry' in which:
        for i, d in enumerate((5, 6, 7)): shoot(f'cherry{i}', cherry(10 + i, d))
    if not which or 'beech' in which:
        B = acg('LeafSet024'); cells = [(i / 3 + .02, j / 3 + .01, (i + 1) / 3 - .02, (j + 1) / 3 - .005, False) for i in range(3) for j in range(3)]
        for i in range(2): shoot(f'beech{i}', leafy(20 + i, B, [(1, 1, 1), (.85, .95, .8), (1.15, 1.1, .85)], cells, .085, 3))
    if not which or 'maple' in which:
        A = acg('LeafSet028'); cells = [(i / 4 + .005, j / 4 + .01, (i + 1) / 4 - .005, (j + 1) / 4 - .01, True) for i in range(4) for j in range(4)]
        for i in range(2): shoot(f'maple{i}', leafy(30 + i, A, [(1.25, .45, .3), (1.3, .7, .35), (1, .32, .22), (1.35, .95, .45)], cells, .085, 3))
