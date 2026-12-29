/** Papierfarbe einer Kinokarte aus den Farben des Films, mit lesbarer Schrift. */
type Rgb = [number, number, number];

const parse = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

const luminance = (color: Rgb): number => {
  const [r, g, b] = color.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: Rgb, b: Rgb): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
};

const mix = (a: Rgb, b: Rgb, t: number): Rgb =>
  a.map((channel, i) =>
    Math.round(channel + ((b[i] ?? 0) - channel) * t),
  ) as Rgb;

const CREAM: Rgb = [250, 246, 238];
const INK: Rgb = [14, 12, 16];
const rgb = (c: Rgb) => `rgb(${c.join(' ')})`;

export function ticketColors(colors: readonly string[]): {
  background: string;
  ink: string;
} {
  const [dark, middle, bright] = colors;
  const base = parse(middle ?? dark ?? '#4a3f52');
  // Helle Filme bekommen helles Papier, dunkle ein tiefes.
  const light = luminance(parse(bright ?? middle ?? '#4a3f52')) > 0.45;
  const ink = light ? INK : CREAM;
  let paper = light ? parse(bright ?? '#d8cfc0') : base;
  // Schrittweise vom Schriftton weg, bis der Kontrast reicht.
  for (let i = 0; i < 12 && contrast(paper, ink) < 7; i += 1)
    paper = mix(paper, light ? CREAM : INK, 0.14);
  return { background: rgb(paper), ink: rgb(ink) };
}
