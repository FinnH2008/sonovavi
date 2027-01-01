import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  ConflictError,
  MediaError,
  newId,
  NotFoundError,
  type MediaStreamInfo,
} from '@sonovavi/core';
import {
  audioCodecString,
  buildHlsArgs,
  codecString,
  defaultVideoBitrate,
  h264Level,
  outputSize,
  runInitName,
  runPlaylistName,
  SEGMENT_SECONDS,
  seekPreroll,
  type AudioArgs,
  type BurnedSubtitle,
  type EncoderChoice,
  type Tools,
  type VideoCopy,
  type VideoEncoding,
} from '@sonovavi/media';
import type { FastifyBaseLogger } from 'fastify';
import type { HlsPlan, HlsSession } from '../context.js';

export interface HlsOptions {
  tools: Tools;
  /** Ordner für alle Sitzungen; darin liegt je Sitzung ein Unterordner. */
  directory: string;
  encoder: Promise<EncoderChoice>;
  /** Nur gesetzt, wenn HEVC eingeschaltet ist und der Rechner es kann. */
  hevcEncoder: Promise<EncoderChoice | undefined>;
  maxTranscodes: number;
  log: FastifyBaseLogger;
  /** Schlüsselbilder einer Datei in Millisekunden, sofern vermessen. */
  keyframes(fileId: string): number[] | undefined;
  /** Zeiten nur für Tests veränderbar. */
  timing?: Partial<Timing>;
}

export interface Timing {
  idleMs: number;
  /** Danach verschwindet auch der Ordner; so übersteht man lange Pausen. */
  forgetMs: number;
  waitMs: number;
  /** Ab diesem Vorsprung in Sekunden ruht ffmpeg. */
  pauseAheadSeconds: number;
  resumeAheadSeconds: number;
  keepBehindSeconds: number;
  tickMs: number;
}

const DEFAULT_TIMING: Timing = {
  idleMs: 90_000,
  forgetMs: 30 * 60_000,
  waitMs: 45_000,
  pauseAheadSeconds: 120,
  resumeAheadSeconds: 90,
  keepBehindSeconds: 300,
  tickMs: 500,
};

/** So weit darf eine Anfrage vorauslaufen, ohne dass neu gestartet wird. */
const WAIT_AHEAD = 4;
const SEGMENT_NAME = /^(\d{1,7})\.(ts|m4s)$/;
const SESSION_DIR = /^[0-9a-f]{32}$/;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Run {
  id: number;
  start: number;
  process: ChildProcess;
  /** Löst sich, sobald der Prozess wirklich beendet ist. */
  exited: Promise<void>;
  running: boolean;
  paused: boolean;
  failed: boolean;
  log: string;
}

/** Wandelt die Grenzen in Segmentanfänge in Sekunden um. */
export function segmentStarts(
  mode: 'copy' | 'encode',
  durationMs: number,
  keyframes?: readonly number[],
): number[] {
  const duration = durationMs / 1000;
  if (mode === 'encode') {
    // Ein Rest unter 0,1 s enthält kein eigenes Bild mehr.
    const count = Math.max(1, Math.ceil((duration - 0.1) / SEGMENT_SECONDS));
    return Array.from({ length: count }, (_, i) => i * SEGMENT_SECONDS);
  }
  const sorted = [...new Set(keyframes)].sort((a, b) => a - b);
  return [
    0,
    ...sorted
      .slice(1)
      .map((ms) => ms / 1000)
      .filter((seconds) => seconds < duration - 0.05),
  ];
}

