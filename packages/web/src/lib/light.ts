/** Lichtspuren zeichnen: Base64-RGB → Farben → weiche Bahn auf dem Canvas. */

const cache = new Map<string, Uint8Array>();

export function decodeLight(encoded: string): Uint8Array {
  const known = cache.get(encoded);
  if (known) return known;
  let bytes: Uint8Array;
  try {
    const raw = atob(encoded);
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  } catch {
    bytes = new Uint8Array(0);
  }
  if (cache.size > 2000) cache.clear();
  cache.set(encoded, bytes);
  return bytes;
}

export type Rgb = [number, number, number];

/** Farbe an einer Stelle von 0 bis 1, zwischen den Proben gemischt. */
export function lightAt(colors: Uint8Array, at: number): Rgb {
  const count = Math.floor(colors.length / 3);
  if (count === 0) return [40, 36, 44];
  const x = Math.min(count - 1, Math.max(0, at * (count - 1)));
  const i = Math.floor(x);
  const f = x - i;
  const j = Math.min(count - 1, i + 1);
  const mix = (c: number) =>
    (colors[i * 3 + c] ?? 0) * (1 - f) + (colors[j * 3 + c] ?? 0) * f;
  return [mix(0), mix(1), mix(2)];
}

/**
 * Hebt sehr dunkle Szenen an: Auf schwarzem Grund wäre ein Nachtfilm sonst
 * eine unsichtbare Leiste. Der Farbton bleibt, nur die Helligkeit steigt.
 */
export function lifted([r, g, b]: Rgb, floor = 46, gain = 1.28): Rgb {
  const peak = Math.max(r, g, b, 1);
  const target = Math.min(255, Math.max(floor, peak * gain));
  const f = target / peak;
  const saturate = (v: number) => Math.min(255, Math.max(0, v));
  const mean = ((r + g + b) / 3) * f;
  return [
    saturate(mean + (r * f - mean) * 1.18),
    saturate(mean + (g * f - mean) * 1.18),
    saturate(mean + (b * f - mean) * 1.18),
  ];
}

export const css = ([r, g, b]: Rgb, alpha = 1): string =>
  `rgb(${r.toFixed(0)} ${g.toFixed(0)} ${b.toFixed(0)}${alpha < 1 ? ` / ${alpha.toFixed(3)}` : ''})`;

/** Zeichnet die Spur als feine senkrechte Striche, wie belichteter Film. */
export function paintLight(
  canvas: HTMLCanvasElement,
  encoded: string,
  options: { direction?: 'row' | 'column'; floor?: number; gain?: number } = {},
): void {
  const colors = decodeLight(encoded);
  const count = Math.floor(colors.length / 3);
  if (count === 0) return;
  const column = options.direction === 'column';
  // Die Striche streckt der Browser; so bleibt das Zeichnen billig.
  const lines = Math.min(count, 240);
  canvas.width = column ? 1 : lines;
  canvas.height = column ? lines : 1;
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = context.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < lines; i += 1) {
    const [r, g, b] = lifted(
      lightAt(colors, i / Math.max(1, lines - 1)),
      options.floor,
      options.gain,
    );
    image.data.set([r, g, b, 255], i * 4);
  }
  context.putImageData(image, 0, 0);
}

export function applyColors(colors: readonly string[]): void {
  const root = document.getElementById('root');
  if (!root) return;
  const [dark, middle, bright] = colors;
  root.style.setProperty('--licht-1', dark ?? '#17131c');
  root.style.setProperty('--licht-2', middle ?? dark ?? '#3a2d3f');
  root.style.setProperty('--licht-3', bright ?? middle ?? '#b89a7a');
}
