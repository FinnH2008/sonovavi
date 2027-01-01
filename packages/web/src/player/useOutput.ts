/**
 * Bild-in-Bild, AirPlay und das Vollbild des iPhones. In allen dreien zeichnet
 * der Browser allein das Video, unsere Untertitel fehlen dort; solange kommen
 * sie als Textspur des Browsers mit.
 */
import type { Cue } from '@sonovavi/core/browser';
import { useCallback, useEffect, useState } from 'react';
import { nativeCues } from './cues.js';

type Mode = 'inline' | 'picture-in-picture' | 'fullscreen';
type Extended = HTMLVideoElement & {
  webkitPresentationMode?: Mode;
  webkitSupportsPresentationMode?: (mode: Mode) => boolean;
  webkitSetPresentationMode?: (mode: Mode) => void;
  webkitCurrentPlaybackTargetIsWireless?: boolean;
  webkitShowPlaybackTargetPicker?: () => void;
};

const EVENTS = [
  'enterpictureinpicture',
  'leavepictureinpicture',
  'webkitpresentationmodechanged',
  'webkitbeginfullscreen',
  'webkitendfullscreen',
  'webkitcurrentplaybacktargetiswirelesschanged',
  'loadedmetadata',
];

export function useOutput(video: HTMLVideoElement | null) {
  const [state, setState] = useState({ pip: false, away: false });
  const [airplay, setAirplay] = useState(false);

  useEffect(() => {
    if (!video) return;
    const phone = video as Extended;
    const read = () => {
      const mode = phone.webkitPresentationMode ?? 'inline';
      const pip =
        document.pictureInPictureElement === video ||
        mode === 'picture-in-picture';
      const away =
        pip ||
        mode === 'fullscreen' ||
        Boolean(phone.webkitCurrentPlaybackTargetIsWireless);
      setState({ pip, away });
    };
    const available = (event: Event) => {
      setAirplay(
        (event as Event & { availability?: string }).availability ===
          'available',
      );
    };
    for (const name of EVENTS) video.addEventListener(name, read);
    if (phone.webkitShowPlaybackTargetPicker)
      video.addEventListener(
        'webkitplaybacktargetavailabilitychanged',
        available,
      );
    return () => {
      for (const name of EVENTS) video.removeEventListener(name, read);
      video.removeEventListener(
        'webkitplaybacktargetavailabilitychanged',
        available,
      );
      // Beim Wechsel zum nächsten Titel soll kein leeres Fenster stehen bleiben.
      if (document.pictureInPictureElement === video)
        void document.exitPictureInPicture().catch(() => undefined);
    };
  }, [video]);

  const phone = video as Extended | null;
  // `disablePictureInPicture` und die Richtlinie des Browsers kommen dazu.
  const standard =
    Boolean(document.pictureInPictureEnabled) &&
    typeof phone?.requestPictureInPicture === 'function';
  const webkit = Boolean(
    phone?.webkitSupportsPresentationMode?.('picture-in-picture'),
  );

  const togglePip = useCallback(() => {
    if (!phone) return;
    if (standard) {
      const done =
        document.pictureInPictureElement === phone
          ? document.exitPictureInPicture()
          : phone.requestPictureInPicture();
      void done.catch(() => undefined);
    } else
      phone.webkitSetPresentationMode?.(
        phone.webkitPresentationMode === 'picture-in-picture'
          ? 'inline'
          : 'picture-in-picture',
      );
  }, [phone, standard]);
  const showAirplay = useCallback(() => {
    phone?.webkitShowPlaybackTargetPicker?.();
  }, [phone]);

  return {
    ...state,
    canPip: standard || webkit,
    canAirplay: airplay,
    togglePip,
    showAirplay,
  };
}

/** Eine Textspur je Videoelement; entfernen kann der Browser sie nicht. */
const tracks = new WeakMap<HTMLVideoElement, TextTrack>();

export function useNativeSubtitles(
  video: HTMLVideoElement | null,
  active: boolean,
  cues: readonly Cue[] | undefined,
  delayMs: number,
  /** Ändert sich mit jeder neuen Quelle: Dann die Zeilen neu anlegen. */
  source: string | undefined,
): void {
  useEffect(() => {
    if (!video || !active || !cues) return;
    const track =
      tracks.get(video) ?? video.addTextTrack('subtitles', 'Untertitel');
    tracks.set(video, track);
    // Abgeschaltete Spuren geben ihre Zeilen nicht her.
    track.mode = 'hidden';
    const clear = () => {
      for (const cue of [...(track.cues ?? [])]) track.removeCue(cue);
    };
    clear();
    for (const cue of nativeCues(cues, delayMs))
      track.addCue(new VTTCue(cue.start, cue.end, cue.text));
    track.mode = 'showing';
    return () => {
      track.mode = 'hidden';
      clear();
      track.mode = 'disabled';
    };
  }, [video, active, cues, delayMs, source]);
}
