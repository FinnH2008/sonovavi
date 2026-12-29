import type { ApiUser, AppState } from '@sonovavi/core/browser';
import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
import { toastError } from '../../ui/toast.js';

/**
 * Nach Anmeldung, Wechsel oder Abmeldung gehört alles Geladene dem vorigen
 * Konto und muss weg, bevor die neue Ansicht erscheint.
 */
export async function reloadSession(client: QueryClient): Promise<void> {
  client.removeQueries({
    predicate: (query) => query.queryKey[0] !== keys.state[0],
  });
  await client.refetchQueries({ queryKey: keys.state });
}

export function useReloadSession(): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(() => reloadSession(client), [client]);
}

export type MeChange = Partial<
  Pick<ApiUser, 'color' | 'audioLanguage' | 'subtitleLanguage' | 'subtitleMode'>
>;

/** Speichert Angaben des eigenen Kontos sofort, die Ansicht wartet nicht. */
export function useSaveMe() {
  const client = useQueryClient();
  const setUser = (change: (user: ApiUser) => ApiUser) => {
    client.setQueryData<AppState>(keys.state, (state) =>
      state?.user ? { ...state, user: change(state.user) } : state,
    );
  };
  return useMutation({
    mutationFn: (change: MeChange) => api.patch<ApiUser>('/me', change),
    onMutate: (change) => {
      const before = client.getQueryData<AppState>(keys.state);
      setUser((user) => ({ ...user, ...change }));
      return before;
    },
    onSuccess: (user) => {
      setUser(() => user);
    },
    onError: (error, _change, before) => {
      client.setQueryData(keys.state, before);
      toastError(error);
    },
  });
}
