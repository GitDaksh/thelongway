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
import { Hud, el } from './ui/hud.js';
import { Sound } from './audio/engine.js';
import { Driver } from './game/ai.js';
const Q = new URLSearchParams(location.search), num = (k, d) => Q.has(k) ? +Q.get(k) : d;
const canvas = document.getElementById('gl');
export const GROUND = ['grass', 'forest', 'rock_a', 'rock_b', 'gravel', 'dirt', 'snow', 'sand', 'salt', 'litter', 'concrete', 'rock_c', 'plain', 'metal', 'wood', 'stonewall'];
async function boot() {
  const ui = document.getElementById('ui'), load = el('div', 'load', '<h1>The Long Way</h1><p>Created by Daksh</p><i></i>'); if (!Q.has('test')) ui.append(load); const prog = f => load.querySelector('i').style.setProperty('--p', f);
  const t0 = performance.now(), log = (...a) => { if (Q.has('test')) console.log(((performance.now() - t0) / 1000).toFixed(1) + 's', ...a); };
  if (!await initGPU(canvas)) { document.getElementById('ui').textContent = 'WebGPU is not available'; window.done = 1; return; }
  const R = new Renderer(canvas), world = new World(); window.game = { R, world, G }; log('gpu', G.info && G.info.architecture);
  const wk = new Worker('worker.js', { type: 'module' }); let gotH; const Hp = new Promise(r => gotH = r), rdy = {}; rdy.p = new Promise(r => rdy.r = r); let st = null; wk.onmessage = e => { const m = e.data; if (m.H) gotH(m.H); else if (m.ready) rdy.r(); else st && st.message(m); }; wk.onerror = e => console.error('Worker: ' + e.message); wk.postMessage({ init: 1, base: 'data/' });
  const size = G.soft ? 512 : 1024, u = 'data/tex/', arrays = {}; const tl = Promise.all([loadArray('ground colour', GROUND.map(n => u + n + '_c.avif'), size, true).then(t => arrays.ga = t), loadArray('ground detail', GROUND.map(n => u + n + '_n.avif'), size, false).then(t => arrays.gn = t), loadArray('road colour', ['road_a', 'road_b', 'road_c'].map(n => u + n + '_c.avif'), size * 2, true).then(t => arrays.ra = t), loadArray('road detail', ['road_a', 'road_b', 'road_c'].map(n => u + n + '_n.avif'), size * 2, false).then(t => arrays.rn = t), loadTex('petals', u + 'petals_c.avif', true).then(t => arrays.pe = t)]);
  prog(.1); await world.load(await Hp); prog(.35); log('world', world.roads.length); await tl; prog(.6); log('textures', (G.mem / 1e6 | 0) + ' MB'); const ter = R.terrain = new Terrain(world); await ter.load(R, arrays); st = new Statics(R, wk, arrays); const trees = new Trees(); await trees.load(R, 'data/'); R.things.push(st, trees); game.st = st; game.trees = trees; await rdy.p; await R.noiseMips(); await pipelinesReady(); G.queue.submit([ter.bakeNormals().finish()]); { const { mipmaps } = await import('./gfx/textures.js'); const e = G.device.createCommandEncoder(), j = mipmaps(e, ter.nt, [0], 11, 'rgb10a2unorm'); await pipelinesReady(); j(); G.queue.submit([e.finish()]); } R.bind(); prog(.8); log('pipelines', G.pipelines);
  const cars = R.cars = new Cars(R, 'data/'); const grass = new Grass(R, st, trees), fx = new Fx(R), mir = new Mirror(R, trees, st); R.things.push(mir, cars, grass, fx); [[st, 'statics'], [trees, 'trees'], [mir, 'mirror'], [cars, 'cars'], [grass, 'grass'], [fx, 'fx']].forEach(([t, n]) => t.nm = n); await pipelinesReady(); cars.bind(R); fx.bind(R);
  const g = new Game({ R, world, sky: null, trees, st_: st, fx }); game.g = g; await g.car(Q.get('car') || 'coupe'); const sky = g.sky = new Sky24(); sky.set({ hour: num('t', 6.4), season: Q.get('s') || 'spring', weather: Q.get('w') || 'clear', now: 1 });
  const rd = Q.get('road') || 'Kumanami Pass', dir = num('dir', 1); g.place(rd, num('at', 6500), dir, num('v', 0));
  const settle = async p => { while (st.stream(p, [0, 0, 0], 50) > 0) await new Promise(r => setTimeout(r, 20)); trees.set(st.cells.values()); };
  const frame = (dt, e) => { const s = g.update(dt); cars.set(g.cars()); mir.eye = [s.p[0], s.p[1] + .35, s.p[2]]; e = e || sky.step(dt, R.cam.pos, g.reg); g.effects(dt, e); R.draw(e, dt); return s; };
  if (Q.has('test')) {
    sky.speed = 0; const sec = num('sec', 0), n = num('n', 6); await settle(g.sim.p); g.robot = Q.has('park') ? { drive: () => ({ steer: num('st', 0), thr: 0, brk: 0, hb: 1 }) } : new Driver(world, g.road, dir, { skill: num('skill', .8) }); if (Q.has('slide')) { const d = g.robot; g.robot = { drive: (s, dt) => { const c = d.drive(s, dt); if (g.t > sec - 1.1) { c.steer = num('slide', 1); c.thr = 1; c.hb = g.t > sec - .95 && g.t < sec - .55 ? 1 : 0; } return c; } }; } g.cam.mode = num('cam', 0); while (g.t < sec) g.update(1 / 60); if (sec) await settle(g.sim.p); log('car at', g.sim.p.map(x => x | 0).join(), (g.sim.speed * 3.6 | 0) + ' km/h', 'slide', (g.sim.beta * 57 | 0), 'cells', st.cells.size, 'trees', trees.n);
    if (Q.has('p')) { const p = Q.get('p').split(',').map(Number), yaw = num('yaw', 0) * DEG, pit = num('pit', -4) * DEG; const up = g.update.bind(g); g.update = dt => { const s = up(dt); R.setCamera({ pos: Q.has('rel') ? V.add(s.p, [p[0], p[1], p[2]]) : p, fwd: Q.has('rel') ? V.norm(V.sub([0, num('ly', .2), 0], p)) : [Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)], fov: num('fov', 55) * DEG }); return s; }; }
    for (let i = 0; i < n; i++) { frame(1 / 60); await G.queue.onSubmittedWorkDone(); if (i < 1) log('first frame'); } const c = await R.shot(), b = await c.convertToBlob({ type: 'image/jpeg', quality: .92 }), f = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < f.length; i += 32768) s += String.fromCharCode(...f.subarray(i, i + 32768)); window.shot = btoa(s); log('done', G.errors.length, 'errors', (G.mem / 1e6 | 0) + ' MB'); window.done = 1; return;
  }
  prog(.95); await settle(g.sim.p);
  const hud = g.hud = new Hud(ui, world), snd = g.snd = new Sound(); snd.engine({ cyl: 4, pipe: [84, 129], rough: .45 }); g.onHit = h => snd.hit(h.v, h.kind); const wake = () => snd.start(); addEventListener('keydown', wake); addEventListener('pointerdown', wake); load.style.opacity = 0; setTimeout(() => load.remove(), 700); canvas.focus(); hud.hint(['W', 'A', 'S', 'D'], 'Drive. Space is the handbrake');
  const info = Q.has('fps') ? el('div', 'fps') : null; if (info) ui.append(info); let last = performance.now(), ft = [], it = 0; const stats = window.stats = { ft: [], hitch: 0, cpu: 0 }; if (Q.has('auto')) g.robot = new Driver(world, g.road, dir, { skill: num('skill', .9) });
  // measures the real cost of each part: draws many frames without waiting for the screen, with one part left out at a time
  window.bench = async (list, n = 24, o = {}) => { window.hold = 1; const out = {}, q0 = { ...R.q }; Object.assign(R.q, o.q || {}); R.resize(); const k0 = g.sim.save(), cap = R.capture = G.device.createTexture({ size: [R.W, R.H], format: G.format, usage: 16 | 1 }); for (const c of list) { R.off = new Set(c.split(',').filter(Boolean)); g.sim.load(k0); g.robot && (g.robot.s = null); g.keep(); g.keep(); for (let i = 0; i < 6; i++) frame(1 / 120); await G.queue.onSubmittedWorkDone(); const a = performance.now(); for (let i = 0; i < n; i++) frame(1 / 120); await G.queue.onSubmittedWorkDone(); out[c || 'all'] = +((performance.now() - a) / n).toFixed(2); } R.off = new Set(); R.capture = null; cap.destroy(); Object.assign(R.q, q0); R.resize(); window.hold = 0; return window.benchOut = out; };
  const loop = now => { requestAnimationFrame(loop); if (window.hold) { last = now; return; } const raw = now - last, dt = Math.min(.1, raw / 1000); last = now; const c0 = performance.now(); st.stream(g.sim.p, g.sim.v); if (st.dirty) { st.dirty = false; st.dirtyTopo = true; trees.set(st.cells.values()); } frame(dt); hud.update(dt, g); hud.place(g.near ? g.near : g.road.name, ''); snd.update(dt, g.sim, { inside: g.cam.mode === 3, wet: sky.wet, rain: sky.w.rain, tunnel: g.sim.wh[0].surf && g.sim.wh[0].surf.kind === 1 }); if (g.sim.speed > 12) hud.hint(null); const cpu = performance.now() - c0; stats.ft.push(raw); if (stats.ft.length > 3600) stats.ft.shift(); stats.cpu = stats.cpu * .95 + cpu * .05; if (raw > 50) stats.hitch++; if (info && now - it > 400) { it = now; const f = stats.ft.slice(-90), a = f.reduce((x, y) => x + y, 0) / f.length; info.textContent = `${(1000 / a).toFixed(0)} fps  worst ${Math.max(...f).toFixed(0)} ms  cpu ${stats.cpu.toFixed(1)} ms\n${R.w}x${R.h} -> ${R.W}x${R.H}  gpu mem ${(G.mem / 1e6 | 0)} MB\ngpu ${(R.T.total || 0).toFixed(1)} ms\n` + Object.entries(R.T.ms).sort((x, y) => y[1] - x[1]).map(([k, v]) => k.padEnd(9) + v.toFixed(2)).join('\n'); } }; requestAnimationFrame(loop);
}
boot().catch(e => { console.error(e.stack || e); window.done = 1; });
