import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { rgbToHsl } from '@sonovavi/core';
import { sharp } from '@sonovavi/media';
import { dominantColors, hslToRgb, mix, type Rgb } from './colors.js';

const WIDTH = 1000;
const HEIGHT = 1500;
const MARGIN = 84;
const TEXT_WIDTH = WIDTH - MARGIN * 2;
const TITLE_HEIGHT = 420;
const FADE_FROM = 560;
const FADE_TO = 1120;
const INK = '#f3eee4';

const FONT = fileURLToPath(
  new URL('../../assets/fonts/archivo.ttf', import.meta.url),
);
// Der Familienname der variablen Schrift; das Komma trennt ihn vom Schnitt.
const FAMILY = 'Archivo SemiBold,';

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function typeset(
  text: string,
  style: string,
  size: number,
  color: string,
  extra = '',
  wrap: 'word' | 'word-char' = 'word',
) {
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${color}" ${extra}>${escape(text)}</span>`,
      font: `${FAMILY} ${style} ${size}`,
      fontfile: FONT,
      width: TEXT_WIDTH,
      wrap,
      dpi: 72,
      rgba: true,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

/** So groß wie möglich: lange Titel brechen um und werden dafür kleiner. */
async function fitTitle(title: string) {
  for (let size = 148; size > 56; size -= 8) {
    const block = await typeset(
      title,
      'ExtraBold',
      size,
      INK,
      'line_height="0.92"',
    );
    if (block.width <= TEXT_WIDTH && block.height <= TITLE_HEIGHT) return block;
  }
  // Riesenwörter und endlose Titel dürfen auch innerhalb eines Worts brechen.
  const short = title.length > 90 ? `${title.slice(0, 88).trimEnd()} …` : title;
  let block = await typeset(short, 'ExtraBold', 96, INK, '', 'word-char');
  for (let size = 80; block.height > TITLE_HEIGHT && size >= 48; size -= 16) {
    block = await typeset(short, 'Bold', size, INK, '', 'word-char');
  }
  return block;
}

/** Gedeckte Farbfelder, für denselben Titel immer dieselben. */
function fallbackStripes(title: string): Uint8Array {
  const seed = createHash('sha256').update(title).digest();
  const baseHue = ((seed[0] ?? 0) / 255) * 360;
  const widths = [0, 1, 2, 3, 4, 5].map((i) => 1 + (seed[i + 1] ?? 0) / 48);
  const total = widths.reduce((sum, value) => sum + value, 0);
  const colors = new Uint8Array(240 * 3);
  let at = 0;
  widths.forEach((width, i) => {
    const end = i === 5 ? 240 : at + Math.round((width / total) * 240);
    const hue = (baseHue + ((seed[i + 8] ?? 0) / 255) * 70 - 35 + 360) % 360;
    const color = hslToRgb(
      hue,
      0.13 + (seed[i + 16] ?? 0) / 1100,
      0.2 + (seed[i + 24] ?? 0) / 800,
    );
    for (; at < Math.min(end, 240); at += 1) colors.set(color, at * 3);
  });
  return colors;
}

/** Sehr dunkle Filme blieben sonst ein schwarzes Plakat; Farbton bleibt. */
function lift(color: Rgb): Rgb {
  const [hue, saturation, lightness] = rgbToHsl(...color);
  return hslToRgb(
    hue,
    Math.min(1, saturation * 1.12),
    Math.min(0.82, lightness ** 0.82),
  );
}

function paint(colors: Uint8Array, ground: Rgb): Buffer {
  const count = colors.length / 3;
  const columns: Rgb[] = Array.from({ length: WIDTH }, (_, x) => {
    const i = Math.floor((x * count) / WIDTH);
    return lift([
      colors[i * 3] ?? 0,
      colors[i * 3 + 1] ?? 0,
      colors[i * 3 + 2] ?? 0,
    ]);
  });
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 3);
  let noise = 1;
  for (let y = 0; y < HEIGHT; y += 1) {
    const t = Math.min(1, Math.max(0, (y - FADE_FROM) / (FADE_TO - FADE_FROM)));
    const fade = t * t * (3 - 2 * t);
    const shade = y < 220 ? 0.22 * (1 - y / 220) : 0;
    for (let x = 0; x < WIDTH; x += 1) {
      const color = mix(
        columns[x] ?? ground,
        ground,
        fade + shade * (1 - fade),
      );
      // Feines Korn verhindert Stufen im langen Verlauf.
      noise = (noise * 48_271) % 2_147_483_647;
      const grain = (noise / 2_147_483_647 - 0.5) * 3;
      const at = (y * WIDTH + x) * 3;
      for (let c = 0; c < 3; c += 1) {
        pixels[at + c] = Math.max(
          0,
          Math.min(255, Math.round((color[c] ?? 0) + grain)),
        );
      }
    }
  }
  return pixels;
}

export async function drawPoster(input: {
  title: string;
  year?: number;
  /** RGB-Bytes der Lichtspur. */
  light?: Uint8Array;
}): Promise<Buffer> {
  const colors = input.light ?? fallbackStripes(input.title);
  const [darkest = [20, 20, 24] as Rgb] = dominantColors(colors);
  const [hue, saturation, lightness] = rgbToHsl(...darkest);
  const ground = hslToRgb(
    hue,
    Math.min(0.45, saturation),
    Math.min(0.09, Math.max(0.045, lightness)),
  );
  const title = await fitTitle(input.title);
  const year = input.year
    ? await typeset(
        String(input.year),
        'Regular',
        42,
        '#b9b2a6',
        'letter_spacing="7000"',
      )
    : undefined;
  const bottom = HEIGHT - MARGIN;
  const yearTop = bottom - (year?.height ?? 0);
  const titleTop = yearTop - (year ? 34 : 0) - title.height;
  return sharp(paint(colors, ground), {
    raw: { width: WIDTH, height: HEIGHT, channels: 3 },
  })
    .composite([
      { input: title.input, left: MARGIN, top: titleTop },
      ...(year ? [{ input: year.input, left: MARGIN, top: yearTop }] : []),
    ])
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
    .toBuffer();
}
