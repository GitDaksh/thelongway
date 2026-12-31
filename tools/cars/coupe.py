"""Shiden RS - a light rear-drive coupe. All shapes are our own."""
import numpy as np, math
from geo import *
from body import Car, ss
# z, top height, half width, shoulder (0..1 of height), crease height, bottom height, how far the sides sweep back
RINGS = [(-2.166, .4545, .44, .5, .453, .4520, .08), (-2.170, .470, .50, .55, .455, .435, .10), (-2.172, .545, .60, .62, .44, .335, .15), (-2.160, .596, .70, .70, .44, .245, .20), (-2.115, .628, .775, .76, .44, .185, .245), (-2.02, .660, .818, .80, .45, .165, .25), (-1.86, .692, .840, .82, .475, .160, .20), (-1.62, .728, .853, .83, .505, .160, .10),
 (-1.30, .764, .862, .84, .535, .160, .03), (-.98, .792, .862, .85, .555, .160, 0), (-.60, .812, .857, .86, .565, .160, 0), (-.10, .818, .854, .87, .570, .160, 0), (.40, .824, .858, .87, .578, .160, 0), (.85, .836, .868, .87, .590, .163, 0), (1.22, .846, .876, .87, .602, .170, 0), (1.55, .850, .870, .87, .608, .180, -.02), (1.84, .850, .852, .86, .605, .190, -.07), (2.04, .844, .828, .85, .598, .198, -.125), (2.14, .826, .800, .82, .585, .208, -.155), (2.180, .780, .760, .76, .555, .235, -.150), (2.190, .690, .69, .68, .51, .300, -.125), (2.188, .56, .58, .55, .46, .42, -.09), (2.184, .4925, .50, .5, .491, .4900, -.07)]
# z, roof height, half width at roof edge, at the belt, belt height, sweep
CABIN = [(-.86, .785, .60, .735, .770, .16), (-.74, .832, .58, .745, .780, .17), (-.52, .945, .570, .754, .795, .17), (-.28, 1.062, .556, .760, .806, .15), (-.05, 1.156, .545, .764, .815, .11), (.18, 1.206, .536, .765, .822, .06), (.42, 1.220, .528, .764, .828, .02), (.68, 1.208, .520, .760, .834, -.02), (.94, 1.164, .512, .750, .840, -.06), (1.18, 1.080, .506, .733, .844, -.10), (1.40, .972, .505, .713, .842, -.12), (1.58, .872, .508, .694, .832, -.12), (1.68, .815, .51, .684, .81, -.12)]
AX = (-1.29, 1.235); WY = .315
def lamps(car, hole, dr, D):
    """projector and light bar inside the headlamp"""
    c = hole.v.mean(0); x = np.linspace(hole.v[:, 0].min() + .03, hole.v[:, 0].max() - .02, 14); top = np.interp(x, np.sort(hole.v[:, 0]), hole.v[np.argsort(hole.v[:, 0]), 2])
    zf = lambda xx: -2.17 + .245 * (xx / .775) ** 2.6 + .045
    for xx, r in ((.60, .033), (.70, .029)):
        z = zf(xx) + .012; yy = .556 + (xx - .6) * .10; ring = lathe([(-.010, r + .010), (-.018, r + .006), (-.010, r + .001), (.020, r - .004)], 28, axis=2).move((xx, yy, z)); car.both('chrome', to(ring, (xx, yy, z - 1))); a = np.linspace(0, math.pi * .5, 9); car.both('lens', to(lathe([(-math.sin(t) * r * .55 + .012, math.cos(t) * r) for t in a], 28, axis=2).move((xx, yy, z)), (xx, yy, z - 1))); car.both('head', to(lathe([(.013, r * .97), (.014, .0005)], 24, axis=2).move((xx, yy, z)), (xx, yy, z - 1)))
    pts = [(xx, .592 + (xx - .5) * .13, zf(xx) + .004) for xx in np.linspace(.50, .755, 14)]; car.both('drl', tube(pts, .0052, 8)); pts = [(xx, .525 + (xx - .5) * .05, zf(xx) + .008) for xx in np.linspace(.66, .765, 8)]; car.both('blink', tube(pts, .006, 8))
