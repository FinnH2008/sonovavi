/**
 * Je Werk eine eigene Komposition. Dieselbe Funktion malt Plakat (hochkant),
 * Hintergrund (quer) und die Wiedererkennungsbilder im Film.
 */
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
} from './figures.js';
import type { Paint, Point } from './paint.js';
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
  rays,
  ridge,
  sky,
  skyline,
  stars,
  vignette,
  water,
} from './shapes.js';

type Composition = (p: Paint) => void;

const TAU = Math.PI * 2;

const nachtfaehre: Composition = (p) => {
  const { h, u, fx } = p;
  const horizon = h * 0.6;
  sky(p, [
    [0, '#0b1730'],
    [0.6, '#27466b'],
    [1, '#8fa8b8'],
  ]);
  moon(p, fx + 120 * u, h * (p.h > p.w ? 0.39 : 0.3), 170 * u, '#f1e7cf');
  water(p, horizon, '#1d3350', '#060d1a', '#f1e7cf', fx + 120 * u);
  p.at(
    fx - 30 * u,
    horizon + 40 * u,
    u,
    `<path d="M-330 -74L300 -74L352 -100L330 -38Q300 12 260 14L-270 14Q-320 -20 -330 -74Z" fill="#070d19"/>
<path d="M-240 -74V-138H170V-74ZM-170 -138V-188H80V-138Z" fill="#0c1526"/>
<path d="M-90 -188L-78 -290H-22L-12 -188ZM20 -188L30 -266H72L80 -188Z" fill="#a8362e"/>
<path d="M-90 -276H-24L-23 -262H-89ZM31 -254H73L74 -242H30Z" fill="#070d19"/>`,
  );
  for (let index = 0; index < 22; index++) {
    const x = fx - 30 * u + (-222 + index * 18.5) * u;
    if (index % 7 !== 3) p.rect(x, horizon - 74 * u, 9 * u, 17 * u, '#ffd989');
    if (index > 3 && index < 17) p.rect(x, horizon - 122 * u, 9 * u, 15 * u, '#ffd989', 0.8);
  }
  p.stroke(
    `M${fx - 60 * u} ${horizon - 250 * u}C${fx - 130 * u} ${horizon - 370 * u} ${fx - 300 * u} ${horizon - 330 * u} ${fx - 520 * u} ${horizon - 430 * u}`,
    '#dfe6ea',
    46 * u,
    0.16,
  );
  person(p, fx + 250 * u, horizon - 35 * u, 96 * u, '#04080f', 'hat');
  fog(p, horizon + 40 * u, 150 * u, '#b8c9d3', 0.35);
  vignette(p, '#02060f', 0.6);
};

const pfennig: Composition = (p) => {
  const { w, h, u, fx } = p;
  p.fill('#f0e3c4');
  const cy = h * 0.54;
  rays(p, fx, cy, 22, Math.max(w, h) * 1.3, '#e3b23c', 0.75);
  p.circle(fx, cy, 330 * u, '#1f5f66');
  p.circle(fx, cy, 296 * u, 'none', 1, `stroke="#f0e3c4" stroke-width="${7 * u}"`);
  p.at(
    fx,
    cy + 270 * u,
    u * 4.3,
    `<g fill="#14222a"><path d="M-22 -95L22 -95L25 -130L-25 -130ZM-36 -95Q0 -101 36 -95L36 -90L-36 -90Z"/><ellipse cx="0" cy="-73" rx="17" ry="19"/><path d="M-12 -56C-30 -52 -38 -30 -44 0L44 0C38 -30 30 -52 12 -56Z"/></g>
<path d="M-6 -56L0 -20L6 -56Z" fill="#f0e3c4"/><path d="M-13 -55L-1 -50L-13 -44ZM13 -55L1 -50L13 -44Z" fill="#b8402f"/>
<g stroke="#f0e3c4" stroke-width="1.6" fill="none"><circle cx="-7.5" cy="-76" r="5.5"/><circle cx="7.5" cy="-76" r="5.5"/><path d="M-2 -76h4"/></g><path d="M-7 -65Q0 -69 7 -65" stroke="#f0e3c4" stroke-width="2.4" fill="none"/>`,
  );
  const hearts: readonly [number, number, number, number][] = [
    [-330, -230, 1.3, -18],
    [320, -270, 1, 14],
    [370, 40, 1.6, 22],
    [-380, 110, 0.9, -8],
    [180, -390, 0.7, 6],
  ];
  for (const [dx, dy, size, angle] of hearts) {
    p.at(
      fx + dx * u,
      cy + dy * u,
      u * size,
      '<path d="M0 36C-60 -2 -48 -52 -20 -46C-8 -44 0 -32 0 -24C0 -32 8 -44 20 -46C48 -52 60 -2 0 36Z" fill="#b8402f"/>',
      angle,
    );
  }
};

const kaltenbrunn: Composition = (p) => {
  const { w, h, u, fx } = p;
  p.fill('#101012');
  const floor = h * 0.82;
  for (let index = 0; index < 11; index++) {
    const y = h * 0.31 + index * 58 * u;
    p.poly(
      [
        [fx - 380 * u, y + 120 * u],
        [fx + 430 * u, y - 60 * u],
        [fx + 430 * u, y - 22 * u],
        [fx - 380 * u, y + 158 * u],
      ],
      '#e9e4da',
      0.9,
    );
  }
  p.rect(fx - 18 * u, 0, 30 * u, floor, '#101012');
  p.at(
    fx + 40 * u,
    floor,
    u * 6,
    '<path d="M-13 -95C-5 -98 5 -98 13 -95L13 -93L-13 -93ZM-8 -95L-6 -104Q0 -101 6 -104L8 -95Z M-6 -93A8 9 0 0 0 6 -93L6 -86C16 -82 19 -74 20 -60L24 0L-24 0L-20 -60C-19 -74 -16 -82 -6 -86Z" fill="#050506" opacity="0.96"/>',
  );
  p.rect(0, floor, w, h - floor, '#050506');
  person(p, fx - 210 * u, floor + 14 * u, 250 * u, '#c3261c', 'dress');
  p.poly(
    [
      [fx - 225 * u, floor + 14 * u],
      [fx - 160 * u, floor + 14 * u],
      [fx - 330 * u, h],
      [fx - 480 * u, h],
    ],
    '#c3261c',
    0.35,
  );
  vignette(p, '#000000', 0.55);
};

const trapez: Composition = (p) => {
  const { w, h, u, fx } = p;
  p.fill('#8e1f3a');
  const apex: Point = [fx, -h * 0.08];
  for (let index = -9; index < 10; index += 2) {
    p.poly(
      [apex, [fx + index * 130 * u, h], [fx + (index + 1) * 130 * u, h]],
      '#f2d9c0',
    );
  }
  p.rect(0, 0, w, h, p.linear([[0, '#3b0a22', 0.95], [0.55, '#7a1836', 0.45], [1, '#3b0a22', 0.75]]));
  beam(p, [fx - 420 * u, -20], [fx - 40 * u, h * 0.62], [fx + 330 * u, h * 0.5], '#ffe9b0', 0.75);
  p.stroke(`M${fx - 250 * u} -10L${fx - 120 * u} ${h * 0.29}M${fx - 20 * u} -10L${fx - 10 * u} ${h * 0.29}M${fx - 128 * u} ${h * 0.29}H${fx - 2 * u}`, '#f6e3c5', 5 * u);
  p.at(
    fx - 64 * u,
    h * 0.29,
    u * 2.1,
    '<g fill="#1c0511"><circle cx="2" cy="40" r="11"/><path d="M-12 0L-6 -2L-2 26L4 26L8 -2L13 0L14 34C18 44 12 52 6 54L22 80L48 92L45 99L14 88L-2 68L-14 98L-24 130L-30 127L-24 94L-16 62C-18 50 -12 42 -10 36Z"/></g>',
  );
  p.stroke(`M${fx + 330 * u} -10L${fx + 210 * u} ${h * 0.48}M${fx + 450 * u} -10L${fx + 320 * u} ${h * 0.48}M${fx + 200 * u} ${h * 0.48}H${fx + 330 * u}`, '#f6e3c5', 5 * u);
  p.at(
    fx + 262 * u,
    h * 0.48,
    u * 2.1,
    '<g fill="#1c0511"><circle cx="-26" cy="34" r="11"/><path d="M-6 -2L4 -2L-8 24L-18 34C-10 40 -12 52 -20 56L-52 66L-84 58L-82 51L-52 55L-28 42C-28 32 -22 24 -18 22ZM6 -2L13 1L6 30L-6 48L-16 46L-2 26Z"/></g>',
  );
  for (let index = 0; index < 90; index++) {
    p.circle(p.between(0, w), h - p.between(0, 110 * u), p.between(20, 36) * u, '#1c0511');
  }
  p.rect(0, h - 40 * u, w, 40 * u, '#1c0511');
  vignette(p, '#16030d', 0.6);
};

const brunnen: Composition = (p) => {
  const { h, u, fx } = p;
  sky(p, [
    [0, '#14244a'],
    [0.35, '#3d4474'],
    [0.55, '#d9824a'],
    [0.68, '#f4c46a'],
  ]);
  stars(p, 70, h * 0.25);
  glow(p, fx, h * 0.52, 620 * u, '#ffe2a0', 0.6);
  p.circle(fx, h * 0.52, 260 * u, '#fbe9b7');
  dunes(p, h * 0.66, 100 * u, '#d08a45');
  dunes(p, h * 0.73, 120 * u, '#a8602f');
  const crest = h * 0.725;
  p.path(
    `M-20 ${crest + 40 * u}C${fx - 300 * u} ${crest - 30 * u} ${fx + 200 * u} ${crest - 20 * u} ${p.w + 20} ${crest + 10 * u}V${h}H-20Z`,
    '#6e3a26',
  );
  for (let index = 0; index < 5; index++) {
    const x = fx + (-260 + index * 118) * u;
    camel(p, x, crest + (index % 2) * 4 * u + 6 * u, 86 * u, '#2a1420', index % 2 === 0);
  }
  person(p, fx - 360 * u, crest + 12 * u, 66 * u, '#2a1420', 'cloak');
  dunes(p, h * 0.86, 130 * u, '#43213a');
  dunes(p, h * 0.97, 90 * u, '#241233');
};

