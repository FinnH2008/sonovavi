import type {
  ApiLiveSetup,
  ApiLiveSource,
  LiveSourceKind,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
import { Button } from '../../ui/Button.js';
import { Choice, Dialog, Field } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { ago, Bestaetigen, Laden } from './gemeinsam.js';

const KINDS = [
  { value: 'm3u', label: 'M3U-Liste' },
  { value: 'hdhomerun', label: 'HDHomeRun' },
] as const;

export default function LiveTv() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: ['admin', 'livetv'],
    queryFn: () => api.get<ApiLiveSetup>('/admin/livetv'),
    staleTime: 0,
  });
  const [editing, setEditing] = useState<ApiLiveSource | 'neu'>();
  const [removing, setRemoving] = useState<ApiLiveSource>();
  const [busy, setBusy] = useState<string>();

  const changed = async () => {
    await client.invalidateQueries({ queryKey: ['admin', 'livetv'] });
    await client.invalidateQueries({ queryKey: ['livetv'] });
    // Der Reiter „Live-TV“ erscheint erst mit Sendern.
    await client.invalidateQueries({ queryKey: keys.state });
  };

  const refresh = async (id: string) => {
    setBusy(id);
    try {
      await api.post(`/admin/livetv/sources/${id}/refresh`);
    } catch (cause) {
      toastError(cause);
    }
    setBusy(undefined);
    await changed();
  };

  return (
    <>
      <div className="verwaltung-titel">
        <h2>Live-TV</h2>
        <Button
          icon="plus"
          kind="primary"
          onClick={() => {
            setEditing('neu');
          }}
        >
          Quelle hinzufügen
        </Button>
      </div>
      <p className="verwaltung-leise verwaltung-vorwort">
        Sender kommen aus einer M3U-Liste oder von einem HDHomeRun im Netz, das
        Programm aus einer XMLTV-Datei. Konten mit Altersgrenze oder Sperren
        sehen Live-TV erst, wenn du es beim Konto erlaubst.
      </p>
      {!data ? (
        <Laden error={error} retry={refetch} />
      ) : (
        <>
          {data.sources.map((source) => (
            <div className="verwaltung-zeile" key={source.id}>
              <div className="verwaltung-zeile-text">
                <h3>
                  {source.name}
                  <small>
                    {source.channels} Sender, {source.tuners} gleichzeitig
                  </small>
                </h3>
                <p className="verwaltung-pfad">{source.url}</p>
                {source.refreshedAt && (
                  <p>Abgerufen {ago(source.refreshedAt)}</p>
                )}
              </div>
              <div className="verwaltung-zeile-knoepfe">
                <Button
                  icon="refresh"
                  disabled={busy === source.id}
                  onClick={() => {
                    void refresh(source.id);
                  }}
                >
                  Neu laden
                </Button>
                <Button
                  icon="edit"
                  onClick={() => {
                    setEditing(source);
                  }}
                >
                  Bearbeiten
                </Button>
                <Button
                  icon="trash"
                  onClick={() => {
                    setRemoving(source);
                  }}
                >
                  Entfernen
                </Button>
              </div>
              {source.error && (
                <p className="verwaltung-warnung">{source.error}</p>
              )}
            </div>
          ))}
          <Folder
            key={data.recordingsDir}
            current={data.recordingsDir}
            onChanged={changed}
          />
        </>
      )}
      <Dialog
        open={editing !== undefined}
        onClose={() => {
          setEditing(undefined);
        }}
        title={editing === 'neu' ? 'Quelle hinzufügen' : 'Quelle bearbeiten'}
      >
        {editing !== undefined && (
          <SourceForm
            source={editing === 'neu' ? undefined : editing}
            onClose={() => {
              setEditing(undefined);
            }}
            onChanged={changed}
          />
        )}
      </Dialog>
      <Bestaetigen
        open={removing !== undefined}
        title={`„${removing?.name ?? ''}“ entfernen?`}
        action="Entfernen"
        onClose={() => {
          setRemoving(undefined);
        }}
        onConfirm={async () => {
          if (!removing) return;
          await api.delete(`/admin/livetv/sources/${removing.id}`);
          await changed();
        }}
      >
        Sender, Programm und Serienaufnahmen dieser Quelle verschwinden. Fertige
        Aufnahmen bleiben.
      </Bestaetigen>
    </>
  );
}

