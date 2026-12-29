import type { ApiProvider } from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api.js';
import { Button } from '../../ui/Button.js';
import { Field, Switch } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { adminKeys, Laden } from './gemeinsam.js';

export const useProviders = () =>
  useQuery({
    queryKey: adminKeys.providers,
    queryFn: () => api.get<ApiProvider[]>('/admin/providers'),
  });

export default function Dienste() {
  const providers = useProviders();
  return (
    <>
      <header className="verwaltung-titel">
        <h2>Dienste</h2>
      </header>
      <p className="verwaltung-leise verwaltung-vorwort">
        Von hier kommen Plakate, Beschreibungen, Bewertungen und Untertitel.
        Angaben aus NFO-Dateien und Bilder neben dem Video gehen immer vor.
      </p>
      {!providers.data ? (
        <Laden error={providers.error} retry={providers.refetch} rows={5} />
      ) : (
        <ul className="verwaltung-zeilen">
          {providers.data.map((provider) => (
            <Dienst key={provider.id} provider={provider} />
          ))}
        </ul>
      )}
    </>
  );
}

function Dienst({ provider }: { provider: ApiProvider }) {
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string }>();

  const change = async (body: { enabled?: boolean; key?: string | null }) => {
    try {
      const all = await api.put<ApiProvider[]>(
        `/admin/providers/${provider.id}`,
        body,
      );
      client.setQueryData(adminKeys.providers, all);
      setResult(undefined);
      return true;
    } catch (error) {
      toastError(error);
      return false;
    }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await change({ key: key.trim() }))) return;
    setKey('');
    setEditing(false);
    toast(`Schlüssel für ${provider.name} gespeichert.`);
  };
  const test = async () => {
    setTesting(true);
    setResult(undefined);
    try {
      setResult(await api.post(`/admin/providers/${provider.id}/test`));
    } catch (error) {
      toastError(error);
    } finally {
      setTesting(false);
    }
  };

  // OpenSubtitles hat keinen Abgleich, den man abschalten könnte.
  const switchable = provider.id !== 'opensubtitles';
  const missing = provider.needsKey && !provider.hasKey;

  return (
    <li className="verwaltung-dienst">
      {switchable ? (
        <Switch
          label={provider.name}
          hint={provider.description}
          checked={provider.enabled}
          onChange={(enabled) => {
            void change({ enabled });
          }}
        />
      ) : (
        <div className="verwaltung-dienst-kopf">
          <h3>{provider.name}</h3>
          <p>{provider.description}</p>
        </div>
      )}
      <p className="verwaltung-liefert">
        Liefert: {provider.provides.join(', ')}
      </p>

      {provider.needsKey && (
        <div className="verwaltung-schluessel">
          {provider.fromEnv ? (
            <p>
              <strong>Schlüssel hinterlegt.</strong> Er kommt aus der Umgebung
              des Servers und ist hier gesperrt. Ändern lässt er sich in der
              Konfiguration, mit der der Server startet.
            </p>
          ) : editing || missing ? (
            <form
              onSubmit={(event) => {
                void save(event);
              }}
            >
              <Field
                label={`Schlüssel für ${provider.name}`}
                hint="Er wird gespeichert, aber nie wieder angezeigt."
              >
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  placeholder={missing ? 'Noch keiner hinterlegt' : 'Neuer'}
                  onChange={(event) => {
                    setKey(event.target.value);
                  }}
                />
              </Field>
              <Button type="submit" disabled={!key.trim()}>
                Speichern
              </Button>
              {!missing && (
                <Button
                  kind="plain"
                  onClick={() => {
                    setEditing(false);
                    setKey('');
                  }}
                >
                  Abbrechen
                </Button>
              )}
            </form>
          ) : (
            <div>
              <p>
                <strong>Schlüssel hinterlegt.</strong>
              </p>
              <Button
                size="small"
                onClick={() => {
                  setEditing(true);
                }}
              >
                Ersetzen
              </Button>
              <Button
                size="small"
                kind="danger"
                onClick={() => {
                  void change({ key: null });
                }}
              >
                Entfernen
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="verwaltung-dienst-fuss">
        <Button
          size="small"
          disabled={testing || missing}
          onClick={() => {
            void test();
          }}
        >
          {testing ? 'Wird geprüft …' : 'Prüfen'}
        </Button>
        {provider.needsKey && provider.signupUrl && !provider.fromEnv && (
          <a href={provider.signupUrl} target="_blank" rel="noreferrer">
            Schlüssel holen bei {provider.name}
          </a>
        )}
        {result && (
          <p data-ok={result.ok} role="status">
            {result.message}
          </p>
        )}
      </div>
      {provider.attribution && (
        <p className="verwaltung-quelle">{provider.attribution}</p>
      )}
    </li>
  );
}
