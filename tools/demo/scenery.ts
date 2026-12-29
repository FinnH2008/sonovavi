/** Filmbilder: je Schauplatz eine gemalte Kulisse in den Farben des Films. */
import type { Setting } from './catalog.js';
import {
  astronaut,
  camel,
  cyclists,
  dancers,
  diver,
  gull,
  lighthouse,
  person,
  sailboat,
  type Outfit,
} from './figures.js';
import { mix, Paint } from './paint.js';
import {
  bareTree,
  beam,
  dunes,
  flakes,
  fog,
  glow,
  moon,
  pines,
  rain,
  ridge,
  sky,
  skyline,
  stars,
  vignette,
  water,
} from './shapes.js';

/** Himmel oben, Himmel unten, Land, Licht. */
export type Palette = readonly [string, string, string, string];

export const PALETTES: Readonly<Record<string, Palette>> = {
  nachtfaehre: ['#101c30', '#8a9cae', '#0a1019', '#f1e7cf'],
  pfennig: ['#a9c4c8', '#f4e6c2', '#4a4238', '#fff2c8'],
  kaltenbrunn: ['#08090c', '#55565c', '#050506', '#e9e4da'],
  trapez: ['#3b0a22', '#b23a55', '#1c0511', '#ffd98a'],
  brunnen: ['#25386a', '#f0a95a', '#6e3a26', '#fbe9b7'],
  kepler: ['#0c1a2c', '#1d5b64', '#123240', '#ffb45c'],
  bernstein: ['#3a1a12', '#c2812c', '#1d100b', '#f7d37a'],
  kirschkern: ['#6fc3d0', '#f7ecc4', '#3f6f32', '#fff3b0'],
  aurin: ['#14062e', '#a3217a', '#0b0317', '#35e0ff'],
  korallenherz: ['#6fe3d8', '#05405a', '#042a3a', '#ffb08a'],
  stroemung: ['#2f9ecb', '#0b1248', '#050828', '#b9a6ff'],
  lotte: ['#3d9be0', '#e6f6ff', '#6a5a70', '#ffd873'],
  nordpass: ['#2b4a70', '#c4dbec', '#1c3654', '#ff5a4a'],
  stunden: ['#1d0f33', '#6a3170', '#14081e', '#ffcf7a'],
  erlengrund: ['#030807', '#2f5246', '#030706', '#ffcb5c'],
  tango: ['#120d16', '#8a1f36', '#09060c', '#f4b860'],
  pim: ['#7cc8d8', '#ffd873', '#2f6f7f', '#fff1c2'],
  umlaufbahn: ['#02030a', '#0f3a7a', '#060b18', '#8fd0ff'],
  kartografin: ['#8fb0ad', '#ebdfbd', '#1c3a40', '#ffc560'],
  asphalt: ['#3f5684', '#ff9e6e', '#35243e', '#ffe6a8'],
  glasbucht: ['#a9d0cc', '#eef6f1', '#1d4650', '#ffd46b'],
  frequenz: ['#020d0e', '#1f6a56', '#02100f', '#c6ff4a'],
  kleingarten: ['#ff8f6b', '#ffdcb8', '#2c6e3b', '#f5c542'],
  aschewind: ['#221c1b', '#d8692f', '#161110', '#ffdf9e'],
  mondblueten: ['#0b0b2e', '#3c2d86', '#07071f', '#ff8fd0'],
  kaltlicht: ['#f4f8fa', '#8ea3ad', '#1a242c', '#ffffff'],
  hafenamt: ['#0f2233', '#d98e57', '#0a141b', '#ffe0a0'],
  morgenrot: ['#6a6aa8', '#ffcaa0', '#3a4a48', '#ffc45c'],
  wintersaat: ['#070c1f', '#3d6296', '#10213c', '#7dffb0'],
};

export interface Shot {
  setting: Setting;
  /** 0 Anfang, 1 Verwicklung, 2 Zuspitzung, 3 Ausklang. */
  act: number;
  seed: string;
}

