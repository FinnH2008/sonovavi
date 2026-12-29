import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

export const FONTS = {
  poster: 'Bebas Neue',
  serif: 'Playfair Display',
  deco: 'Limelight',
  brush: 'Caveat Brush',
} as const;

const FILES: readonly [string, readonly string[]][] = [
  ['bebas-neue', ['400-normal']],
  ['limelight', ['400-normal']],
  ['caveat-brush', ['400-normal']],
  [
    'playfair-display',
    ['400-normal', '400-italic', '700-normal', '900-normal', '900-italic'],
  ],
];

/** WOFF ist ein TrueType mit einzeln gepackten Tabellen; libvips liest nur das Ausgepackte. */
function woffToSfnt(woff: Buffer): Buffer {
  const count = woff.readUInt16BE(12);
  const tables = Array.from({ length: count }, (_, index) => {
    const entry = 44 + index * 20;
    const offset = woff.readUInt32BE(entry + 4);
    const packed = woff.readUInt32BE(entry + 8);
    const length = woff.readUInt32BE(entry + 12);
    const raw = woff.subarray(offset, offset + packed);
    return {
      tag: woff.subarray(entry, entry + 4),
      checksum: woff.readUInt32BE(entry + 16),
      data: packed < length ? inflateSync(raw) : raw,
    };
  });
  const power = Math.floor(Math.log2(count));
  const header = Buffer.alloc(12 + count * 16);
  header.writeUInt32BE(woff.readUInt32BE(4), 0);
  header.writeUInt16BE(count, 4);
  header.writeUInt16BE(2 ** power * 16, 6);
  header.writeUInt16BE(power, 8);
  header.writeUInt16BE(count * 16 - 2 ** power * 16, 10);
  let offset = header.length;
  const bodies: Buffer[] = [];
  tables.forEach((table, index) => {
    const entry = 12 + index * 16;
    table.tag.copy(header, entry);
    header.writeUInt32BE(table.checksum, entry + 4);
    header.writeUInt32BE(offset, entry + 8);
    header.writeUInt32BE(table.data.length, entry + 12);
    const padded = Buffer.alloc(Math.ceil(table.data.length / 4) * 4);
    table.data.copy(padded);
    bodies.push(padded);
    offset += padded.length;
  });
  return Buffer.concat([header, ...bodies]);
}

/**
 * Entpackt die Schriften und zeigt fontconfig darauf. Muss vor dem ersten Text
 * laufen, weil fontconfig die Einstellung nur einmal liest.
 */
export async function prepareFonts(cacheDir: string): Promise<void> {
  const require = createRequire(import.meta.url);
  const fontDir = path.join(cacheDir, 'fonts');
  await mkdir(fontDir, { recursive: true });
  for (const [family, variants] of FILES) {
    const root = path.dirname(
      require.resolve(`@fontsource/${family}/package.json`),
    );
    for (const variant of variants) {
      const name = `${family}-latin-${variant}`;
      const woff = await readFile(path.join(root, 'files', `${name}.woff`));
      await writeFile(path.join(fontDir, `${name}.ttf`), woffToSfnt(woff));
    }
  }
  const config = path.join(cacheDir, 'fonts.conf');
  await writeFile(
    config,
    `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>${fontDir}</dir><cachedir>${path.join(cacheDir, 'fontconfig')}</cachedir></fontconfig>`,
  );
  process.env['FONTCONFIG_FILE'] = config;
}
