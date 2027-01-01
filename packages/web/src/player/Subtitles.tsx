import type { Preferences } from '@sonovavi/core/browser';
import { useEffect, useState } from 'react';
import { activeText, useCues } from './cues.js';

/**
 * Eigene Untertitel statt der des Browsers: Nur so stehen sie im schwarzen
 * Rand, weichen den Bedienelementen aus und lassen sich kurz einblenden.
 */
export function Subtitles({
  video,
  url,
  raised,
  delayMs,
  look,
}: {
  video: HTMLVideoElement;
  url: string;
  raised: boolean;
  delayMs: number;
  look: Preferences;
}) {
  const cues = useCues(url);
  const [text, setText] = useState('');

  useEffect(() => {
    if (!cues) return;
    let frame = 0;
    const step = () => {
      const now = video.currentTime * 1000 - delayMs;
      setText(activeText(cues, now));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [cues, video, delayMs]);

  if (!text) return null;
  return (
    <div
      className="untertitel"
      data-hoch={raised ? '' : undefined}
      data-groesse={look.subtitleSize}
      data-farbe={look.subtitleColor}
      data-grund={look.subtitleBackground}
      data-lage={look.subtitlePosition}
    >
      {text.split('\n').map((line, i) => (
        <span key={`${String(i)}${line}`}>{line}</span>
      ))}
    </div>
  );
}
