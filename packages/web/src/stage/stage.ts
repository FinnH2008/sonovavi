import type { CardItem } from '@sonovavi/core/browser';
import { useEffect, useSyncExternalStore } from 'react';
import { sized } from '../lib/api.js';
import { applyColors } from '../lib/light.js';

/**
 * Die Leinwand hinter allem. Seiten stellen einen Titel darauf, und solange
 * man durch Reihen wandert, wechselt sie zum Titel im Fokus.
 */
export interface StageState {
  image: string | undefined;
  colors: readonly string[];
  /** 0 = volle Leinwand, 1 = nur noch ein Schimmer hinter dem Inhalt. */
  dim: number;
}

let state: StageState = { image: undefined, colors: [], dim: 1 };
const subscribers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function publish(next: StageState): void {
  if (
    next.image === state.image &&
    next.dim === state.dim &&
    next.colors.join() === state.colors.join()
  )
    return;
  state = next;
  applyColors(next.colors);
  for (const notify of subscribers) notify();
}

export function backdropOf(item: CardItem): string | undefined {
  const image = item.images.backdrop ?? item.images.thumb ?? item.images.banner;
  return image ? sized(image.url, window.innerWidth) : undefined;
}

export function setStage(next: Partial<StageState>): void {
  clearTimeout(timer);
  publish({ ...state, ...next });
}

/** Erst wenn man auf einem Titel verweilt, wechselt das Bild. */
export function previewOnStage(item: CardItem): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const image = backdropOf(item);
    if (!image) {
      publish({ ...state, colors: item.colors });
      return;
    }
    const loader = new Image();
    loader.onload = () => {
      publish({ ...state, image, colors: item.colors });
    };
    loader.src = image;
  }, 320);
}
export function cancelPreview(): void {
  clearTimeout(timer);
}

export function useStage(): StageState {
  return useSyncExternalStore(
    (notify) => {
      subscribers.add(notify);
      return () => subscribers.delete(notify);
    },
    () => state,
  );
}

/** Für Seiten ohne eigenes Bild: Leinwand aus, nur Farbe. */
export function useQuietStage(colors: readonly string[] = []): void {
  const key = colors.join();
  useEffect(() => {
    setStage({ image: undefined, colors: key ? key.split(',') : [], dim: 1 });
  }, [key]);
}
