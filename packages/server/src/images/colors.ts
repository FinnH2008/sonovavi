import { rgbToHex, rgbToHsl } from '@sonovavi/core';

export type Rgb = [number, number, number];

export const luminance = ([r, g, b]: Rgb): number =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

const distance = (a: Rgb, b: Rgb): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export const mix = (a: Rgb, b: Rgb, amount: number): Rgb => [
  a[0] + (b[0] - a[0]) * amount,
  a[1] + (b[1] - a[1]) * amount,
  a[2] + (b[2] - a[2]) * amount,
];

export const hex = (color: Rgb): string => rgbToHex(...color);

export function hslToRgb(h: number, s: number, l: number): Rgb {
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [channel(0), channel(8), channel(4)];
}

/** Drei prägende, deutlich verschiedene Farben, dunkel nach hell. */
export function dominantColors(pixels: Uint8Array): Rgb[] {
  const bins = new Map<number, { count: number; sum: Rgb }>();
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const color: Rgb = [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0];
    const key =
      ((color[0] >> 5) << 6) | ((color[1] >> 5) << 3) | (color[2] >> 5);
    let bin = bins.get(key);
    if (!bin) bins.set(key, (bin = { count: 0, sum: [0, 0, 0] }));
    bin.count += 1;
    bin.sum = [
      bin.sum[0] + color[0],
      bin.sum[1] + color[1],
      bin.sum[2] + color[2],
    ];
  }
  const ranked = [...bins.values()]
    .map(({ count, sum }) => {
      const color: Rgb = [sum[0] / count, sum[1] / count, sum[2] / count];
      const [, saturation, lightness] = rgbToHsl(...color);
      // Kräftige Töne tragen den Eindruck stärker als große graue Flächen.
      const vivid = saturation * (1 - Math.abs(2 * lightness - 1));
      return { color, score: count * (0.15 + vivid * 1.8) };
    })
    .sort((a, b) => b.score - a.score);

  const chosen: Rgb[] = [];
  for (const minimum of [80, 40]) {
    for (const { color } of ranked) {
      if (chosen.length >= 3) break;
      if (chosen.every((other) => distance(other, color) >= minimum)) {
        chosen.push(color);
      }
    }
  }
  // Einfarbige Vorlagen: fehlende Töne aus dem vorhandenen ableiten.
  const base = chosen[0] ?? [64, 64, 64];
  if (chosen.length < 2) chosen.push(mix(base, [0, 0, 0], 0.55));
  if (chosen.length < 3) chosen.push(mix(base, [255, 255, 255], 0.45));
  return chosen.sort((a, b) => luminance(a) - luminance(b));
}