function selectStreams(plan: HlsPlan): {
  video: MediaStreamInfo;
  audio?: MediaStreamInfo;
  subtitle?: BurnedSubtitle;
} {
  const { streams } = plan.file;
  const video = streams.find((stream) => stream.type === 'video');
  if (!video) throw new MediaError('Die Datei enthält kein Bild.');

  const audios = streams.filter((stream) => stream.type === 'audio');
  const audio =
    plan.audio.mode === 'none'
      ? undefined
      : (audios.find((stream) => stream.index === plan.audioIndex) ??
        audios.find((stream) => stream.isDefault) ??
        audios[0]);

  let subtitle: BurnedSubtitle | undefined;
  const burnIndex = plan.video.burnSubtitleIndex;
  if (burnIndex !== undefined) {
    const stream = streams.find(
      (entry) => entry.type === 'subtitle' && entry.index === burnIndex,
    );
    if (!stream) {
      throw new NotFoundError('Diese Untertitelspur gibt es nicht.');
    }
    const ordinal = streams.filter(
      (entry) =>
        entry.type === 'subtitle' &&
        !entry.externalPath &&
        entry.index < stream.index,
    ).length;
    subtitle = { stream, ordinal };
  }
  return { video, ...(audio && { audio }), ...(subtitle && { subtitle }) };
}

/** Alles, was die Ausgabe bestimmt; gleicher Wert heißt gleiche Umwandlung. */
const planKey = (plan: HlsPlan) =>
  JSON.stringify([
    plan.file.id,
    plan.file.mtimeMs,
    plan.audioIndex,
    plan.video,
    plan.audio,
    plan.segmentType,
  ]);

class Session implements HlsSession {
  readonly id = newId();
  readonly signature: string;
  private readonly directory: string;
  private readonly extension: 'ts' | 'm4s';
  private current?: Run;
  private runs = 0;
  private lastRequested = 0;
  /** Bis hierhin ist schon aufgeräumt. */
  private pruned = 0;
  private waiting = 0;
  private touched = Date.now();
  private closed = false;
  private readonly timer: NodeJS.Timeout;
  /** Starten und Stoppen nacheinander, sonst laufen zwei ffmpeg nebeneinander. */
  private queue: Promise<void> = Promise.resolve();

  constructor(
    readonly plan: HlsPlan,
    private readonly options: HlsOptions,
    private readonly timing: Timing,
    private readonly encoder: EncoderChoice,
    private readonly starts: readonly number[],
    private readonly preroll: number,
    private readonly onClose: (id: string) => void,
  ) {
    this.signature = planKey(plan);
    this.directory = path.join(options.directory, this.id);
    this.extension = plan.segmentType === 'mp4' ? 'm4s' : 'ts';
    fs.mkdirSync(this.directory, { recursive: true });
    this.timer = setInterval(() => this.tick(), timing.tickMs);
    this.timer.unref();
  }

  /** Zählt gegen die Obergrenze: läuft oder steht kurz davor. */
  get busy(): boolean {
    if (this.current) return this.current.running;
    return Date.now() - this.touched < this.timing.idleMs;
  }

  touch(): void {
    this.touched = Date.now();
  }

  playlist(prefix = '', query = ''): string {
    const suffix = query && !query.startsWith('?') ? `?${query}` : query;
    const duration = this.plan.file.durationMs / 1000;
    const lengths = this.starts.map(
      (start, index) => (this.starts[index + 1] ?? duration) - start,
    );
    const fmp4 = this.plan.segmentType === 'mp4';
    const lines = [
      '#EXTM3U',
      `#EXT-X-VERSION:${fmp4 ? 7 : 6}`,
      `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...lengths))}`,
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-INDEPENDENT-SEGMENTS',
      ...(fmp4 ? [`#EXT-X-MAP:URI="${prefix}init.mp4${suffix}"`] : []),
    ];
    lengths.forEach((length, index) => {
      lines.push(
        `#EXTINF:${length.toFixed(3)},`,
        `${prefix}${index}.${this.extension}${suffix}`,
      );
    });
    lines.push('#EXT-X-ENDLIST', '');
    return lines.join('\n');
  }

