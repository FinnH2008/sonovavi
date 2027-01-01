import type {
  ApiBackup,
  ApiBackups,
  ApiErrorBody,
  BackupKind,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api.js';
import { bytes, clock, date } from '../../lib/format.js';
import { Link } from '../../lib/router.js';
import { Button } from '../../ui/Button.js';
import { toast, toastError } from '../../ui/toast.js';
import { adminKeys, Bestaetigen, Laden } from './gemeinsam.js';

const KIND: Record<BackupKind, string> = {
  auto: 'automatisch',
  manual: 'von Hand',
  upload: 'hochgeladen',
  safety: 'Stand vor einem Zurückspielen',
};

const when = (at: number) => `${date(at)} um ${clock(at)}`;

async function send(file: File): Promise<ApiBackups> {
  const response = await fetch('/api/admin/backups/upload', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as
      ApiErrorBody | undefined;
    throw new ApiError(
      response.status,
      body?.error.code ?? 'unknown',
      body?.error.message ?? 'Hochladen fehlgeschlagen.',
    );
  }
  return (await response.json()) as ApiBackups;
}

export default function Sicherung() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: adminKeys.backups,
    queryFn: () => api.get<ApiBackups>('/admin/backups'),
    staleTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{
    backup: ApiBackup;
    action: 'restore' | 'delete';
  }>();
  const picker = useRef<HTMLInputElement>(null);

  const apply = (next: ApiBackups) => {
    client.setQueryData(adminKeys.backups, next);
  };
  const act = async (work: () => Promise<ApiBackups>, done: string) => {
    setBusy(true);
    try {
      apply(await work());
      toast(done);
    } catch (failure) {
      toastError(failure);
    } finally {
      setBusy(false);
    }
  };
  const path = (backup: ApiBackup) =>
    `/admin/backups/${encodeURIComponent(backup.name)}`;

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Sicherung</h2>
        <div>
          <Button
            disabled={busy}
            onClick={() => {
              picker.current?.click();
            }}
          >
            Hochladen
          </Button>
          <Button
            kind="primary"
            disabled={busy}
            onClick={() => {
              void act(
                () => api.post<ApiBackups>('/admin/backups'),
                'Sicherung angelegt.',
              );
            }}
          >
            Jetzt sichern
          </Button>
          <input
            ref={picker}
            type="file"
            accept=".db"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              if (data && file.size > data.uploadLimit) {
                toastError(new Error('Die Datei ist zu groß.'));
                return;
              }
              void act(() => send(file), 'Sicherung hochgeladen.');
            }}
          />
        </div>
      </header>
      <p className="verwaltung-leise verwaltung-vorwort">
        Gesichert wird die Datenbank mit Konten, Sehständen und Einstellungen,
        nicht Bilder und Videos. Die Dateien enthalten Passwort-Hashes und
        Schlüssel, bewahre sie entsprechend auf. Wann automatisch gesichert
        wird, steht unter <Link to="/verwaltung/aufgaben">Aufgaben</Link>.
      </p>
      {!data ? (
        <Laden error={error} retry={refetch} />
      ) : (
        <>
          {data.pending && (
            <div className="verwaltung-warnung" role="status">
              <p>
                {data.pending.name} ist vorgemerkt und wird beim nächsten Start
                eingespielt. Starte den Server jetzt neu. Der Stand davor wird
                selbst gesichert; Änderungen bis zum Neustart stecken nur dort.
              </p>
              <Button
                size="small"
                disabled={busy}
                onClick={() => {
                  void act(
                    () => api.delete<ApiBackups>('/admin/restore'),
                    'Vormerkung zurückgenommen.',
                  );
                }}
              >
                Doch nicht
              </Button>
            </div>
          )}
          {data.backups.length === 0 ? (
            <p className="verwaltung-leise">Noch keine Sicherung.</p>
          ) : (
            <ul>
              {data.backups.map((backup) => (
                <li className="verwaltung-zeile" key={backup.name}>
                  <div className="verwaltung-zeile-text">
                    <h3>
                      {when(backup.createdAt)}
                      <small>{KIND[backup.kind]}</small>
                    </h3>
                    <p className="verwaltung-pfad">
                      {backup.name} · {bytes(backup.size)}
                    </p>
                  </div>
                  <div className="verwaltung-zeile-knoepfe">
                    <a
                      className="verwaltung-laden"
                      href={`/api${path(backup)}`}
                      download
                    >
                      Herunterladen
                    </a>
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => {
                        setConfirm({ backup, action: 'restore' });
                      }}
                    >
                      Zurückspielen
                    </Button>
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => {
                        setConfirm({ backup, action: 'delete' });
                      }}
                    >
                      Löschen
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <Bestaetigen
        open={confirm !== undefined}
        title={
          confirm?.action === 'delete'
            ? 'Sicherung löschen?'
            : 'Sicherung zurückspielen?'
        }
        action={confirm?.action === 'delete' ? 'Löschen' : 'Vormerken'}
        onClose={() => {
          setConfirm(undefined);
        }}
        onConfirm={async () => {
          if (!confirm) return;
          const { backup, action } = confirm;
          apply(
            action === 'delete'
              ? await api.delete<ApiBackups>(path(backup))
              : await api.post<ApiBackups>(`${path(backup)}/restore`),
          );
        }}
      >
        {confirm?.action === 'delete'
          ? `${confirm.backup.name} wird endgültig gelöscht.`
          : `Beim nächsten Start ersetzt der Stand vom ${confirm ? when(confirm.backup.createdAt) : ''} alles seither: Konten, Sehstände, Einstellungen. Vielleicht musst du dich neu anmelden.`}
      </Bestaetigen>
    </>
  );
}
