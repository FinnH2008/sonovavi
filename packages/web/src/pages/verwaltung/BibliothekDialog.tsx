import {
  LIBRARY_KINDS,
  METADATA_LANGUAGES,
  type ApiLibrary,
  type FolderListing,
  type LibraryKind,
} from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api.js';
import { languageName, plural } from '../../lib/format.js';
import { Button } from '../../ui/Button.js';
import { Choice, Dialog, Field } from '../../ui/controls.js';
import { Icon } from '../../ui/Icon.js';
import { toast, toastError } from '../../ui/toast.js';
import { Bestaetigen, KIND_LABEL, Laden } from './gemeinsam.js';

export default function BibliothekDialog({
  target,
  onClose,
  onChanged,
}: {
  target: 'neu' | ApiLibrary | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title={target === 'neu' ? 'Bibliothek anlegen' : 'Bibliothek bearbeiten'}
      width={620}
    >
      {target !== null && (
        <Form
          library={target === 'neu' ? undefined : target}
          onClose={onClose}
          onChanged={onChanged}
        />
      )}
    </Dialog>
  );
}

function Form({
  library,
  onClose,
  onChanged,
}: {
  library: ApiLibrary | undefined;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState(library?.name ?? '');
  const [kind, setKind] = useState<LibraryKind>(library?.kind ?? 'movies');
  const [chosenKind, setChosenKind] = useState(false);
  const [paths, setPaths] = useState<string[]>(library?.paths ?? []);
  const [browsing, setBrowsing] = useState(!library);
  const [language, setLanguage] = useState(library?.metadataLanguage ?? '');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  const add = (listing: FolderListing) => {
    setPaths((now) => [...new Set([...now, listing.path])]);
    setBrowsing(false);
    if (library) return;
    if (!chosenKind) setKind(listing.suggestedKind);
    const folder = listing.path.split('/').filter(Boolean).at(-1);
    if (folder) setName((now) => now || folder);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const metadataLanguage = language || null;
      if (library)
        await api.patch(`/admin/libraries/${library.id}`, {
          name,
          paths,
          metadataLanguage,
        });
      else
        await api.post('/admin/libraries', {
          name,
          kind,
          paths,
          metadataLanguage,
        });
      toast(library ? 'Gespeichert.' : `„${name}“ wird jetzt eingelesen.`);
      onChanged();
      onClose();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="verwaltung-formular"
      onSubmit={(event) => {
        void save(event);
      }}
    >
      <div className="verwaltung-feldgruppe">
        <strong>Ordner</strong>
        {paths.length > 0 && (
          <ul className="verwaltung-gewaehlt">
            {paths.map((path) => (
              <li key={path}>
                <span>{path}</span>
                <Button
                  kind="plain"
                  icon="close"
                  aria-label={`${path} entfernen`}
                  onClick={() => {
                    setPaths(paths.filter((entry) => entry !== path));
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {browsing ? (
          <Ordner onPick={add} />
        ) : (
          <div>
            <Button
              size="small"
              icon="folder"
              onClick={() => {
                setBrowsing(true);
              }}
            >
              Weiteren Ordner wählen
            </Button>
          </div>
        )}
      </div>

      {library ? (
        <p className="verwaltung-leise">
          Art: {KIND_LABEL[library.kind]}. Für eine andere Art legst du eine
          neue Bibliothek an.
        </p>
      ) : (
        <div className="verwaltung-feldgruppe">
          <strong>Was liegt darin?</strong>
          <div>
            <Choice
              label="Art der Bibliothek"
              value={kind}
              options={LIBRARY_KINDS.map((value) => ({
                value,
                label: KIND_LABEL[value],
              }))}
              onChange={(value) => {
                setKind(value);
                setChosenKind(true);
              }}
            />
          </div>
        </div>
      )}

      <Field label="Name">
        <input
          value={name}
          required
          maxLength={80}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </Field>

      {kind === 'photos' ? (
        <p className="verwaltung-leise">
          Ordner werden zu Alben. Gelesen werden JPEG, PNG, WebP und GIF; HEIC
          (iPhone) geht noch nicht. Konten mit Altersgrenze sehen die Fotos nur,
          wenn ihnen die Bibliothek einzeln zugewiesen ist.
        </p>
      ) : (
        <Field
          label="Sprache der Angaben"
          hint="Titel, Beschreibung und Bilder aus dem Netz. Ein Wechsel holt die Angaben neu."
        >
          <select
            value={language}
            onChange={(event) => {
              setLanguage(event.target.value);
            }}
          >
            <option value="">Wie am Server</option>
            {METADATA_LANGUAGES.map((code) => (
              <option key={code} value={code}>
                {languageName(code)}
              </option>
            ))}
          </select>
        </Field>
      )}

      <div className="dialog-knoepfe">
        {library && (
          <Button
            kind="danger"
            icon="trash"
            className="verwaltung-links"
            onClick={() => {
              setRemoving(true);
            }}
          >
            Löschen
          </Button>
        )}
        <Button onClick={onClose}>Abbrechen</Button>
        <Button
          kind="primary"
          type="submit"
          disabled={busy || !name.trim() || paths.length === 0}
        >
          {library ? 'Speichern' : 'Anlegen und einlesen'}
        </Button>
      </div>

      {library && (
        <Bestaetigen
          open={removing}
          title={`„${library.name}“ löschen?`}
          action="Bibliothek löschen"
          onClose={() => {
            setRemoving(false);
          }}
          onConfirm={async () => {
            await api.delete(`/admin/libraries/${library.id}`);
            toast('Bibliothek gelöscht.');
            onChanged();
            onClose();
          }}
        >
          {library.kind === 'photos'
            ? 'Die Fotos verschwinden aus der Mediathek. Deine Bilddateien bleiben unberührt.'
            : 'Die Titel verschwinden aus der Mediathek, samt Merkliste, Bewertungen und Sehstand. Deine Videodateien bleiben unberührt.'}
        </Bestaetigen>
      )}
    </form>
  );
}

function Ordner({ onPick }: { onPick: (listing: FolderListing) => void }) {
  const [path, setPath] = useState('');
  const { data, error, refetch } = useQuery({
    queryKey: ['admin', 'folders', path],
    queryFn: () => api.get<FolderListing>('/admin/folders', { path }),
    staleTime: 0,
  });

  return (
    <div className="verwaltung-ordner">
      <div className="verwaltung-ordner-kopf">
        <Button
          size="small"
          icon="back"
          disabled={!path}
          onClick={() => {
            setPath(data?.parent ?? '');
          }}
        >
          Zurück
        </Button>
        <span>{path || 'Freigegebene Ordner'}</span>
      </div>
      {!data ? (
        <Laden error={error} retry={refetch} rows={2} />
      ) : (
        <>
          <ul>
            {data.folders.map((folder) => (
              <li key={folder.path}>
                <button
                  type="button"
                  onClick={() => {
                    setPath(folder.path);
                  }}
                >
                  <Icon name="folder" size={19} />
                  <span>{folder.name}</span>
                  <Icon name="next" size={17} />
                </button>
              </li>
            ))}
            {data.folders.length === 0 && (
              <li className="verwaltung-leise">
                {path
                  ? 'Keine Unterordner.'
                  : 'Kein Ordner ist freigegeben. Trage ihn in MEDIA_ROOTS ein und starte den Server neu.'}
              </li>
            )}
          </ul>
          {data.path && (
            <div className="verwaltung-ordner-fuss">
              <p>
                <strong>
                  {data.videoCount === 0 && data.suggestedKind === 'photos'
                    ? `${plural(data.photoCount ?? 0, 'Foto', 'Fotos')} gefunden`
                    : data.videoCount === 0
                      ? data.folders.length > 0
                        ? 'Videos liegen erst tiefer, sie werden mit eingelesen'
                        : 'Keine Videos gefunden'
                      : `${plural(data.videoCount, 'Video', 'Videos')} gefunden`}
                </strong>
                {data.videoCount > 0 &&
                  ` · sieht nach „${KIND_LABEL[data.suggestedKind]}“ aus`}
              </p>
              <Button
                size="small"
                icon="check"
                onClick={() => {
                  onPick(data);
                }}
              >
                Diesen Ordner nehmen
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
