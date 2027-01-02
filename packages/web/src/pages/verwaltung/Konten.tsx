import type { ApiDevice, ApiUser } from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
import { useUser } from '../../lib/session.js';
import { Button } from '../../ui/Button.js';
import { Certificate } from '../Home.js';
import Einladungen from './Einladungen.js';
import { adminKeys, ago, Laden, useLibraries } from './gemeinsam.js';
import KontoDialog from './KontoDialog.js';

export default function Konten() {
  const client = useQueryClient();
  const me = useUser();
  const users = useQuery({
    queryKey: adminKeys.users,
    queryFn: () => api.get<ApiUser[]>('/admin/users'),
  });
  const { data: devices } = useQuery({
    queryKey: ['admin', 'devices'],
    queryFn: () => api.get<ApiDevice[]>('/devices'),
  });
  const { data: libraries } = useLibraries();
  const [dialog, setDialog] = useState<'neu' | ApiUser | null>(null);

  const lastSeen = (name: string) => {
    const times = (devices ?? [])
      .filter((device) => device.userName === name)
      .map((device) => device.lastSeenAt);
    return times.length ? Math.max(...times) : undefined;
  };
  const access = (user: ApiUser) => {
    if (user.libraryIds === null) return 'alle Bibliotheken';
    const names = (libraries ?? [])
      .filter((library) => user.libraryIds?.includes(library.id))
      .map((library) => library.name);
    return names.length ? names.join(', ') : 'keine Bibliothek';
  };

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Konten</h2>
        <div>
          <Button
            kind="primary"
            icon="plus"
            onClick={() => {
              setDialog('neu');
            }}
          >
            Konto anlegen
          </Button>
        </div>
      </header>
      {!users.data ? (
        <Laden error={users.error} retry={users.refetch} />
      ) : (
        <ul className="verwaltung-zeilen">
          {users.data.map((user, index) => {
            const seen = lastSeen(user.name);
            return (
              <li
                key={user.id}
                className="verwaltung-zeile verwaltung-konto taucht-auf"
                style={{ '--i': index }}
              >
                <span
                  className="verwaltung-gesicht"
                  style={{ background: user.color }}
                  aria-hidden="true"
                >
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="verwaltung-zeile-text">
                  <h3>
                    {user.name}
                    {user.id === me.id && <small>das bist du</small>}
                  </h3>
                  <p>
                    {user.isAdmin ? 'Verwaltet den Server' : 'Schaut nur'} ·{' '}
                    {access(user)} ·{' '}
                    {[user.hasPassword && 'Passwort', user.hasPin && 'PIN']
                      .filter(Boolean)
                      .join(' und ') || 'ohne Passwort'}
                    {user.totpEnabled && ' · Zwei-Faktor'}
                  </p>
                  <p>
                    {seen ? `Zuletzt da ${ago(seen)}` : 'Kein Gerät angemeldet'}
                  </p>
                </div>
                <div className="verwaltung-zeile-knoepfe">
                  {user.maxAge !== null && (
                    <span className="verwaltung-grenze">
                      bis <Certificate label={`FSK ${String(user.maxAge)}`} />
                    </span>
                  )}
                  <Button
                    icon="edit"
                    onClick={() => {
                      setDialog(user);
                    }}
                  >
                    Bearbeiten
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Einladungen libraries={libraries ?? []} />
      <KontoDialog
        target={dialog}
        libraries={libraries ?? []}
        onClose={() => {
          setDialog(null);
        }}
        onChanged={() => {
          void client.invalidateQueries({ queryKey: adminKeys.users });
          void client.invalidateQueries({ queryKey: keys.state });
        }}
      />
    </>
  );
}
