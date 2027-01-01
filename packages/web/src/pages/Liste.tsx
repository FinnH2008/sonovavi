import type { CardItem, PlaylistDetail } from '@sonovavi/core/browser';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { api, sized } from '../lib/api.js';
import { duration, episodeLabel, plural, progress } from '../lib/format.js';
import {
  playlistKeys,
  usePlaylist,
  useRefreshPlaylists,
} from '../lib/playlists.js';
import { startQueue } from '../lib/queue.js';
import { goBack, Link, navigate } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button } from '../ui/Button.js';
import { hrefOf } from '../ui/Card.js';
import { Dialog, Field } from '../ui/controls.js';
import { PlayAll } from '../ui/PlayAll.js';
import { toast, toastError } from '../ui/toast.js';
import './sammlungen.css';
import './liste.css';

type Entry = PlaylistDetail['entries'][number];

export default function Liste({ id }: { id: string }) {
  const { data, error } = usePlaylist(id);
  useQuietStage();
  if (error)
    return (
      <div className="seite">
        <Empty
          icon="list"
          title="Diese Liste gibt es nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                goBack('/listen');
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
  if (!data) return <div className="seite-laedt" />;
  return <Loaded key={data.id} list={data} />;
}

function moved(entries: Entry[], from: number, to: number): Entry[] {
  const result = [...entries];
  const [entry] = result.splice(from, 1);
  if (entry) result.splice(to, 0, entry);
  return result;
}

function Loaded({ list }: { list: PlaylistDetail }) {
  const client = useQueryClient();
  const refresh = useRefreshPlaylists();
  const key = playlistKeys.one(list.id);
  const [dialog, setDialog] = useState<'name' | 'loeschen'>();
  const [name, setName] = useState(list.name);
  const [dragged, setDragged] = useState<string>();
  const [over, setOver] = useState<string>();
  const { entries } = list;
  const items = entries.map((entry) => entry.item);
  const close = () => {
    setDialog(undefined);
  };

  /* Sofort umstellen, dann speichern; der `scope` hält die Reihenfolge der Anfragen ein. */
  const order = useMutation({
    scope: { id: `liste-${list.id}` },
    mutationFn: (ids: string[]) =>
      api.patch<PlaylistDetail>(`/playlists/${list.id}`, { order: ids }),
    onError: toastError,
    onSettled: () => refresh(),
  });
  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= entries.length || from === to) return;
    const next = moved(entries, from, to);
    void client.cancelQueries({ queryKey: key });
    client.setQueryData<PlaylistDetail>(key, { ...list, entries: next });
    order.mutate(next.map((entry) => entry.entryId));
  };

  // Beim Umstellen wandert die Zeile; der Fokus soll auf ihrem Knopf bleiben.
  const rows = useRef<HTMLOListElement>(null);
  const keep = useRef<{ entryId: string; way: 'hoch' | 'runter' }>(undefined);
  useLayoutEffect(() => {
    const wanted = keep.current;
    if (!wanted) return;
    keep.current = undefined;
    const row = rows.current?.querySelector(
      `[data-eintrag="${CSS.escape(wanted.entryId)}"]`,
    );
    const button =
      row?.querySelector<HTMLButtonElement>(
        `[data-weg="${wanted.way}"]:not(:disabled)`,
      ) ?? row?.querySelector<HTMLButtonElement>('[data-weg]:not(:disabled)');
    button?.focus();
  }, [list]);
  const step = (index: number, entryId: string, way: 'hoch' | 'runter') => {
    keep.current = { entryId, way };
    move(index, way === 'hoch' ? index - 1 : index + 1);
  };

  const remove = async (entry: Entry) => {
    try {
      const next = await api.delete<PlaylistDetail>(
        `/playlists/${list.id}/entries/${entry.entryId}`,
      );
      client.setQueryData(key, next);
      await refresh();
    } catch (error) {
      toastError(error);
    }
  };
  const rename = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      await api.patch(`/playlists/${list.id}`, { name: name.trim() });
      await refresh();
      close();
    } catch (error) {
      toastError(error);
    }
  };
  const destroy = async () => {
    try {
      await api.delete(`/playlists/${list.id}`);
      toast('Liste gelöscht. Die Titel bleiben.');
      navigate('/listen', { replace: true });
      client.removeQueries({ queryKey: key });
      await client.invalidateQueries({
        queryKey: playlistKeys.all,
        exact: true,
      });
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <Page
      title={list.name}
      lead={
        [plural(entries.length, 'Titel', 'Titel'), duration(list.runtimeMs)]
          .filter(Boolean)
          .join(', ') || '\u00a0'
      }
      actions={
        <>
          <Button
            icon="edit"
            onClick={() => {
              setName(list.name);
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
      }
    >
      {entries.length === 0 ? (
        <Empty icon="list" title="Noch nichts drin">
          Öffne einen Film, eine Serie oder eine Sammlung und wähle „Zu Liste
          hinzufügen“.
        </Empty>
      ) : (
        <>
          <div className="liste-start">
            <PlayAll
              name={list.name}
              size="large"
              primary
              load={() => Promise.resolve(items)}
            />
          </div>
          <ol className="liste" ref={rows}>
            {entries.map((entry, index) => (
              <li
                key={entry.entryId}
                data-eintrag={entry.entryId}
                data-gezogen={dragged === entry.entryId ? '' : undefined}
                data-ziel={over === entry.entryId ? '' : undefined}
                draggable
                onDragStart={(event) => {
                  // Firefox beginnt das Ziehen nur mit Daten.
                  event.dataTransfer.setData('text/plain', entry.entryId);
                  event.dataTransfer.effectAllowed = 'move';
                  setDragged(entry.entryId);
                }}
                onDragOver={(event) => {
                  if (!dragged) return;
                  event.preventDefault();
                  setOver(entry.entryId);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  move(
                    entries.findIndex((other) => other.entryId === dragged),
                    index,
                  );
                }}
                onDragEnd={() => {
                  setDragged(undefined);
                  setOver(undefined);
                }}
              >
                <span className="liste-nummer breitwand">{index + 1}</span>
                <Row item={entry.item} />
                <span className="liste-knoepfe">
                  <Button
                    kind="plain"
                    icon="play"
                    aria-label={`Ab ${entry.item.title} abspielen`}
                    title="Ab hier abspielen"
                    onClick={() => {
                      startQueue(list.name, items, { from: index });
                    }}
                  />
                  <Button
                    kind="plain"
                    icon="up"
                    data-weg="hoch"
                    disabled={index === 0}
                    aria-label={`${entry.item.title} nach oben`}
                    onClick={() => {
                      step(index, entry.entryId, 'hoch');
                    }}
                  />
                  <Button
                    kind="plain"
                    icon="down"
                    data-weg="runter"
                    disabled={index === entries.length - 1}
                    aria-label={`${entry.item.title} nach unten`}
                    onClick={() => {
                      step(index, entry.entryId, 'runter');
                    }}
                  />
                  <Button
                    kind="plain"
                    icon="close"
                    aria-label={`${entry.item.title} von der Liste nehmen`}
                    onClick={() => {
                      void remove(entry);
                    }}
                  />
                </span>
              </li>
            ))}
          </ol>
        </>
      )}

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
        open={dialog === 'loeschen'}
        onClose={close}
        title="Liste löschen?"
      >
        <p>„{list.name}“ verschwindet. Die Titel selbst bleiben.</p>
        <div className="dialog-knoepfe">
          <Button kind="plain" onClick={close} data-zuerst="">
            Behalten
          </Button>
          <Button
            kind="danger"
            onClick={() => {
              void destroy();
            }}
          >
            Liste löschen
          </Button>
        </div>
      </Dialog>
    </Page>
  );
}

function Row({ item }: { item: CardItem }) {
  const image = item.images.poster ?? item.images.thumb;
  const seen = progress(item);
  const detail =
    item.type === 'episode'
      ? [item.seriesTitle, episodeLabel(item)]
      : [item.year];
  return (
    <Link to={hrefOf(item)} className="liste-titel" draggable={false}>
      <span className="liste-bild" style={{ background: item.colors[0] }}>
        {image && (
          <img
            src={sized(image.url, 120)}
            alt=""
            loading="lazy"
            draggable={false}
          />
        )}
      </span>
      <span className="liste-text">
        <strong>{item.title}</strong>
        <span>
          {[
            ...detail,
            duration(item.runtimeMs),
            item.played
              ? 'gesehen'
              : seen > 0
                ? `${String(Math.round(seen * 100))} %`
                : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
    </Link>
  );
}
