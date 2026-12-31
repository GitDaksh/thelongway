import sys, os, math, importlib, numpy as np
sys.path.insert(0, os.path.dirname(__file__)); from geo import *; from body import Car
import bpy, mathutils
BACK = 'back' in sys.argv
def scene(parts, spec, steer=None):
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; C = dict(paint2=((.8, .8, .78), .25, 0, 1), carbon=((.03, .03, .033), .3, 0, 1), neon=((1, 1, 1), .3, 0, 0), paint=((.55, .02, .03), .25, 0, 1), trim=((.02, .02, .022), .5, 0, 0), trimgloss=((.01, .01, .012), .12, 0, .5), frit=((.005, .005, .006), .2, 0, 0), gap=((.002, .002, .002), .9, 0, 0), under=((.012, .012, .013), .8, 0, 0), metal=((.5, .5, .52), .35, 1, 0), chrome=((.85, .86, .88), .08, 1, 0), mirror=((.9, .9, .9), .02, 1, 0), lampin=((.03, .03, .035), .25, .5, 0), mesh=((.01, .01, .011), .6, 0, 0), head=((1, .97, .9), .3, 0, 0), drl=((1, 1, 1), .3, 0, 0), blink=((1, .4, .05), .3, 0, 0), tail=((1, .03, .02), .3, 0, 0), brake=((.6, .02, .02), .3, 0, 0), reverse=((.8, .8, .8), .3, 0, 0), plate=((.8, .8, .78), .5, 0, 0), tyre=((.018, .018, .019), .8, 0, 0), rim=((.45, .46, .48), .25, 1, 0), disc=((.4, .4, .41), .3, 1, 0), cap=((.05, .05, .05), .3, 0, 0), caliper=((.7, .05, .03), .4, 0, .3), dark=((.03, .03, .032), .8, 0, 0), dash=((.035, .035, .038), .7, 0, 0), seat=((.05, .05, .055), .8, 0, 0), lining=((.15, .15, .15), .9, 0, 0), dial=((.02, .05, .06), .2, 0, 0), screen=((.02, .03, .05), .1, 0, 0), lens=((1, 1, 1), 0, 0, 2), glass=((.55, .6, .6), 0, 0, 2), lampglass=((1, 1, 1), 0, 0, 2), tailglass=((.9, .08, .06), 0, 0, 2))
    def mat(k):
        m = bpy.data.materials.get(k)
        if m: return m
        c, r, me, x = C.get(k, ((.8, 0, .8), .5, 0, 0)); m = bpy.data.materials.new(k); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = me
        if x == 1: b.inputs['Coat Weight'].default_value = 1; b.inputs['Coat Roughness'].default_value = .02
        if x == 2: # thin glass
            n = m.node_tree.nodes; l = m.node_tree.links; t = n.new('ShaderNodeBsdfTransparent'); t.inputs[0].default_value = (*c, 1); g = n.new('ShaderNodeBsdfGlossy'); g.inputs['Roughness'].default_value = .01; f = n.new('ShaderNodeFresnel'); mx = n.new('ShaderNodeMixShader'); l.new(f.outputs[0], mx.inputs[0]); l.new(t.outputs[0], mx.inputs[1]); l.new(g.outputs[0], mx.inputs[2]); l.new(mx.outputs[0], n['Material Output'].inputs[0])
        if BACK: # show inside-out faces in green
            n = m.node_tree.nodes; l = m.node_tree.links; o = n['Material Output']; src = o.inputs[0].links[0].from_socket; ge = n.new('ShaderNodeNewGeometry'); em = n.new('ShaderNodeEmission'); em.inputs[0].default_value = (0, 1, .1, 1); em.inputs[1].default_value = 3; mx = n.new('ShaderNodeMixShader'); l.new(ge.outputs['Backfacing'], mx.inputs[0]); l.new(src, mx.inputs[1]); l.new(em.outputs[0], mx.inputs[2]); l.new(mx.outputs[0], o.inputs[0])
        if k in ('head', 'drl', 'tail', 'blink', 'brake'): b.inputs['Emission Color'].default_value = (*c, 1); b.inputs['Emission Strength'].default_value = 3
        return m
    def add(m, k, M=None):
        me = bpy.data.meshes.new(k); me.from_pydata(m.v[:, [0, 2, 1]] * np.array([1, -1, 1]), [], m.f); me.polygons.foreach_set('use_smooth', [True] * len(m.f)); n = m.n[:, [0, 2, 1]] * np.array([1, -1, 1]); me.normals_split_custom_set_from_vertices(n); me.materials.append(mat(k)); o = bpy.data.objects.new(k, me); sc.collection.objects.link(o)
        if M: o.matrix_world = M
    for k, m in parts.items():
        if ':' not in k: add(m, k); continue
        t, tag, mt = k.split(':')
        if t in 'wc':
            i = 0 if tag == 'f' else 1; R = spec['wheel'][tag]['R']
            for s in (1, -1): q = m if s > 0 else m.mirror(); add(q.move((s * spec['track'][i], R, spec['ax'][i])), mt)
        elif t == 's' and steer: a = .42; add(m.xf([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]], steer), mt)
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; nt = w.node_tree; sk = nt.nodes.new('ShaderNodeTexSky')
    try: sk.sky_type = 'NISHITA'
    except Exception: pass
    for k, v in (('sun_elevation', .45), ('sun_rotation', 2.2), ('sun_intensity', .6)):
        if hasattr(sk, k): setattr(sk, k, v)
    nt.links.new(sk.outputs[0], nt.nodes['Background'].inputs[0]); nt.nodes['Background'].inputs[1].default_value = .22
    bpy.ops.mesh.primitive_plane_add(size=60); g = bpy.context.object; gm = bpy.data.materials.new('g'); gm.use_nodes = True; gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.12, .12, .125, 1); gm.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = .7; g.data.materials.append(gm)
    for x, y, r, sz in ((-4.5, 1, 1.2, 4), (4.5, -1, -1.2, 4)): L = bpy.data.lights.new('a', 'AREA'); L.energy = 120; L.size = sz; o = bpy.data.objects.new('a', L); o.location = (x, y, 3.2); o.rotation_euler = (0, r * -.6, 0); sc.collection.objects.link(o)
    sc.render.engine = 'CYCLES'; sc.cycles.use_denoising = True; sc.view_settings.view_transform = 'AgX'; return sc
