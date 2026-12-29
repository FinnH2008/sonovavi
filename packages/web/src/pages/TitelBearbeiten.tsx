import type { ItemDetail } from '@sonovavi/core/browser';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { episodeLabel } from '../lib/format.js';
import { keys, useItem } from '../lib/queries.js';
import { goBack, navigate, useSearchState } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Empty } from '../shell/Shell.js';
import { backdropOf, setStage } from '../stage/stage.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { Choice } from '../ui/controls.js';
import { toast, toastError } from '../ui/toast.js';
import { adminKeys } from './verwaltung/gemeinsam.js';
import Abschnitte from './verwaltung/titel/Abschnitte.js';
import { errorsOf, fromItem, toRequest } from './verwaltung/titel/angaben.js';
import Bilder from './verwaltung/titel/Bilder.js';
import { useDraft, useUnsavedGuard } from './verwaltung/titel/entwurf.js';
import Formular from './verwaltung/titel/Formular.js';
import Untertitel from './verwaltung/titel/Untertitel.js';
import { segmentsFromItem, toSegments } from './verwaltung/titel/zeiten.js';
import ZuordnenDialog from './verwaltung/ZuordnenDialog.js';
import './verwaltung/verwaltung.css';
import './verwaltung/titel/titel-bearbeiten.css';

export default function TitelBearbeiten({ id }: { id: string }) {
  const user = useUser();
  const { data: item, error } = useItem(id);
  if (!user.isAdmin || error)
    return (
      <div className="seite">
        <Empty
          icon={error ? 'film' : 'key'}
          title={
            error
              ? 'Diesen Titel gibt es hier nicht'
              : 'Hier braucht es die Verwaltung'
          }
          action={
            <Button
              kind="primary"
              onClick={() => {
                goBack();
              }}
            >
              Zurück
            </Button>
          }
        >
          {error
            ? error.message
            : 'Angaben zu Titeln ändert nur, wer den Server verwaltet.'}
        </Empty>
      </div>
    );
  if (!item) return <div className="seite-laedt" />;
  return <Loaded key={item.id} item={item} />;
}

type Part = 'angaben' | 'bilder' | 'untertitel' | 'abschnitte';