const kepler: Composition = (p) => {
  const { h, u, fx } = p;
  sky(p, [
    [0, '#0c1a2c'],
    [1, '#1d4b57'],
  ]);
  stars(p, 190, h * 0.75);
  const py = h * (p.h > p.w ? 0.44 : 0.36);
  const ring = (r: number, width: number, color: string, front: boolean) => {
    const rx = r * u;
    const ry = r * 0.24 * u;
    p.at(
      fx,
      py,
      1,
      `<path d="M${-rx} 0A${rx} ${ry} 0 0 ${front ? 0 : 1} ${rx} 0" fill="none" stroke="${color}" stroke-width="${width * u}"/>`,
      -16,
    );
  };
  const rings = (front: boolean) => {
    ring(455, 34, '#f0b35a', front);
    ring(410, 14, '#f6dfae', front);
    ring(505, 8, '#c65a2e', front);
  };
  rings(false);
  p.circle(fx, py, 285 * u, p.linear([[0, '#f6c46c'], [0.45, '#e2702f'], [1, '#5a1f2a']], [0.1, 0], [0.8, 1]));
  p.clipped(`<circle cx="${fx}" cy="${py}" r="${285 * u}"/>`, () => {
    for (let index = 0; index < 7; index++) {
      p.ellipse(fx, py - 210 * u + index * 70 * u, 420 * u, p.between(8, 26) * u, index % 2 ? '#fbe0a8' : '#8f2f25', 0.35, `transform="rotate(-16 ${fx} ${py})"`);
    }
  });
  rings(true);
  ridge(p, h * 0.78, 120 * u, '#2f6b70', 0.3);
  const ground = h * 0.8;
  dunes(p, ground, 36 * u, '#e9dcc0');
  for (const [dx, r] of [[-250, 100], [-90, 66], [280, 82]] as const) {
    const x = fx + dx * u;
    p.path(`M${x - r * u} ${ground}a${r * u} ${r * u} 0 0 1 ${2 * r * u} 0Z`, '#123240');
    p.stroke(`M${x - r * 0.7 * u} ${ground - r * 0.45 * u}a${r * u} ${r * u} 0 0 1 ${r * 0.6 * u} ${-r * 0.4 * u}`, '#7fd0cb', 7 * u);
    p.rect(x - 8 * u, ground - 30 * u, 16 * u, 30 * u, '#ffc766');
  }
  p.stroke(`M${fx + 130 * u} ${ground}V${ground - 230 * u}M${fx + 130 * u} ${ground - 160 * u}l44 ${36 * u}M${fx + 130 * u} ${ground - 160 * u}l-44 ${36 * u}`, '#123240', 7 * u);
  p.circle(fx + 130 * u, ground - 238 * u, 9 * u, '#ff6a3d');
  astronaut(p, fx + 40 * u, ground + 70 * u, 150 * u, '#10222e', '#f6c46c');
  dunes(p, h * 0.95, 70 * u, '#c9b595');
};

const bernstein: Composition = (p) => {
  const { w, h, u, fx } = p;
  p.fill('#e6d5ae');
  const cy = h * 0.4;
  const colors = ['#d89a2b', '#c2721c', '#98491a', '#6b2c17', '#3a1a12'];
  colors.forEach((color, index) => {
    p.circle(fx + index * 14 * u, cy + index * 18 * u, (420 - index * 72) * u, color);
  });
  p.circle(fx + 90 * u, cy + 110 * u, 26 * u, '#f7d37a');
  person(p, fx + 70 * u, cy + 205 * u, 190 * u, '#f3e6c4', 'case');
  const ground = h * 0.72;
  skyline(p, ground, 210 * u, '#2a1710', '#d89a2b', 0.1);
  p.rect(0, ground, w, h - ground, '#1d100b');
  for (let index = 0; index < 5; index++) {
    p.rect(0, ground + (26 + index * index * 9) * u, w, (3 + index) * u, '#d89a2b', 0.7 - index * 0.11);
  }
  p.rect(fx - 420 * u, h * 0.1, 210 * u, 34 * u, '#1d100b');
  p.rect(fx - 420 * u, h * 0.1 + 48 * u, 130 * u, 12 * u, '#1d100b');
};

const kirschkern: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#8fd0d0'],
    [0.7, '#f7ecc4'],
  ]);
  glow(p, w * 0.12, h * 0.34, 380 * u, '#fff3b0', 0.9);
  dunes(p, h * 0.68, 80 * u, '#a9c46a');
  dunes(p, h * 0.76, 70 * u, '#76a24a');
  const tx = fx + 130 * u;
  const base = h * 0.76;
  p.path(`M${tx - 34 * u} ${base}C${tx - 10 * u} ${base - 130 * u} ${tx - 30 * u} ${base - 230 * u} ${tx - 110 * u} ${base - 350 * u}L${tx - 20 * u} ${base - 270 * u}L${tx + 10 * u} ${base - 420 * u}L${tx + 24 * u} ${base - 265 * u}L${tx + 120 * u} ${base - 360 * u}C${tx + 40 * u} ${base - 230 * u} ${tx + 20 * u} ${base - 140 * u} ${tx + 44 * u} ${base}Z`, '#4a2c22');
  const crown: readonly [number, number, number][] = [
    [0, -470, 190],
    [-180, -390, 140],
    [180, -400, 150],
    [-90, -510, 130],
    [110, -520, 120],
    [70, -370, 120],
  ];
  for (const [dx, dy, r] of crown) p.circle(tx + dx * u, base + dy * u, r * u, '#2f6b3f');
  for (const [dx, dy, r] of crown) p.circle(tx + (dx - 30) * u, base + (dy - 30) * u, r * 0.66 * u, '#438a49', 0.85);
  for (let index = 0; index < 55; index++) {
    const angle = p.between(0, TAU);
    const reach = Math.sqrt(p.random());
    const x = tx + Math.cos(angle) * reach * 290 * u;
    const y = base - 440 * u + Math.sin(angle) * reach * 180 * u;
    p.stroke(`M${x} ${y}q${5 * u} ${-18 * u} ${16 * u} ${-24 * u}`, '#274e2c', 2.5 * u);
    p.circle(x, y, 11 * u, '#d1253f');
    p.circle(x - 3 * u, y - 4 * u, 3 * u, '#ff9aa5');
  }
  dunes(p, h * 0.86, 50 * u, '#4f7f35');
  cyclists(p, fx - 170 * u, h * 0.835, 190 * u, '#22303a');
  dunes(p, h * 0.95, 60 * u, '#2f5a2e');
  for (let index = 0; index < 70; index++) {
    p.circle(p.between(0, w), h - p.between(0, 150 * u), 5 * u, index % 3 ? '#fff6dc' : '#f4c542', 0.85);
  }
};

const aurin: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#14062e'],
    [0.45, '#5b1668'],
    [0.66, '#ff3d8b'],
  ]);
  const horizon = h * 0.64;
  p.circle(fx, horizon - 190 * u, 250 * u, p.linear([[0, '#ffd166'], [1, '#ff2f7e']]));
  for (let index = 0; index < 7; index++) {
    p.rect(fx - 260 * u, horizon - (200 - index * 30) * u, 520 * u, (3 + index * 2) * u, '#8a1f70');
  }
  skyline(p, horizon, 260 * u, '#1a0933', '#35e0ff', 0.12);
  p.rect(0, horizon, w, h - horizon, p.linear([[0, '#2a0a45'], [1, '#07020f']]));
  for (let index = 0; index < 80; index++) {
    const x = p.between(0, w);
    p.rect(x, horizon + p.between(0, 90) * u, p.between(3, 9) * u, p.between(30, 200) * u, index % 3 ? '#ff3d8b' : '#35e0ff', p.between(0.08, 0.4));
  }
  const by = h * 0.8;
  p.stroke(`M${-40} ${by + 120 * u}C${fx - 420 * u} ${by + 90 * u} ${fx - 270 * u} ${by - 20 * u} ${fx - 120 * u} ${by - 28 * u}`, '#35e0ff', 30 * u, 0.28);
  p.stroke(`M${-40} ${by + 120 * u}C${fx - 420 * u} ${by + 90 * u} ${fx - 270 * u} ${by - 20 * u} ${fx - 120 * u} ${by - 28 * u}`, '#c9fbff', 7 * u);
  p.at(
    fx + 30 * u,
    by + 30 * u,
    u * 2.5,
    `<g fill="#05010c"><circle cx="-48" cy="-16" r="21"/><circle cx="54" cy="-16" r="21"/><path d="M-62 -34L-30 -46L2 -42L14 -56L38 -58L48 -48L40 -44L58 -20L48 -16L34 -36L20 -18L-14 -18L-36 -30L-66 -26Z"/><circle cx="24" cy="-88" r="13"/><path d="M-28 -48C-22 -68 -4 -82 14 -80L24 -68L44 -56L40 -50L16 -60L6 -46L20 -30L12 -20L-8 -44Z"/></g>
<g stroke="#ff3d8b" stroke-width="2" fill="none"><circle cx="-48" cy="-16" r="13"/><circle cx="54" cy="-16" r="13"/></g><path d="M29 -92L37 -89L35 -84L27 -85Z" fill="#35e0ff"/><circle cx="62" cy="-42" r="4" fill="#fff6c9"/>`,
  );
  beam(p, [fx + 185 * u, by - 75 * u], [w + 40, by - 190 * u], [w + 40, by + 10 * u], '#fff3b8', 0.55);
  rain(p, 210, '#d9d4ff');
  vignette(p, '#05010c', 0.5);
};

