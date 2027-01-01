/** Nachgemeldete Stellen aus der Wiedergabe ohne Server. */
import { z } from 'zod';
import type { AppContext, Identity } from '../context.js';
import { timelineOf } from '../playback/parts.js';
import { idSchema, visibleFile } from './http.js';

export const progressSchema = z.object({
  entries: z
    .array(
      z.object({
        fileId: idSchema,
        positionMs: z.number().min(0),
        /** Wann dort geschaut wurde; Neueres auf dem Server bleibt. */
        watchedAt: z.number().int().positive(),
      }),
    )
    .max(500),
});

export function offlineProgress(
  ctx: AppContext,
  { user, viewer }: Identity,
  entries: z.output<typeof progressSchema>['entries'],
): void {
  const changed: string[] = [];
  for (const entry of entries) {
    let found: ReturnType<typeof visibleFile>;
    try {
      found = visibleFile(ctx, entry.fileId, viewer);
    } catch {
      // Inzwischen gelöscht oder gesperrt.
      continue;
    }
    const { file, item } = found;
    const known = ctx.store.watching.get(user.id, item.id)?.last_played_at;
    if (known && known >= entry.watchedAt) continue;
    const timeline = timelineOf(ctx.store.files.ofItem(item.id), file);
    const offset =
      timeline?.parts.find((part) => part.file.id === file.id)?.offsetMs ?? 0;
    ctx.store.watching.saveProgress({
      userId: user.id,
      itemId: item.id,
      positionMs: offset + Math.min(entry.positionMs, file.durationMs),
      durationMs: timeline?.durationMs ?? file.durationMs,
      final: true,
    });
    changed.push(item.id);
  }
  if (changed.length) {
    ctx.events.emit({ type: 'userdata', userId: user.id, itemIds: changed });
  }
}