  async segment(name: string): Promise<string> {
    this.touch();
    if (name === 'init.mp4' && this.plan.segmentType === 'mp4') {
      return this.init();
    }
    const match = SEGMENT_NAME.exec(name);
    const index = Number(match?.[1]);
    if (match?.[2] !== this.extension || !(index < this.starts.length)) {
      throw new NotFoundError('Dieses Segment gibt es nicht.');
    }
    this.lastRequested = index;
    const file = path.join(this.directory, `${index}.${this.extension}`);
    if (fs.existsSync(file)) return file;

    if (!this.covers(index)) await this.restart(index);
    return this.await(file, () => {
      // Erst die Liste, dann die Datei: sonst zählt ein eben fertiges als verloren.
      if (this.covers(index) || fs.existsSync(file)) return;
      if (this.current?.running === false && !this.current.failed) {
        throw new NotFoundError('Dieses Segment enthält die Datei nicht.');
      }
      throw new ConflictError('Die Anfrage wurde durch einen Sprung überholt.');
    });
  }

  codecs(): string {
    const { video, audio } = selectStreams(this.plan);
    const names: string[] = [];
    const plan = this.plan.video;
    if (plan.mode === 'copy') names.push(codecString(video));
    else {
      const { height } = outputSize(video, plan.maxHeight);
      const codec = plan.codec ?? 'h264';
      names.push(
        codecString({
          ...video,
          codec,
          height,
          bitDepth: 8,
          profile: codec === 'h264' ? 'high' : 'main',
          level: codec === 'h264' ? h264Level(height, video.fps) : 0,
          ...(codec === 'hevc' && { level: height > 1088 ? 150 : 120 }),
        }),
      );
    }
    if (audio) {
      names.push(
        audioCodecString(
          this.plan.audio.mode === 'copy'
            ? audio.codec
            : (this.plan.audio.codec ?? 'aac'),
        ),
      );
    }
    return names.join(',');
  }

