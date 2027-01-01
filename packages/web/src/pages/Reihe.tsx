import type {
  CardItem,
  FilterRules,
  ItemDetail,
  Page as Results,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { api, sized } from '../lib/api.js';
import { paramsFromRules } from '../lib/filter.js';
import { clock, duration, progress, years } from '../lib/format.js';
import { useItem } from '../lib/queries.js';
import { playable } from '../lib/queue.js';
import { goBack, Link, navigate } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Empty, Page } from '../shell/Shell.js';
import { backdropOf, setStage } from '../stage/stage.js';
import { AddToList } from '../ui/AddToList.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { hrefOf } from '../ui/Card.js';
import { Dialog, Field } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { Lichtspur } from '../ui/Lichtspur.js';
import { PlayAll } from '../ui/PlayAll.js';
import { toast, toastError } from '../ui/toast.js';
import { Titelsuche } from './Titelsuche.js';
import './reihe.css';

const PAGES = { movie: '/filme', series: '/serien', video: '/videos' } as const;

/** Die Bibliothek mit den Filtern der Sammlung, bereit zum Ändern. */
function rulesHref(rules: FilterRules, id: string): string {
  const params = paramsFromRules(rules, new URLSearchParams({ sammlung: id }));
  return `${PAGES[rules.type ?? 'movie']}?${params.toString()}`;
}

export default function Reihe({ id }: { id: string }) {
  const detail = useItem(id);
  const films = useQuery({
    queryKey: ['items', 'reihe', id],
    queryFn: () =>
      api.get<Results<CardItem>>('/items', {
        collection: id,
        sort: 'released',
        limit: 500,
      }),
  });
  const error = detail.error ?? films.error;
  if (error)
    return (
      <div className="seite">
        <Empty
          icon="strips"
          title="Diese Sammlung gibt es hier nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                goBack('/sammlungen');
              }}
            >
              Zurück
            </Button>
          }
        >
          {error.message}
        </Empty>
      </div>
    );
  if (!detail.data || !films.data) return <div className="seite-laedt" />;
  return (
    <Loaded
      collection={detail.data}
      films={films.data.items}
      count={films.data.total}
    />
  );
}

