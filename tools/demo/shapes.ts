/** Landschaft, Licht und Wetter: die großen Flächen der Bilder. */
import type { Paint, Point, Stop } from './paint.js';

export function sky(p: Paint, stops: readonly Stop[]): void {
  p.fill(p.linear(stops));
}

export function glow(
  p: Paint,
  x: number,
  y: number,
  r: number,
  color: string,
  opacity = 0.7,
): void {
  p.circle(
    x,
    y,
    r,
    p.radial([
      [0, color, opacity],
      [0.45, color, opacity * 0.35],
      [1, color, 0],
    ]),
  );
}

export function moon(
  p: Paint,
  x: number,
  y: number,
  r: number,
  color: string,
): void {
  glow(p, x, y, r * 3.2, color, 0.45);
  p.circle(x, y, r, color);
  p.circle(x - r * 0.3, y - r * 0.2, r * 0.18, '#000000', 0.07);
  p.circle(x + r * 0.25, y + r * 0.3, r * 0.26, '#000000', 0.06);
  p.circle(x + r * 0.35, y - r * 0.4, r * 0.1, '#000000', 0.08);
}

export function stars(
  p: Paint,
  count: number,
  bottom: number,
  color = '#ffffff',
): void {
  for (let index = 0; index < count; index++) {
    const size = p.random() ** 4 * 3.2 + 0.7;
    p.circle(
      p.between(0, p.w),
      p.between(0, bottom),
      size * Math.max(0.5, p.u),
      color,
      p.between(0.25, 0.9),
    );
  }
}

/** Gebirgskette mit zufällig gebrochener Kammlinie. */
export function ridge(
  p: Paint,
  base: number,
  height: number,
  fill: string,
  roughness = 0.55,
  opacity = 1,
): void {
  let line: Point[] = [
    [-20, base - p.between(0, height * 0.5)],
    [p.w * p.between(0.2, 0.35), base - p.between(height * 0.7, height)],
    [p.w * p.between(0.45, 0.55), base - p.between(height * 0.15, height * 0.5)],
    [p.w * p.between(0.65, 0.8), base - p.between(height * 0.6, height)],
    [p.w + 20, base - p.between(0, height * 0.5)],
  ];
  let jitter = height * roughness * 0.5;
  for (let level = 0; level < 5; level++) {
    const next: Point[] = [];
    line.forEach((point, index) => {
      next.push(point);
      const following = line[index + 1];
      if (!following) return;
      next.push([
        (point[0] + following[0]) / 2,
        (point[1] + following[1]) / 2 + p.between(-jitter, jitter),
      ]);
    });
    line = next;
    jitter *= 0.52;
  }
  p.poly([...line, [p.w + 20, p.h], [-20, p.h]], fill, opacity);
}

/** Weiche Hügel oder Dünen. */
export function dunes(
  p: Paint,
  base: number,
  height: number,
  fill: string,
  opacity = 1,
): void {
  const steps = 3 + Math.floor(p.random() * 2);
  const step = (p.w + 200) / steps;
  let x = -100;
  let y = base - p.between(0, height);
  let d = `M${x} ${y}`;
  for (let index = 0; index < steps; index++) {
    const nextY = base - p.between(0, height);
    d += `C${x + step * 0.45} ${y - height * 0.45} ${x + step * 0.55} ${nextY + height * 0.25} ${x + step} ${nextY}`;
    x += step;
    y = nextY;
  }
  p.path(`${d}V${p.h + 10}H-100Z`, fill, opacity);
}

export function skyline(
  p: Paint,
  base: number,
  tallest: number,
  fill: string,
  window?: string,
  density = 0.22,
): void {
  let x = -10;
  while (x < p.w) {
    const width = p.between(46, 130) * p.u;
    const height = p.between(tallest * 0.28, tallest);
    const top = base - height;
    p.rect(x, top, width + 1, p.h - top, fill);
    const style = p.random();
    if (style < 0.2) {
      p.rect(x + width * 0.45, top - 40 * p.u, 4 * p.u, 40 * p.u, fill);
    } else if (style < 0.35) {
      p.rect(x + width * 0.15, top - 16 * p.u, width * 0.7, 17 * p.u, fill);
    }
    if (window) {
      const gap = 17 * p.u;
      for (let wy = top + gap; wy < base - gap; wy += gap * 1.5) {
        for (let wx = x + gap * 0.6; wx < x + width - gap * 0.8; wx += gap) {
          if (p.random() < density) {
            p.rect(wx, wy, gap * 0.4, gap * 0.65, window, p.between(0.5, 1));
          }
        }
      }
    }
    x += width + p.between(-4, 6) * p.u;
  }
}

/** Wasserfläche mit Lichtstreifen, die zum Betrachter hin breiter werden. */
export function water(
  p: Paint,
  top: number,
  from: string,
  to: string,
  glint: string,
  column = p.fx,
): void {
  p.rect(
    0,
    top,
    p.w,
    p.h - top,
    p.linear([
      [0, from],
      [1, to],
    ]),
  );
  const depth = p.h - top;
  for (let y = top + 4 * p.u; y < p.h; y += (6 + ((y - top) / depth) * 20) * p.u) {
    const t = (y - top) / depth;
    for (let index = 0; index < 4; index++) {
      const width = p.between(20, 90) * p.u * (0.4 + t);
      const spread = (60 + t * 220) * p.u;
      const x = column + p.between(-spread, spread) - width / 2;
      p.rect(x, y, width, (2 + t * 4) * p.u, glint, p.between(0.25, 0.8) * (1 - t * 0.5));
    }
    const width = p.between(40, 200) * p.u;
    p.rect(p.between(0, p.w), y, width, 2 * p.u, glint, 0.14);
  }
}

