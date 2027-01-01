import {
  sortTitle,
  type CardItem,
  type ItemsQuery,
} from '@sonovavi/core/browser';
import { motion } from 'motion/react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { plural } from '../lib/format.js';
import { useFilters, useItems } from '../lib/queries.js';
import { navigate, useLocation, useSearchState } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { Card } from '../ui/Card.js';
import { Menu, type MenuEntry } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import './bibliothek.css';

interface Props {
  type: 'movie' | 'series' | 'video';
  title: string;
  one: string;
  many: string;
}

interface Sort {
  value: string;
  label: string;
  key: NonNullable<ItemsQuery['sort']>;
  /** Die naheliegende Richtung, etwa Neues zuerst. */
  desc: boolean;
}

const SORTS = [
  { value: 'titel', label: 'Titel', key: 'title', desc: false },
  { value: 'neu', label: 'Neu hinzugefügt', key: 'added', desc: true },
  { value: 'erschienen', label: 'Erscheinung', key: 'released', desc: true },
  { value: 'wertung', label: 'Wertung', key: 'score', desc: true },
  { value: 'laufzeit', label: 'Laufzeit', key: 'runtime', desc: false },
  { value: 'gesehen', label: 'Zuletzt gesehen', key: 'played', desc: true },
  { value: 'zufall', label: 'Zufall', key: 'random', desc: false },
  { value: 'helligkeit', label: 'Helligkeit', key: 'light', desc: false },
  { value: 'tempo', label: 'Tempo', key: 'tempo', desc: false },
  { value: 'farbe', label: 'Farbe', key: 'hue', desc: false },
] as const satisfies readonly Sort[];

const TOGGLES = [
  { param: 'ungesehen', label: 'Ungesehen' },
  { param: 'merkliste', label: 'Merkliste' },
  { param: '4k', label: '4K' },
  { param: 'hdr', label: 'HDR' },
] as const;

/** Ab so vielen Plakaten kostet das Gleiten mehr, als es bringt. */
const GLIDE_LIMIT = 80;
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

const letterOf = (item: CardItem): string => {
  const first = sortTitle(item.title).charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : '#';
};

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', notify);
      return () => {
        list.removeEventListener('change', notify);
      };
    },
    () => window.matchMedia(query).matches,
  );
}

