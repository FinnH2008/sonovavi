/** Scan und Dateiverwaltung wechseln sich ab, sonst sieht der Scan halbe Zustände. */
const tails = new WeakMap<object, Promise<unknown>>();

export function mediaLock<T>(owner: object, run: () => Promise<T>): Promise<T> {
  const next = (tails.get(owner) ?? Promise.resolve()).then(run);
  tails.set(
    owner,
    next.catch(() => undefined),
  );
  return next;
}
