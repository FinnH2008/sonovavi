/** Live-TV: Sender, Programm, Wiedergabe, Aufnahmen und die Quellen. */
import fs from 'node:fs/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ApiChannel,
  type ApiGuide,
  type ApiLiveSetup,
  type ApiLiveTicket,
  type ApiProgram,
  type ApiRecordings,
} from '@sonovavi/core';
import {
  bitrateLimit,
  mayWatchLive,
  type ChannelRow,
  type ProgramRow,
} from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { conflicts } from '../livetv/recorder.js';
import { isRemote } from '../network.js';
import { idParam, idSchema, intSchema, param, parse } from './http.js';

const GUIDE_PAGE = 40;

const source = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(['m3u', 'hdhomerun']),
  url: z.string().trim().min(1).max(4000),
  guideUrl: z.string().trim().max(4000).nullable(),
  tuners: intSchema.min(1).max(32),
});

const toProgram = (row: ProgramRow): ApiProgram => ({
  title: row.title,
  startMs: row.start_ms,
  endMs: row.end_ms,
  ...(row.subtitle && { subtitle: row.subtitle }),
  ...(row.description && { description: row.description }),
});

const toChannel = (row: ChannelRow) => ({
  id: row.id,
  name: row.name,
  number: row.number,
  logo: row.logo,
  group: row.group_name,
});

