import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { navigate } from '../../../lib/router.js';
import { toast } from '../../../ui/toast.js';

export interface Draft<T> {
  value: T;
  changes: Partial<T>;
  dirty: boolean;
  set: (patch: Partial<T>) => void;
  reset: () => void;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Gemerkt werden nur die Abweichungen. Sie liegen im Sitzungsspeicher, damit
 * ein versehentliches Zurück oder Neuladen nichts wegwirft.
 */
export function useDraft<T extends object>(key: string, original: T): Draft<T> {
  const storage = `sonovavi.entwurf.${key}`;
  const [stored, setStored] = useState<Partial<T>>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(storage) ?? '{}') as Partial<T>;
    } catch {
      return {};
    }
  });
  // Was inzwischen wieder dem Stand auf dem Server gleicht, ist keine Änderung.
  const changes = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(stored).filter(
          ([field, value]) => !same(value, original[field as keyof T]),
        ),
      ) as Partial<T>,
    [stored, original],
  );
  const dirty = Object.keys(changes).length > 0;
  useEffect(() => {
    if (dirty) sessionStorage.setItem(storage, JSON.stringify(changes));
    else sessionStorage.removeItem(storage);
  }, [storage, changes, dirty]);

  const set = useCallback((patch: Partial<T>) => {
    setStored((now) => ({ ...now, ...patch }));
  }, []);
  const reset = useCallback(() => {
    setStored({});
  }, []);
  return { value: { ...original, ...changes }, changes, dirty, set, reset };
}

/** Warnt vor dem Schließen und erinnert beim Verlassen der Seite. */
export function useUnsavedGuard(dirty: boolean): void {
  const state = useRef(dirty);
  useEffect(() => {
    state.current = dirty;
    if (!dirty) return;
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [dirty]);
  useEffect(() => {
    const own = window.location.pathname;
    return () => {
      // Erst nachsehen, wenn die neue Adresse feststeht.
      setTimeout(() => {
        if (!state.current || window.location.pathname === own) return;
        toast('Deine Änderungen sind noch nicht gespeichert.', {
          action: {
            label: 'Zurück dorthin',
            run: () => {
              navigate(own);
            },
          },
        });
      });
    };
  }, []);
}
