// Every data file is asked for with a fingerprint of its content, so a browser can never mix an old map with new code.
const V = typeof __DV__ === 'undefined' ? {} : __DV__, f0 = self.fetch.bind(self);
self.fetch = (u, o) => { if (typeof u === 'string' && u.startsWith('data/')) { const h = V[u.slice(5)]; if (h) u += '?' + h; } return more(u, o); };
// a download that breaks off is tried four times more, a little later each time, before the game gives up
const more = async (u, o) => { for (let i = 0; ; i++) { try { const r = await f0(u, o); if (r.ok || r.status < 500 && r.status !== 429 || i > 3) return r; } catch (e) { if (i > 3) throw e; } await new Promise(r => setTimeout(r, 400 * 2 ** i)); } };
