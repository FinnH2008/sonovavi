/**
 * Vorab umgewandelte Fassungen für die Apps. Eine Fassung hat ihre eigene
 * `MediaSourceId`; daran erkennen alle späteren Abrufe, was läuft. Ihre
 * Tonspuren zählen anders als die der Quelle, die Untertitel gleich.
 */
import type { MediaFile } from '@sonovavi/db';
import {
  decideStream,
  type DecideOptions,
  type DeviceProfile,
  type StreamDecision,
} from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';
import { versionFile, type ReadyVersion } from '../versions/select.js';

/** Die Datei hinter einer `MediaSourceId`, auch wenn sie eine Fassung meint. */
export const sourceFileId = (ctx: AppContext, sourceId: string): string =>
  ctx.versions.get(sourceId)?.file_id ?? sourceId;

const firstAudio = (version: ReadyVersion): number =>
  version.info.streams.find((stream) => stream.type === 'audio')?.index ?? 1;

/** Spurnummer der Fassung → Spurnummer der Quelle. */
export function sourceAudioIndex(version: ReadyVersion, index: number): number {
  return version.info.audio[index - firstAudio(version)] ?? index;
}

export interface AppVersion {
  version: ReadyVersion;
  file: MediaFile;
  decision: StreamDecision;
}

/** Beste Fassung, die die App unverändert abspielt. */
export function versionForApp(
  ctx: AppContext,
  source: MediaFile,
  profile: DeviceProfile | undefined,
  options: DecideOptions,
): AppVersion | undefined {
  const versions = ctx.versions
    .ready(source)
    .sort((a, b) => b.info.height - a.info.height);
  for (const version of versions) {
    const base = versionFile(version, source);
    const taken = new Set(base.streams.map((stream) => stream.index));
    const subtitles = source.streams
      .filter(
        (stream) =>
          stream.type === 'subtitle' &&
          stream.isTextSubtitle &&
          !taken.has(stream.index),
      )
      // Auch eingebettete kommen hier als eigene Datei aus der Quelle.
      .map((stream) => ({
        ...stream,
        externalPath: stream.externalPath ?? source.path,
      }));
    const file = { ...base, streams: [...base.streams, ...subtitles] };

    const { audioIndex, subtitleIndex } = options;
    const position =
      audioIndex === undefined ? 0 : version.info.audio.indexOf(audioIndex);
    // Bild-Untertitel kann nur die Umwandlung ins Bild rechnen.
    const missing =
      subtitleIndex !== undefined &&
      subtitleIndex >= 0 &&
      !subtitles.some((stream) => stream.index === subtitleIndex);
    if (missing || position < 0) continue;
    const decision = decideStream(file, profile, {
      ...options,
      ...(audioIndex !== undefined && {
        audioIndex: firstAudio(version) + position,
      }),
      enableTranscoding: false,
    });
    const chosen = decision.subtitles.get(decision.subtitleIndex);
    if (decision.directPlay && chosen?.method !== 'Encode') {
      return { version, file, decision };
    }
  }
  return undefined;
}