export function Bibliothek({ type, title, one, many }: Props) {
  const user = useUser();
  const { path } = useLocation();
  const [sortParam, setSort] = useSearchState('sortierung');
  const [reversed, setReversed] = useSearchState('umgekehrt');
  const [genre, setGenre] = useSearchState('genre');
  const [decade, setDecade] = useSearchState('jahrzehnt');
  const [unseen, setUnseen] = useSearchState('ungesehen');
  const [listed, setListed] = useSearchState('merkliste');
  const [uhd, setUhd] = useSearchState('4k');
  const [hdr, setHdr] = useSearchState('hdr');
  const [library] = useSearchState('library');
  useQuietStage();

  const sort = SORTS.find((entry) => entry.value === sortParam) ?? SORTS[0];
  const desc = reversed ? !sort.desc : sort.desc;
  const query: ItemsQuery = {
    type,
    sort: sort.key,
    ...(desc && { desc }),
    ...(library && { library }),
    ...(genre && { genre }),
    ...(decade && { decade: Number(decade) }),
    ...(unseen && { played: false }),
    ...(listed && { favorite: true }),
    ...(uhd && { uhd: true }),
    ...(hdr && { hdr: true }),
    // Jede Seite würde neu gemischt und Titel kämen doppelt: alles auf einmal.
    ...(sort.key === 'random' && { limit: 500 }),
  };
  const list = useItems(query, { keepPrevious: true });
  const filters = useFilters({ type, ...(library && { library }) });
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (list.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((item) => !seen.has(item.id) && seen.add(item.id));
  }, [list.data]);
  const total = list.data?.pages[0]?.total;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasNextPage || isFetchingNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage();
      },
      { rootMargin: '1200px 0px' },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  // Sprung zu einem Buchstaben: notfalls erst weiterladen, dann rollen.
  const grid = useRef<HTMLDivElement>(null);
  const [wanted, setWanted] = useState<string>();
  useEffect(() => {
    if (!wanted || list.isPlaceholderData) return;
    const index = items.findIndex(
      (item) => LETTERS.indexOf(letterOf(item)) >= LETTERS.indexOf(wanted),
    );
    if (index < 0 && hasNextPage) {
      if (!isFetchingNextPage) void fetchNextPage();
      return;
    }
    const cell = grid.current?.children[index < 0 ? items.length - 1 : index];
    cell?.scrollIntoView({ block: 'start' });
    cell?.querySelector('a')?.focus({ preventScroll: true });
    setWanted(undefined);
  }, [
    wanted,
    items,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    list.isPlaceholderData,
  ]);

  const wide = useMedia('(min-width: 900px)');
  const letters = sort.key === 'title' && !desc && wide && (total ?? 0) > 60;
  const glide = items.length < GLIDE_LIMIT;

  const sortEntries: MenuEntry[] = [
    ...SORTS.map((entry) => ({
      label: entry.label,
      checked: entry.value === sort.value,
      onSelect: () => {
        setSort(entry.value === 'titel' ? null : entry.value);
        setReversed(null);
      },
    })),
    ...(sort.key === 'random'
      ? []
      : [
          {
            label: 'Reihenfolge umkehren',
            separated: true,
            onSelect: () => {
              setReversed(reversed ? null : '1');
            },
          },
        ]),
  ];
  const genres = filters.data?.genres ?? [];
  const decades = [...(filters.data?.decades ?? [])].sort((a, b) => b - a);
  const genreName = genres.find((entry) => entry.id === genre)?.name;
  const toggles = {
    ungesehen: [unseen, setUnseen],
    merkliste: [listed, setListed],
    '4k': [uhd, setUhd],
    hdr: [hdr, setHdr],
  } as const;
  const chips = [
    genre && {
      label: genreName ?? 'Genre',
      clear: () => {
        setGenre(null);
      },
    },
    decade && {
      label: `${decade}er`,
      clear: () => {
        setDecade(null);
      },
    },
  ].filter((chip) => typeof chip === 'object');
  const filtered = Boolean(genre || decade || unseen || listed || uhd || hdr);
  const reset = () => {
    navigate(sortParam ? `${path}?sortierung=${sortParam}` : path, {
      replace: true,
      instant: true,
    });
  };

  return (
    <Page
      title={title}
      lead={total === undefined ? '\u00a0' : plural(total, one, many)}
      actions={
        <>
          {type === 'movie' && (
            <ButtonLink to="/sammlungen" icon="strips">
              Sammlungen
            </ButtonLink>
          )}
          <ButtonLink to="/listen" icon="list">
            Listen
          </ButtonLink>
        </>
      }
    >
      {(total !== 0 || filtered) && (
        <div className="bib-leiste">
          <Menu
            label="Sortierung"
            entries={sortEntries}
            trigger={(props) => (
              <Button {...props} icon="down">
                {sort.label}
                {reversed ? ', umgekehrt' : ''}
              </Button>
            )}
          />
          {sort.key === 'random' && (
            <Button
              icon="refresh"
              onClick={() => {
                void list.refetch();
              }}
            >
              Neu mischen
            </Button>
          )}
          <span className="bib-trenner" />
          {genres.length > 1 && !genre && (
            <Menu
              label="Genre"
              entries={genres.map((entry) => ({
                label: entry.name,
                onSelect: () => {
                  setGenre(entry.id);
                },
              }))}
              trigger={(props) => <Button {...props}>Genre</Button>}
            />
          )}
          {decades.length > 1 && !decade && (
            <Menu
              label="Jahrzehnt"
              entries={decades.map((value) => ({
                label: `${String(value)}er`,
                onSelect: () => {
                  setDecade(String(value));
                },
              }))}
              trigger={(props) => <Button {...props}>Jahrzehnt</Button>}
            />
          )}
          {chips.map((chip) => (
            <Button
              key={chip.label}
              aria-pressed="true"
              aria-label={`${chip.label}: Filter entfernen`}
              onClick={chip.clear}
            >
              {chip.label}
              <Icon name="close" size={15} />
            </Button>
          ))}
          {TOGGLES.map(({ param, label }) => {
            const [value, set] = toggles[param];
            return (
              <Button
                key={param}
                aria-pressed={Boolean(value)}
                onClick={() => {
                  set(value ? null : '1');
                }}
              >
                {label}
              </Button>
            );
          })}
          {filtered && (
            <Button kind="plain" onClick={reset}>
              Filter entfernen
            </Button>
          )}
        </div>
      )}

      {list.error ? (
        <Empty
          icon="refresh"
          title="Die Liste lädt nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                void list.refetch();
              }}
            >
              Noch einmal versuchen
            </Button>
          }
        >
          {list.error.message}
        </Empty>
      ) : list.isPending ? (
        <div className="raster bib-raster" data-form={type} aria-busy="true">
          {Array.from({ length: 14 }, (_, i) => (
            <span key={i} className="bib-platz" />
          ))}
        </div>
      ) : items.length === 0 ? (
        filtered ? (
          <Empty
            icon="search"
            title="Nichts passt dazu"
            action={
              <Button kind="primary" onClick={reset}>
                Filter entfernen
              </Button>
            }
          >
            Mit diesen Filtern bleibt kein Titel übrig.
          </Empty>
        ) : (
          <Empty
            icon="film"
            title={`Noch keine ${many}`}
            action={
              user.isAdmin && (
                <ButtonLink to="/verwaltung" kind="primary" first>
                  Zur Mediathek
                </ButtonLink>
              )
            }
          >
            Sobald ein Ordner eingelesen ist, erscheinen sie hier.
          </Empty>
        )
      ) : (
        <div className="bib-rahmen" data-buchstaben={letters ? '' : undefined}>
          <div
            ref={grid}
            className="raster bib-raster"
            data-form={type}
            // Ohne Gleiten blendet die neue Ordnung als Ganzes ein.
            key={glide ? 'gleitet' : JSON.stringify(query)}
            data-blende={glide ? undefined : ''}
            data-alt={list.isPlaceholderData ? '' : undefined}
          >
            {items.map((item, index) => (
              <motion.div
                key={item.id}
                className="bib-zelle"
                {...(glide && { layout: 'position' as const })}
                transition={{ type: 'spring', stiffness: 260, damping: 32 }}
              >
                <div className="taucht-auf" style={{ '--i': index % 12 }}>
                  <Card
                    item={item}
                    shape={type === 'video' ? 'wide' : 'poster'}
                    slot="bibliothek"
                    first={index === 0}
                  />
                </div>
              </motion.div>
            ))}
          </div>
          {letters && (
            <nav className="bib-buchstaben" aria-label="Zu Buchstabe springen">
              {LETTERS.map((letter) => (
                <button
                  key={letter}
                  type="button"
                  onClick={() => {
                    setWanted(letter);
                  }}
                >
                  {letter}
                </button>
              ))}
            </nav>
          )}
        </div>
      )}
      <div ref={sentinel} />
    </Page>
  );
}
