import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  LOGO_BAR,
  LOGO_BARS,
  LOGO_PITCH,
} from '../../packages/web/src/ui/logo-form.js';

/** Zeichnet alle Icons aus denselben Maßen wie das Zeichen in der Oberfläche. */
const PUBLIC = path.resolve(import.meta.dirname, '../../packages/web/public');

/** `scale` lässt Rand: Android beschneidet maskierbare Icons kreisrund. */
function mark(scale: number, corner: number): string {
  const left = 32 - (LOGO_PITCH * (LOGO_BARS.length - 1)) / 2;
  const bars = LOGO_BARS.map(
    (bar, i) =>
      `<rect x="${(left + i * LOGO_PITCH - LOGO_BAR / 2).toFixed(2)}" y="${(32 - bar.height / 2).toFixed(2)}" width="${String(LOGO_BAR)}" height="${String(bar.height)}" rx="${String(LOGO_BAR / 2)}" fill="${bar.color}"/>`,
  ).join('');
  // Die Pfeilform wirkt erst mittig, wenn sie ein Stück nach rechts rückt.
  const shift = (32 - 32 * scale + 2.2 * scale).toFixed(2);
  const top = (32 - 32 * scale).toFixed(2);
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    '<defs><radialGradient id="g" cx="0.3" cy="0.5" r="0.85">',
    '<stop offset="0" stop-color="#2b1712"/><stop offset="0.55" stop-color="#110c10"/><stop offset="1" stop-color="#08070a"/>',
    '</radialGradient></defs>',
    `<rect width="64" height="64" rx="${String(corner)}" fill="url(#g)"/>`,
    `<g transform="translate(${shift} ${top}) scale(${String(scale)})">${bars}</g>`,
    '</svg>\n',
  ].join('');
}

async function png(svg: string, size: number, name: string): Promise<void> {
  await sharp(Buffer.from(svg), { density: (72 * size) / 64 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(path.join(PUBLIC, name));
}

await mkdir(path.join(PUBLIC, 'icons'), { recursive: true });
await writeFile(path.join(PUBLIC, 'icon.svg'), mark(0.78, 14));
await png(mark(0.72, 0), 180, 'apple-touch-icon.png');
await png(mark(0.78, 14), 192, 'icons/192.png');
await png(mark(0.78, 14), 512, 'icons/512.png');
await png(mark(0.6, 0), 512, 'icons/512-maskable.png');
