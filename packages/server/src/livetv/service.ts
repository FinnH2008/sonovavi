/** Live-TV: Quellen abrufen, Wiedergaben und Aufnahmen zusammenhalten. */
import fs from 'node:fs/promises';
import {
  NotFoundError,
  UpstreamError,
  ValidationError,
  type AppError,
  type LiveSourceKind,
} from '@sonovavi/core';
import type { LiveSourceRow, ProgramRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { fetchText } from './fetch.js';
import { createLive, type Live } from './live.js';
import {
  parseLineup,
  parseM3u,
  parseXmltv,
  webUrl,
  type ParsedChannel,
} from './parse.js';
import { createRecorder, type Recorder } from './recorder.js';
import { createTuners } from './tuners.js';

const MB = 1024 * 1024;
const PLAYLIST_LIMIT = 30 * MB;
const GUIDE_LIMIT = 150 * MB;
const DAY_MS = 86_400_000;
const REFRESH_MS = 12 * 3_600_000;
const TICK_MS = 10_000;

export interface LiveTvOptions {
  /** Eine Aufnahme ist als Datei fertig. */
  recorded?(folder: string): void;
  /** Nur für Tests. */
  now?: () => number;
  idleMs?: number;
}

export interface SourceInput {
  name: string;
  kind: LiveSourceKind;
  url: string;
  guide_url: string | null;
  /** Bei HDHomeRun nennt das Gerät die Zahl selbst. */
  tuners?: number | undefined;
}

export interface LiveTvService {
  readonly live: Live;
  readonly recorder: Recorder;
  start(): void;
  stop(): Promise<void>;
  addSource(input: SourceInput): Promise<LiveSourceRow>;
  updateSource(id: string, input: Partial<SourceInput>): Promise<void>;
  removeSource(id: string): Promise<void>;
  /** Sender und Programm neu holen; ein Fehler steht danach bei der Quelle. */
  refresh(id: string): Promise<void>;
}

const plain = (name: string) => name.toLowerCase().replace(/[\s._-]+/g, '');

export function createLiveTv(
  context: Pick<AppContext, 'config' | 'store' | 'tools' | 'log' | 'paths'>,
  options: LiveTvOptions = {},
): LiveTvService {
  const { config, store, tools, log, paths } = context;
  const repo = store.liveTv;
  const now = options.now ?? Date.now;
  const tuners = createTuners();
  const live = createLive({
    tools,
    config,
    tuners,
    log,
    directory: paths.live,
    idleMs: options.idleMs,
  });
  const recorder = createRecorder({
    store,
    tools,
    tuners,
    log,
    defaultFolder: paths.recordings,
    recorded: (folder) => options.recorded?.(folder),
    now: options.now,
  });

  async function channelsOf(source: LiveSourceRow): Promise<{
    channels: ParsedChannel[];
    guideUrl?: string | undefined;
    tuners?: number;
  }> {
    if (source.kind === 'm3u') {
      return parseM3u(await fetchText(source.url, PLAYLIST_LIMIT));
    }
    const base = new URL(source.url);
    const json = async (name: string): Promise<unknown> => {
      const text = await fetchText(new URL(name, base).href, PLAYLIST_LIMIT);
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new UpstreamError('Das Gerät antwortet nicht wie ein HDHomeRun.');
      }
    };
    const device = (await json('/discover.json')) as {
      TunerCount?: unknown;
    } | null;
    const count = Number(device?.TunerCount);
    return {
      channels: parseLineup(await json('/lineup.json')),
      ...(count >= 1 && { tuners: Math.min(32, Math.floor(count)) }),
    };
  }

  async function guide(
    url: string,
    channels: { id: string; guideIds: string[] }[],
  ): Promise<ProgramRow[]> {
    const time = now();
    const { channels: named, programs } = parseXmltv(
      await fetchText(url, GUIDE_LIMIT),
      time - DAY_MS / 4,
      time + 8 * DAY_MS,
    );
    const byName = new Map<string, string>();
    for (const [id, names] of named) {
      for (const name of names) byName.set(plain(name), id);
    }
    const targets = new Map<string, string[]>();
    for (const channel of channels) {
      const match =
        channel.guideIds.find((id) => named.has(id)) ??
        channel.guideIds
          .map((id) => byName.get(plain(id)))
          .find((id) => id !== undefined) ??
        channel.guideIds[0];
      if (match) {
        targets.set(match, [...(targets.get(match) ?? []), channel.id]);
      }
    }
    return programs.flatMap((program) =>
      (targets.get(program.channel) ?? []).map((channel_id) => ({
        channel_id,
        start_ms: program.startMs,
        end_ms: program.endMs,
        title: program.title,
        subtitle: program.subtitle,
        description: program.description,
      })),
    );
  }

  async function load(id: string): Promise<void> {
    const source = repo.source(id);
    if (!source) return;
    try {
      const found = await channelsOf(source);
      if (!found.channels.length) {
        throw new UpstreamError('Die Quelle nennt keine Sender.');
      }
      // Die Quelle kann inzwischen gelöscht sein.
      if (!repo.source(id)) return;
      const rows = repo.replaceChannels(
        id,
        found.channels.map(({ guideIds: _, ...channel }) => channel),
      );
      if (found.tuners) repo.updateSource(id, { tuners: found.tuners });
      const guideUrl = source.guide_url ?? found.guideUrl;
      if (guideUrl) {
        const programs = await guide(
          guideUrl,
          rows.map((row, index) => ({
            id: row.id,
            guideIds: found.channels[index]?.guideIds ?? [],
          })),
        );
        repo.replacePrograms(
          rows.map((row) => row.id),
          programs,
        );
      }
      repo.updateSource(id, { refreshed_at: now(), error: null });
      recorder.plan();
    } catch (error) {
      log.warn({ source: source.name, err: error }, 'Live-TV nicht abgerufen');
      repo.updateSource(id, {
        refreshed_at: now(),
        error:
          (error as AppError).code === 'upstream'
            ? (error as AppError).message
            : 'Die Quelle ließ sich nicht lesen.',
      });
    }
  }

  const loading = new Map<string, Promise<void>>();
  const refresh = (id: string): Promise<void> => {
    let job = loading.get(id);
    if (!job) {
      job = load(id).finally(() => loading.delete(id));
      loading.set(id, job);
    }
    return job;
  };

  const channelIds = (sourceId: string) =>
    new Set(
      repo
        .channels()
        .filter((channel) => channel.source_id === sourceId)
        .map((channel) => channel.id),
    );

  function checked(input: Partial<SourceInput>): Partial<SourceInput> {
    const url = (value: string) => {
      // Beim HDHomeRun genügt die Adresse im Netz.
      const found = webUrl(value.includes('://') ? value : `http://${value}`);
      if (!found) {
        throw new ValidationError('Nur http- und https-Adressen gehen.');
      }
      return found;
    };
    return {
      ...input,
      ...(input.url !== undefined && { url: url(input.url) }),
      ...(input.guide_url && { guide_url: url(input.guide_url) }),
    };
  }

  let timer: NodeJS.Timeout | undefined;
  return {
    live,
    recorder,
    refresh,
    async addSource(input) {
      const source = checked(input) as SourceInput;
      const row = repo.createSource({
        ...source,
        tuners: source.tuners ?? 2,
      });
      await refresh(row.id);
      return repo.source(row.id) ?? row;
    },
    async updateSource(id, input) {
      if (!repo.source(id)) throw new NotFoundError();
      repo.updateSource(id, checked(input));
      await refresh(id);
    },
    async removeSource(id) {
      const ids = channelIds(id);
      await live.closeSource(ids);
      await recorder.stopChannels(ids);
      if (!repo.removeSource(id)) throw new NotFoundError();
      recorder.plan();
    },
    start() {
      // Reste eines Absturzes.
      void fs.rm(paths.live, { recursive: true, force: true });
      const run = () => {
        for (const source of repo.sources()) {
          if ((source.refreshed_at ?? 0) < now() - REFRESH_MS) {
            void refresh(source.id);
          }
        }
        void recorder.tick();
      };
      timer = setInterval(run, TICK_MS);
      timer.unref();
      run();
    },
    async stop() {
      clearInterval(timer);
      await live.stop();
      await recorder.stop();
      await Promise.allSettled(loading.values());
    },
  };
}
