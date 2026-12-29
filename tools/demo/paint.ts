/**
 * Kleine Zeichenfläche auf SVG-Basis. Alle Bilder der Demo – Plakate,
 * Hintergründe und Filmbilder – entstehen aus denselben Bausteinen.
 */

export type Point = readonly [number, number];
export type Stop = readonly [offset: number, color: string, opacity?: number];

export type Random = () => number;

/** Gleicher Name, gleiches Bild: Die Demo sieht bei jedem Lauf gleich aus. */
export function randomFrom(seed: string): Random {
  let state = 2166136261;
  for (const char of seed) {
    state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function mix(from: string, to: string, amount: number): string {
  const channel = (hex: string, index: number) =>
    Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
  return `#${[0, 1, 2]
    .map((index) =>
      Math.round(
        channel(from, index) * (1 - amount) + channel(to, index) * amount,
      )
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const n = (value: number) => Math.round(value * 10) / 10;

export class Paint {
  private readonly defs: string[] = [];
  private readonly layers: string[] = [];
  private ids = 0;

  /** Waagrechte Lage des Hauptmotivs. */
  readonly fx: number;
  /** Maßstab für Figuren und Gegenstände. */
  u: number;
  readonly random: Random;

  constructor(
    readonly w: number,
    readonly h: number,
    seed: string,
    focus?: number,
  ) {
    const upright = h > w;
    this.fx = w * (focus ?? (upright ? 0.5 : 0.66));
    this.u = upright ? w / 1000 : h / 1100;
    this.random = randomFrom(seed);
  }

  between(min: number, max: number): number {
    return min + this.random() * (max - min);
  }

  add(svg: string): void {
    this.layers.push(svg);
  }

  linear(stops: readonly Stop[], from: Point = [0, 0], to: Point = [0, 1]) {
    const id = `g${this.ids++}`;
    this.defs.push(
      `<linearGradient id="${id}" x1="${from[0]}" y1="${from[1]}" x2="${to[0]}" y2="${to[1]}">${stopTags(stops)}</linearGradient>`,
    );
    return `url(#${id})`;
  }

  radial(stops: readonly Stop[]): string {
    const id = `g${this.ids++}`;
    this.defs.push(
      `<radialGradient id="${id}">${stopTags(stops)}</radialGradient>`,
    );
    return `url(#${id})`;
  }

  /** Beschneidet alles, was `draw` zeichnet, auf die Form. */
  clipped(shape: string, draw: () => void): void {
    const id = `c${this.ids++}`;
    this.defs.push(`<clipPath id="${id}">${shape}</clipPath>`);
    this.add(`<g clip-path="url(#${id})">`);
    draw();
    this.add('</g>');
  }

  fill(color: string): void {
    this.rect(0, 0, this.w, this.h, color);
  }

  rect(
    x: number,
    y: number,
    width: number,
    height: number,
    fill: string,
    opacity = 1,
    extra = '',
  ): void {
    this.add(
      `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" fill="${fill}" opacity="${opacity}" ${extra}/>`,
    );
  }

  circle(
    x: number,
    y: number,
    r: number,
    fill: string,
    opacity = 1,
    extra = '',
  ): void {
    this.add(
      `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" opacity="${opacity}" ${extra}/>`,
    );
  }

  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    fill: string,
    opacity = 1,
    extra = '',
  ): void {
    this.add(
      `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}" opacity="${opacity}" ${extra}/>`,
    );
  }

  poly(points: readonly Point[], fill: string, opacity = 1): void {
    this.add(
      `<polygon points="${points.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="${fill}" opacity="${opacity}"/>`,
    );
  }

  path(d: string, fill: string, opacity = 1, extra = ''): void {
    this.add(`<path d="${d}" fill="${fill}" opacity="${opacity}" ${extra}/>`);
  }

  stroke(
    d: string,
    color: string,
    width: number,
    opacity = 1,
    extra = '',
  ): void {
    this.add(
      `<path d="${d}" fill="none" stroke="${color}" stroke-width="${n(width)}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}" ${extra}/>`,
    );
  }

  /** Zeichnet in einem eigenen Koordinatensystem um den Punkt (x, y). */
  at(x: number, y: number, scale: number, svg: string, rotate = 0): void {
    this.add(
      `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(rotate)}) scale(${Math.round(scale * 1000) / 1000})">${svg}</g>`,
    );
  }

  svg(): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}"><defs>${this.defs.join('')}</defs>${this.layers.join('')}</svg>`;
  }
}

function stopTags(stops: readonly Stop[]): string {
  return stops
    .map(
      ([offset, color, opacity = 1]) =>
        `<stop offset="${offset}" stop-color="${color}" stop-opacity="${opacity}"/>`,
    )
    .join('');
}