function reef(p: Paint, base: number, colors: readonly string[]): void {
  const { w, u } = p;
  const branch = (x: number, y: number, angle: number, length: number, width: number, color: string, depth: number) => {
    const ex = x + Math.sin(angle) * length;
    const ey = y - Math.cos(angle) * length;
    p.stroke(`M${x} ${y}L${ex} ${ey}`, color, width);
    p.circle(ex, ey, width * 0.62, color);
    if (depth === 0) return;
    branch(ex, ey, angle - p.between(0.35, 0.7), length * 0.76, width * 0.76, color, depth - 1);
    branch(ex, ey, angle + p.between(0.35, 0.7), length * 0.76, width * 0.76, color, depth - 1);
  };
  for (let index = 0; index < 11; index++) {
    const x = ((index + p.between(0.1, 0.9)) / 11) * w;
    const color = colors[index % colors.length] ?? '#ff7a59';
    if (index % 3 === 2) {
      for (let blob = 0; blob < 6; blob++) {
        p.ellipse(x + p.between(-50, 50) * u, base - p.between(0, 70) * u, p.between(34, 68) * u, p.between(28, 54) * u, color);
      }
    } else {
      branch(x, base + 30 * u, p.between(-0.3, 0.3), p.between(60, 105) * u, p.between(18, 30) * u, color, 3);
    }
  }
  dunes(p, base + 60 * u, 55 * u, '#042a3a');
}

function fish(p: Paint, x: number, y: number, size: number, color: string, angle: number, opacity = 1): void {
  p.at(
    x,
    y,
    size / 40,
    `<path d="M20 0C10 -12 -6 -10 -12 -2L-22 -9L-19 0L-22 9L-12 2C-6 10 10 12 20 0Z" fill="${color}" opacity="${opacity}"/>`,
    angle,
  );
}

function depths(p: Paint, top: string, middle: string, bottom: string, light: string): void {
  sky(p, [
    [0, top],
    [0.5, middle],
    [1, bottom],
  ]);
  for (let index = 0; index < 6; index++) {
    const x = p.fx + (index - 3) * 130 * p.u + p.between(-40, 40) * p.u;
    beam(p, [x, -30], [x - 210 * p.u + index * 30 * p.u, p.h * 0.85], [x - 80 * p.u + index * 40 * p.u, p.h * 0.85], light, p.between(0.2, 0.42));
  }
}

const korallenherz: Composition = (p) => {
  const { h, u, fx } = p;
  depths(p, '#8ff0e0', '#0e8f9e', '#05314a', '#eafff8');
  const hy = h * 0.55;
  glow(p, fx, hy, 430 * u, '#ff9a76', 0.75);
  p.at(
    fx,
    hy,
    u * 3.4,
    '<path d="M0 62C-24 44 -66 16 -68 -20C-70 -52 -30 -66 0 -30C30 -66 70 -52 68 -20C66 16 24 44 0 62Z" fill="#ff5d5d"/><path d="M0 46C-16 32 -48 10 -50 -18C-50 -40 -24 -46 0 -18" fill="none" stroke="#ffb199" stroke-width="5" stroke-linecap="round"/><path d="M2 56V16M2 30L-20 6M2 22L24 -4M-20 6L-36 4M-20 6L-22 -20M24 -4L26 -28M24 -4L46 -10" fill="none" stroke="#ffd0b8" stroke-width="4" stroke-linecap="round"/>',
  );
  diver(p, fx - 120 * u, h * 0.33, 270 * u, '#04202f', 22);
  for (let index = 0; index < 38; index++) {
    fish(p, fx + p.between(100, 460) * u, h * 0.26 + p.between(0, 230) * u, p.between(18, 34) * u, '#ffd166', p.between(150, 190));
  }
  reef(p, h * 0.77, ['#ff7a59', '#e8467c', '#ffb34d', '#9b4f96']);
};

const stroemung: Composition = (p) => {
  const { h, u, fx } = p;
  depths(p, '#3fb6d8', '#163a7a', '#080a2e', '#cfe8ff');
  const cx = fx;
  const cy = h * 0.5;
  for (let index = 0; index < 9; index++) {
    const r = (110 + index * 52) * u;
    p.stroke(
      `M${cx - r} ${cy}C${cx - r} ${cy - r * 0.95} ${cx + r} ${cy - r * 1.05} ${cx + r} ${cy - r * 0.05}S${cx - r * 0.2} ${cy + r * 0.9} ${cx - r * 0.55} ${cy + r * 0.35}`,
      index % 2 ? '#56e0e0' : '#8a7bff',
      (16 - index) * u,
      0.55 - index * 0.04,
    );
  }
  for (let index = 0; index < 150; index++) {
    const turn = index / 150;
    const angle = turn * TAU * 2.4;
    const r = (90 + turn * 340) * u + p.between(-22, 22) * u;
    fish(p, cx + Math.cos(angle) * r, cy + Math.sin(angle) * r * 0.82, (16 + turn * 22) * u, turn > 0.6 ? '#0a1140' : '#dff6ff', (angle * 180) / Math.PI + 90, 0.9);
  }
  glow(p, cx, cy, 170 * u, '#b9a6ff', 0.95);
  p.circle(cx, cy, 30 * u, '#f3efff');
  diver(p, cx + 10 * u, cy + 150 * u, 150 * u, '#050828', -50);
  ridge(p, h * 0.95, 260 * u, '#050726', 0.8);
};

const lotte: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#3d9be0'],
    [0.75, '#cdeeff'],
  ]);
  for (const [x, y, s] of [[0.14, 0.24, 1], [0.84, 0.33, 1.3], [0.55, 0.13, 0.7]] as const) {
    for (const [dx, dy, r] of [[0, 0, 60], [60, 14, 44], [-62, 18, 38], [20, -28, 46]] as const) {
      p.circle(w * x + dx * u * s, h * y + dy * u * s, r * u * s, '#ffffff', 0.92);
    }
  }
  const ground = h * 0.76;
  const box = (dx: number, width: number, height: number, color: string) => {
    const x = fx + dx * u;
    p.rect(x, ground - height * u, width * u, height * u, color);
    p.rect(x + width * u * 0.46, ground - height * u, width * u * 0.08, height * u * 0.28, '#d9b36c', 0.9);
    for (let index = 0; index < width / 34; index++) {
      p.rect(x + index * 34 * u, ground - (height + 24) * u, 20 * u, 26 * u, color);
    }
  };
  box(-300, 150, 410, '#c99457');
  box(150, 150, 470, '#c99457');
  box(-160, 320, 270, '#dcab6c');
  for (const [dx, height, color] of [[-225, 410, '#e0556b'], [225, 470, '#e0556b'], [0, 300, '#f2a93b']] as const) {
    const x = fx + dx * u;
    const top = ground - (height + 24) * u;
    p.poly([[x - 96 * u, top + 4 * u], [x, top - 170 * u], [x + 96 * u, top + 4 * u]], color);
    p.stroke(`M${x} ${top - 165 * u}v${-70 * u}`, '#5b4332', 5 * u);
    p.poly([[x, top - 235 * u], [x + 74 * u, top - 214 * u], [x, top - 193 * u]], '#e0556b');
  }
  p.path(`M${fx - 62 * u} ${ground}v${-110 * u}a${62 * u} ${62 * u} 0 0 1 ${124 * u} 0v${110 * u}Z`, '#6b4a33');
  for (const [dx, dy] of [[-250, -290], [-220, -200], [205, -330], [235, -230], [-90, -180], [70, -180]] as const) {
    p.rect(fx + dx * u, ground + dy * u, 40 * u, 52 * u, '#5b7fb3');
    p.stroke(`M${fx + (dx + 20) * u} ${ground + dy * u}v${52 * u}M${fx + dx * u} ${ground + (dy + 26) * u}h${40 * u}`, '#fff3da', 4 * u);
  }
  p.rect(0, ground, w, h - ground, '#6f7783');
  for (let index = -4; index < 6; index++) {
    p.poly([[fx + index * 210 * u, ground + 60 * u], [fx + index * 210 * u + 16 * u, ground + 60 * u], [fx + index * 330 * u + 30 * u, h], [fx + index * 330 * u, h]], '#f4f1e6', 0.8);
  }
  person(p, fx - 20 * u, ground + 130 * u, 230 * u, '#6d2e7a', 'dress');
  p.path(`M${fx - 130 * u} ${ground - 90 * u}q${80 * u} ${-100 * u} ${175 * u} ${-10 * u}q${-22 * u} ${-20 * u} ${-44 * u} 0q${-22 * u} ${-20 * u} ${-44 * u} 0q${-22 * u} ${-20 * u} ${-44 * u} 4q${-22 * u} ${-18 * u} ${-43 * u} ${6 * u}Z`, '#f2a93b');
  p.stroke(`M${fx - 43 * u} ${ground - 120 * u}L${fx - 38 * u} ${ground - 5 * u}`, '#3b2a44', 6 * u);
  person(p, fx + 160 * u, ground + 150 * u, 140 * u, '#c23b4f', 'child');
  person(p, fx + 250 * u, ground + 120 * u, 120 * u, '#1f6f6a', 'child', true);
};

