#!/usr/bin/env node
import os from 'node:os';
import {
  AppError,
  ConfigError,
  loadConfig,
  type AppConfig,
} from '@sonovavi/core';
import { createStore } from '@sonovavi/db';
import { buildApp } from './app.js';
import { resolvePaths } from './paths.js';

const STOP_LIMIT_MS = 8000;

/** Alle Adressen, unter denen Geräte im Heimnetz den Server erreichen. */
function addresses(host: string, port: number): string[] {
  if (host !== '0.0.0.0' && host !== '::') return [`http://${host}:${port}`];
  const found = Object.values(os.networkInterfaces())
    .flat()
    .filter((entry) => entry?.family === 'IPv4' && !entry.internal)
    .flatMap((entry) => (entry ? `http://${entry.address}:${port}` : []));
  return [`http://localhost:${port}`, ...found];
}

/** Notausgang: `sonovavi reset-2fa <Name>`, wenn Handy und Codes weg sind. */
function resetSecondFactor(config: AppConfig, name: string): void {
  const store = createStore(resolvePaths(config).database);
  try {
    const user = store.users.getByName(name);
    if (!user) throw new ConfigError(`Das Konto „${name}“ gibt es nicht.`);
    store.totp.remove(user.id);
    store.users.deleteSessionsOf(user.id);
    console.log(`Zwei-Faktor-Anmeldung für „${user.name}“ ist aus.`);
  } finally {
    store.close();
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const [command, name] = process.argv.slice(2);
  if (command === 'reset-2fa') {
    resetSecondFactor(config, name ?? '');
    return;
  }
  const server = await buildApp(config);
  const { log } = server.app;

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info(`${signal}: ${config.APP_NAME} wird beendet.`);
    // Hängt etwas, soll der Prozess trotzdem gehen.
    const limit = setTimeout(() => process.exit(1), STOP_LIMIT_MS);
    limit.unref();
    server.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        log.error({ err: error }, 'Beenden fehlgeschlagen');
        process.exit(1);
      },
    );
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const port = await server.start();
  const where = addresses(config.HOST, port).join('  oder  ');
  log.info(
    server.ctx.store.users.count() === 0
      ? `Willkommen bei ${config.APP_NAME}. Richte den Server im Browser ein: ${where}`
      : `${config.APP_NAME} läuft: ${where}`,
  );
}

main().catch((error: unknown) => {
  // Vor dem Start gibt es noch keinen Logger.
  console.error(error instanceof AppError ? error.message : error);
  process.exit(1);
});
