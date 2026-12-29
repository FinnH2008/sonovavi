import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';

/**
 * Kleiner eigener Router: Die App hat wenige Wege, braucht dafür aber
 * Blenden zwischen den Bildern (View Transitions) und muss sich beim
 * Zurückgehen merken, welches Plakat zuletzt im Mittelpunkt stand.
 */
interface Location {
  path: string;
  search: URLSearchParams;
  key: string;
  /** Rückwärts durch den Verlauf: Rollstand und Fokus wiederherstellen. */
  back: boolean;
}

const read = (back: boolean): Location => ({
  path: decodeURI(window.location.pathname).replace(/(.)\/+$/, '$1'),
  search: new URLSearchParams(window.location.search),
  key: (window.history.state as { key?: string } | null)?.key ?? 'start',
  back,
});

const RouterContext = createContext<Location | null>(null);

interface NavigateOptions {
  replace?: boolean;
  /** Ohne Blende, etwa beim Tippen in der Suche. */
  instant?: boolean;
}

const scrolls = new Map<string, number>();
export const focusMemory = new Map<string, string>();

let commit: ((next: Location, instant: boolean) => void) | undefined;

export const reducedMotion = (): boolean =>
  document.documentElement.hasAttribute('data-ruhig') ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function currentKey(): string {
  return (window.history.state as { key?: string } | null)?.key ?? 'start';
}

export function navigate(to: string, options: NavigateOptions = {}): void {
  const target = new URL(to, window.location.href);
  if (target.origin !== window.location.origin) {
    window.location.assign(target.href);
    return;
  }
  const from = currentKey();
  scrolls.set(from, window.scrollY);
  const same = target.href === window.location.href;
  // Kein crypto.randomUUID: Das gibt es nur über HTTPS oder localhost, im Heimnetz läuft oft reines HTTP.
  const key = options.replace ? from : Math.random().toString(36).slice(2, 10);
  if (options.replace || same)
    window.history.replaceState({ key: same ? from : key }, '', target);
  else window.history.pushState({ key }, '', target);
  if (same) return;
  commit?.(read(false), options.instant ?? false);
}

export const goBack = (fallback = '/'): void => {
  if (currentKey() === 'start') navigate(fallback, { replace: true });
  else window.history.back();
};

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState(() => read(false));

  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    commit = (next, instant) => {
      const apply = () => {
        flushSync(() => {
          setLocation(next);
        });
        if (!instant)
          window.scrollTo(0, next.back ? (scrolls.get(next.key) ?? 0) : 0);
      };
      if (
        instant ||
        reducedMotion() ||
        typeof document.startViewTransition !== 'function'
      ) {
        apply();
        return;
      }
      document.documentElement.dataset.richtung = next.back ? 'zurueck' : 'vor';
      const transition = document.startViewTransition(apply);
      // Eine übersprungene Blende (Fenster verdeckt) ist kein Fehler.
      transition.ready.catch(() => undefined);
      transition.finished.catch(() => undefined);
    };
    const onPop = () => {
      commit?.(read(true), false);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      commit = undefined;
    };
  }, []);

  return <RouterContext value={location}>{children}</RouterContext>;
}

export function useLocation(): Location {
  const location = use(RouterContext);
  if (!location) throw new Error('useLocation braucht den RouterProvider.');
  return location;
}

/** `/titel/:id` gegen den Pfad halten; `*` am Ende nimmt den Rest. */
export function matchPath(
  pattern: string,
  path: string,
): Record<string, string> | null {
  const wanted = pattern.split('/');
  const given = path.split('/');
  const params: Record<string, string> = {};
  for (const [i, part] of wanted.entries()) {
    if (part === '*') {
      params.rest = given.slice(i).join('/');
      return params;
    }
    const value = given[i];
    if (value === undefined) return null;
    if (part.startsWith(':')) {
      if (!value) return null;
      params[part.slice(1)] = value;
    } else if (part !== value) return null;
  }
  return wanted.length === given.length ? params : null;
}

/** Suchparameter wie Zustand benutzen. */
export function useSearchState(
  name: string,
): [string, (value: string | null) => void] {
  const { search, path } = useLocation();
  const value = search.get(name) ?? '';
  const set = useCallback(
    (next: string | null) => {
      const params = new URLSearchParams(window.location.search);
      if (next) params.set(name, next);
      else params.delete(name);
      const text = params.toString();
      navigate(text ? `${path}?${text}` : path, {
        replace: true,
        instant: true,
      });
    },
    [name, path],
  );
  return useMemo(() => [value, set], [value, set]);
}

interface LinkProps extends ComponentProps<'a'> {
  to: string;
  replace?: boolean;
}

export function Link({ to, replace, onClick, children, ...rest }: LinkProps) {
  return (
    <a
      {...rest}
      href={to}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        navigate(to, replace ? { replace } : {});
      }}
    >
      {children}
    </a>
  );
}
