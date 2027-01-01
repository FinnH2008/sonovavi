/** Bilder: ohne Anmeldung, weil Apps sie in schlichte Bildfelder laden. */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import type { ImageInfo } from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { NotFoundError } from '@sonovavi/core';
import { isRestricted, type ImageRow, type Viewer } from '@sonovavi/db';
import {
  imagesOfType,
  imageTypeFromName,
  personImageTag,
  type ImageTypeName,
} from '@sonovavi/jellyfin';
import type { AppContext, ImageRequest } from '../context.js';
import { findListed, libraryImages } from './data.js';
import { clientInfo, identityOf, idParam, param, queryOf } from './http.js';
import { personVisible } from './people.js';
import { playlistImage } from './playlists.js';
import { playlistEntries } from '../playlists.js';

const EVERYONE: Viewer = { userId: '', maxAge: null, libraryIds: null };
const TYPES: readonly ImageTypeName[] = [
  'Primary',
  'Backdrop',
  'Logo',
  'Thumb',
  'Banner',
];

function sizeOf(request: FastifyRequest): ImageRequest {
  const query = queryOf(request);
  const dimension = (name: string) => {
    const value = query.int(name);
    return value && value > 0 ? Math.min(value, 4096) : undefined;
  };
  const fillWidth = dimension('fillwidth');
  const fillHeight = dimension('fillheight');
  const fill = fillWidth !== undefined && fillHeight !== undefined;
  const width = fill
    ? fillWidth
    : (dimension('width') ?? dimension('maxwidth') ?? fillWidth);
  const height = fill
    ? fillHeight
    : (dimension('height') ?? dimension('maxheight') ?? fillHeight);
  const quality = query.int('quality');
  const wanted = query.str('format')?.toLowerCase();
  const format =
    wanted === 'jpg' || wanted === 'jpeg'
      ? 'jpeg'
      : wanted === 'png' || wanted === 'webp'
        ? wanted
        : undefined;
  return {
    ...(width && { width }),
    ...(height && { height }),
    fit: fill ? 'cover' : 'inside',
    ...(quality && { quality: Math.min(100, Math.max(1, quality)) }),
    ...(format && { format }),
  };
}