def tails(car, hole, dr, D):
    # three slanted blades and a thin strip: our own signature
    zr = lambda xx: 2.186 - .15 * (xx / .76) ** 2.6 - .030
    for i, xx in enumerate((.36, .455, .55)): car.both('tail', tube([(xx + t * .055, .688 + t * .088, zr(xx + t * .055)) for t in np.linspace(0, 1, 6)], .0105, 8)); car.both('brake', tube([(xx + .038 + t * .040, .690 + t * .064, zr(xx + .038 + t * .04) + .004) for t in np.linspace(0, 1, 6)], .0085, 8))
    car.both('tail', tube([(xx, .672, zr(xx) + .006) for xx in np.linspace(.225, .70, 22)], .0055, 8)); car.both('blink', tube([(.655 + t * .030, .690 + t * .062, zr(.655 + t * .03)) for t in np.linspace(0, 1, 5)], .010, 8)); car.both('reverse', tube([(.262 + t * .035, .690 + t * .075, zr(.27)) for t in np.linspace(0, 1, 5)], .011, 8))
def extra(c):
    # mirrors
    m = grid(np.stack([bspline(np.array([(0, .055, 0), (.10, .062, .004), (.165, .040, .02), (.17, -.02, .03), (.10, -.045, .02), (0, -.03, 0), (-.02, .01, 0), (0, .055, 0)], float) * np.array([k, k, 1]) + np.array([0, 0, zz]), 26) for k, zz in ((.05, -.075), (.55, -.066), (.86, -.040), (1.0, 0), (1.0, .028))])); m = vnorm(m, 60); c.both('paint', away(m.move((.80, .888, -.42)), (.88, .895, -.44))); g = Msh([(0, .048, 0), (.155, .036, .012), (.158, -.018, .02), (0, -.026, 0)], [(0, 0, 1)] * 4, [(0, 1, 2), (0, 2, 3), (0, 2, 1), (0, 3, 2)]); c.both('mirror', g.move((.80, .888, -.391))); c.both('trim', tube([(.735, .835, -.40), (.83, .858, -.40)], [.020, .016], 10))
    # exhausts, tow hook, wipers, door handles, aerial
    for x in (.50, .585): c.put('chrome', lathe([(-.10, .036), (.035, .038), (.040, .041), (.034, .044), (-.10, .043)], 28, axis=2).flip()  .move((x, .252, 2.135))); c.put('gap', lathe([(.0, .036), (.001, .0005)], 24, axis=2)  .move((x, .252, 2.135)))
    c.both('trim', tube([(.10, .822, -.80), (.40, .842, -.70), (.62, .875, -.60)], [.007, .006, .004], 6)); h = np.linspace(0, 1, 9); c.both('paint', tube([(.868 + .012 * math.sin(math.pi * t), .705, .30 + .16 * t) for t in h], .0105, 8)); c.put('trimgloss', tube([(0, 1.212, .62), (0, 1.262, .72)], [.012, .004], 8))
    # ducktail blade
    xs = np.linspace(-.74, .74, 41); P = []
    for x in xs: u = abs(x) / .74; z = 2.035 - .115 * u ** 2.6; y = .846 - .012 * u ** 3; k = 1 - .85 * ss(.90, 1.0, u); P.append(bspline(np.array([(x, y - .01, z - .20), (x, y + .012 * k, z - .10), (x, y + .050 * k, z + .030), (x, y + .064 * k, z + .070), (x, y + .050 * k, z + .066), (x, y - .02, z + .01)]), 14))
    c.put('paint', to(vnorm(grid(np.array(P), flip=True), 45), (0, 5, 3)))
    # splitter and side skirts, diffuser fins
    P = [bspline(np.array([(x, .176, -2.17 + .25 * (abs(x) / .80) ** 2.6 + .03), (x, .170, -2.17 + .25 * (abs(x) / .80) ** 2.6 - .028), (x, .158, -2.17 + .25 * (abs(x) / .80) ** 2.6 - .028), (x, .156, -1.9)]), 8) for x in np.linspace(-.80, .80, 31)]; c.put('trim', vnorm(grid(np.array(P)), 40)); c.put('trim', vnorm(grid(np.array(P)), 40).flip())
    for x in (-.30, -.15, 0, .15, .30): c.put('trim', box((x, .215, 2.03), (.004, .045, .10)))
    # number plates
    for z, s, y in ((2.168, 1, .512), (-2.186, -1, .355)): c.put('plate', Msh([(-.165 * s, y - .0825, z), (.165 * s, y - .0825, z), (.165 * s, y + .0825, z), (-.165 * s, y + .0825, z)], [(0, 0, s)] * 4, [(0, 1, 2), (0, 2, 3)], [(0, 1), (1, 1), (1, 0), (0, 0)]))
