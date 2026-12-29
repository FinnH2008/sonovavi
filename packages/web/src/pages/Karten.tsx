import type { DiaryEntry, DiaryStats } from '@sonovavi/core/browser';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { clock, date, episodeLabel, plural } from '../lib/format.js';
import { useMark } from '../lib/queries.js';
import { Link } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { hrefOf } from '../ui/Card.js';
import { Choice, Dialog, Field } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { Lichtspur } from '../ui/Lichtspur.js';
import { Stars } from '../ui/Stars.js';
import { toast, toastError } from '../ui/toast.js';
import { ticketColors } from './ticketColors.js';
import './karten.css';

const PAGE = 60;
const monthName = new Intl.DateTimeFormat('de-DE', {
  month: 'long',
  year: 'numeric',
});
const monthLetter = new Intl.DateTimeFormat('de-DE', { month: 'short' });
const weekday = new Intl.DateTimeFormat('de-DE', { weekday: 'long' });

const titleOf = (entry: DiaryEntry) =>
  entry.item.seriesTitle ?? entry.item.title;
const episodeOf = (entry: DiaryEntry) =>
  entry.item.type === 'episode'
    ? [episodeLabel(entry.item), entry.item.title].filter(Boolean).join(' · ')
    : '';

export default function Karten() {
  const diary = useInfiniteQuery({
    queryKey: ['diary', 'liste'],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<DiaryEntry[]>('/diary', { limit: PAGE, offset: pageParam }),
    getNextPageParam: (last, pages) =>
      last.length === PAGE ? pages.length * PAGE : undefined,
    staleTime: 0,
  });
  const entries = diary.data?.pages.flat() ?? [];
  const [openId, setOpenId] = useState<string>();
  const selected = entries.find((entry) => entry.id === openId);
  useQuietStage(entries[0]?.item.colors);

  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = diary;
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasNextPage || isFetchingNextPage) return;
    const observer = new IntersectionObserver(
      (found) => {
        if (found.some((entry) => entry.isIntersecting)) void fetchNextPage();
      },
      { rootMargin: '900px 0px' },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, entries.length]);

  const months = new Map<string, DiaryEntry[]>();
  for (const entry of entries) {
    const key = monthName.format(entry.startedAt);
    const list = months.get(key);
    if (list) list.push(entry);
    else months.set(key, [entry]);
  }
  const latest = entries[0]
    ? new Date(entries[0].endedAt).getFullYear()
    : undefined;

  return (
    <Page
      title="Karten"
      lead="Jeder Film, den du gesehen hast, als Kinokarte."
      actions={
        entries.length > 0 && (
          // Ein echter Verweis: Der Server liefert die Datei, nicht die App.
          <a className="knopf" data-art="quiet" href="/api/diary/export.csv">
            <span>Für Letterboxd (CSV)</span>
          </a>
        )
      }
    >
      {diary.error ? (
        <Empty
          icon="refresh"
          title="Die Karten laden nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                void diary.refetch();
              }}
            >
              Noch einmal versuchen
            </Button>
          }
        >
          {diary.error.message}
        </Empty>
      ) : diary.isPending ? (
        <div className="seite-laedt" />
      ) : entries.length === 0 ? (
        <Empty
          icon="ticket"
          title="Noch keine Karte"
          action={
            <ButtonLink to="/" kind="primary" first>
              Etwas aussuchen
            </ButtonLink>
          }
        >
          Sobald du einen Film zu Ende gesehen hast, liegt hier seine Karte.
        </Empty>
      ) : (
        <>
          {latest !== undefined && <YearReview initial={latest} />}
          {[...months].map(([month, list]) => (
            <section key={month} className="karten-monat">
              <h2 className="breitwand">{month}</h2>
              <ul className="karten-tisch">
                {list.map((entry, index) => (
                  <li
                    key={entry.id}
                    className="taucht-auf"
                    style={{ '--i': index % 12 }}
                  >
                    <Ticket
                      entry={entry}
                      first={entry.id === entries[0]?.id}
                      onOpen={() => {
                        setOpenId(entry.id);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div ref={sentinel} />
        </>
      )}
      <EntryDialog
        entry={selected}
        onClose={() => {
          setOpenId(undefined);
        }}
      />
    </Page>
  );
}

/** Kleine, feste Schieflage je Karte, damit nichts wie gedruckt ausliegt. */
function tiltOf(id: string): number {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) % 997;
  return (sum / 996) * 2 - 1;
}

function Ticket({
  entry,
  first,
  onOpen,
}: {
  entry: DiaryEntry;
  first: boolean;
  onOpen: () => void;
}) {
  const paper = ticketColors(entry.item.colors);
  const episode = episodeOf(entry);
  return (
    <button
      type="button"
      className="ticket"
      data-zuerst={first ? '' : undefined}
      style={{
        '--papier': paper.background,
        '--tinte': paper.ink,
        '--neigung': `${tiltOf(entry.id).toFixed(2)}deg`,
      }}
      onClick={onOpen}
    >
      <span className="ticket-blatt">
        <span className="ticket-kopf">
          <strong
            className="breitwand"
            data-lang={titleOf(entry).length > 26 ? '' : undefined}
          >
            {titleOf(entry)}
          </strong>
          <span>
            {episode ||
              [entry.item.year, entry.item.genres.slice(0, 2).join(', ')]
                .filter(Boolean)
                .join(' · ')}
          </span>
        </span>
        <span className="ticket-angaben">
          <span>
            {weekday.format(entry.startedAt)}, {date(entry.startedAt)}
          </span>
          <span>
            {clock(entry.startedAt)} bis {clock(entry.endedAt)}
          </span>
          {entry.device && <span>{entry.device}</span>}
        </span>
        <span className="ticket-fuss">
          {entry.item.stars ? (
            <span
              className="ticket-sterne"
              role="img"
              aria-label={`${String(entry.item.stars)} von 5 Sternen`}
            >
              {[1, 2, 3, 4, 5].map((n) => {
                const fill = Math.min(
                  1,
                  Math.max(0, (entry.item.stars ?? 0) - n + 1),
                );
                return (
                  <span key={n}>
                    <Icon name="star" size={17} />
                    <span style={{ width: `${String(fill * 100)}%` }}>
                      <Icon name="star" size={17} filled />
                    </span>
                  </span>
                );
              })}
            </span>
          ) : (
            <span />
          )}
          {entry.note && <span className="ticket-notiz">{entry.note}</span>}
        </span>
        <span className="ticket-abriss">
          <Lichtspur light={entry.item.light} className="ticket-spur" />
        </span>
      </span>
    </button>
  );
}

function EntryDialog({
  entry,
  onClose,
}: {
  entry: DiaryEntry | undefined;
  onClose: () => void;
}) {
  // Beim Schließen bleibt der Inhalt stehen, bis die Blende vorbei ist.
  const [shown, setShown] = useState(entry);
  if (entry && entry !== shown) setShown(entry);
  return (
    <Dialog
      open={entry !== undefined}
      onClose={onClose}
      title={shown ? titleOf(shown) : ''}
      width={580}
    >
      {shown && <EntryForm key={shown.id} entry={shown} onClose={onClose} />}
    </Dialog>
  );
}

function EntryForm({
  entry,
  onClose,
}: {
  entry: DiaryEntry;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const mark = useMark();
  const [note, setNote] = useState(entry.note ?? '');
  const [stars, setStars] = useState(entry.item.stars);
  const [confirming, setConfirming] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ['diary'] });

  const save = async () => {
    try {
      await api.patch(`/diary/${entry.id}`, { note: note.trim() || null });
      await refresh();
      toast('Notiz gespeichert.');
      onClose();
    } catch (error) {
      toastError(error);
    }
  };
  const remove = async () => {
    try {
      await api.delete(`/diary/${entry.id}`);
      onClose();
      await refresh();
      toast('Eintrag gelöscht.');
    } catch (error) {
      toastError(error);
    }
  };
  const rate = (value: number | undefined) => {
    setStars(value);
    mark.mutate(
      { id: entry.item.id, flag: 'stars', value: value ?? null },
      {
        onSuccess: () => {
          void refresh();
        },
        onError: toastError,
      },
    );
  };

  return (
    <div className="eintrag">
      <p>
        {episodeOf(entry) && `${episodeOf(entry)}. `}
        Gesehen am {date(entry.startedAt)}, {clock(entry.startedAt)} bis{' '}
        {clock(entry.endedAt)} Uhr.
      </p>
      <Stars value={stars} onChange={rate} label="Deine Wertung" />
      <Field label="Notiz">
        <textarea
          rows={4}
          maxLength={2000}
          value={note}
          placeholder="Was soll dir in Erinnerung bleiben?"
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
      </Field>
      <div className="dialog-knoepfe">
        <Button
          kind="danger"
          icon="trash"
          onClick={() => {
            if (confirming) void remove();
            else setConfirming(true);
          }}
        >
          {confirming ? 'Wirklich löschen' : 'Eintrag löschen'}
        </Button>
        <ButtonLink to={hrefOf(entry.item)}>Zum Titel</ButtonLink>
        <Button
          kind="primary"
          disabled={note.trim() === (entry.note ?? '')}
          onClick={() => {
            void save();
          }}
        >
          Notiz speichern
        </Button>
      </div>
    </div>
  );
}

function YearReview({ initial }: { initial: number }) {
  const [year, setYear] = useState(initial);
  const { data, error } = useQuery({
    queryKey: ['diary', 'stats', year],
    queryFn: () => api.get<DiaryStats>('/diary/stats', { year }),
    staleTime: 0,
  });
  if (error)
    return <p className="rueckblick-fehler">Rückblick: {error.message}</p>;
  const months = Array.from({ length: 12 }, (_, index) => {
    const key = `${String(year)}-${String(index + 1).padStart(2, '0')}`;
    const found = data?.months.find((month) => month.month === key);
    return {
      key,
      label: monthLetter.format(new Date(year, index, 1)).replace('.', ''),
      name: monthName.format(new Date(year, index, 1)),
      count: found?.count ?? 0,
      hours: (found?.watchedMs ?? 0) / 3_600_000,
    };
  });
  const peak = Math.max(1, ...months.map((month) => month.count));
  const hours = Math.round((data?.watchedMs ?? 0) / 3_600_000);
  const years = [...new Set([...(data?.years ?? []), year])].sort();

  return (
    <section className="rueckblick" aria-label={`Rückblick ${String(year)}`}>
      <div className="rueckblick-summe">
        {years.length > 1 ? (
          <Choice
            label="Jahr"
            options={years.map((value) => ({
              value,
              label: String(value),
            }))}
            value={year}
            onChange={setYear}
          />
        ) : (
          <h2>Dein Jahr {year}</h2>
        )}
        <p>
          <strong className="breitwand">{data?.count ?? '–'}</strong>
          {data?.count === 1 ? 'Vorstellung' : 'Vorstellungen'}
        </p>
        <p>
          <strong className="breitwand">{data ? hours : '–'}</strong>
          {hours === 1 ? 'Stunde' : 'Stunden'} im Saal
        </p>
      </div>
      <figure className="rueckblick-monate">
        <figcaption>Vorstellungen je Monat</figcaption>
        <ol>
          {months.map((month) => {
            const text = `${month.name}: ${plural(month.count, 'Vorstellung', 'Vorstellungen')}, ${plural(Math.round(month.hours), 'Stunde', 'Stunden')}`;
            return (
              <li key={month.key} title={text} aria-label={text}>
                <span className="saeule">
                  {month.count > 0 && <b>{month.count}</b>}
                  <i
                    style={{
                      height: `${String((month.count / peak) * 100)}%`,
                    }}
                  />
                </span>
                <span>{month.label}</span>
              </li>
            );
          })}
        </ol>
      </figure>
      <div className="rueckblick-vorlieben">
        {data && data.genres.length > 0 && (
          <div>
            <h3>Meist gesehene Genres</h3>
            <ul>
              {data.genres.slice(0, 4).map((genre) => (
                <li key={genre.name}>
                  <span>{genre.name}</span>
                  <span>{genre.count}×</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data && data.people.length > 0 && (
          <div>
            <h3>Oft dabei</h3>
            <ul>
              {data.people.slice(0, 4).map((person) => (
                <li key={`${person.id}-${person.kind}`}>
                  <Link to={`/person/${person.id}`}>
                    {person.name}
                    {person.kind === 'director' ? ' (Regie)' : ''}
                  </Link>
                  <span>{person.count}×</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
