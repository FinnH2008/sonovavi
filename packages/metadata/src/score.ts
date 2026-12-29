import { titleSimilarity } from '@sonovavi/core';
import type { LookupInput, SearchHit } from './types.js';

/** Ab hier gilt ein Treffer als derselbe Titel. */
export const MATCH_THRESHOLD = 0.72;

export function scoreHit(
  input: Pick<LookupInput, 'title' | 'year' | 'ids'>,
  hit: Omit<SearchHit, 'confidence'>,
): number {
  if (input.ids[hit.provider] === hit.id) return 1;
  const similarity = Math.max(
    titleSimilarity(input.title, hit.title),
    titleSimilarity(input.title, hit.originalTitle ?? ''),
  );
  let penalty = 0;
  if (input.year !== undefined) {
    if (hit.year === undefined) penalty = 0.05;
    else {
      const distance = Math.abs(input.year - hit.year);
      // Ein Jahr Unterschied ist üblich (Festival gegen Kinostart).
      if (distance === 1) penalty = 0.08;
      else if (distance > 1) penalty = 0.35;
    }
  }
  return Math.min(1, Math.max(0, similarity - penalty));
}

/** Bewertet Treffer und sortiert sie; bei Gleichstand bleibt die Reihenfolge. */
export function rankHits(
  input: Pick<LookupInput, 'title' | 'year' | 'ids'>,
  hits: Omit<SearchHit, 'confidence'>[],
): SearchHit[] {
  return hits
    .map((hit) => ({ ...hit, confidence: scoreHit(input, hit) }))
    .sort((a, b) => b.confidence - a.confidence);
}
