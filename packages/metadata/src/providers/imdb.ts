/**
 * Wertungen aus dem offiziellen Datensatz für nicht kommerzielle Nutzung
 * (`title.ratings.tsv.gz`). Er wird höchstens einmal am Tag geladen und dabei
 * in eine kleine, sortierte Datei umgeschrieben (8 Byte je Titel), in der sich
 * mit wenigen Lesezugriffen suchen lässt.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import { APP_VERSION, UpstreamError } from '@sonovavi/core';
import type {
  LookupInput,
  MetadataProvider,
  ProviderContext,
  TitleDetails,
} from '../types.js';

export const IMDB_RATINGS_URL =
  'https://datasets.imdbws.com/title.ratings.tsv.gz';
/** Vorgeschriebener Hinweis von IMDb. */
export const IMDB_ATTRIBUTION =
  'Information courtesy of IMDb (https://www.imdb.com). Used with permission.';

const MAX_AGE_MS = 86_400_000;
const RETRY_MS = 3_600_000;
const TIMEOUT_MS = 120_000;
const RECORD = 8;
const HEADER = 'tconst\taverageRating\tnumVotes';
const MAX_VOTES = 0xffffff;

const pending = new Map<string, Promise<void>>();
const failedAt = new Map<string, number>();

/** Kennung in den oberen 32 Bit, darunter Note mal zehn und Stimmen. */
function record(line: string): bigint | undefined {
  const [id, rating, votes] = line.split('\t');
  const number = Number(/^tt(\d+)$/.exec(id ?? '')?.[1]);
  const tenths = Math.round(Number(rating) * 10);
  const count = Math.min(Number(votes), MAX_VOTES);
  if (!(number > 0 && number < 2 ** 32 && tenths > 0 && tenths <= 100)) return;
  if (!(count >= 0)) return;
  return (BigInt(number) << 32n) | BigInt(tenths * 2 ** 24 + count);
}

async function download(ctx: ProviderContext, file: string): Promise<void> {
  const response = await ctx.fetch(IMDB_RATINGS_URL, {
    headers: { 'User-Agent': `Sonovavi/${APP_VERSION}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Status ${String(response.status)}`);
  }
  let records = new BigUint64Array(1 << 16);
  let count = 0;
  await pipeline(
    Readable.fromWeb(response.body as ReadableStream),
    createGunzip(),
    async (source: AsyncIterable<Buffer>) => {
      let rest = '';
      let header = false;
      const take = (line: string) => {
        if (!header) {
          if (line.trim() !== HEADER) throw new Error('Unbekanntes Format');
          header = true;
          return;
        }
        const entry = record(line);
        if (entry === undefined) return;
        if (count === records.length) {
          const grown = new BigUint64Array(records.length * 2);
          grown.set(records);
          records = grown;
        }
        records[count++] = entry;
      };
      for await (const chunk of source) {
        const lines = (rest + chunk.toString('latin1')).split('\n');
        rest = lines.pop() ?? '';
        lines.forEach(take);
      }
      if (rest) take(rest);
    },
  );
  if (count === 0) throw new Error('Leerer Datensatz');
  const sorted = records.subarray(0, count).sort();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await fs.writeFile(
    temporary,
    new Uint8Array(sorted.buffer, sorted.byteOffset, sorted.byteLength),
  );
  await fs.rename(temporary, file);
}

const ageOf = async (file: string) => {
  try {
    return Date.now() - (await fs.stat(file)).mtimeMs;
  } catch {
    return undefined;
  }
};

/** Wer abbricht, wartet nicht weiter; das Laden läuft für andere zu Ende. */
function abortable(task: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return task;
  return new Promise((resolve, reject) => {
    const abort = () => {
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', abort, { once: true });
    void task
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}

/**
 * Sorgt für einen höchstens einen Tag alten Stand. Scheitert das Laden, gilt
 * der alte weiter; nur ohne jeden Stand wird der Fehler einmal gemeldet.
 */
async function refreshIndex(
  ctx: ProviderContext,
  file: string,
): Promise<boolean> {
  const age = await ageOf(file);
  if (age !== undefined && age < MAX_AGE_MS) return true;
  if (Date.now() - (failedAt.get(file) ?? 0) < RETRY_MS) {
    return age !== undefined;
  }
  let task = pending.get(file);
  if (!task) {
    task = download(ctx, file).finally(() => pending.delete(file));
    pending.set(file, task);
  }
  try {
    await abortable(task, ctx.signal);
    failedAt.delete(file);
    return true;
  } catch {
    ctx.signal?.throwIfAborted();
    failedAt.set(file, Date.now());
    if (age !== undefined) return true;
    throw new UpstreamError('Der Datensatz von IMDb ließ sich nicht laden.');
  }
}

async function find(
  file: string,
  imdb: string,
): Promise<{ value: number; votes: number } | undefined> {
  const wanted = Number(/^tt(\d+)$/.exec(imdb)?.[1]);
  if (!wanted) return undefined;
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(RECORD);
    let low = 0;
    let high = (await handle.stat()).size / RECORD - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      await handle.read(buffer, 0, RECORD, middle * RECORD);
      const id = buffer.readUInt32LE(4);
      if (id === wanted) {
        const packed = buffer.readUInt32LE(0);
        return {
          value: Math.floor(packed / 2 ** 24) / 10,
          votes: packed % 2 ** 24,
        };
      }
      if (id < wanted) low = middle + 1;
      else high = middle - 1;
    }
    return undefined;
  } finally {
    await handle.close();
  }
}

const indexFile = (dataDir: string) =>
  path.join(dataDir, 'imdb', 'ratings.idx');

async function fetchRatings(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  const imdb = input.ids['imdb'];
  if (!imdb || !ctx.dataDir) return undefined;
  const file = indexFile(ctx.dataDir);
  if (!(await refreshIndex(ctx, file))) return undefined;
  ctx.signal?.throwIfAborted();
  const found = await find(file, imdb);
  if (!found) return undefined;
  return {
    ids: { imdb },
    score: found.value,
    ratings: [
      {
        source: 'IMDb',
        value: found.value,
        max: 10,
        ...(found.votes > 0 && { votes: found.votes }),
      },
    ],
  };
}

export const imdb: MetadataProvider = {
  id: 'imdb',
  name: 'IMDb-Datensatz',
  description:
    'Tagesaktuelle IMDb-Wertungen ohne Schlüssel, nur für private, nicht kommerzielle Nutzung.',
  needsKey: false,
  kinds: ['movie', 'series'],
  provides: ['Bewertungen'],
  attribution: IMDB_ATTRIBUTION,
  fetch: fetchRatings,
};

export async function pingImdb(ctx: ProviderContext): Promise<boolean> {
  return ctx.dataDir
    ? refreshIndex(ctx, indexFile(ctx.dataDir))
    : Promise.resolve(false);
}