  bandwidth(): number {
    const { video } = selectStreams(this.plan);
    const plan = this.plan.video;
    if (plan.mode === 'copy') return this.plan.file.bitrate;
    const { height } = outputSize(video, plan.maxHeight);
    return (
      (plan.bitrate ?? defaultVideoBitrate(height)) +
      (this.plan.audio.mode === 'none'
        ? 0
        : (this.plan.audio.bitrate ?? 192_000))
    );
  }

  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    this.onClose(this.id);
    await this.enqueue(async () => {
      await this.kill();
      await fsp.rm(this.directory, { recursive: true, force: true });
    });
  }

  // -------------------------------------------------------------------------
  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Nummer des letzten fertigen Segments dieses Laufs. */
  private produced(run: Run): number {
    let list: string;
    try {
      list = fs.readFileSync(
        path.join(this.directory, runPlaylistName(run.id)),
        'utf8',
      );
    } catch {
      return run.start - 1;
    }
    const last = [...list.matchAll(/^(\d+)\.(?:ts|m4s)$/gm)].at(-1)?.[1];
    return last === undefined ? run.start - 1 : Number(last);
  }

  private covers(index: number): boolean {
    const run = this.current;
    if (!run?.running || index < run.start) return false;
    const produced = this.produced(run);
    // Schon erzeugt, aber nicht mehr da (aufgeräumt): kommt nicht wieder.
    return index > produced && index <= produced + 1 + WAIT_AHEAD;
  }

  private restart(index: number): Promise<void> {
    return this.enqueue(async () => {
      // Eine Anfrage davor in der Schlange kann das schon erledigt haben.
      if (this.closed || this.covers(index)) return;
      if (
        fs.existsSync(path.join(this.directory, `${index}.${this.extension}`))
      )
        return;
      await this.kill();
      await this.start(index);
    });
  }

  private async start(index: number): Promise<void> {
    const { video, audio, subtitle } = selectStreams(this.plan);
    const plan = this.plan.video;
    const videoArgs: VideoCopy | VideoEncoding =
      plan.mode === 'copy'
        ? { mode: 'copy', stream: video, preroll: this.preroll }
        : {
            mode: 'encode',
            stream: video,
            codec: plan.codec ?? 'h264',
            ...(plan.maxHeight && { maxHeight: plan.maxHeight }),
            ...(plan.bitrate && { bitrate: plan.bitrate }),
            ...(plan.tonemap && { tonemap: true }),
            ...(subtitle && { subtitle }),
          };
    let audioArgs: AudioArgs | undefined;
    if (audio && this.plan.audio.mode !== 'none') {
      const { mode, codec, channels, bitrate, dialog, normalize } =
        this.plan.audio;
      audioArgs = {
        ...(dialog && { dialog }),
        ...(normalize && { normalize }),
        mode,
        stream: audio,
        ...(codec && { codec }),
        ...(channels && { channels }),
        ...(bitrate && { bitrate }),
      };
    }
    this.pruned = Math.min(this.pruned, index);
    this.runs += 1;
    const id = this.runs;
    const args = buildHlsArgs({
      input: this.plan.file.path,
      outDir: this.directory,
      segmentType: this.plan.segmentType,
      startSegment: index,
      starts: this.starts,
      video: videoArgs,
      ...(audioArgs && { audio: audioArgs }),
      encoder: this.encoder,
      runId: id,
    });
    const child = spawn(this.options.tools.ffmpeg, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      shell: false,
    });
    const run: Run = {
      id,
      start: index,
      process: child,
      exited: Promise.resolve(),
      running: true,
      paused: false,
      failed: false,
      log: '',
    };
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text: string) => {
      run.log = (run.log + text).slice(-4000);
    });
    run.exited = new Promise((resolve) => {
      const done = (code: number | null) => {
        run.running = false;
        // Ein selbst gesetztes SIGKILL ist kein Fehler.
        if (code !== 0 && child.signalCode !== 'SIGKILL') {
          run.failed = true;
          this.options.log.warn(
            { session: this.id, code, stderr: run.log },
            'ffmpeg brach bei der Umwandlung ab',
          );
        }
        resolve();
      };
      child.once('exit', done);
      child.once('error', (error) => {
        run.log += error.message;
        done(-1);
      });
    });
    this.current = run;
  }

  private async kill(): Promise<void> {
    const run = this.current;
    if (!run?.running) return;
    // SIGKILL wirkt auch bei angehaltenen Prozessen und schreibt keine halben Segmente.
    run.process.kill('SIGKILL');
    await run.exited;
  }

  private signal(run: Run, pause: boolean): void {
    if (!run.running || run.paused === pause) return;
    run.process.kill(pause ? 'SIGSTOP' : 'SIGCONT');
    run.paused = pause;
  }

  private async init(): Promise<string> {
    const target = path.join(this.directory, 'init.mp4');
    if (!fs.existsSync(target) && !this.current?.running) {
      await this.restart(this.lastRequested);
    }
    return this.await(target, () => {
      const run = this.current;
      if (run && !run.running && run.failed) {
        throw new MediaError('Die Umwandlung ist fehlgeschlagen.');
      }
    });
  }

  /** Die erste vollständige Init-Datei gilt für alle Läufe. */
  private publishInit(run: Run): void {
    const target = path.join(this.directory, 'init.mp4');
    if (this.plan.segmentType !== 'mp4' || fs.existsSync(target)) return;
    // Erst mit dem ersten Segment ist die Init-Datei sicher vollständig.
    if (this.produced(run) < run.start) return;
    const temporary = `${target}.tmp`;
    fs.copyFileSync(path.join(this.directory, runInitName(run.id)), temporary);
    fs.renameSync(temporary, target);
  }

  private async await(file: string, check: () => void): Promise<string> {
    const deadline = Date.now() + this.timing.waitMs;
    this.waiting += 1;
    try {
      for (;;) {
        if (this.closed) {
          throw new NotFoundError('Die Wiedergabe wurde beendet.');
        }
        const run = this.current;
        if (run) {
          this.signal(run, false);
          this.publishInit(run);
        }
        if (fs.existsSync(file)) return file;
        if (run && !run.running) {
          if (run.failed) {
            throw new MediaError('Die Umwandlung ist fehlgeschlagen.');
          }
          // Der Prozess kann zwischen Prüfung und Ende fertig geworden sein.
          this.publishInit(run);
          if (fs.existsSync(file)) return file;
          check();
        } else check();
        if (Date.now() > deadline) {
          throw new MediaError('Die Umwandlung braucht zu lange.');
        }
        await sleep(40);
      }
    } finally {
      this.waiting -= 1;
      this.touch();
    }
  }

  private tick(): void {
    const idle = Date.now() - this.touched;
    if (this.waiting === 0 && idle > this.timing.forgetMs) {
      void this.stop();
      return;
    }
    const run = this.current;
    if (run?.running && this.waiting === 0 && idle > this.timing.idleMs) {
      void this.enqueue(() => this.kill());
      return;
    }
    if (run) this.publishInit(run);
    if (run?.running) {
      const end =
        this.starts[this.produced(run) + 1] ?? this.plan.file.durationMs / 1000;
      const ahead = end - (this.starts[this.lastRequested] ?? 0);
      if (ahead > this.timing.pauseAheadSeconds) this.signal(run, true);
      else if (ahead < this.timing.resumeAheadSeconds) this.signal(run, false);
    }
    this.prune();
  }

  private prune(): void {
    const limit =
      (this.starts[this.lastRequested] ?? 0) - this.timing.keepBehindSeconds;
    for (; this.pruned < this.lastRequested; this.pruned += 1) {
      if ((this.starts[this.pruned + 1] ?? 0) > limit) break;
      fs.rmSync(path.join(this.directory, `${this.pruned}.${this.extension}`), {
        force: true,
      });
    }
  }
}