export function imageRoutes(app: FastifyInstance, ctx: AppContext): void {
  const open = { config: { access: 'anonymous' as const } };

  /**
   * Bilder brauchen keine Anmeldung. Schickt eine App trotzdem eine mit, gilt,
   * was dieses Konto sehen darf.
   */
  const viewerOfToken = (request: FastifyRequest): Viewer | undefined => {
    const { token } = clientInfo(request);
    return token ? ctx.auth.resolve(token, request.ip)?.viewer : undefined;
  };
  /** Ohne Anmeldung zählt nur, was jedes eingeschränkte Konto sehen darf. */
  const harmless = (images: readonly ImageRow[]) => {
    const limited = ctx.store.users
      .list()
      .map((user) => ctx.auth.viewerOf(user))
      .filter(isRestricted);
    return images.filter((image) =>
      limited.every((viewer) => findListed(ctx, image.item_id, viewer)),
    );
  };

  const send = async (
    request: FastifyRequest,
    reply: FastifyReply,
    source: string,
    tag: string,
  ) => {
    const size = sizeOf(request);
    const etag = `"${tag}-${Object.values(size).join('-')}"`;
    // Mit Kennung in der Adresse ändert sich das Bild dahinter nie.
    reply
      .header(
        'cache-control',
        queryOf(request).str('tag')
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=86400',
      )
      .header('etag', etag);
    if (request.headers['if-none-match'] === etag) {
      return reply.code(304).send();
    }
    const rendered = await ctx.images.render(source, tag, size);
    const stat = await fs.stat(rendered.path).catch(() => undefined);
    if (!stat) throw new NotFoundError('Dieses Bild fehlt.');
    return reply
      .header('content-type', rendered.mime)
      .header('content-length', stat.size)
      .send(createReadStream(rendered.path));
  };

  const sendPerson = async (
    request: FastifyRequest,
    reply: FastifyReply,
    personId: string,
  ) => {
    const viewer = viewerOfToken(request);
    if (viewer && !personVisible(ctx, personId, viewer)) {
      throw new NotFoundError();
    }
    const person = ctx.store.items.getPerson(personId);
    const tag = person && personImageTag(person);
    const source = tag ? await ctx.images.personImage(personId) : undefined;
    if (!tag || !source) throw new NotFoundError();
    return send(request, reply, source, tag);
  };

  /** Bild einer Wiedergabeliste, so wie ihr Besitzer sie sieht. */
  const coverOf = (id: string): ImageRow | undefined => {
    const row = ctx.store.playlists.find(id);
    const owner = row && ctx.store.users.get(row.user_id);
    if (!owner) return undefined;
    return playlistImage(
      ctx,
      playlistEntries(ctx, id, ctx.auth.viewerOf(owner)),
    );
  };

  const image = async (request: FastifyRequest, reply: FastifyReply) => {
    const id = idParam(request);
    const type = imageTypeFromName(param(request, 'type'));
    if (!type) throw new NotFoundError();
    const index =
      Number(param(request, 'index') || queryOf(request).int('imageindex')) ||
      0;
    const viewer = viewerOfToken(request);
    const item = ctx.store.items.get(id);
    let found: ImageRow | undefined;
    if (item) {
      if (viewer && !findListed(ctx, id, viewer)) throw new NotFoundError();
      found = imagesOfType(ctx.store.items.images(id), type, item.type)[index];
    } else if (ctx.store.libraries.get(id)) {
      if (viewer?.libraryIds && !viewer.libraryIds.includes(id)) {
        throw new NotFoundError();
      }
      const tag = queryOf(request).str('tag');
      const all = libraryImages(ctx, id, viewer ?? EVERYONE);
      found =
        all.find((entry) => entry.tag === tag) ??
        (viewer ? all : harmless(all))[index];
    } else if (type === 'Primary' && ctx.store.playlists.find(id)) {
      if (viewer && ctx.store.playlists.find(id)?.user_id !== viewer.userId) {
        throw new NotFoundError();
      }
      found = coverOf(id);
    } else if (type === 'Primary') {
      return sendPerson(request, reply, id);
    }
    if (!found) throw new NotFoundError();
    return send(request, reply, found.path, found.tag);
  };

  for (const url of [
    '/Items/:id/Images/:type',
    '/Items/:id/Images/:type/:index',
  ]) {
    app.route({
      method: ['GET', 'HEAD'],
      url,
      exposeHeadRoute: false,
      ...open,
      handler: image,
    });
  }

  for (const url of [
    '/Persons/:name/Images/:type',
    '/Persons/:name/Images/:type/:index',
  ]) {
    app.get(url, open, (request, reply) => {
      const person = ctx.store.items.findPersonByName(param(request, 'name'));
      if (!person) throw new NotFoundError();
      return sendPerson(request, reply, person.id);
    });
  }
  for (const url of [
    '/Genres/:name/Images/:type',
    '/Studios/:name/Images/:type',
  ]) {
    app.get(url, open, () => {
      throw new NotFoundError('Dafür gibt es keine Bilder.');
    });
  }

  app.get('/Items/:id/Images', (request) => {
    const { viewer } = identityOf(ctx, request);
    const id = idParam(request);
    const item = findListed(ctx, id, viewer);
    if (!item) {
      const person = ctx.store.items.getPerson(id);
      const tag =
        person && personVisible(ctx, id, viewer) && personImageTag(person);
      if (!person) throw new NotFoundError();
      return tag
        ? [{ ImageType: 'Primary', ImageTag: tag, Size: 0 } satisfies ImageInfo]
        : [];
    }
    const images = ctx.store.items.images(id);
    return TYPES.flatMap((type) =>
      imagesOfType(images, type, item.type).map((entry, index): ImageInfo => ({
        ImageType: type,
        ...(type === 'Backdrop' && { ImageIndex: index }),
        ImageTag: entry.tag,
        ...(entry.blurhash && { BlurHash: entry.blurhash }),
        ...(entry.width && { Width: entry.width }),
        ...(entry.height && { Height: entry.height }),
        Size: 0,
      })),
    );
  });
}
