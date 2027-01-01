import type {
  FileResult,
  MediaFileRow,
  MediaPage,
} from '@sonovavi/core/browser';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { bytes, plural } from '../../lib/format.js';
import { Link } from '../../lib/router.js';
import { Empty } from '../../shell/Shell.js';
import { Button } from '../../ui/Button.js';
import { Choice, Field } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { adminKeys, Bestaetigen, Laden, useLibraries } from './gemeinsam.js';
import {
  Bearbeiten,
  report,
  Umbenennen,
  Zusammenlegen,
} from './medien/Dialoge.js';
import Hochladen from './medien/Hochladen.js';
import Papierkorb from './medien/Papierkorb.js';
import './medien/medien.css';

const VIEWS = [
  { value: 'all', label: 'Alle' },
  { value: 'duplicates', label: 'Doppelte' },
  { value: 'missing', label: 'Fehlende' },
  { value: 'unmatched', label: 'Nicht erkannt' },
  { value: 'trash', label: 'Papierkorb' },
] as const;
type View = (typeof VIEWS)[number]['value'];

const SORTS = [
  { value: 'title', label: 'Titel' },
  { value: 'path', label: 'Pfad' },
  { value: 'size', label: 'Größe' },
  { value: 'resolution', label: 'Auflösung' },
  { value: 'codec', label: 'Codec' },
];

const LIMIT = 100;

type Action = 'edit' | 'merge' | 'rename' | 'trash';

