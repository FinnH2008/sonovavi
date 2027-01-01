import type {
  ApiPhoto,
  ApiPhotoAlbums,
  ApiPhotoPage,
} from '@sonovavi/core/browser';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { plural } from '../lib/format.js';
import { byDay } from '../lib/photos.js';
import { navigate, useLocation } from '../lib/router.js';
import { useAppState } from '../lib/session.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button } from '../ui/Button.js';
import { Choice } from '../ui/controls.js';
import { FotoBetrachter } from '../ui/FotoBetrachter.js';
import { Icon } from '../ui/Icon.js';
import './fotos.css';

const LIMIT = 120;
const VIEWS = [
  { value: 'zeit', label: 'Zeitleiste' },
  { value: 'alben', label: 'Alben' },
] as const;
type View = (typeof VIEWS)[number]['value'];

function address(view: View, library: string, album = ''): string {
  const params = new URLSearchParams({
    ...(view === 'alben' && { ansicht: view }),
    ...(library && { bibliothek: library }),
    ...(album && { album }),
  }).toString();
  return params ? `/fotos?${params}` : '/fotos';
}

export default function Fotos() {
  useQuietStage();
  const { search } = useLocation();
  const libraries = (useAppState().data?.libraries ?? []).filter(
    (library) => library.kind === 'photos',
  );
  const view: View = search.get('ansicht') === 'alben' ? 'alben' : 'zeit';
  const wanted = search.get('bibliothek') ?? '';
  const known = libraries.find((library) => library.id === wanted)?.id;
  // Alben gehören zu einer Bibliothek; die Zeitleiste fasst alle zusammen.
  const library = known ?? (view === 'alben' ? (libraries[0]?.id ?? '') : '');
  const album = view === 'alben' ? (search.get('album') ?? '') : '';

  if (!libraries.length) {
    return (
      <Page title="Fotos">
        <Empty icon="photo" title="Keine Fotos">
          Für dieses Konto gibt es keine Fotobibliothek.
        </Empty>
      </Page>
    );
  }

  return (
    <Page title="Fotos">
      <div className="fotos-leiste">
        <Choice
          label="Ansicht"
          options={VIEWS}
          value={view}
          onChange={(next) => {
            navigate(address(next, wanted), { replace: true, instant: true });
          }}
        />
        {libraries.length > 1 && (
          <Choice
            label="Bibliothek"
            options={[
              ...(view === 'zeit' ? [{ value: '', label: 'Alle' }] : []),
              ...libraries.map((l) => ({ value: l.id, label: l.name })),
            ]}
            value={library}
            onChange={(next) => {
              navigate(address(view, next), { replace: true, instant: true });
            }}
          />
        )}
      </div>
      <Liste
        key={`${view}:${library}:${album}`}
        view={view}
        library={library}
        album={album}
      />
    </Page>
  );
}

function Liste({
  view,
  library,
  album,
}: {
  view: View;
  library: string;
  album: string;
}) {
  const query = useInfiniteQuery({
    queryKey: ['photos', view, library, album],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<ApiPhotoPage | ApiPhotoAlbums>(
        view === 'alben' ? '/photos/albums' : '/photos',
        { library, folder: album, offset: pageParam, limit: LIMIT },
      ),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return last.items.length > 0 && loaded < last.total ? loaded : undefined;
    },
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  const more = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const [open, setOpen] = useState<number>();

  // Kurz vor dem Ende kommt die nächste Seite von selbst.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = end.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more();
      },
      { rootMargin: '600px' },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [more, query.data]);

  if (query.error)
    return (
      <Empty
        icon="refresh"
        title="Kein Bild"
        action={
          <Button
            onClick={() => {
              void query.refetch();
            }}
          >
            Noch einmal versuchen
          </Button>
        }
      >
        {query.error.message}
      </Empty>
    );
  if (!query.data) return <div className="seite-laedt" />;

  const first = query.data.pages[0];
  const photos = query.data.pages.flatMap((page) => page.items);
  const total = first?.total ?? 0;
  const albums = first && 'albums' in first ? first.albums : [];
  const parts = album.split('/').filter(Boolean);

  const grid = (list: readonly ApiPhoto[], start: number) => (
    <ul className="fotos-raster">
      {list.map((photo, i) => (
        <li key={photo.id}>
          <button
            type="button"
            className="foto-kachel"
            aria-label={photo.name}
            onClick={() => {
              setOpen(start + i);
            }}
          >
            <img src={photo.thumb} alt="" loading="lazy" decoding="async" />
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {parts.length > 0 && (
        <nav className="fotos-pfad" aria-label="Album">
          {['Alben', ...parts].map((name, depth) => (
            <Button
              key={depth}
              kind="plain"
              size="small"
              disabled={depth === parts.length}
              onClick={() => {
                navigate(
                  address('alben', library, parts.slice(0, depth).join('/')),
                );
              }}
            >
              {name}
            </Button>
          ))}
        </nav>
      )}
      {albums.length > 0 && (
        <ul className="fotos-alben">
          {albums.map((entry) => (
            <li key={entry.folder}>
              <button
                type="button"
                onClick={() => {
                  navigate(address('alben', library, entry.folder));
                }}
              >
                <img src={entry.cover} alt="" loading="lazy" />
                <strong>
                  <Icon name="folder" size={18} />
                  {entry.name}
                </strong>
                <small>{plural(entry.count, 'Foto', 'Fotos')}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {view === 'zeit'
        ? byDay(photos).map((group) => (
            <section key={group.day} className="fotos-tag">
              <h2>{group.day}</h2>
              {grid(group.photos, group.start)}
            </section>
          ))
        : photos.length > 0 && (
            <section className="fotos-tag">{grid(photos, 0)}</section>
          )}
      {!photos.length && !albums.length && (
        <Empty icon="photo" title="Noch keine Fotos">
          Nach dem Einlesen erscheinen sie hier.
        </Empty>
      )}
      {hasNextPage && (
        <div ref={end} className="fotos-mehr">
          <Button disabled={isFetchingNextPage} onClick={more}>
            Mehr zeigen
          </Button>
        </div>
      )}
      {open !== undefined && (
        <FotoBetrachter
          photos={photos}
          index={Math.min(open, photos.length - 1)}
          total={total}
          onIndex={setOpen}
          onMore={more}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      )}
    </>
  );
}