const nordpass: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#33567e'],
    [0.6, '#b9d3e6'],
  ]);
  const summit: Point = [fx + 70 * u, h * 0.27];
  p.poly([[fx - 700 * u, h * 0.86], [fx - 330 * u, h * 0.5], [fx - 210 * u, h * 0.52], summit, [fx + 190 * u, h * 0.4], [fx + 260 * u, h * 0.39], [fx + 720 * u, h * 0.86]], '#eef5fa');
  p.poly([summit, [fx + 190 * u, h * 0.4], [fx + 260 * u, h * 0.39], [fx + 720 * u, h * 0.86], [fx + 210 * u, h * 0.86], [fx + 150 * u, h * 0.62], [fx + 60 * u, h * 0.52], [fx + 110 * u, h * 0.42]], '#7ea3c4');
  p.poly([[fx - 330 * u, h * 0.5], [fx - 210 * u, h * 0.52], [fx - 250 * u, h * 0.66], [fx - 330 * u, h * 0.62]], '#7ea3c4');
  p.poly([summit, [fx + 80 * u, h * 0.36], [fx + 20 * u, h * 0.42], [fx + 10 * u, h * 0.36]], '#c5dbeb');
  fog(p, h * 0.66, 170 * u, '#e8f1f8', 0.75);
  const slope: readonly Point[] = [[-40, h * 0.9], [w * 0.3, h * 0.82], [w * 0.62, h * 0.76], [w + 40, h * 0.66], [w + 40, h], [-40, h]];
  p.poly(slope, '#1c3654');
  p.stroke(`M-40 ${h * 0.9}L${w * 0.3} ${h * 0.82}L${w * 0.62} ${h * 0.76}L${w + 40} ${h * 0.66}`, '#f4f9fc', 14 * u);
  const spots: readonly Point[] = [[fx - 280 * u, 0], [fx - 130 * u, 0], [fx + 20 * u, 0], [fx + 165 * u, 0], [fx + 300 * u, 0]];
  const onSlope = (x: number) =>
    x < w * 0.3
      ? h * 0.9 - ((x + 40) / (w * 0.3 + 40)) * h * 0.08
      : x < w * 0.62
        ? h * 0.82 - ((x - w * 0.3) / (w * 0.32)) * h * 0.06
        : h * 0.76 - ((x - w * 0.62) / (w * 0.38 + 40)) * h * 0.1;
  p.stroke(`M${spots.map(([x]) => `${x} ${onSlope(x) - 30 * u}`).join('L')}`, '#e02f2f', 4 * u);
  for (const [x] of spots) person(p, x, onSlope(x) - 4 * u, 82 * u, '#d62828', 'case', true);
  flakes(p, 240);
};

const stunden: Composition = (p) => {
  const { h, u, fx } = p;
  sky(p, [
    [0, '#1d0f33'],
    [0.6, '#4a2156'],
    [1, '#1a0b27'],
  ]);
  const gear = (x: number, y: number, r: number, color: string, opacity: number) => {
    const teeth = Math.round(r / 11);
    let d = '';
    for (let index = 0; index < teeth * 2; index++) {
      const radius = (index % 2 ? r * 0.86 : r) * u;
      const a = (index / (teeth * 2)) * TAU;
      const b = ((index + 0.7) / (teeth * 2)) * TAU;
      d += `${index ? 'L' : 'M'}${x + Math.cos(a) * radius} ${y + Math.sin(a) * radius}L${x + Math.cos(b) * radius} ${y + Math.sin(b) * radius}`;
    }
    p.path(`${d}Z`, color, opacity);
    p.circle(x, y, r * 0.58 * u, '#2b1340', opacity);
    for (let index = 0; index < 5; index++) {
      const a = (index / 5) * Math.PI;
      p.stroke(`M${x - Math.cos(a) * r * 0.6 * u} ${y - Math.sin(a) * r * 0.6 * u}L${x + Math.cos(a) * r * 0.6 * u} ${y + Math.sin(a) * r * 0.6 * u}`, color, r * 0.07 * u, opacity);
    }
    p.circle(x, y, r * 0.16 * u, color, opacity);
  };
  gear(fx - 400 * u, h * 0.3, 180, '#8d5a9e', 0.5);
  gear(fx + 420 * u, h * 0.62, 240, '#8d5a9e', 0.45);
  gear(fx + 350 * u, h * 0.27, 100, '#c89b4a', 0.55);
  const cy = h * (p.h > p.w ? 0.49 : 0.45);
  glow(p, fx, cy, 560 * u, '#ffcf7a', 0.55);
  p.circle(fx, cy, 340 * u, '#c89b4a');
  p.circle(fx, cy, 310 * u, p.radial([[0, '#fff6d8'], [1, '#e9c886']]));
  for (let index = 0; index < 60; index++) {
    const a = (index / 60) * TAU;
    const long = index % 5 === 0;
    p.stroke(`M${fx + Math.cos(a) * 292 * u} ${cy + Math.sin(a) * 292 * u}L${fx + Math.cos(a) * (long ? 248 : 272) * u} ${cy + Math.sin(a) * (long ? 248 : 272) * u}`, '#3a1d3e', (long ? 9 : 3) * u);
  }
  p.stroke(`M${fx} ${cy}L${fx - 150 * u} ${cy - 85 * u}`, '#2b1230', 20 * u);
  p.stroke(`M${fx} ${cy}L${fx + 115 * u} ${cy - 215 * u}`, '#2b1230', 12 * u);
  p.circle(fx, cy, 22 * u, '#2b1230');
  for (let index = 0; index < 26; index++) {
    const x = fx + p.between(-470, 470) * u;
    const y = p.between(h * (p.h > p.w ? 0.24 : 0.08), h * 0.72);
    if (Math.hypot(x - fx, y - cy) < 370 * u) continue;
    const r = p.between(9, 30) * u;
    p.circle(x, y, r, '#f0d79a', 0.85);
    p.stroke(`M${x} ${y - r * 0.6}V${y}L${x + r * 0.45} ${y}`, '#3a1d3e', r * 0.14);
  }
  p.path(`M-20 ${h * 0.8}H${p.w + 20}V${h}H-20Z`, '#12071c');
  for (let row = 0; row < 2; row++) {
    for (let x = 0; x < p.w; x += p.between(46, 80) * u) {
      const height = p.between(36, 74) * u;
      p.rect(x, h * 0.8 + (row * 120 + 90) * u - height, 34 * u, height, row ? '#2a1438' : '#3a1d4a');
    }
    p.rect(0, h * 0.8 + (row * 120 + 90) * u, p.w, 8 * u, '#6b4a2a');
  }
  person(p, fx, h * 0.803, 130 * u, '#12071c', 'child');
};

const erlengrund: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#050c0b'],
    [0.55, '#1d3b33'],
    [0.75, '#6d8a72'],
  ]);
  moon(p, fx - 250 * u, h * 0.22, 70 * u, '#d8e6c8');
  pines(p, h * 0.66, 30, 330 * u, '#122822');
  fog(p, h * 0.66, 180 * u, '#9dbda2', 0.45);
  const base = h * 0.75;
  p.at(
    fx,
    base,
    u * 3,
    `<path d="M-76 0L-72 -82L-86 -78L-12 -158L8 -144L14 -176L30 -174L28 -130L80 -78L68 -80L74 0Z" fill="#050b09"/>
<rect x="-10" y="-112" width="20" height="28" fill="#ffd36b"/><path d="M0 -112V-84M-10 -99H10" stroke="#3a2a0c" stroke-width="2.4"/><circle cx="3" cy="-102" r="4" fill="#1a1206"/><path d="M-3 -84q0 -14 6 -14t6 14Z" fill="#1a1206"/>
<g fill="#16251f"><rect x="-54" y="-60" width="20" height="28"/><rect x="34" y="-60" width="20" height="28"/><path d="M-12 0V-42Q0 -54 12 -42V0Z"/></g>`,
  );
  glow(p, fx, base - 294 * u, 190 * u, '#ffcb5c', 0.55);
  p.rect(0, base, w, h - base, '#040807');
  bareTree(p, fx - 400 * u, base + 70 * u, 760 * u, '#030605', 0.12);
  bareTree(p, fx + 420 * u, base + 40 * u, 620 * u, '#030605', -0.18);
  for (const [dx, dy, s] of [[-180, -560, 50], [-90, -610, 34], [250, -500, 42]] as const) {
    gull(p, fx + dx * u, base + dy * u, s * u, '#030605');
  }
  fog(p, base + 60 * u, 140 * u, '#6d8a72', 0.3);
  vignette(p, '#000000', 0.55);
};

const tango: Composition = (p) => {
  const { w, h, u, fx } = p;
  p.fill('#120d16');
  const cy = h * 0.47;
  p.circle(fx, cy, 390 * u, '#d7263d');
  p.circle(fx, cy, 390 * u, p.linear([[0, '#ff8a5c', 0.55], [0.7, '#d7263d', 0]]));
  const floor = h * 0.72;
  skyline(p, floor, 190 * u, '#120d16', '#f4b860', 0.09);
  p.rect(0, floor, w, h - floor, '#120d16');
  p.ellipse(fx, floor + 12 * u, 330 * u, 36 * u, '#f4b860', 0.22);
  dancers(p, fx - 10 * u, floor + 14 * u, 520 * u, '#07040a', '#07040a');
  const lx = fx + 390 * u;
  p.stroke(`M${lx} ${floor + 20 * u}V${floor - 560 * u}q0 ${-60 * u} ${-66 * u} ${-60 * u}`, '#e8d9b8', 9 * u);
  glow(p, lx - 76 * u, floor - 606 * u, 150 * u, '#ffdc8a', 0.85);
  p.circle(lx - 76 * u, floor - 608 * u, 20 * u, '#fff2c4');
  for (let index = 0; index < 8; index++) {
    p.rect(0, floor + (50 + index * 34) * u, w, 2 * u, '#d7263d', 0.35 - index * 0.04);
  }
  stars(p, 40, h * 0.2, '#f4e3c1');
};

