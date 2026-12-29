import { LOGO_BAR, LOGO_BARS, LOGO_PITCH } from '../ui/logo-form.js';

/**
 * Der Vorspann als reine Funktion der Zeit. So läuft in der App gestochen
 * scharf derselbe Film, den `tools/intro` Bild für Bild als Video für die
 * Jellyfin-Apps ausgibt.
 *
 *   0,0  Ein Lichtspalt flackert im Dunkeln auf.
 *   0,5  Er reißt auf: Flug zwischen zwei Wänden aus belichteten Szenen.
 *   2,5  Sechs Streifen schlagen zum Abspielpfeil zusammen.
 *   2,7  Aus seiner Spitze fällt der Lichtkegel und wirft den Namen.
 *   4,5  Die Blende öffnet sich auf das, was danach kommt.
 */
export const INTRO_SECONDS = 5.4;
const IMPACT = 2.46;
const NAME = 2.72;
const OPEN = 4.62;

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const span = (t: number, from: number, to: number) =>
  clamp((t - from) / (to - from));
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const smooth = (f: number) => f * f * (3 - 2 * f);
const outCubic = (f: number) => 1 - (1 - f) ** 3;
const outExpo = (f: number) => (f >= 1 ? 1 : 1 - 2 ** (-10 * f));
const inCubic = (f: number) => f ** 3;
/** Federt einmal kurz über das Ziel hinaus. */
const outBack = (f: number) => 1 + 2.1 * (f - 1) ** 3 + 1.1 * (f - 1) ** 2;

