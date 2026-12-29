import type { Room } from '@sonovavi/core/browser';
import { api } from './api.js';

/**
 * Wer im Saal sitzt, zählt auch beim Wechsel vom Foyer in den Film. Deshalb
 * verlässt man ihn erst, wenn kurz darauf keine Ansicht mehr offen ist.
 */
const open = new Map<string, number>();

export function enterRoom(code: string): Promise<Room> {
  open.set(code, (open.get(code) ?? 0) + 1);
  return api.post<Room>(`/rooms/${code}/join`);
}

export function leaveRoom(code: string): void {
  open.set(code, Math.max(0, (open.get(code) ?? 1) - 1));
  setTimeout(() => {
    if (open.get(code) === 0) {
      open.delete(code);
      api.post(`/rooms/${code}/leave`).catch(() => undefined);
    }
  }, 1500);
}

window.addEventListener('pagehide', () => {
  for (const [code, count] of open)
    if (count > 0) navigator.sendBeacon(`/api/rooms/${code}/leave`, '{}');
});
