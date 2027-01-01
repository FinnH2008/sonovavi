/** Suche bei OpenSubtitles, auf der Bearbeiten-Seite und im Player. */
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api.js';
import { languageName } from '../lib/format.js';
import { Button } from './Button.js';
import { Field } from './controls.js';
import { toast, toastError } from './toast.js';
import './subtitlesearch.css';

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

export function SubtitleSearch({
  itemId,
  mediaId,
  preferred,
  onLoaded,
}: {
  itemId: string;
  /** Die Fassung, zu der die Untertitel gehören sollen; sonst die erste. */
  mediaId?: string;
  preferred?: string | null;
  onLoaded: (index: number) => unknown;
}) {
  const [language, setLanguage] = useState(
    preferred && LANGUAGES.includes(preferred) ? preferred : 'de',
  );
  const [wanted, setWanted] = useState<string>();
  const [loading, setLoading] = useState<number>();
  const [loaded, setLoaded] = useState<number[]>([]);
  const found = useQuery({
    queryKey: ['admin', 'subtitles', itemId, mediaId, wanted],
    enabled: wanted !== undefined,
    queryFn: () =>
      api.get<Hit[]>(`/items/${itemId}/subtitles`, {
        language: wanted,
        mediaId,
      }),
    retry: false,
  });

  const search = (event: FormEvent) => {
    event.preventDefault();
    if (wanted === language) void found.refetch();
    else setWanted(language);
  };
  const load = async (hit: Hit) => {
    setLoading(hit.fileId);
    try {
      const { index } = await api.post<{ index: number }>(
        `/items/${itemId}/subtitles`,
        {
          fileId: hit.fileId,
          language: hit.language,
          ...(mediaId && { mediaId }),
        },
      );
      setLoaded((now) => [...now, hit.fileId]);
      toast('Untertitel geladen.');
      await onLoaded(index);
    } catch (error) {
      toastError(error);
    } finally {
      setLoading(undefined);
    }
  };

  return (
    <>
      <form className="untertitelsuche" onSubmit={search}>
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
      {found.isFetching && <p className="untertitelsuche-stand">Sucht …</p>}
      {found.error && !found.isFetching && (
        <p className="untertitelsuche-stand" role="alert">
          {found.error.message}
        </p>
      )}
      {found.data?.length === 0 && (
        <p className="untertitelsuche-stand">
          Nichts gefunden. Versuch eine andere Sprache.
        </p>
      )}
      <ul className="untertitelfunde">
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
              disabled={loading !== undefined || loaded.includes(hit.fileId)}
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
  );
}