export default function Medien() {
  const client = useQueryClient();
  const libraries = useLibraries();
  const [view, setView] = useState<View>('all');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [library, setLibrary] = useState('');
  const [sort, setSort] = useState('title');
  const [offset, setOffset] = useState(0);
  // Die Zeilen selbst, damit die Auswahl das Blättern übersteht.
  const [picked, setPicked] = useState<ReadonlyMap<string, MediaFileRow>>(
    new Map(),
  );
  const [action, setAction] = useState<Action | null>(null);
  const [splitting, setSplitting] = useState(false);

  /** Andere Ansicht, andere Treffer: Nichts Unsichtbares bleibt gewählt. */
  const reset = () => {
    setOffset(0);
    setPicked(new Map());
  };
  useEffect(() => {
    if (search === q) return;
    const timer = setTimeout(() => {
      setQ(search);
      setOffset(0);
      setPicked(new Map());
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [search, q]);

  const inTrash = view === 'trash';
  // Im Papierkorb braucht es nur die Ordner und ob sie beschreibbar sind.
  const query = inTrash
    ? { view: 'all', limit: 1 }
    : { view, q, library, sort, offset, limit: LIMIT };
  const page = useQuery({
    queryKey: [...adminKeys.media, query],
    queryFn: () => api.get<MediaPage>('/admin/media', query),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

  const rows = page.data?.rows ?? [];
  const roots = (page.data?.roots ?? []).filter(
    (r) => inTrash || !library || r.libraryId === library,
  );
  const readOnly = roots.filter((r) => !r.writable);
  const selected = [...picked.values()];
  const size = selected.reduce((sum, r) => sum + r.size, 0);
  const items = new Set(selected.map((r) => r.itemId)).size;
  const locked = selected.some((r) => !r.writable);
  const gone = selected.some((r) => r.missing);
  const allOnPage = rows.length > 0 && rows.every((r) => picked.has(r.fileId));

  const toggle = (list: MediaFileRow[], on: boolean) => {
    const next = new Map(picked);
    for (const row of list)
      if (on) next.set(row.fileId, row);
      else next.delete(row.fileId);
    setPicked(next);
  };
  const done = () => {
    setAction(null);
    setPicked(new Map());
    void client.invalidateQueries({ queryKey: adminKeys.media });
  };
  const close = () => {
    setAction(null);
  };

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Medien</h2>
      </header>
      <div className="medien">
        <Choice
          label="Ansicht"
          options={VIEWS}
          value={view}
          onChange={(value) => {
            setView(value);
            reset();
          }}
        />
        {readOnly.length > 0 && (
          <p className="verwaltung-warnung" role="status">
            {readOnly.map((r) => r.path).join(', ')}{' '}
            {readOnly.length === 1 ? 'ist' : 'sind'} nur lesend eingehängt:
            Entferne in der Compose-Datei das „:ro“ hinter dem Ordner und starte
            den Container neu.
          </p>
        )}
        {inTrash ? (
          <Papierkorb roots={roots} />
        ) : (
          <>
            <Hochladen roots={roots} libraries={libraries.data ?? []} />
            <div className="medien-filter">
              <Field label="Suche">
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                  }}
                />
              </Field>
              <Field label="Bibliothek">
                <select
                  value={library}
                  onChange={(event) => {
                    setLibrary(event.target.value);
                    reset();
                  }}
                >
                  <option value="">Alle</option>
                  {libraries.data
                    ?.filter((l) => l.kind !== 'photos')
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="Sortieren nach">
                <select
                  value={sort}
                  onChange={(event) => {
                    setSort(event.target.value);
                    setOffset(0);
                  }}
                >
                  {SORTS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {!page.data ? (
              <Laden error={page.error} retry={page.refetch} />
            ) : rows.length === 0 && offset === 0 ? (
              <Empty icon="check" title="Keine Dateien">
                Hier gibt es gerade nichts.
              </Empty>
            ) : (
              <>
                <label className="medien-alle">
                  <input
                    type="checkbox"
                    checked={allOnPage}
                    onChange={(event) => {
                      toggle(rows, event.target.checked);
                    }}
                  />
                  Alle auf dieser Seite ·{' '}
                  {plural(page.data.total, 'Datei', 'Dateien')},{' '}
                  {bytes(page.data.totalSize)}
                </label>
                <ul className="medien-liste">
                  {rows.map((row) => (
                    <Zeile
                      key={row.fileId}
                      row={row}
                      checked={picked.has(row.fileId)}
                      onToggle={(on) => {
                        toggle([row], on);
                      }}
                    />
                  ))}
                </ul>
                {page.data.total > LIMIT && (
                  <nav className="medien-blaettern" aria-label="Seiten">
                    <Button
                      icon="back"
                      disabled={offset === 0}
                      onClick={() => {
                        setOffset(Math.max(0, offset - LIMIT));
                      }}
                    >
                      Zurück
                    </Button>
                    <span>
                      {offset + 1} bis {offset + rows.length} von{' '}
                      {page.data.total}
                    </span>
                    <Button
                      icon="next"
                      disabled={offset + LIMIT >= page.data.total}
                      onClick={() => {
                        setOffset(offset + LIMIT);
                      }}
                    >
                      Weiter
                    </Button>
                  </nav>
                )}
              </>
            )}
          </>
        )}
        {!inTrash && selected.length > 0 && (
          <div className="medien-leiste" role="toolbar" aria-label="Auswahl">
            <strong>
              {plural(selected.length, 'Datei', 'Dateien')} · {bytes(size)}
            </strong>
            <Button
              size="small"
              icon="edit"
              onClick={() => {
                setAction('edit');
              }}
            >
              Bearbeiten
            </Button>
            <Button
              size="small"
              disabled={items < 2}
              onClick={() => {
                setAction('merge');
              }}
            >
              Zusammenlegen
            </Button>
            <Button
              size="small"
              disabled={selected.length !== 1 || splitting}
              onClick={() => {
                setSplitting(true);
                api
                  .post('/admin/media/split', { fileId: selected[0]?.fileId })
                  .then(() => {
                    toast('Fassung abgetrennt.');
                    done();
                  })
                  .catch(toastError)
                  .finally(() => {
                    setSplitting(false);
                  });
              }}
            >
              Abtrennen
            </Button>
            <Button
              size="small"
              disabled={locked || gone}
              onClick={() => {
                setAction('rename');
              }}
            >
              Umbenennen
            </Button>
            <Button
              size="small"
              kind="danger"
              icon="trash"
              disabled={locked || gone}
              onClick={() => {
                setAction('trash');
              }}
            >
              In den Papierkorb
            </Button>
            <Button
              size="small"
              kind="plain"
              onClick={() => {
                setPicked(new Map());
              }}
            >
              Auswahl aufheben
            </Button>
          </div>
        )}
      </div>
      {action === 'edit' && (
        <Bearbeiten rows={selected} onClose={close} onDone={done} />
      )}
      {action === 'merge' && (
        <Zusammenlegen rows={selected} onClose={close} onDone={done} />
      )}
      {action === 'rename' && (
        <Umbenennen rows={selected} onClose={close} onDone={done} />
      )}
      <Bestaetigen
        open={action === 'trash'}
        title="In den Papierkorb?"
        action="In den Papierkorb"
        onClose={close}
        onConfirm={async () => {
          report(
            await api.post<FileResult[]>('/admin/media/trash', {
              fileIds: selected.map((r) => r.fileId),
            }),
            'in den Papierkorb gelegt',
          );
          done();
        }}
      >
        {plural(selected.length, 'Datei', 'Dateien')} mit {bytes(size)} kommen
        in den Papierkorb. Von dort kannst du sie wiederherstellen.
      </Bestaetigen>
    </>
  );
}

function Zeile({
  row,
  checked,
  onToggle,
}: {
  row: MediaFileRow;
  checked: boolean;
  onToggle: (on: boolean) => void;
}) {
  const facts = [
    bytes(row.size),
    row.width && row.height && `${String(row.width)}×${String(row.height)}`,
    row.videoCodec?.toUpperCase(),
    row.hdr,
  ].filter(Boolean);
  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => {
            onToggle(event.target.checked);
          }}
        />
        <span className="medien-name">
          <span>
            {row.title}
            {row.missing && <em>Fehlt</em>}
            {!row.writable && <em>Nur lesen</em>}
          </span>
          <small>{row.path}</small>
          <small>{facts.join(' · ')}</small>
        </span>
      </label>
      <Link
        to={`/verwaltung/titel/${row.itemId}`}
        className="knopf"
        data-art="plain"
        data-groesse="small"
        aria-label={`${row.title} bearbeiten`}
      >
        Öffnen
      </Link>
    </li>
  );
}
