import type { FolderListing, LibraryKind } from '@sonovavi/core/browser';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { plural } from '../../lib/format.js';
import { Button } from '../../ui/Button.js';
import { Choice } from '../../ui/controls.js';
import { Icon } from '../../ui/Icon.js';

export interface NewLibrary {
  name: string;
  kind: LibraryKind;
  paths: string[];
}

const KINDS: { value: LibraryKind; label: string }[] = [
  { value: 'movies', label: 'Filme' },
  { value: 'shows', label: 'Serien' },
  { value: 'videos', label: 'Videos' },
  { value: 'photos', label: 'Fotos' },
];

/** Ordner-Browser der ersten Einrichtung; jeder Ordner wird eine Bibliothek. */
export function Ordnerwahl({
  libraries,
  onChange,
}: {
  libraries: NewLibrary[];
  onChange: (libraries: NewLibrary[]) => void;
}) {
  const [path, setPath] = useState('');
  const [picked, setPicked] = useState<{ path: string; kind: LibraryKind }>();
  const listing = useQuery({
    queryKey: ['ordner', path],
    queryFn: () => api.get<FolderListing>('/setup/folders', { path }),
    placeholderData: keepPreviousData,
  });
  const data = listing.data;
  const here = data?.path ?? '';
  const kind =
    picked?.path === here ? picked.kind : (data?.suggestedKind ?? 'movies');
  const added = libraries.some((library) => library.paths.includes(here));
  const folderName = here.split('/').filter(Boolean).at(-1) ?? here;

  const add = () => {
    onChange([
      ...libraries,
      { name: folderName.slice(0, 80) || 'Mediathek', kind, paths: [here] },
    ]);
  };

  return (
    <div className="ordnerwahl">
      <div className="ordnerwahl-fenster">
        <div className="ordnerwahl-kopf">
          <Button
            icon="back"
            size="small"
            aria-label="Einen Ordner zurück"
            disabled={!here}
            onClick={() => {
              setPath(data?.parent ?? '');
            }}
          />
          {/* Lange Pfade werden vorn gekürzt, das Ende zählt. */}
          <span title={here}>
            <bdi>{here || 'Freigegebene Ordner'}</bdi>
          </span>
        </div>
        {listing.error ? (
          <div className="ordnerwahl-leer" role="alert">
            <p>{listing.error.message}</p>
            <Button
              size="small"
              onClick={() => {
                if (path) setPath('');
                else void listing.refetch();
              }}
            >
              {path ? 'Von vorn' : 'Noch einmal versuchen'}
            </Button>
          </div>
        ) : data && data.folders.length === 0 ? (
          <p className="ordnerwahl-leer">
            {here
              ? 'Hier gibt es keine weiteren Ordner.'
              : 'Kein Ordner ist freigegeben. Trage deine Ordner in MEDIA_ROOTS ein und starte den Server neu.'}
          </p>
        ) : (
          <ul className="ordnerwahl-liste">
            {data?.folders.map((folder) => (
              <li key={folder.path}>
                <button
                  type="button"
                  onClick={() => {
                    setPath(folder.path);
                  }}
                >
                  <Icon name="folder" size={20} />
                  <span>{folder.name}</span>
                  <Icon name="next" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {here && data && (
          <div className="ordnerwahl-fund">
            <strong>
              {kind === 'photos' && data.photoCount
                ? `${plural(data.photoCount, 'Foto', 'Fotos')} gefunden`
                : data.videoCount
                  ? `${plural(data.videoCount, 'Video', 'Videos')} gefunden`
                  : 'Hier sind keine Videos'}
            </strong>
            <Choice
              label="Art des Ordners"
              options={KINDS}
              value={kind}
              onChange={(value) => {
                setPicked({ path: here, kind: value });
              }}
            />
            <Button
              kind={
                (data.videoCount || data.photoCount) && libraries.length === 0
                  ? 'primary'
                  : 'quiet'
              }
              icon={added ? 'check' : 'plus'}
              disabled={added || listing.isPlaceholderData}
              onClick={add}
            >
              {added ? 'Hinzugefügt' : `„${folderName}“ hinzufügen`}
            </Button>
          </div>
        )}
      </div>

      {libraries.length > 0 && (
        <ul className="ordnerwahl-gewaehlt" aria-label="Gewählte Ordner">
          {libraries.map((library) => (
            <li key={library.paths[0]} className="taucht-auf">
              <span>
                <strong>{library.name}</strong>
                <small>
                  {KINDS.find((entry) => entry.value === library.kind)?.label}
                  {' · '}
                  {library.paths[0]}
                </small>
              </span>
              <Button
                kind="plain"
                icon="close"
                aria-label={`${library.name} entfernen`}
                onClick={() => {
                  onChange(libraries.filter((other) => other !== library));
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
