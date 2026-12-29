import type { ItemDetail } from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../../../lib/api.js';
import { languageName } from '../../../lib/format.js';
import { keys } from '../../../lib/queries.js';
import { Button, ButtonLink } from '../../../ui/Button.js';
import { Field } from '../../../ui/controls.js';
import { toast, toastError } from '../../../ui/toast.js';
import { useProviders } from '../Dienste.js';
import { Laden } from '../gemeinsam.js';

interface Hit {
  fileId: number;
  fileName: string;
  language: string;
  release?: string;
  downloads: number;
  hearingImpaired: boolean;
  forced: boolean;
  hashMatch: boolean;
  machineTranslated: boolean;
}

const LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'tr', 'ja', 'ko'];

export default function Untertitel({ item }: { item: ItemDetail }) {
  const providers = useProviders();
  const client = useQueryClient();
  const [language, setLanguage] = useState('de');
  const [wanted, setWanted] = useState<string>();
  const [loading, setLoading] = useState<number>();
  const [loaded, setLoaded] = useState<number[]>([]);
  const found = useQuery({
    queryKey: ['admin', 'subtitles', item.id, wanted],
    enabled: wanted !== undefined,
    queryFn: () =>
      api.get<Hit[]>(`/items/${item.id}/subtitles`, { language: wanted }),
    retry: false,
  });
  const present = item.files[0]?.subtitles ?? [];
  const hasKey = providers.data?.find((p) => p.id === 'opensubtitles')?.hasKey;

  const search = (event: FormEvent) => {
    event.preventDefault();
    if (wanted === language) void found.refetch();
    else setWanted(language);
  };
  const load = async (hit: Hit) => {
    setLoading(hit.fileId);
    try {
      await api.post(`/items/${item.id}/subtitles`, {
        fileId: hit.fileId,
        language: hit.language,
      });
      setLoaded((now) => [...now, hit.fileId]);
      toast('Untertitel geladen.');
      await client.invalidateQueries({ queryKey: keys.item(item.id) });
    } catch (error) {
      toastError(error);
    } finally {
      setLoading(undefined);
    }
  };

  return (
    <div className="bearbeiten-untertitel">
      <section>
        <h2>Vorhanden</h2>
        {present.length === 0 ? (
          <p className="verwaltung-leise">Zu dieser Datei noch keine.</p>
        ) : (
          <ul className="bearbeiten-vorhanden">
            {present.map((track) => (
              <li key={track.index}>{track.label}</li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2>Bei OpenSubtitles suchen</h2>
        {!providers.data ? (
          <Laden error={providers.error} retry={providers.refetch} rows={1} />
        ) : !hasKey ? (
          <>
            <p className="verwaltung-leise">
              Für die Suche braucht der Server einen kostenlosen Schlüssel von
              OpenSubtitles. Du hinterlegst ihn unter Verwaltung, Dienste.
            </p>
            <div>
              <ButtonLink to="/verwaltung/dienste">
                Schlüssel hinterlegen
              </ButtonLink>
            </div>
          </>
        ) : (
          <>
            <form className="bearbeiten-adresse" onSubmit={search}>
              <Field label="Sprache">
                <select
                  value={language}
                  onChange={(event) => {
                    setLanguage(event.target.value);
                  }}
                >
                  {LANGUAGES.map((code) => (
                    <option key={code} value={code}>
                      {languageName(code)}
                    </option>
                  ))}
                </select>
              </Field>
              <Button type="submit" icon="search">
                Suchen
              </Button>
            </form>
            {wanted !== undefined && (found.error || !found.data) && (
              <Laden error={found.error} retry={found.refetch} rows={2} />
            )}
            {found.data?.length === 0 && (
              <p className="verwaltung-leise">
                Nichts gefunden. Versuch eine andere Sprache.
              </p>
            )}
            <ul className="bearbeiten-funde">
              {found.data?.map((hit) => (
                <li key={hit.fileId}>
                  <div>
                    <strong>{hit.release ?? hit.fileName}</strong>
                    <span>
                      {[
                        languageName(hit.language),
                        hit.hashMatch && 'passt genau zu deiner Datei',
                        hit.hearingImpaired && 'für Hörgeschädigte',
                        hit.forced && 'nur fremdsprachige Stellen',
                        hit.machineTranslated && 'maschinell übersetzt',
                        `${hit.downloads.toLocaleString('de-DE')} mal geladen`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <Button
                    disabled={
                      loading !== undefined || loaded.includes(hit.fileId)
                    }
                    onClick={() => {
                      void load(hit);
                    }}
                  >
                    {loaded.includes(hit.fileId)
                      ? 'Geladen'
                      : loading === hit.fileId
                        ? 'Lädt …'
                        : 'Laden'}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
