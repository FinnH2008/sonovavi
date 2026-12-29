import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  downloadSubtitle,
  movieHash,
  searchSubtitles,
} from '../providers/opensubtitles.js';
import { fakeFetch, status } from './fake.js';

let root: string;
let video: string;
const credentials = { apiKey: 'geheim', username: 'u', password: 'p' };

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'sonovavi-os-'));
  video = path.join(root, 'film.mkv');
  const data = Buffer.alloc(200_000);
  data.writeBigUInt64LE(5n, 0);
  data.writeBigUInt64LE(7n, data.length - 8);
  await writeFile(video, data);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const fake = () =>
  fakeFetch(({ url }) => {
    if (url.pathname.endsWith('/login')) return { token: 'jwt' };
    if (url.pathname.endsWith('/subtitles')) {
      const entry = (id: number, extra: object) => ({
        attributes: {
          language: 'de',
          download_count: id,
          files: [{ file_id: id, file_name: `${id}.srt` }],
          ...extra,
        },
      });
      return { data: [entry(9, {}), entry(1, { moviehash_match: true })] };
    }
    if (url.pathname.endsWith('/download')) {
      return { link: 'https://dl.opensubtitles.com/x', file_name: 'a.srt' };
    }
    return new Response('1\n00:00:01,000 --> 00:00:02,000\nHallo\n');
  });

describe('OpenSubtitles', () => {
  it('berechnet die Prüfsumme aus Größe, Anfang und Ende', async () => {
    expect(await movieHash(video)).toBe(
      (200_000n + 12n).toString(16).padStart(16, '0'),
    );
    const small = path.join(root, 'klein.mkv');
    await writeFile(small, 'x');
    await expect(movieHash(small)).rejects.toThrow(/zu klein/);
  });

  it('meldet sich einmal an, sucht und lädt herunter', async () => {
    const { fetch, calls } = fake();
    const found = await searchSubtitles(
      { file: video, imdbId: 'tt0133093', languages: ['en', 'de'] },
      credentials,
      { fetch },
    );
    expect(found.map((s) => s.fileId)).toEqual([1, 9]);
    const search = calls[1];
    expect(search?.headers.get('api-key')).toBe('geheim');
    expect(search?.headers.get('authorization')).toBe('Bearer jwt');
    expect(search?.url.searchParams.get('languages')).toBe('de,en');
    expect(search?.url.searchParams.get('imdb_id')).toBe('133093');
    const download = await downloadSubtitle(1, credentials, { fetch });
    expect(new TextDecoder().decode(download.data)).toContain('Hallo');
    expect(calls.filter((c) => c.url.pathname.endsWith('/login'))).toHaveLength(
      1,
    );
  });

  it('nennt bei Ablehnung weder Schlüssel noch Passwort', async () => {
    const { fetch } = fakeFetch(() => status(401));
    await expect(
      searchSubtitles({ title: 'x' }, { apiKey: 'geheim' }, { fetch }),
    ).rejects.toThrow('OpenSubtitles lehnt den Schlüssel ab.');
  });
});
