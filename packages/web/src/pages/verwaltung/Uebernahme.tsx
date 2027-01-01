import type {
  ApiUser,
  TransferKind,
  TransferReport,
  TransferRequest,
  TransferUser,
} from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { api } from '../../lib/api.js';
import { Button } from '../../ui/Button.js';
import { Choice, Field, Switch } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { adminKeys, Bestaetigen } from './gemeinsam.js';

const KINDS = [
  { value: 'jellyfin', label: 'Jellyfin' },
  { value: 'plex', label: 'Plex' },
] as const;

const count = (value: number, one: string, many: string) =>
  `${String(value)} ${value === 1 ? one : many}`;

export default function Uebernahme() {
  const users = useQuery({
    queryKey: adminKeys.users,
    queryFn: () => api.get<ApiUser[]>('/admin/users'),
  });
  const [kind, setKind] = useState<TransferKind>('jellyfin');
  const [url, setUrl] = useState('');
  // Bleibt nur im Speicher dieser Seite.
  const [token, setToken] = useState('');
  const [sources, setSources] = useState<TransferUser[]>();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [playlists, setPlaylists] = useState(true);
  const [watchlist, setWatchlist] = useState(false);
  const [report, setReport] = useState<TransferReport>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  /** Jede Änderung macht die Vorschau ungültig. */
  const reset = (all: boolean) => {
    setReport(undefined);
    if (all) {
      setSources(undefined);
      setMapping({});
    }
  };

  const request = (): TransferRequest => ({
    kind,
    url,
    token,
    playlists,
    watchlist: kind === 'plex' && watchlist,
    mapping: Object.entries(mapping).flatMap(([sourceId, userId]) =>
      userId ? [{ sourceId, userId }] : [],
    ),
  });

  const work = async (run: () => Promise<void>) => {
    setBusy(true);
    try {
      await run();
    } catch (failure) {
      toastError(failure);
    } finally {
      setBusy(false);
    }
  };

  const connect = (event: SyntheticEvent) => {
    event.preventDefault();
    reset(true);
    void work(async () => {
      const result = await api.post<{ users: TransferUser[] }>(
        '/admin/transfer/users',
        { kind, url, token },
      );
      setSources(result.users);
      // Gleiche Namen gleich zuordnen.
      setMapping(
        Object.fromEntries(
          result.users.map((source) => [
            source.id,
            users.data?.find(
              (user) => user.name.toLowerCase() === source.name.toLowerCase(),
            )?.id ?? '',
          ]),
        ),
      );
    });
  };

  const mapped = Object.values(mapping).some(Boolean);

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Übernahme</h2>
      </header>
      <p className="verwaltung-leise verwaltung-vorwort">
        Holt „Gesehen“, Stellen, Wertungen, Favoriten und Wiedergabelisten aus
        einem laufenden Jellyfin- oder Plex-Server. Ein neuerer Stand hier
        bleibt, mehrmals übernehmen schadet nicht. Der Zugang wird weder
        gespeichert noch protokolliert.
      </p>
      <form className="verwaltung-formular" onSubmit={connect}>
        <Choice
          label="Quelle"
          options={KINDS}
          value={kind}
          onChange={(value) => {
            setKind(value);
            setToken('');
            reset(true);
          }}
        />
        <Field label="Adresse">
          <input
            type="url"
            value={url}
            required
            placeholder={
              kind === 'plex'
                ? 'http://192.168.1.10:32400'
                : 'http://192.168.1.10:8096'
            }
            onChange={(event) => {
              setUrl(event.target.value);
              reset(true);
            }}
          />
        </Field>
        <Field
          label={kind === 'plex' ? 'X-Plex-Token' : 'API-Schlüssel'}
          hint={
            kind === 'plex'
              ? 'Am besten das Token des Server-Besitzers.'
              : 'In Jellyfin unter Dashboard, API-Schlüssel.'
          }
        >
          <input
            type="password"
            value={token}
            required
            autoComplete="off"
            onChange={(event) => {
              setToken(event.target.value);
              reset(true);
            }}
          />
        </Field>
        <div className="dialog-knoepfe">
          <Button type="submit" disabled={busy}>
            Verbinden
          </Button>
        </div>
      </form>

      {sources && (
        <section className="verwaltung-gruppe">
          <h2>Konten zuordnen</h2>
          <div className="verwaltung-formular">
            {sources.map((source) => (
              <Field
                key={source.id}
                label={source.name}
                hint={
                  source.historyOnly
                    ? 'Nur „Gesehen“ aus dem Verlauf. Für alles andere mit dem Token dieses Kontos verbinden.'
                    : undefined
                }
              >
                <select
                  value={mapping[source.id] ?? ''}
                  disabled={busy}
                  onChange={(event) => {
                    setMapping({
                      ...mapping,
                      [source.id]: event.target.value,
                    });
                    reset(false);
                  }}
                >
                  <option value="">Nicht übernehmen</option>
                  {users.data?.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
            <Switch
              label="Wiedergabelisten übernehmen"
              checked={playlists}
              disabled={busy}
              onChange={(value) => {
                setPlaylists(value);
                reset(false);
              }}
            />
            {kind === 'plex' && (
              <Switch
                label="Merkliste als Favoriten übernehmen"
                hint="Fragt plex.tv im Internet und schickt das Token dorthin."
                checked={watchlist}
                disabled={busy}
                onChange={(value) => {
                  setWatchlist(value);
                  reset(false);
                }}
              />
            )}
            <div className="dialog-knoepfe">
              <Button
                kind="primary"
                disabled={busy || !mapped}
                onClick={() => {
                  void work(async () => {
                    setReport(
                      await api.post<TransferReport>(
                        '/admin/transfer/preview',
                        request(),
                      ),
                    );
                  });
                }}
              >
                {busy ? 'Einen Moment …' : 'Vorschau'}
              </Button>
            </div>
          </div>
        </section>
      )}

      {report && (
        <section className="verwaltung-gruppe" role="status">
          <h2>{report.applied ? 'Übernommen' : 'Vorschau'}</h2>
          {report.warnings.map((warning) => (
            <p className="verwaltung-leise" key={warning}>
              {warning}
            </p>
          ))}
          <ul>
            {report.accounts.map((account) => (
              <li className="verwaltung-zeile" key={account.userId}>
                <div className="verwaltung-zeile-text">
                  <h3>
                    {account.userName}
                    <small>
                      {count(account.changed, 'Titel', 'Titel')} mit Änderungen
                    </small>
                  </h3>
                  <p>
                    {count(account.watched, 'gesehener', 'gesehene')} ·{' '}
                    {count(account.resume, 'Stelle', 'Stellen')} ·{' '}
                    {count(account.ratings, 'Wertung', 'Wertungen')} ·{' '}
                    {count(account.favorites, 'Favorit', 'Favoriten')} ·{' '}
                    {count(account.playlists, 'Liste', 'Listen')} mit{' '}
                    {count(account.playlistEntries, 'Eintrag', 'Einträgen')} ·{' '}
                    {String(account.unchanged)} schon aktuell
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {report.unmatchedTotal > 0 && (
            <details>
              <summary>
                {count(report.unmatchedTotal, 'Titel', 'Titel')} nicht gefunden
              </summary>
              <ul className="verwaltung-leise">
                {report.unmatched.map((title) => (
                  <li key={title}>{title}</li>
                ))}
              </ul>
              {report.unmatchedTotal > report.unmatched.length && (
                <p className="verwaltung-leise">
                  Gezeigt werden die ersten {report.unmatched.length}.
                </p>
              )}
            </details>
          )}
          {!report.applied && (
            <div className="dialog-knoepfe">
              <Button
                kind="primary"
                disabled={
                  busy ||
                  report.accounts.every(
                    (account) => !account.changed && !account.playlists,
                  )
                }
                onClick={() => {
                  setConfirm(true);
                }}
              >
                Übernehmen
              </Button>
            </div>
          )}
        </section>
      )}
      <Bestaetigen
        open={confirm}
        title="Stand übernehmen?"
        action="Übernehmen"
        onClose={() => {
          setConfirm(false);
        }}
        onConfirm={async () => {
          setReport(
            await api.post<TransferReport>('/admin/transfer/apply', request()),
          );
          toast('Übernommen.');
        }}
      >
        Die gezeigten Änderungen werden in die Konten geschrieben. Das lässt
        sich nur über eine Sicherung zurücknehmen.
      </Bestaetigen>
    </>
  );
}
