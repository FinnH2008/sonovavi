import type { CardItem, PlaylistSummary } from '@sonovavi/core/browser';
import { useState, type SyntheticEvent } from 'react';
import { api, sized } from '../lib/api.js';
import { duration, plural } from '../lib/format.js';
import { usePlaylists, useRefreshPlaylists } from '../lib/playlists.js';
import { Link, navigate } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button } from '../ui/Button.js';
import { Dialog, Field } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { toastError } from '../ui/toast.js';
import './sammlungen.css';

export default function Listen() {
  const { data, error, refetch } = usePlaylists();
  const [creating, setCreating] = useState(false);
  useQuietStage();
  const close = () => {
    setCreating(false);
  };
  const create = (
    <Button
      icon="plus"
      kind={data?.length === 0 ? 'primary' : 'quiet'}
      onClick={() => {
        setCreating(true);
      }}
    >
      Neue Liste
    </Button>
  );

  return (
    <Page
      title="Listen"
      lead={data ? plural(data.length, 'Liste', 'Listen') : '\u00a0'}
      actions={data && data.length > 0 && create}
    >
      {error ? (
        <Empty
          icon="refresh"
          title="Die Listen laden nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                void refetch();
              }}
            >
              Noch einmal versuchen
            </Button>
          }
        >
          {error.message}
        </Empty>
      ) : (
        data?.length === 0 && (
          <Empty icon="list" title="Noch keine Liste" action={create}>
            Stell dir Filme und Folgen in eigener Reihenfolge zusammen. Auf
            jeder Titelseite findest du dafür „Zu Liste hinzufügen“.
          </Empty>
        )
      )}
      {data && data.length > 0 && (
        <section className="stapel-gruppe">
          <ul className="stapel-raster">
            {data.map((list, index) => (
              <li
                key={list.id}
                className="taucht-auf"
                style={{ '--i': index % 12 }}
              >
                <Stack list={list} first={index === 0} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <NewList open={creating} onClose={close} />
    </Page>
  );
}

function Stack({ list, first }: { list: PlaylistSummary; first: boolean }) {
  return (
    <Link
      to={`/listen/${list.id}`}
      className="stapel"
      data-zuerst={first ? '' : undefined}
    >
      <span className="stapel-bilder" aria-hidden="true">
        {[2, 1, 0].map((place) => (
          <Sheet key={place} place={place} item={list.covers[place]} />
        ))}
      </span>
      <strong>{list.name}</strong>
      <span>
        {[plural(list.count, 'Titel', 'Titel'), duration(list.runtimeMs)]
          .filter(Boolean)
          .join(', ')}
      </span>
    </Link>
  );
}

function Sheet({ place, item }: { place: number; item: CardItem | undefined }) {
  const image = item?.images.poster;
  return (
    <span
      className="stapel-blatt"
      data-platz={place}
      style={{
        background: `linear-gradient(160deg, ${item?.colors[1] ?? '#2a2530'}, ${item?.colors[0] ?? '#141217'})`,
      }}
    >
      {image && <img src={sized(image.url, 220)} alt="" loading="lazy" />}
    </span>
  );
}

function NewList({ open, onClose }: { open: boolean; onClose: () => void }) {
  const refresh = useRefreshPlaylists();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const { id } = await api.post<PlaylistSummary>('/playlists', {
        name: name.trim(),
      });
      await refresh();
      setName('');
      onClose();
      navigate(`/listen/${id}`);
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Neue Liste">
      <form
        className="sammlung-form"
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <Field label="Name">
          <input
            value={name}
            maxLength={200}
            data-zuerst=""
            placeholder="Etwa „Sonntagabend“"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
        <p>
          <Icon name="list" size={16} /> Titel kommen über ihre Titelseite dazu.
        </p>
        <div className="dialog-knoepfe">
          <Button kind="plain" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" kind="primary" disabled={busy || !name.trim()}>
            Liste anlegen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
