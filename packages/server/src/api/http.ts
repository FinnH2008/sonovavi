import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { normalizeId, NotFoundError, ValidationError } from '@sonovavi/core';
import type { ListedItem, Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';

export function parse<T extends z.ZodType>(
  schema: T,
  value: unknown,
): z.output<T> {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  // Eigene Regeln bringen ihren deutschen Text selbst mit.
  if (issue?.code === 'custom' && issue.params?.shown) {
    throw new ValidationError(issue.message);
  }
  const field = issue?.path.join('.');
  throw new ValidationError(
    field ? `Die Angabe „${field}“ ist ungültig.` : 'Die Anfrage war ungültig.',
  );
}

export const idSchema = z
  .string()
  .transform(normalizeId)
  .pipe(z.string().regex(/^[0-9a-f]{32}$/));

export const intSchema = z.coerce.number().int();

/** Suchparameter kommen als Text: „true“, „1“ oder „false“, „0“. */
export const boolSchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export function param(request: FastifyRequest, name: string): string {
  return (request.params as Record<string, string>)[name] ?? '';
}

export function idParam(request: FastifyRequest, name = 'id'): string {
  const id = normalizeId(param(request, name));
  if (!/^[0-9a-f]{32}$/.test(id)) throw new NotFoundError();
  return id;
}

/** Wirft 404 auch bei fehlendem Recht, damit nichts über Verstecktes verraten wird. */
export function visibleItem(
  ctx: AppContext,
  id: string,
  viewer: Viewer,
): ListedItem {
  const item = ctx.store.items.getListed(id, viewer);
  if (!item) throw new NotFoundError();
  return item;
}

/** Eingeschränkte Konten kennen nur Menschen aus Titeln, die sie sehen. */
export function personVisible(
  ctx: AppContext,
  personId: string,
  viewer: Viewer,
): boolean {
  if (viewer.maxAge === null && viewer.libraryIds === null) return true;
  const types = ['movie', 'series', 'video', 'episode', 'extra'] as const;
  return ctx.store.items.count({ personIds: [personId], types }, viewer) > 0;
}

export function visibleFile(ctx: AppContext, fileId: string, viewer: Viewer) {
  const file = ctx.store.files.get(fileId);
  if (!file) throw new NotFoundError();
  return { file, item: visibleItem(ctx, file.itemId, viewer) };
}
