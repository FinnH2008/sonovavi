import type { PlaylistSummary } from '@sonovavi/core/browser';
import { useState, type SyntheticEvent } from 'react';
import { api } from '../lib/api.js';
import { plural } from '../lib/format.js';
import { usePlaylists, useRefreshPlaylists } from '../lib/playlists.js';
import { navigate } from '../lib/router.js';
import { Button } from './Button.js';
import { Dialog, Field } from './controls.js';
import { Icon } from './Icon.js';
import { toast, toastError } from './toast.js';
import './addtolist.css';

/** Titel, Serie, Staffel oder Sammlung auf eine Wiedergabeliste setzen. */
export function AddToList({
  open,
  onClose,
  itemId,
  title,
}: {
  open: boolean;
  onClose: () => void;
  itemId: string;
  title: string;
}) {
  const lists = usePlaylists(open);
  const refresh = useRefreshPlaylists();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const done = async (id: string, list: string) => {
    await refresh();
    onClose();
    toast(`„${title}“ steht jetzt auf „${list}“.`, {
      action: {
        label: 'Ansehen',
        run: () => {
          navigate(`/listen/${id}`);
        },
      },
    });
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  const add = (list: PlaylistSummary) =>
    run(async () => {
      await api.post(`/playlists/${list.id}/entries`, { itemIds: [itemId] });
      await done(list.id, list.name);
    });
  const create = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    void run(async () => {
      const list = await api.post<PlaylistSummary>('/playlists', {
        name: name.trim(),
        itemIds: [itemId],
      });
      setName('');
      await done(list.id, list.name);
    });
  };

  return (
    <Dialog open={open} onClose={onClose} title="Zu Liste hinzufügen">
      {lists.error && <p role="alert">{lists.error.message}</p>}
      {lists.data && lists.data.length > 0 && (
        <ul className="listen-wahl">
          {lists.data.map((list) => (
            <li key={list.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void add(list);
                }}
              >
                <Icon name="list" size={20} />
                <strong>{list.name}</strong>
                <span>{plural(list.count, 'Titel', 'Titel')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="listen-neu" onSubmit={create}>
        <Field label="Neue Liste">
          <input
            value={name}
            maxLength={200}
            placeholder="Name der Liste"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
        <Button type="submit" icon="plus" disabled={busy || !name.trim()}>
          Anlegen
        </Button>
      </form>
      <div className="dialog-knoepfe">
        <Button kind="plain" onClick={onClose}>
          Abbrechen
        </Button>
      </div>
    </Dialog>
  );
}
