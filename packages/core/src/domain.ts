export const ITEM_TYPES = [
  'movie',
  'series',
  'season',
  'episode',
  'video',
  'extra',
  'collection',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const LIBRARY_KINDS = ['movies', 'shows', 'videos', 'photos'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

export const IMAGE_KINDS = [
  'poster',
  'backdrop',
  'logo',
  'thumb',
  'banner',
] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export const EXTRA_KINDS = [
  'trailer',
  'behind',
  'deleted',
  'interview',
  'featurette',
  'scene',
  'short',
  'theme',
  'other',
] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];

export type SegmentKind = 'intro' | 'outro' | 'recap' | 'preview';
export type SegmentSource = 'chapters' | 'audio' | 'light' | 'manual';

export type CreditKind =
  | 'actor'
  | 'guest'
  | 'director'
  | 'writer'
  | 'creator'
  | 'producer'
  | 'composer'
  | 'camera'
  | 'editor';

export interface MediaStreamInfo {
  index: number;
  type: 'video' | 'audio' | 'subtitle' | 'attachment';
  codec: string;
  /** Kennzeichen im Container, etwa `hvc1`; Apple-Player unterscheiden danach. */
  codecTag?: string;
  profile?: string;
  level?: number;
  language?: string;
  title?: string;
  isDefault: boolean;
  isForced: boolean;
  isHearingImpaired?: boolean;
  isCommentary?: boolean;
  bitrate?: number;
  width?: number;
  height?: number;
  fps?: number;
  bitDepth?: number;
  pixelFormat?: string;
  sampleAspect?: string;
  colorTransfer?: string;
  colorPrimaries?: string;
  colorSpace?: string;
  dynamicRange?: DynamicRange;
  interlaced?: boolean;
  refFrames?: number;
  channels?: number;
  channelLayout?: string;
  sampleRate?: number;
  /** Bild-Untertitel (PGS, VobSub) lassen sich nicht in Text wandeln. */
  isTextSubtitle?: boolean;
  /** Nur bei Untertiteln, die als eigene Datei daneben liegen. */
  externalPath?: string;
}

export type DynamicRange =
  | 'SDR'
  | 'HDR10'
  | 'HDR10Plus'
  | 'HLG'
  | 'DOVI'
  | 'DOVIWithHDR10'
  | 'DOVIWithHLG'
  | 'DOVIWithSDR';

export interface Chapter {
  startMs: number;
  title: string;
}

export interface MediaProbe {
  container: string;
  durationMs: number;
  bitrate: number;
  streams: MediaStreamInfo[];
  chapters: Chapter[];
  tags: Record<string, string>;
}

export interface Rating {
  source: string;
  value: number;
  /** Höchster möglicher Wert, zum Beispiel 10 oder 100. */
  max: number;
  votes?: number;
  /** Kennung des Dienstes, der die Wertung geliefert hat. */
  provider?: string;
}

export interface Money {
  amount: number;
  /** ISO 4217, etwa „USD“. */
  currency: string;
}

/** Angaben zur Entstehung, die nicht jeder Titel hat. */
export interface ItemFacts {
  filmingLocations?: string[];
  /** Vorlage, etwa ein Roman. */
  basedOn?: string[];
  budget?: Money;
  boxOffice?: Money;
  /** Namen der gewonnenen Auszeichnungen. */
  awardList?: string[];
  nominations?: number;
}
