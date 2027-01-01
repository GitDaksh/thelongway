import { clamp } from '../core/math.js';
// Keyboard and gamepad in one place. held(name) = down now, hit(name) = pressed since last frame.
export const KEYS = { up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], hand: ['Space'], reset: ['KeyR'], cam: ['KeyV'], look: ['KeyB'], cars: ['KeyC'], radio: ['KeyQ'], map: ['KeyM'], photo: ['KeyP'], flash: ['KeyF'], horn: ['KeyH'], lights: ['KeyL'], gearUp: ['KeyE'], gearDown: ['ShiftLeft', 'ShiftRight'], pause: ['Escape'], ok: ['Enter'], hud: ['KeyU'] };
const PAD = { hand: 0, cam: 3, radio: 14, cars: 15, reset: 1, flash: 10, horn: 11, map: 8, pause: 9, ok: 0, gearUp: 5, gearDown: 4, look: 2 };
export class Input {
  constructor() {
    this.k = new Set(); this.h = new Set(); this.any = 0; this.steer = 0; this.pad = null; this.block = false; const nm = {}; for (const [n, l] of Object.entries(KEYS)) for (const c of l) (nm[c] ||= []).push(n); this.nm = nm;
    addEventListener('keydown', e => { if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; this.any = performance.now(); if (e.metaKey || e.ctrlKey || e.altKey) return; if (nm[e.code] || e.code === 'Tab') e.preventDefault(); if (!e.repeat) for (const n of nm[e.code] || []) { this.k.add(n); this.h.add(n); } });
    addEventListener('keyup', e => { for (const n of nm[e.code] || []) this.k.delete(n); }); const clr = () => this.k.clear(); addEventListener('blur', clr); document.addEventListener('visibilitychange', clr);
  }
  held(n) { return this.k.has(n) || !!(this.pb && PAD[n] !== undefined && this.pb[PAD[n]]); }
  hit(n) { const r = this.h.has(n); this.h.delete(n); return r; }
  poll(dt, speed) {
    const gp = [...(navigator.getGamepads ? navigator.getGamepads() : [])].find(g => g && g.connected && g.mapping === 'standard'); let st = 0, th = 0, br = 0, analog = false; if (gp) { const b = gp.buttons.map(x => x.pressed); if (this.mu) this.mu = this.mu.map((m, i) => m && b[i] && !(b[i] = false)); /* still down from the menu */ if (this.pb) for (const [n, i] of Object.entries(PAD)) if (b[i] && !this.pb[i]) this.h.add(n); this.pb = b; const x = gp.axes[0], a = Math.abs(x); if (a > .12) { st = Math.sign(x) * ((a - .12) / .88) ** 1.4; analog = true; } th = gp.buttons[7].value; br = gp.buttons[6].value; if (a > .2 || th > .1 || br > .1) { this.any = performance.now(); this.usePad = true; } this.gp = gp; } else { this.pb = null; this.gp = null; this.usePad = false; }
    // keys are all or nothing, so the wheel is turned smoothly: quickly back to the middle, slower outwards and slower still at speed
    const key = (this.k.has('right') ? 1 : 0) - (this.k.has('left') ? 1 : 0); if (key || !analog) { const back = !key || key * this.steer < 0, r = back ? 6.5 : 3.6 - 1.5 * clamp(speed / 60); this.steer += clamp(key - this.steer, -r * dt, r * dt); if (!analog) st = this.steer; } else this.steer = st; if (this.k.size) { if (this.k.has('up') || this.k.has('down') || key) this.usePad = false; }
    return { steer: clamp(st, -1, 1), thr: Math.max(th, this.k.has('up') ? 1 : 0), brk: Math.max(br, this.k.has('down') ? 1 : 0), hb: this.held('hand') ? 1 : 0, analog };
  }
  rumble(a, b, ms) { const g = this.gp; if (g && g.vibrationActuator && this.usePad) g.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: clamp(a), weakMagnitude: clamp(b) }).catch(() => {}); }
  clear() { this.h.clear(); const gp = [...(navigator.getGamepads ? navigator.getGamepads() : [])].find(g => g && g.connected && g.mapping === 'standard'); this.mu = gp ? gp.buttons.map(x => x.pressed) : null; }
}
