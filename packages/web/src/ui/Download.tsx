import type { ApiDownloads } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { bytes } from '../lib/format.js';
import {
  cancelOffline,
  offlineKey,
  offlineLibrary,
  offlineSupported,
  saveOffline,
  useOffline,
} from '../lib/offline.js';
import { Link } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Button } from './Button.js';
import { Dialog } from './controls.js';
import { Icon } from './Icon.js';
import { toast, toastError } from './toast.js';
import './download.css';

/**
 * Knopf samt Auswahl. Gewöhnliche Links: Der Browser lädt selbst, setzt
 * Abgebrochenes fort und braucht dafür kein HTTPS.
 */
export function Download({
  itemId,
  title,
  label,
  size = 'large',
}: {
  itemId: string;
  title: string;
  label: string;
  size?: 'small' | 'large';
}) {
  const user = useUser();
  const [open, setOpen] = useState(false);
  if (!user.canDownload) return null;
  return (
    <>
      <Button
        size={size}
        icon="download"
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title={`${title} herunterladen`}
      >
        <Choices itemId={itemId} />
        <div className="dialog-knoepfe">
          <Button
            onClick={() => {
              setOpen(false);
            }}
          >
            Schließen
          </Button>
        </div>
      </Dialog>
    </>
  );
}

type Offered = ApiDownloads['entries'][number]['files'][number];

function Choices({ itemId }: { itemId: string }) {
  const user = useUser();
  const { library, loading } = useOffline();
  const { data, error } = useQuery({
    queryKey: ['downloads', itemId],
    queryFn: () => api.get<ApiDownloads>(`/items/${itemId}/downloads`),
  });
  if (error) return <p>{error.message}</p>;
  if (!data) return <p>Wird geladen …</p>;
  if (data.entries.length === 0) return <p>Hier gibt es keine Datei.</p>;
  const several = data.entries.length > 1;
  const supported = offlineSupported();

  const save = async (title: string, file: Offered) => {
    try {
      await saveOffline(user.id, title, file);
      const saved = offlineLibrary()?.entries.some(
        (entry) => entry.key === offlineKey(file),
      );
      if (saved) toast(`${title} ist gespeichert.`);
    } catch (cause) {
      toastError(cause);
    }
  };
  const offline = (title: string, file: Offered) => {
    if (!data.offline || !supported || !file.playable) return null;
    const key = offlineKey(file);
    const done = loading[key];
    if (done !== undefined) {
      return (
        <button
          type="button"
          onClick={() => {
            cancelOffline(key);
          }}
        >
          <Icon name="close" size={16} />
          <span>Wird gespeichert, {Math.round(done * 100)} %. Abbrechen</span>
        </button>
      );
    }
    if (library?.entries.some((entry) => entry.key === key)) {
      return (
        <Link to="/offline">
          <Icon name="check" size={16} />
          <span>Offline gespeichert. Ansehen</span>
        </Link>
      );
    }
    return (
      <button
        type="button"
        onClick={() => {
          void save(title, file);
        }}
      >
        <Icon name="download" size={16} />
        <span>Offline speichern: {file.label}</span>
      </button>
    );
  };
  return (
    <div className="laden">
      {data.offline && !supported && (
        <p>Offline speichern geht nur über https.</p>
      )}
      {data.entries.map((entry) => (
        <section key={entry.id}>
          {several && (
            <h3>
              {entry.number !== undefined && `${String(entry.number)}. `}
              {entry.title}
            </h3>
          )}
          <ul>
            {entry.files.map((file) => (
              <li key={offlineKey(file)}>
                <a href={file.url} download>
                  <Icon name="download" size={16} />
                  <span>{file.label}</span>
                  <small>{bytes(file.size)}</small>
                </a>
                {offline(entry.title, file)}
                {file.subtitles.map((subtitle) => (
                  <a key={subtitle.url} href={subtitle.url} download>
                    <Icon name="download" size={16} />
                    <span>Untertitel: {subtitle.label}</span>
                  </a>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