function SourceForm({
  source,
  onClose,
  onChanged,
}: {
  source: ApiLiveSource | undefined;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [kind, setKind] = useState<LiveSourceKind>(source?.kind ?? 'm3u');
  const [name, setName] = useState(source?.name ?? '');
  const [url, setUrl] = useState(source?.url ?? '');
  const [guideUrl, setGuideUrl] = useState(source?.guideUrl ?? '');
  const [tuners, setTuners] = useState(String(source?.tuners ?? 2));
  const [busy, setBusy] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const body = {
      name,
      url,
      guideUrl: guideUrl.trim() || null,
      ...(kind === 'm3u' && { tuners: Number(tuners) }),
    };
    try {
      if (source) await api.patch(`/admin/livetv/sources/${source.id}`, body);
      else await api.post('/admin/livetv/sources', { ...body, kind });
      toast('Gespeichert.');
      onClose();
    } catch (error) {
      toastError(error);
    }
    setBusy(false);
    await onChanged();
  };

  return (
    <form
      className="verwaltung-formular"
      onSubmit={(event) => {
        void save(event);
      }}
    >
      {!source && (
        <Choice label="Art" options={KINDS} value={kind} onChange={setKind} />
      )}
      <Field label="Name">
        <input
          value={name}
          required
          maxLength={60}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </Field>
      <Field
        label={kind === 'm3u' ? 'Adresse der Liste' : 'Adresse des Geräts'}
        hint={
          kind === 'm3u' ? 'Mit http:// oder https://' : 'Etwa 192.168.1.20'
        }
      >
        <input
          value={url}
          required
          onChange={(event) => {
            setUrl(event.target.value);
          }}
        />
      </Field>
      <Field
        label="Programm (XMLTV)"
        hint="Optional, auch gepackt. Leer gilt die Angabe aus der Liste."
      >
        <input
          value={guideUrl}
          onChange={(event) => {
            setGuideUrl(event.target.value);
          }}
        />
      </Field>
      {kind === 'm3u' && (
        <Field
          label="Gleichzeitige Verbindungen"
          hint="Wiedergaben und Aufnahmen zusammen. So viele, wie dein Anbieter erlaubt."
        >
          <input
            type="number"
            min={1}
            max={32}
            required
            value={tuners}
            onChange={(event) => {
              setTuners(event.target.value);
            }}
          />
        </Field>
      )}
      <div className="dialog-knoepfe">
        <Button onClick={onClose}>Abbrechen</Button>
        <Button kind="primary" type="submit" disabled={busy}>
          {busy ? 'Wird geladen …' : 'Speichern'}
        </Button>
      </div>
    </form>
  );
}

function Folder({
  current,
  onChanged,
}: {
  current: string;
  onChanged: () => Promise<void>;
}) {
  const [path, setPath] = useState(current);
  return (
    <section className="verwaltung-gruppe">
      <h2>Aufnahmen</h2>
      <form
        className="verwaltung-formular"
        onSubmit={(event) => {
          event.preventDefault();
          void api
            .put('/admin/livetv/recordings-dir', { path })
            .then(() => {
              toast('Ordner gespeichert.');
              return onChanged();
            })
            .catch(toastError);
        }}
      >
        <Field
          label="Ordner"
          hint="Muss beschreibbar sein. Liegt er in keiner Bibliothek, entsteht „Aufnahmen“."
        >
          <input
            value={path}
            required
            onChange={(event) => {
              setPath(event.target.value);
            }}
          />
        </Field>
        <div>
          <Button type="submit" disabled={path === current}>
            Ordner speichern
          </Button>
        </div>
      </form>
    </section>
  );
}
