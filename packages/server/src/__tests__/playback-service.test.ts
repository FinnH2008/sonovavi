import type { MediaProbe } from '@sonovavi/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { Identity, ProgressReport } from '../context.js';
import { setup } from './playback-helpers.js';

const HOUR = 3_600_000;
let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

async function scene(sweepMs?: number) {
  let time = 1_000_000;
  const env = await setup({ now: () => time, ...(sweepMs && { sweepMs }) });
  close = env.close;
  const user = env.store.users.create({
    name: 'Mia',
    passwordHash: null,
    isAdmin: true,
  });
  const { item, row } = env.addMovie('Film', '/filme/film.mkv');
  const probe: MediaProbe = {
    container: 'mkv',
    durationMs: HOUR,
    bitrate: 1,
    streams: [],
    chapters: [],
    tags: {},
  };
  env.store.files.saveProbe(row.id, probe);
  const file = env.store.files.get(row.id);
  if (!file) throw new Error('Datei fehlt');
  const identity = {
    user,
    viewer: { userId: user.id, maxAge: null, libraryIds: null },
    session: { client: 'Web', device_name: 'Fernseher' },
  } as Identity;

  const send = (
    event: ProgressReport['event'],
    positionMs: number,
    extra: Partial<ProgressReport> = {},
  ) =>
    env.playback.report({
      identity,
      item,
      file,
      playSessionId: 'p1',
      event,
      positionMs,
      paused: false,
      method: 'direct',
      ...extra,
    });

  /** Spielt `ms` Echtzeit ab der Position und meldet alle 10 s. */
  const watch = (from: number, ms: number) => {
    for (let done = 10_000; done <= ms; done += 10_000) {
      time += 10_000;
      send('progress', from + done);
    }
  };
  const wait = (ms: number) => {
    time += ms;
  };
  const data = () => env.store.watching.get(user.id, item.id);
  const diary = () => env.store.watching.diary(user.id, 10);
  return { ...env, user, item, file, send, watch, wait, data, diary };
}

describe('Fortschritt und Filmtagebuch', () => {
  it('merkt sich die Stelle, ohne sie beim Start zu löschen', async () => {
    const s = await scene();
    s.send('start', 0);
    s.send('progress', 10_000);
    s.watch(10_000, 600_000);
    s.send('stop', 610_000);
    expect(s.data()?.position_ms).toBe(610_000);
    s.send('start', 0, { playSessionId: 'p2' });
    expect(s.data()?.position_ms).toBe(610_000);
    expect(s.events).toContainEqual({
      type: 'userdata',
      userId: s.user.id,
      itemIds: [s.item.id],
    });
    expect(s.events).toContainEqual({ type: 'playing' });
  });

  it('zählt nur wirklich gesehene Zeit, keine Sprünge oder Pausen', async () => {
    const s = await scene();
    s.send('start', 0);
    s.watch(0, 60_000);
    s.wait(10_000);
    s.send('progress', 1_800_000);
    s.wait(10_000);
    s.send('progress', 1_810_000, { paused: true });
    s.wait(100_000);
    s.send('progress', 1_810_000);
    const [now] = s.playback.nowPlaying();
    expect(now?.watchedMs).toBe(70_000);
    expect(now?.positionMs).toBe(1_810_000);
    s.send('stop', 1_810_000);
    expect(s.playback.nowPlaying()).toHaveLength(0);
    // Unfertig: eine Zeile im Tagebuch, aber nicht als gesehen.
    expect(s.diary()).toHaveLength(0);
    expect(s.store.watching.stats(s.user.id, 0, 2e12).watched_ms).toBe(70_000);
  });

  it('wertet ab dem Abspann als gesehen, eine Zeile je Vorstellung', async () => {
    const s = await scene();
    s.store.files.setSegment(s.file.id, 'outro', 3_000_000, HOUR, 'light');
    s.send('start', 2_700_000);
    s.watch(2_700_000, 300_000);
    s.watch(3_000_000, 100_000);
    s.send('stop', 3_100_000);
    expect(s.data()).toMatchObject({
      played: 1,
      position_ms: 0,
      play_count: 1,
    });
    expect(s.diary()).toHaveLength(1);
    expect(s.diary()[0]).toMatchObject({
      completed: 1,
      watched_ms: 400_000,
      device: 'Fernseher',
      client: 'Web',
    });
  });

  it('zählt Springen ans Ende nicht als Vorstellung', async () => {
    const s = await scene();
    s.send('start', 0);
    s.wait(5000);
    s.send('stop', HOUR - 1000);
    expect(s.data()?.played).toBe(1);
    expect(s.diary()).toHaveLength(0);
  });

  it('speichert die Spurwahl und behält die andere Angabe', async () => {
    const s = await scene();
    s.send('start', 0, { audioIndex: 2 });
    s.send('progress', 1000, { subtitleIndex: 4 });
    expect(s.data()).toMatchObject({ audio_index: 2, subtitle_index: 4 });
  });

  it('beendet verwaiste Vorstellungen nach drei Minuten', async () => {
    const s = await scene(20);
    s.send('start', 0);
    s.watch(0, 600_000);
    s.wait(200_000);
    await expect.poll(() => s.playback.nowPlaying().length).toBe(0);
    expect(s.data()?.position_ms).toBe(600_000);
  });

  it('findet Dateien zum Titel und prüft die Zugehörigkeit', async () => {
    const s = await scene();
    expect(s.playback.resolve(s.item.id)?.file.id).toBe(s.file.id);
    expect(s.playback.resolve(s.item.id, s.item.id)?.file.id).toBe(s.file.id);
    expect(s.playback.resolve(s.item.id, s.file.id)?.file.id).toBe(s.file.id);
    const other = s.addMovie('Anders', '/filme/anders.mkv');
    expect(s.playback.resolve(s.item.id, other.row.id)).toBeUndefined();
    s.store.files.markMissing(s.file.id, true);
    expect(s.playback.resolve(s.item.id)).toBeUndefined();
    expect(s.playback.resolve(s.item.id, s.file.id)).toBeUndefined();
    expect(s.playback.canCopyVideo(s.file.id)).toBe(false);
    expect(s.playback.encoderName()).toBe('libx264');
  });
});