def shoot(sc, out, views, res=(760, 430), spp=20):
    sc.cycles.samples = spp; sc.render.resolution_x, sc.render.resolution_y = res; cam = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co; F = []
    for i, (p, t, l) in enumerate(views): cam.lens = l; p = mathutils.Vector(p); t = mathutils.Vector(t); co.location = p; co.rotation_euler = (t - p).to_track_quat('-Z', 'Y').to_euler(); sc.render.filepath = f'/tmp/pv{i}.png'; bpy.ops.render.render(write_still=True); F.append(sc.render.filepath)
    from PIL import Image
    n = len(F); c = 2 if n > 1 else 1; im = Image.new('RGB', (res[0] * c, res[1] * ((n + 1) // 2)))
    for i, f in enumerate(F): im.paste(Image.open(f).convert('RGB'), ((i % c) * res[0], (i // c) * res[1]))
    im.save(out, quality=88)
V = [((3.6, -4.6, 1.5), (0, -.1, .55), 52), ((-3.4, 4.7, 1.35), (0, .1, .55), 52), ((7.2, 0, .9), (0, 0, .6), 62), ((0, -7.4, 2.3), (0, 0, .6), 62)]
if __name__ == '__main__':
    name = sys.argv[1]; q = float(sys.argv[2]) if len(sys.argv) > 2 else .7; mod = importlib.import_module(name); car = Car(mod.SPEC, q).build(); parts = {k: join(*v) for k, v in car.parts.items()}; print('tris', sum(len(m.f) for k, m in parts.items() if ':' not in k), 'wheel', sum(len(m.f) for k, m in parts.items() if k.startswith('w:f')))
    which = [int(c) for c in sys.argv[3]] if len(sys.argv) > 3 else [0, 1, 2, 3]; sc = scene(parts, mod.SPEC, car.steer); shoot(sc, f'/tmp/{name}.jpg', [V[i] for i in which], spp=int(sys.argv[4]) if len(sys.argv) > 4 else 16)
