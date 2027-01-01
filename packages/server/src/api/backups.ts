/**
 * Verwaltung: Sicherungen der Datenbank. Sie enthalten Passwort-Hashes und
 * Anmeldungen, darum geht jeder Weg hier nur mit dem Recht zur Verwaltung.
 */
import { createReadStream } from 'node:fs';
import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { ApiBackups } from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { param } from './http.js';
import { contentDisposition } from './stream.js';

export function backupRoutes(app: FastifyInstance, ctx: AppContext): void {
  const base = '/api/admin/backups';
  const { backups } = ctx;
  const overview = async (): Promise<ApiBackups> => ({
    backups: await backups.list(),
    pending: await backups.pending(),
    uploadLimit: backups.uploadLimit,
  });

  app.get(base, (request) => {
    ctx.auth.requireAdmin(request);
    return overview();
  });

  app.post(base, async (request) => {
    ctx.auth.requireAdmin(request);
    await backups.create('manual');
    return overview();
  });

  app.get(`${base}/:name`, async (request, reply) => {
    ctx.auth.requireAdmin(request);
    const name = param(request, 'name');
    const file = await backups.file(name);
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-length', file.size)
      .header('content-disposition', contentDisposition(name))
      .header('cache-control', 'no-store')
      .send(createReadStream(file.path));
  });

  app.delete(`${base}/:name`, async (request) => {
    ctx.auth.requireAdmin(request);
    await backups.remove(param(request, 'name'));
    return overview();
  });

  app.post(`${base}/:name/restore`, async (request) => {
    ctx.auth.requireAdmin(request);
    await backups.stage(param(request, 'name'));
    ctx.log.warn(
      'Eine Sicherung ist vorgemerkt und wird beim nächsten Start eingespielt.',
    );
    return overview();
  });

  app.delete('/api/admin/restore', async (request) => {
    ctx.auth.requireAdmin(request);
    await backups.cancel();
    return overview();
  });

  // Eigener Bereich: Hier kommt der Körper als Datenstrom an.
  void app.register((scope, _options, done) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_request, payload, ready) => {
      ready(null, payload);
    });
    scope.put(
      `${base}/upload`,
      {
        // Erst prüfen, dann Daten annehmen.
        onRequest: (request, _reply, next) => {
          ctx.auth.requireAdmin(request);
          next();
        },
      },
      async (request) => {
        const length = request.headers['content-length'];
        await backups.upload(
          request.body as Readable,
          length === undefined ? undefined : Number(length),
        );
        return overview();
      },
    );
    done();
  });
}
