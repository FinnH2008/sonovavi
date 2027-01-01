import type { PlaylistDetail, PlaylistSummary } from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.js';

export const playlistKeys = {
  all: ['playlists'] as const,
  one: (id: string) => ['playlists', id] as const,
};

export const usePlaylists = (enabled = true) =>
  useQuery({
    queryKey: playlistKeys.all,
    enabled,
    queryFn: () => api.get<PlaylistSummary[]>('/playlists'),
  });

export const usePlaylist = (id: string) =>
  useQuery({
    queryKey: playlistKeys.one(id),
    queryFn: () => api.get<PlaylistDetail>(`/playlists/${id}`),
  });

/** Nach einer Änderung Übersicht und Einzellisten neu holen. */
export function useRefreshPlaylists() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: playlistKeys.all });
}
