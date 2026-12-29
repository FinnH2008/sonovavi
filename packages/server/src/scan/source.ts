import type { ArtworkCandidate } from '@sonovavi/core';
import type {
  FoundEpisode,
  FoundImage,
  LookupInput,
  LookupKind,
  LookupResult,
  PersonDetails,
  SearchHit,
} from '@sonovavi/metadata';

/**
 * Was das Einlesen von den Metadatendiensten braucht. Alles außer
 * `lookupLocal` passt unmittelbar auf `createMetadata` und seine Helfer.
 */
export interface MetadataSource {
  lookup(input: LookupInput, signal?: AbortSignal): Promise<LookupResult>;
  search(input: LookupInput, signal?: AbortSignal): Promise<SearchHit[]>;
  fetchById(
    kind: LookupKind,
    provider: string,
    id: string,
    input: LookupInput,
    signal?: AbortSignal,
  ): Promise<LookupResult>;
  images(input: LookupInput): Promise<ArtworkCandidate[]>;
  /** Nur NFO-Dateien und Bilder neben dem Video, ohne jede Anfrage ins Netz. */
  lookupLocal(input: LookupInput): Promise<LookupResult>;
  person(input: {
    name: string;
    tmdbId?: string;
  }): Promise<PersonDetails | undefined>;
  readEpisodeNfo(file: string): Promise<FoundEpisode[]>;
  findLocalImages(folder: string, stem?: string): Promise<FoundImage[]>;
}
