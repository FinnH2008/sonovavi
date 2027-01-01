import type { CreditKind, ImageKind, ItemFacts, Rating } from '@sonovavi/core';

export type LookupKind = 'movie' | 'series';

export interface LookupInput {
  kind: LookupKind;
  title: string;
  year?: number;
  /** Bereits bekannte Kennungen, etwa { tmdb: '603', imdb: 'tt0133093' }. */
  ids: Record<string, string>;
  /** Zweistellig; ohne Angabe die Sprache des Servers. */
  language?: string;
  /** Ordner der Datei, für lokale NFO-Dateien und Bilder. */
  folder?: string;
  /** Vollständiger Pfad der Videodatei (nur Filme). */
  file?: string;
}

export interface SearchHit {
  provider: string;
  id: string;
  title: string;
  originalTitle?: string;
  year?: number;
  overview?: string;
  posterUrl?: string;
  /** 0 bis 1, siehe `scoreHit`. */
  confidence: number;
}

export interface FoundImage {
  kind: ImageKind;
  /** https-Adresse oder absoluter Dateipfad. */
  url: string;
  previewUrl?: string;
  width?: number;
  height?: number;
  language?: string;
  score?: number;
}

export interface FoundCredit {
  name: string;
  kind: CreditKind;
  role?: string;
  imageUrl?: string;
  tmdbId?: string;
}

export interface FoundEpisode {
  season: number;
  episode: number;
  title?: string;
  overview?: string;
  airDate?: string;
  runtimeMs?: number;
  score?: number;
  stillUrl?: string;
  ids?: Record<string, string>;
  credits?: FoundCredit[];
}

export interface FoundSeason {
  season: number;
  title?: string;
  overview?: string;
  airDate?: string;
  posterUrl?: string;
}

/** Alles, was ein Dienst über einen Titel weiß. Fehlendes bleibt weg. */
export interface TitleDetails extends ItemFacts {
  ids?: Record<string, string>;
  title?: string;
  originalTitle?: string;
  tagline?: string;
  overview?: string;
  year?: number;
  premiereDate?: string;
  endDate?: string;
  status?: 'running' | 'ended' | 'canceled' | 'planned' | 'released';
  runtimeMs?: number;
  ratingLabel?: string;
  score?: number;
  criticScore?: number;
  language?: string;
  country?: string;
  awards?: string;
  homepage?: string;
  trailerUrl?: string;
  genres?: string[];
  studios?: string[];
  networks?: string[];
  keywords?: string[];
  credits?: FoundCredit[];
  ratings?: Rating[];
  images?: FoundImage[];
  /** Filmreihe, etwa „Der Pate Filmreihe“. */
  collection?: {
    id: string;
    name: string;
    posterUrl?: string;
    backdropUrl?: string;
  };
  seasons?: FoundSeason[];
  episodes?: FoundEpisode[];
}

export interface PersonDetails {
  biography?: string;
  birthday?: string;
  deathday?: string;
  birthplace?: string;
  imageUrl?: string;
}

export interface ProviderContext {
  /** Zweistellig, etwa „de“. */
  language: string;
  /** Zweistellig, etwa „DE“. */
  country: string;
  /** Schlüssel je Dienst. */
  keys: Record<string, string>;
  /** Für Tests austauschbar. */
  fetch: typeof globalThis.fetch;
  /** Ablage für heruntergeladene Datensätze. */
  dataDir?: string;
  signal?: AbortSignal;
}

export interface MetadataProvider {
  id: string;
  name: string;
  description: string;
  needsKey: boolean;
  kinds: readonly ('movie' | 'series' | 'anime')[];
  provides: readonly string[];
  signupUrl?: string;
  attribution?: string;
  /** Sucht nach Titel und Jahr. Dienste, die nur ergänzen, lassen das weg. */
  search?(input: LookupInput, ctx: ProviderContext): Promise<SearchHit[]>;
  /** `ids` enthält alles, was die Dienste davor gefunden haben. */
  fetch(
    input: LookupInput,
    ctx: ProviderContext,
  ): Promise<TitleDetails | undefined>;
  person?(
    input: { name: string; tmdbId?: string },
    ctx: ProviderContext,
  ): Promise<PersonDetails | undefined>;
}

/** Ergebnis aus allen Diensten, mit Herkunft je Feld. */
export interface MergedDetails extends TitleDetails {
  sources: Record<string, string>;
}

export interface LookupResult {
  state: 'matched' | 'unmatched';
  confidence: number;
  details: MergedDetails;
  /** Dienste, die nicht geantwortet haben, mit Grund. */
  problems: { provider: string; message: string }[];
}
