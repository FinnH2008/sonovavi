/**
 * Was Jellyfin kann und Sonovavi nicht über diese Schnittstelle anbietet:
 * leere Listen beim Lesen, eine klare Absage beim Schreiben.
 */
import type { FastifyInstance } from 'fastify';
import { AppError } from '@sonovavi/core';
import type { AppContext } from '../context.js';
import { requirePlaylistRight } from '../playlists.js';
import { emptyResult, identityOf, idParam } from './http.js';

const RESULTS = [
  '/LiveTv/Channels',
  '/LiveTv/Programs',
  '/LiveTv/Programs/Recommended',
  '/LiveTv/Recordings',
  '/LiveTv/Timers',
  '/LiveTv/SeriesTimers',
  '/Channels',
];
const ADMIN_RESULTS = ['/Devices', '/Auth/Keys', '/System/ActivityLog/Entries'];
const ADMIN_LISTS = [
  '/ScheduledTasks',
  '/Plugins',
  '/Packages',
  '/Repositories',
  '/System/Logs',
];
const LISTS = ['/SyncPlay/List', '/web/ConfigurationPages'];

const UNSUPPORTED = [
  ['DELETE', '/Items'],
  ['POST', '/Items/:id'],
  ['POST', '/Items/:id/Images/:type'],
  ['DELETE', '/Items/:id/Images/:type'],
  ['POST', '/Users/New'],
  ['POST', '/Users/Password'],
  ['POST', '/Users/:userId/Password'],
  ['POST', '/Users/:userId/Policy'],
  ['POST', '/Users/:userId'],
  ['POST', '/Users'],
  ['DELETE', '/Users/:userId'],
  ['POST', '/UserImage'],
  ['DELETE', '/UserImage'],
  ['POST', '/Library/VirtualFolders'],
  ['DELETE', '/Library/VirtualFolders'],
  ['POST', '/System/Configuration'],
  ['POST', '/System/Restart'],
  ['POST', '/System/Shutdown'],
  ['POST', '/SyncPlay/New'],
  ['POST', '/SyncPlay/Join'],
] as const;

function unsupported(): never {
  throw new AppError(
    'not_supported',
    'Das geht nur in der Weboberfläche von Sonovavi.',
    501,
  );
}

export function stubRoutes(app: FastifyInstance, ctx: AppContext): void {
  const admin = { config: { access: 'admin' as const } };

  for (const url of RESULTS) app.get(url, emptyResult);
  for (const url of ADMIN_RESULTS) app.get(url, admin, emptyResult);
  for (const url of ADMIN_LISTS) app.get(url, admin, () => []);
  for (const url of LISTS) app.get(url, () => []);

  app.get('/LiveTv/Info', () => ({
    Services: [],
    IsEnabled: false,
    EnabledUsers: [],
  }));
  app.get('/LiveTv/GuideInfo', () => ({
    StartDate: new Date().toISOString(),
    EndDate: new Date().toISOString(),
  }));
  // Löschen dürfen Apps nur die eigenen Wiedergabelisten.
  app.delete('/Items/:id', (request, reply) => {
    const { user } = identityOf(ctx, request);
    const id = idParam(request);
    if (!ctx.store.playlists.get(id, user.id)) unsupported();
    requirePlaylistRight(ctx, user.id);
    ctx.store.playlists.remove(id);
    return reply.code(204).send();
  });

  for (const [method, url] of UNSUPPORTED) {
    app.route({ method, url, handler: unsupported });
  }
}
