import './core/net.js';
import { G, initGPU, pipelinesReady } from './core/gpu.js';
import { V, DEG, M } from './core/math.js';
import { Renderer } from './gfx/renderer.js';
import { World } from './world/data.js';
import { Terrain } from './gfx/terrain.js';
import { loadArray } from './gfx/textures.js';
import { Sky24 } from './world/weather.js';
import { Statics } from './gfx/statics.js';
import { Trees } from './gfx/veg.js';
import { loadTex } from './gfx/textures.js';
import { Cars } from './gfx/cars.js';
import { Game } from './game/game.js';
import { Grass } from './gfx/grass.js';
import { Fx } from './gfx/fx.js';
import { Mirror } from './gfx/mirror.js';
import { Water } from './gfx/water.js';
import { drawSheet } from './world/signs.js';
import { Auto } from './gfx/auto.js';
import { el } from './ui/hud.js';
import { App } from './app.js';
import { Save } from './game/save.js';
import { Driver } from './game/ai.js';
const Q = new URLSearchParams(location.search), num = (k, d) => Q.has(k) ? +Q.get(k) : d;
const canvas = document.getElementById('gl');
export const GROUND = ['grass', 'forest', 'rock_a', 'rock_b', 'gravel', 'dirt', 'snow', 'sand', 'salt', 'litter', 'concrete', 'rock_c', 'plain', 'metal', 'wood', 'stonewall'];
async function boot() {
  const ui = document.getElementById('ui'), load = el('div', 'load', '<h1>The Long Way</h1><p>Created by Daksh</p><i></i>'); if (!Q.has('test')) ui.append(load); const prog = f => load.querySelector('i').style.setProperty('--p', f);
  const t0 = performance.now(), log = (...a) => { if (Q.has('test')) console.log(((performance.now() - t0) / 1000).toFixed(1) + 's', ...a); };
  if (!await initGPU(canvas)) { document.getElementById('ui').textContent = 'WebGPU is not available'; window.done = 1; return; }
  const R = new Renderer(canvas), world = new World(); window.game = { R, world, G }; log('gpu', G.info && G.info.architecture);
  const wk = new Worker('worker.js', { type: 'module' }); let gotH; const Hp = new Promise(r => gotH = r), rdy = {}; rdy.p = new Promise(r => rdy.r = r); let st = null; wk.onmessage = e => { const m = e.data; if (m.H) gotH(m.H); else if (m.ready) { rdy.far = m.far; rdy.r(); } else st && st.message(m); }; wk.onerror = e => console.error('Worker: ' + e.message); wk.postMessage({ init: 1, base: 'data/' });
  const size = G.soft ? 512 : 1024, u = 'data/tex/', arrays = {}; const tl = Promise.all([loadArray('ground colour', GROUND.map(n => u + n + '_c.avif'), size, true).then(t => arrays.ga = t), loadArray('ground detail', GROUND.map(n => u + n + '_n.avif'), size, false).then(t => arrays.gn = t), loadArray('road colour', ['road_a', 'road_b', 'road_c'].map(n => u + n + '_c.avif'), size * 2, true).then(t => arrays.ra = t), loadArray('road detail', ['road_a', 'road_b', 'road_c'].map(n => u + n + '_n.avif'), size * 2, false).then(t => arrays.rn = t), loadTex('petals', u + 'petals_c.avif', true).then(t => arrays.pe = t)]);
  prog(.1); await world.load(await Hp); prog(.35); log('world', world.roads.length); await Promise.all(['600 40px "Barlow Condensed"', 'italic 700 40px "Barlow Condensed"'].map(f => document.fonts.load(f).catch(() => 0))); arrays.sg = await loadArray('signs', drawSheet(world), G.soft ? 1024 : 2048, true); await tl; prog(.6); log('textures', (G.mem / 1e6 | 0) + ' MB'); const ter = R.terrain = new Terrain(world); await ter.load(R, arrays); st = new Statics(R, wk, arrays); const trees = new Trees(); await trees.load(R, 'data/'); R.things.push(st, trees); game.st = st; game.trees = trees; await rdy.p; st.setFar(rdy.far, rdy.far2); rdy.far = null; await R.noiseMips(); await pipelinesReady(); G.queue.submit([ter.bakeNormals().finish()]); { const { mipmaps } = await import('./gfx/textures.js'); const e = G.device.createCommandEncoder(), j = mipmaps(e, ter.nt, [0], 11, 'rgb10a2unorm'); await pipelinesReady(); j(); G.queue.submit([e.finish()]); } R.bind(); prog(.8); log('pipelines', G.pipelines);
  const cars = R.cars = new Cars(R, 'data/'); const grass = new Grass(R, st, trees), fx = new Fx(R), mir = new Mirror(R, trees, st), water = new Water(R, world); game.mir = mir; R.things.push(mir, water, cars, grass, fx); [[st, 'statics'], [trees, 'trees'], [mir, 'mirror'], [cars, 'cars'], [grass, 'grass'], [fx, 'fx'], [water, 'water']].forEach(([t, n]) => t.nm = n); await pipelinesReady(); await water.job; cars.bind(R); fx.bind(R); water.bind(R);
  const save = new Save(), test = Q.has('test') || Q.has('auto'); if (test) save.practice(); const P = save.p; const g = new Game({ R, world, sky: null, trees, st_: st, fx, save }); game.g = g; g.mir = mir; await g.car(Q.get('car') || (test ? 'coupe' : P.car)); const sky = g.sky = new Sky24(); test ? sky.set({ hour: num('t', 6.4), season: Q.get('s') || 'spring', weather: Q.get('w') || 'clear', now: 1 }) : sky.set({ hour: P.sky.hour, season: P.sky.season, weather: P.sky.weather, now: 1 });
  const rd = Q.get('road') || 'Kumanami Pass', dir = num('dir', 1); if (!test && P.pos) { g.sim.reset([P.pos[0], P.pos[1] - g.sim.d.com, P.pos[2]], P.pos[3], 0); g.keep(); g.keep(); g.road = world.roads[0]; g.rescue(); } else g.place(rd, num('at', 5560), dir, num('v', 0)); if (!test) g.dress();
  // build the land around a point before showing it; gives up waiting after a while so nothing can hang
  const settle = async (p, max = 15000) => { const t = performance.now(); while (st.stream(p, [0, 0, 0], 50) > 0 && performance.now() - t < max) await new Promise(r => setTimeout(r, 16)); trees.set(st.cells.values()); st.dirty = false; st.dirtyTopo = true; };
  const frame = (dt, e) => { const s = g.update(dt); cars.set(g.cars()); mir.eye = [s.p[0], s.p[1] + .35, s.p[2]]; e = e || sky.step(dt, R.cam.pos, g.reg); g.effects(dt, e); R.grade.key = .165 - .085 * e.night; R.draw(e, dt); return s; };
  if (Q.has('test')) {
    sky.speed = 0; const sec = num('sec', 0), n = num('n', 6); await settle(g.sim.p); g.robot = Q.has('park') ? { drive: () => ({ steer: num('st', 0), thr: 0, brk: 0, hb: 1 }) } : new Driver(world, g.road, dir, { skill: num('skill', .8) }); if (Q.has('slide')) { const d = g.robot; g.robot = { drive: (s, dt) => { const c = d.drive(s, dt); if (g.t > sec - 1.1) { c.steer = num('slide', 1); c.thr = 1; c.hb = g.t > sec - .95 && g.t < sec - .55 ? 1 : 0; } return c; } }; } g.cam.mode = num('cam', 0); while (g.t < sec) g.update(1 / 60); if (sec) await settle(g.sim.p); log('car at', g.sim.p.map(x => x | 0).join(), (g.sim.speed * 3.6 | 0) + ' km/h', 'slide', (g.sim.beta * 57 | 0), 'cells', st.cells.size, 'trees', trees.n);
    if (Q.has('p')) { const p = Q.get('p').split(',').map(Number), yaw = num('yaw', 0) * DEG, pit = num('pit', -4) * DEG; const up = g.update.bind(g); g.update = dt => { const s = up(dt); R.setCamera({ pos: Q.has('rel') ? V.add(s.p, [p[0], p[1], p[2]]) : p, fwd: Q.has('rel') ? V.norm(V.sub([0, num('ly', .2), 0], p)) : [Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)], fov: num('fov', 55) * DEG }); return s; }; }
    for (let i = 0; i < n; i++) { frame(1 / 60); await G.queue.onSubmittedWorkDone(); if (i < 1) log('first frame'); } const c = await R.shot(), b = await c.convertToBlob({ type: 'image/jpeg', quality: .92 }), f = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < f.length; i += 32768) s += String.fromCharCode(...f.subarray(i, i + 32768)); window.shot = btoa(s); log('done', G.errors.length, 'errors', (G.mem / 1e6 | 0) + ' MB'); window.done = 1; return;
  }
  prog(.95); await settle(g.sim.p);
  const app = game.app = g.app = new App({ g, R, world, sky, st, trees, canvas, settle, frame, save, ui, Q, meta: await cars.meta(), auto: Q.has('auto') }); await pipelinesReady(); app.skyAuto(); app.apply(); if (Q.has('auto')) { g.robot = new Driver(world, g.road, dir, { skill: num('skill', .9) }); g.quiet = 1; } else { app.menu.open('title'); } load.style.opacity = 0; setTimeout(() => load.remove(), 700);
  const auto = R.auto = new Auto(R, Q); app.apply(); let last = performance.now(), it = 0, odd = 0; const stats = window.stats = { ft: [], hitch: 0, cpu: 0, worst: 0 };
  // for tests: jump anywhere, set the hour and weather, let the robot drive or look around freely
  window.tp = async (rd, at, o = {}) => { window.hold = 1; g.freeCam = null; g.place(rd, at, o.dir || 1, o.v || 0); if (o.t !== undefined || o.w || o.s) sky.set({ ...(o.t !== undefined ? { hour: o.t } : {}), ...(o.w ? { weather: o.w } : {}), ...(o.s ? { season: o.s } : {}), now: 1 }); await settle(g.sim.p); g.robot = o.park ? { drive: () => ({ steer: 0, thr: 0, brk: 0, hb: 1 }) } : new Driver(world, g.road, o.dir || 1, { skill: o.skill || .9 }); if (o.cam !== undefined) g.cam.mode = o.cam; if (o.look) { const c = g.sim.p, l = o.look; g.freeCam = { pos: V.add(c, l.slice(0, 3)), fwd: V.norm(V.sub([l[3] || 0, l[4] || 0, l[5] || 0], l.slice(0, 3))), fov: (o.fov || 55) * DEG, up: [0, 1, 0], near: .1 }; } R.reset = true; window.hold = 0; return g.sim.p.map(x => x | 0); };
  // measures the real cost of each part: draws many frames without waiting for the screen, with one part left out at a time
  window.bench = async (list, n = 24, o = {}) => { window.hold = 1; const out = {}, q0 = { ...R.q }; Object.assign(R.q, o.q || {}); R.resize(); const k0 = g.sim.save(), cap = R.capture = G.device.createTexture({ size: [R.W, R.H], format: G.format, usage: 16 | 1 }); for (const c of list) { R.off = new Set(c.split(',').filter(Boolean)); g.sim.load(k0); g.robot && (g.robot.s = null); g.keep(); g.keep(); for (let i = 0; i < 6; i++) frame(1 / 120); await G.queue.onSubmittedWorkDone(); const a = performance.now(); for (let i = 0; i < n; i++) frame(1 / 120); await G.queue.onSubmittedWorkDone(); out[c || 'all'] = +((performance.now() - a) / n).toFixed(2); } R.off = new Set(); R.capture = null; cap.destroy(); Object.assign(R.q, q0); R.resize(); window.hold = 0; return window.benchOut = out; };
  const loop = now => {
    requestAnimationFrame(loop); if (window.hold || app.hold) { last = now; return; } const raw = now - last; last = now; const still = g.lock && !g.title && !g.garage && !app.photo.active; if (still && (odd ^= 1)) return; const c0 = performance.now(), dt = Math.min(.1, raw / 1000), ph = app.photo.active; app.step(g.lock ? 0 : dt, dt); if (ph) app.photo.step(dt);
    st.stream(g.sim.p, g.sim.v); if (st.dirty) { st.dirty = false; st.dirtyTopo = true; trees.set(st.cells.values()); } if (!ph && !still) auto.step(raw); frame(g.lock && !g.title && !g.garage ? 0 : dt); app.late(g.lock ? 0 : dt, dt);
    const cpu = performance.now() - c0; if (!still) { stats.ft.push(raw); if (stats.ft.length > 3600) stats.ft.shift(); if (raw > 50) stats.hitch++; } stats.cpu = stats.cpu * .95 + cpu * .05; if (cpu > stats.worst) stats.worst = cpu; if (app.info && now - it > 400) { it = now; const f = stats.ft.slice(-90), a = f.reduce((x, y) => x + y, 0) / Math.max(1, f.length); app.info.textContent = `${(1000 / a).toFixed(0)} fps  worst ${Math.max(...f).toFixed(0)} ms  cpu ${stats.cpu.toFixed(1)} ms\n${R.w}x${R.h} -> ${R.W}x${R.H}  gpu mem ${(G.mem / 1e6 | 0)} MB\ngpu ${(R.T.total || 0).toFixed(1)} ms` + (Q.has('fps') && Q.get('fps') === '2' ? '\n' + Object.entries(R.T.ms).sort((x, y) => y[1] - x[1]).map(([k, v]) => k.padEnd(9) + v.toFixed(2)).join('\n') : ''); }
  }; requestAnimationFrame(loop);
}
boot().catch(e => { console.error(e.stack || e); window.done = 1; });