function graded(palette: Palette, act: number, light: number): Palette {
  const [top, bottom, land, accent] = palette;
  const night = '#03040c';
  const tint = [
    (color: string) => color,
    (color: string) => mix(color, night, 0.32),
    (color: string) => mix(color, mix(accent, '#8a1020', 0.6), 0.28),
    (color: string) => mix(color, '#ffe6c0', 0.18),
  ][act];
  const tone = (color: string) => {
    const base = tint ? tint(color) : color;
    return light < 0 ? mix(base, night, -light) : mix(base, '#ffffff', light);
  };
  return [tone(top), tone(bottom), mix(tone(land), night, 0.1), accent];
}

const OUTFITS: readonly Outfit[] = ['coat', 'hat', 'dress', 'case', 'cloak'];

function cast(p: Paint, ground: number, height: number, color: string): void {
  const count = 1 + Math.floor(p.random() * 2.4);
  const start = p.between(p.w * 0.18, p.w * 0.66);
  for (let index = 0; index < count; index++) {
    const outfit = OUTFITS[Math.floor(p.random() * OUTFITS.length)] ?? 'coat';
    person(p, start + index * height * 0.6, ground, height * p.between(0.88, 1.05), color, outfit, p.random() < 0.5);
  }
}

/** Nahaufnahme: Kopf und Schultern groß vor verschwommenen Lichtern. */
function closeup(p: Paint, [top, bottom, land, accent]: Palette): void {
  sky(p, [
    [0, mix(top, land, 0.3)],
    [1, mix(bottom, land, 0.45)],
  ]);
  for (let index = 0; index < 22; index++) {
    glow(p, p.between(0, p.w), p.between(0, p.h * 0.8), p.between(0.04, 0.14) * p.h, index % 3 ? accent : bottom, p.between(0.3, 0.75));
  }
  const second = p.random() < 0.35;
  const head = (x: number, scale: number, flip: number) =>
    p.at(
      x,
      p.h,
      (p.h / 100) * scale,
      `<g fill="${land}"><path d="M-44 0C-42 -24 -24 -30 -11 -34L-10 -44C-20 -52 -22 -72 -10 -81C4 -90 21 -82 20 -66L24 -56L19 -54C18 -44 12 -40 8 -41L9 -34C24 -30 42 -22 46 0Z"/></g><path d="M-10 -81C4 -90 21 -82 20 -66L24 -56" fill="none" stroke="${accent}" stroke-width="1.1" opacity="0.75" transform="scale(${flip < 0 ? 1.01 : 1})"/>`,
    );
  const x = p.w * p.between(0.25, 0.75);
  head(second ? p.w * 0.3 : x, p.between(0.85, 1.05), 1);
  if (second) {
    p.add(`<g transform="translate(${p.w * 1.46} 0) scale(-1 1)">`);
    head(p.w * 0.73, 0.92, -1);
    p.add('</g>');
  }
}

function celestial(p: Paint, palette: Palette, horizon: number): number {
  const x = p.between(p.w * 0.15, p.w * 0.85);
  const y = p.between(p.h * 0.14, horizon - p.h * 0.14);
  if (p.random() < 0.6) moon(p, x, y, p.h * p.between(0.05, 0.11), palette[3]);
  else glow(p, x, horizon, p.h * p.between(0.4, 0.8), palette[3], 0.8);
  return x;
}

