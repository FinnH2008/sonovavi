import type {
  SubtitlePlaybackMode,
  UserConfiguration,
  UserDto,
  UserPolicy,
} from '@jellyfin/sdk/lib/generated-client/models';
import { normalizeLanguage } from '@sonovavi/core';
import {
  bitrateLimit,
  mayAccessRemotely,
  mayDownload,
  type UserRow,
} from '@sonovavi/db';
import { isoDate } from './common.js';

const AUTH_PROVIDER =
  'Jellyfin.Server.Implementations.Users.DefaultAuthenticationProvider';
const RESET_PROVIDER =
  'Jellyfin.Server.Implementations.Users.DefaultPasswordResetProvider';

const SUBTITLE_MODES: Record<string, SubtitlePlaybackMode> = {
  off: 'None',
  smart: 'Smart',
  always: 'Always',
  forced: 'OnlyForced',
};

export function subtitleModeFrom(mode: string): string {
  const found = Object.entries(SUBTITLE_MODES).find(
    ([, jellyfin]) => jellyfin.toLowerCase() === mode.toLowerCase(),
  );
  return found?.[0] ?? 'smart';
}

function record(raw: string): Record<string, unknown> {
  const value: unknown = JSON.parse(raw);
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'string')
    : [];

const flag = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

export function toUserConfiguration(user: UserRow): UserConfiguration {
  const stored = record(user.jellyfin_config);
  return {
    PlayDefaultAudioTrack: flag(stored.PlayDefaultAudioTrack, true),
    SubtitleLanguagePreference:
      normalizeLanguage(user.subtitle_language ?? undefined) ?? '',
    AudioLanguagePreference:
      normalizeLanguage(user.audio_language ?? undefined) ?? '',
    DisplayMissingEpisodes: false,
    GroupedFolders: stringList(stored.GroupedFolders),
    SubtitleMode: SUBTITLE_MODES[user.subtitle_mode] ?? 'Default',
    DisplayCollectionsView: flag(stored.DisplayCollectionsView, false),
    EnableLocalPassword: false,
    OrderedViews: stringList(stored.OrderedViews),
    LatestItemsExcludes: stringList(stored.LatestItemsExcludes),
    MyMediaExcludes: stringList(stored.MyMediaExcludes),
    HidePlayedInLatest: flag(stored.HidePlayedInLatest, true),
    RememberAudioSelections: flag(stored.RememberAudioSelections, true),
    RememberSubtitleSelections: flag(stored.RememberSubtitleSelections, true),
    EnableNextEpisodeAutoPlay: flag(stored.EnableNextEpisodeAutoPlay, true),
    CastReceiverId:
      typeof stored.CastReceiverId === 'string' ? stored.CastReceiverId : '',
  };
}

export function toUserPolicy(user: UserRow): UserPolicy {
  const admin = user.is_admin === 1;
  const libraries =
    user.library_ids === null
      ? null
      : (JSON.parse(user.library_ids) as string[]);
  return {
    IsAdministrator: admin,
    IsHidden: user.is_hidden === 1,
    EnableCollectionManagement: admin,
    EnableSubtitleManagement: false,
    EnableLyricManagement: false,
    IsDisabled: false,
    MaxParentalRating: user.max_age,
    BlockedTags: [],
    AllowedTags: [],
    EnableUserPreferenceAccess: true,
    AccessSchedules: [],
    BlockUnratedItems: [],
    EnableRemoteControlOfOtherUsers: admin,
    EnableSharedDeviceControl: true,
    EnableRemoteAccess: mayAccessRemotely(user),
    EnableLiveTvManagement: false,
    EnableLiveTvAccess: false,
    EnableMediaPlayback: true,
    EnableAudioPlaybackTranscoding: true,
    EnableVideoPlaybackTranscoding: true,
    EnablePlaybackRemuxing: true,
    ForceRemoteSourceTranscoding: false,
    EnableContentDeletion: false,
    EnableContentDeletionFromFolders: [],
    EnableContentDownloading: mayDownload(user),
    EnableSyncTranscoding: false,
    EnableMediaConversion: false,
    EnabledDevices: [],
    EnableAllDevices: true,
    EnabledChannels: [],
    EnableAllChannels: false,
    EnabledFolders: libraries ?? [],
    EnableAllFolders: libraries === null,
    InvalidLoginAttemptCount: 0,
    LoginAttemptsBeforeLockout: -1,
    MaxActiveSessions: 0,
    EnablePublicSharing: false,
    BlockedMediaFolders: [],
    BlockedChannels: [],
    RemoteClientBitrateLimit: bitrateLimit(user, true) ?? 0,
    AuthenticationProviderId: AUTH_PROVIDER,
    PasswordResetProviderId: RESET_PROVIDER,
    SyncPlayAccess: 'None',
  };
}

export function toUser(user: UserRow, serverId: string): UserDto {
  // Ein Konto nur mit PIN verlangt sie auch von den Apps, als Passwort.
  const hasPassword = user.password_hash !== null || user.pin_hash !== null;
  return {
    Id: user.id,
    Name: user.name,
    ServerId: serverId,
    HasPassword: hasPassword,
    HasConfiguredPassword: hasPassword,
    HasConfiguredEasyPassword: false,
    EnableAutoLogin: false,
    ...(user.last_login_at !== null && {
      LastLoginDate: isoDate(user.last_login_at),
    }),
    ...(user.last_seen_at !== null && {
      LastActivityDate: isoDate(user.last_seen_at),
    }),
    Configuration: toUserConfiguration(user),
    Policy: toUserPolicy(user),
  };
}