export function createHlsManager(options: HlsOptions) {
  const timing = { ...DEFAULT_TIMING, ...options.timing };
  const byKey = new Map<string, Session>();
  const byId = new Map<string, Session>();
  let opening: Promise<unknown> = Promise.resolve();

  // Reste eines früheren Laufs braucht niemand mehr.
  fs.mkdirSync(options.directory, { recursive: true });
  for (const entry of fs.readdirSync(options.directory)) {
    if (SESSION_DIR.test(entry)) {
      fs.rmSync(path.join(options.directory, entry), {
        recursive: true,
        force: true,
      });
    }
  }

  async function create(key: string, plan: HlsPlan): Promise<HlsSession> {
    const existing = byKey.get(key);
    if (existing?.signature === planKey(plan)) {
      existing.touch();
      return existing;
    }
    await existing?.stop();
    const active = [...byId.values()].filter((session) => session.busy);
    if (active.length >= options.maxTranscodes) {
      throw new ConflictError(
        'Der Server wandelt gerade schon so viele Videos um, wie er darf. Versuche es gleich noch einmal.',
      );
    }
    const copy = plan.video.mode === 'copy';
    const keyframes = copy ? options.keyframes(plan.file.id) : undefined;
    if (copy && !keyframes?.length) {
      throw new ConflictError(
        'Die Datei ist noch nicht vermessen und lässt sich nicht umpacken.',
      );
    }
    selectStreams(plan);
    const preroll = copy
      ? await seekPreroll(options.tools, plan.file.path, plan.file.container)
      : 0;
    const session = new Session(
      plan,
      options,
      timing,
      (plan.video.codec === 'hevc' && (await options.hevcEncoder)) ||
        (await options.encoder),
      segmentStarts(plan.video.mode, plan.file.durationMs, keyframes),
      preroll,
      (id) => {
        byId.delete(id);
        if (byKey.get(key)?.id === id) byKey.delete(key);
      },
    );
    byKey.set(key, session);
    byId.set(session.id, session);
    return session;
  }

  return {
    open(key: string, plan: HlsPlan): Promise<HlsSession> {
      // Nacheinander, damit die Obergrenze nicht überlaufen kann.
      const result = opening.then(() => create(key, plan));
      opening = result.catch(() => undefined);
      return result;
    },
    get: (id: string): HlsSession | undefined => byId.get(id),
    async close(id: string): Promise<void> {
      await byId.get(id)?.stop();
    },
    async stop(): Promise<void> {
      await opening;
      await Promise.all([...byId.values()].map((session) => session.stop()));
    },
  };
}
