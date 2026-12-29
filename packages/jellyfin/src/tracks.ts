import type { MediaFile } from '@sonovavi/db';
import { selectAudio, type TrackPreferences } from './decide.js';
import { sameLanguage } from './languages.js';

export interface DefaultTracks {
  audio?: number;
  subtitle: number;
}

/** Welche Spuren die App vorwählt, nach den Wünschen der Person. */
export function defaultTracks(
  file: MediaFile,
  preferences: TrackPreferences,
  remembered?: { audio: number | null; subtitle: number | null },
): DefaultTracks {
  const audios = file.streams.filter((stream) => stream.type === 'audio');
  const wanted = audios.find(
    (stream) =>
      !stream.isCommentary &&
      sameLanguage(stream.language, preferences.audioLanguage),
  );
  const audio = wanted ?? selectAudio(file, undefined);
  const subtitles = file.streams.filter((stream) => stream.type === 'subtitle');
  const language = preferences.subtitleLanguage ?? preferences.audioLanguage;
  const full = subtitles.find(
    (stream) => !stream.isForced && sameLanguage(stream.language, language),
  );
  const forced = subtitles.find(
    (stream) =>
      stream.isForced && sameLanguage(stream.language, audio?.language),
  );
  const foreign = language !== null && !sameLanguage(audio?.language, language);
  const picked =
    preferences.subtitleMode === 'off'
      ? undefined
      : preferences.subtitleMode === 'always'
        ? (full ?? forced)
        : preferences.subtitleMode === 'smart' && foreign
          ? (full ?? forced)
          : forced;
  // Eine frühere Wahl gilt, solange die Datei die Spur noch hat.
  const keptAudio = audios.find((s) => s.index === remembered?.audio);
  const keptSubtitle =
    remembered?.subtitle === -1
      ? -1
      : subtitles.find((s) => s.index === remembered?.subtitle)?.index;
  const chosen = keptAudio ?? audio;
  return {
    ...(chosen && { audio: chosen.index }),
    subtitle: keptSubtitle ?? picked?.index ?? -1,
  };
}
