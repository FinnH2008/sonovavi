import type { FileResult, MediaPage, TrashEntry } from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../lib/api.js';
import { bytes, date, plural } from '../../../lib/format.js';
import { adminKeys } from '../../../lib/queries.js';
import { Empty } from '../../../shell/Shell.js';
import { Button } from '../../../ui/Button.js';
import { toast, toastError } from '../../../ui/toast.js';
import { Bestaetigen, Laden } from '../gemeinsam.js';
import { report } from './Dialoge.js';

export default function Papierkorb({ roots }: { roots: MediaPage['roots'] }) {
  const client = useQueryClient();
  const trash = useQuery({
    queryKey: [...adminKeys.media, 'trash'],
    queryFn: () => api.get<TrashEntry[]>('/admin/media/trash'),
    staleTime: 0,
  });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!trash.data) return <Laden error={trash.error} retry={trash.refetch} />;
  if (trash.data.length === 0)
    return (
      <Empty icon="trash" title="Der Papierkorb ist leer">
        Gelöschte Dateien landen zuerst hier.
      </Empty>
    );

  const selected = trash.data.filter((e) => picked.has(e.id));
  const ids = selected.map((e) => e.id);
  const size = selected.reduce((sum, e) => sum + e.size, 0);
  const locked = selected.some((e) =>
    roots.some((r) => !r.writable && e.originalPath.startsWith(`${r.path}/`)),
  );
  const done = async () => {
    setPicked(new Set());
    await client.invalidateQueries({ queryKey: adminKeys.media });
  };

  return (
    <>
      <label className="medien-alle">
        <input
          type="checkbox"
          checked={selected.length === trash.data.length}
          onChange={(event) => {
            setPicked(
              new Set(event.target.checked ? trash.data.map((e) => e.id) : []),
            );
          }}
        />
        Alle wählen
      </label>
      <ul className="medien-liste">
        {trash.data.map((entry) => (
          <li key={entry.id}>
            <label>
              <input
                type="checkbox"
                checked={picked.has(entry.id)}
                onChange={() => {
                  const next = new Set(picked);
                  if (!next.delete(entry.id)) next.add(entry.id);
                  setPicked(next);
                }}
              />
              <span className="medien-name">
                <span>{entry.originalPath}</span>
                <small>
                  {bytes(entry.size)} · gelöscht am {date(entry.deletedAt)}
                </small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {selected.length > 0 && (
        <div className="medien-leiste" role="toolbar" aria-label="Auswahl">
          <strong>
            {plural(selected.length, 'Datei', 'Dateien')} · {bytes(size)}
          </strong>
          <Button
            icon="replay"
            disabled={locked || busy}
            onClick={() => {
              setBusy(true);
              api
                .post<FileResult[] | undefined>('/admin/media/trash/restore', {
                  ids,
                })
                .then(async (results) => {
                  if (results) report(results, 'wiederhergestellt');
                  await done();
                })
                .catch(toastError)
                .finally(() => {
                  setBusy(false);
                });
            }}
          >
            Wiederherstellen
          </Button>
          <Button
            kind="danger"
            icon="trash"
            disabled={locked || busy}
            onClick={() => {
              setConfirm(true);
            }}
          >
            Endgültig löschen
          </Button>
        </div>
      )}
      <Bestaetigen
        open={confirm}
        title="Endgültig löschen?"
        action="Unwiderruflich löschen"
        onClose={() => {
          setConfirm(false);
        }}
        onConfirm={async () => {
          await api.delete<unknown>('/admin/media/trash', { ids });
          toast('Endgültig gelöscht.');
          await done();
        }}
      >
        {plural(selected.length, 'Datei', 'Dateien')} mit {bytes(size)} werden
        von der Platte gelöscht. Das lässt sich nicht zurücknehmen.
      </Bestaetigen>
    </>
  );
}