const pim: Composition = (p) => {
  const { w, h, u, fx } = p;
  p.fill('#ffd873');
  p.circle(w * 0.18, h * 0.3, 130 * u, '#fff1c2');
  const paper = (base: number, height: number, color: string) => {
    const seed = p.between(0, 1000);
    const d = `M-40 ${base}C${w * 0.2} ${base - height - seed * 0.02} ${w * 0.35} ${base + height * 0.4} ${w * 0.55} ${base - height * 0.3}S${w * 0.85} ${base - height} ${w + 40} ${base - height * 0.2}V${h + 40}H-40Z`;
    p.path(d, '#000000', 0.16, `transform="translate(0 ${-10 * u})"`);
    p.path(d, color);
  };
  paper(h * 0.66, 190 * u, '#f49d6e');
  paper(h * 0.74, 150 * u, '#5bb3a5');
  paper(h * 0.83, 110 * u, '#2f7f8f');
  const dx = fx + 70 * u;
  const dy = h * 0.36;
  const facets: readonly [readonly Point[], string][] = [
    [[[-300, 30], [-110, -40], [-60, 40]], '#e8503a'],
    [[[-110, -40], [40, -20], [-60, 40]], '#ff7356'],
    [[[-40, -30], [-150, -250], [60, -70]], '#fff7e6'],
    [[[-40, -30], [60, -70], [40, -20]], '#e9dcc0'],
    [[[40, -20], [150, -110], [120, 20]], '#ff7356'],
    [[[40, -20], [120, 20], [-60, 40]], '#c93b2b'],
    [[[150, -110], [250, -96], [172, -66]], '#e8503a'],
    [[[0, 0], [110, -230], [110, -40]], '#fbefd2'],
    [[[-300, 30], [-200, 34], [-260, 90]], '#c93b2b'],
  ];
  for (const [points, color] of facets) {
    p.poly(points.map(([x, y]) => [dx + x * u, dy + y * u] as const), color);
  }
  p.circle(dx + 185 * u, dy - 92 * u, 8 * u, '#22303a');
  const childX = fx - 230 * u;
  const childY = h * 0.805;
  p.stroke(`M${dx - 60 * u} ${dy + 40 * u}C${dx - 40 * u} ${dy + 260 * u} ${childX + 260 * u} ${childY - 260 * u} ${childX + 33 * u} ${childY - 128 * u}`, '#22303a', 4 * u);
  person(p, childX, childY, 210 * u, '#22303a', 'child');
  for (let index = 0; index < 5; index++) {
    const x = fx + (-120 + index * 90) * u;
    const y = h * 0.85 + Math.sin(index) * 14 * u;
    p.rect(x, y, 78 * u, 40 * u, index === 4 ? '#e8503a' : '#fff1c2', 1, `rx="${8 * u}"`);
    p.circle(x + 18 * u, y + 42 * u, 11 * u, '#22303a');
    p.circle(x + 60 * u, y + 42 * u, 11 * u, '#22303a');
  }
  p.stroke(`M0 ${h * 0.85 + 66 * u}C${w * 0.3} ${h * 0.85 + 46 * u} ${w * 0.7} ${h * 0.85 + 70 * u} ${w} ${h * 0.85 + 44 * u}`, '#22303a', 5 * u);
};

const umlaufbahn: Composition = (p) => {
  const { w, h, u, fx } = p;
  p.fill('#02030a');
  stars(p, 260, h);
  const r = 1500 * u;
  const top = h * 0.66;
  const cy = top + r;
  p.circle(fx, cy, r * 1.07, p.radial([[0.88, '#2f8cff', 0.9], [1, '#2f8cff', 0]]));
  p.circle(fx, cy, r, p.linear([[0, '#3aa0ff'], [0.12, '#0f4a9a'], [0.4, '#04132e']]));
  p.clipped(`<circle cx="${fx}" cy="${cy}" r="${r}"/>`, () => {
    for (let index = 0; index < 60; index++) {
      p.ellipse(fx + p.between(-700, 700) * u, top + p.between(30, 420) * u, p.between(30, 150) * u, p.between(4, 16) * u, '#dceeff', p.between(0.1, 0.45));
    }
  });
  p.stroke(`M${fx - r} ${cy}A${r} ${r} 0 0 1 ${fx + r} ${cy}`, '#bfe4ff', 4 * u);
  const ringY = h * (p.h > p.w ? 0.44 : 0.37);
  glow(p, fx, ringY, 300 * u, '#2f8cff', 0.4);
  p.ellipse(fx, ringY, 250 * u, 250 * u, 'none', 1, `stroke="#e8eef8" stroke-width="${26 * u}"`);
  p.ellipse(fx, ringY, 222 * u, 222 * u, 'none', 0.5, `stroke="#8aa3c8" stroke-width="${6 * u}"`);
  for (let index = 0; index < 28; index++) {
    const a = (index / 28) * TAU;
    p.circle(fx + Math.cos(a) * 250 * u, ringY + Math.sin(a) * 250 * u, 5 * u, index % 9 === 0 ? '#ff5a3c' : '#31507e');
  }
  for (let index = 0; index < 4; index++) {
    const a = (index / 4) * TAU + 0.4;
    p.stroke(`M${fx + Math.cos(a) * 60 * u} ${ringY + Math.sin(a) * 60 * u}L${fx + Math.cos(a) * 240 * u} ${ringY + Math.sin(a) * 240 * u}`, '#c3d2ea', 12 * u);
  }
  p.circle(fx, ringY, 66 * u, '#e8eef8');
  p.circle(fx, ringY, 34 * u, '#0a1733');
  p.circle(fx + 10 * u, ringY - 10 * u, 9 * u, '#8fd0ff');
  const ax = fx + 190 * u;
  const ay = h * 0.59;
  p.stroke(`M${fx + 40 * u} ${ringY + 52 * u}C${fx - 100 * u} ${ay + 60 * u} ${fx + 80 * u} ${ay + 40 * u} ${ax - 6 * u} ${ay - 40 * u}`, '#dfe8f5', 3.5 * u);
  astronaut(p, ax, ay, 110 * u, '#f2f5fa', '#0f4a9a', 24);
  beam(p, [w + 40, -40], [fx - 100 * u, h * 0.5], [fx + 100 * u, h * 0.7], '#9fc8ff', 0.16);
};

const kartografin: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#e9dcba'],
    [0.62, '#cfd8c4'],
    [1, '#5f8f8d'],
  ]);
  for (let group = 0; group < 4; group++) {
    const cx = [fx - 320 * u, fx + 330 * u, fx - 60 * u, fx + 180 * u][group] ?? fx;
    const cy = [h * 0.18, h * 0.3, h * 0.42, h * 0.1][group] ?? 0;
    const phase = p.between(0, TAU);
    for (let level = 1; level < 8; level++) {
      let d = '';
      for (let step = 0; step <= 60; step++) {
        const a = (step / 60) * TAU;
        const r = level * 26 * u * (1 + 0.18 * Math.sin(a * 3 + phase) + 0.09 * Math.sin(a * 7 + level));
        d += `${step ? 'L' : 'M'}${cx + Math.cos(a) * r} ${cy + Math.sin(a) * r * 0.75}`;
      }
      p.stroke(`${d}Z`, '#8a6f45', 2 * u, 0.4);
    }
  }
  const rose = { x: fx + 260 * u, y: h * 0.25 };
  for (let index = 0; index < 16; index++) {
    const a = (index / 16) * TAU - Math.PI / 2;
    const long = (index % 4 === 0 ? 150 : index % 2 === 0 ? 100 : 62) * u;
    p.poly([[rose.x, rose.y], [rose.x + Math.cos(a - 0.2) * 24 * u, rose.y + Math.sin(a - 0.2) * 24 * u], [rose.x + Math.cos(a) * long, rose.y + Math.sin(a) * long]], '#9c3b2b');
    p.poly([[rose.x, rose.y], [rose.x + Math.cos(a + 0.2) * 24 * u, rose.y + Math.sin(a + 0.2) * 24 * u], [rose.x + Math.cos(a) * long, rose.y + Math.sin(a) * long]], '#24434a');
  }
  p.circle(rose.x, rose.y, 112 * u, 'none', 0.8, `stroke="#24434a" stroke-width="${3 * u}"`);
  const sea = h * 0.66;
  ridge(p, sea, 190 * u, '#5d8a86', 0.6, 0.8);
  fog(p, sea - 30 * u, 120 * u, '#eee6cd', 0.9);
  water(p, sea, '#40767a', '#173840', '#e9dcba');
  sailboat(p, fx + 120 * u, sea + 70 * u, 170 * u, '#162c33', '#f3e8c9');
  p.path(`M-20 ${h * 0.7}L${fx - 250 * u} ${h * 0.72}L${fx - 120 * u} ${h * 0.75}L${fx - 170 * u} ${h * 0.82}L${fx - 100 * u} ${h}H-20Z`, '#102329');
  person(p, fx - 215 * u, h * 0.727, 210 * u, '#102329', 'cloak');
  const lamp = { x: fx - 165 * u, y: h * 0.727 - 105 * u };
  p.stroke(`M${lamp.x - 30 * u} ${lamp.y - 30 * u}L${lamp.x} ${lamp.y - 16 * u}`, '#102329', 8 * u);
  glow(p, lamp.x, lamp.y, 110 * u, '#ffc560', 0.95);
  p.rect(lamp.x - 9 * u, lamp.y - 16 * u, 18 * u, 28 * u, '#ffe3a0');
  if (w > h) vignette(p, '#2b2414', 0.3);
};

