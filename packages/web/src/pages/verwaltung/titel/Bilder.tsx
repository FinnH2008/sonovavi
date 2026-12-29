import type {
  ArtworkCandidate,
  ImageKind,
  ItemDetail,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, sized } from '../../../lib/api.js';
import { keys } from '../../../lib/queries.js';
import { Button } from '../../../ui/Button.js';
import { Field } from '../../../ui/controls.js';
import { toast, toastError } from '../../../ui/toast.js';
import { serviceName } from '../../Titel.js';
import { Laden } from '../gemeinsam.js';

const KINDS: { kind: ImageKind; label: string }[] = [
  { kind: 'poster', label: 'Plakat' },
  { kind: 'backdrop', label: 'Hintergrund' },
  { kind: 'logo', label: 'Schriftzug' },
];
const FIRST = 8;

export default function Bilder({ item }: { item: ItemDetail }) {
  const found = useQuery({
    queryKey: ['admin', 'artwork', item.id],
    queryFn: () => api.get<ArtworkCandidate[]>(`/items/${item.id}/artwork`),
  });
  return (
    <div className="bearbeiten-bilder">
      {KINDS.map(({ kind, label }) => (
        <Art
          key={kind}
          item={item}
          kind={kind}
          label={label}
          candidates={found.data?.filter((entry) => entry.kind === kind)}
          error={found.error}
          retry={found.refetch}
        />
      ))}
    </div>
  );
}

function Art({
  item,
  kind,
  label,
  candidates,
  error,
  retry,
}: {
  item: ItemDetail;
  kind: ImageKind;
  label: string;
  candidates: ArtworkCandidate[] | undefined;
  error: Error | null;
  retry: () => unknown;
}) {
  const client = useQueryClient();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [url, setUrl] = useState('');
  const current = item.images[kind];
  const locked = item.locked.includes(kind);

  const lock = async (on: boolean) => {
    const rest = item.locked.filter((entry) => entry !== kind);
    const detail = await api.put<ItemDetail>(`/items/${item.id}`, {
      locked: on ? [...rest, kind] : rest,
    });
    client.setQueryData(keys.item(item.id), detail);
  };
  const choose = async (address: string, provider: string) => {
    setBusy(address);
    try {
      await api.post(`/items/${item.id}/artwork`, {
        kind,
        url: address,
        provider,
      });
      // Sonst tauscht der nächste Abgleich das gewählte Bild wieder aus.
      await lock(true);
      setUrl('');
      toast(`${label} übernommen.`);
    } catch (failure) {
      toastError(failure);
    } finally {
      setBusy(undefined);
    }
  };
  const own = (event: FormEvent) => {
    event.preventDefault();
    void choose(url.trim(), 'manual');
  };

  return (
    <section className="bearbeiten-art" data-art={kind}>
      <header>
        <h2>{label}</h2>
        {locked && (
          <p>
            Bleibt beim Abgleich erhalten.{' '}
            <Button
              size="small"
              kind="plain"
              icon="unlock"
              onClick={() => {
                lock(false).catch(toastError);
              }}
            >
              Wieder freigeben
            </Button>
          </p>
        )}
      </header>
      <div className="bearbeiten-bildreihe" data-reihe="">
        <figure className="bearbeiten-jetzt">
          <span>
            {current ? (
              <img src={sized(current.url, 360)} alt={`${label} jetzt`} />
            ) : (
              <em>Noch keins</em>
            )}
          </span>
          <figcaption>Jetzt zu sehen</figcaption>
        </figure>
        {(all ? candidates : candidates?.slice(0, FIRST))?.map((entry) => {
          // Bilder neben dem Video kann der Browser nicht vorab zeigen.
          const shown = /^(https?:\/\/|\/api\/)/.test(entry.previewUrl);
          const name = entry.url.split(/[\\/]/).at(-1) ?? entry.url;
          return (
            <button
              key={entry.url}
              type="button"
              className="bearbeiten-wahl"
              disabled={busy !== undefined}
              aria-label={`${label} von ${serviceName(entry.provider)} nehmen`}
              onClick={() => {
                void choose(entry.url, entry.provider);
              }}
            >
              <span>
                {shown ? (
                  <img src={entry.previewUrl} alt="" loading="lazy" />
                ) : (
                  <em>{name}</em>
                )}
              </span>
              <small>
                {busy === entry.url
                  ? 'Wird geladen …'
                  : [
                      serviceName(entry.provider),
                      entry.language?.toUpperCase(),
                      entry.width &&
                        `${String(entry.width)} × ${String(entry.height ?? '')}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </small>
            </button>
          );
        })}
      </div>
      {!candidates ? (
        <Laden error={error} retry={retry} rows={1} />
      ) : candidates.length === 0 ? (
        <p className="verwaltung-leise">
          Die Dienste bieten hier nichts an. Du kannst eine eigene Adresse
          angeben.
        </p>
      ) : (
        candidates.length > FIRST &&
        !all && (
          <div>
            <Button
              size="small"
              onClick={() => {
                setAll(true);
              }}
            >
              Alle {candidates.length} zeigen
            </Button>
          </div>
        )
      )}
      <form className="bearbeiten-adresse" onSubmit={own}>
        <Field label={`Eigene Adresse für ${label}`}>
          <input
            type="url"
            value={url}
            placeholder="https://"
            onChange={(event) => {
              setUrl(event.target.value);
            }}
          />
        </Field>
        <Button
          type="submit"
          disabled={busy !== undefined || !/^https?:\/\/\S+$/.test(url.trim())}
        >
          Bild laden
        </Button>
      </form>
    </section>
  );
}
