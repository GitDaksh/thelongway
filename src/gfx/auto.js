// Keeps the frame rate steady: watches how long the graphics card needs and draws slightly fewer or more pixels. The finished picture keeps its size, so nothing jumps.
// [finished picture, drawn picture]: the first number is a share of the screen's pixels, the second a share of the finished picture. The first two steps are the reserve for a hot laptop.
const BIG = [[.56, .46], [.66, .45], [.8, .42], [.8, .46], [.8, .5], [.8, .55], [.8, .6], [.8, .66], [.8, .74], [.9, .78], [1, .8], [1, .9], [1, 1]], SMALL = [[.7, .6], [.85, .56], [1, .5], [1, .55], [1, .6], [1, .66], [1, .72], [1, .8], [1, .88], [1, 1]];
export class Auto {
  constructor(R, Q) { this.R = R; this.on = !Q.has('scale') && !Q.has('fix'); this.t = 0; this.slow = 0; this.fast = 0; this.avg = 16; const big = R.canvas.clientWidth * (window.devicePixelRatio || 1) > 2000; this.S = big ? BIG : SMALL; R.q.out = Q.has('out') ? +Q.get('out') : big ? .8 : 1; if (this.on) { let k = 4; try { k = +(localStorage.getItem('tlw-res2') ?? 4); } catch (e) { } this.k = Math.max(0, Math.min(this.S.length - 1, Number.isFinite(k) ? k | 0 : 4)); this.use(); } this.max = this.S.length - 1; }
  // the reserve steps also thin out far leaves and grass a little and refresh distant shadows less often
  use() { const [o, k] = this.S[this.k], q = this.R.q, l = this.k < 2 ? 2 - this.k : 0; q.out = o; q.scale = k; q.trees = [1, .82, .66][l]; q.grass = [1, .8, .6][l]; [[1, 2, 3, 8], [1, 3, 4, 12], [1, 3, 6, 16]][l].forEach((n, i) => { if (this.R.cas && this.R.cas[i]) this.R.cas[i].every = n; }); }
  // title and garage: the car is the star and 30 pictures a second are plenty, so draw about three times as many pixels
  show(on) { if (!this.on || on === !!this.sh) return; this.sh = on; const q = this.R.q; if (on) { q.out = this.S === BIG ? 1 : 1; q.scale = this.S === BIG ? .56 : .9; q.trees = q.grass = 1; } else this.use(); this.slow = this.fast = 0; this.wait = 1500; this.g = undefined; }
  step(raw) {
    if (!this.on) return; const R = this.R; this.t += raw; this.avg += (Math.min(raw, 60) - this.avg) * .04; const g = R.T.on ? R.T.last : 0; if (this.seen !== R.T.seq) { this.seen = R.T.seq; this.g = this.g === undefined ? g : this.g * .8 + g * .2; } if (this.t < 2500 || this.wait > 0 && (this.wait -= raw) > 0) return;
    const load = R.T.on && this.g ? this.g : this.avg > 17.6 ? 17 : 11, tgt = this.target || 13.8; // milliseconds of graphics work per frame
    if (load > tgt + 1) this.slow += raw; else this.slow = Math.max(0, this.slow - raw * 2); if (load < tgt - 3.2) this.fast += raw; else this.fast = 0; if (this.slow > 500 && this.k > 0) this.set(this.k - (load > tgt + 6 && this.k > 1 ? 2 : 1), 900); else if (this.fast > 5000 && this.k < this.max) this.set(this.k + 1, 2500);
  }
  set(k, wait) { this.k = k; this.use(); this.slow = this.fast = 0; this.wait = wait; this.g = undefined; try { localStorage.setItem('tlw-res2', k); } catch (e) { } }
}
