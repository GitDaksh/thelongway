// Keeps the frame rate steady: watches how long the graphics card needs and draws slightly fewer or more pixels. The finished picture keeps its size, so nothing jumps.
const STEPS = [.42, .46, .5, .55, .6, .66, .72, .8, .88, 1];
export class Auto {
  constructor(R, Q) { this.R = R; this.on = !Q.has('scale') && !Q.has('fix'); this.t = 0; this.slow = 0; this.fast = 0; this.avg = 16; const big = R.canvas.clientWidth * (window.devicePixelRatio || 1) > 2000; R.q.out = Q.has('out') ? +Q.get('out') : big ? .8 : 1; if (this.on) { let k = 4; try { k = +(localStorage.getItem('tlw-res') ?? 4); } catch (e) { } this.k = Math.max(0, Math.min(STEPS.length - 1, Number.isFinite(k) ? k : 4)); R.q.scale = STEPS[this.k]; } this.max = STEPS.length - 1; }
  step(raw) {
    if (!this.on) return; const R = this.R; this.t += raw; this.avg += (Math.min(raw, 60) - this.avg) * .04; const g = R.T.on ? R.T.last : 0; if (this.seen !== R.T.seq) { this.seen = R.T.seq; this.g = this.g === undefined ? g : this.g * .8 + g * .2; } if (this.t < 2500 || this.wait > 0 && (this.wait -= raw) > 0) return;
    const load = R.T.on && this.g ? this.g : this.avg > 17.6 ? 17 : 11, tgt = this.target || 13.8; // milliseconds of graphics work per frame
    if (load > tgt + 1) this.slow += raw; else this.slow = Math.max(0, this.slow - raw * 2); if (load < tgt - 3.2) this.fast += raw; else this.fast = 0; if (this.slow > 500 && this.k > 0) this.set(this.k - (load > tgt + 6 && this.k > 1 ? 2 : 1), 900); else if (this.fast > 5000 && this.k < this.max) this.set(this.k + 1, 2500);
  }
  set(k, wait) { this.k = k; this.R.q.scale = STEPS[k]; this.slow = this.fast = 0; this.wait = wait; this.g = undefined; try { localStorage.setItem('tlw-res', k); } catch (e) { } }
}
