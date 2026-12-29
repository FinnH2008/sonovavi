/** Plakat, Hintergrund, Logo und Folgenbild aus der Komposition eines Werks. */
import { Paint, randomFrom } from './paint.js';
import { COMPOSITIONS } from './posters.js';
import sharp from 'sharp';
import { TITLES, type TitleDesign } from './titles.js';
import { logoPng, posterText, type Credits } from './typeset.js';

function design(id: string): { title: TitleDesign; paint: (p: Paint) => void } {
  const title = TITLES[id];
  const paint = COMPOSITIONS[id];
  if (!title || !paint) throw new Error(`Für „${id}“ fehlt die Gestaltung.`);
  return { title, paint };
}

export function artwork(
  id: string,
  width: number,
  height: number,
  focus?: number,
): string {
  const paint = new Paint(width, height, id, focus);
  design(id).paint(paint);
  return paint.svg();
}

let grain: Promise<Buffer> | undefined;

/** Feines Korn wie auf gedrucktem Papier, als Kachel über das Bild gelegt. */
function grainTile(): Promise<Buffer> {
  grain ??= (() => {
    const side = 256;
    const random = randomFrom('korn');
    const pixels = Buffer.alloc(side * side * 4);
    for (let index = 0; index < side * side; index++) {
      const light = random() < 0.5 ? 0 : 255;
      pixels.fill(light, index * 4, index * 4 + 3);
      pixels[index * 4 + 3] = Math.floor(random() * 16);
    }
    return sharp(pixels, { raw: { width: side, height: side, channels: 4 } })
      .png()
      .toBuffer();
  })();
  return grain;
}

async function jpeg(svg: string, quality: number): Promise<Buffer> {
  return sharp(Buffer.from(svg))
    .composite([{ input: await grainTile(), tile: true }])
    .jpeg({ quality, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

export async function poster(
  id: string,
  credits: Credits,
  seasonLabel?: string,
): Promise<Buffer> {
  const { title } = design(id);
  const style = seasonLabel ? { ...title, sub: seasonLabel } : title;
  const text = await posterText(style, credits, 1000, 1500);
  return jpeg(artwork(id, 1000, 1500).replace('</svg>', `${text}</svg>`), 90);
}

export function fanart(id: string): Promise<Buffer> {
  return jpeg(artwork(id, 1920, 1080), 88);
}

export function logo(id: string): Promise<Buffer> {
  const { title } = design(id);
  return logoPng(title, title.logoColor ?? title.color);
}