/** Gleichbleibender Zufall, damit jedes Rendern dasselbe Bild ergibt. */
function noise(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

type Rgb = readonly [number, number, number];
/** Farbwelten von Szenen: Nacht, Glut, Wald, Wüste, Neon, Morgen. */
const SCENES: readonly (readonly Rgb[])[] = [
  [
    [18, 38, 74],
    [36, 84, 138],
    [120, 176, 210],
  ],
  [
    [92, 22, 12],
    [226, 84, 34],
    [255, 190, 110],
  ],
  [
    [14, 50, 44],
    [44, 120, 92],
    [176, 214, 158],
  ],
  [
    [120, 70, 34],
    [224, 156, 84],
    [255, 226, 176],
  ],
  [
    [70, 16, 84],
    [214, 54, 128],
    [90, 200, 226],
  ],
  [
    [70, 84, 110],
    [196, 190, 200],
    [255, 246, 230],
  ],
];
function sceneColor(n: number): Rgb {
  const scene =
    SCENES[Math.floor(noise(Math.floor(n / 9) + 3) * SCENES.length)];
  const shade = scene?.[Math.floor(noise(n) * 2.999)];
  return shade ?? [246, 241, 233];
}
const rgba = ([r, g, b]: Rgb, a: number) =>
  `rgba(${String(r)},${String(g)},${String(b)},${clamp(a).toFixed(4)})`;
const hex = (color: string): Rgb => [
  parseInt(color.slice(1, 3), 16),
  parseInt(color.slice(3, 5), 16),
  parseInt(color.slice(5, 7), 16),
];

export interface IntroOptions {
  name: string;
  /**
   * Am Ende einen durchsichtigen Spalt öffnen, durch den die App oder der
   * Film erscheint. Im fertigen Video bleibt es stattdessen dunkel.
   */
  opens: boolean;
}

export function drawIntro(
  c: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  { name, opens }: IntroOptions,
): void {
  const cx = w / 2;
  const cy = h / 2;
  // Maß der Dinge ist die kürzere Seite; hochkant zählt die Breite.
  const unit = Math.min(w / 16, h / 9);
  c.save();
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  c.fillStyle = '#060508';
  c.fillRect(0, 0, w, h);

  slit(c, cx, cy, h, unit, t);
  walls(c, cx, cy, w, h, t);
  lockup(c, cx, cy, w, h, unit, t, name);
  grain(c, w, h, t);

  const out = span(t, OPEN, INTRO_SECONDS - 0.12);
  if (out > 0) {
    if (opens) {
      const gap = inCubic(out) * h * 0.52;
      // Eine Lichtkante läuft an der Öffnung mit nach außen.
      const edge = (1 - out) * 0.9;
      c.clearRect(0, cy - gap, w, gap * 2);
      for (const y of [cy - gap, cy + gap]) {
        const line = c.createLinearGradient(0, 0, w, 0);
        line.addColorStop(0, 'rgba(255,226,186,0)');
        line.addColorStop(0.5, `rgba(255,240,220,${edge.toFixed(3)})`);
        line.addColorStop(1, 'rgba(160,220,230,0)');
        c.fillStyle = line;
        c.fillRect(0, y - unit * 0.012, w, unit * 0.024);
      }
    } else {
      c.fillStyle = `rgba(0,0,0,${smooth(out).toFixed(4)})`;
      c.fillRect(0, 0, w, h);
    }
  }
  c.restore();
}

/** Der erste Lichtspalt: ein Projektor, der anläuft. */
function slit(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  h: number,
  unit: number,
  t: number,
): void {
  const on = span(t, 0.1, 0.5);
  const gone = span(t, 0.62, 1.05);
  if (on <= 0 || gone >= 1) return;
  const flicker = 0.62 + 0.38 * noise(Math.floor(t * 24));
  const a = on * (1 - gone) * flicker;
  const half = h * lerp(0.06, 0.6, outExpo(on));
  c.globalCompositeOperation = 'lighter';
  const glow = c.createRadialGradient(cx, cy, 0, cx, cy, unit * 3.4);
  glow.addColorStop(0, `rgba(255,196,130,${(a * 0.42).toFixed(4)})`);
  glow.addColorStop(1, 'rgba(255,150,80,0)');
  c.fillStyle = glow;
  c.fillRect(cx - unit * 4, cy - unit * 4, unit * 8, unit * 8);
  const line = c.createLinearGradient(0, cy - half, 0, cy + half);
  line.addColorStop(0, 'rgba(255,226,190,0)');
  line.addColorStop(0.5, `rgba(255,246,232,${a.toFixed(4)})`);
  line.addColorStop(1, 'rgba(255,226,190,0)');
  c.fillStyle = line;
  const width = unit * lerp(0.018, 0.05, gone);
  c.fillRect(cx - width / 2, cy - half, width, half * 2);
}

/**
 * Zwei Wände aus Lichtstreifen fliegen am Betrachter vorbei. Jeder Streifen
 * ist ein Moment eines Films; je Szene wechselt die Farbwelt.
 */
function walls(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  t: number,
): void {
  const begin = 0.5;
  if (t < begin || t > IMPACT + 0.34) return;
  const local = t - begin;
  const length = IMPACT - begin;
  const f = clamp(local / length);
  // Anfahren, rasen, und kurz vor dem Schlag beinahe stehen bleiben.
  const travel = 13 * smooth(f) + 4.5 * f;
  const appear = outCubic(span(t, begin, begin + 0.5));
  const vanish = 1 - span(t, IMPACT - 0.34, IMPACT + 0.22);
  const count = 132;
  const depth = 7;
  c.globalCompositeOperation = 'lighter';
  for (let side = -1; side <= 1; side += 2) {
    for (let i = count; i >= 0; i -= 1) {
      const world = i * (depth / count);
      const passed = Math.floor((travel + world) / (depth / count));
      const z = world - (travel % (depth / count)) + 0.16;
      if (z <= 0.1) continue;
      const seed = passed * 2 + (side > 0 ? 1 : 0);
      const near = 1 / z;
      const x = cx + side * w * 0.13 * near * lerp(0.2, 1, appear);
      if (x < -w * 0.4 || x > w * 1.4) continue;
      const speed = smooth(f) * (1 - f) * 4;
      const width =
        Math.max(1, w * 0.0034 * near) *
        (0.6 + noise(seed + 0.5) * 1.3) *
        (1 + speed * 0.7);
      const reach =
        h * (0.17 + noise(seed + 9) * 0.1) * near * (0.4 + 0.6 * appear);
      const fog = clamp((depth - z) / depth) ** 1.4 * clamp((z - 0.1) / 0.16);
      const a = fog * appear * vanish * (0.42 + noise(seed + 4) * 0.58);
      if (a < 0.004) continue;
      const color = sceneColor(seed);
      const g = c.createLinearGradient(0, cy - reach, 0, cy + reach);
      g.addColorStop(0, rgba(color, 0));
      g.addColorStop(0.16, rgba(color, a * 0.75));
      g.addColorStop(0.5, rgba(color, a));
      g.addColorStop(0.84, rgba(color, a * 0.75));
      g.addColorStop(1, rgba(color, 0));
      c.fillStyle = g;
      c.fillRect(x - width / 2, cy - reach, width, reach * 2);
    }
  }
  // Fluchtpunkt: das Licht, auf das man zufliegt.
  const heart = appear * vanish * (0.5 + 0.5 * f);
  const r = Math.min(w, h) * lerp(0.12, 0.42, f);
  const glow = c.createRadialGradient(cx, cy, 0, cx, cy, r);
  glow.addColorStop(0, `rgba(255,240,214,${(heart * 0.62).toFixed(4)})`);
  glow.addColorStop(0.3, `rgba(255,170,96,${(heart * 0.22).toFixed(4)})`);
  glow.addColorStop(1, 'rgba(255,140,70,0)');
  c.fillStyle = glow;
  c.fillRect(cx - r, cy - r, r * 2, r * 2);
}

const letterCache = new Map<
  string,
  { chars: string[]; x: number[]; width: number }
>();
function measure(c: CanvasRenderingContext2D, name: string) {
  const known = letterCache.get(name);
  if (known) return known;
  const chars = [...name];
  const x: number[] = [];
  let width = 0;
  for (const [i, char] of chars.entries()) {
    // Mit Unterschneidung: Breite bis hierher statt Summe der Zeichen.
    width = c.measureText(chars.slice(0, i + 1).join('')).width;
    x.push(width - c.measureText(char).width);
  }
  const result = { chars, x, width };
  letterCache.set(name, result);
  return result;
}

function lockup(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  unit: number,
  t: number,
  name: string,
): void {
  const begin = IMPACT - 0.62;
  if (t < begin) return;
  const portrait = w < h;
  const leave = span(t, OPEN - 0.12, OPEN + 0.42);
  const life = 1 - smooth(leave);
  const mark = unit * (portrait ? 3.1 : 2.1);
  const scale = mark / 64;
  const drift =
    1 + span(t, IMPACT, INTRO_SECONDS) * 0.05 + inCubic(leave) * 0.3;

  c.save();
  c.translate(cx, cy);
  c.scale(drift * (1 + inCubic(leave) * 0.35), drift);
  c.globalCompositeOperation = 'source-over';

  const size = mark * 0.86;
  c.font = `800 ${String(Math.round(size * 10) / 10)}px "Archivo Variable", Archivo, sans-serif`;
  if ('fontStretch' in c) c.fontStretch = 'expanded';
  c.textBaseline = 'alphabetic';
  letterCache.clear();
  const letters = measure(c, name);
  // Lange Namen und hochkante Bildschirme: Schrift einpassen.
  const markWidth = (LOGO_PITCH * (LOGO_BARS.length - 1) + LOGO_BAR) * scale;
  const gap = mark * 0.26;
  const room = w * (portrait ? 0.84 : 0.62) - markWidth - gap;
  const fit = Math.min(1, room / letters.width);
  const total = markWidth + gap + letters.width * fit;

  const slide = smooth(span(t, NAME - 0.06, NAME + 0.62));
  const markX = lerp(0, -total / 2 + markWidth / 2, slide);
  const tipX = markX + markWidth / 2;

  // Lichtkegel aus der Pfeilspitze, der den Namen wirft.
  const beam =
    span(t, NAME - 0.02, NAME + 0.3) *
    (1 - span(t, NAME + 0.55, NAME + 1.5) * 0.86) *
    life;
  if (beam > 0) {
    const reach =
      w * lerp(0.1, 0.95, outExpo(span(t, NAME - 0.02, NAME + 0.7)));
    const g = c.createLinearGradient(tipX, 0, tipX + reach, 0);
    g.addColorStop(0, `rgba(255,244,226,${(beam * 0.5).toFixed(4)})`);
    g.addColorStop(0.35, `rgba(255,206,150,${(beam * 0.17).toFixed(4)})`);
    g.addColorStop(1, 'rgba(120,200,220,0)');
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = g;
    // Mehrere Kegel ineinander: innen hell, außen läuft das Licht weich aus.
    for (let k = 1; k <= 20; k += 1) {
      const open = h * 0.0234 * k;
      c.globalAlpha = 0.09;
      c.beginPath();
      c.moveTo(tipX - unit * 0.05, (-unit * 0.1 * k) / 20);
      c.lineTo(tipX + reach, -open);
      c.lineTo(tipX + reach, open);
      c.lineTo(tipX - unit * 0.05, (unit * 0.1 * k) / 20);
      c.closePath();
      c.fill();
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  // Die sechs Streifen stürzen von den Wänden in die Form.
  for (const [i, bar] of LOGO_BARS.entries()) {
    const start = begin + i * 0.022;
    const f = span(t, start, IMPACT + i * 0.012);
    if (f <= 0) continue;
    const settle = span(t, IMPACT, IMPACT + 0.42);
    const target = (i - (LOGO_BARS.length - 1) / 2) * LOGO_PITCH * scale;
    const from = (i - (LOGO_BARS.length - 1) / 2) * w * 0.155;
    const x = markX + lerp(from, target, inCubic(f));
    const punch =
      settle > 0 ? 1 + Math.sin(settle * Math.PI) * 0.2 * (1 - settle) : 1;
    const height = lerp(h * 1.15, bar.height * scale, inCubic(f)) * punch;
    const width = lerp(unit * 0.05, LOGO_BAR * scale, inCubic(f));
    const [r, g, b] = hex(bar.color);
    // Beim Aufprall glühen sie weiß und kühlen auf ihre Farbe ab.
    const heat = f < 1 ? f * 0.7 : 1 - outCubic(span(t, IMPACT, IMPACT + 0.7));
    const color: Rgb = [
      Math.round(lerp(r, 255, heat)),
      Math.round(lerp(g, 250, heat)),
      Math.round(lerp(b, 240, heat)),
    ];
    c.fillStyle = rgba(color, clamp(f * 2.4) * life);
    c.beginPath();
    c.roundRect(x - width / 2, -height / 2, width, height, width / 2);
    c.fill();
  }

  // Buchstaben kommen gestaucht aus dem Kegel und werden breit gezogen.
  const baseline = size * 0.345 * fit;
  for (const [i, char] of letters.chars.entries()) {
    const start = NAME + 0.05 + (i / Math.max(5, letters.chars.length)) * 0.42;
    const f = span(t, start, start + 0.62);
    if (f <= 0) continue;
    const home = tipX + gap + (letters.x[i] ?? 0) * fit;
    // Jeder Buchstabe klappt an der Kante seines Vorgängers auf.
    const hinge =
      i === 0
        ? tipX
        : tipX +
          gap +
          (letters.x[i - 1] ?? 0) * fit +
          (home - tipX - gap - (letters.x[i - 1] ?? 0) * fit) * 0.8;
    const x = lerp(hinge, home, outExpo(f));
    const stretch = Math.max(0.02, lerp(0.12, 1, outBack(clamp(f * 1.15))));
    const heat = 1 - smooth(clamp(f * 1.25));
    c.save();
    c.translate(x, baseline);
    c.scale(fit * stretch, fit);
    c.fillStyle = rgba(
      [255, Math.round(lerp(241, 214, heat)), Math.round(lerp(233, 160, heat))],
      clamp(f * 3) * life,
    );
    c.fillText(char, 0, 0);
    c.restore();
  }

  flare(c, w, unit, t, life, markX, total);
  c.restore();
}

/** Waagerechter Lichtstreif eines anamorphotischen Objektivs. */
function flare(
  c: CanvasRenderingContext2D,
  w: number,
  unit: number,
  t: number,
  life: number,
  markX: number,
  total: number,
): void {
  c.globalCompositeOperation = 'lighter';
  const hit =
    span(t, IMPACT - 0.03, IMPACT + 0.05) *
    (1 - outCubic(span(t, IMPACT + 0.05, IMPACT + 0.95)));
  if (hit > 0.002) {
    streak(
      c,
      markX,
      0,
      w * lerp(0.4, 1.2, hit),
      unit * 0.42,
      hit * 0.95,
      [255, 226, 190],
    );
    streak(c, markX, 0, w * 1.3, unit * 0.07, hit, [255, 250, 240]);
    const r = unit * 5.5;
    const g = c.createRadialGradient(markX, 0, 0, markX, 0, r);
    g.addColorStop(0, `rgba(255,222,180,${(hit * 0.6).toFixed(4)})`);
    g.addColorStop(0.4, `rgba(255,130,64,${(hit * 0.18).toFixed(4)})`);
    g.addColorStop(1, 'rgba(255,100,40,0)');
    c.fillStyle = g;
    c.fillRect(markX - r, -r, r * 2, r * 2);
  }
  // Ein zweiter, kühler Streif gleitet einmal über den fertigen Namen.
  const pass = span(t, NAME + 0.7, NAME + 1.75);
  if (pass > 0 && pass < 1) {
    const a = Math.sin(pass * Math.PI) * 0.8 * life;
    const x = lerp(-total * 0.5, total * 0.62, smooth(pass));
    streak(c, x, 0, w * 0.5, unit * 0.045, a, [186, 236, 244]);
    streak(c, x, 0, w * 0.2, unit * 0.3, a * 0.34, [120, 200, 224]);
  }
}

function streak(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  a: number,
  color: Rgb,
): void {
  c.save();
  c.translate(x, y);
  c.scale(width / 2, height / 2);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, rgba(color, a));
  g.addColorStop(0.24, rgba(color, a * 0.42));
  g.addColorStop(1, rgba(color, 0));
  c.fillStyle = g;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}

/** Ein paar Staubkörner im Strahl; mehr Korn würde das Video aufblähen. */
function grain(
  c: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
): void {
  c.globalCompositeOperation = 'lighter';
  const a = span(t, 0.2, 1) * (1 - span(t, OPEN, OPEN + 0.4));
  for (let i = 0; i < 46; i += 1) {
    const x = (noise(i) + t * (0.008 + noise(i + 60) * 0.02)) % 1;
    const y = (noise(i + 20) - t * (0.006 + noise(i + 80) * 0.014) + 1) % 1;
    const r = Math.min(w, h) * (0.0006 + noise(i + 40) * 0.0013);
    c.fillStyle = `rgba(255,236,210,${(a * (0.08 + noise(i + 7) * 0.26)).toFixed(4)})`;
    c.beginPath();
    c.arc(x * w, y * h, r, 0, Math.PI * 2);
    c.fill();
  }
}
