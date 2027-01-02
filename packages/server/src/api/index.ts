import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { accessRoutes } from './access.js';
import { accountRoutes } from './account.js';
import { actionRoutes } from './actions.js';
import { adminRoutes } from './admin.js';
import { assetRoutes } from './assets.js';
import { backupRoutes } from './backups.js';
import { collectionRoutes } from './collections.js';
import { connectRoutes } from './connect.js';
import { detailRoutes } from './detail.js';
import { diaryRoutes } from './diary.js';
import { downloadRoutes } from './download.js';
import { eventRoutes } from './events.js';
import { exploreRoutes } from './explore.js';
import { filterRoutes } from './filters.js';
import { historyRoutes } from './history.js';
import { homeRoutes } from './home.js';
import { integrationRoutes } from './integrations.js';
import { inviteRoutes } from './invites.js';
import { itemListRoutes } from './items.js';
import { liveTvRoutes } from './livetv.js';
import { logRoutes } from './log.js';
import { mediaRoutes } from './media.js';
import { noticeRoutes } from './notices.js';
import { photoRoutes } from './photos.js';
import { playRoutes } from './play.js';
import { playlistRoutes } from './playlists.js';
import { providerRoutes } from './providers.js';
import { roomRoutes } from './rooms.js';
import { setupRoutes } from './setup.js';
import { streamRoutes } from './stream.js';
import { taskRoutes } from './tasks.js';
import { transferRoutes } from './transfer.js';
import { twoFactorRoutes } from './twofactor.js';
import { userRoutes } from './users.js';
import { versionRoutes } from './versions.js';

export function registerApi(app: FastifyInstance, ctx: AppContext): void {
  for (const register of [
    setupRoutes,
    accountRoutes,
    accessRoutes,
    homeRoutes,
    itemListRoutes,
    filterRoutes,
    detailRoutes,
    actionRoutes,
    assetRoutes,
    playRoutes,
    streamRoutes,
    downloadRoutes,
    exploreRoutes,
    connectRoutes,
    diaryRoutes,
    collectionRoutes,
    playlistRoutes,
    adminRoutes,
    historyRoutes,
    logRoutes,
    taskRoutes,
    backupRoutes,
    integrationRoutes,
    transferRoutes,
    noticeRoutes,
    mediaRoutes,
    userRoutes,
    twoFactorRoutes,
    inviteRoutes,
    providerRoutes,
    versionRoutes,
    liveTvRoutes,
    photoRoutes,
  ]) {
    register(app, ctx);
  }
  const rooms = roomRoutes(app, ctx);
  app.addHook('onClose', (_instance, done) => {
    rooms.stop();
    done();
  });
  eventRoutes(app, ctx, rooms);
}
