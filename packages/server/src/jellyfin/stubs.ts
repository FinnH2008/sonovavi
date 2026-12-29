/**
 * Was Jellyfin kann und Sonovavi nicht über diese Schnittstelle anbietet:
 * leere Listen beim Lesen, eine klare Absage beim Schreiben.
 */
import type { FastifyInstance } from 'fastify';
import { AppError } from '@sonovavi/core';
import { emptyResult } from './http.js';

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
  ['POST', '/Playlists'],
  ['POST', '/Playlists/:id/Items'],
  ['DELETE', '/Playlists/:id/Items'],
  ['DELETE', '/Items'],
  ['DELETE', '/Items/:id'],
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

export function stubRoutes(app: FastifyInstance): void {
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
  app.get('/Playlists/:id', () => ({
    OpenAccess: false,
    Shares: [],
    ItemIds: [],
  }));
  app.get('/Playlists/:id/Items', emptyResult);

  for (const [method, url] of UNSUPPORTED) {
    app.route({
      method,
      url,
      handler: () => {
        throw new AppError(
          'not_supported',
          'Das geht nur in der Weboberfläche von Sonovavi.',
          501,
        );
      },
    });
  }
}