const asphalt: Composition = (p) => {
  const { w, h, u, fx } = p;
  const horizon = h * 0.57;
  sky(p, [
    [0, '#37507d'],
    [0.3, '#c2668a'],
    [0.5, '#ff9466'],
    [0.57, '#ffd58a'],
  ]);
  p.circle(fx, horizon, 170 * u, '#fff0b8');
  ridge(p, horizon + 6 * u, 70 * u, '#8e4f70', 0.4);
  p.rect(0, horizon, w, h - horizon, p.linear([[0, '#d9785c'], [1, '#6e3550']]));
  p.poly([[fx - 16 * u, horizon], [fx + 16 * u, horizon], [fx + 520 * u, h], [fx - 520 * u, h]], '#35243e');
  for (let index = 0; index < 8; index++) {
    const t = (index / 8) ** 1.7;
    const t2 = t + 0.05 + t * 0.03;
    const y1 = horizon + (h - horizon) * t;
    const y2 = horizon + (h - horizon) * Math.min(1, t2);
    p.poly([[fx - (1 + t * 9) * u, y1], [fx + (1 + t * 9) * u, y1], [fx + (1 + t2 * 9) * u, y2], [fx - (1 + t2 * 9) * u, y2]], '#ffd58a');
  }
  for (let index = 0; index < 6; index++) {
    const t = (index / 6) ** 1.6;
    const x = fx - (60 + t * 620) * u;
    const y = horizon + t * 330 * u;
    const height = (60 + t * 520) * u;
    p.stroke(`M${x} ${y}V${y - height}M${x - height * 0.09} ${y - height * 0.92}h${height * 0.18}`, '#2a1a33', (2 + t * 14) * u);
    p.stroke(`M${x} ${y - height * 0.92}Q${(x + fx) / 2} ${horizon - height * 0.45} ${fx - 40 * u} ${horizon - 58 * u}`, '#2a1a33', (1 + t * 2) * u, 0.7);
  }
  p.at(
    fx + 120 * u,
    h * 0.77,
    u * 2,
    `<g fill="#171020"><path d="M-72 -16L-72 -44Q-70 -52 -58 -54L-42 -86Q-38 -92 -28 -92L40 -92Q50 -92 54 -84L66 -54Q78 -50 78 -40L78 -16Z"/><rect x="-62" y="-20" width="22" height="24" rx="4"/><rect x="44" y="-20" width="22" height="24" rx="4"/><rect x="-44" y="-104" width="78" height="12" rx="3"/></g>
<path d="M-34 -84L-46 -58L-4 -58L-4 -84ZM4 -84L4 -58L48 -58L38 -84Z" fill="#c2668a"/><g fill="#171020"><circle cx="-20" cy="-66" r="9"/><circle cx="22" cy="-68" r="9"/></g><rect x="-66" y="-38" width="18" height="10" fill="#ff4d4d"/><rect x="54" y="-38" width="18" height="10" fill="#ff4d4d"/><rect x="-16" y="-34" width="36" height="12" fill="#fff0b8"/>`,
  );
  for (const [dx, dy, s, o] of [[-280, -360, 150, 1], [-90, -470, 90, 0.9], [240, -400, 120, 1], [360, -300, 60, 0.8], [-360, -250, 54, 0.8]] as const) {
    gull(p, fx + dx * u, horizon + dy * u, s * u, '#fff7ea', o);
  }
};

const glasbucht: Composition = (p) => {
  const { w, h, u, fx } = p;
  const mirror = h * 0.56;
  sky(p, [
    [0, '#dfeeea'],
    [0.4, '#a9d0cc'],
    [0.56, '#eef6f1'],
  ]);
  p.circle(fx - 200 * u, h * 0.3, 95 * u, '#fbfdf7');
  p.rect(0, mirror, w, h - mirror, p.linear([[0, '#b9d8d3'], [0.5, '#3d7079'], [1, '#102c38']]));
  ridge(p, mirror, 110 * u, '#6b9a9c', 0.4, 0.75);
  p.rect(0, mirror, w, h - mirror, p.linear([[0, '#b9d8d3'], [0.5, '#3d7079'], [1, '#102c38']]));
  const cliff = (flip: number, color: string) =>
    p.path(`M${fx + 40 * u} ${mirror}L${fx + 110 * u} ${mirror - 44 * u * flip}L${fx + 230 * u} ${mirror - 66 * u * flip}L${fx + 420 * u} ${mirror - 50 * u * flip}L${fx + 560 * u} ${mirror}Z`, color);
  cliff(1, '#1d4650');
  lighthouse(p, fx + 230 * u, mirror - 62 * u, 300 * u, '#f7fbf8', '#1d4650', '#ffd46b');
  glow(p, fx + 230 * u, mirror - 62 * u - 254 * u, 90 * u, '#ffd46b', 0.8);
  p.add('<g opacity="0.55">');
  cliff(-1, '#08222c');
  p.add('</g>');
  // Das Spiegelbild zeigt, was am Ufer fehlt: ein Haus mit Licht.
  p.at(
    fx - 170 * u,
    mirror,
    u * 2.5,
    '<g opacity="0.82"><path d="M-48 0L-48 50L0 92L48 50L48 0ZM20 72h14v-24h-14z" fill="#08222c"/><path d="M-30 14h18v22h-18zM12 14h18v22H12z" fill="#ffd46b"/></g>',
  );
  person(p, fx - 40 * u, mirror, 92 * u, '#12333d', 'dress');
  p.at(fx - 40 * u, mirror, u * 0.92, '<g opacity="0.45"><path d="M-3 0L-3 20L-20 20Q0 32 20 20L3 20L3 0ZM-9 46L-13 76Q0 86 13 76L9 46Z" fill="#08222c"/><circle cx="0" cy="88" r="8" fill="#08222c"/><path d="M-7 26L-10 48L10 48L7 26Z" fill="#08222c"/></g>');
  for (let index = 0; index < 26; index++) {
    const t = p.random();
    const y = mirror + 14 * u + t * (h - mirror);
    p.rect(p.between(0, w), y, p.between(50, 280) * u, (1 + t * 3) * u, '#eef6f1', 0.3 * (1 - t));
  }
  p.rect(0, mirror - u, w, 2 * u, '#eef6f1', 0.8);
  p.ellipse(fx - 40 * u, h * 0.73, 130 * u, 17 * u, 'none', 0.5, `stroke="#dfeeea" stroke-width="${3 * u}"`);
  p.ellipse(fx - 40 * u, h * 0.73, 230 * u, 30 * u, 'none', 0.25, `stroke="#dfeeea" stroke-width="${2 * u}"`);
};

const frequenz: Composition = (p) => {
  const { h, u, fx } = p;
  sky(p, [
    [0, '#020d0e'],
    [0.55, '#0c3b37'],
    [0.78, '#2f7a62'],
  ]);
  stars(p, 200, h * 0.6, '#d9fff0');
  const source = { x: fx + 150 * u, y: h * 0.43 };
  for (let index = 1; index < 16; index++) {
    p.circle(source.x, source.y, index * 62 * u, 'none', Math.max(0.05, 0.75 - index * 0.05), `stroke="#c6ff4a" stroke-width="${(index % 4 === 0 ? 7 : 2.5) * u}" ${index % 5 === 3 ? `stroke-dasharray="${40 * u} ${26 * u}"` : ''}`);
  }
  glow(p, source.x, source.y, 130 * u, '#e9ffb0', 0.9);
  p.circle(source.x, source.y, 13 * u, '#f7ffdc');
  ridge(p, h * 0.73, 160 * u, '#072422', 0.4);
  const dish = (x: number, y: number, s: number, color: string) => {
    p.at(
      x,
      y,
      u * s,
      `<g fill="${color}"><path d="M-30 0L-10 -96L10 -96L30 0L18 0L0 -60L-18 0Z"/><path d="M-106 -176C-92 -96 -6 -56 72 -88C76 -90 74 -96 70 -94C-6 -90 -74 -120 -106 -176Z"/></g><path d="M-106 -176C-92 -96 -6 -56 72 -88C-2 -76 -84 -112 -106 -176Z" fill="${color}"/><path d="M-106 -176C-78 -118 -4 -90 72 -90M-58 -126L22 -186L42 -100M22 -186L-20 -96" stroke="${color}" stroke-width="3.4" fill="none"/><circle cx="23" cy="-188" r="7" fill="#c6ff4a"/>`,
    );
  };
  dish(fx - 270 * u, h * 0.78, 1.5, '#041a19');
  dish(fx - 40 * u, h * 0.81, 2.6, '#02100f');
  dish(fx + 330 * u, h * 0.77, 1.1, '#041a19');
  p.path(`M-20 ${h * 0.8}Q${fx} ${h * 0.775} ${p.w + 20} ${h * 0.81}V${h}H-20Z`, '#02100f');
  person(p, fx + 170 * u, h * 0.81, 100 * u, '#020707', 'coat');
  p.rect(fx + 190 * u, h * 0.81 - 62 * u, 10 * u, 6 * u, '#c6ff4a');
  p.stroke(`M0 ${h * 0.9}H${fx - 250 * u}l${20 * u} ${-40 * u}l${20 * u} ${80 * u}l${20 * u} ${-40 * u}H${fx + 40 * u}l${20 * u} ${-70 * u}l${20 * u} ${120 * u}l${20 * u} ${-50 * u}H${p.w}`, '#c6ff4a', 2.5 * u, 0.45);
};

