import { parseSubtitles, type Cue } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

/**
 * Eigene Untertitel statt der des Browsers: Nur so stehen sie im schwarzen
 * Rand, weichen den Bedienelementen aus und lassen sich kurz einblenden.
 */
export function Subtitles({
  video,
  url,
  raised,
}: {
  video: HTMLVideoElement;
  url: string;
  raised: boolean;
}) {
  const { data: cues } = useQuery({
    queryKey: ['untertitel', url],
    staleTime: Infinity,
    queryFn: async (): Promise<Cue[]> => {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Untertitel fehlen.');
      return parseSubtitles(await response.text());
    },
  });
  const [text, setText] = useState('');

  useEffect(() => {
    if (!cues) return;
    let frame = 0;
    const step = () => {
      const now = video.currentTime * 1000;
      setText(activeText(cues, now));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [cues, video]);

  if (!text) return null;
  return (
    <div className="untertitel" data-hoch={raised ? '' : undefined}>
      {text.split('\n').map((line, i) => (
        <span key={`${String(i)}${line}`}>{line}</span>
      ))}
    </div>
  );
}

/** Binäre Suche: Bei 2000 Zeilen soll nicht jedes Bild alles durchgehen. */
function activeText(cues: readonly Cue[], now: number): string {
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((cues[middle]?.startMs ?? 0) <= now) low = middle + 1;
    else high = middle;
  }
  const lines: string[] = [];
  // Überlappende Zeilen liegen nah beieinander; vier zurück genügen.
  for (let i = Math.max(0, low - 4); i < low; i += 1) {
    const cue = cues[i];
    if (cue && cue.endMs > now) lines.push(cue.text);
  }
  return lines.join('\n');
}
