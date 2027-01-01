import {
  WEBHOOK_EVENTS,
  type ApiKey,
  type ApiKeyCreated,
  type ApiKeyScope,
  type ApiWebhook,
  type WebhookEvent,
  type WebhookResult,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { api } from '../../lib/api.js';
import { date } from '../../lib/format.js';
import { Button } from '../../ui/Button.js';
import { Choice, Dialog, Field, Switch } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { adminKeys, ago, Bestaetigen, Laden } from './gemeinsam.js';

const EVENT: Record<WebhookEvent, string> = {
  'item.added': 'Neuer Titel',
  'playback.start': 'Wiedergabe beginnt',
  'playback.stop': 'Wiedergabe endet',
  'scan.finished': 'Einlesen fertig',
  'backup.failed': 'Sicherung fehlgeschlagen',
};

const SCOPES = [
  { value: 'read', label: 'Nur lesen' },
  { value: 'full', label: 'Alles' },
] as const;

export default function Schnittstellen() {
  return (
    <>
      <Schluessel />
      <Webhooks />
    </>
  );
}

function Schluessel() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: adminKeys.apiKeys,
    queryFn: () => api.get<ApiKey[]>('/admin/api-keys'),
  });
  const [create, setCreate] = useState(false);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<ApiKeyScope>('read');
  const [made, setMade] = useState<ApiKeyCreated>();
  const [revoke, setRevoke] = useState<ApiKey>();
  const reload = () =>
    client.invalidateQueries({ queryKey: adminKeys.apiKeys });

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    try {
      setMade(
        await api.post<ApiKeyCreated>('/admin/api-keys', { name, scope }),
      );
      setCreate(false);
      setName('');
      await reload();
    } catch (failure) {
      toastError(failure);
    }
  };

  return (
    <>
      <header className="verwaltung-titel">
        <h2>API-Schlüssel</h2>
        <div>
          <Button
            kind="primary"
            onClick={() => {
              setCreate(true);
            }}
          >
            Neuer Schlüssel
          </Button>
        </div>
      </header>
      <p className="verwaltung-leise verwaltung-vorwort">
        Für Werkzeuge, im Kopf „Authorization: Bearer …“ oder als API-Schlüssel
        der Jellyfin-Schnittstelle. Ein Schlüssel handelt als dein Konto.
        Schlüssel anlegen, Konten ändern und Sicherungen zurückspielen kann er
        nie.
      </p>
      {!data ? (
        <Laden error={error} retry={refetch} rows={1} />
      ) : data.length === 0 ? (
        <p className="verwaltung-leise">Noch kein Schlüssel.</p>
      ) : (
        <ul>
          {data.map((key) => (
            <li className="verwaltung-zeile" key={key.id}>
              <div className="verwaltung-zeile-text">
                <h3>
                  {key.name}
                  <small>{key.scope === 'read' ? 'nur lesen' : 'alles'}</small>
                </h3>
                <p className="verwaltung-pfad">
                  {key.prefix}… · von {key.userName} am {date(key.createdAt)} ·{' '}
                  {key.lastUsedAt
                    ? `benutzt ${ago(key.lastUsedAt)}`
                    : 'noch nie benutzt'}
                </p>
              </div>
              <div className="verwaltung-zeile-knoepfe">
                <Button
                  size="small"
                  onClick={() => {
                    setRevoke(key);
                  }}
                >
                  Widerrufen
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={create}
        title="Neuer Schlüssel"
        onClose={() => {
          setCreate(false);
        }}
      >
        <form
          className="verwaltung-formular"
          onSubmit={(event) => void submit(event)}
        >
          <Field label="Name" hint="Wofür er gedacht ist.">
            <input
              value={name}
              required
              maxLength={60}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
          <Choice
            label="Rechte"
            options={SCOPES}
            value={scope}
            onChange={setScope}
          />
          <div className="dialog-knoepfe">
            <Button
              onClick={() => {
                setCreate(false);
              }}
            >
              Abbrechen
            </Button>
            <Button kind="primary" type="submit">
              Anlegen
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog
        open={made !== undefined}
        title="Dein Schlüssel"
        onClose={() => {
          setMade(undefined);
        }}
      >
        <p className="verwaltung-leise verwaltung-vorwort">
          Kopiere ihn jetzt. Er wird nie wieder angezeigt.
        </p>
        <Field label="Schlüssel">
          <input
            value={made?.token ?? ''}
            readOnly
            onFocus={(event) => {
              event.target.select();
            }}
          />
        </Field>
        <div className="dialog-knoepfe">
          {/* Die Zwischenablage gibt es nur über HTTPS und auf dem Server selbst. */}
          {'clipboard' in navigator && (
            <Button
              onClick={() => {
                navigator.clipboard
                  .writeText(made?.token ?? '')
                  .then(() => {
                    toast('Kopiert.');
                  })
                  .catch(toastError);
              }}
            >
              Kopieren
            </Button>
          )}
          <Button
            kind="primary"
            onClick={() => {
              setMade(undefined);
            }}
          >
            Fertig
          </Button>
        </div>
      </Dialog>
      <Bestaetigen
        open={revoke !== undefined}
        title="Schlüssel widerrufen?"
        action="Widerrufen"
        onClose={() => {
          setRevoke(undefined);
        }}
        onConfirm={async () => {
          if (!revoke) return;
          await api.delete(`/admin/api-keys/${revoke.id}`);
          await reload();
        }}
      >
        Wer „{revoke?.name}“ benutzt, kommt sofort nicht mehr hinein.
      </Bestaetigen>
    </>
  );
}

function Webhooks() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: adminKeys.webhooks,
    queryFn: () => api.get<ApiWebhook[]>('/admin/webhooks'),
    refetchInterval: 10_000,
  });
  const [edit, setEdit] = useState<ApiWebhook | 'neu'>();
  const [remove, setRemove] = useState<ApiWebhook>();
  const [testing, setTesting] = useState<string>();
  const reload = () =>
    client.invalidateQueries({ queryKey: adminKeys.webhooks });

  const test = async (hook: ApiWebhook) => {
    setTesting(hook.id);
    try {
      const result = await api.post<WebhookResult>(
        `/admin/webhooks/${hook.id}/test`,
      );
      toast(
        result.ok
          ? `Angekommen (${result.message}).`
          : `Nicht angekommen: ${result.message}`,
        { kind: result.ok ? 'info' : 'fehler' },
      );
      await reload();
    } catch (failure) {
      toastError(failure);
    } finally {
      setTesting(undefined);
    }
  };

  return (
    <section className="verwaltung-gruppe">
      <header className="verwaltung-titel">
        <h2>Webhooks</h2>
        <div>
          <Button
            kind="primary"
            onClick={() => {
              setEdit('neu');
            }}
          >
            Neuer Webhook
          </Button>
        </div>
      </header>
      <p className="verwaltung-leise">
        Sonovavi schickt bei Ereignissen JSON an deine Adresse, auch im
        Heimnetz. Mit Geheimnis steht im Kopf „X-Sonovavi-Signature“ die
        HMAC-SHA256-Signatur des Inhalts.
      </p>
      {!data ? (
        <Laden error={error} retry={refetch} rows={1} />
      ) : data.length === 0 ? (
        <p className="verwaltung-leise">Noch kein Webhook.</p>
      ) : (
        <ul>
          {data.map((hook) => (
            <li className="verwaltung-zeile" key={hook.id}>
              <div className="verwaltung-zeile-text">
                <h3>
                  {hook.name}
                  {!hook.enabled && <small>aus</small>}
                </h3>
                <p className="verwaltung-pfad">{hook.url}</p>
                <p>{hook.events.map((event) => EVENT[event]).join(', ')}</p>
                {hook.last && (
                  <p className="verwaltung-pfad">
                    {hook.last.ok ? 'Zugestellt' : 'Fehlgeschlagen'}{' '}
                    {ago(hook.last.at)} · {hook.last.message}
                  </p>
                )}
              </div>
              <div className="verwaltung-zeile-knoepfe">
                <Button
                  size="small"
                  disabled={testing === hook.id}
                  onClick={() => void test(hook)}
                >
                  Testen
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    setEdit(hook);
                  }}
                >
                  Bearbeiten
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    setRemove(hook);
                  }}
                >
                  Löschen
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={edit !== undefined}
        title={edit === 'neu' ? 'Neuer Webhook' : 'Webhook bearbeiten'}
        onClose={() => {
          setEdit(undefined);
        }}
      >
        {edit !== undefined && (
          <WebhookForm
            hook={edit === 'neu' ? undefined : edit}
            onDone={() => {
              setEdit(undefined);
              void reload();
            }}
          />
        )}
      </Dialog>
      <Bestaetigen
        open={remove !== undefined}
        title="Webhook löschen?"
        action="Löschen"
        onClose={() => {
          setRemove(undefined);
        }}
        onConfirm={async () => {
          if (!remove) return;
          await api.delete(`/admin/webhooks/${remove.id}`);
          await reload();
        }}
      >
        „{remove?.name}“ bekommt keine Meldungen mehr.
      </Bestaetigen>
    </section>
  );
}

function WebhookForm({
  hook,
  onDone,
}: {
  hook: ApiWebhook | undefined;
  onDone: () => void;
}) {
  const [name, setName] = useState(hook?.name ?? '');
  const [url, setUrl] = useState(hook?.url ?? '');
  const [events, setEvents] = useState<readonly WebhookEvent[]>(
    hook?.events ?? ['item.added'],
  );
  const [enabled, setEnabled] = useState(hook?.enabled ?? true);
  const [secret, setSecret] = useState('');
  const [drop, setDrop] = useState(false);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const input = {
      name,
      url,
      events,
      enabled,
      ...(drop ? { secret: null } : secret && { secret }),
    };
    try {
      if (hook) await api.patch(`/admin/webhooks/${hook.id}`, input);
      else await api.post('/admin/webhooks', input);
      onDone();
    } catch (failure) {
      toastError(failure);
    }
  };

  return (
    <form
      className="verwaltung-formular"
      onSubmit={(event) => void submit(event)}
    >
      <Field label="Name">
        <input
          value={name}
          required
          maxLength={60}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </Field>
      <Field label="Adresse">
        <input
          type="url"
          value={url}
          required
          maxLength={2000}
          placeholder="http://"
          autoComplete="off"
          onChange={(event) => {
            setUrl(event.target.value);
          }}
        />
      </Field>
      <div>
        {WEBHOOK_EVENTS.map((entry) => (
          <Switch
            key={entry}
            label={EVENT[entry]}
            checked={events.includes(entry)}
            onChange={(on) => {
              setEvents(
                on
                  ? [...events, entry]
                  : events.filter((other) => other !== entry),
              );
            }}
          />
        ))}
      </div>
      <Field
        label={hook?.hasSecret ? 'Neues Geheimnis' : 'Geheimnis'}
        hint={
          hook?.hasSecret
            ? 'Leer lassen, um es zu behalten.'
            : 'Freiwillig, mindestens 8 Zeichen. Damit wird signiert.'
        }
      >
        <input
          type="password"
          value={secret}
          minLength={8}
          maxLength={200}
          autoComplete="new-password"
          disabled={drop}
          onChange={(event) => {
            setSecret(event.target.value);
          }}
        />
      </Field>
      {hook?.hasSecret && (
        <Switch label="Geheimnis entfernen" checked={drop} onChange={setDrop} />
      )}
      <Switch label="Eingeschaltet" checked={enabled} onChange={setEnabled} />
      <div className="dialog-knoepfe">
        <Button kind="primary" type="submit" disabled={events.length === 0}>
          Speichern
        </Button>
      </div>
    </form>
  );
}