function Loaded({ item }: { item: ItemDetail }) {
  const client = useQueryClient();
  const [wanted, setPart] = useSearchState('teil');
  const [matching, setMatching] = useState(false);
  const [busy, setBusy] = useState(false);
  const original = useMemo(() => fromItem(item), [item]);
  const draft = useDraft(item.id, original);
  const originalTimes = useMemo(() => segmentsFromItem(item), [item]);
  const times = useDraft(`${item.id}.abschnitte`, originalTimes);
  useUnsavedGuard(draft.dirty || times.dirty);

  useEffect(() => {
    document.title = `${item.title} bearbeiten · Sonovavi`;
    setStage({ image: backdropOf(item), colors: item.colors, dim: 0.82 });
  }, [item]);

  // Bilder und Zuordnung gehören bei Folgen und Staffeln zur Serie.
  const matchable = item.type === 'movie' || item.type === 'series';
  const playable = item.files.length > 0;
  const parts: { value: Part; label: string }[] = [
    { value: 'angaben', label: 'Angaben' },
    ...(matchable ? [{ value: 'bilder', label: 'Bilder' } as const] : []),
    ...(playable
      ? [
          { value: 'untertitel', label: 'Untertitel' } as const,
          { value: 'abschnitte', label: 'Abschnitte' } as const,
        ]
      : []),
  ];
  const part =
    parts.find((entry) => entry.value === wanted)?.value ?? 'angaben';
  const invalid = Object.keys(errorsOf(draft.value)).length > 0;

  const refetch = () =>
    client.invalidateQueries({ queryKey: keys.item(item.id) });
  const action = async (path: string, message: string) => {
    try {
      await api.post(`/items/${item.id}/${path}`);
      toast(message);
      await refetch();
    } catch (error) {
      toastError(error);
    }
  };

  const save = async () => {
    if (!draft.dirty || busy) return;
    if (invalid) {
      toast('Prüf zuerst die markierten Felder.', { kind: 'fehler' });
      return;
    }
    setBusy(true);
    try {
      const detail = await api.put<ItemDetail>(
        `/items/${item.id}`,
        toRequest(item, draft.value, draft.changes),
      );
      client.setQueryData(keys.item(item.id), detail);
      draft.reset();
      toast('Gespeichert.');
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  const saveTimes = async () => {
    setBusy(true);
    try {
      for (const file of item.files) {
        const changed = times.changes[file.id];
        if (!changed) continue;
        const { segments, errors } = toSegments(file, changed);
        if (Object.keys(errors).length > 0) continue;
        await api.put(`/items/${item.id}/segments`, {
          fileId: file.id,
          segments,
        });
      }
      await refetch();
      toast('Abschnitte gespeichert.');
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="seite bearbeiten">
      <header className="bearbeiten-oben">
        <div>
          <ButtonLink to={`/titel/${item.id}`} kind="plain" icon="back">
            Zurück zum Titel
          </ButtonLink>
        </div>
        <h1 className="breitwand entzerrt">{item.title}</h1>
        {item.type === 'episode' && (
          <p>
            {item.seriesTitle} · {episodeLabel(item)}
          </p>
        )}
        <div className="bearbeiten-aktionen">
          {(matchable || item.type === 'video') && (
            <Button
              icon="refresh"
              onClick={() => {
                void action('refresh', 'Angaben werden neu geholt.');
              }}
            >
              Angaben neu holen
            </Button>
          )}
          {matchable && (
            <Button
              icon="search"
              onClick={() => {
                setMatching(true);
              }}
            >
              Neu zuordnen
            </Button>
          )}
          {item.seriesId && (
            <Button
              icon="tv"
              onClick={() => {
                navigate(`/verwaltung/titel/${item.seriesId ?? ''}`);
              }}
            >
              Zur Serie
            </Button>
          )}
          {item.type !== 'collection' && (
            <Button
              icon="strips"
              onClick={() => {
                void action('reanalyze', 'Das Licht wird neu gemessen.');
              }}
            >
              Licht neu messen
            </Button>
          )}
        </div>
      </header>

      <div className="bearbeiten-inhalt">
        {parts.length > 1 && (
          <div>
            <Choice
              label="Was bearbeiten?"
              value={part}
              options={parts}
              onChange={(value) => {
                setPart(value === 'angaben' ? null : value);
              }}
            />
          </div>
        )}
        {part === 'angaben' && (
          <Formular
            item={item}
            draft={draft}
            original={original}
            onSubmit={() => {
              void save();
            }}
          />
        )}
        {part === 'bilder' && <Bilder item={item} />}
        {part === 'untertitel' && <Untertitel item={item} />}
        {part === 'abschnitte' && (
          <Abschnitte
            item={item}
            draft={times}
            busy={busy}
            onSave={() => {
              void saveTimes();
            }}
          />
        )}
      </div>

      {(draft.dirty || (times.dirty && part !== 'abschnitte')) && (
        <div className="bearbeiten-leiste" role="status">
          <span>Nicht gespeichert</span>
          <Button
            kind="plain"
            onClick={() => {
              draft.reset();
              times.reset();
            }}
          >
            Verwerfen
          </Button>
          {draft.dirty ? (
            <Button
              kind={part === 'abschnitte' ? 'quiet' : 'primary'}
              disabled={busy}
              onClick={() => {
                void save();
              }}
            >
              Angaben speichern
            </Button>
          ) : (
            <Button
              onClick={() => {
                setPart('abschnitte');
              }}
            >
              Zu den Abschnitten
            </Button>
          )}
        </div>
      )}

      <ZuordnenDialog
        item={matching ? item : null}
        onClose={() => {
          setMatching(false);
        }}
        onDone={() => {
          draft.reset();
          times.reset();
          void refetch();
          void client.invalidateQueries({ queryKey: adminKeys.unmatched });
        }}
      />
    </div>
  );
}
