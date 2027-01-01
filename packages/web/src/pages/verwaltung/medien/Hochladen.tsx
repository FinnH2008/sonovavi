import type { ApiLibrary, MediaPage } from '@sonovavi/core/browser';
import { useRef, useState } from 'react';
import { bytes } from '../../../lib/format.js';
import { Button } from '../../../ui/Button.js';
import { Field } from '../../../ui/controls.js';
import { addUploads, removeUpload, useUploads } from './uploads.js';

const STATE = {
  wartet: 'Wartet',
  laeuft: 'Lädt hoch',
  fertig: 'Fertig',
  fehler: 'Fehler',
} as const;

export default function Hochladen({
  roots,
  libraries,
}: {
  roots: MediaPage['roots'];
  libraries: ApiLibrary[];
}) {
  const uploads = useUploads();
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState('');
  const [folder, setFolder] = useState('');
  const [over, setOver] = useState(false);
  const writable = roots.filter((r) => r.writable);
  const root = writable.find((r) => r.path === chosen) ?? writable[0];
  const name = (id: string) => libraries.find((l) => l.id === id)?.name ?? id;

  const take = (files: FileList | null) => {
    if (root && files?.length)
      addUploads(Array.from(files), {
        library: root.libraryId,
        root: root.path,
        folder,
      });
  };

  return (
    <div
      className="medien-hochladen"
      data-ueber={over ? '' : undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        // Auch ohne Ziel abfangen, sonst öffnet der Browser die Datei.
        event.preventDefault();
        setOver(Boolean(root));
      }}
      onDragLeave={() => {
        setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        take(event.dataTransfer.files);
      }}
    >
      {root && (
        <div className="medien-ziel">
          <Field label="Hochladen nach">
            <select
              value={root.path}
              onChange={(event) => {
                setChosen(event.target.value);
              }}
            >
              {writable.map((r) => (
                <option key={`${r.libraryId}:${r.path}`} value={r.path}>
                  {name(r.libraryId)}: {r.path}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Unterordner (freiwillig)">
            <input
              value={folder}
              onChange={(event) => {
                setFolder(event.target.value);
              }}
            />
          </Field>
          <Button
            icon="up"
            onClick={() => {
              input.current?.click();
            }}
          >
            Dateien wählen
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              take(event.target.files);
              event.target.value = '';
            }}
          />
          <p>Du kannst Dateien auch hierher ziehen.</p>
        </div>
      )}
      {uploads.length > 0 && (
        <ul aria-label="Uploads">
          {uploads.map((u) => (
            <li key={u.id}>
              <div>
                <span>{u.name}</span>
                <progress
                  value={u.loaded}
                  max={u.size || 1}
                  aria-label={`Fortschritt ${u.name}`}
                />
                <small data-fehler={u.state === 'fehler' ? '' : undefined}>
                  {u.message ??
                    `${STATE[u.state]} · ${bytes(u.loaded)} von ${bytes(u.size)}`}
                </small>
              </div>
              <Button
                kind="plain"
                icon="close"
                aria-label={
                  u.state === 'fertig' || u.state === 'fehler'
                    ? `${u.name} ausblenden`
                    : `${u.name} abbrechen`
                }
                onClick={() => {
                  removeUpload(u.id);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
