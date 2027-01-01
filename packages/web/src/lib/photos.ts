import type { ApiPhoto } from '@sonovavi/core/browser';

/** Aufnahmezeiten sind Wanduhr-Zeiten der Kamera, deshalb immer UTC. */
const DAY = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const MOMENT = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

export const photoDay = (time: number) => DAY.format(time);
export const photoMoment = (time: number) => MOMENT.format(time);

export interface DayGroup {
  day: string;
  /** Lage des ersten Fotos in der ganzen Liste. */
  start: number;
  photos: ApiPhoto[];
}

/** Fasst eine nach Zeit sortierte Liste zu Tagen zusammen. */
export function byDay(photos: readonly ApiPhoto[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const [index, photo] of photos.entries()) {
    const day = photoDay(photo.takenAt);
    const last = groups.at(-1);
    if (last?.day === day) last.photos.push(photo);
    else groups.push({ day, start: index, photos: [photo] });
  }
  return groups;
}

/** Wohin eine Wischbewegung führt. */
export function swipe(
  dx: number,
  dy: number,
): 'next' | 'previous' | 'close' | undefined {
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
    return dx < 0 ? 'next' : 'previous';
  }
  return dy > 90 && dy > Math.abs(dx) ? 'close' : undefined;
}
