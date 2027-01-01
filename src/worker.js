import './core/net.js';
import { World, loadHeights } from './world/data.js';
import { Builder } from './world/cells.js';
import { Towns } from './world/towns.js';
import { Mesh } from './world/mesh.js';
// Background builder: reads the map once, then turns requests for squares of land into ready-to-draw geometry.
let B = null; const wait = [];
const mapOf = async (u, n) => { const b = await createImageBitmap(await (await fetch(u)).blob(), { resizeWidth: n, resizeHeight: n, colorSpaceConversion: 'none' }), c = new OffscreenCanvas(n, n), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(b, 0, 0); return { n, d: x.getImageData(0, 0, n, n).data }; };
const run = ({ id, cx, cz }) => { let c; try { c = B.build(cx, cz); } catch (e) { postMessage({ id, err: String(e.stack || e) }); return; } const tr = [c.trees.buffer, c.lamps.buffer, c.solids.buffer]; for (const k of ['road', 'side', 'prop', 'bld']) tr.push(c[k].v, c[k].i.buffer); postMessage({ id, c }, tr); };
onmessage = async e => {
  const m = e.data; if (m.init) { try { const H = await loadHeights(m.base); const copy = H.slice(); postMessage({ H: copy }, [copy.buffer]); const w = new World(m.base); await w.load(H); const [a, b] = await Promise.all([mapOf(m.base + 'ground1.avif', 1024), mapOf(m.base + 'ground2.avif', 512)]); B = new Builder(w, { a, b }); B.towns = new Towns(w); const far = B.towns.far(), far2 = B.farMarks(Mesh); postMessage({ ready: 1, far, far2, houses: B.towns.list.length }, [far.v, far.i.buffer, far2.v, far2.i.buffer]); wait.splice(0).forEach(run); } catch (e) { postMessage({ fail: String(e.message || e) }); } return; }
  if (!B) wait.push(m); else run(m);
};
