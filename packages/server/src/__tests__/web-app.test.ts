import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '@sonovavi/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolvePaths } from '../paths.js';
import { testServer, type TestServer } from './api-helpers.js';

let server: TestServer;
let web: string;

beforeAll(async () => {
  web = await fs.mkdtemp(path.join(os.tmpdir(), 'sonovavi-web-'));
  await fs.mkdir(path.join(web, 'assets'));
  await fs.writeFile(path.join(web, 'index.html'), '<title>Sonovavi</title>');
  await fs.writeFile(path.join(web, 'assets', 'app.js'), 'export {};');
  const config = loadConfig({ DATA_DIR: path.join(web, 'data') });
  server = await testServer({}, { paths: { ...resolvePaths(config), web } });
});
afterAll(async () => {
  await server.close();
  await fs.rm(web, { recursive: true, force: true });
});

const get = (url: string, accept = 'text/html') =>
  server.app.inject({ method: 'GET', url, headers: { accept } });

describe('Auslieferung der Web-App', () => {
  it('schickt die Startseite auch für Unterseiten und ohne Accept', async () => {
    for (const response of [await get('/abend'), await get('/', '*/*')]) {
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('<title>Sonovavi</title>');
    }
  });

  it('liefert Dateien aus dem Build und sonst 404', async () => {
    const asset = await get('/assets/app.js', '*/*');
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toBe('export {};');
    expect(asset.headers['cache-control']).toContain('immutable');
    for (const url of ['/assets/fehlt.js', '/api/nichts', '/..%2fdata']) {
      expect((await get(url, '*/*')).statusCode).toBe(404);
    }
  });
});
