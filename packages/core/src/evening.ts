/**
 * Abendprogramm: Aus der freien Zeit und einem Punkt auf dem Feld
 * „Licht & Tempo“ werden Vorschläge, die pünktlich zu Ende sind.
 */

export interface EveningCandidate {
  id: string;
  kind: 'movie' | 'episode' | 'short';
  /** Noch zu sehende Zeit; bei angefangenen Filmen nur der Rest. */
  durationMs: number;
  brightness?: number;
  tempo?: number;
  played: boolean;
  resumable: boolean;
  onWatchlist: boolean;
  score?: number;
  seriesId?: string;
}

export interface EveningWish {
  availableMs: number;
  /** 0 dunkel bis 1 hell. */
  light?: number;
  /** 0 ruhig bis 1 rasant. */
  pace?: number;
}

export interface EveningProgram {
  itemIds: string[];
  totalMs: number;
  /** Freie Zeit, die übrig bleibt. */
  spareMs: number;
  fit: number;
}

/** Kurze Pause zwischen zwei Stücken. */
export const INTERVAL_MS = 5 * 60_000;

/** Verteilt die gemessenen Werte gleichmäßig auf das Feld. */
export function paceOf(tempo: number): number {
  return Math.min(1, Math.max(0, tempo / 28));
}
export function lightOf(brightness: number): number {
  return Math.min(1, Math.max(0, (brightness - 0.06) / 0.46));
}

function taste(candidate: EveningCandidate, wish: EveningWish): number {
  let score = 0.5;
  if (wish.light !== undefined && wish.pace !== undefined) {
    if (candidate.brightness === undefined || candidate.tempo === undefined) {
      score = 0.25;
    } else {
      const distance = Math.hypot(
        lightOf(candidate.brightness) - wish.light,
        paceOf(candidate.tempo) - wish.pace,
      );
      score = Math.max(0, 1 - distance / 0.9);
    }
  }
  if (candidate.onWatchlist) score += 0.18;
  if (candidate.resumable) score += 0.12;
  if (candidate.played) score -= 0.22;
  if (candidate.score !== undefined) score += (candidate.score - 6.5) * 0.03;
  return score;
}

export function planEvening(
  candidates: readonly EveningCandidate[],
  wish: EveningWish,
  limit = 12,
): EveningProgram[] {
  const fitting = candidates
    .filter(
      (item) => item.durationMs > 0 && item.durationMs <= wish.availableMs,
    )
    .map((item) => ({ item, taste: taste(item, wish) }))
    .sort((a, b) => b.taste - a.taste);

  const programs: EveningProgram[] = [];
  const add = (items: typeof fitting) => {
    const totalMs =
      items.reduce((sum, entry) => sum + entry.item.durationMs, 0) +
      INTERVAL_MS * (items.length - 1);
    if (totalMs > wish.availableMs) return;
    const spareMs = wish.availableMs - totalMs;
    const filled = totalMs / wish.availableMs;
    const average =
      items.reduce((sum, entry) => sum + entry.taste, 0) / items.length;
    programs.push({
      itemIds: items.map((entry) => entry.item.id),
      totalMs,
      spareMs,
      fit: Number(
        (average + filled * 0.35 - (items.length - 1) * 0.06).toFixed(4),
      ),
    });
  };

  for (const entry of fitting.slice(0, 60)) add([entry]);
  // Vorfilm und Hauptfilm, oder mehrere Folgen am Stück.
  const mains = fitting.filter((entry) => entry.item.kind === 'movie');
  const openers = fitting.filter((entry) => entry.item.kind !== 'movie');
  for (const main of mains.slice(0, 16)) {
    for (const opener of openers.slice(0, 10)) add([opener, main]);
  }
  const bySeries = new Map<string, typeof fitting>();
  for (const entry of openers) {
    const key = entry.item.seriesId;
    if (!key) continue;
    bySeries.set(key, [...(bySeries.get(key) ?? []), entry]);
  }
  for (const episodes of bySeries.values()) {
    const block: typeof fitting = [];
    let total = 0;
    for (const entry of episodes) {
      total += entry.item.durationMs + (block.length ? INTERVAL_MS : 0);
      if (total > wish.availableMs || block.length >= 4) break;
      block.push(entry);
    }
    if (block.length > 1) add(block);
  }

  programs.sort((a, b) => b.fit - a.fit);
  // Jeder Film taucht höchstens zweimal auf, sonst wiederholt sich die Liste.
  const seen = new Map<string, number>();
  const result: EveningProgram[] = [];
  for (const program of programs) {
    if (program.itemIds.some((id) => (seen.get(id) ?? 0) >= 2)) continue;
    for (const id of program.itemIds) seen.set(id, (seen.get(id) ?? 0) + 1);
    result.push(program);
    if (result.length >= limit) break;
  }
  return result;
}