front = lambda m: m.v[:, 2] < -1.0
SPEC = dict(name='Shiden RS', kind='drift', text='Light, rear-wheel drive and eager. Your first car, and maybe your last.', cost=0, order=1, snd=dict(cyl=4, pipe=[84, 129], rough=.45), rings=RINGS, cabin=CABIN, ax=AX, wy=WY, arch=(.352, .358), flare=(.012, .016), hip=(.020, .038), tub=[(-.05, -.70), (.70, -.52), (.70, 1.30), (-.05, 1.48)],
 open=[dict(on='front', p=[(-.1, .375), (.44, .365), (.50, .290), (.45, .205), (-.1, .205)], r=.03, deep=.10, back='mesh'), dict(on='front', p=[(.565, .360), (.72, .385), (.745, .27), (.575, .215)], r=.03, deep=.07, back='mesh'), dict(on='front', p=[(-.1, .500), (.38, .510), (.41, .480), (-.1, .470)], r=.012, deep=.05, back='mesh'),
  dict(on='front', p=[(.470, .592), (.64, .626), (.80, .640), (.80, .572), (.64, .530), (.485, .524)], r=.018, deep=.075, wall='lampin', back='lampin', glass='lampglass', fill=lamps, zlim=-1.62), dict(on='rear', p=[(.205, .782), (.66, .792), (.725, .772), (.735, .72), (.70, .664), (.205, .656)], r=.022, deep=.06, wall='lampin', back='lampin', glass='tailglass', fill=tails, zlim=1.7),
  dict(on='rear', p=[(-.1, .292), (.36, .292), (.50, .262), (.56, .15), (-.1, .13)], r=.02, deep=.09, back='mesh'), dict(on='rear', p=[(-.1, .610), (.215, .610), (.235, .585), (.215, .410), (-.1, .410)], r=.02, deep=.030, back='trim')],
 lines=[dict(on='side', p=[(-.745, .800), (-.72, .30), (-.60, .235), (.42, .235), (.52, .30), (.60, .52), (.555, .86), (.555, 1.2), (-.745, 1.2)], r=.07, where=lambda m: m.v[:, 0] > .55), dict(on='top', p=[(-.2, -1.98), (.52, -1.93), (.70, -1.72), (.735, -.80), (-.2, -.86)], r=.10, where=lambda m: m.v[:, 1] > .60), dict(on='top', p=[(-.2, 1.60), (.62, 1.54), (.72, 1.60), (.735, 1.95), (-.2, 1.985)], r=.05, where=lambda m: m.v[:, 1] > .80), dict(on='rear', p=[(.735, .90), (.735, .675), (-.2, .675)], open=True, where=lambda m: m.v[:, 2] > 1.95), dict(on='side', p=[(-1.72, .640), (-1.50, .665)], open=True, where=lambda m: (m.v[:, 0] > .5) & (m.v[:, 2] > -1.80)), dict(on='side', p=[(1.62, .655), (1.88, .640), (2.3, .640)], open=True, where=lambda m: (m.v[:, 0] > .5)), dict(on='side', p=[(1.02, .80), (1.15, .80), (1.15, .70), (1.02, .70)], r=.04, w=.0014, deep=.004, where=lambda m: m.v[:, 0] > .5)],
 split=[dict(mat='trim', f=lambda m: np.where((np.abs(m.v[:, 2]) < 2.6) & (m.v[:, 1] < .60), .186 + .004 * np.sin(m.v[:, 2]) - m.v[:, 1], -1))],
 win=[(-.52, .836), (-.12, 1.080), (.14, 1.150), (.50, 1.160), (.80, 1.124), (1.10, .985), (1.04, .878), (.60, .860)], bpillar=(.545, .020, .10), ws=dict(y0=.808, y1=1.170, x0=.668, x1=.486, zc=.35, dir=1, bow=.16), rw=dict(y0=.888, y1=1.160, x0=.570, x1=.464, zc=.62, dir=-1, bow=-.1),
 wheel=dict(f=dict(R=.315, rim=.232, w=.235, spokes=5, split=.030, sw=(.046, .036, .030, .040), face=.80, dish=.026, disc=.162), r=dict(R=.320, rim=.236, w=.265, spokes=5, split=.030, sw=(.046, .036, .030, .040), face=.68, dish=.044, lip=.0, disc=.156)),
 **{'in': dict(floor=.135, seat=.22, dash=-.62, back=1.30, dtop=.80, w=.68, drv=.36, rear=.86, mirror=1.105)}, extra=[extra], track=(.735, .742))