function Loaded({
  collection,
  films,
  count,
}: {
  collection: ItemDetail;
  films: CardItem[];
  count: number;
}) {
  const user = useUser();
  const client = useQueryClient();
  const own = collection.matchState === 'manual';
  const { rules } = collection;
  /** Titel lassen sich nur in Sammlungen von Hand ein- und austragen. */
  const handmade = own && !rules;
  const [dialog, setDialog] = useState<
    'name' | 'titel' | 'loeschen' | 'liste'
  >();
  const [name, setName] = useState(collection.title);

  useEffect(() => {
    const source = collection.images.backdrop
      ? collection
      : (films.find((film) => film.images.backdrop) ?? collection);
    setStage({
      image: backdropOf(source),
      colors: source.colors,
      dim: 0.72,
    });
  }, [collection, films]);

  const seen = films.filter((film) => film.played).length;
  const open = films.filter((film) => !film.played);
  const total = films.reduce((sum, film) => sum + (film.runtimeMs ?? 0), 0);
  // Am Stück zählt nur, was noch fehlt; wer alles kennt, beginnt von vorn.
  const ahead = open.length
    ? open.reduce(
        (sum, film) => sum + (film.runtimeMs ?? 0) - film.positionMs,
        0,
      )
    : total;
  const next = open[0] ?? films[0];

  const change = async (body: {
    title?: string;
    add?: string[];
    remove?: string[];
  }) => {
    try {
      await api.patch(`/collections/${collection.id}`, body);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['items'] }),
        client.invalidateQueries({ queryKey: ['item', collection.id] }),
      ]);
    } catch (error) {
      toastError(error);
    }
  };
  const rename = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    await change({ title: name.trim() });
    setDialog(undefined);
  };
  const remove = async () => {
    try {
      await api.delete(`/collections/${collection.id}`);
      await client.invalidateQueries({ queryKey: ['items'] });
      toast('Sammlung gelöscht. Die Filme bleiben.');
      navigate('/sammlungen', { replace: true });
    } catch (error) {
      toastError(error);
    }
  };
  const close = () => {
    setDialog(undefined);
  };

  return (
    <Page
      title={collection.title}
      lead={
        count > films.length
          ? `Die ersten ${String(films.length)} von ${String(count)} Titeln`
          : collection.overview
      }
      actions={
        user.isAdmin &&
        own && (
          <>
            {rules ? (
              <ButtonLink to={rulesHref(rules, collection.id)} icon="edit">
                Regeln ändern
              </ButtonLink>
            ) : (
              <Button
                icon="plus"
                onClick={() => {
                  setDialog('titel');
                }}
              >
                Titel hinzufügen
              </Button>
            )}
            <Button
              icon="edit"
              onClick={() => {
                setName(collection.title);
                setDialog('name');
              }}
            >
              Umbenennen
            </Button>
            <Button
              kind="danger"
              icon="trash"
              onClick={() => {
                setDialog('loeschen');
              }}
            >
              Löschen
            </Button>
          </>
        )
      }
    >
      {films.length === 0 ? (
        <Empty icon="film" title="Noch nichts drin">
          {handmade && user.isAdmin
            ? 'Füge oben Titel hinzu.'
            : 'In dieser Sammlung liegt noch kein Titel.'}
        </Empty>
      ) : (
        <>
          <div className="reihe-stand">
            {next && (
              <ButtonLink
                to={`/abspielen/${next.id}`}
                kind="primary"
                size="large"
                icon="play"
                first
              >
                {!open.length
                  ? 'Von vorn ansehen'
                  : seen
                    ? 'Nächsten Film ansehen'
                    : 'Ersten Film ansehen'}
              </ButtonLink>
            )}
            <PlayAll
              name={collection.title}
              size="large"
              load={() => playable(films)}
            />
            <Button
              size="large"
              icon="list"
              onClick={() => {
                setDialog('liste');
              }}
            >
              Zu Liste hinzufügen
            </Button>
            <p>
              <strong>
                {seen} von {films.length} gesehen
              </strong>
              <span>
                {duration(total)} zusammen.{' '}
                {open.length
                  ? seen
                    ? 'Der Rest am Stück'
                    : 'Am Stück'
                  : 'Noch einmal am Stück'}{' '}
                bis {clock(Date.now() + ahead)} Uhr.
              </span>
            </p>
          </div>
          <ol className="weg">
            {films.map((film, index) => (
              <li
                key={film.id}
                className="taucht-auf"
                style={{ '--i': Math.min(index, 12) }}
                data-gesehen={film.played ? '' : undefined}
              >
                <span className="weg-jahr breitwand">{years(film)}</span>
                <span className="weg-punkt" aria-hidden="true">
                  {film.played && <Icon name="check" size={13} />}
                </span>
                <Link to={hrefOf(film)} className="weg-film">
                  <span
                    className="weg-bild"
                    style={{ background: film.colors[0] }}
                  >
                    {film.images.poster && (
                      <img
                        src={sized(film.images.poster.url, 120)}
                        alt=""
                        loading="lazy"
                      />
                    )}
                  </span>
                  <span className="weg-text">
                    <strong>{film.title}</strong>
                    <span>
                      {[duration(film.runtimeMs), film.played ? 'gesehen' : '']
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                    <Lichtspur
                      light={film.light}
                      className="weg-spur"
                      {...(progress(film) > 0 && { progress: progress(film) })}
                    />
                  </span>
                </Link>
                {handmade && user.isAdmin && (
                  <Button
                    kind="plain"
                    icon="close"
                    aria-label={`${film.title} aus der Sammlung nehmen`}
                    onClick={() => {
                      void change({ remove: [film.id] });
                    }}
                  />
                )}
              </li>
            ))}
          </ol>
        </>
      )}

      <AddToList
        open={dialog === 'liste'}
        onClose={close}
        itemId={collection.id}
        title={collection.title}
      />
      <Dialog open={dialog === 'name'} onClose={close} title="Umbenennen">
        <form
          className="sammlung-form"
          onSubmit={(event) => {
            void rename(event);
          }}
        >
          <Field label="Name">
            <input
              value={name}
              maxLength={200}
              data-zuerst=""
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
          <div className="dialog-knoepfe">
            <Button kind="plain" onClick={close}>
              Abbrechen
            </Button>
            <Button type="submit" kind="primary" disabled={!name.trim()}>
              Speichern
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog
        open={dialog === 'titel'}
        onClose={close}
        title="Titel hinzufügen"
      >
        <Titelsuche
          label="Suchen"
          placeholder="Titel"
          exclude={films.map((film) => film.id)}
          onPick={(hit) => {
            void change({ add: [hit.id] }).then(() => {
              toast(`„${hit.name}“ hinzugefügt.`);
            });
          }}
        />
        <div className="dialog-knoepfe">
          <Button kind="primary" onClick={close}>
            Fertig
          </Button>
        </div>
      </Dialog>
      <Dialog
        open={dialog === 'loeschen'}
        onClose={close}
        title="Sammlung löschen?"
      >
        <p>
          „{collection.title}“ verschwindet. Die Filme selbst bleiben in deiner
          Mediathek.
        </p>
        <div className="dialog-knoepfe">
          <Button kind="plain" onClick={close} data-zuerst="">
            Behalten
          </Button>
          <Button
            kind="danger"
            onClick={() => {
              void remove();
            }}
          >
            Sammlung löschen
          </Button>
        </div>
      </Dialog>
    </Page>
  );
}
