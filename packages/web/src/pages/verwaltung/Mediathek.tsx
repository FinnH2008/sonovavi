import type { ApiLibrary } from '@sonovavi/core/browser';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { plural } from '../../lib/format.js';
import { keys, useAdminStatus } from '../../lib/queries.js';
import { Empty } from '../../shell/Shell.js';
import { Button } from '../../ui/Button.js';
import { toast, toastError } from '../../ui/toast.js';
import BibliothekDialog from './BibliothekDialog.js';
import Einlesen from './Einlesen.js';
import {
  adminKeys,
  ago,
  KIND_LABEL,
  Laden,
  useLibraries,
} from './gemeinsam.js';

export default function Mediathek() {
  const libraries = useLibraries();
  const { data: status } = useAdminStatus();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<'neu' | ApiLibrary | null>(null);
  const scanning = status?.scan.running ?? false;

  const scan = async (libraryId?: string) => {
    try {
      await api.post('/admin/scan', libraryId ? { libraryId } : {});
      toast('Einlesen gestartet.');
      await client.invalidateQueries({ queryKey: keys.adminStatus });
    } catch (error) {
      toastError(error);
    }
  };

  const refreshAll = async () => {
    try {
      await api.post('/admin/metadata/refresh', {});
      toast('Angaben werden im Hintergrund neu geholt.');
      await client.invalidateQueries({ queryKey: keys.adminStatus });
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Bibliotheken</h2>
        <div>
          <Button
            icon="refresh"
            disabled={scanning || !libraries.data?.length}
            onClick={() => {
              void scan();
            }}
          >
            Alle jetzt einlesen
          </Button>
          <Button
            icon="refresh"
            disabled={scanning || !libraries.data?.length}
            onClick={() => {
              void refreshAll();
            }}
          >
            Alle Angaben neu holen
          </Button>
          <Button
            kind="primary"
            icon="plus"
            onClick={() => {
              setDialog('neu');
            }}
          >
            Bibliothek anlegen
          </Button>
        </div>
      </header>

      <Einlesen />

      {!libraries.data ? (
        <Laden error={libraries.error} retry={libraries.refetch} />
      ) : libraries.data.length === 0 ? (
        <Empty
          icon="folder"
          title="Noch keine Bibliothek"
          action={
            <Button
              onClick={() => {
                setDialog('neu');
              }}
            >
              Ordner auswählen
            </Button>
          }
        >
          Wähle den Ordner mit deinen Filmen oder Serien. Er wird gelesen, aber
          nie verändert.
        </Empty>
      ) : (
        <ul className="verwaltung-zeilen">
          {libraries.data.map((library, index) => (
            <li
              key={library.id}
              className="verwaltung-zeile taucht-auf"
              style={{ '--i': index }}
            >
              <div className="verwaltung-zeile-text">
                <h3>{library.name}</h3>
                <p>
                  {KIND_LABEL[library.kind]} ·{' '}
                  {library.kind === 'photos'
                    ? plural(library.itemCount, 'Foto', 'Fotos')
                    : plural(library.itemCount, 'Titel', 'Titel')}{' '}
                  ·{' '}
                  {scanning && status?.scan.libraryName === library.name
                    ? 'wird gerade eingelesen'
                    : library.scannedAt
                      ? `eingelesen ${ago(library.scannedAt)}`
                      : 'noch nie eingelesen'}
                </p>
                <ul className="verwaltung-pfade">
                  {library.paths.map((path) => (
                    <li key={path}>{path}</li>
                  ))}
                </ul>
              </div>
              <div className="verwaltung-zeile-knoepfe">
                <Button
                  disabled={scanning}
                  onClick={() => {
                    void scan(library.id);
                  }}
                >
                  Jetzt einlesen
                </Button>
                <Button
                  icon="edit"
                  onClick={() => {
                    setDialog(library);
                  }}
                >
                  Bearbeiten
                </Button>
              </div>
              {library.unreachable.length > 0 && (
                <div className="verwaltung-warnung" role="alert">
                  <strong>
                    Nicht erreichbar: {library.unreachable.join(', ')}
                  </strong>
                  <p>
                    Prüfe, ob die Festplatte angeschlossen oder das Netzlaufwerk
                    verbunden ist und der Server den Ordner lesen darf. Läuft er
                    in Docker, muss der Ordner in den Container eingebunden
                    sein. Danach „Jetzt einlesen“. Solange der Ordner fehlt,
                    wird nichts aus der Mediathek gelöscht.
                  </p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <BibliothekDialog
        target={dialog}
        onClose={() => {
          setDialog(null);
        }}
        onChanged={() => {
          void client.invalidateQueries({ queryKey: adminKeys.libraries });
          void client.invalidateQueries({ queryKey: keys.state });
          void client.invalidateQueries({ queryKey: keys.adminStatus });
        }}
      />
    </>
  );
}
