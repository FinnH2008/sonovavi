import type {
  ApiUser,
  AppState,
  Preferences,
  ServerEvent,
} from '@sonovavi/core/browser';
import { DEFAULT_PREFERENCES } from '@sonovavi/core/browser';
import {
  QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, ApiError } from './api.js';
import { keys } from './queries.js';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 15 * 60_000,
      refetchOnWindowFocus: false,
      retry: (count, error) =>
        count < 2 && !(error instanceof ApiError && error.status >= 400),
    },
  },
});

export function useAppState() {
  return useQuery({
    queryKey: keys.state,
    queryFn: () => api.get<AppState>('/state'),
    staleTime: 5 * 60_000,
    // Auch ohne Netz fragen: Erst die Absage führt zum Gespeicherten.
    networkMode: 'always',
  });
}

/** Nur innerhalb der angemeldeten App benutzen. */
export function useUser(): ApiUser {
  const { data } = useAppState();
  if (!data?.user) throw new Error('useUser braucht eine Anmeldung.');
  return data.user;
}

export function usePreferences(): Preferences {
  const { data } = useAppState();
  return data?.user?.preferences ?? DEFAULT_PREFERENCES;
}

export function useSavePreferences() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: Partial<Preferences>) =>
      api.put('/me/preferences', change),
    onMutate: (change) => {
      const before = client.getQueryData<AppState>(keys.state);
      client.setQueryData<AppState>(keys.state, (state) =>
        state?.user
          ? {
              ...state,
              user: {
                ...state.user,
                preferences: { ...state.user.preferences, ...change },
              },
            }
          : state,
      );
      return before;
    },
    onError: (_error, _change, before) => {
      client.setQueryData(keys.state, before);
    },
  });
}

type Listener = (event: ServerEvent) => void;
const listeners = new Set<Listener>();

export function useServerEvent(listener: Listener): void {
  useEffect(() => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listener]);
}

/** Hält die Ansicht aktuell, wenn anderswo etwas geschaut oder eingelesen wird. */
export function useLiveUpdates(active: boolean): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!active) return;
    const source = new EventSource('/api/events');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refreshLists = () => {
      // Beim Einlesen kommen viele Meldungen; einmal alle 4 s genügt.
      timer ??= setTimeout(() => {
        timer = undefined;
        void client.invalidateQueries({ queryKey: ['home'] });
        void client.invalidateQueries({ queryKey: ['items'] });
        void client.invalidateQueries({ queryKey: ['wall'] });
        void client.invalidateQueries({ queryKey: ['photos'] });
      }, 4000);
    };
    source.onmessage = (message: MessageEvent<string>) => {
      let event: ServerEvent;
      try {
        event = JSON.parse(message.data) as ServerEvent;
      } catch {
        return;
      }
      if (event.type === 'userdata') {
        void client.invalidateQueries({ queryKey: ['home'] });
        void client.invalidateQueries({ queryKey: keys.notices });
        for (const id of event.itemIds)
          void client.invalidateQueries({ queryKey: keys.item(id) });
      } else if (event.type === 'library') {
        refreshLists();
        for (const id of event.itemIds.slice(0, 40))
          void client.invalidateQueries({ queryKey: keys.item(id) });
      } else if (event.type === 'analysis' && event.finished) {
        void client.invalidateQueries({ queryKey: keys.item(event.itemId) });
      }
      for (const listener of listeners) listener(event);
    };
    return () => {
      source.close();
      clearTimeout(timer);
    };
  }, [active, client]);
}
