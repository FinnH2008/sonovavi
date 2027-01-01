/** Der Vorspann wie im Kino: ein Titel, den es nur für die Apps gibt. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_PREFERENCES,
  stableId,
  type Preferences,
} from '@sonovavi/core';
import type { ListedItem, MediaFile, UserRow } from '@sonovavi/db';
import { probeFile } from '@sonovavi/media';
import type { AppContext } from '../context.js';

export const INTRO_ID = stableId('sonovavi', 'intro');

export function preferencesOf(user: UserRow): Preferences {
  return {
    ...DEFAULT_PREFERENCES,
    ...(JSON.parse(user.preferences) as Partial<Preferences>),
  };
}

const cache = new Map<string, { mtimeMs: number; file: MediaFile }>();

export async function introFile(
  ctx: AppContext,
): Promise<MediaFile | undefined> {
  const target = path.join(ctx.paths.intro, 'intro.mp4');
  const stat = await fs.stat(target).catch(() => undefined);
  if (!stat?.isFile()) return undefined;
  const known = cache.get(target);
  if (known?.mtimeMs === stat.mtimeMs) return known.file;
  const probe = await probeFile(ctx.tools, target).catch((error: unknown) => {
    ctx.log.warn({ err: error }, 'Vorspann ist nicht lesbar');
    return undefined;
  });
  if (!probe) return undefined;
  const video = probe.streams.find((stream) => stream.type === 'video');
  const file: MediaFile = {
    id: INTRO_ID,
    itemId: INTRO_ID,
    path: target,
    size: stat.size,
    mtimeMs: Math.floor(stat.mtimeMs),
    position: 0,
    part: null,
    edition: null,
    quality: null,
    container: probe.container,
    durationMs: probe.durationMs,
    bitrate: probe.bitrate,
    width: video?.width ?? null,
    height: video?.height ?? null,
    dynamicRange: video?.dynamicRange ?? null,
    streams: probe.streams,
    chapters: [],
    probedAt: stat.mtimeMs,
    analyzedAt: null,
    analysisError: null,
    missingSince: null,
    addedAt: 0,
  };
  cache.set(target, { mtimeMs: stat.mtimeMs, file });
  return file;
}

export function introItem(file: MediaFile): ListedItem {
  return {
    id: INTRO_ID,
    library_id: null,
    type: 'video',
    parent_id: null,
    series_id: null,
    scan_key: null,
    title: 'Vorspann',
    sort_title: 'vorspann',
    original_title: null,
    tagline: null,
    overview: null,
    year: null,
    premiere_date: null,
    end_date: null,
    status: null,
    runtime_ms: file.durationMs,
    number: null,
    number_end: null,
    season_number: null,
    rating_label: null,
    rating_age: 0,
    score: null,
    critic_score: null,
    language: null,
    country: null,
    awards: null,
    facts: null,
    homepage: null,
    trailer_url: null,
    extra_kind: null,
    colors: null,
    match_state: 'none',
    match_score: null,
    locked: '[]',
    sources: '{}',
    added_at: 0,
    updated_at: file.mtimeMs,
    refreshed_at: null,
    rules: null,
    position_ms: 0,
    played: 0,
    play_count: 0,
    last_played_at: null,
    favorite: 0,
    stars: null,
    series_title: null,
    unplayed_count: null,
    child_count: null,
  };
}