const kleingarten: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#ff8f6b'],
    [0.6, '#ffc9a3'],
  ]);
  const hut = (dx: number, color: string, roof: string) => {
    const x = fx + dx * u;
    const y = h * 0.66;
    p.rect(x - 80 * u, y - 120 * u, 160 * u, 130 * u, color);
    p.poly([[x - 100 * u, y - 115 * u], [x, y - 205 * u], [x + 100 * u, y - 115 * u]], roof);
    p.rect(x - 52 * u, y - 88 * u, 42 * u, 40 * u, '#fdf0d5');
    p.rect(x + 14 * u, y - 80 * u, 40 * u, 80 * u, roof);
  };
  hut(-350, '#4d8c7a', '#2c5449');
  hut(360, '#e3b23c', '#8d4b32');
  const hedge = h * 0.66;
  const bush = (color: string, dy: number, r: number) => {
    for (let x = -20; x < w + 40; x += r * 1.1 * u) {
      p.circle(x, hedge + dy * u, (r + p.between(-8, 8)) * u, color);
    }
    p.rect(0, hedge + dy * u, w, h, color);
  };
  bush('#3f8f4a', 0, 46);
  bush('#2c6e3b', 90, 38);
  p.rect(0, h * 0.79, w, h, '#8bbd4b');
  for (let index = 0; index < 9; index++) {
    p.rect(0, h * 0.79 + index * index * 6 * u + 8 * u, w, (6 + index * 3) * u, '#79ab3f');
  }
  const base = h * 0.82;
  p.ellipse(fx, base + 6 * u, 190 * u, 30 * u, '#1d4628', 0.45);
  p.rect(fx - 130 * u, base - 90 * u, 260 * u, 96 * u, '#f4ead2');
  p.rect(fx - 155 * u, base - 110 * u, 310 * u, 28 * u, '#fff8e7');
  rays(p, fx, base - 290 * u, 24, 340 * u, '#fff3c0', 0.3);
  p.at(
    fx,
    base - 110 * u,
    u * 3.2,
    `<g fill="#f5c542"><path d="M-30 -62Q-6 -120 8 -132Q6 -108 30 -62Z"/><circle cx="0" cy="-50" r="17"/><path d="M-19 -46Q-22 -14 0 4Q22 -14 19 -46Q0 -34 -19 -46Z"/><path d="M-26 -28Q-44 -6 -34 0L-28 -16L-22 0L22 0L28 -16L34 0Q44 -6 26 -28Q0 -10 -26 -28Z"/></g><g fill="#b9861b"><circle cx="-6" cy="-52" r="2.4"/><circle cx="6" cy="-52" r="2.4"/><circle cx="0" cy="-45" r="4"/></g>`,
  );
  for (const [dx, color] of [[-330, '#c23b4f'], [330, '#35508f']] as const) {
    person(p, fx + dx * u, h * 0.86, 230 * u, color, dx < 0 ? 'dress' : 'coat');
  }
  p.stroke(`M${fx - 250 * u} ${h * 0.86 - 120 * u}l${70 * u} ${-40 * u}`, '#c23b4f', 9 * u);
  p.circle(fx + 260 * u, h * 0.4, 36 * u, '#35508f', 0.9);
  p.stroke(`M${fx + 205 * u} ${h * 0.4 - 22 * u}h${110 * u}M${fx + 190 * u} ${h * 0.4 - 26 * u}h${40 * u}M${fx + 290 * u} ${h * 0.4 - 26 * u}h${40 * u}`, '#35508f', 8 * u);
};

const aschewind: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#221c1b'],
    [0.45, '#7a3323'],
    [0.68, '#e0703a'],
  ]);
  p.circle(fx + 90 * u, h * 0.5, 215 * u, '#ffdf9e');
  glow(p, fx + 90 * u, h * 0.5, 480 * u, '#ff9a4a', 0.5);
  ridge(p, h * 0.66, 130 * u, '#54302a', 0.5);
  ridge(p, h * 0.72, 90 * u, '#33201f', 0.6);
  p.path(`M-20 ${h * 0.75}Q${fx} ${h * 0.72} ${w + 20} ${h * 0.76}V${h}H-20Z`, '#161110');
  bareTree(p, fx - 330 * u, h * 0.745, 520 * u, '#161110', -0.1);
  person(p, fx + 60 * u, h * 0.745, 330 * u, '#120d0c', 'hat');
  p.stroke(`M${fx + 30 * u} ${h * 0.745 - 250 * u}L${fx + 135 * u} ${h * 0.745 - 110 * u}`, '#120d0c', 11 * u);
  p.path(`M${fx + 20 * u} ${h * 0.745 - 200 * u}Q${fx - 90 * u} ${h * 0.745 - 190 * u} ${fx - 150 * u} ${h * 0.745 - 120 * u}Q${fx - 80 * u} ${h * 0.745 - 130 * u} ${fx + 10 * u} ${h * 0.745 - 100 * u}Z`, '#120d0c');
  person(p, fx + 195 * u, h * 0.748, 150 * u, '#120d0c', 'child');
  p.poly([[fx + 45 * u, h * 0.745], [fx + 85 * u, h * 0.745], [fx - 160 * u, h], [fx - 330 * u, h]], '#000000', 0.45);
  for (let index = 0; index < 260; index++) {
    const x = p.between(0, w);
    const y = p.between(0, h);
    const size = p.between(2, 10) * u * (p.random() < 0.04 ? 2.4 : 1);
    p.path(`M${x} ${y}l${size * 1.6} ${-size * 0.5}l${-size * 0.5} ${size}Z`, index % 11 === 0 ? '#ffb457' : '#d8cfc4', p.between(0.2, 0.75));
  }
  vignette(p, '#0d0807', 0.5);
};

const mondblueten: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#0b0b2e'],
    [0.6, '#2c2370'],
    [1, '#0b0b2e'],
  ]);
  stars(p, 120, h * 0.5);
  moon(p, fx + 250 * u, h * 0.28, 90 * u, '#f3f0ff');
  skyline(p, h * 0.67, 170 * u, '#15143f', '#8f86d8', 0.08);
  const flower = (x: number, y: number, r: number, color: string, core: string) => {
    const base = h + 20;
    p.stroke(`M${x + p.between(-70, 70) * u} ${base}Q${x + p.between(-50, 50) * u} ${(base + y) / 2} ${x} ${y}`, '#1f7a6d', r * 0.09 * u);
    glow(p, x, y, r * 2.1 * u, color, 0.55);
    const petals = 7;
    for (let index = 0; index < petals; index++) {
      const angle = (index / petals) * 360 + p.between(-6, 6);
      p.at(x, y, (r * u) / 100, `<path d="M0 0C-34 -26 -38 -76 0 -100C38 -76 34 -26 0 0Z" fill="${color}" opacity="0.9"/><path d="M0 -10V-72" stroke="#ffffff" stroke-width="3" opacity="0.5" stroke-linecap="round"/>`, angle);
    }
    p.circle(x, y, r * 0.24 * u, core);
  };
  flower(fx - 300 * u, h * 0.42, 150, '#ff6fb5', '#fff0a8');
  flower(fx + 330 * u, h * 0.55, 120, '#57d8ff', '#ffffff');
  flower(fx - 400 * u, h * 0.66, 80, '#b48cff', '#fff0a8');
  flower(fx + 160 * u, h * 0.66, 76, '#ffb35c', '#ffffff');
  flower(fx - 200 * u, h * 0.72, 96, '#57d8ff', '#ffffff');
  for (let index = 0; index < 18; index++) {
    const x = p.between(0, w);
    flower(x, h * p.between(0.78, 0.92), p.between(26, 56), ['#ff6fb5', '#57d8ff', '#b48cff'][index % 3] ?? '#b48cff', '#fff0a8');
  }
  p.path(`M-20 ${h * 0.86}Q${fx} ${h * 0.82} ${w + 20} ${h * 0.87}V${h}H-20Z`, '#07071f', 0.9);
  person(p, fx - 20 * u, h * 0.842, 190 * u, '#05051a', 'hat');
  p.at(fx + 26 * u, h * 0.842 - 70 * u, u, '<path d="M-22 0h44l-6 46h-32ZM20 8l44 -24l5 9l-44 30ZM-20 4c-22 0 -22 30 -2 32" fill="#05051a" stroke="#05051a" stroke-width="6"/>');
  for (let index = 0; index < 60; index++) {
    p.circle(p.between(0, w), p.between(h * 0.35, h), p.between(1.5, 5) * u, '#fff4b0', p.between(0.3, 0.9));
  }
};

const kaltlicht: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#f4f8fa'],
    [0.5, '#c8d6dc'],
    [1, '#7f929c'],
  ]);
  const sun = { x: fx, y: h * (p.h > p.w ? 0.37 : 0.25) };
  rays(p, sun.x, sun.y, 48, Math.max(w, h), '#ffffff', 0.22);
  glow(p, sun.x, sun.y, 520 * u, '#ffffff', 1);
  p.circle(sun.x, sun.y, 170 * u, '#ffffff');
  p.circle(sun.x, sun.y, 215 * u, 'none', 0.9, `stroke="#ffffff" stroke-width="${3 * u}"`);
  const ground = h * 0.78;
  const towers = (color: string, height: number, widths: number, gap: number) => {
    for (let x = -30; x < w; x += (widths + gap) * u) {
      if (Math.abs(x + (widths * u) / 2 - fx) < 190 * u) continue;
      const top = ground - p.between(height * 0.55, height) * u;
      p.rect(x, top, widths * u, h - top, color);
      for (let y = top + 18 * u; y < ground; y += 34 * u) {
        p.rect(x + 8 * u, y, (widths - 16) * u, 6 * u, '#ffffff', 0.28);
      }
    }
  };
  towers('#8ea3ad', 640, 80, 26);
  towers('#4a5f6b', 470, 130, 60);
  p.rect(0, ground, w, h - ground, '#dfe7ea');
  p.poly([[fx - 46 * u, ground + 10 * u], [fx + 46 * u, ground + 10 * u], [fx + 190 * u, h * 0.9], [fx - 10 * u, h * 0.9]], '#07090c');
  person(p, fx, ground + 16 * u, 300 * u, '#0b0f14', 'coat');
  p.rect(fx - 11 * u, ground - 244 * u, 22 * u, 5 * u, '#e5342b');
  p.stroke(`M0 ${ground}H${w}`, '#0b0f14', 3 * u);
  p.rect(fx - 1.5 * u, 0, 3 * u, sun.y - 215 * u, '#e5342b');
};

