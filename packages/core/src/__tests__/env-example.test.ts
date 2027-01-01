import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EnvSchema } from '../config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const envExamplePath = path.resolve(here, '../../../../.env.example');
const text = readFileSync(envExamplePath, 'utf8');

// Nur docker-compose.yml liest diese Werte; die Anwendung kennt sie nicht.
const COMPOSE_ONLY_KEYS = [
  'FILME_HOST_PATH',
  'SERIEN_HOST_PATH',
  'VIDEOS_HOST_PATH',
  'SONOVAVI_VERSION',
  'COMPOSE_PROFILES',
  'SONOVAVI_DOMAIN',
];

const assignments = text
  .split(/\r?\n/)
  .map((line) => /^([A-Z][A-Z0-9_]*)="?(.*?)"?$/.exec(line))
  .filter((match): match is RegExpExecArray => match !== null);

const keys = assignments.map((match) => match[1] ?? '');
const schemaKeys = Object.keys(EnvSchema.shape);

describe('.env.example', () => {
  it('enthält jeden Schlüssel aus EnvSchema', () => {
    const missing = schemaKeys.filter((key) => !keys.includes(key));
    expect(missing).toEqual([]);
  });

  it('enthält nur Schlüssel aus EnvSchema oder aus docker-compose.yml', () => {
    const known = new Set([...schemaKeys, ...COMPOSE_ONLY_KEYS]);
    const unknown = keys.filter((key) => !known.has(key));
    expect(unknown).toEqual([]);
  });

  it('nennt jeden Schlüssel nur einmal', () => {
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('hat für jeden Schlüssel aus EnvSchema einen Wert, der die Prüfung besteht', () => {
    const env: Record<string, string> = {};
    for (const match of assignments) {
      if (match[1] !== undefined && match[2] !== undefined) {
        env[match[1]] = match[2];
      }
    }
    const parsed = EnvSchema.safeParse(env);
    expect(parsed.success).toBe(true);
  });
});
