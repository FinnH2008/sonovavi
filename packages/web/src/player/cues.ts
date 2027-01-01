import { parseSubtitles, type Cue } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';

export function useCues(url: string | undefined): Cue[] | undefined {
  return useQuery({
    queryKey: ['untertitel', url],
    enabled: url !== undefined,
    staleTime: Infinity,
    queryFn: async (): Promise<Cue[]> => {
      const response = await fetch(url ?? '', { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Untertitel fehlen.');
      return parseSubtitles(await response.text());
    },
  }).data;
}

/** Binäre Suche: Bei 2000 Zeilen soll nicht jedes Bild alles durchgehen. */
export function activeText(cues: readonly Cue[], now: number): string {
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

/** Zeilen mit Versatz für die Textspur des Browsers, in Sekunden. */
export function nativeCues(
  cues: readonly Cue[],
  delayMs: number,
): { start: number; end: number; text: string }[] {
  return cues
    .filter((cue) => cue.endMs + delayMs > 0)
    .map((cue) => ({
      start: Math.max(0, cue.startMs + delayMs) / 1000,
      end: (cue.endMs + delayMs) / 1000,
      text: cue.text.replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    }));
}
