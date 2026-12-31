import { clamp, lerp, smooth, V, DEG } from '../core/math.js';
// Time of day, season and weather -> all numbers the sky, light and road shaders need.
export const WEATHER = {
  clear: { cover: .34, dens: .9, base: 1.7, thick: 1.3, haze: 1.1, fog: 0, rain: 0, wet: 0, snow: 0, wind: 2.5, dark: 0, dust: 0, cirrus: 1 },
  cloudy: { cover: .72, dens: 1, base: 1.5, thick: 1.6, haze: 1.8, fog: .00006, rain: 0, wet: 0, snow: 0, wind: 4, dark: .15, dust: 0, cirrus: .4 },
  rain: { cover: .97, dens: 1.1, base: 1.1, thick: 2, haze: 3, fog: .00055, rain: .75, wet: 1, snow: 0, wind: 6, dark: .5, dust: 0, cirrus: 0 },
  storm: { cover: 1, dens: 1.5, base: .9, thick: 3, haze: 3, fog: .0009, rain: 1, wet: 1, snow: 0, wind: 12, dark: .85, dust: 0, cirrus: 0 },
  fog: { cover: .6, dens: .8, base: 1.4, thick: 1.2, haze: 3, fog: .0055, rain: 0, wet: .25, snow: 0, wind: 1, dark: .1, dust: 0, cirrus: .3 },
  snow: { cover: .95, dens: .9, base: 1.2, thick: 1.5, haze: 2, fog: .0011, rain: 0, wet: .15, snow: 1, wind: 4, dark: .2, dust: 0, cirrus: 0 },
  dust: { cover: .4, dens: .8, base: 2, thick: 1, haze: 4, fog: .0006, rain: 0, wet: 0, snow: 0, wind: 14, dark: .1, dust: .7, cirrus: .6 },
};
const RAY = [5.802e-3, 13.558e-3, 33.1e-3], OZ = [.65e-3, 1.881e-3, .085e-3];
export function transmit(mu, alt, haze) {
  const RG = 6360, RT = 6460, r = RG + alt, b = r * mu, disc = b * b - r * r + RG * RG; if (mu < 0 && disc > 0 && -b - Math.sqrt(disc) > 0) return [0, 0, 0]; const L = -b + Math.sqrt(b * b - r * r + RT * RT), o = [0, 0, 0], n = 40; let p = 0;
  for (let i = 0; i < n; i++) { const t1 = ((i + 1) / n) ** 2 * L, t = (p + t1) / 2, dt = t1 - p; p = t1; const h = Math.max(0, Math.sqrt(r * r + t * t + 2 * r * t * mu) - RG), a = Math.exp(-h / 8), m = Math.exp(-h / 1.25) * haze * 4.44e-3, z = Math.max(0, 1 - Math.abs(h - 25) / 15); for (let c = 0; c < 3; c++) o[c] += (RAY[c] * a + m + OZ[c] * z) * dt; }
  return o.map(x => Math.exp(-x));
}
export function sunAt(hour, dec = 0, lat = 34) { const H = (hour - 12) / 12 * Math.PI, f = lat * DEG, d = dec * DEG, up = Math.sin(f) * Math.sin(d) + Math.cos(f) * Math.cos(d) * Math.cos(H), e = -Math.cos(d) * Math.sin(H), n = Math.cos(f) * Math.sin(d) - Math.sin(f) * Math.cos(d) * Math.cos(H); return V.norm([e, up, -n]); }
const SEAS = ['spring', 'summer', 'autumn', 'winter'], DEC = [4, 20, -4, -16];
export class Sky24 {
  constructor() { this.hour = 6.3; this.day = 0; this.speed = 1 / 60; this.season = [1, 0, 0, 0]; this.w = { ...WEATHER.clear }; this.name = 'clear'; this.t = 0; this.flash = 0; this.snowCover = 0; this.wet = 0; this.puddle = 0; this.region = {}; this.lamp = 1; }
  set(o) { if (o.hour !== undefined) this.hour = o.hour; if (o.season) this.season = SEAS.map(s => +(s === o.season)); if (o.weather) { this.name = o.weather; if (o.now) { Object.assign(this.w, WEATHER[o.weather]); this.wet = this.w.wet; this.puddle = this.w.rain; this.snowCover = Math.max(this.season[3] * .9, this.w.snow * .7); } } this.jump = !!o.now; }
  // cam altitude and the fog habits of the region change the result; returns the block of constants for the renderer
  step(dt, cam, reg = {}) {
    this.t += dt; this.hour = (this.hour + dt * this.speed) % 24; const T = WEATHER[this.name], k = 1 - Math.exp(-dt / 14); for (const q in T) this.w[q] = lerp(this.w[q], T[q], k); const w = this.w, s = this.season, dec = DEC.reduce((a, d, i) => a + d * s[i], 0);
    this.wet = lerp(this.wet, w.wet, 1 - Math.exp(-dt / (w.wet > this.wet ? 9 : 45))); this.puddle = lerp(this.puddle, w.rain, 1 - Math.exp(-dt / (w.rain > this.puddle ? 20 : 60))); this.snowCover = lerp(this.snowCover, Math.max(s[3] * .9, w.snow * .7), 1 - Math.exp(-dt / 30));
    const sun = sunAt(this.hour, dec), moon = sunAt(this.hour + 11.3, -dec * .6 + 6), el = Math.asin(sun[1]) / DEG, pe = Math.exp(Math.log(110) * smooth(1.5, -11, el)), alt = Math.max(0, cam[1]) / 1000, hz = w.haze * (reg.haze || 1) * (1 + .5 * smooth(12, 0, el));
    const block = 1 - .93 * smooth(.55, .95, w.cover), tr = transmit(sun[1], alt, hz), day = smooth(-5.2, -2.5, el), E = 10 * pe, sunE = [E, E * .985, E * .96], mE = .0019 * pe * (1 - day), moonE = [mE * .74, mE * .88, mE * 1.1]; let key, kc;
    if (el > -3) { const f = smooth(-.9, 1.2, el) * block; key = [...(sun[1] > .02 ? sun : V.norm([sun[0], .02, sun[2]])), f]; kc = sunE.map((e, i) => e * tr[i]); } else { const tm = transmit(moon[1], alt, hz); key = [...(moon[1] > .04 ? moon : V.norm([moon[0], .04, moon[2]])), smooth(-4, -7, el) * smooth(-.02, .08, moon[1]) * block]; kc = moonE.map((e, i) => e * tm[i]); }
    this.flash = Math.max(0, this.flash - dt * 3.2); if (w.dark > .7 && Math.random() < dt * .1) this.flash = .6 + Math.random() * .4;
    const a = this.windA = (this.windA || .6) + Math.sin(this.t * .013) * dt * .01, wx = Math.cos(a) * w.wind, wz = Math.sin(a) * w.wind, morn = smooth(3.5, 5.5, this.hour) * smooth(9.6, 7.2, this.hour), layer = (reg.layer || 0) * (.25 + .75 * morn) * (1 - .5 * w.wind / 14);
    const out = this.out = {
      t: this.t, exposure: 1, sun: [...sun, 0], sunE: [...sunE, day], moon: [...moon, 0], moonE: [...moonE, 0], key, keyC: [...kc, lerp(.0065, .03, smooth(.5, .9, w.cover))], wind: [wx, wz, w.wind, this.t], wx: [this.wet, this.puddle, w.rain, this.snowCover], wx2: [w.cover, w.dark, this.flash * (this.flash > .5 ? 1 : .35) * pe * .02, w.dust],
      air: [hz, .00013 * pe * (1 - day), w.cirrus, 0], cloud: [clamp(w.cover, 0, 1), w.dens, w.base, w.thick], fogA: [w.fog + (reg.fog || 0) * .00004, layer, reg.top ?? 260, .25], fogB: [reg.soft ?? 45, reg.rough ?? 160, (reg.mist || 0) * (.15 + .85 * morn) * .02 + w.rain * .0006, Math.log2(1 + 20000 * .25)],
      fogC: [...(reg.bounce || [.10, .105, .055]), this.lampOn = Math.max(smooth(5, 1, el), smooth(.45, .75, w.dark))], season: s, sunUp: el > -1, pe, el, day, night: 1 - smooth(-1, 5, el), jump: this.jump,
    };
    this.jump = false; return out;
  }
}
