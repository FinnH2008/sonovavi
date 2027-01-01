import type {
  ApiVersion,
  ApiVersions,
  VersionProfileId,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { bytes } from '../../lib/format.js';
import { Button } from '../../ui/Button.js';
import { Choice, Dialog } from '../../ui/controls.js';
import { PROFILE_OPTIONS, usePreTranscode } from '../../ui/PreTranscode.js';
import { toastError } from '../../ui/toast.js';
import { adminKeys, Laden, useLibraries } from './gemeinsam.js';

function state(version: ApiVersion): string {
  switch (version.status) {
    case 'queued':
      return 'Wartet';
    case 'running':
      return `Wird umgewandelt: ${String(Math.round(version.progress * 100))} %`;
    case 'failed':
      return `Fehlgeschlagen: ${version.error ?? 'unbekannter Fehler'}`;
    case 'done':
      return bytes(version.size);
  }
}

export default function Vorab() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: adminKeys.versions,
    queryFn: () => api.get<ApiVersions>('/admin/versions'),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.versions.some(
        (entry) => entry.status === 'queued' || entry.status === 'running',
      )
        ? 2000
        : 15_000,
  });
  const libraries = useLibraries().data?.filter(
    (entry) => entry.kind !== 'photos',
  );
  const start = usePreTranscode();
  const [library, setLibrary] = useState<string>();
  const [profile, setProfile] = useState<VersionProfileId>('720p');
  const [clearing, setClearing] = useState(false);
  const chosen = library ?? libraries?.[0]?.id;

  const remove = async (path: string) => {
    try {
      await api.delete(path);
    } catch (cause) {
      toastError(cause);
    }
    await client.invalidateQueries({ queryKey: adminKeys.versions });
  };

  return (
    <>
      <div className="verwaltung-titel">
        <h2>Vorab umgewandelt</h2>
      </div>
      <p className="verwaltung-leise verwaltung-vorwort">
        Fassungen in H.264 mit AAC, die ohne Umwandeln beim Zuschauen laufen.
        Sie liegen im Datenordner, nie bei deinen Filmen, und verschwinden, wenn
        sich die Quelle ändert. Einzelne Titel und Staffeln wandelst du auf
        ihrer Seite um.
      </p>
      {chosen && (
        <div className="vorab-neu">
          <Choice
            label="Bibliothek"
            options={(libraries ?? []).map((entry) => ({
              value: entry.id,
              label: entry.name,
            }))}
            value={chosen}
            onChange={setLibrary}
          />
          <Choice
            label="Güte"
            options={PROFILE_OPTIONS}
            value={profile}
            onChange={setProfile}
          />
          <Button
            kind="primary"
            onClick={() => {
              void start({ libraryId: chosen }, profile);
            }}
          >
            Bibliothek umwandeln
          </Button>
        </div>
      )}
      {!data ? (
        <Laden error={error} retry={refetch} />
      ) : (
        <section className="verwaltung-gruppe">
          <p className="verwaltung-leise">
            Belegt: {bytes(data.usedBytes)} · frei: {bytes(data.freeBytes)}
          </p>
          <ul className="vorab-liste">
            {data.versions.map((version) => {
              const busy =
                version.status === 'queued' || version.status === 'running';
              return (
                <li key={version.id}>
                  <div>
                    <strong>
                      {version.title} ({version.profile})
                    </strong>
                    <small>{state(version)}</small>
                    {version.status === 'running' && (
                      <progress
                        value={version.progress}
                        aria-label={`Fortschritt ${version.title}`}
                      />
                    )}
                  </div>
                  <Button
                    size="small"
                    icon={busy ? 'close' : 'trash'}
                    onClick={() => {
                      void remove(`/admin/versions/${version.id}`);
                    }}
                  >
                    {busy ? 'Abbrechen' : 'Löschen'}
                  </Button>
                </li>
              );
            })}
          </ul>
          {data.versions.length > 0 && (
            <div>
              <Button
                icon="trash"
                onClick={() => {
                  setClearing(true);
                }}
              >
                Alle löschen
              </Button>
            </div>
          )}
        </section>
      )}
      <Dialog
        open={clearing}
        onClose={() => {
          setClearing(false);
        }}
        title="Alle Fassungen löschen?"
      >
        <p>Deine Originale bleiben, laufende Aufträge werden abgebrochen.</p>
        <div className="dialog-knoepfe">
          <Button
            onClick={() => {
              setClearing(false);
            }}
          >
            Behalten
          </Button>
          <Button
            kind="primary"
            onClick={() => {
              setClearing(false);
              void remove('/admin/versions');
            }}
          >
            Löschen
          </Button>
        </div>
      </Dialog>
    </>
  );
}
