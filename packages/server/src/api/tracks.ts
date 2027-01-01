/** Welche Ton- und Untertitelspur ohne eigene Wahl läuft. */
import type { MediaStreamInfo } from '@sonovavi/core';
import type { UserDataRow, UserRow } from '@sonovavi/db';
import { languageKey } from './present.js';

export interface TrackChoice {
  audioIndex?: number;
  /** −1 heißt: keine Untertitel. */
  subtitleIndex: number;
}

function pickAudio(
  streams: readonly MediaStreamInfo[],
  user: UserRow,
): MediaStreamInfo | undefined {
  const audio = streams.filter((stream) => stream.type === 'audio');
  const wanted = languageKey(user.audio_language);
  const matching = wanted
    ? audio.filter((s) => languageKey(s.language) === wanted && !s.isCommentary)
    : [];
  const pool = matching.length ? matching : audio;
  return pool.find((s) => s.isDefault) ?? pool[0];
}

/** Text vor Bildern: Bild-Untertitel erzwingen eine Umwandlung. */
function best(
  list: readonly MediaStreamInfo[],
  language: string,
): MediaStreamInfo | undefined {
  return list
    .filter((s) => languageKey(s.language) === language && !s.isCommentary)
    .sort(
      (a, b) =>
        Number(a.isTextSubtitle === false) -
          Number(b.isTextSubtitle === false) ||
        Number(a.isHearingImpaired ?? false) -
          Number(b.isHearingImpaired ?? false),
    )[0];
}

function pickSubtitle(
  streams: readonly MediaStreamInfo[],
  user: UserRow,
  audio: MediaStreamInfo | undefined,
  fallbackLanguage: string,
): number {
  const subtitles = streams.filter((stream) => stream.type === 'subtitle');
  const full = subtitles.filter((s) => !s.isForced);
  const forced = subtitles.filter((s) => s.isForced);
  const spoken = languageKey(audio?.language);
  const own = languageKey(
    user.audio_language ?? user.subtitle_language ?? fallbackLanguage,
  );
  const reading = languageKey(user.subtitle_language) || own;
  const forcedHit = () => best(forced, spoken || own)?.index ?? -1;

  switch (user.subtitle_mode) {
    case 'off':
      return -1;
    case 'always':
      return best(full, reading)?.index ?? forcedHit();
    case 'forced':
      return forcedHit();
    default:
      return spoken && spoken !== own
        ? (best(full, reading)?.index ?? forcedHit())
        : forcedHit();
  }
}

/** Eigene Angabe schlägt die gemerkte Wahl, die schlägt die Vorlieben. */
export function chooseTracks(input: {
  streams: readonly MediaStreamInfo[];
  user: UserRow;
  saved: UserDataRow | undefined;
  requested: { audioIndex?: number; subtitleIndex?: number };
  fallbackLanguage: string;
}): TrackChoice {
  const { streams, user, saved, requested } = input;
  const exists = (type: 'audio' | 'subtitle', index: number | null) =>
    index !== null && streams.some((s) => s.type === type && s.index === index);

  const audioIndex = [requested.audioIndex, saved?.audio_index].find(
    (index) => index !== undefined && exists('audio', index),
  );
  const audio =
    streams.find((s) => s.index === audioIndex) ?? pickAudio(streams, user);
  const subtitleIndex = [requested.subtitleIndex, saved?.subtitle_index].find(
    (index) =>
      index === -1 || (index !== undefined && exists('subtitle', index)),
  );
  return {
    ...(audio && { audioIndex: audio.index }),
    subtitleIndex:
      subtitleIndex ??
      pickSubtitle(streams, user, audio, input.fallbackLanguage),
  };
}

/** Dieselbe Spur im nächsten Teil: gleiche Nummer, sonst gleiche Sprache. */
export function matchTrack(
  from: readonly MediaStreamInfo[],
  to: readonly MediaStreamInfo[],
  index: number | undefined,
): number | undefined {
  const source = from.find((stream) => stream.index === index);
  if (!source) return index;
  const alike = to.filter(
    (stream) =>
      stream.type === source.type &&
      languageKey(stream.language) === languageKey(source.language) &&
      stream.isForced === source.isForced,
  );
  return (alike.find((stream) => stream.index === index) ?? alike[0])?.index;
}
