/**
 * Fotos: Zeitleiste, Alben und Bilder. Ort und Original bekommen nur
 * Verwaltende; Vorschauen enthalten keine Metadaten.
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  NotFoundError,
  type ApiPhoto,
  type ApiPhotoAlbums,
  type ApiPhotoPage,
} from '@sonovavi/core';
import { mayViewPhotos, type PhotoRow, type UserRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import {
  createPreviews,
  originalPath,
  photoTag,
  type PreviewKind,
} from '../photos/previews.js';
import { idParam, idSchema, intSchema, parse } from './http.js';
import { contentDisposition, sendRanged } from './stream.js';

const page = {
  limit: intSchema.min(1).max(500).default(120),
  offset: intSchema.min(0).default(0),
};

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const toApiPhoto = (photo: PhotoRow, admin: boolean): ApiPhoto => {
  const url = `/api/photos/${photo.id}`;
  const v = `?v=${photoTag(photo)}`;
  return {
    id: photo.id,
    name: photo.name,
    album: photo.folder,
    takenAt: photo.taken_at,
    width: photo.width,
    height: photo.height,
    thumb: `${url}/thumb${v}`,
    preview: `${url}/preview${v}`,
    ...(photo.camera !== null && { camera: photo.camera }),
    ...(admin && { original: `${url}/original` }),
    ...(admin &&
      photo.latitude !== null &&
      photo.longitude !== null && {
        location: {
          latitude: photo.latitude,
          longitude: photo.longitude,
        },
      }),
  };
};

export function photoRoutes(app: FastifyInstance, ctx: AppContext): void {
  const preview = createPreviews(ctx);

  /** Anmeldung samt Fernsehzeit, dazu die sichtbaren Fotobibliotheken. */
  const viewing = (request: FastifyRequest) => {
    const { user, viewer } = ctx.auth.requireUser(request);
    ctx.limits.check(user);
    const libraries = ctx.store.libraries
      .list()
      .filter((l) => l.kind === 'photos' && mayViewPhotos(viewer, l));
    return { user, libraries };
  };
  const isAdmin = (user: UserRow) => user.is_admin === 1;

  const chosen = (request: FastifyRequest, id: string) => {
    const { user, libraries } = viewing(request);
    const library = libraries.find((entry) => entry.id === id);
    if (!library) throw new NotFoundError('Diese Bibliothek gibt es nicht.');
    return { user, library };
  };

  const visiblePhoto = (request: FastifyRequest) => {
    const { user, libraries } = viewing(request);
    const photo = ctx.store.photos.get(idParam(request));
    const library = libraries.find((entry) => entry.id === photo?.library_id);
    if (!photo || !library) throw new NotFoundError();
    return { user, library, photo };
  };

  app.get('/api/photos', (request): ApiPhotoPage => {
    const query = parse(
      z.object({ library: idSchema.optional(), ...page }),
      request.query,
    );
    const { user, libraries } = viewing(request);
    const ids = query.library
      ? [chosen(request, query.library).library.id]
      : libraries.map((library) => library.id);
    const { total, rows } = ctx.store.photos.timeline(
      ids,
      query.limit,
      query.offset,
    );
    return { total, items: rows.map((row) => toApiPhoto(row, isAdmin(user))) };
  });

  app.get('/api/photos/albums', (request): ApiPhotoAlbums => {
    const query = parse(
      z.object({
        library: idSchema,
        folder: z.string().max(4000).default(''),
        ...page,
      }),
      request.query,
    );
    const { user, library } = chosen(request, query.library);
    const prefix = query.folder ? `${query.folder}/` : '';
    const albums = new Map<
      string,
      { count: number; takenAt: number; cover: string }
    >();
    for (const row of ctx.store.photos.folders(library.id)) {
      if (!row.folder.startsWith(prefix) || row.folder === query.folder) {
        continue;
      }
      const name = row.folder.slice(prefix.length).split('/')[0] ?? '';
      const album = albums.get(name) ?? {
        count: 0,
        takenAt: -Infinity,
        cover: '',
      };
      album.count += row.count;
      if (row.taken_at > album.takenAt) {
        album.takenAt = row.taken_at;
        album.cover = row.id;
      }
      albums.set(name, album);
    }
    const { total, rows } = ctx.store.photos.inFolder(
      library.id,
      query.folder,
      query.limit,
      query.offset,
    );
    return {
      folder: query.folder,
      albums: [...albums]
        .sort(([a], [b]) => a.localeCompare(b, 'de', { numeric: true }))
        .flatMap(([name, album]) => {
          const cover = ctx.store.photos.get(album.cover);
          if (!cover) return [];
          return {
            name,
            folder: `${prefix}${name}`,
            count: album.count,
            cover: toApiPhoto(cover, false).thumb,
          };
        }),
      total,
      items: rows.map((row) => toApiPhoto(row, isAdmin(user))),
    };
  });

  for (const kind of ['thumb', 'preview'] as PreviewKind[]) {
    app.get(`/api/photos/:id/${kind}`, async (request, reply) => {
      const { library, photo } = visiblePhoto(request);
      const file = await preview(library, photo, kind);
      const stat = await fs.stat(file);
      return reply
        .header('content-type', 'image/jpeg')
        .header('content-length', stat.size)
        .header('cache-control', 'private, max-age=31536000, immutable')
        .send(createReadStream(file));
    });
  }

  app.get('/api/photos/:id/original', async (request, reply) => {
    const { user, library, photo } = visiblePhoto(request);
    // Im Original stehen Aufnahmeort und andere Metadaten.
    if (!isAdmin(user)) {
      throw new ForbiddenError('Originale gibt es nur für die Verwaltung.');
    }
    const file = await originalPath(library, photo);
    reply.header('content-disposition', contentDisposition(photo.name));
    return sendRanged(
      request,
      reply,
      file,
      MIME[path.extname(photo.name).toLowerCase()] ??
        'application/octet-stream',
    );
  });
}
