import {
  FSK_STEPS,
  type FileResult,
  type MediaBulkPatch,
  type MediaFileRow,
  type RenamePlan,
} from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../lib/api.js';
import { plural } from '../../../lib/format.js';
import { Button } from '../../../ui/Button.js';
import { Dialog, Field } from '../../../ui/controls.js';
import { toast, toastError } from '../../../ui/toast.js';
import { Laden } from '../gemeinsam.js';

/** Meldet, was geklappt hat, und nennt die erste Ursache, falls nicht. */
export function report(results: FileResult[], done: string): void {
  const failed = results.filter((r) => !r.ok);
  const ok = results.length - failed.length;
  if (ok > 0) toast(`${plural(ok, 'Datei', 'Dateien')} ${done}.`);
  if (failed.length > 0)
    toast(
      `${plural(failed.length, 'Datei', 'Dateien')} nicht ${done}: ${failed[0]?.message ?? 'Grund unbekannt'}`,
      { kind: 'fehler' },
    );
}

const list = (text: string) =>
  text
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

const itemsOf = (rows: MediaFileRow[]) => [
  ...new Map(rows.map((r) => [r.itemId, r])).values(),
];

interface Props {
  rows: MediaFileRow[];
  onClose: () => void;
  onDone: () => void;
}

function Knoepfe({
  action,
  disabled,
  onClose,
  onRun,
}: {
  action: string;
  disabled?: boolean;
  onClose: () => void;
  onRun: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="dialog-knoepfe">
      <Button onClick={onClose} data-zuerst="">
        Abbrechen
      </Button>
      <Button
        kind="primary"
        disabled={busy || disabled}
        onClick={() => {
          setBusy(true);
          onRun()
            .catch(toastError)
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        {action}
      </Button>
    </div>
  );
}

export function Bearbeiten({ rows, onClose, onDone }: Props) {
  const [add, setAdd] = useState('');
  const [remove, setRemove] = useState('');
  const [rating, setRating] = useState('');
  const [studios, setStudios] = useState('');
  const [watched, setWatched] = useState('');
  const items = itemsOf(rows);

  const patch: MediaBulkPatch = {
    ...(list(add).length > 0 && { addGenres: list(add) }),
    ...(list(remove).length > 0 && { removeGenres: list(remove) }),
    ...(rating && { ratingLabel: rating }),
    ...(list(studios).length > 0 && { studios: list(studios) }),
    ...(watched && { watched: watched === 'ja' }),
  };
  const text = (
    label: string,
    value: string,
    set: (v: string) => void,
    hint?: string,
  ) => (
    <Field label={label} hint={hint}>
      <input
        value={value}
        onChange={(event) => {
          set(event.target.value);
        }}
      />
    </Field>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${plural(items.length, 'Titel', 'Titel')} bearbeiten`}
    >
      <div className="verwaltung-formular">
        <p className="verwaltung-leise">Leere Felder bleiben, wie sie sind.</p>
        {text('Genres hinzufügen', add, setAdd, 'Mit Komma trennen')}
        {text('Genres entfernen', remove, setRemove)}
        <Field label="Altersfreigabe">
          <select
            value={rating}
            onChange={(event) => {
              setRating(event.target.value);
            }}
          >
            <option value="">Nicht ändern</option>
            {FSK_STEPS.map((step) => (
              <option key={step}>{`FSK ${String(step)}`}</option>
            ))}
          </select>
        </Field>
        {text('Studios ersetzen durch', studios, setStudios)}
        <Field label="Gesehen">
          <select
            value={watched}
            onChange={(event) => {
              setWatched(event.target.value);
            }}
          >
            <option value="">Nicht ändern</option>
            <option value="ja">Als gesehen markieren</option>
            <option value="nein">Als ungesehen markieren</option>
          </select>
        </Field>
      </div>
      <Knoepfe
        action="Übernehmen"
        disabled={Object.keys(patch).length === 0}
        onClose={onClose}
        onRun={async () => {
          const { changed } = await api.post<{ changed: number }>(
            '/admin/media/bulk',
            { itemIds: items.map((r) => r.itemId), patch },
          );
          toast(`${plural(changed, 'Titel', 'Titel')} geändert.`);
          onDone();
        }}
      />
    </Dialog>
  );
}

export function Zusammenlegen({ rows, onClose, onDone }: Props) {
  const items = itemsOf(rows);
  const [into, setInto] = useState(items[0]?.itemId ?? '');
  return (
    <Dialog open onClose={onClose} title="Fassungen zusammenlegen">
      <div className="verwaltung-formular">
        <p className="verwaltung-leise">
          Alle Dateien werden Fassungen eines Titels. Welcher Titel bleibt?
        </p>
        <Field label="Behalten">
          <select
            value={into}
            onChange={(event) => {
              setInto(event.target.value);
            }}
          >
            {items.map((r) => (
              <option key={r.itemId} value={r.itemId}>
                {r.title} ({r.path.split(/[\\/]/).at(-1)})
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Knoepfe
        action="Zusammenlegen"
        onClose={onClose}
        onRun={async () => {
          await api.post('/admin/media/merge', {
            itemIds: items.map((r) => r.itemId),
            into,
          });
          toast('Fassungen zusammengelegt.');
          onDone();
        }}
      />
    </Dialog>
  );
}

export function Umbenennen({ rows, onClose, onDone }: Props) {
  const fileIds = rows.map((r) => r.fileId);
  const preview = useQuery({
    queryKey: ['admin', 'rename-preview', ...fileIds],
    queryFn: () =>
      api.post<RenamePlan[]>('/admin/media/rename/preview', { fileIds }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const plans =
    preview.data?.filter((p) => !p.problem && p.from !== p.to) ?? [];
  return (
    <Dialog open onClose={onClose} title="Umbenennen" width={860}>
      {!preview.data ? (
        <Laden error={preview.error} retry={preview.refetch} />
      ) : (
        <table className="medien-vorschau">
          <thead>
            <tr>
              <th>Von</th>
              <th>Nach</th>
            </tr>
          </thead>
          <tbody>
            {preview.data.map((p) => (
              <tr key={p.fileId} data-problem={p.problem ? '' : undefined}>
                <td data-titel="Von">{p.from}</td>
                <td data-titel="Nach">
                  {p.from === p.to && !p.problem ? 'Bleibt so' : p.to}
                  {p.problem && <strong>{p.problem}</strong>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Knoepfe
        action={`${plural(plans.length, 'Datei', 'Dateien')} umbenennen`}
        disabled={plans.length === 0}
        onClose={onClose}
        onRun={async () => {
          report(
            await api.post<FileResult[]>('/admin/media/rename', { plans }),
            'umbenannt',
          );
          onDone();
        }}
      />
    </Dialog>
  );
}