const PAINTERS: Readonly<Record<Setting, (p: Paint, palette: Palette) => void>> = {
  sea: (p, colors) => {
    const [top, bottom, land, accent] = colors;
    const horizon = p.h * p.between(0.46, 0.66);
    sky(p, [[0, top], [horizon / p.h, bottom]]);
    const light = celestial(p, colors, horizon);
    ridge(p, horizon, p.h * 0.09, mix(bottom, land, 0.55), 0.4);
    water(p, horizon, mix(bottom, land, 0.45), land, accent, light);
    const pick = p.random();
    if (pick < 0.35) sailboat(p, p.between(p.w * 0.2, p.w * 0.8), horizon + p.h * 0.1, p.h * 0.22, land, mix(accent, bottom, 0.3));
    else if (pick < 0.65) {
      const x = p.between(p.w * 0.12, p.w * 0.88);
      p.ellipse(x, horizon + p.h * 0.02, p.h * 0.2, p.h * 0.035, land);
      lighthouse(p, x, horizon, p.h * 0.34, mix(accent, bottom, 0.4), land, accent);
    } else {
      p.rect(0, p.h * 0.86, p.w, p.h, land);
      cast(p, p.h * 0.86, p.h * 0.24, land);
    }
  },
  harbor: (p, colors) => {
    const [top, bottom, land, accent] = colors;
    const horizon = p.h * p.between(0.55, 0.68);
    sky(p, [[0, top], [horizon / p.h, bottom]]);
    const light = celestial(p, colors, horizon);
    for (let index = 0; index < 4; index++) {
      const x = p.between(0, p.w);
      const height = p.h * p.between(0.22, 0.5);
      p.stroke(`M${x} ${horizon}V${horizon - height}M${x - height * 0.45} ${horizon - height * 0.86}H${x + height * 0.6}M${x} ${horizon - height}L${x + height * 0.6} ${horizon - height * 0.86}M${x + height * 0.5} ${horizon - height * 0.86}v${height * 0.35}M${x - height * 0.16} ${horizon}L${x} ${horizon - height * 0.5}L${x + height * 0.16} ${horizon}`, mix(bottom, land, 0.75), p.h * 0.008);
    }
    water(p, horizon, mix(bottom, land, 0.5), land, accent, light);
    p.rect(0, p.h * 0.84, p.w, p.h, land);
    for (let index = 0; index < 4; index++) {
      const x = p.between(0, p.w);
      p.rect(x, p.h * 0.84 - p.h * 0.1, p.h * 0.2, p.h * 0.1, mix(land, index % 2 ? accent : bottom, 0.35));
    }
    cast(p, p.h * 0.9, p.h * 0.3, mix(land, '#000000', 0.4));
  },
  city: (p, colors) => {
    const [top, bottom, land, accent] = colors;
    const ground = p.h * p.between(0.74, 0.86);
    sky(p, [[0, top], [ground / p.h, bottom]]);
    celestial(p, colors, ground - p.h * 0.3);
    p.u = p.h / 520;
    skyline(p, ground, p.h * 0.55, mix(bottom, land, 0.5), undefined);
    skyline(p, ground, p.h * p.between(0.3, 0.62), mix(land, bottom, 0.12), accent, p.between(0.08, 0.34));
    p.rect(0, ground, p.w, p.h - ground, land);
    for (let index = 0; index < 4; index++) {
      const x = p.between(0, p.w);
      p.stroke(`M${x} ${ground}v${-p.h * 0.2}`, land, p.h * 0.008);
      glow(p, x, ground - p.h * 0.2, p.h * 0.09, accent, 0.9);
      p.ellipse(x, ground + p.h * 0.05, p.h * 0.14, p.h * 0.022, accent, 0.25);
    }
    cast(p, ground + p.h * 0.08, p.h * 0.26, mix(land, '#000000', 0.45));
    if (p.random() < 0.3) rain(p, 90, mix(bottom, '#ffffff', 0.6));
  },
  room: (p, [top, bottom, land, accent]) => {
    const floor = p.h * 0.82;
    p.fill(p.linear([[0, mix(top, land, 0.45)], [1, mix(bottom, land, 0.55)]]));
    const width = p.h * p.between(0.32, 0.6);
    const x = p.between(p.w * 0.08, p.w * 0.92 - width);
    const y = p.h * p.between(0.12, 0.24);
    const height = p.h * p.between(0.36, 0.48);
    p.rect(x, y, width, height, p.linear([[0, top], [1, mix(bottom, accent, 0.35)]]));
    p.clipped(`<rect x="${x}" y="${y}" width="${width}" height="${height}"/>`, () => {
      ridge(p, y + height * 0.95, height * 0.3, mix(bottom, land, 0.6), 0.5);
    });
    p.stroke(`M${x} ${y}h${width}v${height}h${-width}ZM${x + width / 2} ${y}v${height}M${x} ${y + height / 2}h${width}`, land, p.h * 0.012);
    beam(p, [x + width / 2, y], [x - p.h * 0.25, p.h], [x + width + p.h * 0.25, p.h], accent, 0.2);
    p.rect(0, floor, p.w, p.h - floor, mix(land, bottom, 0.12));
    const lamp = x < p.w / 2 ? p.w * p.between(0.66, 0.86) : p.w * p.between(0.12, 0.34);
    p.stroke(`M${lamp} 0V${p.h * 0.2}`, land, p.h * 0.006);
    p.poly([[lamp - p.h * 0.07, p.h * 0.25], [lamp - p.h * 0.03, p.h * 0.19], [lamp + p.h * 0.03, p.h * 0.19], [lamp + p.h * 0.07, p.h * 0.25]], land);
    beam(p, [lamp, p.h * 0.245], [lamp - p.h * 0.34, p.h * 0.95], [lamp + p.h * 0.34, p.h * 0.95], accent, 0.42);
    glow(p, lamp, p.h * 0.255, p.h * 0.09, accent, 1);
    p.rect(lamp - p.h * 0.2, floor - p.h * 0.16, p.h * 0.4, p.h * 0.02, land);
    p.rect(lamp - p.h * 0.17, floor - p.h * 0.15, p.h * 0.02, p.h * 0.17, land);
    p.rect(lamp + p.h * 0.15, floor - p.h * 0.15, p.h * 0.02, p.h * 0.17, land);
    cast(p, floor + p.h * 0.08, p.h * 0.55, mix(land, '#000000', 0.35));
  },
  forest: (p, colors) => {
    const [top, bottom, land] = colors;
    sky(p, [[0, top], [0.75, bottom]]);
    celestial(p, colors, p.h * 0.6);
    p.u = p.h / 700;
    pines(p, p.h * 0.66, 34, p.h * 0.32, mix(bottom, land, 0.45));
    fog(p, p.h * 0.66, p.h * 0.2, bottom, 0.6);
    pines(p, p.h * 0.79, 18, p.h * 0.5, mix(bottom, land, 0.75));
    fog(p, p.h * 0.8, p.h * 0.16, bottom, 0.4);
    pines(p, p.h * 0.95, 9, p.h * 0.75, land, [p.w * 0.3, p.w * 0.7]);
    cast(p, p.h * 0.94, p.h * 0.24, mix(land, '#000000', 0.5));
    if (p.random() < 0.3) bareTree(p, p.w * p.between(0.1, 0.9), p.h, p.h * 0.9, mix(land, '#000000', 0.5));
  },
  mountains: (p, colors) => {
    const [top, bottom, land] = colors;
    sky(p, [[0, top], [0.7, bottom]]);
    celestial(p, colors, p.h * 0.55);
    ridge(p, p.h * 0.7, p.h * 0.45, mix(bottom, land, 0.25), 0.55);
    fog(p, p.h * 0.66, p.h * 0.18, bottom, 0.65);
    ridge(p, p.h * 0.82, p.h * 0.3, mix(bottom, land, 0.6), 0.5);
    fog(p, p.h * 0.82, p.h * 0.14, bottom, 0.45);
    ridge(p, p.h * 0.95, p.h * 0.2, land, 0.45);
    if (p.random() < 0.7) cast(p, p.h * 0.92, p.h * 0.18, mix(land, '#000000', 0.5));
  },
  desert: (p, colors) => {
    const [top, bottom, land, accent] = colors;
    const horizon = p.h * p.between(0.55, 0.7);
    sky(p, [[0, top], [horizon / p.h, bottom]]);
    const x = p.between(p.w * 0.2, p.w * 0.8);
    glow(p, x, horizon - p.h * 0.12, p.h * 0.6, accent, 0.6);
    p.circle(x, horizon - p.h * p.between(0.05, 0.3), p.h * p.between(0.07, 0.2), accent);
    dunes(p, horizon + p.h * 0.02, p.h * 0.09, mix(bottom, land, 0.45));
    dunes(p, horizon + p.h * 0.13, p.h * 0.11, mix(bottom, land, 0.7));
    const ground = horizon + p.h * 0.14;
    if (p.random() < 0.5) {
      const start = p.between(p.w * 0.1, p.w * 0.45);
      for (let index = 0; index < 4; index++) {
        camel(p, start + index * p.h * 0.19, ground + (index % 2) * 4, p.h * 0.14, mix(land, '#000000', 0.5), index % 2 === 0);
      }
    } else cast(p, ground, p.h * 0.2, mix(land, '#000000', 0.5));
    dunes(p, p.h * 0.97, p.h * 0.14, mix(land, '#000000', 0.25));
  },
  underwater: (p, [top, bottom, land, accent]) => {
    sky(p, [[0, top], [0.55, mix(top, bottom, 0.65)], [1, bottom]]);
    for (let index = 0; index < 6; index++) {
      const x = p.between(0, p.w);
      beam(p, [x, -10], [x - p.h * 0.3, p.h * 0.85], [x - p.h * 0.1, p.h * 0.85], '#eafff8', p.between(0.12, 0.34));
    }
    const sx = p.between(p.w * 0.15, p.w * 0.85);
    const sy = p.h * p.between(0.2, 0.5);
    for (let index = 0; index < 45; index++) {
      const x = sx + p.between(-0.3, 0.3) * p.h;
      const y = sy + p.between(-0.14, 0.14) * p.h;
      p.path(`M${x} ${y}q${p.h * 0.015} ${-p.h * 0.008} ${p.h * 0.03} 0q${-p.h * 0.015} ${p.h * 0.008} ${-p.h * 0.03} 0l${-p.h * 0.01} ${-p.h * 0.006}v${p.h * 0.012}Z`, index % 2 ? accent : land, 0.85);
    }
    if (p.random() < 0.7) diver(p, p.between(p.w * 0.25, p.w * 0.75), p.h * p.between(0.35, 0.65), p.h * p.between(0.2, 0.45), land, p.between(-20, 30));
    if (p.random() < 0.3) glow(p, sx, p.h * 0.78, p.h * 0.4, accent, 0.7);
    dunes(p, p.h * 0.86, p.h * 0.12, mix(bottom, land, 0.6));
    for (let index = 0; index < 14; index++) {
      const x = p.between(0, p.w);
      const height = p.h * p.between(0.08, 0.28);
      p.stroke(`M${x} ${p.h}q${p.h * 0.05} ${-height * 0.5} 0 ${-height}M${x} ${p.h - height * 0.45}q${p.h * 0.06} ${-height * 0.1} ${p.h * 0.07} ${-height * 0.4}`, mix(land, accent, index % 3 ? 0.15 : 0.55), p.h * 0.018);
    }
    dunes(p, p.h * 0.98, p.h * 0.07, land);
  },
  space: (p, [top, bottom, land, accent]) => {
    sky(p, [[0, top], [1, mix(top, bottom, 0.5)]]);
    stars(p, 140, p.h);
    const x = p.between(p.w * 0.1, p.w * 0.9);
    const y = p.h * p.between(0.25, 1.1);
    const r = p.h * p.between(0.2, 0.75);
    glow(p, x, y, r * 1.35, bottom, 0.8);
    p.circle(x, y, r, p.linear([[0, mix(accent, bottom, 0.4)], [0.5, bottom], [1, top]], [0.1, 0], [0.9, 1]));
    if (p.random() < 0.4) p.ellipse(x, y, r * 1.7, r * 0.34, 'none', 0.8, `stroke="${accent}" stroke-width="${r * 0.05}" transform="rotate(-14 ${x} ${y})"`);
    const pick = p.random();
    const sx = p.w - x;
    if (pick < 0.4) {
      const size = p.h * 0.16;
      p.ellipse(sx, p.h * 0.4, size, size, 'none', 1, `stroke="#dfe8f5" stroke-width="${size * 0.14}"`);
      p.stroke(`M${sx - size} ${p.h * 0.4}H${sx + size}M${sx} ${p.h * 0.4 - size}v${size * 2}`, '#b9c8e0', size * 0.07);
      p.circle(sx, p.h * 0.4, size * 0.24, '#dfe8f5');
    } else if (pick < 0.75) astronaut(p, sx, p.h * p.between(0.55, 0.75), p.h * 0.3, '#e6ebf2', land, p.between(-40, 40));
  },
  snow: (p, colors) => {
    const [top, bottom, land] = colors;
    sky(p, [[0, top], [0.7, bottom]]);
    celestial(p, colors, p.h * 0.5);
    ridge(p, p.h * 0.68, p.h * 0.34, mix(bottom, '#ffffff', 0.45), 0.6);
    dunes(p, p.h * 0.78, p.h * 0.1, mix(bottom, '#ffffff', 0.25));
    dunes(p, p.h * 0.9, p.h * 0.1, mix(bottom, '#ffffff', 0.65));
    cast(p, p.h * 0.87, p.h * 0.22, mix(land, '#000000', 0.15));
    p.u = p.h / 600;
    flakes(p, 90);
  },
  meadow: (p, colors) => {
    const [top, bottom, land, accent] = colors;
    const horizon = p.h * p.between(0.52, 0.66);
    sky(p, [[0, top], [horizon / p.h, bottom]]);
    const x = p.between(p.w * 0.1, p.w * 0.9);
    glow(p, x, p.h * 0.2, p.h * 0.4, accent, 0.9);
    for (let index = 0; index < 3; index++) {
      const cx = p.between(0, p.w);
      const cy = p.h * p.between(0.1, 0.35);
      for (const [dx, r] of [[-0.07, 0.045], [0, 0.07], [0.08, 0.05]] as const) {
        p.circle(cx + dx * p.h, cy, r * p.h, mix(bottom, '#ffffff', 0.55), 0.85);
      }
    }
    dunes(p, horizon + p.h * 0.05, p.h * 0.1, mix(bottom, land, 0.45));
    dunes(p, horizon + p.h * 0.18, p.h * 0.09, mix(bottom, land, 0.75));
    for (let index = 0; index < 1 + Math.floor(p.random() * 3); index++) {
      const tx = p.between(0, p.w);
      const base = horizon + p.h * 0.18;
      p.rect(tx - p.h * 0.012, base - p.h * 0.16, p.h * 0.024, p.h * 0.18, mix(land, '#000000', 0.35));
      for (const [dx, dy, r] of [[0, -0.24, 0.11], [-0.08, -0.18, 0.08], [0.08, -0.19, 0.085]] as const) {
        p.circle(tx + dx * p.h, base + dy * p.h, r * p.h, land);
      }
    }
    dunes(p, p.h * 0.95, p.h * 0.1, land);
    for (let index = 0; index < 50; index++) {
      p.circle(p.between(0, p.w), p.between(p.h * 0.86, p.h), p.h * 0.008, index % 3 ? accent : bottom, 0.9);
    }
    if (p.random() < 0.3) cyclists(p, p.between(p.w * 0.2, p.w * 0.8), p.h * 0.88, p.h * 0.26, mix(land, '#000000', 0.55));
    else cast(p, p.h * 0.9, p.h * 0.28, mix(land, '#000000', 0.55));
  },
  road: (p, colors) => {
    const [top, bottom, land, accent] = colors;
    const horizon = p.h * p.between(0.48, 0.62);
    const x = p.w * p.between(0.3, 0.7);
    sky(p, [[0, top], [horizon / p.h, bottom]]);
    celestial(p, colors, horizon);
    ridge(p, horizon + 2, p.h * 0.12, mix(bottom, land, 0.55), 0.4);
    p.rect(0, horizon, p.w, p.h - horizon, p.linear([[0, mix(bottom, land, 0.5)], [1, mix(land, '#000000', 0.2)]]));
    p.poly([[x - p.h * 0.012, horizon], [x + p.h * 0.012, horizon], [x + p.h * 0.62, p.h], [x - p.h * 0.62, p.h]], mix(land, '#000000', 0.45));
    for (let index = 0; index < 6; index++) {
      const t = (index / 6) ** 1.7;
      const y = horizon + (p.h - horizon) * t;
      p.rect(x - 1 - t * 5, y, 2 + t * 10, (p.h - horizon) * (0.04 + t * 0.06), accent, 0.85);
      const pole = p.h * (0.05 + t * 0.55);
      p.stroke(`M${x - p.h * (0.05 + t * 0.8)} ${y}v${-pole}m${-pole * 0.08} ${pole * 0.08}h${pole * 0.16}`, mix(land, '#000000', 0.3), 1 + t * 8);
    }
    const cy = horizon + (p.h - horizon) * p.between(0.3, 0.7);
    const s = (cy - horizon) / 100 * 0.9 + 0.3;
    p.at(x + (cy - horizon) * 0.45, cy, s, `<path d="M-46 0V-26L-30 -28L-20 -46H22L34 -28L48 -24V0Z" fill="${mix(land, '#000000', 0.65)}"/><circle cx="-28" cy="2" r="11" fill="#08060a"/><circle cx="30" cy="2" r="11" fill="#08060a"/><rect x="-44" y="-22" width="12" height="7" fill="#ff5a4a"/><rect x="34" y="-22" width="12" height="7" fill="${accent}"/>`);
  },
  stage: (p, [top, bottom, land, accent]) => {
    p.fill(p.linear([[0, land], [1, top]]));
    const folds = 14;
    for (let index = 0; index < folds; index++) {
      p.rect((index / folds) * p.w, 0, p.w / folds, p.h * 0.8, p.linear([[0, mix(bottom, land, 0.2), 0.9], [0.5, land, 0.7], [1, mix(bottom, land, 0.2), 0.9]], [0, 0], [1, 0]));
    }
    const floor = p.h * 0.8;
    p.rect(0, floor, p.w, p.h - floor, mix(top, land, 0.4));
    const x = p.w * p.between(0.32, 0.68);
    beam(p, [x - p.h * 0.6, -20], [x - p.h * 0.28, floor + p.h * 0.03], [x + p.h * 0.28, floor + p.h * 0.03], accent, 0.5);
    p.ellipse(x, floor + p.h * 0.03, p.h * 0.3, p.h * 0.05, accent, 0.45);
    if (p.random() < 0.5) dancers(p, x, floor + p.h * 0.04, p.h * 0.45, land, land);
    else person(p, x, floor + p.h * 0.04, p.h * 0.4, land, p.random() < 0.5 ? 'dress' : 'hat');
    for (let index = 0; index < 34; index++) {
      const hx = (index / 33) * p.w + p.between(-8, 8);
      p.circle(hx, p.h * p.between(0.93, 0.99), p.h * 0.035, mix(land, '#000000', 0.6));
      p.ellipse(hx, p.h * 1.04, p.h * 0.06, p.h * 0.07, mix(land, '#000000', 0.6));
    }
  },
};

export function sceneSvg(
  id: string,
  shot: Shot,
  width: number,
  height: number,
): string {
  const palette = PALETTES[id];
  if (!palette) throw new Error(`Für „${id}“ fehlt die Farbwelt.`);
  const p = new Paint(width, height, `${id}:${shot.seed}`, 0.5);
  const colors = graded(palette, shot.act, p.between(-0.22, 0.14));
  if (p.random() < 0.14) closeup(p, colors);
  else PAINTERS[shot.setting](p, colors);
  if (p.random() < 0.4) gullsIfOutdoor(p, shot.setting, colors);
  vignette(p, '#000000', shot.act === 1 ? 0.42 : 0.28);
  return p.svg();
}

function gullsIfOutdoor(p: Paint, setting: Setting, colors: Palette): void {
  if (setting !== 'sea' && setting !== 'harbor') return;
  for (let index = 0; index < 3; index++) {
    gull(p, p.between(0, p.w), p.between(p.h * 0.08, p.h * 0.4), p.h * p.between(0.03, 0.08), colors[3], 0.8);
  }
}