const hafenamt: Composition = (p) => {
  const { w, h, u, fx } = p;
  const horizon = h * 0.66;
  sky(p, [
    [0, '#0f2233'],
    [0.45, '#2b5566'],
    [0.66, '#f2a25c'],
  ]);
  p.circle(fx - 120 * u, horizon - 40 * u, 130 * u, '#ffe0a0');
  const crane = (x: number, s: number, color: string) => {
    p.at(
      x,
      horizon,
      u * s,
      `<g stroke="${color}" fill="none" stroke-linejoin="round"><path d="M-70 0L-45 -300M70 0L45 -300M-45 -300H45M-62 -90L58 -200M62 -90L-58 -200M-62 -90H62M-53 -200H53" stroke-width="11"/><path d="M-190 -330H250M-20 -330L10 -430L45 -330M10 -430L250 -334M10 -430L-180 -334" stroke-width="7"/><path d="M180 -330V-190" stroke-width="4"/></g><rect x="152" y="-190" width="58" height="36" fill="${color}"/><rect x="-190" y="-346" width="60" height="42" fill="${color}"/><rect x="-24" y="-330" width="48" height="36" fill="${color}"/>`,
    );
  };
  crane(fx - 310 * u, 0.9, '#1d3a48');
  crane(fx + 120 * u, 1.55, '#10242f');
  water(p, horizon, '#2b5566', '#081720', '#f2a25c', fx - 120 * u);
  const colors = ['#c4462f', '#e0a12f', '#2f7a74', '#8a3b52'];
  for (let row = 0; row < 3; row++) {
    for (let index = 0; index < 4 - row; index++) {
      const x = fx - 430 * u + index * 152 * u + row * 70 * u;
      const y = h * 0.86 - row * 82 * u;
      p.rect(x, y, 146 * u, 78 * u, colors[(row * 2 + index) % 4] ?? '#c4462f');
      for (let rib = 14; rib < 140; rib += 18) p.rect(x + rib * u, y + 8 * u, 4 * u, 62 * u, '#000000', 0.22);
    }
  }
  p.rect(0, h * 0.86 + 78 * u, w, h, '#0a141b');
  person(p, fx + 250 * u, h * 0.86 + 80 * u, 250 * u, '#0a141b', 'coat');
  person(p, fx + 360 * u, h * 0.86 + 80 * u, 225 * u, '#0a141b', 'hat');
  for (const [dx, dy] of [[-60, -650], [30, -700], [-330, -520]] as const) {
    gull(p, fx + dx * u, horizon + dy * u, 46 * u, '#f7ecd8', 0.9);
  }
};

const morgenrot: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#5a5a9c'],
    [0.35, '#e58a9a'],
    [0.62, '#ffd2a0'],
  ]);
  const sea = h * 0.64;
  p.circle(fx + 300 * u, sea, 150 * u, '#fff1c8');
  water(p, sea, '#d98a92', '#6a4a7a', '#fff1c8', fx + 300 * u);
  const base = h * 0.82;
  p.path(`M-20 ${base - 70 * u}Q${fx} ${base - 130 * u} ${w + 20} ${base}V${h}H-20Z`, '#4b6b58');
  p.at(
    fx - 30 * u,
    base - 80 * u,
    u,
    '<path d="M-270 0V-330H270V0Z" fill="#f6e7d0"/><path d="M-305 -325L-170 -470H170L305 -325Z" fill="#8c3f50"/><path d="M-70 -420V-500Q0 -560 70 -500V-420Z" fill="#f6e7d0"/><path d="M-92 -492L0 -575L92 -492L76 -480L0 -548L-76 -480Z" fill="#8c3f50"/><rect x="150" y="-515" width="34" height="80" fill="#8c3f50"/><circle cx="0" cy="-485" r="25" fill="#ffc45c"/><path d="M-40 0V-105Q0 -135 40 -105V0Z" fill="#35606a"/><path d="M-70 -128H70L84 -104H-84Z" fill="#e0556b"/>',
  );
  for (let row = 0; row < 2; row++) {
    for (let column = 0; column < 5; column++) {
      if (row === 0 && column === 2) continue;
      const x = fx - 30 * u + (-232 + column * 105) * u;
      const y = base - 80 * u - (300 - row * 140) * u;
      const lit = (row + column) % 3 !== 0;
      p.rect(x, y, 46 * u, 70 * u, lit ? '#ffc45c' : '#5a6f8c');
      p.rect(x - 16 * u, y, 14 * u, 70 * u, '#35606a');
      p.rect(x + 48 * u, y, 14 * u, 70 * u, '#35606a');
      p.stroke(`M${x + 23 * u} ${y}v${70 * u}M${x} ${y + 30 * u}h${46 * u}`, '#f6e7d0', 4 * u);
      if (lit && column % 2 === 0) person(p, x + 23 * u, y + 70 * u, 58 * u, '#4a2a3a', 'coat');
    }
  }
  p.stroke(`M${fx - 500 * u} ${base - 190 * u}Q${fx - 400 * u} ${base - 140 * u} ${fx - 300 * u} ${base - 190 * u}`, '#3a2a3a', 3 * u);
  for (const [dx, color] of [[-470, '#e0556b'], [-425, '#f6e7d0'], [-380, '#f2a93b']] as const) {
    p.rect(fx + dx * u, base - 170 * u, 32 * u, 46 * u, color);
  }
  person(p, fx + 330 * u, base - 16 * u, 180 * u, '#3a2a3a', 'case');
  dunes(p, base + 90 * u, 60 * u, '#2f4a3f');
  for (let index = 0; index < 60; index++) {
    p.circle(p.between(0, w), p.between(base, h), 7 * u, index % 2 ? '#e58a9a' : '#fff1c8', 0.8);
  }
  gull(p, fx - 360 * u, h * 0.3, 70 * u, '#fff6ea');
  gull(p, fx - 270 * u, h * 0.26, 44 * u, '#fff6ea');
};

const wintersaat: Composition = (p) => {
  const { w, h, u, fx } = p;
  sky(p, [
    [0, '#070c1f'],
    [0.65, '#2c4a7a'],
  ]);
  stars(p, 170, h * 0.6);
  p.circle(fx + 290 * u, h * 0.29, 130 * u, p.linear([[0, '#b9c9ff'], [1, '#283163']], [0, 0], [1, 1]));
  p.circle(fx - 300 * u, h * 0.33, 34 * u, '#d9a6c2');
  ridge(p, h * 0.66, 190 * u, '#8fb4d8', 0.7);
  ridge(p, h * 0.72, 100 * u, '#53749f', 0.5);
  const ground = h * 0.77;
  p.path(`M-20 ${ground}Q${fx} ${ground - 40 * u} ${w + 20} ${ground + 10 * u}V${h}H-20Z`, '#dbe8f6');
  const r = 320 * u;
  const base = ground - 14 * u;
  glow(p, fx, base - 100 * u, r * 1.5, '#7dffb0', 0.55);
  p.path(`M${fx - r} ${base}A${r} ${r} 0 0 1 ${fx + r} ${base}Z`, p.radial([[0, '#d8ffc8', 0.95], [0.55, '#4ecf8b', 0.75], [1, '#14505a', 0.85]]));
  for (let index = 1; index < 6; index++) {
    const x = r * Math.cos((index / 6) * Math.PI);
    p.stroke(`M${fx + x} ${base}Q${fx + x * 0.9} ${base - r * 0.92} ${fx} ${base - r}`, '#eafff4', 3 * u, 0.55);
  }
  p.stroke(`M${fx - r} ${base}A${r} ${r} 0 0 1 ${fx + r} ${base}M${fx - r * 0.87} ${base - r * 0.5}H${fx + r * 0.87}`, '#eafff4', 5 * u, 0.8);
  p.stroke(`M${fx} ${base}C${fx - 20 * u} ${base - 70 * u} ${fx + 24 * u} ${base - 120 * u} ${fx} ${base - 190 * u}`, '#0d3b2a', 13 * u);
  for (const [dy, angle, size] of [[-70, -62, 1], [-105, 58, 1.1], [-145, -48, 0.85], [-185, 40, 0.7], [-188, -20, 0.6], [-40, 75, 0.7]] as const) {
    p.at(fx, base + dy * u, u * size, '<path d="M0 0C-40 -20 -44 -76 0 -116C44 -76 40 -20 0 0Z" fill="#0d3b2a"/><path d="M0 -6V-92" stroke="#7dffb0" stroke-width="4" stroke-linecap="round"/>', angle);
  }
  p.rect(fx - r - 26 * u, base, r * 2 + 52 * u, 30 * u, '#1c3358');
  person(p, fx - 130 * u, base, 130 * u, '#10213c', 'coat');
  person(p, fx - 420 * u, ground + 80 * u, 100 * u, '#1c3358', 'case');
  flakes(p, 130);
};

export const COMPOSITIONS: Readonly<Record<string, Composition>> = {
  nachtfaehre,
  pfennig,
  kaltenbrunn,
  trapez,
  brunnen,
  kepler,
  bernstein,
  kirschkern,
  aurin,
  korallenherz,
  stroemung,
  lotte,
  nordpass,
  stunden,
  erlengrund,
  tango,
  pim,
  umlaufbahn,
  kartografin,
  asphalt,
  glasbucht,
  frequenz,
  kleingarten,
  aschewind,
  mondblueten,
  kaltlicht,
  hafenamt,
  morgenrot,
  wintersaat,
};
