import { z } from 'zod';
import { FILTER_RESOLUTIONS, FILTER_STATUS } from '@sonovavi/core';
import type { FilterRules } from '@sonovavi/core';
import { idSchema, intSchema } from './http.js';

const ids = z.array(idSchema).min(1).max(50);

export const decadeSchema = intSchema.min(1870).max(2200);
export const audioSchema = z.string().regex(/^[a-z]{3}$/);

/** Gespeicherte Regeln; leere sind sinnlos und unbekannte Felder Fehler. */
export const rulesSchema = z
  .strictObject({
    status: z.enum(FILTER_STATUS).optional(),
    favorite: z.boolean().optional(),
    genres: ids.optional(),
    decade: decadeSchema.optional(),
    studios: ids.optional(),
    person: idSchema.optional(),
    resolution: z.enum(FILTER_RESOLUTIONS).optional(),
    hdr: z.boolean().optional(),
    audio: audioSchema.optional(),
    type: z.enum(['movie', 'series', 'video']).optional(),
    library: idSchema.optional(),
  })
  .refine((rules) => Object.keys(rules).some((key) => key !== 'type'), {
    message: 'Wähle mindestens einen Filter.',
    params: { shown: true },
  })
  .transform((rules) => rules as FilterRules);
