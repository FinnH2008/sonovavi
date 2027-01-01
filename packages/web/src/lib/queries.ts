import type {
  AdminStatus,
  ApiNotices,
  CardItem,
  FilterOptions,
  HomeData,
  HomeRow,
  ItemDetail,
  ItemsQuery,
  Page,
  WallItem,
} from '@sonovavi/core/browser';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from './api.js';

export const keys = {
  state: ['state'] as const,
  home: ['home'] as const,
  item: (id: string) => ['item', id] as const,
  episodes: (id: string, season: number) => ['item', id, 'folgen', season],
  items: (query: ItemsQuery) => ['items', query] as const,
  filters: (query: object) => ['filters', query] as const,
  wall: ['wall'] as const,
  adminStatus: ['admin', 'status'] as const,
  notices: ['notices'] as const,
};

export const useNotices = () =>
  useQuery({
    queryKey: keys.notices,
    queryFn: () => api.get<ApiNotices>('/notices'),
  });

export const useHome = () =>
  useQuery({
    queryKey: keys.home,
    queryFn: () => api.get<HomeData>('/home'),
  });

export const useItem = (id: string) =>
  useQuery({
    queryKey: keys.item(id),
    queryFn: () => api.get<ItemDetail>(`/items/${id}`),
  });

export const useEpisodes = (id: string, season: number | undefined) =>
  useQuery({
    queryKey: keys.episodes(id, season ?? -1),
    enabled: season !== undefined,
    queryFn: () =>
      api
        .get<Page<CardItem> | CardItem[]>(`/items/${id}/episodes`, { season })
        .then((result) => (Array.isArray(result) ? result : result.items)),
  });

const PAGE = 72;
export const useItems = (
  query: ItemsQuery,
  /** Beim Umsortieren die alte Liste stehen lassen, bis die neue da ist. */
  options: { keepPrevious?: boolean } = {},
) =>
  useInfiniteQuery({
    queryKey: keys.items(query),
    ...(options.keepPrevious && { placeholderData: keepPreviousData }),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<Page<CardItem>>('/items', {
        ...query,
        limit: query.limit ?? PAGE,
        offset: pageParam,
      }),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return last.items.length > 0 && loaded < last.total ? loaded : undefined;
    },
  });

export const useFilters = (query: {
  library?: string;
  type?: string;
  person?: string;
}) =>
  useQuery({
    queryKey: keys.filters(query),
    queryFn: () => api.get<FilterOptions>('/filters', query),
  });

export const useWall = () =>
  useQuery({
    queryKey: keys.wall,
    queryFn: () =>
      api
        .get<{ items: WallItem[] } | WallItem[]>('/wall')
        .then((result) => (Array.isArray(result) ? result : result.items)),
  });

export const useAdminStatus = (active = true) =>
  useQuery({
    queryKey: keys.adminStatus,
    queryFn: () => api.get<AdminStatus>('/admin/status'),
    enabled: active,
    refetchInterval: 3000,
  });

type Flag = 'played' | 'favorite' | 'stars';

/** Ändert einen Haken sofort in allen Listen und fragt den Server danach. */
export function useMark() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      flag,
      value,
    }: {
      id: string;
      flag: Flag;
      value: boolean | number | null;
    }) => api.put(`/items/${id}/${flag}`, { [flag]: value }),
    onMutate: ({ id, flag, value }) => {
      const change = <T extends CardItem>(item: T): T =>
        item.id !== id
          ? item
          : {
              ...item,
              [flag]: value ?? undefined,
              ...(flag === 'played' && { positionMs: 0 }),
            };
      client.setQueryData<ItemDetail>(keys.item(id), (item) =>
        item ? change(item) : item,
      );
      client.setQueryData<HomeData>(keys.home, (home) =>
        home
          ? {
              ...home,
              hero: home.hero.map(change),
              shelves: home.shelves.map((shelf) => ({
                ...shelf,
                items: shelf.items.map(change),
              })),
            }
          : home,
      );
    },
    onSettled: (_data, _error, { id }) => {
      void client.invalidateQueries({ queryKey: keys.item(id) });
      void client.invalidateQueries({ queryKey: keys.home });
      void client.invalidateQueries({ queryKey: ['items'] });
    },
  });
}

/** Nimmt einen Titel aus „Weiterschauen“; die Stelle bleibt gemerkt. */
export function useRemoveContinue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/items/${id}/continue`),
    onMutate: (id) => {
      client.setQueryData<HomeData>(keys.home, (home) =>
        home
          ? {
              ...home,
              shelves: home.shelves.flatMap((shelf) => {
                if (shelf.id !== 'continue' && shelf.id !== 'almost-done')
                  return shelf;
                const items = shelf.items.filter((item) => item.id !== id);
                return items.length ? { ...shelf, items } : [];
              }),
            }
          : home,
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.home }),
  });
}

/** Speichert Reihenfolge und Sichtbarkeit; `null` stellt den Standard her. */
export function useSaveHomeRows() {
  const client = useQueryClient();
  return useMutation({
    // Nacheinander, damit bei schnellen Klicks der letzte Stand gewinnt.
    scope: { id: 'home-layout' },
    mutationFn: (rows: HomeRow[] | null) =>
      rows
        ? api.put('/home/layout', {
            rows: rows.map(({ id, hidden }) => ({ id, hidden })),
          })
        : api.delete('/home/layout'),
    onMutate: (rows) => {
      if (rows)
        client.setQueryData<HomeData>(keys.home, (home) =>
          home ? { ...home, rows } : home,
        );
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.home }),
  });
}

export const adminKeys = {
  libraries: ['admin', 'libraries'] as const,
  providers: ['admin', 'providers'] as const,
  users: ['admin', 'users'] as const,
  unmatched: ['admin', 'unmatched'] as const,
  media: ['admin', 'media'] as const,
  tasks: ['admin', 'tasks'] as const,
  backups: ['admin', 'backups'] as const,
  apiKeys: ['admin', 'api-keys'] as const,
  webhooks: ['admin', 'webhooks'] as const,
  versions: ['admin', 'versions'] as const,
};
