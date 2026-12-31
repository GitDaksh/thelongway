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
import { Driver } from './game/ai.js';
const Q = new URLSearchParams(location.search), num = (k, d) => Q.has(k) ? +Q.get(k) : d;
const canvas = document.getElementById('gl');
export const GROUND = ['grass', 'forest', 'rock_a', 'rock_b', 'gravel', 'dirt', 'snow', 'sand', 'salt', 'litter', 'concrete', 'rock_c', 'plain', 'metal', 'wood', 'stonewall'];
async function boot() {
  const t0 = performance.now(), log = (...a) => { if (Q.has('test')) console.log(((performance.now() - t0) / 1000).toFixed(1) + 's', ...a); };
  if (!await initGPU(canvas)) { document.getElementById('ui').textContent = 'WebGPU is not available'; window.done = 1; return; }
  const R = new Renderer(canvas), world = new World(); window.game = { R, world, G }; log('gpu', G.info && G.info.architecture);
  const wk = new Worker('worker.js', { type: 'module' }); let gotH; const Hp = new Promise(r => gotH = r), rdy = {}; rdy.p = new Promise(r => rdy.r = r); let st = null; wk.onmessage = e => { const m = e.data; if (m.H) gotH(m.H); else if (m.ready) rdy.r(); else st && st.message(m); }; wk.onerror = e => console.error('Worker: ' + e.message); wk.postMessage({ init: 1, base: 'data/' });
  const size = G.soft ? 512 : 1024, u = 'data/tex/', arrays = {}; const tl = Promise.all([loadArray('ground colour', GROUND.map(n => u + n + '_c.avif'), size, true).then(t => arrays.ga = t), loadArray('ground detail', GROUND.map(n => u + n + '_n.avif'), size, false).then(t => arrays.gn = t), loadArray('road colour', ['road_a', 'road_b', 'road_c'].map(n => u + n + '_c.avif'), size * 2, true).then(t => arrays.ra = t), loadArray('road detail', ['road_a', 'road_b', 'road_c'].map(n => u + n + '_n.avif'), size * 2, false).then(t => arrays.rn = t), loadTex('petals', u + 'petals_c.avif', true).then(t => arrays.pe = t)]);
  await world.load(await Hp); log('world', world.roads.length); await tl; log('textures', (G.mem / 1e6 | 0) + ' MB'); const ter = R.terrain = new Terrain(world); await ter.load(R, arrays); st = new Statics(R, wk, arrays); const trees = new Trees(); await trees.load(R, 'data/'); R.things.push(st, trees); game.st = st; game.trees = trees; await rdy.p; await R.noiseMips(); await pipelinesReady(); G.queue.submit([ter.bakeNormals().finish()]); { const { mipmaps } = await import('./gfx/textures.js'); const e = G.device.createCommandEncoder(), j = mipmaps(e, ter.nt, [0], 11, 'rgb10a2unorm'); await pipelinesReady(); j(); G.queue.submit([e.finish()]); } R.bind(); log('pipelines', G.pipelines);
  const cars = R.cars = new Cars(R, 'data/'); R.things.push(cars); await pipelinesReady(); cars.bind(R);
  const g = new Game({ R, world, sky: null, trees, st_: st }); game.g = g; await g.car(Q.get('car') || 'coupe'); const sky = g.sky = new Sky24(); sky.set({ hour: num('t', 6.4), season: Q.get('s') || 'spring', weather: Q.get('w') || 'clear', now: 1 });
  const rd = Q.get('road') || 'Kumanami Pass', dir = num('dir', 1); g.place(rd, num('at', 6500), dir, num('v', 0));
  const settle = async p => { while (st.stream(p, [0, 0, 0], 50) > 0) await new Promise(r => setTimeout(r, 20)); trees.set(st.cells.values()); };
  const frame = (dt, e) => { const s = g.update(dt); cars.set(g.cars()); e = e || sky.step(dt, R.cam.pos, g.reg); R.draw(e, dt); return s; };
  if (Q.has('test')) {
    sky.speed = 0; const sec = num('sec', 0), n = num('n', 6); await settle(g.sim.p); g.robot = Q.has('park') ? { drive: () => ({ steer: num('st', 0), thr: 0, brk: 0, hb: 1 }) } : new Driver(world, g.road, dir, { skill: num('skill', .8) }); if (Q.has('slide')) { const d = g.robot; g.robot = { drive: (s, dt) => { const c = d.drive(s, dt); if (g.t > sec - 1.1) { c.steer = num('slide', 1); c.thr = 1; c.hb = g.t > sec - .95 && g.t < sec - .55 ? 1 : 0; } return c; } }; } g.cam.mode = num('cam', 0); while (g.t < sec) g.update(1 / 60); if (sec) await settle(g.sim.p); log('car at', g.sim.p.map(x => x | 0).join(), (g.sim.speed * 3.6 | 0) + ' km/h', 'slide', (g.sim.beta * 57 | 0), 'cells', st.cells.size, 'trees', trees.n);
    if (Q.has('p')) { const p = Q.get('p').split(',').map(Number), yaw = num('yaw', 0) * DEG, pit = num('pit', -4) * DEG; const up = g.update.bind(g); g.update = dt => { const s = up(dt); R.setCamera({ pos: Q.has('rel') ? V.add(s.p, [p[0], p[1], p[2]]) : p, fwd: Q.has('rel') ? V.norm(V.sub([0, num('ly', .2), 0], p)) : [Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)], fov: num('fov', 55) * DEG }); return s; }; }
    for (let i = 0; i < n; i++) { frame(1 / 60); await G.queue.onSubmittedWorkDone(); if (i < 1) log('first frame'); } const c = await R.shot(), b = await c.convertToBlob({ type: 'image/jpeg', quality: .92 }), f = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < f.length; i += 32768) s += String.fromCharCode(...f.subarray(i, i + 32768)); window.shot = btoa(s); log('done', G.errors.length, 'errors', (G.mem / 1e6 | 0) + ' MB'); window.done = 1; return;
  }
  await settle(g.sim.p);
  let last = performance.now(); const loop = now => { requestAnimationFrame(loop); const dt = Math.min(.1, (now - last) / 1000); last = now; st.stream(g.sim.p, g.sim.v); if (st.dirty) { st.dirty = false; trees.set(st.cells.values()); } frame(dt); }; requestAnimationFrame(loop);
}
boot().catch(e => { console.error(e.stack || e); window.done = 1; });
