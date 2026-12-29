/**
 * Gibt den Vorspann als Video aus: `pnpm intro`. Jellyfin-Apps können unsere
 * Zeichnung nicht ausführen, sie bekommen deshalb diese Dateien.
 *
 * Braucht ffmpeg und Playwright mit Chromium (nur hier, nicht im Server).
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { DEFAULT_APP_NAME } from '../../packages/core/src/constants.js';
import { INTRO_SECONDS } from '../../packages/web/src/intro/film.js';
import { RATE, renderSound } from './sound.js';

interface Page {
  setContent(html: string): Promise<void>;
  evaluate<T>(script: string): Promise<T>;
  screenshot(options: object): Promise<Buffer>;
}
interface Browser {
  newPage(options: object): Promise<Page>;
  close(): Promise<void>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const target = path.join(root, 'packages/web/public/intro');
const work = path.resolve(process.argv[2] ?? path.join(root, '.intro-tmp'));
const FPS = 60;
const WIDTH = 1920;
const HEIGHT = 1080;

async function ffmpeg(args: string[], feed?: AsyncIterable<Buffer>) {
  const child = spawn('ffmpeg', ['-v', 'error', '-y', ...args], {
    stdio: [feed ? 'pipe' : 'ignore', 'inherit', 'inherit'],
  });
  const exit = once(child, 'exit') as Promise<[number]>;
  if (feed && child.stdin) {
    for await (const chunk of feed)
      if (!child.stdin.write(chunk)) await once(child.stdin, 'drain');
    child.stdin.end();
  }
  const [code] = await exit;
  if (code !== 0) throw new Error(`ffmpeg endete mit ${String(code)}`);
}

async function bundle(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      lib: {
        entry: path.join(root, 'packages/web/src/intro/film.ts'),
        name: 'film',
        formats: ['iife'],
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!output || !('output' in output))
    throw new Error('Der Film ließ sich nicht bündeln.');
  return output.output[0].code;
}

async function* frames(page: Page): AsyncGenerator<Buffer> {
  const count = Math.round(INTRO_SECONDS * FPS);
  for (let i = 0; i < count; i += 1) {
    const data = await page.evaluate<string>(`zeichne(${String(i / FPS)})`);
    yield Buffer.from(data, 'base64');
    if (i % 60 === 0) console.log(`Bild ${String(i)} von ${String(count)}`);
  }
}

mkdirSync(work, { recursive: true });
mkdirSync(target, { recursive: true });
const wav = path.join(work, 'intro.pcm');
writeFileSync(wav, renderSound());
const sound = ['-f', 's16le', '-ar', String(RATE), '-ac', '2', '-i', wav];

const font = readFileSync(
  createRequire(path.join(root, 'packages/web/package.json')).resolve(
    '@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2',
  ),
).toString('base64');
const { chromium } = createRequire(import.meta.url)('playwright') as {
  chromium: { launch(): Promise<Browser> };
};
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: WIDTH, height: HEIGHT },
});
await page.setContent(`<!doctype html><style>
  @font-face { font-family: 'Archivo Variable'; font-weight: 100 900; font-stretch: 62% 125%;
    src: url(data:font/woff2;base64,${font}) format('woff2'); }
  body { margin: 0; background: #000 }</style>
  <canvas width="${String(WIDTH)}" height="${String(HEIGHT)}"></canvas>
  <script>${await bundle()}</script>`);
await page.evaluate(`(async () => {
  await document.fonts.load('expanded 800 100px "Archivo Variable"', 'Sonovavi');
  const canvas = document.querySelector('canvas');
  const context = canvas.getContext('2d');
  window.zeichne = (t) => {
    film.drawIntro(context, ${String(WIDTH)}, ${String(HEIGHT)}, t, { name: ${JSON.stringify(DEFAULT_APP_NAME)}, opens: false });
    return canvas.toDataURL('image/jpeg', 0.98).split(',')[1];
  };
})()`);

const master = path.join(work, 'intro.mkv');
await ffmpeg(
  [
    ...['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS)],
    ...['-i', '-', ...sound],
    ...['-c:v', 'libx264', '-crf', '8', '-preset', 'veryfast'],
    ...['-pix_fmt', 'yuv420p', '-c:a', 'flac', '-shortest', master],
  ],
  frames(page),
);
await browser.close();

const video = ['-map', '0:v', '-map', '0:a', '-t', String(INTRO_SECONDS)];
await ffmpeg([
  ...['-i', master, ...video, '-c:v', 'libx264', '-crf', '20'],
  ...['-preset', 'slower', '-profile:v', 'high', '-level', '4.2'],
  ...['-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k'],
  ...['-movflags', '+faststart', path.join(target, 'intro.mp4')],
]);
await ffmpeg([
  ...['-i', master, ...video, '-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0'],
  ...['-row-mt', '1', '-cpu-used', '2', '-pix_fmt', 'yuv420p'],
  ...['-c:a', 'libopus', '-b:a', '112k', path.join(target, 'intro.webm')],
]);
// Der Ton allein für die App: länger als das Bild, damit er ausklingt.
await ffmpeg([
  ...sound,
  ...['-c:a', 'aac', '-b:a', '144k', path.join(target, 'intro.m4a')],
]);
await ffmpeg([
  ...sound,
  ...[
    '-c:a',
    'libopus',
    '-b:a',
    '112k',
    path.join(target, 'intro.webm.tmp.ogg'),
  ],
]);
rmSync(path.join(target, 'intro.ogg'), { force: true });
await ffmpeg([
  ...['-i', path.join(target, 'intro.webm.tmp.ogg'), '-c', 'copy'],
  path.join(target, 'intro.ogg'),
]);
rmSync(path.join(target, 'intro.webm.tmp.ogg'), { force: true });
if (!process.argv[2]) rmSync(work, { recursive: true, force: true });
console.log(`Fertig: ${target}`);
