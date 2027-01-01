/** Wann eine vorab umgewandelte Fassung an die Stelle des Originals tritt. */
import type { PlayRequest } from '@sonovavi/core';
import type { MediaFile, VersionMeta, VersionRow } from '@sonovavi/db';

export interface ReadyVersion extends VersionRow {
  meta: string;
  info: VersionMeta;
  path: string;
}

/** Die Fassung als Datei, wie die Entscheidung über die Wiedergabe sie kennt. */
export function versionFile(
  version: ReadyVersion,
  source: MediaFile,
): MediaFile {
  const { info } = version;
  let audio = 0;
  return {
    ...source,
    id: version.id,
    path: version.path,
    size: version.size,
    mtimeMs: version.created_at,
    quality: version.profile,
    container: 'mp4',
    durationMs: info.durationMs,
    bitrate: info.bitrate,
    width: info.width,
    height: info.height,
    dynamicRange: 'SDR',
    chapters: source.chapters,
    // Sprache und Titel stehen nur in der Quelle, nicht in der MP4-Datei.
    streams: info.streams.map((stream) => {
      if (stream.type !== 'audio') return stream;
      const from = source.streams.find(
        (entry) => entry.index === info.audio[audio],
      );
      audio += 1;
      return {
        ...stream,
        ...(from?.language && { language: from.language }),
        ...(from?.title && { title: from.title }),
        isDefault: audio === 1,
      };
    }),
  };
}

/** Beste Fassung, die in Grenze und Bildschirm passt und die Wünsche erfüllt. */
export function pickForWeb(
  versions: readonly ReadyVersion[],
  request: PlayRequest,
  wishes: {
    /** Gewählte Tonspur der Quelle. */
    audioIndex?: number | undefined;
    bitrateLimit?: number | undefined;
    /** Bild-Untertitel oder Tonfilter: das kann nur die Umwandlung. */
    needsLive: boolean;
  },
): ReadyVersion | undefined {
  const { capabilities } = request;
  if (wishes.needsLive || !capabilities.h264 || !capabilities.aac) {
    return undefined;
  }
  const least = (...values: (number | undefined)[]) =>
    Math.min(...values.map((value) => value || Number.POSITIVE_INFINITY));
  const bitrate = least(request.maxBitrate, wishes.bitrateLimit);
  const height = least(request.maxHeight, capabilities.maxHeight);
  return versions
    .filter(
      (version) =>
        version.info.bitrate <= bitrate &&
        version.info.height <= height &&
        // Der Browser wählt keine Tonspur; es läuft die erste.
        (wishes.audioIndex === undefined ||
          version.info.audio[0] === wishes.audioIndex),
    )
    .sort((a, b) => b.info.height - a.info.height)[0];
}