export function pines(
  p: Paint,
  base: number,
  count: number,
  size: number,
  fill: string,
  gap?: readonly [number, number],
): void {
  p.rect(0, base - 4 * p.u, p.w, p.h - base + 4 * p.u, fill);
  for (let index = 0; index < count; index++) {
    const x = ((index + p.between(0.1, 0.9)) / count) * p.w;
    if (gap && x > gap[0] && x < gap[1]) continue;
    const height = size * p.between(0.55, 1.15);
    const width = height * 0.34;
    const tiers = 5;
    let d = `M${x} ${base - height}`;
    for (let tier = 1; tier <= tiers; tier++) {
      const y = base - height + (height * tier) / tiers;
      const half = (width * tier) / tiers;
      d += `L${x + half} ${y}L${x + half * 0.45} ${y - height * 0.04}`;
    }
    d += `L${x} ${base}`;
    for (let tier = tiers; tier >= 1; tier--) {
      const y = base - height + (height * tier) / tiers;
      const half = (width * tier) / tiers;
      d += `L${x - half * 0.45} ${y - height * 0.04}L${x - half} ${y}`;
    }
    p.path(`${d}Z`, fill);
  }
}

/** Kahler Baum, rekursiv verzweigt. */
export function bareTree(
  p: Paint,
  x: number,
  y: number,
  height: number,
  color: string,
  lean = 0,
): void {
  const grow = (
    px: number,
    py: number,
    angle: number,
    length: number,
    width: number,
    depth: number,
  ) => {
    const ex = px + Math.sin(angle) * length;
    const ey = py - Math.cos(angle) * length;
    const bend = p.between(-0.18, 0.18) * length;
    p.stroke(
      `M${px} ${py}Q${(px + ex) / 2 + bend} ${(py + ey) / 2} ${ex} ${ey}`,
      color,
      width,
    );
    if (depth === 0) return;
    grow(ex, ey, angle - p.between(0.25, 0.8), length * p.between(0.6, 0.78), width * 0.62, depth - 1);
    grow(ex, ey, angle + p.between(0.25, 0.8), length * p.between(0.6, 0.78), width * 0.62, depth - 1);
    if (depth > 3 && p.random() < 0.6) {
      grow((px + ex) / 2, (py + ey) / 2, angle + p.between(-1.2, 1.2), length * 0.45, width * 0.35, depth - 3);
    }
  };
  grow(x, y, lean, height * 0.36, height * 0.055, 6);
}

export function fog(
  p: Paint,
  y: number,
  height: number,
  color: string,
  opacity = 0.5,
): void {
  p.rect(
    0,
    y - height / 2,
    p.w,
    height,
    p.linear([
      [0, color, 0],
      [0.5, color, opacity],
      [1, color, 0],
    ]),
  );
  for (let index = 0; index < 4; index++) {
    p.ellipse(
      p.between(0, p.w),
      y + p.between(-height * 0.2, height * 0.2),
      p.between(p.w * 0.2, p.w * 0.45),
      height * p.between(0.12, 0.28),
      p.radial([
        [0, color, opacity * 0.8],
        [1, color, 0],
      ]),
    );
  }
}

/** Lichtkegel von (x, y) zum Bereich zwischen den beiden Enden. */
export function beam(
  p: Paint,
  from: Point,
  end1: Point,
  end2: Point,
  color: string,
  opacity = 0.5,
): void {
  const horizontal = Math.abs(end1[0] - from[0]) > Math.abs(end1[1] - from[1]);
  const direction = horizontal ? Math.sign(end1[0] - from[0]) : Math.sign(end1[1] - from[1]);
  const start: Point = horizontal
    ? [direction > 0 ? 0 : 1, 0]
    : [0, direction > 0 ? 0 : 1];
  const stop: Point = horizontal
    ? [direction > 0 ? 1 : 0, 0]
    : [0, direction > 0 ? 1 : 0];
  p.poly(
    [from, end1, end2],
    p.linear(
      [
        [0, color, opacity],
        [1, color, 0],
      ],
      start,
      stop,
    ),
  );
}

export function rain(p: Paint, count: number, color: string): void {
  for (let index = 0; index < count; index++) {
    const x = p.between(-60, p.w);
    const y = p.between(-40, p.h);
    const length = p.between(25, 80) * p.u;
    p.stroke(`M${x} ${y}l${length * 0.28} ${length}`, color, 1.6 * p.u, p.between(0.12, 0.45));
  }
}

export function flakes(p: Paint, count: number, color = '#ffffff'): void {
  for (let index = 0; index < count; index++) {
    p.circle(
      p.between(0, p.w),
      p.between(0, p.h),
      (p.random() ** 3 * 6 + 1.2) * p.u,
      color,
      p.between(0.3, 0.95),
    );
  }
}

export function rays(
  p: Paint,
  x: number,
  y: number,
  count: number,
  length: number,
  color: string,
  opacity: number,
): void {
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * Math.PI * 2;
    const half = Math.PI / count / 2;
    p.poly(
      [
        [x, y],
        [x + Math.cos(angle - half) * length, y + Math.sin(angle - half) * length],
        [x + Math.cos(angle + half) * length, y + Math.sin(angle + half) * length],
      ],
      color,
      opacity,
    );
  }
}

export function vignette(p: Paint, color = '#000000', opacity = 0.45): void {
  p.rect(
    0,
    0,
    p.w,
    p.h,
    p.radial([
      [0.45, color, 0],
      [1, color, opacity],
    ]),
  );
}
