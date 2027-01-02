import {
  FSK_STEPS,
  type ApiInvite,
  type ApiInviteCreated,
  type ApiLibrary,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { api } from '../../lib/api.js';
import { Button } from '../../ui/Button.js';
import { Dialog, Field, Switch } from '../../ui/controls.js';
import { toastError } from '../../ui/toast.js';
import { Laden } from './gemeinsam.js';

const QUERY = ['admin', 'einladungen'];

const VALIDITY = [
  { hours: 24, label: '1 Tag' },
  { hours: 72, label: '3 Tage' },
  { hours: 7 * 24, label: '1 Woche' },
  { hours: 30 * 24, label: '30 Tage' },
];

const day = (time: number) => new Date(time).toLocaleString('de-DE');

export default function Einladungen({
  libraries,
}: {
  libraries: readonly ApiLibrary[];
}) {
  const client = useQueryClient();
  const invites = useQuery({
    queryKey: QUERY,
    queryFn: () => api.get<ApiInvite[]>('/admin/invites'),
  });
  const [open, setOpen] = useState(false);
  const refresh = () => {
    void client.invalidateQueries({ queryKey: QUERY });
  };
  const remove = async (id: string) => {
    try {
      await api.delete(`/admin/invites/${id}`);
      refresh();
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Einladungen</h2>
        <div>
          <Button
            icon="link"
            onClick={() => {
              setOpen(true);
            }}
          >
            Einladen
          </Button>
        </div>
      </header>
      {!invites.data ? (
        <Laden error={invites.error} retry={invites.refetch} />
      ) : (
        <ul className="verwaltung-zeilen">
          {invites.data.map((invite) => (
            <li key={invite.id} className="verwaltung-zeile">
              <div className="verwaltung-zeile-text">
                <h3>
                  {invite.usedAt
                    ? `Angenommen${invite.usedBy ? ` von ${invite.usedBy}` : ''}`
                    : 'Offen'}
                </h3>
                <p>
                  {invite.usedAt
                    ? day(invite.usedAt)
                    : `Gültig bis ${day(invite.expiresAt)}`}
                </p>
              </div>
              <div className="verwaltung-zeile-knoepfe">
                <Button
                  icon="trash"
                  onClick={() => {
                    void remove(invite.id);
                  }}
                >
                  {invite.usedAt ? 'Entfernen' : 'Zurückziehen'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Einladen"
      >
        <InviteForm libraries={libraries} onCreated={refresh} />
      </Dialog>
    </>
  );
}

function InviteForm({
  libraries,
  onCreated,
}: {
  libraries: readonly ApiLibrary[];
  onCreated: () => void;
}) {
  const [hours, setHours] = useState(72);
  const [maxAge, setMaxAge] = useState<number | null>(null);
  const [libraryIds, setLibraryIds] = useState<string[] | null>(null);
  const [canDownload, setCanDownload] = useState(true);
  const [remoteAllowed, setRemoteAllowed] = useState(true);
  const [link, setLink] = useState('');

  const create = async (event: SubmitEvent) => {
    event.preventDefault();
    try {
      const invite = await api.post<ApiInviteCreated>('/admin/invites', {
        expiresInHours: hours,
        rights: { maxAge, libraryIds, canDownload, remoteAllowed },
      });
      setLink(`${window.location.origin}/einladung#${invite.token}`);
      onCreated();
    } catch (error) {
      toastError(error);
    }
  };

  if (link)
    return (
      <div className="verwaltung-formular">
        <Field
          label="Link zum Weitergeben"
          hint="Gilt einmal und wird nur jetzt gezeigt."
        >
          <input
            value={link}
            readOnly
            data-zuerst=""
            onFocus={(event) => {
              event.target.select();
            }}
          />
        </Field>
      </div>
    );

  return (
    <form
      className="verwaltung-formular"
      onSubmit={(event) => {
        void create(event);
      }}
    >
      <Field label="Gültig">
        <select
          value={hours}
          onChange={(event) => {
            setHours(Number(event.target.value));
          }}
        >
          {VALIDITY.map((entry) => (
            <option key={entry.hours} value={entry.hours}>
              {entry.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Altersgrenze">
        <select
          value={maxAge ?? ''}
          onChange={(event) => {
            setMaxAge(
              event.target.value === '' ? null : Number(event.target.value),
            );
          }}
        >
          <option value="">Keine</option>
          {FSK_STEPS.map((step) => (
            <option key={step} value={step}>
              FSK {step}
            </option>
          ))}
        </select>
      </Field>
      <Switch
        label="Darf herunterladen"
        checked={canDownload}
        onChange={setCanDownload}
      />
      <Switch
        label="Darf von unterwegs zugreifen"
        hint="Aus: Auch die Einladung gilt dann nur im Heimnetz."
        checked={remoteAllowed}
        onChange={setRemoteAllowed}
      />
      {libraries.length > 0 && (
        <div className="verwaltung-feldgruppe">
          <strong>Sichtbare Bibliotheken</strong>
          <Switch
            label="Alle, auch künftige"
            checked={libraryIds === null}
            onChange={(all) => {
              setLibraryIds(all ? null : libraries.map((l) => l.id));
            }}
          />
          {libraryIds !== null &&
            libraries.map((library) => (
              <Switch
                key={library.id}
                label={library.name}
                checked={libraryIds.includes(library.id)}
                onChange={(on) => {
                  setLibraryIds(
                    on
                      ? [...libraryIds, library.id]
                      : libraryIds.filter((id) => id !== library.id),
                  );
                }}
              />
            ))}
        </div>
      )}
      <div className="dialog-knoepfe">
        <Button kind="primary" type="submit">
          Link erzeugen
        </Button>
      </div>
    </form>
  );
}