export function liveTvRoutes(app: FastifyInstance, ctx: AppContext): void {
  const repo = ctx.store.liveTv;

  const allowed = (request: FastifyRequest) => {
    const identity = ctx.auth.requireUser(request);
    if (!mayWatchLive(identity.user)) {
      throw new ForbiddenError('Live-TV ist für dieses Konto nicht frei.');
    }
    return identity;
  };
  const channel = (id: string) => {
    const row = repo.channel(id);
    if (!row) throw new NotFoundError('Diesen Sender gibt es nicht.');
    return row;
  };
  /** Ändern darf, wer den Auftrag angelegt hat, und die Verwaltung. */
  const own = (request: FastifyRequest, userId: string | null) => {
    const { user } = allowed(request);
    return user.is_admin === 1 || userId === user.id;
  };

  app.get('/api/livetv/channels', (request): ApiChannel[] => {
    allowed(request);
    const time = Date.now();
    return repo.channels().map((row) => {
      const [first, second] = repo.upcoming(row.id, time);
      const now = first && first.start_ms <= time ? first : undefined;
      const next = now ? second : first;
      return {
        ...toChannel(row),
        ...(now && { now: toProgram(now) }),
        ...(next && { next: toProgram(next) }),
      };
    });
  });

  app.get('/api/livetv/guide', (request): ApiGuide => {
    allowed(request);
    const query = parse(
      z.object({
        from: intSchema.min(0).optional(),
        hours: intSchema.min(1).max(24).default(4),
        offset: intSchema.min(0).default(0),
      }),
      request.query,
    );
    const fromMs = query.from ?? Math.floor(Date.now() / 1_800_000) * 1_800_000;
    const toMs = fromMs + query.hours * 3_600_000;
    return {
      fromMs,
      toMs,
      total: repo.channelCount(),
      channels: repo.channels(GUIDE_PAGE, query.offset).map((row) => ({
        ...toChannel(row),
        programs: repo.programs(row.id, fromMs, toMs).map(toProgram),
      })),
    };
  });

  app.post(
    '/api/livetv/channels/:id/watch',
    async (request): Promise<ApiLiveTicket> => {
      const { user } = allowed(request);
      ctx.limits.check(user);
      const row = channel(idParam(request));
      const tuners = repo.source(row.source_id)?.tuners ?? 1;
      const { sessionId, viewerId } = await ctx.liveTv.live.open(
        row,
        tuners,
        user.id,
        bitrateLimit(user, isRemote(request)),
      );
      return { url: `/api/livetv/live/${sessionId}/${viewerId}/index.m3u8` };
    },
  );

  const watching = (request: FastifyRequest) => {
    const { user } = allowed(request);
    return [
      param(request, 'sid'),
      param(request, 'viewer'),
      user.id,
      user,
    ] as const;
  };

  app.get(
    '/api/livetv/live/:sid/:viewer/index.m3u8',
    async (request, reply) => {
      const [sid, viewer, userId, user] = watching(request);
      ctx.limits.watch(user);
      const playlist = await ctx.liveTv.live.playlist(sid, viewer, userId);
      return reply
        .header('content-type', 'application/vnd.apple.mpegurl')
        .header('cache-control', 'no-store')
        .send(playlist);
    },
  );

  app.get('/api/livetv/live/:sid/:viewer/:segment', async (request, reply) => {
    const [sid, viewer, userId, user] = watching(request);
    ctx.limits.watch(user);
    const file = await ctx.liveTv.live.segment(
      sid,
      viewer,
      userId,
      param(request, 'segment'),
    );
    // Erst öffnen: Endet der Sender gerade, verschwinden die Stücke.
    const handle = await fs.open(file).catch(() => {
      throw new NotFoundError('Dieses Stück gibt es nicht mehr.');
    });
    const { size } = await handle.stat();
    return reply
      .header('content-type', 'video/mp2t')
      .header('content-length', size)
      .header('cache-control', 'no-store')
      .send(handle.createReadStream());
  });

  app.delete('/api/livetv/live/:sid/:viewer', async (request) => {
    // Abschalten geht immer, auch wenn die Fernsehzeit vorbei ist.
    const { user } = ctx.auth.requireUser(request);
    await ctx.liveTv.live.leave(
      param(request, 'sid'),
      param(request, 'viewer'),
      user.id,
    );
    return { ok: true };
  });

  // Aufnahmen ------------------------------------------------------------------
  app.get('/api/livetv/recordings', (request): ApiRecordings => {
    allowed(request);
    const rows = repo.recordings();
    const blocked = conflicts(rows, ctx.liveTv.recorder.sourceOf);
    return {
      recordings: rows.map((row) => ({
        id: row.id,
        channelId: row.channel_id,
        channelName: row.channel_name,
        title: row.title,
        subtitle: row.subtitle,
        startMs: row.start_ms,
        endMs: row.end_ms,
        status: row.status,
        conflict: blocked.has(row.id),
        error: row.error,
        fromRule: row.rule_id !== null,
        mine: own(request, row.user_id),
      })),
      rules: repo.rules().map((rule) => ({
        id: rule.id,
        title: rule.title,
        channelName: rule.channel_id
          ? (repo.channel(rule.channel_id)?.name ?? null)
          : null,
        mine: own(request, rule.user_id),
      })),
    };
  });

  app.post('/api/livetv/recordings', async (request) => {
    const { user } = allowed(request);
    const input = parse(
      z.object({
        channelId: idSchema,
        startMs: intSchema,
        // Ohne Ende zählt die Sendung aus dem Programm.
        endMs: intSchema.optional(),
        title: z.string().trim().min(1).max(200).optional(),
      }),
      request.body,
    );
    const row = channel(input.channelId);
    const program = repo.program(row.id, input.startMs);
    const endMs = input.endMs ?? program?.end_ms;
    if (
      endMs === undefined ||
      endMs <= Date.now() ||
      endMs <= input.startMs ||
      endMs - input.startMs > 12 * 3_600_000
    ) {
      throw new ValidationError('Diese Zeit lässt sich nicht aufnehmen.');
    }
    const existing = repo
      .recordings()
      .find((r) => r.channel_id === row.id && r.start_ms === input.startMs);
    if (existing?.status === 'scheduled' || existing?.status === 'recording') {
      return { id: existing.id };
    }
    if (existing?.status === 'cancelled') repo.removeRecording(existing.id);
    const created = repo.createRecording({
      channel_id: row.id,
      channel_name: row.name,
      rule_id: null,
      user_id: user.id,
      title: input.title ?? program?.title ?? row.name,
      subtitle: program?.subtitle ?? null,
      start_ms: input.startMs,
      end_ms: endMs,
    });
    await ctx.liveTv.recorder.tick();
    return { id: created.id };
  });

  app.delete('/api/livetv/recordings/:id', async (request) => {
    allowed(request);
    const row = repo.recording(idParam(request));
    if (!row) throw new NotFoundError();
    if (!own(request, row.user_id)) throw new ForbiddenError();
    await ctx.liveTv.recorder.cancel(row);
    return { ok: true };
  });

  app.post('/api/livetv/rules', async (request) => {
    const { user } = allowed(request);
    const input = parse(
      z.object({
        title: z.string().trim().min(1).max(200),
        channelId: idSchema.nullable(),
      }),
      request.body,
    );
    if (input.channelId) channel(input.channelId);
    const same = repo
      .rules()
      .find(
        (rule) =>
          rule.channel_id === input.channelId &&
          rule.title.toLowerCase() === input.title.toLowerCase(),
      );
    const rule =
      same ??
      repo.createRule({
        title: input.title,
        channel_id: input.channelId,
        user_id: user.id,
      });
    ctx.liveTv.recorder.plan();
    await ctx.liveTv.recorder.tick();
    return { id: rule.id };
  });

  app.delete('/api/livetv/rules/:id', (request) => {
    allowed(request);
    const rule = repo.rule(idParam(request));
    if (!rule) throw new NotFoundError();
    if (!own(request, rule.user_id)) throw new ForbiddenError();
    repo.removeRule(rule.id);
    // Eine andere Regel kann dieselbe Sendung noch wollen.
    ctx.liveTv.recorder.plan();
    return { ok: true };
  });

  // Quellen ----------------------------------------------------------------------
  app.get('/api/admin/livetv', (request): ApiLiveSetup => {
    ctx.auth.requireAdmin(request);
    return {
      recordingsDir: ctx.liveTv.recorder.folder(),
      sources: repo.sources().map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        url: row.url,
        guideUrl: row.guide_url,
        tuners: row.tuners,
        channels: repo.channelCountOf(row.id),
        refreshedAt: row.refreshed_at,
        error: row.error,
      })),
    };
  });

  app.post('/api/admin/livetv/sources', async (request) => {
    ctx.auth.requireAdmin(request);
    const input = parse(
      source.partial({ guideUrl: true, tuners: true }),
      request.body,
    );
    const row = await ctx.liveTv.addSource({
      name: input.name,
      kind: input.kind,
      url: input.url,
      guide_url: input.guideUrl || null,
      tuners: input.tuners,
    });
    return { id: row.id, error: row.error };
  });

  app.patch('/api/admin/livetv/sources/:id', async (request) => {
    ctx.auth.requireAdmin(request);
    const input = parse(source.omit({ kind: true }).partial(), request.body);
    await ctx.liveTv.updateSource(idParam(request), {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.url !== undefined && { url: input.url }),
      ...(input.guideUrl !== undefined && {
        guide_url: input.guideUrl || null,
      }),
      ...(input.tuners !== undefined && { tuners: input.tuners }),
    });
    return { ok: true };
  });

  app.post('/api/admin/livetv/sources/:id/refresh', async (request) => {
    ctx.auth.requireAdmin(request);
    await ctx.liveTv.refresh(idParam(request));
    return { ok: true };
  });

  app.delete('/api/admin/livetv/sources/:id', async (request) => {
    ctx.auth.requireAdmin(request);
    await ctx.liveTv.removeSource(idParam(request));
    return { ok: true };
  });

  app.put('/api/admin/livetv/recordings-dir', async (request) => {
    ctx.auth.requireAdmin(request);
    const { path } = parse(
      z.object({ path: z.string().trim().min(1).max(2000) }),
      request.body,
    );
    await ctx.liveTv.recorder.setFolder(path);
    return { ok: true };
  });
}
