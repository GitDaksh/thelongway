// Every data file is asked for with a fingerprint of its content, so a browser can never mix an old map with new code.
const V = typeof __DV__ === 'undefined' ? {} : __DV__, f0 = self.fetch.bind(self);
self.fetch = (u, o) => { if (typeof u === 'string' && u.startsWith('data/')) { const h = V[u.slice(5)]; if (h) u += '?' + h; } return f0(u, o); };
