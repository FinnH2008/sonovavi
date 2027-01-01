/**
 * Chromecast: Googles Web-Sender-Baustein laden und eine Vorstellung so
 * beschreiben, wie der Standard-Empfänger sie braucht.
 */
import type { PlayTicket } from '@sonovavi/core/browser';

const SDK =
  'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';

export type CastSupport = 'https' | 'browser' | 'ready';

/** Chrome gibt den Baustein nur auf sicheren Seiten frei. */
export function castSupport(page: object): CastSupport {
  if (!(page as { isSecureContext?: boolean }).isSecureContext) return 'https';
  return 'chrome' in page ? 'ready' : 'browser';
}

/** Der Fernseher fragt selbst an; „localhost“ wäre dort er selbst. */
export const reachable = (host: string): boolean =>
  !/^(localhost|127(\.\d+){3}|\[::1\])$/i.test(host);

export interface CastPlan {
  url: string;
  contentType: string;
  hls: boolean;
  title: string;
  subtitle?: string;
  image?: string;
  tracks: { id: number; url: string; name: string; language: string }[];
  activeTrackIds: number[];
  /** Sekunden in der gelieferten Datei. */
  currentTime: number;
}

/** Spurnummern beginnen beim Empfänger bei 1. */
export const trackId = (index: number): number => index + 1;

export function castPlan(ticket: PlayTicket, origin: string): CastPlan {
  const absolute = (url: string) => new URL(url, origin).href;
  const tracks = ticket.file.subtitles.flatMap((track) =>
    track.isText && track.url
      ? [
          {
            id: trackId(track.index),
            url: absolute(track.url),
            name: track.label,
            language: track.language ?? 'und',
          },
        ]
      : [],
  );
  const { item } = ticket;
  const chosen = trackId(ticket.subtitleIndex ?? -1);
  return {
    url: absolute(ticket.url),
    contentType: ticket.isHls ? 'application/x-mpegurl' : ticket.mime,
    hls: ticket.isHls,
    title: item.title,
    ...(item.seriesTitle && { subtitle: item.seriesTitle }),
    ...(ticket.image && { image: absolute(ticket.image) }),
    tracks,
    activeTrackIds: tracks.some((track) => track.id === chosen) ? [chosen] : [],
    currentTime: ticket.startMs / 1000,
  };
}

// Nur der Teil von Googles Schnittstellen, den wir benutzen. --------------------

type Done = () => void;
type Failed = (error: unknown) => void;

export interface CastMedia {
  media?: { contentId?: string };
  playerState: 'IDLE' | 'PLAYING' | 'PAUSED' | 'BUFFERING';
  idleReason: 'CANCELLED' | 'INTERRUPTED' | 'FINISHED' | 'ERROR' | null;
  getEstimatedTime(): number;
  play(request: null, done: Done, failed: Failed): void;
  pause(request: null, done: Done, failed: Failed): void;
  stop(request: null, done: Done, failed: Failed): void;
  seek(request: object, done: Done, failed: Failed): void;
  editTracksInfo(request: object, done: Done, failed: Failed): void;
}

export interface CastSession {
  loadMedia(request: object): Promise<unknown>;
  getMediaSession(): CastMedia | null;
  getCastDevice(): { friendlyName: string };
  getVolume(): number;
  setVolume(level: number): Promise<unknown>;
}

export interface CastContext {
  setOptions(options: object): void;
  requestSession(): Promise<unknown>;
  getCastState(): string;
  getCurrentSession(): CastSession | null;
  endCurrentSession(stopCasting: boolean): void;
  addEventListener(type: string, listener: Done): void;
  removeEventListener(type: string, listener: Done): void;
}

type Constructor<T = Record<string, unknown>> = new (...args: unknown[]) => T;

export interface CastGlobals {
  cast: {
    framework: {
      CastContext: { getInstance(): CastContext };
      CastContextEventType: {
        CAST_STATE_CHANGED: string;
        SESSION_STATE_CHANGED: string;
      };
    };
  };
  chrome: {
    cast: {
      AutoJoinPolicy: { ORIGIN_SCOPED: string };
      Image: Constructor;
      media: {
        DEFAULT_MEDIA_RECEIVER_APP_ID: string;
        MediaInfo: Constructor;
        GenericMediaMetadata: Constructor;
        Track: Constructor;
        LoadRequest: Constructor;
        SeekRequest: Constructor;
        EditTracksInfoRequest: Constructor;
        TrackType: { TEXT: string };
        TextTrackType: { SUBTITLES: string };
        HlsSegmentFormat: { TS: string };
        HlsVideoSegmentFormat: { MPEG2_TS: string };
      };
    };
  };
}

export const castGlobals = () => window as unknown as CastGlobals;

/** Der Auftrag an den Empfänger. */
export function loadRequest(plan: CastPlan): object {
  const { media, Image } = castGlobals().chrome.cast;
  const info = new media.MediaInfo(plan.url, plan.contentType);
  const metadata = new media.GenericMediaMetadata();
  metadata.title = plan.title;
  metadata.subtitle = plan.subtitle;
  if (plan.image) metadata.images = [new Image(plan.image)];
  info.metadata = metadata;
  info.tracks = plan.tracks.map((entry) => {
    const track = new media.Track(entry.id, media.TrackType.TEXT);
    track.trackContentId = entry.url;
    track.trackContentType = 'text/vtt';
    track.subtype = media.TextTrackType.SUBTITLES;
    track.name = entry.name;
    track.language = entry.language;
    return track;
  });
  // Unsere Umwandlung für den Chromecast liefert immer MPEG-TS.
  if (plan.hls) {
    info.hlsSegmentFormat = media.HlsSegmentFormat.TS;
    info.hlsVideoSegmentFormat = media.HlsVideoSegmentFormat.MPEG2_TS;
  }
  const request = new media.LoadRequest(info);
  request.currentTime = plan.currentTime;
  request.activeTrackIds = plan.activeTrackIds;
  request.autoplay = true;
  return request;
}

let loading: Promise<CastContext | undefined> | undefined;

/**
 * Lädt den Baustein höchstens einmal. Ohne HTTPS, in anderen Browsern oder
 * wenn gstatic.com nicht erreichbar ist, bleibt es still bei „nicht da“.
 */
export function loadCast(): Promise<CastContext | undefined> {
  if (castSupport(window) !== 'ready') return Promise.resolve(undefined);
  loading ??= new Promise((resolve) => {
    Object.assign(window, {
      __onGCastApiAvailable: (available: boolean) => {
        if (!available) {
          resolve(undefined);
          return;
        }
        const { cast, chrome } = castGlobals();
        const context = cast.framework.CastContext.getInstance();
        context.setOptions({
          receiverApplicationId:
            chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
          autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
        });
        resolve(context);
      },
    });
    const script = document.createElement('script');
    script.src = SDK;
    script.onerror = () => {
      loading = undefined;
      script.remove();
      resolve(undefined);
    };
    document.head.append(script);
  });
  return loading;
}
