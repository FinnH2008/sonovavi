import type { ApiDownloads } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { bytes } from '../lib/format.js';
import { useUser } from '../lib/session.js';
import { Button } from './Button.js';
import { Dialog } from './controls.js';
import { Icon } from './Icon.js';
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

function Choices({ itemId }: { itemId: string }) {
  const { data, error } = useQuery({
    queryKey: ['downloads', itemId],
    queryFn: () => api.get<ApiDownloads>(`/items/${itemId}/downloads`),
  });
  if (error) return <p>{error.message}</p>;
  if (!data) return <p>Wird geladen …</p>;
  if (data.entries.length === 0) return <p>Hier gibt es keine Datei.</p>;
  const several = data.entries.length > 1;
  return (
    <div className="laden">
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
              <li key={file.id}>
                <a href={file.url} download>
                  <Icon name="download" size={16} />
                  <span>{file.label}</span>
                  <small>{bytes(file.size)}</small>
                </a>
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
