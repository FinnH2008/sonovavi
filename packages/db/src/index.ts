import { standalone } from './backup.js';
import { createFileRepo } from './files.js';
import { createFilterRepo } from './filters.js';
import { createHomeRepo } from './home.js';
import {
  createApiKeyRepo,
  createNoticeRepo,
  createWebhookRepo,
} from './integrations.js';
import { openDatabase, type Sqlite } from './connection.js';
import { createItemRepo, createLibraryRepo } from './items.js';
import { createLiveTvRepo } from './livetv.js';
import { createMediaRepo } from './media.js';
import { createPhotoRepo } from './photos.js';
import { createPlaylistRepo } from './playlists.js';
import { createSettingsRepo, createUserRepo } from './users.js';
import { createInviteRepo, createTotpRepo } from './security.js';
import { createVersionRepo } from './versions.js';
import { createWatchRepo } from './watching.js';

export * from './backup.js';
export * from './connection.js';
export * from './files.js';
export * from './filters.js';
export * from './home.js';
export * from './integrations.js';
export * from './items.js';
export * from './livetv.js';
export * from './media.js';
export * from './photos.js';
export * from './playlists.js';
export * from './rows.js';
export * from './users.js';
export * from './versions.js';
export * from './watching.js';

function buildStore(file: string) {
  const db: Sqlite = openDatabase(file);
  return {
    settings: createSettingsRepo(db),
    users: createUserRepo(db),
    totp: createTotpRepo(db),
    invites: createInviteRepo(db),
    libraries: createLibraryRepo(db),
    items: createItemRepo(db),
    photos: createPhotoRepo(db),
    files: createFileRepo(db),
    versions: createVersionRepo(db),
    watching: createWatchRepo(db),
    playlists: createPlaylistRepo(db),
    home: createHomeRepo(db),
    filters: createFilterRepo(db),
    media: createMediaRepo(db),
    liveTv: createLiveTvRepo(db),
    apiKeys: createApiKeyRepo(db),
    webhooks: createWebhookRepo(db),
    notices: createNoticeRepo(db),
    /** Stimmige Kopie im laufenden Betrieb über die Sicherungsschnittstelle. */
    backup: async (target: string): Promise<void> => {
      await db.backup(target);
      standalone(target);
    },
    transaction: <T>(run: () => T): T => db.transaction(run)(),
    close: () => {
      if (db.open) db.close();
    },
  };
}
export type Store = ReturnType<typeof buildStore>;

export function createStore(file: string): Store {
  return buildStore(file);
}
