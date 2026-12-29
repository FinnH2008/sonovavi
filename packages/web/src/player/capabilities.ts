import type { PlayCapabilities } from '@sonovavi/core/browser';

/** Fragt den Browser, was er wirklich abspielt, statt ihn zu erraten. */
export function capabilities(): PlayCapabilities {
  const video = document.createElement('video');
  const plays = (type: string) => video.canPlayType(type) !== '';
  const streams = (type: string) =>
    typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(type);
  const either = (type: string) => plays(type) || streams(type);
  const hdr = window.matchMedia('(dynamic-range: high)').matches;
  return {
    h264: either('video/mp4; codecs="avc1.640028"'),
    hevc:
      either('video/mp4; codecs="hvc1.2.4.L150.B0"') ||
      either('video/mp4; codecs="hvc1.1.6.L120.90"'),
    av1: either('video/mp4; codecs="av01.0.08M.08"'),
    vp9: either('video/webm; codecs="vp9"'),
    hdr,
    aac: either('audio/mp4; codecs="mp4a.40.2"'),
    opus: either('audio/webm; codecs="opus"'),
    ac3: either('audio/mp4; codecs="ac-3"'),
    eac3: either('audio/mp4; codecs="ec-3"'),
    flac: either('audio/mp4; codecs="flac"') || plays('audio/flac'),
    mkv: plays('video/x-matroska; codecs="avc1.640028"'),
  };
}
