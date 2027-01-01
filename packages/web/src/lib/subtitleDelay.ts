/**
 * Versatz der Untertitel, gemerkt je Konto, Datei und Spur auf diesem Gerät.
 * Positiv heißt: Die Zeilen erscheinen später.
 */
const KEY = 'sonovavi.versatz';
const KEEP = 300;
export const MAX_DELAY_MS = 120_000;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export const clampDelay = (ms: number): number =>
  Number.isFinite(ms)
    ? Math.max(-MAX_DELAY_MS, Math.min(MAX_DELAY_MS, Math.round(ms)))
    : 0;

function readAll(store: Store): Record<string, number> {
  try {
    const value = JSON.parse(store.getItem(KEY) ?? '{}') as unknown;
    return value && typeof value === 'object'
      ? (value as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}

export const readDelay = (store: Store, track: string): number =>
  clampDelay(Number(readAll(store)[track] ?? 0));

export function writeDelay(store: Store, track: string, ms: number): void {
  const { [track]: _old, ...rest } = readAll(store);
  const value = clampDelay(ms);
  const entries = Object.entries(rest);
  if (value !== 0) entries.push([track, value]);
  try {
    // Die ältesten fallen zuerst heraus.
    store.setItem(
      KEY,
      JSON.stringify(Object.fromEntries(entries.slice(-KEEP))),
    );
  } catch {
    // Voll oder gesperrt: Dann gilt der Versatz nur bis zum Neuladen.
  }
}

/** „+0,5 s“, „−1,2 s“, „0 s“ */
export function delayLabel(ms: number): string {
  const seconds = Math.abs(ms / 1000).toLocaleString('de-DE', {
    maximumFractionDigits: 1,
  });
  return `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${seconds} s`;
}
