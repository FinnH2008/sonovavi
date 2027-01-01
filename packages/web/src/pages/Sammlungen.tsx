import type { CardItem, Page as Results } from '@sonovavi/core/browser';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { api, sized } from '../lib/api.js';
import { plural } from '../lib/format.js';
import { useItems } from '../lib/queries.js';
import { Link, navigate } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button } from '../ui/Button.js';
import { Dialog, Field } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { toastError } from '../ui/toast.js';
import { Titelsuche, type Treffer } from './Titelsuche.js';
import './sammlungen.css';

export default function Sammlungen() {
  const user = useUser();
  const list = useItems({ type: 'collection', limit: 500 });
  const [creating, setCreating] = useState(false);
  useQuietStage();
  const collections = list.data?.pages.flatMap((page) => page.items) ?? [];
  const contents = useQueries({
    queries: collections.map((entry) => ({
      queryKey: ['items', 'stapel', entry.id],
      queryFn: () =>
        api.get<Results<CardItem>>('/items', {
          collection: entry.id,
          sort: 'released',
          limit: 3,
        }),
    })),
  });
  const stacks = collections.map((entry, index) => ({
    entry,
    films: contents[index]?.data?.items ?? [],
  }));
  const groups = [
    {
      title: 'Filmreihen',
      stacks: stacks.filter(({ entry }) => entry.matchState !== 'manual'),
    },
    {
      title: 'Eigene Sammlungen',
      stacks: stacks.filter(
        ({ entry }) => entry.matchState === 'manual' && !entry.smart,
      ),
    },
    {
      title: 'Schlaue Sammlungen',
      stacks: stacks.filter(({ entry }) => entry.smart),
    },
  ].filter((group) => group.stacks.length > 0);
  const create = user.isAdmin && (
    <Button
      icon="plus"
      kind={collections.length === 0 ? 'primary' : 'quiet'}
      onClick={() => {
        setCreating(true);
      }}
    >
      Neue Sammlung
    </Button>
  );

  return (
    <Page
      title="Sammlungen"
      lead={
        list.data
          ? plural(collections.length, 'Sammlung', 'Sammlungen')
          : '\u00a0'
      }
      actions={collections.length > 0 && create}
    >
      {list.error ? (
        <Empty
          icon="refresh"
          title="Die Sammlungen laden nicht"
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
      ) : (
        list.data &&
        collections.length === 0 && (
          <Empty icon="strips" title="Noch keine Sammlung" action={create}>
            Filmreihen entstehen beim Einlesen von selbst, wenn die Angaben aus
            dem Netz sie kennen. Eigene kannst du jederzeit zusammenstellen.
          </Empty>
        )
      )}
      {groups.map((group) => (
        <section key={group.title} className="stapel-gruppe">
          {groups.length > 1 && <h2>{group.title}</h2>}
          <ul className="stapel-raster">
            {group.stacks.map(({ entry, films }, index) => (
              <li
                key={entry.id}
                className="taucht-auf"
                style={{ '--i': index % 12 }}
              >
                <Link
                  to={`/reihe/${entry.id}`}
                  className="stapel"
                  data-zuerst={index === 0 ? '' : undefined}
                >
                  <span className="stapel-bilder" aria-hidden="true">
                    {[2, 1, 0].map((place) => (
                      <Poster
                        key={place}
                        place={place}
                        film={films[place]}
                        fallback={entry}
                      />
                    ))}
                  </span>
                  <strong>{entry.title}</strong>
                  <span>{plural(entry.childCount ?? 0, 'Titel', 'Titel')}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <NewCollection
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
      />
    </Page>
  );
}

function Poster({
  place,
  film,
  fallback,
}: {
  place: number;
  film: CardItem | undefined;
  fallback: CardItem;
}) {
  const source = film ?? fallback;
  const image = source.images.poster;
  return (
    <span
      className="stapel-blatt"
      data-platz={place}
      style={{
        background: `linear-gradient(160deg, ${source.colors[1] ?? '#2a2530'}, ${source.colors[0] ?? '#141217'})`,
      }}
    >
      {image && <img src={sized(image.url, 220)} alt="" loading="lazy" />}
    </span>
  );
}

function NewCollection({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState<Treffer[]>([]);
  const [busy, setBusy] = useState(false);
  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      const { id } = await api.post<{ id: string }>('/collections', {
        title: title.trim(),
        itemIds: chosen.map((hit) => hit.id),
      });
      await client.invalidateQueries({ queryKey: ['items'] });
      setTitle('');
      setChosen([]);
      onClose();
      navigate(`/reihe/${id}`);
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Neue Sammlung">
      <form
        className="sammlung-form"
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <Field label="Name">
          <input
            value={title}
            maxLength={200}
            data-zuerst=""
            placeholder="Etwa „Für Regentage“"
            onChange={(event) => {
              setTitle(event.target.value);
            }}
          />
        </Field>
        <Titelsuche
          label="Titel hinzufügen"
          placeholder="Nach Titel suchen"
          exclude={chosen.map((hit) => hit.id)}
          onPick={(hit) => {
            setChosen((now) => [...now, hit]);
          }}
        />
        {chosen.length > 0 && (
          <ul className="sammlung-wahl">
            {chosen.map((hit) => (
              <li key={hit.id}>
                <Button
                  size="small"
                  aria-label={`${hit.name} entfernen`}
                  onClick={() => {
                    setChosen((now) => now.filter((o) => o.id !== hit.id));
                  }}
                >
                  {hit.name}
                  <Icon name="close" size={14} />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="dialog-knoepfe">
          <Button kind="plain" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" kind="primary" disabled={busy || !title.trim()}>
            Sammlung anlegen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
